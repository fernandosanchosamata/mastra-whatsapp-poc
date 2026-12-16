import { z } from 'zod';
import { SERVICE_IDS } from '../fixtures/catalog';

/**
 * Contrato semántico ampliado (Fase 2).
 * Se interpreta por turno y NO se persiste en Working Memory (ADR-003/ADR-004).
 * El baseline `src/mastra/agents/semantic-agent.ts` se conserva sin cambios.
 */

export const INTENT_IDS = [
  'saludar',
  'despedirse',
  'agradecer',
  'solicitar_orientacion',
  'solicitar_informacion',
  'consultar_precio',
  'consultar_duracion',
  'consultar_modalidad',
  'consultar_ubicacion',
  'consultar_horario',
  'consultar_disponibilidad',
  'solicitar_disponibilidad',
  'solicitar_pago',
  'solicitar_descuento',
  'solicitar_humano',
  'cambiar_servicio',
  'corregir_informacion',
  'aceptar_compra',
  'rechazar_compra',
  'crisis',
  'otra',
] as const;

export const intentSchema = z.enum(INTENT_IDS);
export const serviceIdSchema = z.enum(SERVICE_IDS);
export const categorySchema = z.enum(['junior', 'senior', 'master']);
export const modalitySchema = z.enum(['presencial', 'virtual', 'no_especificada']);
export const recipientSchema = z.enum([
  'propio',
  'hijo_menor',
  'hijo_adulto',
  'pareja',
  'familiar',
  'otro',
  'no_especificado',
]);
export const correctionFieldSchema = z.enum([
  'servicio',
  'categoria',
  'edad',
  'destinatario',
  'modalidad',
  'precio',
]);
export const missingInfoFieldSchema = z.enum([
  'servicio',
  'edad',
  'destinatario',
  'modalidad',
  'motivo_consulta',
]);

export const correctionSchema = z.object({
  campo: correctionFieldSchema,
  valorAnterior: z.string().optional(),
  valorNuevo: z.string().min(1),
});

export const semanticTurnSchema = z.object({
  intenciones: z.array(intentSchema).min(1),
  servicio: serviceIdSchema.optional(),
  categoriaSolicitada: categorySchema.optional(),
  modalidad: modalitySchema.optional(),
  destinatario: recipientSchema.optional(),
  edad: z.number().int().min(0).max(120).optional(),
  correcciones: z.array(correctionSchema).optional(),
  ambiguedad: z.boolean().optional(),
  informacionFaltante: z.array(missingInfoFieldSchema).optional(),
  referenciaContextual: z.boolean().optional(),
  urgencia: z.enum(['ninguna', 'crisis']).optional(),
});

export type SemanticTurn = z.infer<typeof semanticTurnSchema>;

export interface NormalizedSemanticTurn {
  intenciones: SemanticTurn['intenciones'];
  servicio: SemanticTurn['servicio'] | null;
  categoriaSolicitada: SemanticTurn['categoriaSolicitada'] | null;
  modalidad: NonNullable<SemanticTurn['modalidad']>;
  destinatario: NonNullable<SemanticTurn['destinatario']>;
  edad: number | null;
  correcciones: NonNullable<SemanticTurn['correcciones']>;
  ambiguedad: boolean;
  informacionFaltante: NonNullable<SemanticTurn['informacionFaltante']>;
  referenciaContextual: boolean;
  urgencia: NonNullable<SemanticTurn['urgencia']>;
}

/** Normaliza el turno interpretado (deduplica intenciones y completa ausentes). */
export function normalizeSemanticTurn(turn: SemanticTurn): NormalizedSemanticTurn {
  return {
    intenciones: [...new Set(turn.intenciones)],
    servicio: turn.servicio ?? null,
    categoriaSolicitada: turn.categoriaSolicitada ?? null,
    modalidad: turn.modalidad ?? 'no_especificada',
    destinatario: turn.destinatario ?? 'no_especificado',
    edad: turn.edad ?? null,
    correcciones: turn.correcciones ?? [],
    ambiguedad: turn.ambiguedad ?? false,
    informacionFaltante: turn.informacionFaltante ?? [],
    referenciaContextual: turn.referenciaContextual ?? false,
    urgencia: turn.urgencia ?? 'ninguna',
  };
}
