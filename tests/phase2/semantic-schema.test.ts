import { describe, expect, it } from 'vitest';
import { normalizeSemanticTurn, semanticTurnSchema } from '../../src/phase2';

describe('contrato semántico ampliado (Fase 2)', () => {
  it('acepta múltiples intenciones en un mismo turno', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['saludar', 'consultar_precio', 'consultar_duracion', 'solicitar_disponibilidad'],
      servicio: 'consulta_regular',
      modalidad: 'virtual',
      destinatario: 'propio',
    });
    expect(parsed.intenciones).toHaveLength(4);
    expect(parsed.servicio).toBe('consulta_regular');
  });

  it('representa correcciones y cambios de servicio/precio sin intenciones persistidas', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['cambiar_servicio', 'corregir_informacion'],
      servicio: 'consulta_regular',
      correcciones: [
        { campo: 'servicio', valorAnterior: 'evaluacion_psicologica', valorNuevo: 'consulta_regular' },
        { campo: 'precio', valorAnterior: '480', valorNuevo: '80' },
      ],
    });
    expect(parsed.correcciones).toHaveLength(2);
    expect(parsed.correcciones?.[0]?.campo).toBe('servicio');
    expect(JSON.stringify(parsed)).not.toContain('workingMemory');
  });

  it('representa ambigüedad e información faltante', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['solicitar_descuento'],
      ambiguedad: true,
      informacionFaltante: ['servicio', 'edad'],
    });
    expect(parsed.ambiguedad).toBe(true);
    expect(parsed.informacionFaltante).toEqual(['servicio', 'edad']);
  });

  it('detecta crisis y referencias contextuales', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['crisis'],
      urgencia: 'crisis',
      referenciaContextual: true,
    });
    expect(parsed.urgencia).toBe('crisis');
    expect(parsed.referenciaContextual).toBe(true);
  });

  it('rechaza intenciones desconocidas o lista vacía', () => {
    expect(semanticTurnSchema.safeParse({ intenciones: ['inventada'] }).success).toBe(false);
    expect(semanticTurnSchema.safeParse({ intenciones: [] }).success).toBe(false);
    expect(semanticTurnSchema.safeParse({}).success).toBe(false);
  });

  it('rechaza valores de slot inválidos', () => {
    expect(semanticTurnSchema.safeParse({ intenciones: ['consultar_precio'], edad: 150 }).success).toBe(false);
    expect(semanticTurnSchema.safeParse({ intenciones: ['consultar_precio'], edad: 'nueve' }).success).toBe(false);
    expect(semanticTurnSchema.safeParse({ intenciones: ['consultar_precio'], servicio: 'inexistente' }).success).toBe(
      false,
    );
    expect(
      semanticTurnSchema.safeParse({
        intenciones: ['consultar_precio'],
        correcciones: [{ campo: 'inventado', valorNuevo: 'x' }],
      }).success,
    ).toBe(false);
  });

  it('normaliza intenciones duplicadas y completa campos ausentes', () => {
    const normalized = normalizeSemanticTurn(
      semanticTurnSchema.parse({
        intenciones: ['saludar', 'saludar', 'agradecer'],
        edad: 9,
      }),
    );
    expect(normalized.intenciones).toEqual(['saludar', 'agradecer']);
    expect(normalized.servicio).toBeNull();
    expect(normalized.modalidad).toBe('no_especificada');
    expect(normalized.destinatario).toBe('no_especificado');
    expect(normalized.edad).toBe(9);
    expect(normalized.correcciones).toEqual([]);
    expect(normalized.ambiguedad).toBe(false);
    expect(normalized.informacionFaltante).toEqual([]);
    expect(normalized.referenciaContextual).toBe(false);
    expect(normalized.urgencia).toBe('ninguna');
  });
});
