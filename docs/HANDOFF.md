# Handoff — mastra-whatsapp-poc

**Fecha:** 2026-12-15 · **Fase actual:** Fase 1 — smoke local completado; despliegue remoto (paso 1.6) bloqueado por falta de autenticación Cloudflare. **Siguiente:** autorización/login de Cloudflare para desplegar el Worker aislado y completar el smoke remoto.

## 1. Estado actual

- Repositorio remoto GitHub (privado): `https://github.com/fernandosanchosamata/mastra-whatsapp-poc` — rama única `main`.
- **Fase 0** cerrada y publicada (`71870e6`). Aprobación humana para iniciar Fase 1 recibida ("empieza con fase 1").
- **Fase 1 local ejecutada** en `workers/cloudflare-smoke/` (Worker aislado, sin importar el baseline):
  - Worker Hono + `@mastra/hono` (`MastraServer`) + `@mastra/cloudflare-d1` (`D1Store`) + `@mastra/memory` (historial y Working Memory Zod scope `thread`) + agente semántico con Structured Output Zod strict + tool determinista `lookup_test_price`.
  - Endpoints `/api/*` y `/smoke/*` protegidos fail-closed (401 sin token/inválido; `SimpleAuth` adicional en `server.auth`); `/health` público sin datos.
  - Modelo `openrouter/openai/gpt-6-luna` con `apiKey` explícita desde binding `OPENROUTER_API_KEY` (sin `process.env`).
  - Smoke funcional local con `cf dev` (workerd + D1 local persistido en `workers/cloudflare-smoke/.cloudflare/state/`): historial 2+ turnos, Structured Output 2/2, WM Zod (tool y API directa) con persistencia tras reinicio, tool calling, auth.
  - `npm run typecheck` y `npm run build` OK; `cf workers check` ejecutado (perfil local).
  - Servidor `cf dev` detenido al cerrar la sesión.
- **No desplegado en Cloudflare:** `cf auth whoami` devolvió `authenticated: false`. No se usó `--temporary-account` (requiere consentimiento explícito). No se habilitaron servicios pagos. No se tocaron recursos de clientes.
- **Baseline sin modificar** (hashes SHA-256 abreviados verificados al cierre):
  - `src/mastra/agents/agent.ts` — `9BA89C0EDB30EBA4`
  - `src/mastra/agents/semantic-agent.ts` — `1DAF2CE9685E7DA0`
  - `src/mastra/index.ts` — `6841F69E4DE9588D`
- `GOLDEN_CONVERSATIONS.md` sin modificar.

## 2. Archivos creados/modificados en Fase 1

| Archivo | Acción | Contenido |
|---|---|---|
| `workers/cloudflare-smoke/cloudflare.config.ts` | Creado/editado | `defineConfig` con `compatibilityDate: "2026-10-19"`, `compatibilityFlags: ["nodejs_compat"]`, D1 `DB` (`cloudflare-smoke-db`), secrets `OPENROUTER_API_KEY` y `SMOKE_AUTH_TOKEN` |
| `workers/cloudflare-smoke/src/env.ts` | Creado | Tipo `SmokeEnv` (`DB`, `OPENROUTER_API_KEY`, `SMOKE_AUTH_TOKEN`) |
| `workers/cloudflare-smoke/src/mastra.ts` | Creado | `workingMemorySchema` (Zod), `semanticSchema` (Zod strict, enum de intenciones), tool `lookup_test_price`, `createMastra(env)` con `D1Store`, `Memory`, `smokeAgent`, `semanticAgent`, `SimpleAuth`, `logger: false` |
| `workers/cloudflare-smoke/src/app.ts` | Creado | Hono + `MastraServer`, middleware auth fail-closed con comparación en tiempo constante, rutas `/smoke/chat`, `/smoke/structured`, GET/POST `/smoke/working-memory`, `/smoke/storage`, manejo de errores Zod/JSON (400) |
| `workers/cloudflare-smoke/src/app-types.ts` | Creado | Tipo `SmokeHono` |
| `workers/cloudflare-smoke/src/index.ts` | Reemplazado | Entry `ExportedHandler`: `/health` público; cache de promesa de `createApp(env)` por isolate con reset en error; 503 controlado si falla |
| `workers/cloudflare-smoke/README.md` | Creado | Comandos, endpoints, requisitos de secrets locales |
| `workers/cloudflare-smoke/package.json` / `package-lock.json` | Creados | Dependencias: `@mastra/core@^1.89.0`, `@mastra/hono@^1.7.31`, `@mastra/memory@^1.44.0`, `@mastra/cloudflare-d1@^1.5.4`, `hono@^4.13.27`, `zod@^4.6.7`, `@cloudflare/workers-types@^5.20261214.1`; dev: `cf@^1.0.0-beta.21`, `vite@^8.3.0`, `@cloudflare/vite-plugin@2.0.3`, `typescript@^7.0.2` |
| `workers/cloudflare-smoke/tsconfig.json`, `vite.config.ts`, `.gitignore`, `.dev.vars.example` | Creados/scaffold | `.gitignore` ignora `.dev.vars*` excepto `.dev.vars.example` |
| `workers/cloudflare-smoke/.dev.vars` | Creado local (NO commit) | Copia local de `OPENROUTER_API_KEY` + `SMOKE_AUTH_TOKEN` generado (32 bytes aleatorios base64url, 43 chars); valores nunca impresos |
| `docs/CAPABILITY_MATRIX.md` | Actualizado | Versión 1.1; estados/evidencia Fase 1; nueva §4 con evidencia local y métricas |
| `docs/DECISIONS.md` | Actualizado | ADR-006 actualizada (Hono+cf+D1 aceptada local, deployer separado no evaluado); ADR-010 sobre lazy init, secrets por binding y auth en dos capas |
| `docs/DISCOVERY_PLAN.md` | Actualizado | Estado Fase 1 por paso (1.1–1.7), presupuesto/consumo real, riesgo plan gratuito |
| `docs/HANDOFF.md` | Actualizado | Este documento |

