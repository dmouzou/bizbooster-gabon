import { describe, it, expect } from "vitest";
import {
  matchesAlertSubscription,
  sanitizeAlertFilters,
  cleanText,
} from "../notifications";
import {
  isKycVerifiedUser,
  isActiveVerifiedEmployer,
  normalizePhoneKey,
  slugifyCompanyName,
} from "../companies";

describe('Notifications & Alert Subscriptions helpers', () => {
  it("sanitizeAlertFilters normalizes strings and strictly validates numeric prices", () => {
    const out = sanitizeAlertFilters({
      mainCategory: "MATERIEL_ROULANT",
      vehicleBrand: "  Toyota  ",
      vehicleModel: "Land Cruiser",
      province: "Estuaire",
      city: "Libreville",
      keyword: "4x4 diesel",
      priceMin: 5000000,
      priceMax: 25000000,
      verifiedEmployerOnly: true,
    });
    expect(out.mainCategory).toBe("MATERIEL_ROULANT");
    expect(out.vehicleBrand).toBe("Toyota");
    expect(out.priceMin).toBe(5000000);
    expect(out.priceMax).toBe(25000000);
    expect(out.verifiedEmployerOnly).toBe(true);

    expect(sanitizeAlertFilters({ priceMin: "invalid" }).priceMin).toBeNull();
  });

  it("matchesAlertSubscription matches active ads by specific brand/province/price combination", () => {
    const ad = {
      status: "ACTIVE",
      mainCategory: "MATERIEL_ROULANT",
      title: "Toyota Land Cruiser VX 2020",
      description: "Très propre à Libreville, climatisation ok",
      vehicleData: { brand: "Toyota", model: "Land Cruiser" },
      price: 18500000,
      location: { province: "Estuaire", city: "Libreville" },
      isEmployerVerified: false,
    };

    expect(
      matchesAlertSubscription(ad, {
        mainCategory: "MATERIEL_ROULANT",
        vehicleBrand: "toyota",
        province: "Estuaire",
        priceMax: 20000000,
      })
    ).toBe(true);

    expect(
      matchesAlertSubscription(
        { ...ad, status: "PENDING_REVIEW" },
        { mainCategory: "MATERIEL_ROULANT" }
      )
    ).toBe(false);

    expect(
      matchesAlertSubscription(ad, {
        mainCategory: "MATERIEL_ROULANT",
        vehicleBrand: "Nissan",
      })
    ).toBe(false);

    expect(
      matchesAlertSubscription(ad, {
        mainCategory: "MATERIEL_ROULANT",
        priceMax: 10000000,
      })
    ).toBe(false);

    expect(
      matchesAlertSubscription(ad, {
        mainCategory: "MATERIEL_ROULANT",
        verifiedEmployerOnly: true,
      })
    ).toBe(false);
  });

  it("cleanText strips CR, trims, and truncates", () => {
    expect(cleanText("  Bonjour\r\nGabon  ", 10)).toBe("Bonjour\nGa");
  });
});

describe('Companies & Employer helpers', () => {
  it('isKycVerifiedUser checks strict KYC identity verification', () => {
    expect(isKycVerifiedUser({ isKycVerified: true })).toBe(true);
    expect(isKycVerifiedUser({ idVerificationStatus: 'VERIFIED' })).toBe(true);
    expect(isKycVerifiedUser({ isVerifiedEmployer: true })).toBe(false);
    expect(isKycVerifiedUser({ idVerificationStatus: 'PENDING' })).toBe(false);
  });

  it('isActiveVerifiedEmployer requires verified status and not paused', () => {
    expect(isActiveVerifiedEmployer({ isVerifiedEmployer: true })).toBe(true);
    expect(isActiveVerifiedEmployer({ isVerifiedEmployer: true, isEmployerBadgePaused: true })).toBe(false);
    expect(isActiveVerifiedEmployer({ businessVerificationStatus: 'VERIFIED' })).toBe(true);
    expect(isActiveVerifiedEmployer({ businessVerificationStatus: 'EXPIRED' })).toBe(false);
  });

  it('normalizePhoneKey extracts digits only', () => {
    expect(normalizePhoneKey('+241 77 12 34 56')).toBe('24177123456');
  });

  it('slugifyCompanyName generates URL-safe slug with fallback', () => {
    expect(slugifyCompanyName('Société Générale Gabon!', 'uid123')).toMatch(/^societe-generale-gabon/);
    expect(slugifyCompanyName('!!!', 'uid123')).toContain('uid123');
  });
});
