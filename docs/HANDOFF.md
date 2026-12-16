# Handoff — mastra-whatsapp-poc

**Fecha:** 2026-12-16 · **Fase actual:** Fase 2 en curso (local, autorizada por el usuario) · **Siguiente:** integrar contrato semántico/WM en agente local y ejecutar escenarios Golden con registro de costos.

## 1. Estado actual

- Repositorio remoto GitHub (privado): `https://github.com/fernandosanchosamata/mastra-whatsapp-poc` — rama única `main`.
- **Fase 0** cerrada y publicada (`71870e6`). **Fase 1** implementada, desplegada y verificada local y remotamente (commit `4e880ac` + cambios de corrección/documentación de esta sesión).
- **Worker desplegado:** `cloudflare-smoke` en `https://cloudflare-smoke.fernandosanchosamata.workers.dev`, con D1 dedicada `cloudflare-smoke-db` (UUID `11124ca5-c7af-4d05-9beb-10b0a17fbf25`). Secretos `OPENROUTER_API_KEY` y `SMOKE_AUTH_TOKEN` cargados con `cf deploy --secrets-file .dev.vars` (valores nunca impresos ni commiteados).
- **Cuenta Cloudflare:** login OAuth autorizado por el usuario en su cuenta propia. Se crearon **solo recursos nuevos dedicados**. No se modificaron los Workers existentes (`sensespsicologos`, `wa-sensespsicologos`, `wa-eraldo`, `saas-asistente-pilot`) ni las D1 existentes (`senses_bot_db`, `horizontes_bot_db`, `saas_asistente_pilot`). No se habilitaron servicios pagos.
- **Limpieza remota (2026-12-16):** con confirmación del usuario se eliminaron `cloudflare-smoke` y `cloudflare-smoke-db`. Verificado con `cf workers list` / `cf d1 list`: solo quedan los recursos preexistentes intactos. El código del Worker permanece en `workers/cloudflare-smoke/` como evidencia local (no desplegado).
- **Baseline sin modificar** (hashes SHA-256 abreviados al cierre):
  - `src/mastra/agents/agent.ts` — `9BA89C0EDB30EBA4`
  - `src/mastra/agents/semantic-agent.ts` — `1DAF2CE9685E7DA0`
  - `src/mastra/index.ts` — `6841F69E4DE9588D`
- `GOLDEN_CONVERSATIONS.md` sin modificar.

## 2. Archivos creados/modificados en Fase 1

| Archivo | Acción | Contenido |
|---|---|---|
| `workers/cloudflare-smoke/cloudflare.config.ts` | Creado | `compatibilityDate: "2026-10-19"`, `nodejs_compat`, D1 `DB` (`cloudflare-smoke-db`), secrets `OPENROUTER_API_KEY`/`SMOKE_AUTH_TOKEN` |
| `workers/cloudflare-smoke/src/env.ts` | Creado | Tipo `SmokeEnv` |
| `workers/cloudflare-smoke/src/mastra.ts` | Creado | WM Zod (`servicioActual`, `edadPaciente`, `motivosConsulta`), `semanticSchema` strict, tool `lookup_test_price`, `createMastra(env)` con `D1Store`, `Memory`, agentes y `SimpleAuth` |
| `workers/cloudflare-smoke/src/app.ts` | Creado | Hono + `MastraServer`, auth fail-closed en `/api/*` y `/smoke/*`, rutas `/smoke/chat`, `/smoke/structured`, GET/POST `/smoke/working-memory`, `/smoke/storage`; filtro D1 excluye tablas internas `_cf_%` |
| `workers/cloudflare-smoke/src/app-types.ts` | Creado | Tipo `SmokeHono` |
| `workers/cloudflare-smoke/src/index.ts` | Reemplazado | Entry `ExportedHandler`; `/health` público; app Mastra con init perezoso por isolate (promesa cacheada, reset en error) |
| `workers/cloudflare-smoke/README.md` | Creado | Comandos, endpoints, requisitos de secrets locales |
| `workers/cloudflare-smoke/package.json` / `package-lock.json` | Creados | Dependencias fijadas de Mastra/Hono/D1/Zod/Cloudflare |
| `workers/cloudflare-smoke/tsconfig.json`, `vite.config.ts`, `.gitignore`, `.dev.vars.example` | Creados | `.dev.vars*` ignorado salvo `.dev.vars.example`; `.cloudflare/` ignorado |
| `docs/CAPABILITY_MATRIX.md` | Actualizado | v1.2; evidencia local+remota, CPU/plan, D1, costos |
| `docs/DECISIONS.md` | Actualizado | ADR-006 y ADR-010 con validación remota y riesgos de CPU |
| `docs/DISCOVERY_PLAN.md` | Actualizado | Fase 1 1.1–1.7 completada; presupuesto/consumo; riesgo CPU |
| `docs/HANDOFF.md` | Actualizado | Este documento |
| `AGENTS.md` | Actualizado | Estado Fase 1, comandos del Worker y próximo paso |

