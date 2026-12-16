import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { afterAll, describe, expect, it } from 'vitest';
import { workingMemorySchema } from '../../src/phase2';

/**
 * Evaluación determinista de scopes nativos de Working Memory (thread vs resource)
 * con LibSQL local y schema Zod de Fase 2. No usa LLM.
 */

const dbPath = `.phase2/scope-test-${Date.now()}.db`;
const dbUrl = `file:${dbPath}`;

function makeMemory(scope: 'thread' | 'resource') {
  return new Memory({
    storage: new LibSQLStore({ id: `scope-test-${scope}`, url: dbUrl }),
    options: {
      lastMessages: false,
      generateTitle: false,
      workingMemory: {
        enabled: true,
        scope,
        schema: workingMemorySchema,
      },
    },
  });
}

afterAll(() => {
  try {
    rmSync(dbPath, { force: true });
    rmSync(`${dbPath}-wal`, { force: true });
    rmSync(`${dbPath}-shm`, { force: true });
  } catch {
    // limpieza best-effort de archivos temporales ignorados
  }
});

describe('Working Memory nativa: scope thread vs resource (LibSQL local, determinista)', () => {
  it('thread: persiste en el hilo y no se filtra a otro hilo', async () => {
    mkdirSync(dirname(dbPath), { recursive: true });
    const memory = makeMemory('thread');

    await memory.createThread({ threadId: 'thread-1', resourceId: 'resource-1' });
    await memory.updateWorkingMemory({
      threadId: 'thread-1',
      resourceId: 'resource-1',
      workingMemory: JSON.stringify({ servicioActual: 'consulta_regular', precioAcordado: 90 }),
    });
    const loaded = await memory.getWorkingMemory({ threadId: 'thread-1' });
    expect(JSON.parse(loaded ?? '{}')).toMatchObject({
      servicioActual: 'consulta_regular',
      precioAcordado: 90,
    });

    await memory.createThread({ threadId: 'thread-2', resourceId: 'resource-1' });
    const otherThread = await memory.getWorkingMemory({ threadId: 'thread-2' });
    expect(otherThread).toBeNull();
  });

  it('resource: persiste entre hilos del mismo recurso y se aísla entre recursos', async () => {
    const memory = makeMemory('resource');

    await memory.createThread({ threadId: 'res-thread-1', resourceId: 'resource-a' });
    await memory.updateWorkingMemory({
      threadId: 'res-thread-1',
      resourceId: 'resource-a',
      workingMemory: JSON.stringify({ servicioActual: 'evaluacion_psicologica', precioAcordado: 480 }),
    });

    const sameThread = await memory.getWorkingMemory({
      threadId: 'res-thread-1',
      resourceId: 'resource-a',
    });
    expect(JSON.parse(sameThread ?? '{}')).toMatchObject({
      servicioActual: 'evaluacion_psicologica',
      precioAcordado: 480,
    });

    await memory.createThread({ threadId: 'res-thread-2', resourceId: 'resource-a' });
    const otherThreadSameResource = await memory.getWorkingMemory({
      threadId: 'res-thread-2',
      resourceId: 'resource-a',
    });
    expect(JSON.parse(otherThreadSameResource ?? '{}')).toMatchObject({
      servicioActual: 'evaluacion_psicologica',
      precioAcordado: 480,
    });

    await memory.createThread({ threadId: 'res-thread-3', resourceId: 'resource-b' });
    const otherResource = await memory.getWorkingMemory({
      threadId: 'res-thread-3',
      resourceId: 'resource-b',
    });
    expect(otherResource).toBeNull();
  });
});
