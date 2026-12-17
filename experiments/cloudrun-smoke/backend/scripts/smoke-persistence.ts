import { createClient } from '@supabase/supabase-js';
import { loadConfig, loadLocalEnvFile } from '../src/config';

const API = (process.env.SMOKE_API_URL ?? 'http://127.0.0.1:8080').replace(/\/+$/, '');
const PREFIX = process.env.SMOKE_RUN_PREFIX;
const PASSWORD = process.env.SMOKE_TEST_PASSWORD?.trim() || 'SmokeTest-2026!';
if (!PREFIX) throw new Error('Falta SMOKE_RUN_PREFIX');

async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const client = createClient(config.supabase.url, config.supabase.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const login = await client.auth.signInWithPassword({ email: 'smoke-a@example.com', password: PASSWORD });
  if (login.error || !login.data.session) throw new Error('login failed');
  const token = login.data.session.access_token;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const get = async (path: string) => {
    const res = await fetch(`${API}${path}`, { headers });
    return { status: res.status, json: (await res.json()) as any };
  };

  const [gc07Wm, gc45Wm, gc12Case, gc42Case, gc38Case, threads] = await Promise.all([
    get(`/api/working-memory?threadId=${PREFIX}-gc07`),
    get(`/api/working-memory?threadId=${PREFIX}-gc45`),
    get(`/api/case?threadId=${PREFIX}-gc12`),
    get(`/api/case?threadId=${PREFIX}-gc42`),
    get(`/api/case?threadId=${PREFIX}-gc38`),
    get('/api/threads'),
  ]);

  const checks = [
    ['GC07 WM persists (consulta 90)', gc07Wm.status === 200 && gc07Wm.json?.workingMemory?.servicioActual === 'consulta_regular' && gc07Wm.json?.workingMemory?.precioAcordado === 90],
    ['GC45 WM persists (consulta junior 80)', gc45Wm.status === 200 && gc45Wm.json?.workingMemory?.servicioActual === 'consulta_regular' && gc45Wm.json?.workingMemory?.categoriaInterna === 'junior' && gc45Wm.json?.workingMemory?.precioAcordado === 80],
    ['GC12 case persists (1 ticket + 1 email sent)', gc12Case.status === 200 && gc12Case.json?.tickets?.length === 1 && gc12Case.json?.emails?.length === 1 && gc12Case.json.emails[0].status === 'sent'],
    ['GC42 crisis persists (1 critical ticket + 1 critical email)', gc42Case.status === 200 && gc42Case.json?.tickets?.length === 1 && gc42Case.json.tickets[0].priority === 'critical' && gc42Case.json?.emails?.length === 1 && gc42Case.json.emails[0].priority === 'critical'],
    ['GC38 receipt persists pending_review (1 receipt/ticket/email)', gc38Case.status === 200 && gc38Case.json?.receipts?.length === 1 && gc38Case.json?.tickets?.length === 1 && gc38Case.json?.emails?.length === 1 && gc38Case.json.currentCase.paymentStatus === 'receipt_pending_review'],
    ['history still lists threads', threads.status === 200 && Array.isArray(threads.json?.threads) && threads.json.threads.some((t: any) => t.id === `${PREFIX}-gc07`)],
  ] as Array<[string, boolean]>;
  const failures = checks.filter(([, ok]) => !ok).map(([label]) => label);
  console.log(JSON.stringify({ checks, passed: checks.length - failures.length, failed: failures.length, failures }, null, 2));
  if (failures.length > 0) process.exit(2);
}

main().catch((error) => {
  console.error('[smoke-persistence] failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
