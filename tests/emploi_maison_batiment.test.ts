import { describe, it, expect } from 'vitest';
import {
  HOME_JOB_TYPES,
  BUILDING_JOB_TYPES,
  DOMESTIC_JOB_TYPES,
} from '../src/data/categoriesData';

describe('Emploi Maison & Bâtiment', () => {
  it('contient les métiers du bâtiment demandés', () => {
    for (const j of ['Maçons', 'Plombiers', 'Carreleurs', 'Peintres']) {
      expect(BUILDING_JOB_TYPES).toContain(j);
    }
  });

  it('conserve les métiers de maison existants', () => {
    expect(HOME_JOB_TYPES).toContain('Nounous (garde-bébé)');
    expect(HOME_JOB_TYPES).toContain('Gardiens de nuit / de jour');
  });

  it('la liste complète = maison + bâtiment, sans doublon', () => {
    expect(DOMESTIC_JOB_TYPES).toEqual([...HOME_JOB_TYPES, ...BUILDING_JOB_TYPES]);
    expect(new Set(DOMESTIC_JOB_TYPES).size).toBe(DOMESTIC_JOB_TYPES.length);
  });
});
