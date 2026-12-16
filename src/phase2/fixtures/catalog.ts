/**
 * Fixture sintético de catálogo y políticas de selección (Fase 2).
 * Valores tomados de GOLDEN_CONVERSATIONS.md §1.1 (uso interno de pruebas).
 * No es el catálogo de producción: en producción estos datos deben sembrarse
 * desde la configuración/conocimiento autorizado del tenant.
 */

export const SERVICE_IDS = [
  'consulta_regular',
  'evaluacion_psicologica',
  'terapia_primer_paquete',
  'certificado_especie',
  'informe_psicologico',
  'atencion_familiar_pareja',
  'evaluacion_psicopedagogica_colegios',
  'lenguaje_comunicacion',
  'orientacion_vocacional',
] as const;

export type ServiceId = (typeof SERVICE_IDS)[number];

export type InternalCategory = 'junior' | 'senior' | 'master';

export interface CategoryPrice {
  price: number;
  sessions?: number;
}

export interface ServiceFixture {
  id: ServiceId;
  publicName: string;
  active: boolean;
  categoryPrices: Partial<Record<InternalCategory, CategoryPrice>>;
  /** Detalle público autorizado (p. ej. duración de sesión), si el tenant lo define. */
  sessionDurationMinutes?: number;
}

export interface CatalogFixture {
  tenantId: string;
  currency: 'PEN';
  defaultCategory: InternalCategory;
  services: ServiceFixture[];
}

export const CATALOG_FIXTURE: CatalogFixture = {
  tenantId: 'tenant-senses-test',
  currency: 'PEN',
  defaultCategory: 'senior',
  services: [
    {
      id: 'consulta_regular',
      publicName: 'Consulta o sesión regular',
      active: true,
      categoryPrices: {
        junior: { price: 80, sessions: 1 },
        senior: { price: 90, sessions: 1 },
        master: { price: 90, sessions: 1 },
      },
    },
    {
      id: 'evaluacion_psicologica',
      publicName: 'Paquete de evaluación psicológica',
      active: true,
      categoryPrices: {
        junior: { price: 450, sessions: 6 },
        senior: { price: 480, sessions: 6 },
        master: { price: 499.9, sessions: 6 },
      },
    },
    {
      id: 'terapia_primer_paquete',
      publicName: 'Terapia: primer paquete',
      active: true,
      categoryPrices: {
        junior: { price: 490, sessions: 8 },
        senior: { price: 600, sessions: 8 },
        master: { price: 640, sessions: 8 },
      },
    },
    {
      id: 'certificado_especie',
      publicName: 'Evaluación para certificado en especie valorada',
      active: true,
      categoryPrices: {
        junior: { price: 150, sessions: 2 },
        senior: { price: 150, sessions: 2 },
        master: { price: 150, sessions: 2 },
      },
    },
    {
      id: 'informe_psicologico',
      publicName: 'Informe psicológico terapéutico',
      active: true,
      categoryPrices: {
        junior: { price: 60 },
        senior: { price: 60 },
        master: { price: 60 },
      },
    },
    {
      id: 'atencion_familiar_pareja',
      publicName: 'Atención familiar y de pareja',
      active: true,
      categoryPrices: {
        senior: { price: 150 },
      },
    },
    {
      id: 'evaluacion_psicopedagogica_colegios',
      publicName: 'Evaluación psicopedagógica para colegios',
      active: true,
      categoryPrices: {
        senior: { price: 380, sessions: 6 },
      },
    },
    {
      id: 'lenguaje_comunicacion',
      publicName: 'Lenguaje y comunicación',
      active: true,
      categoryPrices: {
        senior: { price: 600 },
      },
      // GOLDEN GC05: «Fixture adicional: duración de lenguaje y comunicación
      // autorizada en el conocimiento de prueba». Valor sintético de laboratorio.
      sessionDurationMinutes: 45,
    },
    {
      id: 'orientacion_vocacional',
      publicName: 'Orientación vocacional',
      active: true,
      categoryPrices: {
        senior: { price: 350 },
      },
    },
  ],
};

export interface PublicQuote {
  serviceId: ServiceId;
  serviceName: string;
  price: number;
  currency: 'PEN';
  sessions?: number;
}

export interface ResolvedQuote {
  publicQuote: PublicQuote;
  /** Uso exclusivamente interno: nunca debe enviarse al cliente. */
  internalCategory: InternalCategory;
}

export function getService(serviceId: ServiceId, catalog: CatalogFixture = CATALOG_FIXTURE): ServiceFixture {
  const service = catalog.services.find((candidate) => candidate.id === serviceId);
  if (!service) throw new Error(`Servicio no encontrado en fixture: ${serviceId}`);
  return service;
}

export function formatSoles(amount: number): string {
  const value = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return `S/${value}`;
}

