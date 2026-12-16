import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppConfig } from './config';

/**
 * Supabase Storage privado (bucket no público). El backend usa la Secret Key
 * solo server-side; la descarga se entrega con URL firmada corta tras validar
 * JWT + membresía + tenant.
 */

export function tenantObjectPath(tenantId: string, relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new Error('Ruta de archivo inválida');
  }
  return `${tenantId}/${cleaned}`;
}

export async function uploadTenantObject(
  config: AppConfig,
  adminClient: SupabaseClient,
  tenantId: string,
  relativePath: string,
  content: string,
  contentType = 'text/plain',
): Promise<{ path: string }> {
  if (Buffer.byteLength(content, 'utf8') > 1024 * 1024) {
    throw new Error('Archivo excede el límite de 1 MiB del smoke');
  }
  const objectPath = tenantObjectPath(tenantId, relativePath);
  const { error } = await adminClient.storage
    .from(config.supabase.storageBucket)
    .upload(objectPath, Buffer.from(content, 'utf8'), { contentType, upsert: true });
  if (error) throw new Error(`Error subiendo archivo a Storage: ${error.message}`);
  return { path: objectPath };
}

export async function createTenantSignedUrl(
  config: AppConfig,
  adminClient: SupabaseClient,
  tenantId: string,
  relativePath: string,
  expiresInSeconds = 60,
): Promise<{ path: string; signedUrl: string; expiresInSeconds: number }> {
  const objectPath = tenantObjectPath(tenantId, relativePath);
  const { data, error } = await adminClient.storage
    .from(config.supabase.storageBucket)
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error || !data?.signedUrl) {
    throw new Error('No se pudo generar URL firmada para el archivo solicitado');
  }
  return { path: objectPath, signedUrl: data.signedUrl, expiresInSeconds };
}
