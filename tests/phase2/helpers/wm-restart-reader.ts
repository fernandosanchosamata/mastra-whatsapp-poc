import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { workingMemorySchema } from '../../../src/phase2';

/**
 * Lector de Working Memory ejecutado en un proceso Node independiente para
 * verificar persistencia real tras "reinicio" (sin estado en memoria del proceso
 * original). Se compila con esbuild desde el test determinista.
 */

const dbUrl = process.env.PHASE2_RESTART_DB;
const threadId = process.env.PHASE2_RESTART_THREAD;
if (!dbUrl || !threadId) {
  console.error('Faltan PHASE2_RESTART_DB/PHASE2_RESTART_THREAD');
  process.exit(2);
}

const memory = new Memory({
  storage: new LibSQLStore({ id: 'phase2-restart-reader', url: dbUrl }),
  options: {
    lastMessages: false,
    generateTitle: false,
    workingMemory: {
      enabled: true,
      scope: 'thread',
      schema: workingMemorySchema,
    },
  },
});

const raw = await memory.getWorkingMemory({ threadId });
if (!raw) {
  console.error('Working Memory no encontrada para el hilo');
  process.exit(3);
}

process.stdout.write(raw, () => process.exit(0));
