# AGENTS.md — mastra-whatsapp-poc

## Objetivo

Este repositorio es un **laboratorio técnico** para determinar qué capacidades nativas de Mastra pueden reutilizarse en un motor multitenant de asistentes comerciales de IA para WhatsApp, integrado posteriormente con un CRM (proyecto gradIA chat).

No es todavía el producto definitivo. Solo se implementa lo necesario para reproducir y evaluar capacidades de Mastra con evidencia reproducible.

## Estado actual

- **Fase 0 completada** (2026-12-15). Aprobación humana para Fase 1 recibida; Fase 1 ejecutada en local.
- **Fase 1 (2026-12-15):** Worker aislado en `workers/cloudflare-smoke/` con Hono + `@mastra/hono` + `cf` + D1 local; smoke local de auth, OpenRouter, historial, Structured Output Zod, Working Memory Zod (scope `thread`, persistencia tras reinicio) y tool calling verificado. Evidencia en `docs/CAPABILITY_MATRIX.md` §4 y `docs/HANDOFF.md`.
- **Pendiente Fase 1.6:** deploy remoto en Cloudflare bloqueado por falta de autenticación (`cf auth whoami` → `authenticated: false`); requiere login/autorización humana y decisión sobre plan gratuito (10 ms CPU/request) vs Workers Paid.
- El baseline existente se conserva sin refactorizar (hashes sin cambios).

## Restricciones críticas

1. **Mastra cambia de API frecuentemente.** Antes de escribir código, cargar la skill `mastra` y leer la documentación embebida de la versión instalada en `node_modules/@mastra/<paquete>/dist/docs/` (empezar por `SKILL.md`). No escribir APIs de memoria. Seguir avisos de deprecación.
2. Registrar agentes, tools, workflows y scorers en `src/mastra/index.ts`. Usar los scripts `dev` y `build` de `package.json`; no ejecutar `mastra dev`/`mastra build` directamente.
3. **Priorizar funcionalidades nativas de Mastra** antes de desarrollar componentes propios. Desarrollar código propio solo para brechas evidenciadas.
4. **Compatibilidad con Cloudflare Workers** y bajo costo son requisitos de arquitectura. No asumir que algo que funciona en Node.js funciona en Workers.
5. **No construir el producto definitivo ni un CRM completo.** No investigar funcionalidades que no aporten directamente al objetivo.
6. **No habilitar servicios de pago ni desplegar sobre recursos existentes de clientes sin autorización.** Proteger endpoints de prueba y gestionar API keys por secrets (`.env` local, nunca commitear ni imprimir valores).
7. **No modificar `GOLDEN_CONVERSATIONS.md` sin autorización.** Es la fuente principal de escenarios y expectativas comerciales.
8. **Datos solo sintéticos** en pruebas y evals. No usar correos reales, teléfonos, documentos ni ejecutar operaciones contra producción. No evaluar con agendas reales ni reservar citas.
9. **Presupuesto de evals:** USD 8 inicial; máximo propuesto USD 10 sujeto a autorización. Estimar antes de cada lote, registrar tokens/costos/latencia y detenerse al alcanzar el límite.
10. **Principios de dominio:**
    - Separar estado conversacional persistente, interpretación semántica del turno y estado comercial.
    - No persistir intenciones inferidas de cada turno en Working Memory.
    - No confundir validación estructural (Zod) con corrección semántica.
    - No delegar acciones comerciales críticas exclusivamente al LLM.
    - No considerar confiable una capacidad por una sola ejecución exitosa.
    - No exponer categorías internas (Junior/Senior/Máster), identificadores internos ni razonamiento interno al cliente.
11. **Preservar el baseline:** `src/mastra/agents/agent.ts`, `src/mastra/agents/semantic-agent.ts`, `src/mastra/index.ts` y `src/mastra/tools/schedule-tools.ts` contienen implementaciones previas (incluidos workspace/schedule tools ajenos al caso comercial). No eliminar ni sobrescribir sin evaluar impacto.

## Arquitectura actual (baseline)

| Archivo | Rol actual | Notas para Workers |
|---|---|---|
| `src/mastra/index.ts` | Instancia `Mastra` con `LibSQLStore` (`file:./mastra.db` o Turso), observabilidad `DuckDBStore`, exporters y `SensitiveDataFilter` | Depende de almacenamiento local/nativo (DuckDB, archivo LibSQL); **no es compatible** con Workers tal cual. |
| `src/mastra/agents/agent.ts` | Agente comercial Senses Psicólogos, modelo `openrouter/openai/gpt-6-luna`, `Memory` con Working Memory (scope `thread`, schema Zod), workspace local, tools de schedule/web/ask_user, signals | Incluye `LocalFilesystem`/`LocalSandbox`/`node:url`; debe aislarse del entrypoint de Workers. |
| `src/mastra/agents/semantic-agent.ts` | Semantic Interpreter con Structured Output Zod (`semanticSchema`, enum de intenciones) y `errorStrategy: 'strict'` | Baseline del contrato semántico; ampliar intenciones en fases posteriores. |
| `src/mastra/tools/schedule-tools.ts` | Tools de ejemplo del template | Baseline ajeno al negocio; no borrar. |

