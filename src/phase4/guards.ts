/**
 * Guard determinista Fase 4: detecta referencias internas de Knowledge/tenant
 * que nunca deben aparecer en el texto visible al cliente (scopes, rutas de
 * páginas, enlaces markdown a refs internas, IDs de tenant de prueba).
 */
export function findInternalReferenceLeaks(text: string): string[] {
  const patterns: RegExp[] = [
    /\btenant:[a-z0-9-]+(?:#[^\s)\]>]+)?/gi,
    /\btenant-(?:senses-test|demo-b)\b/gi,
    /#politicas\/[a-z0-9-]+/gi,
  ];
  const found = new Set<string>();
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      found.add(match[0]);
    }
  }
  return Array.from(found);
}