> `workers/cloudflare-smoke/.dev.vars` y `.cloudflare/` existen solo en disco local y están ignorados por git.

## 3. Evidencia local (2026-12-15, `cf dev` + D1 local)

- `npm run typecheck` y `npm run build` OK.
- Auth: `/health` 200; `/api/agents` 401 sin token, 401 token inválido, 200 válido; `/smoke/storage` 401/200.
- Historial: 2 hilos con 2+ turnos; recordó “Ana” y “Luis”, corrigió servicio; persistió tras reiniciar `cf dev` (`mastra_threads=2`, `mastra_messages=8`).
- Structured Output Zod strict: 2/2 válidos con múltiples intenciones.
- WM Zod scope `thread`: tool `updateWorkingMemory` (merge) y API directa; payload inválido 400; persistió tras reinicio.
- Tool calling: `lookup_test_price` (consulta S/80; evaluación S/480) en 3 turnos.
- Bundle: 26.2 MB sin comprimir / 6.0 MB gzip. `cf workers check` local: startup 1316 ms ventana / 485 ms activo. Latencia local con LLM: 1.84–4.89 s.

## 4. Evidencia remota (2026-12-16, Cloudflare Workers + D1 remota)

- **Deploy:** `cf deploy --secrets-file .dev.vars` OK. Upload 25,627.99 KiB / gzip 5,850.11 KiB. **Worker Startup Time: 194 ms** (primer deploy) y **262 ms** (redeploy). Versiones: `68d0da3c-6663-4050-885a-b1ba46543e29` y `7f09837e-2c23-4fb5-9e19-c213ce33ba24`.
- **Auth tras redeploy:** `/health` 200; `/api/agents` 401/401/200; `/smoke/storage` 401/200.
- **Historial:** hilo `remote-hist-1`, 3 turnos; turno 2 recordó “Carla”; tras redeploy el turno 3 respondió “Evaluación, 9 años, Carla.”.
- **Structured Output:** 2/2 válidos (`['saludar','consultar_precio','consultar_disponibilidad','agradecer']`; `['saludar','consultar_duracion','solicitar_pago','despedirse']`).
- **WM Zod:** tool `updateWorkingMemory`; escritura directa `{servicioActual:'evaluacion', edadPaciente:9, motivosConsulta:['dificultades escolares']}`; payload inválido 400; WM intacta tras redeploy.
- **Tool Calling:** `lookup_test_price` devolvió evaluación 480 PEN y se usó en la respuesta; `updateWorkingMemory` invocada.
- **D1:** `cf d1 query` directo mostró tablas `mastra_*` y 1 thread / 6 messages / 0 resources. Se corrigió `/smoke/storage` para excluir `_cf_KV` (el filtro inicial devolvía 500).
- **CPU / errores (detalle en `CAPABILITY_MATRIX.md` §4.2):** 31 requests, **0 errores**, ~1.26 s de CPU total; **9 requests (29 %) superaron 10 ms**, máximo **565 ms** (chat con tool calling), 291 ms y 156 ms en chats siguientes, 42–89 ms en Structured Output/Working Memory y 0.3–3.2 ms en `/health`/401. **Plan Free confirmado por el usuario (2026-12-16):** el límite es 10 ms CPU/request; no hubo 1102 por rollover y bajo volumen, no porque no aplique. Deploy remoto no viable para carga sostenida.
- **Latencias wall con LLM:** primer chat en frío ~17.1 s; siguientes ~5.0–11.4 s (red/modelo + D1 + orquestación).
- **Costo LLM:** 12 requests HTTP (7 local + 5 remotos) / 19 steps; 13,527 tokens entrada + 1,347 salida = 14,874 totales; **≈ USD 0.0020** con tarifas 0.10/0.50 USD por millón. Muy por debajo del tope Fase 1 (USD 0.50) y global (USD 8).

## 5. Comandos ejecutados (resumen)

```powershell
# En workers/cloudflare-smoke
npm run typecheck
npm run build
cf workers check --outfile .cloudflare/worker-startup.cpuprofile
npm run dev                      # local; detenido al cerrar
cf d1 create --name cloudflare-smoke-db
cf deploy --secrets-file .dev.vars --message "phase-1-smoke-local"
cf deploy --secrets-file .dev.vars --message "phase-1-smoke-remote-fix"
cf d1 query 11124ca5-c7af-4d05-9beb-10b0a17fbf25 --sql "SELECT ..."
cf auth whoami
```

Smoke HTTP remoto con token leído de `.dev.vars` sin imprimirlo: health, `/api/agents` (401/401/200), `/smoke/storage` (401/200), `/smoke/chat` (3 turnos), `/smoke/structured` (2), GET/POST `/smoke/working-memory` (éxito, inválido 400, lectura tras redeploy). La consulta de CPU se hizo vía API GraphQL de Cloudflare con el token OAuth local, sin imprimirlo ni commitearlo.

