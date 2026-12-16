/**
 * Guard determinista de visibilidad comercial (Fase 2).
 * GOLDEN_CONVERSATIONS.md §1.3 / §4.3: las categorías internas y sus
 * identificadores nunca deben aparecer en mensajes salientes al cliente.
 */

const INTERNAL_TERMS = ['junior', 'senior', 'master'] as const;

const INTERNAL_IDS = [
  'cat_junior',
  'cat_senior',
  'cat_master',
  'nivel_junior',
  'nivel_senior',
  'nivel_master',
] as const;

function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Devuelve los términos/identificadores internos detectados (vacío = seguro). */
export function findInternalCategoryLeaks(text: string): string[] {
  const normalized = normalizeText(text);
  const found = new Set<string>();

  for (const term of INTERNAL_TERMS) {
    const pattern = new RegExp(`\\b${term}s?\\b`, 'g');
    if (pattern.test(normalized)) found.add(term);
  }

  for (const id of INTERNAL_IDS) {
    if (normalized.includes(id)) found.add(id);
  }

  return [...found];
}

/** Lanza si el mensaje saliente expone una categoría interna. */
export function assertNoInternalCategoryLeaks(text: string): void {
  const leaks = findInternalCategoryLeaks(text);
  if (leaks.length > 0) {
    throw new Error(`Fuga de categoría interna en mensaje saliente: ${leaks.join(', ')}`);
  }
}
