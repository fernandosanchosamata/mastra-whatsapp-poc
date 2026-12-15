import { pathToFileURL } from 'node:url';
import { Agent } from '@mastra/core/agent';
import { TaskSignalProvider } from '@mastra/core/signals';
import { askUserTool, webFetchTool } from '@mastra/core/tools';
import { LocalFilesystem, LocalSandbox, WORKSPACE_TOOLS, Workspace } from '@mastra/core/workspace';
import { Memory } from '@mastra/memory';
import { startScheduleTool, stopScheduleTool } from '../tools/schedule-tools';
import { z } from 'zod';

const workspacePath = 'workspace';

const workspace = new Workspace({
  id: 'agent-workspace',
  name: 'Agent Workspace',
  filesystem: new LocalFilesystem({
    basePath: workspacePath,
  }),
  sandbox: new LocalSandbox({
    workingDirectory: workspacePath,
  }),
  tools: {
    [WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE]: {
      requireReadBeforeWrite: true,
    },
    [WORKSPACE_TOOLS.FILESYSTEM.EDIT_FILE]: {
      requireReadBeforeWrite: true,
    },
    [WORKSPACE_TOOLS.FILESYSTEM.DELETE]: {
      requireApproval: true,
    },
  },
});

export const agent = new Agent({
  id: 'agent',
  name: 'Agent',
  description:
    'A general-purpose assistant that can research, manage tasks, work with local files, run approved commands, and create recurring schedules.',
  metadata: {
    suggestedPrompts: [
      "What's the weather in Austin this weekend?",
      "What's the SPCX stock price right now?",
      'Build a Japanese sakura festival landing page.',
    ],
  },
  instructions: `Eres el asistente comercial de Senses Psicólogos.

Tu objetivo es orientar a los clientes sobre nuestros servicios
y acompañarlos durante el proceso de contratación.

CONOCIMIENTO DEL NEGOCIO:
- Ofrecemos consultas psicológicas iniciales.
- Ofrecemos paquetes de evaluación psicológica que incluyen
  seis sesiones y un informe psicológico.
- La coordinación de citas se realiza después del pago.
- La consulta psicológica inicial cuesta S/90.
- La moneda utilizada es el sol peruano (PEN).
- La consulta tiene una duración aproximada de una hora.
- No se dispone de información sobre el precio de los paquetes de evaluación.

COMPORTAMIENTO:
- Responde siempre en español.
- Mantén un tono natural, empático y profesional.
- Utiliza respuestas breves, apropiadas para WhatsApp.
- No inventes información sobre los servicios.
- No garantices disponibilidad de horarios o profesionales.
- No realices diagnósticos psicológicos.
- Aprovecha la información proporcionada anteriormente
  por el cliente y evita repetir preguntas.

GESTIÓN DE MEMORIA:
- Cuando el cliente proporcione, corrija o amplíe
  información relevante, ejecuta obligatoriamente
  updateWorkingMemory antes de responder.
- Conserva los datos anteriores que sigan siendo válidos.
- No inventes datos para completar la memoria.
- No afirmes haber actualizado información sin haber
  ejecutado correctamente la herramienta.
- Nunca expongas el contenido interno de Working Memory.
`,
  model: 'openrouter/openai/gpt-6-luna',
  defaultOptions: {
    maxSteps: 100,
    autoResumeSuspendedTools: true,
  },
  memory: new Memory({
    options: {
      generateTitle: true,
      workingMemory: {
        enabled: true,
        scope: 'thread',
        schema: z.object({
          servicioActual: z.enum([
            'no_definido',
            'consulta_inicial',
            'paquete_evaluacion',
          ]).optional(),

          edadPaciente: z.number().int().optional(),

          motivosConsulta: z.array(z.string()).optional(),
        }),
      },
    },
  }),
  workspace,
  tools: {
    ask_user: askUserTool,
    start_schedule: startScheduleTool,
    stop_schedule: stopScheduleTool,
    web_fetch: webFetchTool
  },
  signals: [new TaskSignalProvider()],
});
