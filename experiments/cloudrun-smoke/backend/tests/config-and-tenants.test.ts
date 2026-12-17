import { describe, expect, it } from 'vitest';
import { buildSslConfig, loadConfig } from '../src/config';
import { resolveQuote, quote } from '../src/catalog';
import { getTenantCommercialInstructions, getTenantConfig, tenantMemoryIds } from '../src/tenants';
import { findInternalCategoryLeaks } from '../src/visibility';
import { findInternalReferenceLeaks } from '../src/internal-refs';
import { tenantObjectPath } from '../src/storage';
import { getPgConnectionParams } from '../src/db';

function baseEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    OPENROUTER_API_KEY: 'test-openrouter',
    SUPABASE_URL: 'https://demo.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    DATABASE_URL: 'postgresql://postgres.ref:pass@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require',
    ...overrides,
  };
}

describe('configuración del smoke', () => {
  it('acepta solo las claves nuevas de Supabase (publishable/secret)', () => {
    const config = loadConfig(baseEnv());
    expect(config.supabase.publishableKey).toMatch(/^sb_publishable_/);
    expect(config.supabase.secretKey).toMatch(/^sb_secret_/);
    expect(config.database.poolMax).toBe(4);
    expect(config.database.vectorPoolMax).toBe(1);

    expect(() => loadConfig(baseEnv({ SUPABASE_PUBLISHABLE_KEY: 'eyJlegacy' }))).toThrow(/Publishable Key/);
    expect(() => loadConfig(baseEnv({ SUPABASE_SECRET_KEY: 'eyJlegacy' }))).toThrow(/Secret Key/);
  });

  it('exige Session Pooler 5432 y TLS con validación de certificado para Supabase remoto', () => {
    expect(() =>
      loadConfig(
        baseEnv({
          DATABASE_URL: 'postgresql://postgres.ref:pass@aws-0-us-east-1.pooler.supabase.com:6543/postgres',
        }),
      ),
    ).toThrow(/5432/);

    const config = loadConfig(baseEnv());
    expect(config.database.ssl).toMatchObject({ rejectUnauthorized: true });
    expect(() =>
      loadConfig(
        baseEnv({
          DATABASE_URL:
            'postgresql://postgres.ref:pass@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=disable',
        }),
      ),
    ).toThrow(/inseguro|TLS/i);
    const withSslmode = loadConfig(
      baseEnv({
        DATABASE_URL:
          'postgresql://postgres.ref:pass@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require',
      }),
    );
    expect(withSslmode.database.connectionString).not.toContain('sslmode=');
    expect(withSslmode.database.ssl).toMatchObject({ rejectUnauthorized: true });

    const withCa = buildSslConfig(
      'postgresql://postgres.ref:pass@aws-0-us-east-1.pooler.supabase.com:5432/postgres',
      { DATABASE_SSL_CA: '-----BEGIN CERTIFICATE-----\\nTEST\\n-----END CERTIFICATE-----' },
    );
    expect(withCa.ssl).toMatchObject({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
    });

    const local = buildSslConfig('postgresql://postgres:postgres@127.0.0.1:54322/postgres', {});
    expect(local.ssl).toBe(false);
    expect(local.connectionStringForPg).toContain('127.0.0.1:54322');

    // Los parámetros explícitos para `pg` conservan ssl con validación y nunca usan connectionString
    // (pg-connection-string podría sobrescribir ssl con false).
    const params = getPgConnectionParams(config);
    expect(params).toMatchObject({ host: 'aws-0-us-east-1.pooler.supabase.com', port: 5432, database: 'postgres' });
    expect(params.ssl).toMatchObject({ rejectUnauthorized: true });
    expect(params).not.toHaveProperty('connectionString');
  });

  it('acepta URL local de Supabase CLI sin TLS y limita pools', () => {
    const config = loadConfig(
      baseEnv({
        DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
        PG_POOL_MAX: '4',
        PG_VECTOR_POOL_MAX: '1',
      }),
    );
    expect(config.database.ssl).toBe(false);
    expect(() => loadConfig(baseEnv({ PG_POOL_MAX: '9', PG_VECTOR_POOL_MAX: '3' }))).toThrow(/máx\. 10/);
  });
});

describe('tenants, catálogo y guards reutilizados del laboratorio', () => {
  it('dos tenants sintéticos mantienen precios y configuración distintos', () => {
    const a = getTenantConfig('tenant-senses-test');
    const b = getTenantConfig('tenant-demo-b');
    expect(quote('consulta_regular', 'senior', a.catalog).price).toBe(90);
    expect(quote('consulta_regular', 'senior', b.catalog).price).toBe(120);
    expect(quote('orientacion_vocacional', 'senior', b.catalog).price).toBe(300);
    expect(() => resolveQuote('informe_psicologico', 'senior', b.catalog)).toThrow(/inactivo/);
    expect(a.consultationDurationMinutes).toBe(60);
    expect(b.consultationDurationMinutes).toBe(50);
  });

  it('instrucciones comerciales se generan desde la ficha del tenant', () => {
    const promptA = getTenantCommercialInstructions('tenant-senses-test');
    const promptB = getTenantCommercialInstructions('tenant-demo-b');
    expect(promptA).toContain('Calle Yapura 212, Zamácola');
    expect(promptA).toContain('S/90');
    expect(promptA).toContain('una hora');
    expect(promptB).toContain('Av. Los Prueba 456, Distrito Demo');
    expect(promptB).toContain('S/120');
    expect(promptB).toContain('50 minutos');
    expect(promptB).not.toContain('Calle Yapura');
    expect(promptB).not.toContain('S/90');
  });

  it('namespacing y guards de salida', () => {
    const ids = tenantMemoryIds('tenant-demo-b', { threadId: 'chat-1', resourceId: 'user:abc' });
    expect(ids.threadId).toBe('tenant:tenant-demo-b:thread:chat-1');
    expect(ids.resourceId).toBe('tenant:tenant-demo-b:resource:user:abc');
    expect(findInternalCategoryLeaks('La tarifa senior cuesta 90')).toContain('senior');
    expect(findInternalCategoryLeaks('La consulta regular cuesta S/90')).toEqual([]);
    expect(findInternalReferenceLeaks('Ver tenant:tenant-demo-b#politicas/reprogramacion')).not.toEqual([]);
    expect(findInternalReferenceLeaks('Las reprogramaciones requieren 24 horas')).toEqual([]);
  });

  it('Storage prefija por tenant y rechaza path traversal', () => {
    expect(tenantObjectPath('tenant-a', 'docs/prueba.txt')).toBe('tenant-a/docs/prueba.txt');
    expect(() => tenantObjectPath('tenant-a', '../tenant-b/secreto.txt')).toThrow(/inválida/);
  });
});
