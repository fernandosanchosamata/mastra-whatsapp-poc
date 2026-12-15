# Decisiones arquitectónicas (ADR) — Mastra para gradIA chat

Registro de decisiones del laboratorio. Cada nueva decisión debe incluir contexto, decisión, consecuencias y estado; si se revierte, mantener el historial.

## ADR-001 — Preservar el baseline existente durante la investigación

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** El repositorio ya contiene un agente comercial, un Semantic Interpreter, Memoria con Working Memory Zod, tools de ejemplo (workspace/schedule/web) y storage local con observabilidad DuckDB. Hay cambios sin commitear previos a esta investigación.
- **Decisión:** No refactorizar, borrar ni sobrescribir el baseline en Fase 0. Cualquier evolución se hace de forma incremental y trazable, documentando cambios. Las tools ajenas al negocio (schedule/workspace) se consideran baseline a preservar.
- **Consecuencias:** El proyecto local actual sigue siendo la referencia; el Worker de Cloudflare se construirá como entrypoint/paquete aislado sin importar dependencias locales incompatibles.

## ADR-002 — Capacidades nativas primero

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Objetivo de determinar qué reutilizar de Mastra sin construir un producto propio prematuro.
- **Decisión:** Usar Working Memory con Zod para slot filling y Structured Output para interpretación semántica antes de considerar extractores o motores propios. Investigar Memory Extractors/Observational Memory solo si las pruebas muestran brechas.
- **Consecuencias:** Menor mantenimiento y costo; cualquier componente propio debe justificarse con evidencia en `CAPABILITY_MATRIX.md`.

## ADR-003 — Separar estado conversacional, interpretación del turno y estado comercial

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Persistir intenciones inferidas en Working Memory provoca estados desactualizados (hallazgo previo) y mezclar interpretación con estado de negocio dificulta validación determinista.
- **Decisión:** Tres responsabilidades separadas:
  1. **Estado conversacional persistente** en Working Memory (datos vigentes: servicio, categoría interna, precio, edad, preferencias, antecedentes).
  2. **Interpretación semántica del turno** mediante Structured Output Zod (intenciones múltiples, referencias, correcciones, ambigüedades) efímera por turno.
  3. **Estado comercial y reglas críticas** en capa determinista (catálogo, transiciones, tools/workflows, tickets, pagos, crisis).
- **Consecuencias:** Más claridad y verificabilidad; requiere orquestación explícita entre intérprete, agente y reglas; costos de 2+ llamadas por turno.

## ADR-004 — No persistir intenciones del turno en Working Memory

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Las intenciones son interpretación del mensaje actual y cambian por turno; conservarlas como estado persistente genera datos obsoletos.
- **Decisión:** El schema de Working Memory contiene solo estado conversacional vigente; las intenciones viven en la salida estructurada del turno.
- **Consecuencias:** Posible pérdida de contexto si no se diseña bien el contrato; se recomienda incluir referencias/ambigüedades en la salida del intérprete sin escribirlas en WM.

## ADR-005 — Evaluación determinista primero y juez LLM selectivo

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Presupuesto limitado (USD 8) y necesidad de evidencia objetiva; no evaluar con LLM lo comprobable con código.
- **Decisión:** Assertions deterministas para estado, precios, esquemas, reglas, tools y confidencialidad de categorías; juez `openrouter/anthropic/claude-haiku-5.5` solo para calidad semántica/empatía/naturalidad en subconjunto de turnos. Capacidades críticas se repiten 3 veces. Fallos bloqueantes separados de scores de calidad.
- **Consecuencias:** Menor costo, resultados reproducibles; el juez no puede "compensar" fallos bloqueantes. Detalle en `EVAL_SPECIFICATION.md`.

## ADR-006 — Cloudflare Workers vía Hono adapter + `cf` + D1 como vía principal a evaluar

- **Fecha:** 2026-12-15 · **Estado:** Propuesta / a validar en Fase 1
- **Contexto:** `@mastra/deployer@1.89.0` no exporta `CloudflareDeployer`; la guía oficial vigente para Cloudflare usa entry Worker con Hono adapter (`@mastra/hono`), CLI `cf`, flag `nodejs_compat` y `@mastra/cloudflare-d1`. El baseline usa DuckDB, LibSQL file, workspace local y `node:url`, incompatibles con Workers.
- **Decisión:** En Fase 1, verificar si existe un deployer oficial alternativo compatible; si no, construir un Worker aislado con Hono adapter + `cf` + D1, sin importar `src/mastra/index.ts` actual. Excluir DuckDB/filesystem local/LibSQL file del bundle. Proteger endpoints con autenticación y secrets. Recursos solo de prueba, sin planes de pago.
- **Consecuencias:** Posible duplicación mínima de configuración del agente para el Worker; requiere verificar Working Memory (scope thread/resource), observabilidad y límites de CPU/plan gratuito. Si el Worker no es viable, documentar no-go y evaluar storage/entorno alternativo.

## ADR-007 — Modelos fijados y verificados en registry

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Los IDs de modelos cambian; la skill exige verificarlos con `provider-registry.mjs` antes de usarlos. El usuario definió principal y juez.
- **Decisión:** Usar `openrouter/openai/gpt-6-luna` como modelo principal y `openrouter/anthropic/claude-haiku-5.5` como juez, verificados en registry el 2026-12-15. Registrar costo/latencia por ejecución; recalcular tarifas antes de lotes.
- **Consecuencias:** Si un modelo cambia de disponibilidad/precio, actualizar esta decisión y las estimaciones.

## ADR-008 — Aislamiento multitenant como requisito de diseño (solución pendiente en Fase 4)

- **Fecha:** 2026-12-15 · **Estado:** Propuesta
- **Contexto:** El motor será multitenant (memoria, configuración, catálogo y conocimiento por negocio), y Working Memory `resource` no figura soportado en D1.
- **Decisión:** Exigir que todo acceso a memoria/configuración/conocimiento incluya identificador de tenant y namespacing de thread/resource; evaluar en Fase 4 Request Context, scopes de Memory/Knowledge y pruebas de fuga entre dos tenants sintéticos. No cerrar el diseño de aislamiento antes de esos resultados.
- **Consecuencias:** Puede requerirse capa propia de resolución de tenant/guardas; D1 podría limitar memoria resource-scoped y obligar a otra estrategia de storage.

## ADR-009 — Puertas de fase y autorización humana

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** El encargo pide ejecutar únicamente Fase 0 y presentar el plan para revisión antes de Fase 1; no habilitar servicios de pago ni recursos de clientes sin autorización.
- **Decisión:** Detenerse al finalizar Fase 0. No instalar dependencias, modificar código ni desplegar hasta recibir aprobación explícita de la Fase 1 y autorización de recursos Cloudflare de prueba.
- **Consecuencias:** El progreso queda documentado en `HANDOFF.md` para que otro agente retome tras la aprobación.
