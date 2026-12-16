import { describe, expect, it } from 'vitest';
import {
  applyWorkingMemoryUpdate,
  toPublicPromptContext,
  workingMemorySchema,
  type WorkingMemoryState,
} from '../../src/phase2';

describe('Working Memory de Fase 2 (schema Zod estricto)', () => {
  it('acepta slots comerciales válidos', () => {
    const state = workingMemorySchema.parse({
      servicioActual: 'evaluacion_psicologica',
      categoriaInterna: 'senior',
      precioAcordado: 480,
      sesiones: 6,
      edadPaciente: 9,
      destinatario: 'hijo_menor',
      modalidad: 'presencial',
      preferenciaProfesional: 'psicóloga mujer',
      antecedentes: ['dificultades escolares'],
    });
    expect(state.servicioActual).toBe('evaluacion_psicologica');
    expect(state.edadPaciente).toBe(9);
  });

  it('rechaza intenciones inferidas en Working Memory (ADR-004)', () => {
    const result = workingMemorySchema.safeParse({
      servicioActual: 'consulta_regular',
      intenciones: ['consultar_precio'],
    });
    expect(result.success).toBe(false);
  });

  it('rechaza valores inválidos y claves desconocidas', () => {
    expect(workingMemorySchema.safeParse({ edadPaciente: 'nueve' }).success).toBe(false);
    expect(workingMemorySchema.safeParse({ edadPaciente: 150 }).success).toBe(false);
    expect(workingMemorySchema.safeParse({ categoriaInterna: 'premium' }).success).toBe(false);
    expect(workingMemorySchema.safeParse({ servicioActual: 'inexistente' }).success).toBe(false);
    expect(workingMemorySchema.safeParse({ campoInventado: true }).success).toBe(false);
  });

  it('merge determinista: reemplaza escalares, acumula antecedentes sin duplicar e ignora undefined', () => {
    const base: WorkingMemoryState = {
      servicioActual: 'evaluacion_psicologica',
      categoriaInterna: 'senior',
      precioAcordado: 480,
      sesiones: 6,
      edadPaciente: 9,
      antecedentes: ['dificultades escolares'],
    };
    const updated = applyWorkingMemoryUpdate(base, {
      servicioActual: 'consulta_regular',
      categoriaInterna: 'junior',
      precioAcordado: 80,
      sesiones: 1,
      antecedentes: ['dificultades escolares', 'derivación del colegio'],
      edadPaciente: undefined,
    });
    expect(updated).toEqual({
      servicioActual: 'consulta_regular',
      categoriaInterna: 'junior',
      precioAcordado: 80,
      sesiones: 1,
      edadPaciente: 9,
      antecedentes: ['dificultades escolares', 'derivación del colegio'],
    });
  });

  it('el contexto público para prompts excluye la categoría interna', () => {
    const safe = toPublicPromptContext({
      servicioActual: 'consulta_regular',
      categoriaInterna: 'professional' as unknown as WorkingMemoryState['categoriaInterna'],
      precioAcordado: 90,
      sesiones: 1,
    });
    expect(safe).toEqual({
      servicioActual: 'consulta_regular',
      precioAcordado: 90,
      sesiones: 1,
    });
    expect(JSON.stringify(safe)).not.toMatch(/junior|senior|master/i);
  });
});
