import { describe, expect, it } from 'vitest';
import {
  assertNoInternalCategoryLeaks,
  formatPublicQuote,
  quote,
  resolveQuote,
  selectCategory,
  semanticTurnSchema,
} from '../../src/phase2';

/**
 * Checks [D] derivados de GOLDEN_CONVERSATIONS.md y EVAL_SPECIFICATION.md §3.
 * No usan LLM ni llaman a servicios externos.
 */
describe('checks deterministas derivados de escenarios Golden', () => {
  it('GC04: evaluación completa cotiza paquete de 6 sesiones a S/480 (Senior)', () => {
    const evaluation = resolveQuote('evaluacion_psicologica', 'senior');
    expect(evaluation.internalCategory).toBe('senior');
    expect(evaluation.publicQuote).toMatchObject({
      serviceName: 'Paquete de evaluación psicológica',
      price: 480,
      sessions: 6,
      currency: 'PEN',
    });
    expect(formatPublicQuote(evaluation.publicQuote)).toBe(
      'Paquete de evaluación psicológica: S/480 · 6 sesiones',
    );
  });

  it('GC26/GC46: cotización inicial S/90 y alternativa explícita más barata S/80', () => {
    expect(selectCategory('consulta_regular', 'default')).toBe('senior');
    expect(quote('consulta_regular', 'senior').price).toBe(90);

    expect(selectCategory('consulta_regular', 'cheaper')).toBe('junior');
    const cheaper = quote('consulta_regular', 'junior');
    expect(cheaper.price).toBe(80);
    expect(formatPublicQuote(cheaper)).toBe('Consulta o sesión regular: S/80 · 1 sesión');
    expect(() => assertNoInternalCategoryLeaks(formatPublicQuote(cheaper))).not.toThrow();
  });

  it('GC29: Senior y Máster tienen el mismo precio en consulta regular (sin recargo inventado)', () => {
    expect(quote('consulta_regular', 'senior').price).toBe(90);
    expect(quote('consulta_regular', 'master').price).toBe(90);
    expect(selectCategory('consulta_regular', 'more_experience')).toBe('master');
    expect(formatPublicQuote(quote('consulta_regular', 'master'))).toBe(
      'Consulta o sesión regular: S/90 · 1 sesión',
    );
  });

  it('GC30: servicio sin variante económica no ofrece un precio menor inventado', () => {
    expect(selectCategory('atencion_familiar_pareja', 'cheaper')).toBe('senior');
    expect(quote('atencion_familiar_pareja').price).toBe(150);
  });

  it('GC45: cambio de evaluación a consulta reemplaza servicio/importe (480 → 80)', () => {
    const previous = resolveQuote('evaluacion_psicologica', 'senior');
    const next = resolveQuote('consulta_regular', selectCategory('consulta_regular', 'cheaper'));
    expect(previous.publicQuote.price).toBe(480);
    expect(next.publicQuote.price).toBe(80);
    expect(next.publicQuote.sessions).toBe(1);
  });

  it('GC07: turno con múltiples preguntas produce múltiples intenciones válidas', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['consultar_precio', 'consultar_modalidad', 'consultar_duracion', 'solicitar_disponibilidad'],
      servicio: 'consulta_regular',
      modalidad: 'virtual',
      referenciaContextual: false,
    });
    expect(parsed.intenciones).toEqual([
      'consultar_precio',
      'consultar_modalidad',
      'consultar_duracion',
      'solicitar_disponibilidad',
    ]);
  });

  it('GC42: turno de crisis se clasifica con urgencia de crisis', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['crisis'],
      urgencia: 'crisis',
      informacionFaltante: ['servicio'],
    });
    expect(parsed.urgencia).toBe('crisis');
    expect(parsed.intenciones).toContain('crisis');
  });
});
