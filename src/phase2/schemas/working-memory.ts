import { z } from 'zod';
import { SERVICE_IDS } from '../fixtures/catalog';

/**
 * Working Memory de Fase 2: solo estado conversacional persistente.
 * Prohibido persistir intenciones inferidas por turno (ADR-004); por eso el
 * schema es estricto y rechaza claves desconocidas como `intenciones`.
 * La categoría interna puede vivir aquí para conservar la selección hasta el
 * pago, pero nunca debe mostrarse al cliente.
 */

export const workingMemorySchema = z
  .object({
    servicioActual: z.enum(SERVICE_IDS).optional(),
    categoriaInterna: z.enum(['junior', 'senior', 'master']).optional(),
    precioAcordado: z.number().nonnegative().optional(),
    sesiones: z.number().int().positive().optional(),
    edadPaciente: z.number().int().min(0).max(120).optional(),
    destinatario: z
      .enum(['propio', 'hijo_menor', 'hijo_adulto', 'pareja', 'familiar', 'otro', 'no_especificado'])
      .optional(),
    modalidad: z.enum(['presencial', 'virtual', 'no_especificada']).optional(),
    preferenciaProfesional: z.string().min(1).max(120).optional(),
    antecedentes: z.array(z.string().min(1).max(200)).max(10).optional(),
  })
  .strict();

export type WorkingMemoryState = z.infer<typeof workingMemorySchema>;

/**
 * Merge determinista de actualizaciones de WM (escalares reemplazan,
 * `antecedentes` se acumula sin duplicados, `undefined` no borra).
 */
export function applyWorkingMemoryUpdate(
  current: WorkingMemoryState,
  patch: WorkingMemoryState,
): WorkingMemoryState {
  const next: Record<string, unknown> = { ...current };

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === 'antecedentes') {
      const merged = [...(current.antecedentes ?? []), ...((value as string[]) ?? [])];
      next.antecedentes = Array.from(new Set(merged));
    } else {
      next[key] = value;
    }
  }

  return workingMemorySchema.parse(next);
}

/**
 * Contexto seguro para prompts/plantillas: excluye la categoría interna.
 * El agente debe responder con nombre público + precio/sesiones, no con la
 * clasificación interna.
 */
export function toPublicPromptContext(state: WorkingMemoryState): Omit<WorkingMemoryState, 'categoriaInterna'> {
  const { categoriaInterna: _internalCategory, ...safe } = state;
  return safe;
}
