import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signBody } from "../src/lib/hmac.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Werkzeugrouten-Tests (Integration) werden übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-for-tests";

function config() {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TEST_ACCESS_CODE: `code-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    ELEVENLABS_AGENT_ID_SHOP_EN: "agent_shop_en_test",
    ELEVENLABS_AGENT_ID_SHOP_HU: "agent_shop_hu_test",
    N8N_WEBHOOK_SECRET,
  });
}

function stubFetch(n8nHandler: (body: string) => Response): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.includes("/v1/convai/conversation/token")) {
        return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
      }
      if (url.includes("/webhook/simeas/shop/check-stock")) {
        return n8nHandler(init?.body as string);
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

async function startSession(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>, language: "de" | "en" | "hu" = "de") {
  const response = await app.inject({
    method: "POST",
    url: "/api/session/start",
    payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE, language },
    remoteAddress: randomTestIp(),
  });
  return response.json() as { sessionId: string; sessionToken: string };
}

describe.skipIf(!realDatabaseUrl)("POST /api/tools/shop/check-stock", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects an invalid session token with 401", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/check-stock",
      payload: { session_token: "a".repeat(64), query: "Luna Stuhl" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");

    await app.close();
  });

  it("rejects a malformed body with 400", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/check-stock",
      payload: { session_token: "too-short", query: "Luna Stuhl" },
    });

    expect(response.statusCode).toBe(400);

    await app.close();
  });

  it("signs the outgoing request with HMAC-SHA256 and returns the demo-data note on success", async () => {
    let capturedSignature = "";
    let capturedBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url.includes("/v1/convai/conversation/token")) {
          return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
        }
        if (url.includes("/webhook/simeas/shop/check-stock")) {
          const headers = init?.headers as Record<string, string>;
          capturedSignature = headers["x-simeas-signature"];
          capturedBody = init?.body as string;
          return new Response(
            JSON.stringify({
              found: true,
              products: [
                {
                  sku: "luna-stuhl",
                  name: "Luna Stuhl",
                  description: "shop.product.luna-stuhl.description",
                  price_eur: 229,
                  physical: 24,
                  reserved: 0,
                  available: 24,
                  restock_expected_at: null,
                  restock_qty: null,
                },
              ],
              message: "1 Treffer",
            }),
            { status: 200 },
          );
        }
        throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
      }),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/check-stock",
      payload: { session_token: session.sessionToken, query: "Luna Stuhl" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ found: true, note: "Demodaten" });
    // Auftrag E13-02 §2: n8n liefert nur den rohen i18n-Schlüssel, die Route löst ihn für `de`
    // (anders als `name`) ebenfalls auf - der Schlüssel selbst darf nie beim Agenten ankommen.
    expect((response.json() as { products: Array<{ description: string }> }).products[0].description).toBe(
      "Gepolsterter Stuhl mit Eichenbeinen, passend zu runden und ovalen Esstischen.",
    );
    // Auftrag E12-04b §2: der gesendete Körper trägt zusätzlich env:"test" (Umgebungsweiche für
    // n8n) - bewusst NICHT Teil der signierten Nutzlast (siehe lib/n8n.ts), die Signatur bleibt
    // über den Körper OHNE env berechnet.
    const sentBody = JSON.parse(capturedBody) as Record<string, unknown>;
    expect(sentBody.env).toBe("test");
    delete sentBody.env;
    expect(capturedSignature).toBe(signBody(JSON.stringify(sentBody), N8N_WEBHOOK_SECRET));

    await app.close();
  });

  it("Auftrag E10-02b/E10-02b2 §2.2: übersetzt eine englische Suche ins Deutsche für den n8n-Aufruf und liefert englischen Produktnamen/Zähltext zurück", async () => {
    let capturedQuery = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url.includes("/v1/convai/conversation/token")) {
          return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
        }
        if (url.includes("/webhook/simeas/shop/check-stock")) {
          capturedQuery = (JSON.parse(init?.body as string) as { query: string }).query;
          return new Response(
            JSON.stringify({
              found: true,
              products: [
                {
                  sku: "luna-stuhl",
                  name: "Luna Stuhl",
                  description: "shop.product.luna-stuhl.description",
                  price_eur: 229,
                  physical: 24,
                  reserved: 0,
                  available: 24,
                  restock_expected_at: null,
                  restock_qty: null,
                },
              ],
              message: `1 Treffer für "${capturedQuery}"`,
            }),
            { status: 200 },
          );
        }
        throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
      }),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "en");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/check-stock",
      payload: { session_token: session.sessionToken, query: "chair" },
    });

    expect(response.statusCode).toBe(200);
    expect(capturedQuery).toBe("stuhl");
    expect(response.json()).toMatchObject({
      found: true,
      // Auftrag E13-02 §2: Beschreibung kommt in der Sitzungssprache an, nie als i18n-Schlüssel.
      products: [{ sku: "luna-stuhl", name: "Luna chair", description: "Upholstered chair with oak legs, matching round and oval dining tables." }],
      message: '1 match(es) for "chair"',
      note: "Demodaten",
    });

    await app.close();
  });

  it("falls back to tool_unavailable and records a failed event when n8n cannot be reached", async () => {
    stubFetch(() => {
      throw new Error("connection refused");
    });

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/check-stock",
      payload: { session_token: session.sessionToken, query: "Luna Stuhl" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "tool_unavailable", message: "Bestand derzeit nicht abrufbar" });

    await app.close();
  });

  it("Auftrag E12-03 §0/§3 (Regression): übersetzt eine ungarische Suche ins Deutsche für den n8n-Aufruf und liefert ungarischen Produktnamen/Zähltext statt der deutschen n8n-Rohantwort (vorher ignorierte die Bedingung `lang !== \"en\"` die Sprache `hu`)", async () => {
    let capturedQuery = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url.includes("/v1/convai/conversation/token")) {
          return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
        }
        if (url.includes("/webhook/simeas/shop/check-stock")) {
          capturedQuery = (JSON.parse(init?.body as string) as { query: string }).query;
          return new Response(
            JSON.stringify({
              found: true,
              products: [
                {
                  sku: "luna-stuhl",
                  name: "Luna Stuhl",
                  description: "shop.product.luna-stuhl.description",
                  price_eur: 229,
                  physical: 24,
                  reserved: 0,
                  available: 24,
                  restock_expected_at: null,
                  restock_qty: null,
                },
              ],
              message: `1 Treffer für "${capturedQuery}"`,
            }),
            { status: 200 },
          );
        }
        throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
      }),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/check-stock",
      payload: { session_token: session.sessionToken, query: "szék" },
    });

    expect(response.statusCode).toBe(200);
    expect(capturedQuery).toBe("stuhl");
    expect(response.json()).toMatchObject({
      found: true,
      // Auftrag E13-02 §2: Beschreibung kommt in der Sitzungssprache an, nie als i18n-Schlüssel.
      products: [{ sku: "luna-stuhl", name: "Luna szék", description: "Kárpitozott szék tölgyfa lábakkal, kerek és ovális étkezőasztalokhoz illeszkedik." }],
      message: '1 találat a "szék" keresésre',
      note: "Demodaten",
    });

    await app.close();
  });

  it("Auftrag E13-02 §4: Bodengleiter-Set-Beschreibung (16 Stück, 4 je Möbelstück) erreicht die Agentenantwort für de/en/hu, nie der rohe i18n-Schlüssel", async () => {
    const descriptionBySku = {
      de: "Filzgleiter-Set, 16 Stück – 4 je Stuhl oder Tisch, reicht für vier Möbelstücke und schützt den Boden vor Kratzern.",
      en: "Felt glide set of 16 – 4 per chair or table, enough for four pieces of furniture, and protects floors from scratches.",
      hu: "Filccsúszka-készlet, 16 darab – székenként vagy asztalonként 4 darab, négy bútorhoz elég, és megvédi a padlót a karcolásoktól.",
    } as const;

    for (const lang of ["de", "en", "hu"] as const) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL) => {
          const url = input.toString();
          if (url.includes("/v1/convai/conversation/token")) {
            return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
          }
          if (url.includes("/webhook/simeas/shop/check-stock")) {
            return new Response(
              JSON.stringify({
                found: true,
                products: [
                  {
                    sku: "bodengleiter-set",
                    name: "Bodengleiter-Set",
                    description: "shop.product.bodengleiter-set.description",
                    price_eur: 12.9,
                    physical: 40,
                    reserved: 0,
                    available: 40,
                    restock_expected_at: null,
                    restock_qty: null,
                  },
                ],
                message: '1 Treffer für "Bodengleiter"',
              }),
              { status: 200 },
            );
          }
          throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
        }),
      );

      const cfg = config();
      const app = await buildServer(cfg);
      const session = await startSession(app, cfg, lang);

      const response = await app.inject({
        method: "POST",
        url: "/api/tools/shop/check-stock",
        payload: { session_token: session.sessionToken, query: "Bodengleiter" },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json() as { products: Array<{ description: string }> };
      expect(body.products[0].description, `lang=${lang}`).toBe(descriptionBySku[lang]);
      expect(body.products[0].description, `lang=${lang} enthält "16"`).toContain("16");
      expect(body.products[0].description, `lang=${lang}`).not.toContain("shop.product.");

      await app.close();
      vi.unstubAllGlobals();
    }
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/tools/shop/order (Auftrag E12-03 §1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubOrderFetch(n8nHandler: (body: string) => Response): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url.includes("/v1/convai/conversation/token")) {
          return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
        }
        if (url.includes("/webhook/simeas/shop/order-create")) {
          return n8nHandler(init?.body as string);
        }
        throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
      }),
    );
  }

  it("liefert für eine deutsche Sitzung die n8n-Antwort byte-identisch (Erfolgsfall)", async () => {
    stubOrderFetch(
      () =>
        new Response(
          JSON.stringify({
            order_id: "DEMO-AAAAAA",
            version: 1,
            total_eur: 229,
            items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 1, unit_price_eur: 229 }],
            message: "Auftrag DEMO-AAAAAA angelegt, Zahlung ausstehend",
          }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "de");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/order",
      payload: { session_token: session.sessionToken, confirm: true },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      order_id: "DEMO-AAAAAA",
      version: 1,
      total_eur: 229,
      items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 1, unit_price_eur: 229 }],
      message: "Auftrag DEMO-AAAAAA angelegt, Zahlung ausstehend",
    });

    await app.close();
  });

  it("(Regression E12-03 §0: vorher gar keine Sprachbehandlung) übersetzt Positionsname und Bestätigungstext für eine englische Sitzung", async () => {
    stubOrderFetch(
      () =>
        new Response(
          JSON.stringify({
            order_id: "DEMO-BBBBBB",
            version: 1,
            total_eur: 229,
            items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 1, unit_price_eur: 229 }],
            message: "Auftrag DEMO-BBBBBB angelegt, Zahlung ausstehend",
          }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "en");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/order",
      payload: { session_token: session.sessionToken, confirm: true },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      order_id: "DEMO-BBBBBB",
      items: [{ sku: "luna-stuhl", name: "Luna chair" }],
      message: "Order DEMO-BBBBBB created, payment pending.",
    });

    await app.close();
  });

  it("übersetzt Positionsname und Bestätigungstext für eine ungarische Sitzung", async () => {
    stubOrderFetch(
      () =>
        new Response(
          JSON.stringify({
            order_id: "DEMO-CCCCCC",
            version: 1,
            total_eur: 229,
            items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 1, unit_price_eur: 229 }],
            message: "Auftrag DEMO-CCCCCC angelegt, Zahlung ausstehend",
          }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/order",
      payload: { session_token: session.sessionToken, confirm: true },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      order_id: "DEMO-CCCCCC",
      items: [{ sku: "luna-stuhl", name: "Luna szék" }],
      message: "A DEMO-CCCCCC megrendelés létrehozva, fizetés függőben.",
    });

    await app.close();
  });

  it("übersetzt die empty_cart-Fehlermeldung für eine ungarische Sitzung", async () => {
    stubOrderFetch(() => new Response(JSON.stringify({ error: "empty_cart", message: "Warenkorb ist leer, kein Auftrag möglich" }), { status: 200 }));

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/order",
      payload: { session_token: session.sessionToken, confirm: true },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ error: "empty_cart", message: "A kosár üres, nem hozható létre megrendelés." });

    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/tools/shop/cart (Auftrag E12-03b §1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubCartFetch(n8nHandler: (body: string) => Response): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url.includes("/v1/convai/conversation/token")) {
          return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
        }
        if (url.includes("/webhook/simeas/shop/cart-update")) {
          return n8nHandler(init?.body as string);
        }
        throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
      }),
    );
  }

  const cartOk = { sku: "luna-stuhl", name: "Luna Stuhl", quantity: 1, unit_price_eur: 229, line_total_eur: 229 };

  it("liefert für eine deutsche Sitzung die n8n-Antwort byte-identisch (action 'add')", async () => {
    stubCartFetch(
      () =>
        new Response(
          JSON.stringify({ ok: true, cart: { items: [cartOk], total_eur: 229, status: "open", version: 1 }, message: "Position hinzugefügt", recommendations: [] }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "de");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "add", sku: "luna-stuhl", quantity: 1 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ok: true,
      cart: { items: [cartOk], total_eur: 229, status: "open", version: 1 },
      message: "Position hinzugefügt",
      recommendations: [],
    });

    await app.close();
  });

  it("(Regression: shop_cart kommt bisher auch in en/hu-Sitzungen deutsch an, E12-03 §5 Restpunkt) übersetzt die Bestätigungsmeldung für action 'add' in einer englischen Sitzung", async () => {
    stubCartFetch(
      () =>
        new Response(
          JSON.stringify({ ok: true, cart: { items: [cartOk], total_eur: 229, status: "open", version: 1 }, message: "Position hinzugefügt", recommendations: [] }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "en");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "add", sku: "luna-stuhl", quantity: 1 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, message: "Item added." });

    await app.close();
  });

  it("übersetzt die Bestätigungsmeldung für action 'set' in einer ungarischen Sitzung", async () => {
    stubCartFetch(
      () =>
        new Response(
          JSON.stringify({ ok: true, cart: { items: [{ ...cartOk, quantity: 2, line_total_eur: 458 }], total_eur: 458, status: "open", version: 2 }, message: "Menge aktualisiert", recommendations: [] }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "set", sku: "luna-stuhl", quantity: 2 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, message: "Mennyiség frissítve." });

    await app.close();
  });

  it("übersetzt die Bestätigungsmeldung für action 'remove' in einer ungarischen Sitzung", async () => {
    stubCartFetch(
      () => new Response(JSON.stringify({ ok: true, cart: { items: [], total_eur: 0, status: "open", version: 3 }, message: "Position entfernt", recommendations: [] }), { status: 200 }),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "remove", sku: "luna-stuhl" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, message: "Tétel eltávolítva." });

    await app.close();
  });

  it("übersetzt die insufficient_stock-Fehlermeldung (mit verfügbarer Menge) für eine ungarische Sitzung", async () => {
    stubCartFetch(
      () =>
        new Response(
          JSON.stringify({
            ok: false,
            cart: { items: [], total_eur: 0, status: "open", version: 1 },
            message: "Nur noch 3 verfügbar",
            error: "insufficient_stock",
            available: 3,
            recommendations: [],
          }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "add", sku: "luna-stuhl", quantity: 10 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, error: "insufficient_stock", available: 3, message: "Már csak 3 elérhető." });

    await app.close();
  });

  it("übersetzt die unknown_sku-Fehlermeldung für eine englische Sitzung", async () => {
    stubCartFetch(
      () =>
        new Response(
          JSON.stringify({ ok: false, cart: { items: [], total_eur: 0, status: "open", version: 1 }, message: "Unbekannter Artikel", error: "unknown_sku", recommendations: [] }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "en");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "add", sku: "unknown-sku", quantity: 1 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, error: "unknown_sku", message: "Unknown item." });

    await app.close();
  });

  it("übersetzt die order_locked-Fehlermeldung für eine ungarische Sitzung", async () => {
    stubCartFetch(
      () =>
        new Response(
          JSON.stringify({
            ok: false,
            cart: { items: [cartOk], total_eur: 229, status: "order_pending", version: 4 },
            message: "Auftrag bereits angelegt, Warenkorb gesperrt",
            error: "order_locked",
            recommendations: [],
          }),
          { status: 200 },
        ),
    );

    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "hu");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "remove", sku: "luna-stuhl" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, error: "order_locked", message: "A megrendelés már létrejött, a kosár zárolva." });

    await app.close();
  });
});
