import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

/**
 * Configuración del smoke de infraestructura.
 * - Claves Supabase nuevas: Publishable Key + Secret Key (no legacy anon/service_role).
 * - DATABASE_URL: Session Pooler (puerto 5432) con TLS y validación de certificado.
 * - Pool limitado por instancia (PostgresStore/Memory + queries propias + PgVector).
 */

export interface AppConfig {
  port: number;
  nodeEnv: string;
  openRouterApiKey: string;
  openRouterModel: string;
  corsOrigins: string[];
  supabase: {
    url: string;
    publishableKey: string;
    secretKey: string;
    storageBucket: string;
  };
  database: {
    connectionString: string;
    ssl: false | ConnectionOptions;
    poolMax: number;
    vectorPoolMax: number;
    idleTimeoutMillis: number;
    connectionTimeoutMillis: number;
  };
  embeddings: {
    enabled: boolean;
    apiKey?: string;
    baseUrl: string;
    model: string;
    dimensions: number;
  };
}

export function loadLocalEnvFile(path = '.env'): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line
      .slice(eq + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Falta variable de entorno requerida: ${name}`);
  return value;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} debe ser un entero positivo`);
  }
  return parsed;
}

export function buildSslConfig(databaseUrl: string, env: NodeJS.ProcessEnv): {
  ssl: false | ConnectionOptions;
  isLocal: boolean;
  connectionStringForPg: string;
} {
  const parsed = new URL(databaseUrl);
  const hostname = parsed.hostname.toLowerCase();
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
  if (isLocal) return { ssl: false, isLocal: true, connectionStringForPg: databaseUrl };

  // Supabase Session Pooler: exigir puerto 5432 (no Transaction Pooler 6543).
  if (hostname.includes('pooler.supabase.com') && parsed.port && parsed.port !== '5432') {
    throw new Error(
      'DATABASE_URL debe usar el Session Pooler de Supabase en el puerto 5432 (TLS), no Transaction Pooler',
    );
  }

  // Nunca permitir que sslmode del URL desactive o degrade la validación del certificado.
  const sslmode = parsed.searchParams.get('sslmode')?.toLowerCase();
  if (sslmode && !['require', 'verify-ca', 'verify-full'].includes(sslmode)) {
    throw new Error(
      'DATABASE_URL usa un sslmode inseguro; el smoke exige TLS con validación de certificado (rejectUnauthorized)',
    );
  }
  // Quitar sslmode para que pg use el objeto ssl explícito con rejectUnauthorized: true.
  parsed.searchParams.delete('sslmode');

  let ca: string | undefined;
  if (env.DATABASE_SSL_CA_PATH) {
    ca = readFileSync(env.DATABASE_SSL_CA_PATH, 'utf8');
  } else if (env.DATABASE_SSL_CA) {
    ca = env.DATABASE_SSL_CA.replace(/\\n/g, '\n');
  }

  const ssl: ConnectionOptions = { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
  return { ssl, isLocal: false, connectionStringForPg: parsed.toString() };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const supabaseUrl = requireEnv(env, 'SUPABASE_URL').replace(/\/+$/, '');
  const publishableKey = requireEnv(env, 'SUPABASE_PUBLISHABLE_KEY');
  const secretKey = requireEnv(env, 'SUPABASE_SECRET_KEY');

  if (!publishableKey.startsWith('sb_publishable_')) {
    throw new Error('SUPABASE_PUBLISHABLE_KEY debe ser la nueva Publishable Key (sb_publishable_...); no usar claves legacy');
  }
  if (!secretKey.startsWith('sb_secret_')) {
    throw new Error('SUPABASE_SECRET_KEY debe ser la nueva Secret Key (sb_secret_...); no usar claves legacy');
  }

  const databaseUrl = requireEnv(env, 'DATABASE_URL');
  const { ssl, connectionStringForPg } = buildSslConfig(databaseUrl, env);
  const poolMax = parsePositiveInt(env.PG_POOL_MAX, 4, 'PG_POOL_MAX');
  const vectorPoolMax = parsePositiveInt(env.PG_VECTOR_POOL_MAX, 1, 'PG_VECTOR_POOL_MAX');
  if (poolMax + vectorPoolMax > 10) {
    throw new Error('PG_POOL_MAX + PG_VECTOR_POOL_MAX excede el límite configurado por instancia (máx. 10)');
  }

  const embeddingKey = env.EMBEDDINGS_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || undefined;
  const embeddingsModel = env.EMBEDDINGS_MODEL?.trim() || 'text-embedding-3-small';
  const dimensions = parsePositiveInt(env.EMBEDDINGS_DIMENSIONS, 1536, 'EMBEDDINGS_DIMENSIONS');

  return {
    port: parsePositiveInt(env.PORT, 8080, 'PORT'),
    nodeEnv: env.NODE_ENV?.trim() || 'development',
    openRouterApiKey: requireEnv(env, 'OPENROUTER_API_KEY'),
    openRouterModel: env.OPENROUTER_MODEL?.trim() || 'openrouter/openai/gpt-6-luna',
    corsOrigins: (env.CORS_ORIGINS?.trim() || 'http://localhost:5173')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    supabase: {
      url: supabaseUrl,
      publishableKey,
      secretKey,
      storageBucket: env.SUPABASE_STORAGE_BUCKET?.trim() || 'gradia-smoke-private',
    },
    database: {
      connectionString: connectionStringForPg,
      ssl,
      poolMax,
      vectorPoolMax,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    },
    embeddings: {
      enabled: Boolean(embeddingKey),
      apiKey: embeddingKey,
      baseUrl: (env.EMBEDDINGS_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      model: embeddingsModel,
      dimensions,
    },
  };
}
