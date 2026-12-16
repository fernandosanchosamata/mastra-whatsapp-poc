import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Pool } from 'pg';
import type { AppConfig } from './config';

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly status: 401 | 403,
    public readonly code: string,
  ) {
    super(message);
  }
}

export interface VerifiedUser {
  id: string;
  email?: string;
}

export function createSupabaseClients(config: AppConfig): {
  authClient: SupabaseClient;
  adminClient: SupabaseClient;
} {
  const authClient = createClient(config.supabase.url, config.supabase.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const adminClient = createClient(config.supabase.url, config.supabase.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { authClient, adminClient };
}

/**
 * Verifica el access token contra Supabase Auth usando la Publishable Key.
 * Evita depender de JWT secret legacy o de firmas HS256; Supabase valida
 * expiración, firma y usuario. No se confía en claims enviados libremente.
 */
export async function verifySupabaseAccessToken(
  authClient: SupabaseClient,
  token: string,
): Promise<VerifiedUser> {
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    throw new AuthError('Token inválido o expirado', 401, 'invalid_token');
  }
  const user: User = data.user;
  return { id: user.id, email: user.email ?? undefined };
}

/**
 * Resuelve tenant desde la identidad autenticada + tabla de membresías.
 * Nunca acepta tenantId desde body/query/headers libres.
 */
export async function resolveTenantForUser(pool: Pool, userId: string): Promise<string> {
  const result = await pool.query(
    `select tenant_id
       from smoke_tenant_members
      where user_id = $1 and status = 'active'
      order by tenant_id`,
    [userId],
  );
  if (result.rows.length === 0) {
    throw new AuthError('El usuario no pertenece a ningún negocio activo', 403, 'tenant_not_found');
  }
  if (result.rows.length > 1) {
    // Para el smoke cada usuario sintético pertenece a un único tenant.
    // Si hay múltiples, se rechaza en lugar de elegir por el cliente.
    throw new AuthError('Usuario con múltiples negocios; selección no soportada en el smoke', 403, 'tenant_ambiguous');
  }
  return String(result.rows[0].tenant_id);
}
