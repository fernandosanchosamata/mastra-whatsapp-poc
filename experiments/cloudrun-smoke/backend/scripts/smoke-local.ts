import { createClient } from '@supabase/supabase-js';
import { loadConfig, loadLocalEnvFile } from '../src/config';

/**
 * Verificación local del backend contra Supabase remoto (solo lectura/escritura
 * sintética en el proyecto senses-smoke). Requiere backend en :8080 y seed hecho.
 */
const API = process.env.SMOKE_API_URL ?? 'http://127.0.0.1:8080';
const PASSWORD = process.env.SMOKE_TEST_PASSWORD?.trim() || 'SmokeTest-2026!';

async function login(email: string): Promise<string> {
  loadLocalEnvFile();
  const config = loadConfig();
  const client = createClient(config.supabase.url, config.supabase.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error || !data.session?.access_token) throw new Error(`login ${email} failed: ${error?.message ?? 'no session'}`);
  return data.session.access_token;
}

async function request(
  path: string,
  token: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    // keep text
  }
  return { status: res.status, json };
}

async function main() {
  const health = await fetch(`${API}/health`).then((r) => r.json());
  console.log('health', JSON.stringify(health));

  const tokenA = await login('smoke-a@example.com');
  const tokenB = await login('smoke-b@example.com');
  console.log('login', { userA: tokenA.length > 20, userB: tokenB.length > 20 });

  const thread = `local-${Date.now()}`;
  const chat = await request('/api/chat', tokenA, {
    method: 'POST',
    body: { threadId: thread, message: 'Hola, ¿cuánto cuesta la consulta regular?' },
  });
  console.log('chat', { status: chat.status, json: chat.json });

  const wm = await request(`/api/working-memory?threadId=${thread}`, tokenA);
  console.log('workingMemory', { status: wm.status, json: wm.json });

  const threads = await request('/api/threads', tokenA);
  console.log('threads', { status: threads.status, json: threads.json });

  const cross = await request(`/api/threads/${thread}/messages`, tokenB);
  console.log('crossTenantThreadRead', { status: cross.status, json: cross.json });

  const kbA = await request('/api/knowledge/search', tokenA, {
    method: 'POST',
    body: { query: '¿Con cuánto tiempo se reprograma una cita?', topK: 2 },
  });
  const kbB = await request('/api/knowledge/search', tokenB, {
    method: 'POST',
    body: { query: '¿Con cuánto tiempo se reprograma una cita?', topK: 2 },
  });
  console.log('knowledgeA', { status: kbA.status, json: kbA.json });
  console.log('knowledgeB', { status: kbB.status, json: kbB.json });

  const uploadA = await request('/api/storage/upload', tokenA, {
    method: 'POST',
    body: { path: 'docs/prueba.txt', content: 'archivo sintetico tenant A' },
  });
  console.log('storageUploadA', { status: uploadA.status, json: uploadA.json });
  const signedA = await request('/api/storage/signed-url?path=docs/prueba.txt', tokenA);
  console.log('storageSignedUrlA', { status: signedA.status, hasUrl: typeof (signedA.json as { signedUrl?: string })?.signedUrl === 'string' });
  const signedB = await request('/api/storage/signed-url?path=docs/prueba.txt', tokenB);
  console.log('storageSignedUrlB', { status: signedB.status, json: signedB.json });
}

main().catch((error) => {
  console.error('[smoke-local] failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
