# Handoff — mastra-whatsapp-poc

**Fecha:** 2026-12-15 · **Fase actual:** Fase 0 completada · **Siguiente:** revisión humana y aprobación de Fase 1.

## 1. Estado actual

- Repositorio remoto GitHub (privado): `https://github.com/fernandosanchosamata/mastra-whatsapp-poc` — rama de trabajo única: `main`.
- Se ejecutó **únicamente la Fase 0** del plan de investigación.
- Se creó la estructura documental (`AGENTS.md` actualizado y carpeta `docs/` con 5 archivos).
- **No se modificó código fuente, dependencias, `GOLDEN_CONVERSATIONS.md` ni configuración.** No se ejecutaron llamadas a modelos (gasto LLM: **USD 0**). No se desplegó nada en Cloudflare.
- Baseline de código preservado tal como estaba al iniciar (había cambios previos sin commitear en el árbol de trabajo; no fueron tocados).

## 2. Archivos creados/modificados en esta sesión

| Archivo | Acción | Contenido |
|---|---|---|
| `AGENTS.md` | Actualizado | Objetivo, estado, restricciones, arquitectura baseline, mapa documental, flujo para agentes, comandos, modelos y próximo paso |
| `docs/DISCOVERY_PLAN.md` | Creado | Fases 0–5, tareas, criterios, 8 escenarios prioritarios, plan Cloudflare Workers, estimación de costos y revisión solicitada |
| `docs/CAPABILITY_MATRIX.md` | Creado | Capacidades nativas, estados, evidencias, limitaciones, necesidades propias, hallazgos previos a reproducir |
| `docs/EVAL_SPECIFICATION.md` | Creado | Metodología, capas de prueba, assertions por escenario, uso de juez, criterios de aprobación, aislamiento y control de costos |
| `docs/DECISIONS.md` | Creado | ADR-001 a ADR-009 |
| `docs/HANDOFF.md` | Creado | Este documento |

Archivos del baseline no modificados en Fase 0 (hashes SHA-256 abreviados al inicio de la sesión):
- `src/mastra/agents/agent.ts` — `9BA89C0EDB30EBA4`
- `src/mastra/agents/semantic-agent.ts` — `1DAF2CE9685E7DA0`
- `src/mastra/index.ts` — `6841F69E4DE9588D`

> Nota: el árbol git ya tenía modificaciones previas (`agent.ts`, `index.ts`) y archivos sin trackear (`GOLDEN_CONVERSATIONS.md`, `package-lock.json`, `semantic-agent.ts`) antes de esta Fase 0. No se hizo commit.

## 3. Inventario técnico verificado

- **Entorno:** Windows, Node `v24.22.1`, npm `11.19.1`, repo git.
- **Dependencias instaladas:** `@mastra/core@1.89.0`, `@mastra/memory@1.44.0`, `@mastra/libsql@1.34.0`, `@mastra/duckdb@1.19.4`, `@mastra/observability@1.25.1`, `zod@4.6.7` (declarado `^4.5.0`), `mastra@1.43.0`, `typescript@6.0.3`, `@types/node@26.6.12`.
- **No instalados aún:** `@mastra/hono`, `hono@4`, `@mastra/cloudflare-d1`, `@mastra/evals`, `vitest`.
- **Versiones npm consultadas (2026-12-15):** `@mastra/hono@1.7.31` (peer core >=1.86, hono ^4.13.5), `@mastra/cloudflare-d1@1.5.4` (peer core >=1.76, workers-types), `@mastra/evals@1.10.14` (peer core >=1.0, vitest >=3<6), `vitest@5.1.2`.
- **Skill Mastra:** instalada en `.agents/skills/mastra/` (registrada en `skills-lock.json`, versión `2.6.0`, commit `fc6cd396...`); cargada y usada. No fue necesario (ni se ejecutó) `npx skills add`.
- **Documentación:** embebida revisada en `node_modules/@mastra/core/dist/docs/` y `node_modules/@mastra/deployer/dist/docs/`; guía oficial Cloudflare consultada remotamente (`mastra.ai/integrations/deploy/cloudflare`) el 2026-12-15.
- **Modelos:** verificados con `.agents/skills/mastra/scripts/provider-registry.mjs`:
  - `openrouter/openai/gpt-6-luna` (principal) — existe.
  - `openrouter/anthropic/claude-haiku-5.5` (juez) — existe.
  - Tarifas OpenRouter (catálogo público 2026-12-15): ambos USD 0.10/M entrada, USD 0.50/M salida, caché lectura USD 0.01/M.
