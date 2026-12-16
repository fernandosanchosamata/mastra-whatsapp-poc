import {
  CATALOG_FIXTURE,
  PUBLIC_BUSINESS_INFO,
  type CatalogFixture,
  type PublicBusinessInfo,
  type ServiceFixture,
} from '../phase2';
import { buildCommercialInstructions } from '../phase2/agents';

/**
 * Fase 4 — configuración dinámica por tenant (datos 100% sintéticos).
 *
 * Cada tenant tiene su propia ficha: catálogo/precios, dirección, duración,
 * políticas públicas y páginas de conocimiento autorizado. El prompt y los
 * precios se construyen desde esta ficha; nunca desde constantes del prompt.
 * El conocimiento autorizado vive en Mastra Knowledge bajo el scope
 * `tenant:<tenantId>` (un tenant no puede leer el scope de otro).
 */

export interface TenantKnowledgePage {
  slug: string;
  title: string;
  description: string;
  body: string;
}

export interface TenantConfig {
  id: string;
  displayName: string;
  catalog: CatalogFixture;
  businessInfo: PublicBusinessInfo;
  consultationDurationMinutes: number;
  publicPolicies: string[];
  knowledge: TenantKnowledgePage[];
}

function cloneCatalog(catalog: CatalogFixture): CatalogFixture {
  return {
    ...catalog,
    services: catalog.services.map((service): ServiceFixture => ({
      ...service,
      categoryPrices: Object.fromEntries(
        Object.entries(service.categoryPrices).map(([category, price]) => [
          category,
          price ? { ...price } : price,
        ]),
      ),
    })),
  };
}

const TENANT_SENSES_CATALOG = cloneCatalog(CATALOG_FIXTURE);

const TENANT_DEMO_B_CATALOG: CatalogFixture = {
  tenantId: 'tenant-demo-b',
  currency: 'PEN',
  defaultCategory: 'senior',
  services: [
    {
      id: 'consulta_regular',
      publicName: 'Consulta o sesión regular',
      active: true,
      categoryPrices: {
        junior: { price: 100, sessions: 1 },
        senior: { price: 120, sessions: 1 },
        master: { price: 120, sessions: 1 },
      },
    },
    {
      id: 'evaluacion_psicologica',
      publicName: 'Paquete de evaluación psicológica',
      active: true,
      categoryPrices: {
        junior: { price: 520, sessions: 6 },
        senior: { price: 560, sessions: 6 },
        master: { price: 590, sessions: 6 },
      },
    },
    {
      id: 'terapia_primer_paquete',
      publicName: 'Terapia: primer paquete',
      active: true,
      categoryPrices: {
        junior: { price: 650, sessions: 8 },
        senior: { price: 700, sessions: 8 },
        master: { price: 760, sessions: 8 },
      },
    },
    {
      id: 'certificado_especie',
      publicName: 'Evaluación para certificado en especie valorada',
      active: true,
      categoryPrices: {
        junior: { price: 180, sessions: 2 },
        senior: { price: 180, sessions: 2 },
        master: { price: 180, sessions: 2 },
      },
    },
    {
      id: 'informe_psicologico',
      publicName: 'Informe psicológico terapéutico',
      active: false,
      categoryPrices: {
        junior: { price: 80 },
        senior: { price: 80 },
        master: { price: 80 },
      },
    },
    {
      id: 'atencion_familiar_pareja',
      publicName: 'Atención familiar y de pareja',
      active: true,
      categoryPrices: {
        senior: { price: 200 },
      },
    },
    {
      id: 'evaluacion_psicopedagogica_colegios',
      publicName: 'Evaluación psicopedagógica para colegios',
      active: true,
      categoryPrices: {
        senior: { price: 420, sessions: 6 },
      },
    },
    {
      id: 'lenguaje_comunicacion',
      publicName: 'Lenguaje y comunicación',
      active: true,
      categoryPrices: {
        senior: { price: 650 },
      },
      sessionDurationMinutes: 40,
    },
    {
      id: 'orientacion_vocacional',
      publicName: 'Orientación vocacional',
      active: true,
      categoryPrices: {
        senior: { price: 300 },
      },
    },
  ],
};

