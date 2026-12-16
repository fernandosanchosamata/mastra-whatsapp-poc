import { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { API_BASE_URL, supabase } from './supabase';

interface ThreadSummary {
  id: string;
  title: string | null;
  updatedAt?: string;
}

interface ChatResponse {
  threadId: string;
  response: string;
  workingMemory?: Record<string, unknown> | null;
  toolCalls?: string[];
  control?: {
    currentCase?: Record<string, unknown>;
    tickets?: unknown[];
    emails?: unknown[];
    receipts?: unknown[];
  };
}

function extractText(message: unknown): string {
  if (typeof message === 'string') return message;
  if (!message || typeof message !== 'object') return '';
  const record = message as Record<string, unknown>;
  const content = record.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const p = part as Record<string, unknown>;
          return typeof p.text === 'string' ? p.text : '';
        }
        return '';
      })
      .join('');
  }
  if (content && typeof content === 'object') {
    const c = content as Record<string, unknown>;
    if (typeof c.text === 'string') return c.text;
    if (Array.isArray(c.parts)) {
      return c.parts
        .map((part) => (part && typeof part === 'object' && typeof (part as { text?: string }).text === 'string' ? (part as { text: string }).text : ''))
        .join('');
    }
  }
  return '';
}

function newThreadId(): string {
  return `chat-${Date.now()}`;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [threadId, setThreadId] = useState<string>(() => newThreadId());
  const [messages, setMessages] = useState<Array<{ role: string; text: string }>>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastMeta, setLastMeta] = useState<ChatResponse | null>(null);

  const token = session?.access_token;
  const headers = useMemo(
    () => ({
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    }),
    [token],
  );

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  async function loadThreads() {
    if (!token) return;
    const res = await fetch(`${API_BASE_URL}/api/threads`, { headers });
    if (!res.ok) return;
    const data = (await res.json()) as { threads: ThreadSummary[] };
    setThreads(data.threads);
  }

  async function loadMessages(id: string) {
    if (!token) return;
    setThreadId(id);
    setLastMeta(null);
    const res = await fetch(`${API_BASE_URL}/api/threads/${encodeURIComponent(id)}/messages`, { headers });
    if (!res.ok) {
      setMessages([]);
      return;
    }
    const data = (await res.json()) as { messages: unknown[] };
    setMessages(
      data.messages
        .map((message) => {
          const record = message as { role?: string };
          return { role: record.role ?? 'assistant', text: extractText(message) };
        })
        .filter((message) => message.text.trim().length > 0),
    );
  }

  useEffect(() => {
    if (session) void loadThreads();
  }, [session?.access_token]);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    setAuthError('');
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) setAuthError(signInError.message);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    setThreads([]);
    setMessages([]);
    setLastMeta(null);
  }

  async function handleSend(event: React.FormEvent) {
    event.preventDefault();
    if (!input.trim() || busy) return;
    setBusy(true);
    setError('');
    const message = input.trim();
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', text: message }]);
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ threadId, message }),
      });
      const data = (await res.json()) as ChatResponse & { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Error HTTP ${res.status}`);
        return;
      }
      setLastMeta(data);
      setMessages((prev) => [...prev, { role: 'assistant', text: data.response }]);
      void loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de red');
    } finally {
      setBusy(false);
    }
  }

  if (!session) {
    return (
      <main className="login">
        <h1>gradIA chat — Smoke</h1>
        <p>Login sintético con Supabase Auth</p>
        <form onSubmit={handleLogin}>
          <input type="email" placeholder="email sintético" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <input type="password" placeholder="contraseña" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button type="submit">Ingresar</button>
        </form>
        {authError && <p className="error">{authError}</p>}
      </main>
    );
  }

  return (
    <main className="layout">
      <aside>
        <div className="account">
          <strong>{session.user.email}</strong>
          <button onClick={handleLogout}>Logout</button>
        </div>
        <button
          onClick={() => {
            setThreadId(newThreadId());
            setMessages([]);
            setLastMeta(null);
          }}
        >
          Nueva conversación
        </button>
        <h2>Historial</h2>
        <ul>
          {threads.map((thread) => (
            <li key={thread.id}>
              <button className={thread.id === threadId ? 'active' : ''} onClick={() => void loadMessages(thread.id)}>
                {thread.title ?? thread.id}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="chat">
        <header>
          <h1>gradIA chat — Smoke</h1>
          <code>{threadId}</code>
        </header>
        <div className="messages">
          {messages.map((message, index) => (
            <div key={index} className={`bubble ${message.role}`}>
              {message.text}
            </div>
          ))}
          {busy && <div className="bubble assistant">…</div>}
        </div>
        {error && <p className="error">{error}</p>}
        <form className="composer" onSubmit={handleSend}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escribe tu mensaje…" disabled={busy} />
          <button type="submit" disabled={busy || !input.trim()}>
            Enviar
          </button>
        </form>
        {lastMeta && (
          <details className="meta">
            <summary>Estado del smoke</summary>
            <pre>{JSON.stringify({ workingMemory: lastMeta.workingMemory, toolCalls: lastMeta.toolCalls, control: lastMeta.control }, null, 2)}</pre>
          </details>
        )}
      </section>
    </main>
  );
}
