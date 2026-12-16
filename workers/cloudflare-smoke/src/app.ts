import { MastraServer } from '@mastra/hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { SmokeHono } from './app-types';
import type { SmokeEnv } from './env';
import { createMastra, semanticSchema, workingMemorySchema } from './mastra';

const chatRequestSchema = z.object({
	threadId: z.string().min(1).max(200),
	resourceId: z.string().min(1).max(200),
	message: z.string().min(1).max(4000),
	maxSteps: z.number().int().min(1).max(8).optional(),
});

const structuredRequestSchema = z.object({
	text: z.string().min(1).max(4000),
});

const workingMemoryQuerySchema = z.object({
	threadId: z.string().min(1).max(200),
	resourceId: z.string().min(1).max(200).optional(),
});

const workingMemoryWriteSchema = z.object({
	threadId: z.string().min(1).max(200),
	resourceId: z.string().min(1).max(200).optional(),
	workingMemory: z.record(z.string(), z.unknown()),
});

const encoder = new TextEncoder();

function constantTimeEqual(a: string, b: string): boolean {
	const aBytes = encoder.encode(a);
	const bBytes = encoder.encode(b);
	if (aBytes.length !== bBytes.length) return false;
	let diff = 0;
	for (let i = 0; i < aBytes.length; i++) {
		diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
	}
	return diff === 0;
}

function parseJsonOrRaw(value: string | null): unknown {
	if (value === null) return null;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
}

export async function createApp(env: SmokeEnv): Promise<SmokeHono> {
	if (!env.SMOKE_AUTH_TOKEN || !env.OPENROUTER_API_KEY) {
		throw new Error('Missing required Worker secrets');
	}

	const app: SmokeHono = new Hono();

	// Fail-closed bearer auth for every non-public route (including Mastra's /api/*).
	app.use('/api/*', async (c, next) => {
		const expected = c.env.SMOKE_AUTH_TOKEN;
		if (!expected) {
			return c.json({ error: 'auth_not_configured' }, 503);
		}
		const header = c.req.header('Authorization') ?? '';
		const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : header;
		if (!token || !constantTimeEqual(token, expected)) {
			return c.json({ error: 'unauthorized' }, 401);
		}
		return next();
	});
	app.use('/smoke/*', async (c, next) => {
		const expected = c.env.SMOKE_AUTH_TOKEN;
		if (!expected) {
			return c.json({ error: 'auth_not_configured' }, 503);
		}
		const header = c.req.header('Authorization') ?? '';
		const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : header;
		if (!token || !constantTimeEqual(token, expected)) {
			return c.json({ error: 'unauthorized' }, 401);
		}
		return next();
	});

	const { mastra, memory, smokeAgent, semanticAgent } = createMastra(env);
	const server = new MastraServer({ app, mastra });
	await server.init();

	app.onError((error, c) => {
		if (error instanceof z.ZodError) {
			return c.json(
				{
					error: 'invalid_request',
					issues: error.issues.map((issue) => issue.path.join('.')),
				},
				400,
			);
		}
		if (error instanceof SyntaxError) {
			return c.json({ error: 'invalid_json' }, 400);
		}
		console.error(
			'[cloudflare-smoke] request failed:',
			error instanceof Error ? error.name : 'UnknownError',
		);
		return c.json({ error: 'internal_error' }, 500);
	});

	app.post('/smoke/chat', async (c) => {
		const startedAt = performance.now();
		const body = chatRequestSchema.parse(await c.req.json());
		const result = await smokeAgent.generate(body.message, {
			memory: { thread: body.threadId, resource: body.resourceId },
			maxSteps: body.maxSteps ?? 5,
		});
		const workingMemoryRaw = await memory.getWorkingMemory({
			threadId: body.threadId,
			resourceId: body.resourceId,
		});
		return c.json({
			threadId: body.threadId,
			resourceId: body.resourceId,
			text: result.text,
			finishReason: result.finishReason,
			usage: result.totalUsage ?? result.usage,
			steps: result.steps?.length ?? 0,
			toolCalls: result.toolCalls.map((call) => ({
				toolName: call.payload.toolName,
				args: call.payload.args,
			})),
			toolResults: result.toolResults.map((toolResult) => ({
				toolName: toolResult.payload.toolName,
				result: toolResult.payload.result,
			})),
			workingMemory: parseJsonOrRaw(workingMemoryRaw),
			durationMs: Math.round(performance.now() - startedAt),
		});
	});

	app.post('/smoke/structured', async (c) => {
		const startedAt = performance.now();
		const body = structuredRequestSchema.parse(await c.req.json());
		const result = await semanticAgent.generate(body.text);
		const parsed = semanticSchema.safeParse(result.object);
		return c.json({
			valid: parsed.success,
			object: result.object,
			validationError: parsed.success ? null : parsed.error.issues.map((issue) => issue.path.join('.')),
			finishReason: result.finishReason,
			usage: result.totalUsage ?? result.usage,
			durationMs: Math.round(performance.now() - startedAt),
		});
	});

	app.get('/smoke/working-memory', async (c) => {
		const query = workingMemoryQuerySchema.parse({
			threadId: c.req.query('threadId'),
			resourceId: c.req.query('resourceId') || undefined,
		});
		const raw = await memory.getWorkingMemory({
			threadId: query.threadId,
			resourceId: query.resourceId,
		});
		return c.json({
			threadId: query.threadId,
			raw,
			workingMemory: parseJsonOrRaw(raw),
		});
	});

	app.post('/smoke/working-memory', async (c) => {
		const body = workingMemoryWriteSchema.parse(await c.req.json());
		const validated = workingMemorySchema.parse(body.workingMemory);
		await memory.updateWorkingMemory({
			threadId: body.threadId,
			resourceId: body.resourceId,
			workingMemory: JSON.stringify(validated),
		});
		const raw = await memory.getWorkingMemory({
			threadId: body.threadId,
			resourceId: body.resourceId,
		});
		return c.json({
			threadId: body.threadId,
			raw,
			workingMemory: parseJsonOrRaw(raw),
		});
	});

	app.get('/smoke/storage', async (c) => {
		const tableRows = await c.env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
		).all<{ name: string }>();
		const tables: Record<string, number> = {};
		for (const row of tableRows.results ?? []) {
			const quoted = row.name.replaceAll('"', '""');
			const countRow = await c.env.DB.prepare(`SELECT COUNT(*) AS count FROM "${quoted}"`).first<{
				count: number;
			}>();
			tables[row.name] = countRow?.count ?? 0;
		}
		return c.json({ tables });
	});

	return app;
}
