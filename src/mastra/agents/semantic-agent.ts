import { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import { Memory } from '@mastra/memory';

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
    ])
  ),
});

export const semanticAgent = new Agent({
  id: 'semantic-agent',
  name: 'Semantic Interpreter',
  model: 'openrouter/openai/gpt-6-luna',
    defaultOptions: {
    structuredOutput: {
        schema: semanticSchema,
        errorStrategy: 'strict',
    },
    },
  instructions: `
    Eres un intérprete semántico de conversaciones
    comerciales.

    Identifica todas las intenciones expresadas
    en el mensaje actual del cliente.

    No respondas al cliente.
    No inventes intenciones.
    No ejecutes acciones comerciales.
  `,

  memory: new Memory({
    options: {
        lastMessages: false,
        generateTitle: false,
    },
    }),
});