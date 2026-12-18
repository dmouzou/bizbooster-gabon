import * as crypto from "node:crypto";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  DEFAULT_PAYMENT_GATEWAY,
  formatMyPvitCustomerNumber,
  generateMyPvitReference,
  buildMyPvitPaymentPayload,
  buildMyPvitLinkPayload,
  executeMyPvitPaymentPost,
  executeMyPvitLinkPost,
  getMyPvitOperatorAvailability,
  resolveMyPvitOperatorCredentials,
  mapMyPvitResult,
  verifyMyPvitWebhookSignature,
  isMyPvitConfigured,
  mypvitFetch,
  resolveMyPvitEndpointUrl,
  resolveMyPvitSecret,
  queryMyPvitTransactionStatus,
  clearMyPvitDynamicSecretCache,
  clearMyPvitConfigCache,
  clearGatewaySelectionCache,
  getActivePaymentGateway,
  getMyPvitConfig,
  MyPvitConfigData,
} from "../mypvit";

describe("Passerelle myPvit (Configuration, Format, Secret & Mapping)", () => {
  const originalFetch = globalThis.fetch;
  const envBackup = {
    DEFAULT_PAYMENT_GATEWAY: process.env.DEFAULT_PAYMENT_GATEWAY,
    MYPVIT_OPERATION_ACCOUNT_CODE: process.env.MYPVIT_OPERATION_ACCOUNT_CODE,
    MYPVIT_CODE_URL_PAYMENT: process.env.MYPVIT_CODE_URL_PAYMENT,
    MYPVIT_CODE_URL_STATUS: process.env.MYPVIT_CODE_URL_STATUS,
    MYPVIT_CODE_URL_SECRET: process.env.MYPVIT_CODE_URL_SECRET,
    MYPVIT_SECRET_PASSWORD: process.env.MYPVIT_SECRET_PASSWORD,
    MYPVIT_SECRET_KEY: process.env.MYPVIT_SECRET_KEY,
    MYPVIT_CALLBACK_URL_CODE: process.env.MYPVIT_CALLBACK_URL_CODE,
  };

  beforeEach(() => {
    clearMyPvitDynamicSecretCache();
    clearMyPvitConfigCache();
    clearGatewaySelectionCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearMyPvitDynamicSecretCache();
    clearMyPvitConfigCache();
    clearGatewaySelectionCache();
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it("définit mypvit comme passerelle par défaut", async () => {
    expect(DEFAULT_PAYMENT_GATEWAY).toBe("mypvit");
    const gw = await getActivePaymentGateway();
    expect(gw).toBe("mypvit");
  });

  it("formate customer_account_number sur 9 chiffres avec 0 initial", () => {
    expect(formatMyPvitCustomerNumber("74000000")).toBe("074000000");
    expect(formatMyPvitCustomerNumber("62000002")).toBe("062000002");
    expect(formatMyPvitCustomerNumber("077123456")).toBe("077123456");
  });

  it("génère une référence alphanumérique <= 20 caractères et déterministe", () => {
    const ref1 = generateMyPvitReference("user_abc-123_XYZ", "idem-key-001");
    const ref2 = generateMyPvitReference("user_abc-123_XYZ", "idem-key-001");
    const ref3 = generateMyPvitReference("user_abc-123_XYZ", "idem-key-002");

    expect(ref1).toBe(ref2);
    expect(ref1).not.toBe(ref3);
    expect(ref1.length).toBeLessThanOrEqual(20);
    expect(ref1).toMatch(/^[A-Za-z0-9]{1,20}$/);
  });

  it("construit le payload REST myPvit avec owner_charge = CUSTOMER pour Airtel et Moov", () => {
    const airtelPayload = buildMyPvitPaymentPayload({
      amount: 5000,
      reference: "BZBUSER1234567890123",
      operator: "AIRTEL_MONEY",
      rawDigits: "74112233",
      operationAccountCode: "ACC_123456",
      callbackUrlCode: "CB_999",
      freeInfo: "BOOST_SINGLE",
    });

    expect(airtelPayload).toEqual({
      amount: 5000,
      reference: "BZBUSER1234567890123",
      service: "RESTFUL",
      transaction_type: "PAYMENT",
      operator_code: "AIRTEL_MONEY",
      customer_account_number: "074112233",
      merchant_operation_account_code: "ACC_123456",
      callback_url_code: "CB_999",
      owner_charge: "CUSTOMER",
      free_info: "BOOST_SINGLE",
    });

    const moovPayload = buildMyPvitPaymentPayload({
      amount: 15000,
      reference: "BZBUSER1234567890124",
      operator: "MOOV_MONEY",
      rawDigits: "62445566",
      operationAccountCode: "ACC_123456",
      callbackUrlCode: "CB_999",
    });

    expect(moovPayload.operator_code).toBe("MOOV_MONEY");
    expect(moovPayload.customer_account_number).toBe("062445566");
    expect(moovPayload.owner_charge).toBe("CUSTOMER");
  });

  it("mappe correctement les statuts myPvit (SUCCESS, FAILED, PENDING, AMBIGUOUS)", () => {
    expect(mapMyPvitResult({ status: "SUCCESS" })).toEqual({
      status: "SUCCESS",
      result: "SUCCESS",
      providerStatus: "SUCCESS",
    });

    const failed = mapMyPvitResult({ status: "FAILED", message: "Solde insuffisant" });
    expect(failed.status).toBe("FAILED");
    expect(failed.failureReason).toBe("Solde insuffisant");

    expect(mapMyPvitResult({ status: "PENDING" }).status).toBe("PENDING");
    expect(mapMyPvitResult({ status: "AMBIGUOUS" }).status).toBe("PENDING");
    expect(mapMyPvitResult({ status: "AMBIGUOUS" }).providerStatus).toBe("AMBIGUOUS");
  });

  it("vérifie correctement la signature webhook X-PVit-Signature et rejette les signatures invalides ou expirées", () => {
    const secret = "sk_live_test_secret_12345";
    const rawBody = JSON.stringify({ transactionId: "PAY123", status: "SUCCESS" });
    const nowSec = 1_700_000_000;
    const validSig =
      "v1=" +
      crypto
        .createHmac("sha256", secret)
        .update(`${nowSec}.${rawBody}`)
        .digest("hex");

    expect(
      verifyMyPvitWebhookSignature({
        rawBody,
        signatureHeader: validSig,
        timestampHeader: String(nowSec),
        secret,
        nowSec: nowSec + 30,
      })
    ).toBe(true);

    expect(
      verifyMyPvitWebhookSignature({
        rawBody,
        signatureHeader: validSig,
        timestampHeader: String(nowSec),
        secret,
        nowSec: nowSec + 600, // expiré (> 5 min)
      })
    ).toBe(false);

    expect(
      verifyMyPvitWebhookSignature({
        rawBody,
        signatureHeader: "v1=" + "0".repeat(64),
        timestampHeader: String(nowSec),
        secret,
        nowSec: nowSec + 10,
      })
    ).toBe(false);
  });

  it("valide isMyPvitConfigured avec secret statique ou couple renew-secret", () => {
    const baseCfg: MyPvitConfigData = {
      operationAccountCode: "ACC_123",
      codeUrlPayment: "PAYURL",
      codeUrlStatus: "STATURL",
      codeUrlSecret: "",
      secretPassword: "",
      secretKey: "",
      callbackUrlCode: "CB_1",
      webhookSecret: "",
      isLive: true,
    };

    expect(isMyPvitConfigured(baseCfg)).toBe(false);
    expect(isMyPvitConfigured({ ...baseCfg, secretKey: "sk_live_abc" })).toBe(true);
    expect(
      isMyPvitConfigured({
        ...baseCfg,
        codeUrlSecret: "SECURL",
        secretPassword: "pass",
      })
    ).toBe(true);
  });

  it("renouvelle et met en cache X-Secret via /v2/{codeUrlSecret}/renew-secret", async () => {
    let calls = 0;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls += 1;
      expect(url).toBe("https://api.mypvit.pro/v2/SEC_CODE/renew-secret");
      expect(init?.method).toBe("POST");
      return new Response(
        JSON.stringify({
          operation_account_code: "ACC_TEST",
          secret: "sk_live_dynamic_token_1",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as any;

    const cfg: MyPvitConfigData = {
      operationAccountCode: "ACC_TEST",
      codeUrlPayment: "PAY_CODE",
      codeUrlStatus: "STAT_CODE",
      codeUrlSecret: "SEC_CODE",
      secretPassword: "my-password",
      secretKey: "",
      callbackUrlCode: "CB_CODE",
      webhookSecret: "",
      isLive: true,
    };

    const s1 = await resolveMyPvitSecret(cfg);
    const s2 = await resolveMyPvitSecret(cfg);
    expect(s1).toBe("sk_live_dynamic_token_1");
    expect(s2).toBe("sk_live_dynamic_token_1");
    expect(calls).toBe(1);
  });

  it("normalise les URLs v1/v2 et bascule automatiquement sur v1 renew-secret si v2 renvoie 404", async () => {
    expect(resolveMyPvitEndpointUrl("AZLPKK2PHOMR8R9D", "v2", "rest")).toBe(
      "https://api.mypvit.pro/v2/AZLPKK2PHOMR8R9D/rest"
    );
    expect(resolveMyPvitEndpointUrl("/v2/AZLPKK2PHOMR8R9D/rest", "v2", "rest")).toBe(
      "https://api.mypvit.pro/v2/AZLPKK2PHOMR8R9D/rest"
    );
    expect(resolveMyPvitEndpointUrl("/E398AEQ2VJK0KDZQ/renew-secret", "v2", "renew-secret")).toBe(
      "https://api.mypvit.pro/E398AEQ2VJK0KDZQ/renew-secret"
    );
    expect(resolveMyPvitEndpointUrl("/YNIPGRDR5E600BAS/status", "", "status")).toBe(
      "https://api.mypvit.pro/YNIPGRDR5E600BAS/status"
    );

    const calledUrls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      calledUrls.push(url);
      if (url.includes("/v2/")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(
        JSON.stringify({
          operation_account_code: "ACC_TEST",
          secret: "sk_live_v1_fallback",
          expires_in: 3600,
        }),
        { status: 200 }
      );
    }) as any;

    const cfg: MyPvitConfigData = {
      operationAccountCode: "ACC_TEST",
      codeUrlPayment: "AZLPKK2PHOMR8R9D",
      codeUrlStatus: "YNIPGRDR5E600BAS",
      codeUrlSecret: "E398AEQ2VJK0KDZQ",
      secretPassword: "my-password",
      secretKey: "",
      callbackUrlCode: "CB_CODE",
      webhookSecret: "",
      isLive: true,
    };

    const secret = await resolveMyPvitSecret(cfg);
    expect(secret).toBe("sk_live_v1_fallback");
    expect(calledUrls).toEqual([
      "https://api.mypvit.pro/v2/E398AEQ2VJK0KDZQ/renew-secret",
      "https://api.mypvit.pro/E398AEQ2VJK0KDZQ/renew-secret",
    ]);
  });

  it("interroge GET /{codeUrlStatus}/status avec X-Secret et les bons query params", async () => {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      expect(url).toContain("https://api.mypvit.pro/STAT_CODE/status?");
      expect(url).toContain("transactionId=BZBTEST123456");
      expect(url).toContain("accountOperationCode=ACC_TEST");
      expect(url).toContain("transactionOperation=PAYMENT");
      expect((init?.headers as Record<string, string>)["X-Secret"]).toBe("sk_live_static");
      return new Response(
        JSON.stringify({
          status: "SUCCESS",
          amount: 5000,
          fees: 150,
          operator: "MOOV_MONEY",
          merchant_reference_id: "BZBTEST123456",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as any;

    const cfg: MyPvitConfigData = {
      operationAccountCode: "ACC_TEST",
      codeUrlPayment: "PAY_CODE",
      codeUrlStatus: "STAT_CODE",
      codeUrlSecret: "",
      secretPassword: "",
      secretKey: "sk_live_static",
      callbackUrlCode: "CB_CODE",
      webhookSecret: "",
      isLive: true,
    };

    const res = await queryMyPvitTransactionStatus(cfg, "BZBTEST123456", "PAY999");
    expect(res.ok).toBe(true);
    expect(res.data?.status).toBe("SUCCESS");
    expect(res.data?.amount).toBe(5000);
    expect(res.data?.operator).toBe("MOOV_MONEY");
  });

  it("bascule vers fallback PAY... sur GET /status si la référence marchand échoue et rafraîchit X-Secret sur 401 POST /rest", async () => {
    const queriedIds: string[] = [];
    let renewCount = 0;
    let postCount = 0;

    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url.includes("/renew-secret")) {
        renewCount += 1;
        return new Response(
          JSON.stringify({
            operation_account_code: "ACC_TEST",
            secret: `sk_live_tok_${renewCount}`,
            expires_in: 3600,
          }),
          { status: 200 }
        );
      }

      if (url.includes("/rest")) {
        postCount += 1;
        const secretHdr = (init?.headers as Record<string, string>)["X-Secret"];
        if (secretHdr === "sk_live_tok_1") {
          return new Response(JSON.stringify({ message: "Authentication failed." }), { status: 401 });
        }
        return new Response(
          JSON.stringify({ status: "PENDING", reference_id: "PAY_OK_1" }),
          { status: 200 }
        );
      }

      if (url.includes("/status")) {
        const parsed = new URL(url);
        const tx = parsed.searchParams.get("transactionId") || "";
        queriedIds.push(tx);
        if (tx === "SBX_REF_1") {
          return new Response(JSON.stringify({ message: "Invalid transactionId" }), { status: 400 });
        }
        return new Response(
          JSON.stringify({ data: { status: "SUCCESS", amount: 500 } }),
          { status: 200 }
        );
      }

      return new Response("Not Found", { status: 404 });
    }) as any;

    const cfg: MyPvitConfigData = {
      operationAccountCode: "ACC_TEST",
      codeUrlPayment: "PAY_CODE",
      codeUrlStatus: "STAT_CODE",
      codeUrlSecret: "SEC_CODE",
      secretPassword: "pwd",
      secretKey: "",
      callbackUrlCode: "CB_CODE",
      webhookSecret: "",
      isLive: true,
    };

    const payload = buildMyPvitPaymentPayload({
      amount: 500,
      reference: "SBX_REF_1",
      operator: "MOOV_MONEY",
      rawDigits: "62520803",
      operationAccountCode: "ACC_TEST",
      callbackUrlCode: "CB_CODE",
    });

    const postRes = await executeMyPvitPaymentPost(cfg, payload);
    expect(postRes.ok).toBe(true);
    expect(postRes.data?.reference_id).toBe("PAY_OK_1");
    expect(renewCount).toBe(2);
    expect(postCount).toBe(2);

    const statusRes = await queryMyPvitTransactionStatus(cfg, "SBX_REF_1", "PAY_OK_1");
    expect(statusRes.ok).toBe(true);
    expect(statusRes.data?.status).toBe("SUCCESS");
    expect(statusRes.data?.amount).toBe(500);
    expect(queriedIds).toEqual(["SBX_REF_1", "PAY_OK_1"]);
  });

  it("déclenche un timeout propre sur mypvitFetch si le serveur ne répond pas", async () => {
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });
    }) as any;

    await expect(
      mypvitFetch("https://api.mypvit.pro/timeout-test", { method: "POST" }, 15)
    ).rejects.toThrow(/Délai d'attente myPvit dépassé/);
  });

  it("lit la configuration myPvit depuis process.env en repli", async () => {
    process.env.MYPVIT_OPERATION_ACCOUNT_CODE = "ACC_ENV_01";
    process.env.MYPVIT_CODE_URL_PAYMENT = "PAY_ENV";
    process.env.MYPVIT_CODE_URL_STATUS = "STAT_ENV";
    process.env.MYPVIT_CALLBACK_URL_CODE = "CB_ENV";
    process.env.MYPVIT_SECRET_KEY = "sk_env_01";

    const cfg = await getMyPvitConfig();
    expect(cfg.operationAccountCode).toBe("ACC_ENV_01");
    expect(cfg.codeUrlPayment).toBe("PAY_ENV");
    expect(cfg.codeUrlStatus).toBe("STAT_ENV");
    expect(cfg.callbackUrlCode).toBe("CB_ENV");
    expect(cfg.secretKey).toBe("sk_env_01");
    expect(isMyPvitConfigured(cfg)).toBe(true);
  });

  it("gère la disponibilité et les identifiants multi-opérateurs (Sandbox vs Production Airtel/Moov/Visa)", () => {
    const sandboxCfg: MyPvitConfigData = {
      operationAccountCode: "ACC_TEST_SANDBOX",
      codeUrlPayment: "PAY_CODE",
      codeUrlStatus: "STAT_CODE",
      codeUrlSecret: "SEC_CODE",
      secretPassword: "pwd",
      secretKey: "",
      callbackUrlCode: "CB_CODE",
      webhookSecret: "",
      isLive: true,
    };
    expect(getMyPvitOperatorAvailability(sandboxCfg)).toEqual({
      AIRTEL_MONEY: true,
      MOOV_MONEY: true,
      VISA_MASTERCARD: false,
    });

    const prodAirtelOnly: MyPvitConfigData = {
      ...sandboxCfg,
      operationAccountCode: "",
      operationAccountCodeAirtel: "ACC_6B2472CD8F0DC",
      operationAccountCodeMoov: "",
      operationAccountCodeVisa: "",
    };
    expect(isMyPvitConfigured(prodAirtelOnly)).toBe(true);
    expect(getMyPvitOperatorAvailability(prodAirtelOnly)).toEqual({
      AIRTEL_MONEY: true,
      MOOV_MONEY: false,
      VISA_MASTERCARD: false,
    });
    expect(resolveMyPvitOperatorCredentials(prodAirtelOnly, "AIRTEL_MONEY")).toEqual({
      operator: "AIRTEL_MONEY",
      operationAccountCode: "ACC_6B2472CD8F0DC",
      secretPassword: "pwd",
    });

    const prodAllThree: MyPvitConfigData = {
      ...prodAirtelOnly,
      operationAccountCodeMoov: "ACC_MOOV_01",
      operationAccountCodeVisa: "ACC_VISA_01",
      secretPasswordVisa: "pwd_visa_override",
      codeUrlLink: "JFRUVAF6ISRHKD79",
      successRedirectionUrlCode: "SUCC_01",
      failedRedirectionUrlCode: "FAIL_01",
    };
    expect(getMyPvitOperatorAvailability(prodAllThree)).toEqual({
      AIRTEL_MONEY: true,
      MOOV_MONEY: true,
      VISA_MASTERCARD: true,
    });
    expect(resolveMyPvitOperatorCredentials(prodAllThree, "MOOV_MONEY")).toEqual({
      operator: "MOOV_MONEY",
      operationAccountCode: "ACC_MOOV_01",
      secretPassword: "pwd",
    });
    expect(resolveMyPvitOperatorCredentials(prodAllThree, "VISA_MASTERCARD")).toEqual({
      operator: "VISA_MASTERCARD",
      operationAccountCode: "ACC_VISA_01",
      secretPassword: "pwd_visa_override",
    });
  });

  it("met en cache un X-Secret distinct par code de compte d'opération et génère un lien Visa/Mastercard (/link)", async () => {
    const requestedAccounts: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url.includes("/renew-secret")) {
        const bodyText = String(init?.body || "");
        const accMatch = bodyText.match(/operationAccountCode=([^&]+)/);
        const acc = accMatch ? decodeURIComponent(accMatch[1]) : "";
        requestedAccounts.push(acc);
        return new Response(
          JSON.stringify({
            operation_account_code: acc,
            secret: `sk_${acc}`,
            expires_in: 3600,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      expect(url).toBe("https://api.mypvit.pro/JFRUVAF6ISRHKD79/link");
      expect((init?.headers as Record<string, string>)["X-Secret"]).toBe("sk_ACC_VISA_PROD");
      const sent = JSON.parse(String(init?.body || "{}"));
      expect(sent.service).toBe("VISA_MASTERCARD");
      expect(sent.transaction_type).toBe("PAYMENT");
      expect(sent.merchant_operation_account_code).toBe("ACC_VISA_PROD");
      expect(sent.success_redirection_url_code).toBe("SUCC_CODE");
      expect(sent.failed_redirection_url_code).toBe("FAIL_CODE");
      expect(sent.owner_charge).toBe("CUSTOMER");

      return new Response(
        JSON.stringify({
          status: "SUCCESS",
          reference: "PAY_VISA_99",
          url: "https://checkout.mypvit.pro/pay/visa_99",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as any;

    const cfg: MyPvitConfigData = {
      operationAccountCode: "",
      operationAccountCodeAirtel: "ACC_AIRTEL_PROD",
      operationAccountCodeMoov: "ACC_MOOV_PROD",
      operationAccountCodeVisa: "ACC_VISA_PROD",
      codeUrlPayment: "PAY_CODE",
      codeUrlStatus: "STAT_CODE",
      codeUrlSecret: "SEC_CODE",
      codeUrlLink: "JFRUVAF6ISRHKD79",
      callbackUrlCode: "CB_CODE",
      successRedirectionUrlCode: "SUCC_CODE",
      failedRedirectionUrlCode: "FAIL_CODE",
      secretPassword: "shared-password",
      secretKey: "",
      webhookSecret: "",
      isLive: true,
    };

    const sAirtel = await resolveMyPvitSecret(cfg, false, "ACC_AIRTEL_PROD");
    const sAirtelCached = await resolveMyPvitSecret(cfg, false, "ACC_AIRTEL_PROD");
    const sMoov = await resolveMyPvitSecret(cfg, false, "ACC_MOOV_PROD");
    expect(sAirtel).toBe("sk_ACC_AIRTEL_PROD");
    expect(sAirtelCached).toBe("sk_ACC_AIRTEL_PROD");
    expect(sMoov).toBe("sk_ACC_MOOV_PROD");

    const linkPayload = buildMyPvitLinkPayload({
      amount: 2500,
      reference: "BZBVISA123456",
      operationAccountCode: "ACC_VISA_PROD",
      callbackUrlCode: "CB_CODE",
      successRedirectionUrlCode: "SUCC_CODE",
      failedRedirectionUrlCode: "FAIL_CODE",
      freeInfo: "BOOST_ELITE",
    });

    const linkRes = await executeMyPvitLinkPost(cfg, linkPayload);
    expect(linkRes.ok).toBe(true);
    expect(linkRes.checkoutUrl).toBe("https://checkout.mypvit.pro/pay/visa_99");
    expect(requestedAccounts).toEqual(["ACC_AIRTEL_PROD", "ACC_MOOV_PROD", "ACC_VISA_PROD"]);
  });
});
