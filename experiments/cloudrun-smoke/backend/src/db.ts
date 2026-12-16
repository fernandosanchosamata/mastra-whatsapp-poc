import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import type { AppConfig } from './config';

/**
 * Pool PostgreSQL acotado por instancia. TLS estricto para Supabase Session Pooler
 * (rejectUnauthorized: true) y sin TLS solo para Supabase local en localhost.
 */
export function createDatabasePool(config: AppConfig): Pool {
  const pool = new Pool({
    connectionString: config.database.connectionString,
    ssl: config.database.ssl,
    max: config.database.poolMax,
    idleTimeoutMillis: config.database.idleTimeoutMillis,
    connectionTimeoutMillis: config.database.connectionTimeoutMillis,
    application_name: 'gradia-cloudrun-smoke',
    options: '-c statement_timeout=15000 -c lock_timeout=5000',
  });
  pool.on('error', (error) => {
    // No imprimir credenciales; solo nombre/mensaje saneado.
    console.error('[cloudrun-smoke] error de pool PostgreSQL:', error.name);
  });
  return pool;
}

export async function queryRows<T extends QueryResultRow>(
  pool: Pool,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query<T>(text, values as never[]);
  return result.rows;
}

export async function withTransaction<T>(
  pool: Pool,
  callback: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // error secundario de rollback: conservar el error original
    }
    throw error;
  } finally {
    client.release();
  }
}

export function redactDatabaseUrl(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    return `${url.protocol}//***@${url.hostname}:${url.port || '5432'}${url.pathname}`;
  } catch {
    return 'postgresql://***';
  }
}
