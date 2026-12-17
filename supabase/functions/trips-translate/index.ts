// Translates short texts from a shared trip between Thai and English: Thai into English for people who use
// Trips in English, and English into Thai for people who use it in Thai (body field "to": "en" | "th";
// without it, English, as older app versions expect). Called by the app (thai-en.js) with the person's own sign-in;
// only someone who is on at least one trip can use it, and each call is capped in size.
// The Anthropic API key is a Supabase secret (ANTHROPIC_API_KEY): it is never in the app or the repo.
//
// Deploy:  supabase functions deploy trips-translate --no-verify-jwt --project-ref <ref>
//          (the function checks the sign-in itself, which also works with the newer publishable keys)
import Anthropic from "npm:@anthropic-ai/sdk";

const ORIGINS = ["https://magedkilada-app.github.io", "https://trips.specialtyemr.com", "http://localhost:8790", "http://127.0.0.1:8790"];
const MAX_TEXTS = 40, MAX_ONE = 4000, MAX_ALL = 12000;   // the same as in thai-en.js

const cors = (req: Request) => {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
};
const reply = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

// Who is calling? Their session token is checked with Supabase Auth, then they must be on a trip.
async function caller(req: Request): Promise<string | null> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const u = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  if (!u.ok) return null;
  const id = (await u.json())?.id;
  if (!id) return null;
  const m = await fetch(`${url}/rest/v1/travel_members?select=trip_id&user_id=eq.${encodeURIComponent(id)}&limit=1`,
    { headers: { apikey: service, Authorization: `Bearer ${service}` } });
  if (!m.ok) return null;
  return (await m.json()).length ? id : null;
}

const client = new Anthropic(); // reads ANTHROPIC_API_KEY

const SYSTEM = `You translate short texts from a shared travel plan (bookings, to-dos, notes, expenses, places) from Thai into natural, concise English.
Rules:
- Translate the meaning faithfully. Do not add, explain, or leave anything out.
- Keep names of people, hotels, restaurants, streets and brands as they are written; if a name is in Thai script, give it in Latin letters.
- Keep numbers, times, dates, prices, currency codes, flight numbers, booking codes, URLs, emoji and symbols unchanged.
- Text that is already English stays as it is; translate only the Thai parts.
- Return one translation per input, in the same order.`;

const SYSTEM_TH = `You translate short texts from a shared travel plan (bookings, to-dos, notes, packing and shopping items, places) from English into natural, concise Thai, as a Thai person would write it.
Rules:
- Translate the meaning faithfully. Do not add, explain, or leave anything out.
- Keep names of people exactly as written, in Latin letters; never write a person's name in Thai script.
- Keep names of hotels, restaurants, shops, streets, airlines and brands as written in Latin letters.
- Well-known cities, countries and landmarks may be written the usual Thai way (e.g. Hong Kong → ฮ่องกง).
- Keep numbers, times, dates, prices, currency codes, flight numbers, booking codes, URLs, emoji and symbols unchanged.
- Text that is already Thai stays as it is; translate only the English parts.
- Return one translation per input, in the same order.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "POST only" });
  if (!(await caller(req))) return reply(req, 401, { error: "Sign in to a trip first" });

  let texts: unknown, to = "en";
  try { const b = await req.json(); texts = b?.texts; if (b?.to === "th") to = "th"; } catch { return reply(req, 400, { error: "Bad request" }); }
  if (!Array.isArray(texts) || !texts.length || texts.length > MAX_TEXTS || texts.some((t) => typeof t !== "string" || t.length > MAX_ONE)
      || (texts as string[]).join("").length > MAX_ALL) return reply(req, 400, { error: "Too much text in one request" });

  try {
    const res = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: { translations: { type: "array", items: { type: "string" } } },
            required: ["translations"],
            additionalProperties: false,
          },
        },
      },
      system: to === "th" ? SYSTEM_TH : SYSTEM,
      messages: [{ role: "user", content: JSON.stringify({ texts }) }],
    } as any);
    if (res.stop_reason === "refusal") return reply(req, 200, { translations: (texts as string[]).map(() => null) });
    const block = res.content.find((b: any) => b.type === "text") as any;
    const out = JSON.parse(block?.text || "{}").translations;
    if (!Array.isArray(out) || out.length !== (texts as string[]).length) return reply(req, 502, { error: "Translation came back incomplete" });
    return reply(req, 200, { translations: out.map((x: unknown) => (typeof x === "string" && x.trim() ? x : null)) });
  } catch (e) {
    console.error("translate", e);
    return reply(req, 502, { error: "Translation is not available right now" });
  }
});
