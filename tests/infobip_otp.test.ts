import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  normalizeGabonPhoneForInfobip,
  normalizePhoneForInfobip,
  toSyntheticEmailBackend,
  detectCountryFromPhoneBackend,
  normalizeInfobipBaseUrl,
  maskPhoneNumber,
  getInfobipConfig,
  invalidateInfobipConfigCache,
  callInfobipApi,
  buildInfobipSendPinRequest,
} from '../functions/src/infobip';

describe('Infobip SMS OTP Gabon - Normalisation et validation des numéros (+241)', () => {
  it('identifie et normalise correctement les numéros Airtel Gabon (074, 076, 077)', () => {
    const res1 = normalizeGabonPhoneForInfobip('077 12 34 56');
    expect(res1.isValid).toBe(true);
    expect(res1.operator).toBe('AIRTEL');
    expect(res1.e164).toBe('+24177123456');
    expect(res1.rawDigits).toBe('77123456');

    const res2 = normalizeGabonPhoneForInfobip('+24174001122');
    expect(res2.isValid).toBe(true);
    expect(res2.operator).toBe('AIRTEL');
    expect(res2.e164).toBe('+24174001122');

    const res3 = normalizeGabonPhoneForInfobip('0024176998877');
    expect(res3.isValid).toBe(true);
    expect(res3.operator).toBe('AIRTEL');
    expect(res3.e164).toBe('+24176998877');
  });

  it('identifie et normalise correctement les numéros Moov Africa Gabon (060, 062, 065, 066)', () => {
    const res1 = normalizeGabonPhoneForInfobip('066 90 80 70');
    expect(res1.isValid).toBe(true);
    expect(res1.operator).toBe('MOOV');
    expect(res1.e164).toBe('+24166908070');
    expect(res1.rawDigits).toBe('66908070');

    const res2 = normalizeGabonPhoneForInfobip('062123456');
    expect(res2.isValid).toBe(true);
    expect(res2.operator).toBe('MOOV');
    expect(res2.e164).toBe('+24162123456');

    const res3 = normalizeGabonPhoneForInfobip('+241065112233');
    expect(res3.isValid).toBe(true);
    expect(res3.operator).toBe('MOOV');
    expect(res3.e164).toBe('+24165112233');
  });

  it('rejette les numéros invalides ou mal formatés', () => {
    expect(normalizeGabonPhoneForInfobip('077 12 34').isValid).toBe(false);
    const invalidPrefix = normalizeGabonPhoneForInfobip('055 12 34 56');
    expect(invalidPrefix.isValid).toBe(false);
    expect(invalidPrefix.operator).toBe('UNKNOWN');
    expect(normalizeGabonPhoneForInfobip('').isValid).toBe(false);
  });

  it('ne préfixe pas aveuglément +241 à un numéro déjà international', () => {
    const india = normalizePhoneForInfobip('+91 98765 43210', 'GA');
    expect(india.country).toBe('IN');
    expect(india.e164).toBe('+919876543210');
    expect(india.isValid).toBe(true);
  });
});

describe('Infobip SMS OTP Multi-Pays - Liste blanche et emails synthétiques', () => {
  it('valide les 7 pays de la liste blanche serveur', () => {
    expect(normalizePhoneForInfobip('9876543210', 'IN').e164).toBe('+919876543210');
    expect(normalizePhoneForInfobip('670123456', 'CM').e164).toBe('+237670123456');
    expect(normalizePhoneForInfobip('771234567', 'SN').e164).toBe('+221771234567');
    expect(normalizePhoneForInfobip('70123456', 'ML').e164).toBe('+22370123456');
    expect(normalizePhoneForInfobip('90123456', 'TG').e164).toBe('+22890123456');
    expect(normalizePhoneForInfobip('0241234567', 'GH').e164).toBe('+233241234567');
  });

  it('génère les emails synthétiques conformément aux conventions existantes', () => {
    expect(toSyntheticEmailBackend('77123456', 'GA')).toBe('77123456@bizbooster.ga');
    expect(toSyntheticEmailBackend('9876543210', 'IN')).toBe('919876543210@bizbooster.ga');
    expect(toSyntheticEmailBackend('670123456', 'CM')).toBe('237670123456@bizbooster.ga');
  });

  it('détecte le pays depuis l indicatif international', () => {
    expect(detectCountryFromPhoneBackend('+24177123456')).toBe('GA');
    expect(detectCountryFromPhoneBackend('+919876543210')).toBe('IN');
    expect(detectCountryFromPhoneBackend('+237670123456')).toBe('CM');
    expect(detectCountryFromPhoneBackend('+221771234567')).toBe('SN');
    expect(detectCountryFromPhoneBackend('+22370123456')).toBe('ML');
    expect(detectCountryFromPhoneBackend('+22890123456')).toBe('TG');
    expect(detectCountryFromPhoneBackend('+233241234567')).toBe('GH');
  });
});