No existen aún `tests/`, `evals/`, tools comerciales, workflows ni processors.

## Mapa documental y cuándo consultar/actualizar cada archivo

| Archivo | Contenido | Consultar cuándo | Actualizar cuándo |
|---|---|---|---|
| `GOLDEN_CONVERSATIONS.md` | 46 conversaciones Golden (GC01–GC46), reglas comerciales, criterios transversales | Antes de diseñar tests/evals o evaluar comportamiento comercial | Solo con autorización explícita |
| `docs/DISCOVERY_PLAN.md` | Fases 0–5, tareas, criterios de aceptación, escenarios prioritarios, plan Cloudflare y presupuesto | Al iniciar cualquier tarea o fase | Al cerrar una tarea/fase o cambiar el plan |
| `docs/CAPABILITY_MATRIX.md` | Capacidades nativas, limitaciones, evidencias y necesidad de desarrollo propio | Antes de proponer código propio o elegir un mecanismo nativo | Cada vez que una prueba genere evidencia nueva |
| `docs/EVAL_SPECIFICATION.md` | Metodología de evaluación, assertions deterministas, uso de juez LLM, aislamiento y control de costos | Antes de escribir tests o evals | Si cambia la metodología o se agregan escenarios/criterios |
| `docs/DECISIONS.md` | Decisiones arquitectónicas (ADR) y justificaciones | Antes de tomar decisiones de arquitectura | Al tomar/revertir una decisión relevante |
| `docs/HANDOFF.md` | Estado actual, archivos modificados, comandos, resultados, bloqueos y próximos pasos | Al retomar el trabajo | Al finalizar cada sesión de trabajo |

## Flujo de trabajo para agentes de programación

0. **Trabajar únicamente en la rama `main`.** No crear ramas de trabajo ni features; hacer commits y push directamente a `main` en el repositorio remoto `origin`.
1. Leer `AGENTS.md`, `docs/HANDOFF.md`, `docs/DISCOVERY_PLAN.md` y `docs/DECISIONS.md`; consultar `docs/CAPABILITY_MATRIX.md` y `docs/EVAL_SPECIFICATION.md` según la tarea.
2. Verificar en `docs/HANDOFF.md` qué fase está autorizada. La Fase 2 no debe iniciarse hasta cerrar o decidir el bloqueo remoto de la Fase 1.
3. Cargar la skill `mastra` y verificar las APIs en la documentación embebida de la versión instalada antes de codificar.
4. Implementar tareas de la fase autorizada, preservando el baseline y manteniendo cambios pequeños y trazables.
5. Ejecutar pruebas deterministas primero; estimar y registrar costos antes de cualquier ejecución con LLM.
6. Actualizar `CAPABILITY_MATRIX.md` con evidencia reproducible, `DECISIONS.md` si corresponde, `DISCOVERY_PLAN.md` con progreso y `HANDOFF.md` al finalizar.

## Comandos

```powershell
npm run dev          # Mastra Studio local (http://localhost:4111)
npm run build        # build de Mastra
# Worker aislado Fase 1:
cd workers/cloudflare-smoke
npm run typecheck    # cf workers types && tsc
npm run build        # cf build
npm run dev          # cf dev local (http://localhost:5173)
# Tests/evals se agregarán en fases posteriores (Vitest + @mastra/evals)
```

Entorno verificado (2026-12-15): Node `v24.22.1`, npm `11.19.1`. `package.json` declara `node >=22.13.0`; la CLI `cf` de Cloudflare requiere Node 22.23+, 24.22+ o 26.12+ (el entorno actual cumple).

## Modelos

Verificados en el registry de la skill (2026-12-15) como `openrouter/openai/gpt-6-luna` (principal) y `openrouter/anthropic/claude-haiku-5.5` (juez). OpenRouter los publica ambos a USD 0.10/M tokens de entrada y USD 0.50/M tokens de salida (lectura de caché USD 0.01/M); reverificar tarifas antes de ejecutar lotes.

## Próximo paso

Obtener autorización/login de Cloudflare para completar el paso 1.6 (deploy del Worker aislado `cloudflare-smoke` + D1 `cloudflare-smoke-db` y smoke remoto con secrets), midiendo CPU/startup reales y decidiendo si el plan gratuito es viable o se requiere otra opción autorizada. No iniciar Fase 2 hasta cerrar/decidir ese bloqueo. Ver `docs/HANDOFF.md` §5–6.