> Nota: `workers/cloudflare-smoke/.cloudflare/` (bundle/estado/tipos) y `.dev.vars` existen solo en disco local y están ignorados por git.

## 3. Evidencia del smoke local (2026-12-15)

Entorno: Windows, Node `v24.22.1`, `cf@1.0.0-beta.21`, `cf dev` local (workerd) en `http://localhost:5173`. Todos los datos/threads son sintéticos.

### 3.1 Auth y protección

| Request | Resultado |
|---|---|
| `GET /health` | 200 `{"status":"ok","service":"cloudflare-smoke"}` |
| `GET /api/agents` sin token | 401 |
| `GET /api/agents` token inválido | 401 |
| `GET /api/agents` token válido | 200 (agentes registrados) |
| `GET /smoke/storage` sin token | 401 |
| `GET /smoke/storage` token válido | 200 |

### 3.2 Capacidades (cada una ≥2 ejecuciones; estado en D1 consultado vía binding)

- **Conversation History:** 2 hilos (`smoke-hist-1`, `smoke-hist-2`). Turno 2 del hilo 1 respondió `Ana`; turno 2 del hilo 2 respondió `Te llamas Luis y la consulta normal cuesta S/ 80 PEN.`; turno 3 tras reinicio del proceso respondió `Consulta normal; Luis.`.
- **Structured Output Zod strict:** 2/2 válidos con `semanticSchema` (`valid:true`, `validationError:null`):
  - `["saludar","consultar_precio","consultar_disponibilidad","agradecer"]`
  - `["saludar","consultar_disponibilidad","consultar_duracion","consultar_precio","agradecer","despedirse"]`
- **Working Memory Zod (scope `thread`):**
  - Agente llamó tool `updateWorkingMemory` con `{servicioActual:'consulta'}` y luego `{servicioActual:'evaluacion'}` / corrección a `{servicioActual:'consulta normal'}` (merge conservó campos no mencionados).
  - Escritura directa `POST /smoke/working-memory` en `smoke-hist-1`: `{servicioActual:'evaluacion', edadPaciente:9, motivosConsulta:['dificultades escolares']}` → lectura idéntica.
  - Payload inválido (`edadPaciente:'nueve'`) → 400 por Zod.
  - Escritura directa requiere que la thread exista (`Thread not found` si no); scope `resource` no se probó.
- **Tool Calling:** `lookup_test_price` invocada 3 veces con resultados correctos (`consulta` → 80 PEN; `evaluacion` → 480 PEN) y usada en la respuesta final.
- **D1:** `D1Store` auto-inicializó tablas `mastra_*`; tras reiniciar `cf dev`, `GET /smoke/storage` devolvió `mastra_threads=2`, `mastra_messages=8`, resto de tablas en 0; WM de ambos hilos persistió en metadata de thread. D1 no soporta observabilidad (sin trazas).
- **Persistencia / reinicio:** se mató el proceso `cf dev` y se levantó de nuevo; datos y WM se leyeron intactos desde `.cloudflare/state/v3/d1`.

### 3.3 Rendimiento / límites (local; remoto pendiente)

