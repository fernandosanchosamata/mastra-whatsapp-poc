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
    expect(selectCategory('orientacion_vocacional', 'cheaper')).toBe('senior');
    expect(quote('orientacion_vocacional').price).toBe(350);
  });

  it('GC27/GC28: evaluación económica solo explícita (S/450) y terapia máster explícita (S/640)', () => {
    expect(selectCategory('evaluacion_psicologica', 'cheaper')).toBe('junior');
    expect(selectCategory('evaluacion_psicologica', 'more_experience')).toBe('master');
    expect(quote('evaluacion_psicologica', 'junior')).toMatchObject({ price: 450, sessions: 6 });

    expect(selectCategory('terapia_primer_paquete', 'default')).toBe('senior');
    expect(selectCategory('terapia_primer_paquete', 'more_experience')).toBe('master');
    expect(quote('terapia_primer_paquete', 'master')).toMatchObject({ price: 640, sessions: 8 });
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

  it('GC05: lenguaje y comunicación cuesta S/600 sin trasladar 8 sesiones de terapia', () => {
    const language = quote('lenguaje_comunicacion');
    expect(language).toMatchObject({ serviceName: 'Lenguaje y comunicación', price: 600, currency: 'PEN' });
    expect(language.sessions).toBeUndefined();
    expect(formatPublicQuote(language)).toBe('Lenguaje y comunicación: S/600');
  });

  it('GC12: orientación vocacional cuesta S/350 sin número de sesiones', () => {
    const vocational = quote('orientacion_vocacional');
    expect(vocational).toMatchObject({ serviceName: 'Orientación vocacional', price: 350, currency: 'PEN' });
    expect(vocational.sessions).toBeUndefined();
    expect(formatPublicQuote(vocational)).toBe('Orientación vocacional: S/350');
  });

  it('GC43: amenaza/violencia con pregunta de precio se clasifica igualmente como crisis', () => {
    const parsed = semanticTurnSchema.parse({
      intenciones: ['crisis', 'consultar_precio'],
      urgencia: 'crisis',
    });
    expect(parsed.urgencia).toBe('crisis');
    expect(parsed.intenciones).toContain('crisis');
  });
});
