import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  normalizeBlocklistPhoneDigits,
  normalizeRoleValue,
} from '../functions/src/adminAuth';
import {
  setRegistrationInProgress,
  isRegistrationInProgress,
  setPasswordResetInProgress,
  isPasswordResetInProgress,
  consumeInterruptedPasswordResetFlag,
} from '../src/utils/authSession';
import { enforceIpAndGlobalRateLimit } from '../functions/src/securityHelpers';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('Correctifs audit authentification', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    setRegistrationInProgress(false);
    setPasswordResetInProgress(false);
  });

  it('normalise les numéros gabonais historiques (+2410...) pour la blocklist', () => {
    expect(normalizeBlocklistPhoneDigits('+241074123456')).toBe('24174123456');
    expect(normalizeBlocklistPhoneDigits('00241066123456')).toBe('24166123456');
    expect(normalizeBlocklistPhoneDigits('+241 77 12 34 56')).toBe('24177123456');
    expect(normalizeBlocklistPhoneDigits('+237670123456')).toBe('237670123456');
  });

  it('normalise les variantes de rôles système de manière canonique', () => {
    expect(normalizeRoleValue('super admin')).toBe('SUPER_ADMIN');
    expect(normalizeRoleValue('SUPER-ADMIN')).toBe('SUPER_ADMIN');
    expect(normalizeRoleValue('admin')).toBe('ADMIN');
    expect(normalizeRoleValue('user')).toBe('USER');
    expect(normalizeRoleValue(undefined)).toBe('USER');
  });

  it('synchronise les verrous inscription/reset via localStorage (multi-onglets) et expire proprement', () => {
    expect(isRegistrationInProgress()).toBe(false);
    setRegistrationInProgress(true);
    expect(isRegistrationInProgress()).toBe(true);
    // Simule un TTL expiré dans localStorage
    localStorage.setItem('bizbooster_reg_lock_until', String(Date.now() - 1000));
    setRegistrationInProgress(false);
    localStorage.setItem('bizbooster_reg_lock_until', String(Date.now() - 1000));
    expect(isRegistrationInProgress()).toBe(false);

    // Reset : flag sessionStorage consommé et verrou cross-tab libéré au rechargement
    setPasswordResetInProgress(true);
    expect(isPasswordResetInProgress()).toBe(true);
    expect(consumeInterruptedPasswordResetFlag()).toBe(true);
    expect(isPasswordResetInProgress()).toBe(false);
    expect(consumeInterruptedPasswordResetFlag()).toBe(false);
  });

  it('enforceIpAndGlobalRateLimit applique skipGlobal et ne fail-open pas sur IP unknown', async () => {
    const docs = new Map<string, Record<string, any>>();
    const makeRef = (id: string) => ({ id });
    const mockDb = {
      collection: (col: string) => ({
        doc: (id: string) => makeRef(`${col}/${id}`),
      }),
      runTransaction: async (fn: (tx: any) => Promise<void>) => {
        const tx = {
          get: async (ref: { id: string }) => ({
            exists: docs.has(ref.id),
            data: () => docs.get(ref.id),
          }),
          set: (ref: { id: string }, data: Record<string, any>) => {
            docs.set(ref.id, data);
          },
        };
        await fn(tx);
      },
    } as any;

    // Appel avec skipGlobal=true : ne crée PAS le document global
    await enforceIpAndGlobalRateLimit({
      db: mockDb,
      bucket: 'infobip_send',
      rawIp: 'unknown',
      windowMs: 60_000,
      maxPerIp: 2,
      maxGlobal: 100,
      errorMessage: 'limit',
      skipGlobal: true,
    });
    expect(docs.has('sms_ip_rate_limits/infobip_send_global')).toBe(false);
    expect(docs.size).toBe(1);

    // Appel avec skipIp=true : incrémente uniquement le document global
    await enforceIpAndGlobalRateLimit({
      db: mockDb,
      bucket: 'infobip_send',
      rawIp: 'unknown',
      windowMs: 60_000,
      maxPerIp: 2,
      maxGlobal: 1,
      errorMessage: 'limit',
      skipIp: true,
    });
    expect(docs.has('sms_ip_rate_limits/infobip_send_global')).toBe(true);

    // Second appel global dépassé -> resource-exhausted
    await expect(
      enforceIpAndGlobalRateLimit({
        db: mockDb,
        bucket: 'infobip_send',
        rawIp: 'unknown',
        windowMs: 60_000,
        maxPerIp: 2,
        maxGlobal: 1,
        errorMessage: 'limit',
        skipIp: true,
      })
    ).rejects.toThrow(/Capacité maximale/);
  });
});