- Bundle `cf build`: 54 archivos, 26,243,032 bytes sin comprimir (~26.2 MB), 5,990,487 bytes gzip (~6.0 MB). Chunks grandes: `execution-fence` ~5.79 MB, `worker-entry` ~3.94 MB, `dist` ~3.39 MB, `stream` ~2.47 MB, `routes` ~2.28 MB, `netlify` ~2.08 MB (dependencias/imports de Mastra server).
- `cf workers check` local: ventana de perfil 1316 ms, tiempo activo 485 ms, GC 39 ms (aviso de la herramienta: perfil local no predice startup remoto).
- `cf dev` listo en ~19 s (tooling local, no es startup del Worker).
- Latencia por request con LLM (local): 4888, 1838, 2655, 4139, 2917, 3843, 4220 ms (dominada por red/modelo).
- Límites documentados plan gratuito Cloudflare (2026-12-15): 100,000 req/día, **10 ms CPU por request**, 128 MB memoria, 50 subrequests, startup 1 s, Worker 64 MiB. Riesgo alto de CPU/startup para Mastra+Hono+Zod+D1; requiere medición remota y posiblemente Workers Paid (de pago; no habilitado).

### 3.4 Costos LLM Fase 1

- 7 requests HTTP con LLM / 11 steps del modelo (`openrouter/openai/gpt-6-luna`).
- Tokens: 8,283 entrada + 927 salida = 9,210 totales.
- Costo estimado con tarifas verificadas (USD 0.10/M in, USD 0.50/M out): **≈ USD 0.0013**. Gasto acumulado del proyecto: ≈ USD 0.0013 (tope Fase 1 USD 0.50; tope global USD 8).

## 4. Comandos ejecutados (resumen)

```powershell
# En workers/cloudflare-smoke
npm run typecheck          # cf workers types && tsc -> OK
npm run build              # cf build -> OK
cf workers check --outfile .cloudflare/worker-startup.cpuprofile
npm run dev                # cf dev -> http://localhost:5173 (luego detenido)
# Smoke HTTP con token leído de .dev.vars sin imprimirlo:
#   POST /smoke/chat (hilo 1: 2 turnos; hilo 2: 2 turnos + turno 3 tras reinicio)
#   POST /smoke/structured (2 ejecuciones)
#   POST/GET /smoke/working-memory (éxito, inválido 400, lectura tras reinicio)
#   GET /smoke/storage, GET/POST /api/agents (401/401/200), GET /health
cf auth whoami             # authenticated: false
```

Notas: `cf dev` no acepta `--local` ni `--persist-to` (ya es local por defecto y persiste en `.cloudflare/state/`). No se ejecutó `cf deploy`.

## 5. Bloqueos y decisiones pendientes

1. **Deploy remoto (paso 1.6) bloqueado:** falta autenticación Cloudflare (`cf auth whoami` → `authenticated: false`). Opciones que requieren autorización humana explícita:
   - Iniciar sesión en cuenta Cloudflare propia/autorizada (`cf auth login` o perfil/token seguro proporcionado por el usuario) y autorizar la creación de un Worker aislado (`cloudflare-smoke`) + D1 dedicada (`cloudflare-smoke-db`) con secrets cargados por CLI. No usar recursos de clientes ni servicios pagos.
   - O aceptar explícitamente `cf deploy --temporary-account` (cuenta temporal de 60 min; no persistente).
2. **Riesgo plan gratuito:** CPU 10 ms/request y startup 1 s; medir en deploy remoto. Si excede, decidir si se autoriza Workers Paid (~USD 5/mes) o se evalúa alternativa (otro runtime/storage).
3. **Working Memory scope `resource` en D1:** no probado; docs no listan D1 como adaptador con merge atómico. Mantener scope `thread` (con namespacing de tenant en Fase 4) hasta evidencia.
4. **Observabilidad en Workers:** D1 no soporta trazas; smoke usa `logger:false` y métricas de `generate`. Si se requiere trazas/costos persistidos, evaluar composite storage/exporter externo (sin habilitar servicios pagos sin autorización).
5. **`@mastra/deployer-cloudflare@1.3.3`:** existe en npm (peer wrangler ^4, core >=1.86) pero no se instaló/evaluó; la vía Hono + `cf` + D1 es la elegida para el smoke. Revisar solo si se necesita automatizar deploy.
6. **Presupuesto:** gasto real mínimo (≈ USD 0.0013). Mantener tope Fase 1 USD 0.50 y global USD 8 (USD 10 solo con autorización expresa); recalcular tarifas antes de lotes.

## 6. Próximos pasos

1. Obtener autorización/login Cloudflare para el paso 1.6 y desplegar el Worker aislado con D1 y secrets; ejecutar smoke remoto (auth, historial, structured, WM, tool, persistencia) y medir CPU/startup/duración reales.
2. Cerrar documentación de Fase 1 con evidencia remota (o registrar no-go si el plan gratuito/límites no permiten viabilidad) y decidir sobre Workers Paid/alternativa.
3. No iniciar Fase 2 (tests/evals Golden) hasta cerrar o decidir el bloqueo de Fase 1, según el flujo de puertas de fase.
4. Al cerrar cada sesión actualizar `HANDOFF.md`, `CAPABILITY_MATRIX.md`, `DISCOVERY_PLAN.md` y `DECISIONS.md`; commits/push directos a `main`.
