import { describe, expect, it } from 'vitest';
import {
  CATALOG_FIXTURE,
  PUBLIC_BUSINESS_INFO,
  formatPublicQuote,
  formatSoles,
  getPublicBusinessSummary,
  getPublicPriceSummary,
  quote,
  resolveQuote,
  selectCategory,
  type CatalogFixture,
  type InternalCategory,
  type ServiceId,
} from '../../src/phase2';

const PRICE_TABLE: Array<{
  serviceId: ServiceId;
  junior: number;
  senior: number;
  master: number;
  sessions?: number;
}> = [
  { serviceId: 'consulta_regular', junior: 80, senior: 90, master: 90, sessions: 1 },
  { serviceId: 'evaluacion_psicologica', junior: 450, senior: 480, master: 499.9, sessions: 6 },
  { serviceId: 'terapia_primer_paquete', junior: 490, senior: 600, master: 640, sessions: 8 },
  { serviceId: 'certificado_especie', junior: 150, senior: 150, master: 150, sessions: 2 },
  { serviceId: 'informe_psicologico', junior: 60, senior: 60, master: 60 },
];

describe('fixture de catálogo (GOLDEN §1.1)', () => {
  it.each(PRICE_TABLE)('precios y sesiones de $serviceId', ({ serviceId, junior, senior, master, sessions }) => {
    const expected: Record<InternalCategory, number> = { junior, senior, master };
    for (const category of ['junior', 'senior', 'master'] as const) {
      const publicQuote = quote(serviceId, category);
      expect(publicQuote.price).toBe(expected[category]);
      expect(publicQuote.sessions).toBe(sessions);
      expect(publicQuote.currency).toBe('PEN');
    }
  });

  it('servicios activos sin categoría múltiple usan precio único', () => {
    expect(quote('atencion_familiar_pareja').price).toBe(150);
    expect(quote('evaluacion_psicopedagogica_colegios').price).toBe(380);
    expect(quote('evaluacion_psicopedagogica_colegios').sessions).toBe(6);
    expect(quote('lenguaje_comunicacion').price).toBe(600);
    expect(quote('orientacion_vocacional').price).toBe(350);
  });

  it('la categoría predeterminada es senior', () => {
    expect(CATALOG_FIXTURE.defaultCategory).toBe('senior');
    expect(resolveQuote('consulta_regular').internalCategory).toBe('senior');
    expect(quote('consulta_regular').price).toBe(90);
  });

  it('la cotización pública no expone la categoría interna', () => {
    const quotes = PRICE_TABLE.flatMap(({ serviceId }) =>
      (['junior', 'senior', 'master'] as const).map((category) => quote(serviceId, category)),
    );
    for (const publicQuote of quotes) {
      expect(Object.keys(publicQuote)).not.toContain('internalCategory');
      expect(Object.keys(publicQuote)).not.toContain('category');
      expect(JSON.stringify(publicQuote)).not.toMatch(/junior|senior|master/i);
    }
  });

  it('formatea importes y cotizaciones públicas', () => {
    expect(formatSoles(90)).toBe('S/90');
    expect(formatSoles(499.9)).toBe('S/499.90');
    expect(formatPublicQuote(quote('evaluacion_psicologica'))).toBe(
      'Paquete de evaluación psicológica: S/480 · 6 sesiones',
    );
    expect(formatPublicQuote(quote('evaluacion_psicologica', 'master'))).toBe(
      'Paquete de evaluación psicológica: S/499.90 · 6 sesiones',
    );
    expect(formatPublicQuote(quote('informe_psicologico'))).toBe('Informe psicológico terapéutico: S/60');
  });

  it('rechaza un servicio inactivo en el fixture', () => {
    const inactiveCatalog: CatalogFixture = {
      ...CATALOG_FIXTURE,
      services: CATALOG_FIXTURE.services.map((service) =>
        service.id === 'evaluacion_psicologica' ? { ...service, active: false } : service,
      ),
    };
    expect(() => resolveQuote('evaluacion_psicologica', 'senior', inactiveCatalog)).toThrow(/inactivo/);
  });
});

describe('resumen público del catálogo para prompts', () => {
  it('incluye tarifa estándar y alternativa económica sin etiquetas internas', () => {
    const lines = getPublicPriceSummary();
    const text = lines.join('\n');
    expect(lines).toContain('- Consulta o sesión regular: S/90 · 1 sesión');
    expect(lines).toContain('  - Solo si el cliente pide explícitamente una opción más económica: S/80 (1 sesión)');
    expect(lines).toContain('- Paquete de evaluación psicológica: S/480 · 6 sesiones');
    expect(lines).toContain('  - Solo si el cliente pide explícitamente una opción más económica: S/450 (6 sesiones)');
    expect(lines).toContain('- Atención familiar y de pareja: S/150');
    expect(lines).toContain(
      '  - Solo si el cliente pide explícitamente un profesional de mayor especialización o el mejor servicio: S/90 (1 sesión)',
    );
    expect(lines).toContain('- Terapia: primer paquete: S/600 · 8 sesiones');
    expect(lines).toContain(
      '  - Solo si el cliente pide explícitamente un profesional de mayor especialización o el mejor servicio: S/640 (8 sesiones)',
    );
    expect(
      lines.filter((line) => line.includes('mayor especialización') && line.includes('S/350')),
    ).toEqual([]);
    expect(lines).toContain('- Lenguaje y comunicación: S/600');
    expect(lines).toContain('  - Lenguaje y comunicación: cada sesión dura 45 minutos.');
    expect(lines).toContain('- Orientación vocacional: S/350');
    expect(text).not.toMatch(/junior|senior|master|máster/i);
    expect(lines.some((line) => line.includes('S/150 (') && line.includes('más económica'))).toBe(false);
  });

  it('incluye dirección pública autorizada sin etiquetas internas', () => {
    const lines = getPublicBusinessSummary();
    const text = lines.join('\n');
    expect(PUBLIC_BUSINESS_INFO.address).toBe('Calle Yapura 212, Zamácola');
    expect(text).toContain('Calle Yapura 212, Zamácola, Arequipa');
    expect(text).not.toMatch(/junior|senior|master|máster/i);
  });
});

describe('política de selección de categoría (GOLDEN §1.2–1.3)', () => {
  it('por defecto selecciona senior', () => {
    expect(selectCategory('consulta_regular')).toBe('senior');
    expect(selectCategory('evaluacion_psicologica', 'default')).toBe('senior');
  });

  it('solo ofrece la opción más económica ante solicitud explícita y si realmente es más barata', () => {
    expect(selectCategory('consulta_regular', 'cheaper')).toBe('junior');
    expect(selectCategory('evaluacion_psicologica', 'cheaper')).toBe('junior');
    // Servicio sin variante junior: no se inventa un precio menor.
    expect(selectCategory('atencion_familiar_pareja', 'cheaper')).toBe('senior');
    // Junior no es más barato que senior: no se presenta como ahorro.
    expect(selectCategory('certificado_especie', 'cheaper')).toBe('senior');
    const juniorPrice = quote('certificado_especie', 'junior').price;
    const seniorPrice = quote('certificado_especie', 'senior').price;
    expect(juniorPrice).toBeGreaterThanOrEqual(seniorPrice);
  });

  it('solo ofrece mayor especialización ante solicitud explícita', () => {
    expect(selectCategory('evaluacion_psicologica', 'more_experience')).toBe('master');
    expect(selectCategory('atencion_familiar_pareja', 'more_experience')).toBe('senior');
  });
});
