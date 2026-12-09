// Crown Chess: checks that an online move is legal, then saves it.
// The website sends { id, token, game, ply, move } where move is like "e2e4" or "e7e8q".
import { Chess } from "npm:chess.js@1.4.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";

function serviceKey(): string {
  const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (k) return k;
  try {
    const s = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    return s.default ?? Object.values(s)[0] ?? "";
  } catch {
    return "";
  }
}
const KEY = serviceKey();

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function dbHeaders(): Record<string, string> {
  const h: Record<string, string> = { apikey: KEY, "Content-Type": "application/json" };
  if (KEY.startsWith("eyJ")) h.Authorization = "Bearer " + KEY;
  return h;
}

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "bad" }, 405);
  let body: { id?: number; token?: string; game?: number; ply?: number; move?: string };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad" }, 400);
  }
  const { id, token, game, ply, move } = body;
  if (!Number.isInteger(id) || !Number.isInteger(game) || !Number.isInteger(ply) ||
      typeof token !== "string" || !UUID.test(token) || typeof move !== "string" || !UCI.test(move)) {
    return json({ ok: false, error: "bad" }, 400);
  }

  const r = await fetch(`${SUPABASE_URL}/rest/v1/cc_games?id=eq.${game}&select=status,moves,ply`, { headers: dbHeaders() });
  if (!r.ok) return json({ ok: false, error: "server" }, 500);
  const rows = await r.json();
  const g = rows[0];
  if (!g || g.status !== "active") return json({ ok: false, error: "over" });
  if (g.ply !== ply) return json({ ok: false, error: "stale" });

  const chess = new Chess();
  for (const u of String(g.moves).split(" ").filter(Boolean)) {
    chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  }
  let mv;
  try {
    mv = chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
  } catch {
    return json({ ok: false, error: "illegal" });
  }

  let result: string | null = null, reason: string | null = null;
  if (chess.isCheckmate()) { result = chess.turn() === "w" ? "0-1" : "1-0"; reason = "checkmate"; }
  else if (chess.isStalemate()) { result = "1/2-1/2"; reason = "stalemate"; }
  else if (chess.isInsufficientMaterial()) { result = "1/2-1/2"; reason = "material"; }
  else if (chess.isThreefoldRepetition()) { result = "1/2-1/2"; reason = "repetition"; }
  else if (chess.isDrawByFiftyMoves()) { result = "1/2-1/2"; reason = "fifty"; }

  const a = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cc_apply`, {
    method: "POST",
    headers: dbHeaders(),
    body: JSON.stringify({
      p_id: id, p_token: token, p_game: game, p_ply: ply,
      p_uci: mv.from + mv.to + (mv.promotion ?? ""), p_fen: chess.fen(), p_result: result, p_reason: reason,
    }),
  });
  if (!a.ok) return json({ ok: false, error: "server" }, 500);
  return json(await a.json());
});
