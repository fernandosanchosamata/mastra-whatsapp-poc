import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import { workingMemorySchema } from '../../src/phase2';

/**
 * Persistencia real de Working Memory tras reinicio de proceso (determinista,
 * sin LLM): el test escribe en LibSQL local y un proceso Node independiente
 * (compilado con esbuild) abre la misma base y lee la WM con el mismo schema.
 */

const stamp = Date.now();
const dbPath = `.phase2/restart-test-${stamp}.db`;
const dbUrl = `file:${dbPath}`;
const bundlePath = `.phase2/wm-restart-reader-${stamp}.mjs`;

afterAll(() => {
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, bundlePath]) {
    try {
      rmSync(file, { force: true });
    } catch {
      // limpieza best-effort de archivos temporales ignorados
    }
  }
});

describe('Working Memory: persistencia tras reinicio de proceso (LibSQL local, determinista)', () => {
  it('un proceso Node nuevo lee la WM escrita por el proceso original', async () => {
    mkdirSync(dirname(dbPath), { recursive: true });

    const memory = new Memory({
      storage: new LibSQLStore({ id: 'restart-writer', url: dbUrl }),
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

    const expected = {
      servicioActual: 'consulta_regular',
      categoriaInterna: 'junior',
      precioAcordado: 80,
      sesiones: 1,
      edadPaciente: 9,
      destinatario: 'hijo_menor',
      modalidad: 'virtual',
      preferenciaProfesional: 'psicóloga mujer',
      antecedentes: ['Dificultades escolares'],
    };

    await memory.createThread({ threadId: 'restart-thread-1', resourceId: 'restart-resource-1' });
    await memory.updateWorkingMemory({
      threadId: 'restart-thread-1',
      resourceId: 'restart-resource-1',
      workingMemory: JSON.stringify(expected),
    });

    await build({
      entryPoints: ['tests/phase2/helpers/wm-restart-reader.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      outfile: bundlePath,
      logLevel: 'silent',
    });

    const raw = execFileSync(process.execPath, [bundlePath], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PHASE2_RESTART_DB: dbUrl,
        PHASE2_RESTART_THREAD: 'restart-thread-1',
      },
      encoding: 'utf8',
    });

    expect(workingMemorySchema.parse(JSON.parse(raw))).toEqual(expected);
  });
});
