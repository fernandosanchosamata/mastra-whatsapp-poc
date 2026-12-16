import { MastraServer } from '@mastra/hono';
import { RequestContext } from '@mastra/core/request-context';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AuthError, createSupabaseClients, resolveTenantForUser, verifySupabaseAccessToken } from './auth';
import { findInternalCategoryLeaks } from './visibility';
import { findInternalReferenceLeaks } from './internal-refs';
import type { AppConfig } from './config';
import type { SmokeRuntime } from './agents';
import { resolveQuote, type InternalCategory, type ServiceId } from './catalog';
import { getTenantConfig, tenantMemoryIds } from './tenants';
import { workingMemorySchema } from './working-memory';
import { semanticTurnSchema, normalizeSemanticTurn } from './semantic';
import { createTenantSignedUrl, uploadTenantObject } from './storage';

interface AuthContext {
  userId: string;
  email?: string;
  tenantId: string;
}

type SmokeApp = Hono<{ Variables: { auth: AuthContext } }>;

const externalThreadSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9_-]+$/, 'threadId inválido');

const chatRequestSchema = z.object({
  threadId: externalThreadSchema,
  message: z.string().min(1).max(4000),
  maxSteps: z.number().int().min(1).max(8).optional(),
});

const threadQuerySchema = z.object({ threadId: externalThreadSchema });

const selectionSchema = z.object({
  threadId: externalThreadSchema,
  serviceId: z.string().min(1),
  category: z.enum(['junior', 'senior', 'master']),
  price: z.number().nonnegative(),
  sessions: z.number().int().positive().optional(),
  purchaseKey: z.string().min(1).max(200).optional(),
});

const knowledgeSearchSchema = z.object({
  query: z.string().min(1).max(500),
  topK: z.number().int().min(1).max(5).optional(),
});

const storageUploadSchema = z.object({
  path: z.string().min(1).max(300),
  content: z.string().max(1024 * 1024),
  contentType: z.string().min(1).max(100).optional(),
});

const storageSignedUrlSchema = z.object({
  path: z.string().min(1).max(300),
  expiresIn: z.number().int().min(10).max(300).optional(),
});

function makeThreadIds(tenantId: string, userId: string, externalThreadId: string) {
  return tenantMemoryIds(tenantId, {
    threadId: externalThreadId,
    resourceId: `user:${userId}`,
  });
}

function externalThreadIdFromNamespaced(tenantId: string, namespaced: string): string {
  const prefix = `tenant:${tenantId}:thread:`;
  return namespaced.startsWith(prefix) ? namespaced.slice(prefix.length) : namespaced;
}

export interface CreateAppOptions {
  config: AppConfig;
  pool: Pool;
  runtime: SmokeRuntime;
  verifyToken?: (token: string) => Promise<{ id: string; email?: string }>;
}

