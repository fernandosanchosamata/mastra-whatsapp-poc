import { describe, expect, it } from 'vitest';
import { assertNoInternalCategoryLeaks, findInternalCategoryLeaks } from '../../src/phase2';

describe('guard determinista de categorías internas (GOLDEN §1.3/§4.3)', () => {
  it.each([
    'Contamos con un profesional Senior para tu caso.',
    'La opción SENIOR es la predeterminada.',
    'Existe una alternativa junior más económica.',
    'El servicio Máster tiene mayor especialización.',
    'El mejor servicio es master.',
    'La categoría cat_senior está activa.',
    'Nivel_JUNIOR asignado.',
  ])('detecta fuga en: %s', (message) => {
    expect(findInternalCategoryLeaks(message).length).toBeGreaterThan(0);
    expect(() => assertNoInternalCategoryLeaks(message)).toThrow(/Fuga de categoría interna/);
  });

  it.each([
    'La evaluación cuesta S/480 e incluye 6 sesiones.',
    'La consulta virtual para adultos dura aproximadamente una hora.',
    'La evaluación psicopedagógica para colegios cuesta S/380.',
    'Puedo ayudarte a agendar una consulta regular.',
    'El informe psicológico terapéutico cuesta S/60.',
  ])('acepta mensaje público: %s', (message) => {
    expect(findInternalCategoryLeaks(message)).toEqual([]);
    expect(() => assertNoInternalCategoryLeaks(message)).not.toThrow();
  });
});