- **Secrets:** `.env` local contiene `OPENROUTER_API_KEY` (valor no leído/impreso). `.env.example` solo declara `OPENAI_API_KEY=`; `.env` está en `.gitignore`.
- **Baseline de código:** `agent` comercial con Working Memory Zod (scope thread: servicioActual, edadPaciente, motivosConsulta) y workspace/tools de template; `semanticAgent` con `semanticSchema` (array de intenciones enum) y `errorStrategy: 'strict'`; `mastra` con LibSQLStore/DuckDB observability.
- **Hallazgo Cloudflare:** `@mastra/deployer@1.89.0` no exporta `CloudflareDeployer` en sus tipos; la guía vigente recomienda Worker con Hono adapter + CLI `cf` + D1 + `nodejs_compat`. El entrypoint actual no es compatible con Workers por DuckDB/filesystem local/LibSQL file.

## 4. Comandos ejecutados y resultados

```powershell
git status --short; git log --oneline -5
npm ls --depth=0; node --version; npm --version
node .agents/skills/mastra/scripts/provider-registry.mjs --provider openrouter
npm view @mastra/cloudflare-d1 version   # 1.5.4
npm view @mastra/hono version            # 1.7.31
npm view @mastra/evals version           # 1.10.14
npm view vitest version                  # 5.1.2
Get-FileHash src/mastra/... -Algorithm SHA256
Select-String -Path .env -Pattern '^([A-Z0-9_]+)='   # solo nombres de variables
```

Resultados relevantes: sin errores; no se ejecutó `npm run dev/build` ni tests (no existen aún); no se hicieron llamadas generativas a OpenRouter.

## 5. Tests y evals

- No hay `tests/` ni `evals/` creados todavía.
- No se ejecutaron pruebas ni evals; no hay resultados de tokens/latencia/costo reales.
- Metodología y assertions definidas en `docs/EVAL_SPECIFICATION.md`.
- Escenarios iniciales: GC01, GC04, GC07, GC11, GC26, GC42, GC45, GC46 (31 turnos de cliente).

## 6. Bloqueos y decisiones pendientes

1. **Revisión/aprobación humana de Fase 0** antes de iniciar Fase 1 (`docs/DISCOVERY_PLAN.md` §10).
2. **Autorización de Cloudflare:** cuenta/credenciales de Cloudflare para un entorno de prueba **independiente**, nombre de Worker/D1 dedicados y confirmación de no usar recursos de clientes ni servicios de pago. Sin esto no se puede ejecutar el despliegue de Fase 1.
3. **Autorización de instalación de dependencias:** `@mastra/hono`, `hono@4`, `@mastra/cloudflare-d1`, `@mastra/evals`, `vitest`, `@cloudflare/workers-types`/CLI `cf` (fijar versiones compatibles).
4. **Decisión sobre `CloudflareDeployer`:** confirmado ausente en el paquete instalado; si se desea evaluarlo explícitamente, verificar si existe paquete oficial separado antes de descartarlo definitivamente.
5. **Verificación D1 + Working Memory:** el scope `thread` es el candidato inicial; scope `resource` no figura soportado en D1 según docs de `@mastra/memory`. Validar en Fase 1.
6. **Presupuesto:** estimación base ≈ USD 0.40, reserva recomendada USD 5, tope sin autorización USD 8 (ver `DISCOVERY_PLAN.md` §9). Cualquier ampliación a USD 10 requiere autorización expresa.

## 7. Próximos pasos (tras aprobación)

1. Recibir aprobación de Fase 0 y autorización de recursos Cloudflare de prueba.
2. Iniciar **Fase 1** según `docs/DISCOVERY_PLAN.md` §6: instalar dependencias fijadas, crear Worker aislado con Hono adapter + `cf` + D1, auth de endpoints y secrets, smoke de OpenRouter, historial, Structured Output, WM Zod, tool calling, medición CPU/startup/límites, despliegue remoto de prueba y registro de evidencia en `CAPABILITY_MATRIX.md`/`HANDOFF.md`.
3. Si Fase 1 es viable, continuar Fase 2 con tests en `tests/` y evals en `evals/` según `EVAL_SPECIFICATION.md`, sin superar el presupuesto.
4. Actualizar siempre `HANDOFF.md` al cerrar cada sesión y `CAPABILITY_MATRIX.md` con evidencia reproducible.
