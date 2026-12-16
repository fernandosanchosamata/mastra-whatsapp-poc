# cloudflare-smoke — Worker aislado de Fase 1

Laboratorio mínimo para validar Mastra en Cloudflare Workers con Hono adapter, `cf` CLI y D1. No importa el baseline local (`src/mastra/*`) ni DuckDB/LibSQL/filesystem.

## Requisitos locales

- Node `>=22.23` (probado con `24.22.1`) y `cf` CLI.
- `OPENROUTER_API_KEY` en `.env` de la raíz del repo (ignorado por git).
- `.dev.vars` local en esta carpeta con `OPENROUTER_API_KEY` y `SMOKE_AUTH_TOKEN` (ignorado por git; ver `.dev.vars.example`).

## Comandos

```powershell
cd workers/cloudflare-smoke
npm install
npm run typecheck   # cf workers types && tsc
npm run build       # cf build (bundle en .cloudflare/output)
npm run dev         # cf dev (servidor local en http://localhost:5173)
cf workers check    # perfil de startup local
```

`cf dev` persiste D1 local en `.cloudflare/state/` (ignorado por git).

## Endpoints

Todos los endpoints `/api/*` y `/smoke/*` requieren `Authorization: Bearer <SMOKE_AUTH_TOKEN>` (fallo cerrado: 401 si el token falta/es inválido; 503 si el secret no está configurado). `/health` es público y no expone datos.

| Método | Ruta | Uso |
|---|---|---|
| GET | `/health` | Estado del Worker |
| GET | `/api/agents` | Endpoint estándar de MastraServer (protegido) |
| POST | `/smoke/chat` | `{ threadId, resourceId, message, maxSteps? }` — agente con Memory (historial + WM Zod thread) y tool |
| POST | `/smoke/structured` | `{ text }` — Semantic Interpreter con Structured Output Zod strict |
| GET | `/smoke/working-memory?threadId=&resourceId=` | Lee Working Memory de la thread |
| POST | `/smoke/working-memory` | `{ threadId, resourceId?, workingMemory }` — valida con Zod y escribe vía `memory.updateWorkingMemory` (la thread debe existir) |
| GET | `/smoke/storage` | Lista tablas D1 y conteo de filas |

## Modelo

`openrouter/openai/gpt-6-luna` con API key explícita desde el binding `OPENROUTER_API_KEY` (no `process.env`). Solo datos sintéticos.

## Despliegue de prueba Fase 1

- Worker: `cloudflare-smoke` → `https://cloudflare-smoke.fernandosanchosamata.workers.dev`
- D1: `cloudflare-smoke-db`
- Secrets: cargados con `cf deploy --secrets-file .dev.vars` (nunca commitear `.dev.vars`).
- Smoke remoto verificado el 2026-12-16: auth 401/200, historial 3 turnos, Structured Output 2/2, WM Zod + persistencia tras redeploy, tool calling, D1 con 1 thread / 6 messages, 0 errores en métricas consultadas. Startup remoto 194–262 ms.
- **Plan Free confirmado (2026-12-16):** 9/31 requests del smoke superaron los 10 ms de CPU (máx. 565 ms). El Worker remoto queda como evidencia de despliegue; **no usarlo para carga sostenida**. El desarrollo y las pruebas se hacen en local (`cf dev` + D1 local en `.cloudflare/state/`), donde no aplica el límite de CPU.