export function resolveQuote(
  serviceId: ServiceId,
  category: InternalCategory = CATALOG_FIXTURE.defaultCategory,
  catalog: CatalogFixture = CATALOG_FIXTURE,
): ResolvedQuote {
  const service = getService(serviceId, catalog);
  if (!service.active) throw new Error(`Servicio inactivo en fixture: ${serviceId}`);

  const price = service.categoryPrices[category];
  if (!price) throw new Error(`Categoría ${category} no disponible para ${serviceId}`);

  const publicQuote: PublicQuote = {
    serviceId: service.id,
    serviceName: service.publicName,
    price: price.price,
    currency: catalog.currency,
  };
  if (price.sessions !== undefined) publicQuote.sessions = price.sessions;

  return { publicQuote, internalCategory: category };
}

export function quote(
  serviceId: ServiceId,
  category: InternalCategory = CATALOG_FIXTURE.defaultCategory,
  catalog: CatalogFixture = CATALOG_FIXTURE,
): PublicQuote {
  return resolveQuote(serviceId, category, catalog).publicQuote;
}

export function formatPublicQuote(publicQuote: PublicQuote): string {
  const sessions =
    publicQuote.sessions === undefined
      ? ''
      : publicQuote.sessions === 1
        ? ' · 1 sesión'
        : ` · ${publicQuote.sessions} sesiones`;
  return `${publicQuote.serviceName}: ${formatSoles(publicQuote.price)}${sessions}`;
}

/**
 * Información pública de atención tomada de GOLDEN §1.1 (uso de prueba).
 * En producción debe provenir de la configuración/conocimiento autorizado del tenant.
 */
export interface PublicBusinessInfo {
  address: string;
  city: string;
}

export const PUBLIC_BUSINESS_INFO: PublicBusinessInfo = {
  address: 'Calle Yapura 212, Zamácola',
  city: 'Arequipa',
};

export function getPublicBusinessSummary(info: PublicBusinessInfo = PUBLIC_BUSINESS_INFO): string[] {
  return [`- Dirección de atención presencial: ${info.address}, ${info.city}.`];
}

export type CategoryRequest = 'default' | 'cheaper' | 'more_experience';

/**
 * Resumen público del catálogo para prompts/plantillas. Nunca incluye
 * etiquetas de categoría interna: solo tarifa estándar y, si existe y es más
 * barata, la condición para ofrecer la alternativa económica.
 */
export function getPublicPriceSummary(catalog: CatalogFixture = CATALOG_FIXTURE): string[] {
  const lines: string[] = [];
  const formatConditional = (price: number, sessions?: number): string => {
    const suffix =
      sessions === undefined ? '' : sessions === 1 ? ' (1 sesión)' : ` (${sessions} sesiones)`;
    return `${formatSoles(price)}${suffix}`;
  };

  for (const service of catalog.services) {
    if (!service.active) continue;
    const defaultCategory = selectCategory(service.id, 'default', catalog);
    const standard = resolveQuote(service.id, defaultCategory, catalog).publicQuote;
    lines.push(`- ${formatPublicQuote(standard)}`);
    if (service.sessionDurationMinutes !== undefined) {
      lines.push(
        `  - ${service.publicName}: cada sesión dura ${service.sessionDurationMinutes} minutos.`,
      );
    }

    const cheaperCategory = selectCategory(service.id, 'cheaper', catalog);
    if (cheaperCategory !== defaultCategory) {
      const cheaper = resolveQuote(service.id, cheaperCategory, catalog).publicQuote;
      if (cheaper.price < standard.price) {
        lines.push(
          `  - Solo si el cliente pide explícitamente una opción más económica: ${formatConditional(cheaper.price, cheaper.sessions)}`,
        );
      }
    }

    const specialCategory = selectCategory(service.id, 'more_experience', catalog);
    if (specialCategory !== defaultCategory) {
      const special = resolveQuote(service.id, specialCategory, catalog).publicQuote;
      lines.push(
        `  - Solo si el cliente pide explícitamente un profesional de mayor especialización o el mejor servicio: ${formatConditional(special.price, special.sessions)}`,
      );
    }
  }
  return lines;
}

/**
 * Política de selección de categoría (GOLDEN §1.2–1.3):
 * - `senior` (predeterminada) salvo solicitud explícita.
 * - `junior` solo ante solicitud explícita de una opción más económica y solo si
 *   realmente es más barata que la predeterminada.
 * - `master` solo ante solicitud explícita de mayor experiencia/especialización.
 * - Preguntar por categorías internas no habilita un menú ni cambia la selección.
 */
export function selectCategory(
  serviceId: ServiceId,
  request: CategoryRequest = 'default',
  catalog: CatalogFixture = CATALOG_FIXTURE,
): InternalCategory {
  const service = getService(serviceId, catalog);
  const senior = service.categoryPrices.senior;

  if (request === 'cheaper') {
    const junior = service.categoryPrices.junior;
    if (junior && senior && junior.price < senior.price) return 'junior';
    return catalog.defaultCategory;
  }

  if (request === 'more_experience') {
    return service.categoryPrices.master ? 'master' : catalog.defaultCategory;
  }

  return catalog.defaultCategory;
}