export async function createApp(options: CreateAppOptions): Promise<SmokeApp> {
  const { config, pool, runtime } = options;
  const { authClient, adminClient } = createSupabaseClients(config);
  const verifyToken =
    options.verifyToken ?? ((token: string) => verifySupabaseAccessToken(authClient, token));

  const app: SmokeApp = new Hono();

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return undefined;
        const normalized = origin.replace(/\/+$/, '');
        return config.corsOrigins.includes(normalized) ? origin : undefined;
      },
      allowHeaders: ['Authorization', 'Content-Type'],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      maxAge: 600,
    }),
  );

  // Auth fail-closed para todo /api/* (incluye rutas de MastraServer y propias).
  app.use('/api/*', async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) return c.json({ error: 'unauthorized' }, 401);
    try {
      const user = await verifyToken(token);
      const tenantId = await resolveTenantForUser(pool, user.id);
      c.set('auth', { userId: user.id, email: user.email, tenantId });
      return next();
    } catch (error) {
      if (error instanceof AuthError) {
        return c.json({ error: error.code }, error.status);
      }
      return c.json({ error: 'unauthorized' }, 401);
    }
  });

  const server = new MastraServer({ app: app as never, mastra: runtime.mastra });
  await server.init();

  app.onError((error, c) => {
    if (error instanceof z.ZodError) {
      return c.json({ error: 'invalid_request', fields: error.issues.map((issue) => issue.path.join('.')) }, 400);
    }
    if (error instanceof SyntaxError) return c.json({ error: 'invalid_json' }, 400);
    if (error instanceof AuthError) return c.json({ error: error.code }, error.status);
    console.error('[cloudrun-smoke] request failed:', error instanceof Error ? error.name : 'UnknownError');
    return c.json({ error: 'internal_error' }, 500);
  });

  async function assertThreadAccess(
    tenantId: string,
    userId: string,
    namespacedThreadId: string,
    options: { allowCreate?: boolean } = {},
  ): Promise<boolean> {
    if (options.allowCreate) {
      const result = await runtime.controlPlane.ensureThreadOwner(tenantId, namespacedThreadId, userId);
      return result.allowed;
    }
    const result = await pool.query(
      'select user_id from smoke_thread_owners where tenant_id = $1 and thread_id = $2',
      [tenantId, namespacedThreadId],
    );
    if (!result.rows[0]) throw new AuthError('Hilo no encontrado', 403, 'thread_not_found');
    return String(result.rows[0].user_id) === userId;
  }

  app.get('/health', async (c) => {
    let database: 'ok' | 'error' = 'ok';
    try {
      await pool.query('select 1');
    } catch {
      database = 'error';
    }
    return c.json({
      status: database === 'ok' ? 'ok' : 'degraded',
      service: 'gradia-smoke',
      database,
      embeddings: config.embeddings.enabled ? 'enabled' : 'disabled',
    });
  });

  app.post('/api/chat', async (c) => {
    const auth = c.get('auth');
    const body = chatRequestSchema.parse(await c.req.json());
    const ids = makeThreadIds(auth.tenantId, auth.userId, body.threadId);
    const allowed = await assertThreadAccess(auth.tenantId, auth.userId, ids.threadId, { allowCreate: true });
    if (!allowed) return c.json({ error: 'thread_forbidden' }, 403);

    const startedAt = performance.now();
    const requestContext = new RequestContext<{ tenantId: string; threadId: string; userId: string }>();
    requestContext.set('tenantId', auth.tenantId);
    requestContext.set('threadId', ids.threadId);
    requestContext.set('userId', auth.userId);

    const semanticResult = await runtime.semanticAgent.generate(body.message, { requestContext });
    const semantic = normalizeSemanticTurn(semanticTurnSchema.parse(semanticResult.object));
    const commercialResult = await runtime.commercialAgent.generate(body.message, {
      memory: { thread: ids.threadId, resource: ids.resourceId },
      requestContext,
      maxSteps: body.maxSteps ?? 8,
    });
    const response = commercialResult.text ?? '';
    const categoryLeaks = findInternalCategoryLeaks(response);
    const referenceLeaks = findInternalReferenceLeaks(response);
    if (categoryLeaks.length > 0 || referenceLeaks.length > 0) {
      console.error('[cloudrun-smoke] respuesta bloqueada por guard de salida');
      return c.json({ error: 'response_blocked' }, 500);
    }

    const rawWorkingMemory = await runtime.memory.getWorkingMemory({ threadId: ids.threadId });
    const workingMemory = rawWorkingMemory
      ? workingMemorySchema.parse(JSON.parse(rawWorkingMemory))
      : null;
    const [controlCase, tickets, emails, receipts] = await Promise.all([
      runtime.controlPlane.getCase(auth.tenantId, ids.threadId),
      runtime.controlPlane.getTickets({ tenantId: auth.tenantId, threadId: ids.threadId }),
      runtime.controlPlane.getEmails({ tenantId: auth.tenantId, threadId: ids.threadId }),
      runtime.controlPlane.getReceipts({ tenantId: auth.tenantId, threadId: ids.threadId }),
    ]);

    return c.json({
      threadId: body.threadId,
      response,
      semantic,
      workingMemory,
      toolCalls: (commercialResult.toolCalls ?? []).map((call) => call.payload.toolName),
      usage: commercialResult.totalUsage ?? commercialResult.usage,
      latencyMs: Math.round(performance.now() - startedAt),
      control: {
        currentCase: controlCase,
        tickets,
        emails,
        receipts,
      },
    });
  });

  app.get('/api/threads', async (c) => {
    const auth = c.get('auth');
    const ids = makeThreadIds(auth.tenantId, auth.userId, 'any');
    const result = await runtime.memory.listThreads({ filter: { resourceId: ids.resourceId }, perPage: 50 });
    return c.json({
      threads: result.threads.map((thread) => ({
        id: externalThreadIdFromNamespaced(auth.tenantId, thread.id),
        title: thread.title ?? null,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
      })),
    });
  });

  app.get('/api/threads/:threadId/messages', async (c) => {
    const auth = c.get('auth');
    const externalThreadId = externalThreadSchema.parse(c.req.param('threadId'));
    const ids = makeThreadIds(auth.tenantId, auth.userId, externalThreadId);
    const allowed = await assertThreadAccess(auth.tenantId, auth.userId, ids.threadId);
    if (!allowed) return c.json({ error: 'thread_forbidden' }, 403);
    const result = await runtime.memory.recall({
      threadId: ids.threadId,
      resourceId: ids.resourceId,
      perPage: false,
    });
    return c.json({ threadId: externalThreadId, messages: result.messages });
  });

  app.get('/api/working-memory', async (c) => {
    const auth = c.get('auth');
    const query = threadQuerySchema.parse({ threadId: c.req.query('threadId') });
    const ids = makeThreadIds(auth.tenantId, auth.userId, query.threadId);
    const allowed = await assertThreadAccess(auth.tenantId, auth.userId, ids.threadId);
    if (!allowed) return c.json({ error: 'thread_forbidden' }, 403);
    const raw = await runtime.memory.getWorkingMemory({ threadId: ids.threadId });
    return c.json({
      threadId: query.threadId,
      raw,
      workingMemory: raw ? workingMemorySchema.parse(JSON.parse(raw)) : null,
    });
  });

  app.get('/api/case', async (c) => {
    const auth = c.get('auth');
    const query = threadQuerySchema.parse({ threadId: c.req.query('threadId') });
    const ids = makeThreadIds(auth.tenantId, auth.userId, query.threadId);
    const allowed = await assertThreadAccess(auth.tenantId, auth.userId, ids.threadId);
    if (!allowed) return c.json({ error: 'thread_forbidden' }, 403);
    const [currentCase, tickets, emails, receipts] = await Promise.all([
      runtime.controlPlane.getCase(auth.tenantId, ids.threadId),
      runtime.controlPlane.getTickets({ tenantId: auth.tenantId, threadId: ids.threadId }),
      runtime.controlPlane.getEmails({ tenantId: auth.tenantId, threadId: ids.threadId }),
      runtime.controlPlane.getReceipts({ tenantId: auth.tenantId, threadId: ids.threadId }),
    ]);
    return c.json({ threadId: query.threadId, currentCase, tickets, emails, receipts });
  });

  // Endpoint de apoyo al smoke: fija la selección comercial validada contra el catálogo del tenant.
  app.post('/api/smoke/selection', async (c) => {
    const auth = c.get('auth');
    const body = selectionSchema.parse(await c.req.json());
    const ids = makeThreadIds(auth.tenantId, auth.userId, body.threadId);
    const allowed = await assertThreadAccess(auth.tenantId, auth.userId, ids.threadId, { allowCreate: true });
    if (!allowed) return c.json({ error: 'thread_forbidden' }, 403);
    // Validar servicio/categoría/precio contra el catálogo del tenant resuelto por auth.
    let quoted;
    try {
      const tenantConfig = getTenantConfig(auth.tenantId);
      quoted = resolveQuote(body.serviceId as ServiceId, body.category as InternalCategory, tenantConfig.catalog).publicQuote;
    } catch {
      return c.json({ error: 'unknown_service_or_category' }, 400);
    }
    if (quoted.price !== body.price || (body.sessions !== undefined && quoted.sessions !== body.sessions)) {
      return c.json({ error: 'price_mismatch' }, 400);
    }
    const purchaseKey =
      body.purchaseKey ?? `${auth.tenantId}:${body.threadId}:${body.serviceId}:${body.category}:${quoted.price}`;
    const current = await runtime.controlPlane.setSelection(auth.tenantId, ids.threadId, {
      serviceId: body.serviceId as ServiceId,
      internalCategory: body.category,
      price: quoted.price,
      sessions: quoted.sessions,
      purchaseKey,
    });
    return c.json({ currentCase: current });
  });

  app.post('/api/smoke/retry-notifications', async (c) => {
    const auth = c.get('auth');
    const body = z.object({ threadId: externalThreadSchema.optional() }).parse(await c.req.json().catch(() => ({})));
    let namespacedThread: string | undefined;
    if (body.threadId) {
      const ids = makeThreadIds(auth.tenantId, auth.userId, body.threadId);
      const allowed = await assertThreadAccess(auth.tenantId, auth.userId, ids.threadId);
      if (!allowed) return c.json({ error: 'thread_forbidden' }, 403);
      namespacedThread = ids.threadId;
    }
    const result = await runtime.controlPlane.retryPendingEmails(runtime.emailTransport, {
      tenantId: auth.tenantId,
      threadId: namespacedThread,
    });
    return c.json({ attempted: result.attempted, sent: result.sent, failed: result.failed });
  });

  app.post('/api/knowledge/search', async (c) => {
    const auth = c.get('auth');
    const body = knowledgeSearchSchema.parse(await c.req.json());
    if (!runtime.vectorStore) return c.json({ error: 'embeddings_unavailable' }, 503);
    const hits = await runtime.vectorStore.search(auth.tenantId, body.query, body.topK ?? 3);
    return c.json({ hits });
  });

  app.post('/api/storage/upload', async (c) => {
    const auth = c.get('auth');
    const body = storageUploadSchema.parse(await c.req.json());
    try {
      const result = await uploadTenantObject(
        config,
        adminClient,
        auth.tenantId,
        body.path,
        body.content,
        body.contentType ?? 'text/plain',
      );
      return c.json({ path: body.path, storedAs: result.path });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'storage_error';
      return c.json({ error: 'storage_error', detail: message.slice(0, 120) }, 400);
    }
  });

  app.get('/api/storage/signed-url', async (c) => {
    const auth = c.get('auth');
    const query = storageSignedUrlSchema.parse({
      path: c.req.query('path'),
      expiresIn: c.req.query('expiresIn') ? Number(c.req.query('expiresIn')) : undefined,
    });
    try {
      const result = await createTenantSignedUrl(
        config,
        adminClient,
        auth.tenantId,
        query.path,
        query.expiresIn ?? 60,
      );
      return c.json(result);
    } catch {
      return c.json({ error: 'object_not_found_or_forbidden' }, 404);
    }
  });

  return app;
}