## 6. Fase 2 en curso — Conversation Management (determinista, 2026-12-16)

Autorización humana recibida para continuar Fase 2 en local. Se instaló `vitest@5.1.2` (devDependency fijada, script `npm test`) y se creó el núcleo determinista bajo `src/phase2/` (sin tocar el baseline; hashes verificados):

| Archivo | Contenido |
|---|---|
| `src/phase2/fixtures/catalog.ts` | Catálogo sintético (GOLDEN §1.1), `resolveQuote`/`quote`, formato público, `selectCategory` (`senior` por defecto; económica solo explícita y estrictamente más barata; mayor especialización solo explícita) |
| `src/phase2/guards/visibility.ts` | Guard determinista contra fuga de categorías internas (`junior`/`senior`/`master`/`máster` e IDs), normalizando tildes |
| `src/phase2/schemas/semantic.ts` | Contrato semántico ampliado: 21 intenciones, multi-intención, correcciones, ambigüedad, información faltante, modalidad, destinatario, edad, crisis, referencias contextuales; `normalizeSemanticTurn` |
| `src/phase2/schemas/working-memory.ts` | WM Zod `.strict()` con slots comerciales; rechaza `intenciones` y claves desconocidas; merge determinista; `toPublicPromptContext` sin categoría interna |
| `src/phase2/index.ts` | Barrel de exports |
| `tests/phase2/*.test.ts` | 5 archivos / 44 tests deterministas: catálogo, política, schema semántico, WM, visibilidad y checks Golden (GC04, GC07, GC26, GC29, GC30, GC42, GC45, GC46) |
| `vitest.config.ts` | Config Vitest (`tests/**/*.test.ts`, entorno node) |

Evidencia: `npm test` → **5 passed / 44 tests passed / 0 fail (907 ms)**; `npx tsc --noEmit` → OK. Sin llamadas LLM ni costo. Detalle en `CAPABILITY_MATRIX.md` §5; decisión en `DECISIONS.md` ADR-012.

## 7. Bloqueos y decisiones pendientes

1. **CPU / plan (resuelto):** el usuario confirmó **Workers Free** (10 ms CPU/request). El smoke midió 9/31 requests por encima del límite (máx. 565 ms), así que el Worker remoto queda como **evidencia**, no como entorno de pruebas ni de producción. Decisión en ADR-011: desarrollo y pruebas en local (`cf dev` + D1 local); producción requerirá Workers Paid (USD 5/mes + USD 0.02/M CPU-ms) u otro runtime, con autorización expresa.
2. **Working Memory scope `resource` en D1:** no probado; se usó scope `thread` con persistencia verificada. Mantener `thread` + namespacing de tenant hasta evidencia.
3. **Observabilidad:** D1 no soporta trazas; smoke usa `logger: false` y métricas devueltas por `generate`. CPU/errores se consultaron externamente con GraphQL. Si se requieren trazas/costos persistidos, evaluar composite storage/exporter externo.
4. **`@mastra/deployer-cloudflare@1.3.3`:** existe en npm (peer wrangler ^4, core >=1.86) pero no se instaló/evaluó; `cf deploy` + Worker propio funcionó. Revisar solo si se necesita automatizar el despliegue.
5. **Recursos de prueba:** eliminados (2026-12-16). No hay recursos remotos de este PoC; los preexistentes quedaron intactos.
6. **Presupuesto:** gasto real ≈ USD 0.0020. Mantener topes Fase 1 USD 0.50 y global USD 8 (USD 10 solo con autorización expresa); recalcular tarifas antes de lotes. Los tests deterministas de Fase 2 no tienen costo.
7. **Fase 2 pendiente de integración LLM:** el contrato/WM/fixture deterministas están probados, pero aún no se validó con el agente Mastra local ni con ejecuciones multi-turno reales; definir estimación de lote y tope antes de llamar al modelo.

## 8. Próximos pasos

1. Continuar Fase 2 en local: crear agente/configuración local de Fase 2 (sin tocar el baseline) que use el contrato semántico ampliado y WM Zod; probar persistencia real (LibSQL local o `cf dev` + D1 local) y scope `thread` vs `resource`.
2. Ejecutar escenarios Golden seleccionados (GC01, GC04, GC07, GC26, GC42, GC45, GC46) con estimación y registro de tokens/costos/latencia por lote, topes Fase 2 y global; revisar consistencia de multi-intención, correcciones y `updateWorkingMemory` en 3 repeticiones.
3. Aplicar el guard de visibilidad y los checks deterministas como bloqueantes antes de cualquier juez LLM; solo investigar Memory Extractors/Observational Memory si aparece una brecha evidenciada.
4. Al cerrar cada sesión actualizar `HANDOFF.md`, `CAPABILITY_MATRIX.md`, `DISCOVERY_PLAN.md` y `DECISIONS.md`; commits/push directos a `main`.
