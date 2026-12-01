// Translates short Thai texts from a shared trip into English, so people who use Trips in English can
// read what a Thai-speaking member wrote. Called by the app (thai-en.js) with the person's own sign-in;
// only someone who is on at least one trip can use it, and each call is capped in size.
// The Anthropic API key is a Supabase secret (ANTHROPIC_API_KEY): it is never in the app or the repo.
//
// Deploy:  supabase functions deploy trips-translate --no-verify-jwt --project-ref <ref>
//          (the function checks the sign-in itself, which also works with the newer publishable keys)
import Anthropic from "npm:@anthropic-ai/sdk";

const ORIGINS = ["https://magedkilada-app.github.io", "http://localhost:8790", "http://127.0.0.1:8790"];
const MAX_TEXTS = 40, MAX_ONE = 1000, MAX_ALL = 8000;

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "POST only" });
  if (!(await caller(req))) return reply(req, 401, { error: "Sign in to a trip first" });

  let texts: unknown;
  try { texts = (await req.json())?.texts; } catch { return reply(req, 400, { error: "Bad request" }); }
  if (!Array.isArray(texts) || !texts.length || texts.length > MAX_TEXTS || texts.some((t) => typeof t !== "string" || t.length > MAX_ONE)
      || (texts as string[]).join("").length > MAX_ALL) return reply(req, 400, { error: "Too much text in one request" });

  try {
    const res = await client.beta.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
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
      system: SYSTEM,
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
