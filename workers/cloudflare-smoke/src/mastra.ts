import { Agent } from '@mastra/core/agent';
import type { OpenAICompatibleConfig } from '@mastra/core/llm';
import { Mastra } from '@mastra/core/mastra';
import { SimpleAuth } from '@mastra/core/server';
import { createTool } from '@mastra/core/tools';
import { D1Store } from '@mastra/cloudflare-d1';
import { Memory } from '@mastra/memory';
import { z } from 'zod';
import type { SmokeEnv } from './env';

export const workingMemorySchema = z.object({
	servicioActual: z.string().optional(),
	edadPaciente: z.number().int().optional(),
	motivosConsulta: z.array(z.string()).optional(),
});

// Baseline semantic contract (synthetic smoke): same enum as src/mastra/agents/semantic-agent.ts.
export const semanticSchema = z.object({
	intenciones: z.array(
		z.enum([
			'saludar',
			'despedirse',
			'agradecer',
			'solicitar_orientacion',
			'solicitar_informacion',
			'consultar_precio',
			'consultar_duracion',
			'consultar_disponibilidad',
			'solicitar_pago',
			'otra',
		]),
	),
});

const lookupTestPriceTool = createTool({
	id: 'lookup_test_price',
	description:
		'Devuelve el precio sintético de prueba de un servicio. Úsala siempre que el usuario pregunte por precios o costos.',
	inputSchema: z.object({
		servicio: z.string().min(1).describe('Nombre del servicio consultado'),
	}),
	outputSchema: z.object({
		servicio: z.string(),
		precio: z.number(),
		moneda: z.string(),
	}),
	execute: async ({ servicio }) => {
		const normalized = servicio.toLowerCase();
		let precio = 999;
		if (normalized.includes('evaluaci')) {
			precio = 480;
		} else if (normalized.includes('consulta')) {
			precio = 80;
		}
		return { servicio, precio, moneda: 'PEN' };
	},
});

const SMOKE_INSTRUCTIONS = `Eres un asistente sintético de prueba para validar Mastra en Cloudflare Workers.
Reglas:
- Responde en español, en una o dos frases breves.
- Si el usuario pregunta por precios o costos, llama primero a la herramienta lookup_test_price y usa su resultado.
- Mantén la working memory actualizada: cuando el usuario indique servicio de interés, edad del paciente o motivos de consulta, llama a updateWorkingMemory con solo los campos nuevos o modificados.
- No inventes datos. Todos los datos son sintéticos.`;

const SEMANTIC_INSTRUCTIONS = `Eres un intérprete semántico de conversaciones comerciales.
Identifica todas las intenciones expresadas en el mensaje actual del cliente.
No respondas al cliente.
No inventes intenciones.
No ejecutes acciones comerciales.`;

export function createMastra(env: SmokeEnv) {
	const model: OpenAICompatibleConfig = {
		id: 'openrouter/openai/gpt-6-luna',
		apiKey: env.OPENROUTER_API_KEY,
	};

	const storage = new D1Store({
		id: 'cloudflare-smoke-d1',
		binding: env.DB,
	});

	const memory = new Memory({
		storage,
		options: {
			lastMessages: 20,
			workingMemory: {
				enabled: true,
				scope: 'thread',
				schema: workingMemorySchema,
			},
			generateTitle: false,
		},
	});

	const smokeAgent = new Agent({
		id: 'smoke-agent',
		name: 'Smoke Agent',
		instructions: SMOKE_INSTRUCTIONS,
		model,
		memory,
		tools: { lookup_test_price: lookupTestPriceTool },
		defaultOptions: { maxSteps: 5 },
	});

	const semanticAgent = new Agent({
		id: 'semantic-interpreter',
		name: 'Semantic Interpreter',
		instructions: SEMANTIC_INSTRUCTIONS,
		model,
		defaultOptions: {
			maxSteps: 1,
			structuredOutput: {
				schema: semanticSchema,
				errorStrategy: 'strict',
			},
		},
	});

	const mastra = new Mastra({
		agents: { smokeAgent, semanticAgent },
		storage,
		logger: false,
		server: {
			auth: new SimpleAuth<{ id: string; name: string; role: 'admin' }>({
				tokens: {
					[env.SMOKE_AUTH_TOKEN]: {
						id: 'smoke-user',
						name: 'Smoke User',
						role: 'admin',
					},
				},
			}),
		},
	});

	return { mastra, storage, memory, smokeAgent, semanticAgent };
}
