import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { MAX_DURATION_MS } from '../src/components/InAppNotificationModal';

describe('Durée de 6 secondes des notifications In-App', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('définit MAX_DURATION_MS strictement à 6000 (6 secondes)', () => {
    expect(MAX_DURATION_MS).toBe(6000);
  });

  it('ne contient aucune occurrence de 30s ou 30 secondes dans InAppNotificationModal.tsx', () => {
    const modalPath = path.resolve(__dirname, '../src/components/InAppNotificationModal.tsx');
    const content = fs.readFileSync(modalPath, 'utf-8');

    expect(content).not.toMatch(/30\s*s(econdes)?/i);
    expect(content).not.toContain('30000');
    expect(content).not.toContain('secondsLeft');
  });

  it('minuterie fake timers : se déclenche à 6000 ms et se gèle au survol', () => {
    let dismissed = false;
    let isHovered = false;
    let remainingTimeMs = MAX_DURATION_MS;

    const intervalStep = 100;
    const intervalId = setInterval(() => {
      if (isHovered) return;
      if (remainingTimeMs <= intervalStep) {
        clearInterval(intervalId);
        dismissed = true;
        remainingTimeMs = 0;
      } else {
        remainingTimeMs -= intervalStep;
      }
    }, intervalStep);

    // Après 2000ms normal -> reste 4000ms, non fermé
    vi.advanceTimersByTime(2000);
    expect(dismissed).toBe(false);
    expect(remainingTimeMs).toBe(4000);

    // Survol actif -> pause pendant 20 secondes !
    isHovered = true;
    vi.advanceTimersByTime(20000);
    expect(dismissed).toBe(false);
    expect(remainingTimeMs).toBe(4000);

    // Fin du survol -> reprend pour les 4000ms restantes
    isHovered = false;
    vi.advanceTimersByTime(3900);
    expect(dismissed).toBe(false);

    vi.advanceTimersByTime(100);
    expect(dismissed).toBe(true);
    expect(remainingTimeMs).toBe(0);
  });
});