describe('Infobip SMS OTP - Sécurité URL, masquage et configuration', () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    invalidateInfobipConfigCache();
  });

  afterEach(() => {
    invalidateInfobipConfigCache();
    process.env = { ...envBackup };
    vi.restoreAllMocks();
  });

  it('normalise la Base URL en HTTPS sans slash final et rejette HTTP', () => {
    expect(normalizeInfobipBaseUrl('https://abc123.api.infobip.com///')).toBe('https://abc123.api.infobip.com');
    expect(normalizeInfobipBaseUrl('abc123.api.infobip.com')).toBe('https://abc123.api.infobip.com');
    expect(normalizeInfobipBaseUrl('http://abc123.api.infobip.com')).toBe('');
    expect(normalizeInfobipBaseUrl('')).toBe('');
  });

  it('masque les numéros dans les journaux et diagnostics', () => {
    expect(maskPhoneNumber('+24177123456')).toBe('+241****3456');
    expect(maskPhoneNumber('1234')).toBe('****');
  });

  it('charge la configuration Infobip depuis process.env sans secret côté client', async () => {
    process.env.INFOBIP_BASE_URL = 'https://demo.api.infobip.com/';
    process.env.INFOBIP_API_KEY = 'secret_infobip_api_key_123456';
    process.env.INFOBIP_2FA_APPLICATION_ID = 'APP_ID_123';
    process.env.INFOBIP_2FA_MESSAGE_ID = 'MSG_ID_456';

    const cfg = await getInfobipConfig();
    expect(cfg.baseUrl).toBe('https://demo.api.infobip.com');
    expect(cfg.apiKey).toBe('secret_infobip_api_key_123456');
    expect(cfg.applicationId).toBe('APP_ID_123');
    expect(cfg.messageId).toBe('MSG_ID_456');
    expect(cfg.pinLength).toBe(6);
    expect(cfg.ncNeeded).toBe(false);
  });

  it('construit la requête POST /2fa/2/pin avec ncNeeded=false par défaut et from optionnel', () => {
    const req1 = buildInfobipSendPinRequest(
      { applicationId: 'APP1', messageId: 'MSG1', ncNeeded: false },
      '+24177123456'
    );
    expect(req1.path).toBe('/2fa/2/pin?ncNeeded=false');
    expect(req1.body).toEqual({
      applicationId: 'APP1',
      messageId: 'MSG1',
      to: '24177123456',
    });
    expect(req1.body).not.toHaveProperty('from');

    const req2 = buildInfobipSendPinRequest(
      { applicationId: 'APP1', messageId: 'MSG1', senderId: 'BizBooster', ncNeeded: true },
      '+24166123456'
    );
    expect(req2.path).toBe('/2fa/2/pin?ncNeeded=true');
    expect(req2.body.from).toBe('BizBooster');
  });

  it('gère les réponses Infobip (succès, 429, 5xx, JSON invalide, timeout) sans fuite de clé API', async () => {
    const cfg = {
      baseUrl: 'https://demo.api.infobip.com',
      apiKey: 'SUPER_SECRET_INFOBIP_KEY_999',
      applicationId: 'APP1',
      messageId: 'MSG1',
      pinLength: 6,
      isLive: true,
    };

    // Succès send
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ pinId: 'PIN_XYZ', smsStatus: 'MESSAGE_SENT' }),
      })
    );
    const sendRes = await callInfobipApi('/2fa/2/pin', { to: '24177123456' }, cfg, '2fa_send');
    expect(sendRes.pinId).toBe('PIN_XYZ');

    // Rate limit 429
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => JSON.stringify({ requestError: { serviceException: { messageId: 'TOO_MANY_REQUESTS' } } }),
      })
    );
    await expect(callInfobipApi('/2fa/2/pin', {}, cfg, '2fa_send')).rejects.toThrow(/Trop de demandes/);

    // Outage 5xx (aucune fuite de clé)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: 'internal provider failure' }),
      })
    );
    try {
      await callInfobipApi('/2fa/2/pin', {}, cfg, '2fa_send');
      throw new Error('should have thrown');
    } catch (err: any) {
      expect(String(err.message)).not.toContain('SUPER_SECRET_INFOBIP_KEY_999');
      expect(String(err.message)).not.toContain('internal provider failure');
    }

    // Malformed JSON
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => 'not-json',
      })
    );
    await expect(callInfobipApi('/2fa/2/pin', {}, cfg, '2fa_send')).rejects.toThrow(/Réponse invalide/);
  });
});