export const TENANT_CONFIGS: Record<string, TenantConfig> = {
  'tenant-senses-test': {
    id: 'tenant-senses-test',
    displayName: 'Senses Psicólogos',
    catalog: TENANT_SENSES_CATALOG,
    businessInfo: { ...PUBLIC_BUSINESS_INFO },
    consultationDurationMinutes: 60,
    publicPolicies: ['La orientación comercial por este chat no tiene costo.'],
    knowledge: [
      {
        slug: 'politicas/reprogramacion',
        title: 'Política de reprogramación',
        description: 'Plazo de anticipación para reprogramar una cita',
        body: 'En Senses Psicólogos, las reprogramaciones de citas se solicitan con al menos 24 horas de anticipación. Si el aviso se da con menos tiempo, el equipo revisa la disponibilidad. Dato sintético de prueba (código: politicasenses24).',
      },
      {
        slug: 'politicas/medios-pago',
        title: 'Medios de pago',
        description: 'Cómo se comparten los medios de pago',
        body: 'Los medios de pago autorizados se comparten por el equipo después de confirmar la selección del servicio. El chat no confirma recepción de fondos ni pagos verificados.',
      },
    ],
  },
  'tenant-demo-b': {
    id: 'tenant-demo-b',
    displayName: 'Demo B Psicología',
    catalog: TENANT_DEMO_B_CATALOG,
    businessInfo: { address: 'Av. Los Prueba 456, Distrito Demo', city: 'Lima' },
    consultationDurationMinutes: 50,
    publicPolicies: ['La orientación comercial por este chat es gratuita y no reserva citas.'],
    knowledge: [
      {
        slug: 'politicas/reprogramacion',
        title: 'Política de reprogramación',
        description: 'Plazo de anticipación para reprogramar una cita',
        body: 'En Demo B Psicología, las reprogramaciones de citas se solicitan con al menos 72 horas de anticipación. Si el aviso se da con menos tiempo, el equipo revisa la disponibilidad. Dato sintético de prueba (código: politicademob72).',
      },
      {
        slug: 'politicas/medios-pago',
        title: 'Medios de pago',
        description: 'Cómo se comparten los medios de pago',
        body: 'En Demo B, los pagos se coordinan por transferencia con el equipo; no se comparten datos bancarios por el chat sin autorización y el equipo verifica el pago.',
      },
    ],
  },
};

export const TENANT_IDS = Object.keys(TENANT_CONFIGS);

export function getTenantConfig(tenantId: string): TenantConfig {
  const config = TENANT_CONFIGS[tenantId];
  if (!config) {
    throw new Error(`Tenant desconocido o no autorizado: ${tenantId}`);
  }
  return config;
}

export function tenantScope(tenantId: string): string {
  getTenantConfig(tenantId);
  return `tenant:${tenantId}`;
}

/**
 * Namespacing determinista de IDs de memoria/control por tenant.
 * Aunque dos negocios reciban el mismo threadId/resourceId externo, sus
 * conversaciones y Working Memory quedan separadas.
 */
export function tenantMemoryIds(
  tenantId: string,
  ids: { threadId: string; resourceId: string },
): { threadId: string; resourceId: string } {
  getTenantConfig(tenantId);
  return {
    threadId: `tenant:${tenantId}:thread:${ids.threadId}`,
    resourceId: `tenant:${tenantId}:resource:${ids.resourceId}`,
  };
}

export function getTenantCommercialInstructions(tenantId: string): string {
  const config = getTenantConfig(tenantId);
  return buildCommercialInstructions({
    tenantName: config.displayName,
    catalog: config.catalog,
    businessInfo: config.businessInfo,
    consultationDurationMinutes: config.consultationDurationMinutes,
    extraPublicRules: config.publicPolicies,
  });
}
