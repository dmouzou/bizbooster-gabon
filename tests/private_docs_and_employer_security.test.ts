import { describe, it, expect } from 'vitest';
import {
  isValidPrivateDocumentRef,
  sanitizeHttpsUrl,
  CV_VISIBILITY_OPTIONS,
  getAdContactPhones,
} from '../src/utils/privateDocs';
import { FORBIDDEN_AD_CREATE_KEYS, sanitizeAdForCreation } from '../src/utils/ads';

describe('Private Documents, CV Visibility & Verified Employer Helpers', () => {
  it('validates private storage paths and rejects path traversal or unsafe URLs', () => {
    expect(isValidPrivateDocumentRef('kyc/uid_123/cni_recto.jpg', ['kyc'])).toBe(true);
    expect(isValidPrivateDocumentRef('business_verifications/uid_123/rccm.pdf', ['business_verifications'])).toBe(true);
    expect(isValidPrivateDocumentRef('cvs/uid_123/cv.pdf', ['cvs'])).toBe(true);

    // Wrong folder or path traversal or untrusted external domain must fail
    expect(isValidPrivateDocumentRef('cvs/uid_123/cv.pdf', ['kyc'])).toBe(false);
    expect(isValidPrivateDocumentRef('kyc/../secret/file.jpg', ['kyc'])).toBe(false);
    expect(isValidPrivateDocumentRef('https://evil.example.com/payload.svg', ['kyc'])).toBe(false);
    expect(isValidPrivateDocumentRef('javascript:alert(1)', ['cvs'])).toBe(false);
  });

  it('allows only valid https:// URLs for employer application portals', () => {
    expect(sanitizeHttpsUrl('https://jobs.entreprise.ga/postuler')).toBe('https://jobs.entreprise.ga/postuler');
    expect(sanitizeHttpsUrl('http://jobs.entreprise.ga/postuler')).toBeNull();
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpsUrl('')).toBeNull();
  });

  it('exposes the 3 CV visibility tiers with SIGNED_IN as default', () => {
    expect(CV_VISIBILITY_OPTIONS.map((o) => o.value)).toEqual([
      'SIGNED_IN',
      'EMPLOYERS_ONLY',
      'PUBLIC',
    ]);
    expect(CV_VISIBILITY_OPTIONS[0].value).toBe('SIGNED_IN');
  });

  it('deduplicates and caps verified employer contact phones at 3 numbers', () => {
    const phones = getAdContactPhones({
      contactPhone: '+24107001122',
      contactPhones: [
        '+24107001122',
        '+24106003344',
        '+24101005566',
        '+24105007788',
      ],
    });
    expect(phones).toEqual(['+24107001122', '+24106003344', '+24101005566']);
    expect(getAdContactPhones({ contactPhones: [] })).toEqual([]);
  });

  it('strips server-only ranking flags including hasVideo and isEmployerVerified on client ad creation', () => {
    expect(FORBIDDEN_AD_CREATE_KEYS).toContain('hasVideo');
    expect(FORBIDDEN_AD_CREATE_KEYS).toContain('isEmployerVerified');
    const sanitized = sanitizeAdForCreation({
      title: 'Offre Dev Senior',
      mainCategory: 'SERVICES_ET_EMPLOI',
      price: 500000,
      hasVideo: true,
      isEmployerVerified: true,
      applicationPortalUrl: 'https://careers.company.ga/apply',
    } as any);
    expect(sanitized).not.toHaveProperty('hasVideo');
    expect(sanitized).not.toHaveProperty('isEmployerVerified');
    expect(sanitized.applicationPortalUrl).toBe('https://careers.company.ga/apply');
  });
});
