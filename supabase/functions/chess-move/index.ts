// Crown Chess: checks online moves (and admin board changes), then saves them.
// The website sends { id, token, game, ply, move } where move is like "e2e4" or "e7e8q",
// or { id, token, game, ply, edit } where edit is the new position (FEN) made by the admin.
import { Chess, validateFen } from "npm:chess.js@1.4.0";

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

// how the game ended (or null if it goes on)
function ending(chess: Chess): [string | null, string | null] {
  if (chess.isCheckmate()) return [chess.turn() === "w" ? "0-1" : "1-0", "checkmate"];
  if (chess.isStalemate()) return ["1/2-1/2", "stalemate"];
  if (chess.isInsufficientMaterial()) return ["1/2-1/2", "material"];
  if (chess.isThreefoldRepetition()) return ["1/2-1/2", "repetition"];
  if (chess.isDrawByFiftyMoves()) return ["1/2-1/2", "fifty"];
  return [null, null];
}

// is this position OK? one king each, right side to move, the other king not in check
function goodEdit(fen: string, turn: string): boolean {
  if (fen.length > 100 || !validateFen(fen).ok) return false;
  const parts = fen.split(" ");
  if (parts[1] !== turn) return false;
  const board = parts[0];
  if ((board.match(/K/g) ?? []).length !== 1 || (board.match(/k/g) ?? []).length !== 1) return false;
  if (/[pP]/.test(board.split("/")[0]) || /[pP]/.test(board.split("/")[7])) return false;
  parts[1] = turn === "w" ? "b" : "w";
  parts[3] = "-";
  try {
    if (new Chess(parts.join(" ")).inCheck()) return false;
  } catch {
    return false;
  }
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "bad" }, 405);
  let body: { id?: number; token?: string; game?: number; ply?: number; move?: string; edit?: string };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad" }, 400);
  }
  const { id, token, game, ply, move, edit } = body;
  const isEdit = typeof edit === "string";
  if (!Number.isInteger(id) || !Number.isInteger(game) || !Number.isInteger(ply) ||
      typeof token !== "string" || !UUID.test(token) || (!isEdit && (typeof move !== "string" || !UCI.test(move)))) {
    return json({ ok: false, error: "bad" }, 400);
  }

  const r = await fetch(`${SUPABASE_URL}/rest/v1/cc_games?id=eq.${game}&select=status,moves,ply,edits`, { headers: dbHeaders() });
  if (!r.ok) return json({ ok: false, error: "server" }, 500);
  const rows = await r.json();
  const g = rows[0];
  if (!g || g.status !== "active") return json({ ok: false, error: "over" });
  if (g.ply !== ply) return json({ ok: false, error: "stale" });

  // rebuild the game: moves, plus any admin changes at the right moments
  const edits: { ply: number; fen: string }[] = Array.isArray(g.edits) ? g.edits : [];
  const chess = new Chess();
  let e = 0;
  const applyEdits = (p: number) => { while (e < edits.length && edits[e].ply === p) { chess.load(edits[e].fen); e++; } };
  applyEdits(0);
  const ms = String(g.moves).split(" ").filter(Boolean);
  for (let i = 0; i < ms.length; i++) {
    const u = ms[i];
    chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    applyEdits(i + 1);
  }

  if (isEdit) {
    if (!goodEdit(edit!, chess.turn())) return json({ ok: false, error: "badpos" });
    const after = new Chess(edit!);
    const [result, reason] = ending(after);
    const a = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cc_admin_edit`, {
      method: "POST",
      headers: dbHeaders(),
      body: JSON.stringify({ p_id: id, p_token: token, p_game: game, p_ply: ply, p_fen: after.fen(), p_result: result, p_reason: reason }),
    });
    if (!a.ok) return json({ ok: false, error: "server" }, 500);
    return json(await a.json());
  }

  let mv;
  try {
    mv = chess.move({ from: move!.slice(0, 2), to: move!.slice(2, 4), promotion: move![4] });
  } catch {
    return json({ ok: false, error: "illegal" });
  }
  const [result, reason] = ending(chess);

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
