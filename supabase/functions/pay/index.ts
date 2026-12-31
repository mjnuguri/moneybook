// Money📖 결제 자동 기록 — 아이폰 단축어가 보낸 결제 알림·문자·Apple Pay 거래를 가계부에 넣어요.
// - 단축어: POST { key, text } 또는 { key, amount, merchant, card } → 결과를 한 줄 글로 돌려줘요
// - 앱(로그인): POST { op: "status" | "key_new" | "key_del" | "test" }
// 배포: npx supabase@2 functions deploy pay --project-ref qydxvhydponohecpkfks --use-api --no-verify-jwt
/// <reference path="./types.d.ts" />
import { createClient } from "jsr:@supabase/supabase-js@2";
import { matchCard, normalize, parsePay, parseWallet, sameShop } from "./parse.js";
import "./importer.js";   // 앱의 importer.js 복사본 (가맹점 → 카테고리 규칙). 앱 쪽을 고치면 같이 복사해요

// deno-lint-ignore no-explicit-any
type Any = any;
const MBImport: Any = (globalThis as Any).MBImport;
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const say = (t: string, status = 200) => new Response(t, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
const won = (n: number) => n.toLocaleString("ko-KR") + "원";
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const seoul = () => { const d = new Date(Date.now() + 9 * 36e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
const must = <T>(r: { data: T; error: Any }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

const MAX_PER_DAY = 200;
// 30일 지난 받은 글 지우기
const sweep = (user: string) => EdgeRuntime.waitUntil(Promise.resolve(admin.from("pay_inbox").delete().eq("user_id", user).lt("at", new Date(Date.now() - 30 * 864e5).toISOString())).then(() => {}));

function read(b: Any) {
  const now = seoul();
  if (b.amount !== undefined || b.merchant !== undefined) {
    const raw = [b.merchant, b.amount, b.card].filter(Boolean).map(String).join(" · ").slice(0, 500);
    return { source: "wallet", raw, p: parseWallet({ amount: b.amount, merchant: b.merchant, card: b.card }, now) as Any, cardText: String(b.card || "") };
  }
  const t = typeof b.text === "string" ? b.text : b.text == null ? "" : Object.values(b.text).filter((x) => typeof x === "string").join("\n");
  const raw = normalize(t).slice(0, 500);
  return { source: "text", raw, p: parsePay(raw, now) as Any, cardText: raw };
}

async function aiCategory(merchant: string, cats: Any[]): Promise<string | null> {
  const key = Deno.env.get("ZAI_API_KEY"); if (!key) return null;
  const list = cats.filter((c) => c.group !== "save").slice(0, 60).map((c) => `${c.id}=${c.name}`).join(", ");
  const r = await fetch("https://api.z.ai/api/paas/v4/chat/completions", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(40000),
    body: JSON.stringify({ model: Deno.env.get("ZAI_MODEL_CHAT") || "glm-5.3-flash", stream: false, temperature: 0.1, max_tokens: 3000, messages: [
      { role: "system", content: `한국 가맹점 이름을 보고 가계부 지출 카테고리 id 하나를 골라. 카테고리: ${list}\n확실하지 않으면 etc. 다른 말 없이 JSON만: {"cat":"id"}` },
      { role: "user", content: JSON.stringify({ merchant }) }] }),
  });
  if (!r.ok) return null;
  const m = String((await r.json())?.choices?.[0]?.message?.content || "").match(/\{[\s\S]*?\}/);
  try { const c = m && JSON.parse(m[0]).cat; return cats.some((x: Any) => x.id === c) ? c : null; } catch { return null; }
}

async function receive(user: string, b: Any): Promise<string> {
  const { count } = await admin.from("pay_inbox").select("id", { count: "exact", head: true }).eq("user_id", user).gte("at", new Date(Date.now() - 864e5).toISOString());
  if ((count || 0) >= MAX_PER_DAY) return "오늘 받을 수 있는 결제 수를 넘었어요";
  const { source, raw, p, cardText } = read(b);
  const settings: Any = must(await admin.from("settings").select("data").eq("user_id", user).maybeSingle())?.data || {};
  const cats: Any[] = settings.cats || [], method = matchCard(settings.cards, p.issuer, cardText) || p.issuer || (source === "wallet" ? cardText.slice(0, 24) : "");
  const otp = p.kind === "ignore" && p.why === "otp";
  const row: Any = must(await admin.from("pay_inbox").insert({ user_id: user, source, raw: otp ? "(인증번호 글이라 저장하지 않았어요)" : raw, amt: p.amt || 0, merchant: p.merchant || "", d: p.d, hm: p.hm, method }).select().single());
  const done = async (status: string, why: string, tx_id: string | null = null) => { must(await admin.from("pay_inbox").update({ status, why, tx_id }).eq("id", row.id).select("id")); };
  try { return await settle(user, { source, raw, p, cardText, settings, cats, method, otp, row, done }); }
  catch (e) { await done("check", "기록하다가 오류가 났어요. 직접 확인해 주세요").catch(() => {}); throw e; }
}

async function settle(user: string, { source, raw, p, settings, cats, method, otp, row, done }: Any): Promise<string> {
  sweep(user);

  if (["ignore", "in", "out"].includes(p.kind)) { await done("ignored", otp ? "인증번호예요" : p.why); return `기록 안 함: ${otp ? "인증번호예요" : p.why}`; }
  if (p.kind === "foreign" || p.kind === "unknown") { await done("check", p.why); return `확인 필요: ${p.why}`; }

  // 같은 결제가 알림·문자·Apple Pay로 두 번 온 경우: 먼저 온 것(번호가 작은 것)만 남겨요
  const isCancel = p.kind === "cancel";
  const near: Any[] = must(await admin.from("pay_inbox").select("*").eq("user_id", user).eq("amt", p.amt).lt("id", row.id).gte("at", new Date(Date.now() - 10 * 6e4).toISOString()).in("status", isCancel ? ["new", "cancelled"] : ["new", "saved"]).order("id", { ascending: false })) || [];
  const same = near.find((x: Any) => {
    const xCancel = /취소|환불/.test(x.raw); if (xCancel !== isCancel) return false;
    const age = Date.now() - Date.parse(x.at);
    if (x.hm && p.hm && x.source === source) { if (x.hm !== p.hm) return false; return x.raw === raw || sameShop(x.merchant, p.merchant) || !x.merchant || !p.merchant; }
    if (x.raw === raw) return age < 2 * 6e4;
    if (sameShop(x.merchant, p.merchant) || !x.merchant || !p.merchant) return age < 5 * 6e4;
    return x.source !== source && age < 3 * 6e4;                  // Apple Pay는 가맹점 이름이 다르게 올 수 있어요
  });
  if (same) { await done("dup", "방금 기록한 결제와 같아요", same.tx_id); return `이미 기록했어요: ${p.merchant || "결제"} ${won(p.amt)}`; }

  if (isCancel) {
    const since = new Date(Date.now() - 62 * 864e5).toISOString().slice(0, 10);
    const list: Any[] = must(await admin.from("transactions").select("id,memo,d,created_at").eq("user_id", user).eq("deleted", false).eq("type", "out").eq("amt", p.amt).gte("d", since).order("created_at", { ascending: false })) || [];
    const hit = p.part ? null : p.merchant ? list.find((x: Any) => sameShop(x.memo, p.merchant)) : list.length === 1 ? list[0] : null;
    if (!hit) { await done("check", p.part ? "일부만 취소된 결제예요. 원래 기록의 금액을 고쳐 주세요" : "취소된 결제의 원래 기록을 못 찾았어요"); return `확인 필요: ${won(p.amt)} 취소`; }
    must(await admin.from("transactions").update({ deleted: true }).eq("id", hit.id).eq("user_id", user).select("id"));
    await done("cancelled", "취소된 결제라 기록을 지웠어요", hit.id);
    return `취소 반영: ${hit.memo || "결제"} ${won(p.amt)}`;
  }

  // 등록해 둔 고정비(구독료 등)면 고정비로 기록해서 '고정비 한 번에 기록'과 겹치지 않게
  const month = String(p.d).slice(0, 7), nextMonth = month.slice(5) === "12" ? `${+month.slice(0, 4) + 1}-01` : `${month.slice(0, 4)}-${String(+month.slice(5) + 1).padStart(2, "0")}`;
  const fx = (settings.fixed || []).find((f: Any) => sameShop(f.name, p.merchant) && Math.abs(f.amount - p.amt) <= f.amount * 0.2);
  if (fx) {
    const had: Any[] = must(await admin.from("transactions").select("id").eq("user_id", user).eq("deleted", false).eq("fixed_id", fx.id).gte("d", month + "-01").lt("d", nextMonth + "-01").limit(1)) || [];
    if (had.length) { await done("dup", "이번 달 고정비로 이미 기록했어요", had[0].id); return `이미 고정비로 기록했어요: ${fx.name}`; }
  }

  // 카테고리: 내가 전에 고른 것 → 가맹점 규칙 → (나중에) AI
  const ok = (c: string | null | undefined) => c && cats.some((x: Any) => x.id === c) ? c : null;
  let cat = fx ? ok(fx.cat) : null;
  if (!cat && p.merchant) {
    const prev: Any[] = must(await admin.from("transactions").select("cat").eq("user_id", user).eq("deleted", false).eq("type", "out").eq("memo", p.merchant).order("updated_at", { ascending: false }).limit(1)) || [];
    cat = ok(prev[0]?.cat) || ok(MBImport.categorize(p.merchant, "out", null));
  }
  const id = crypto.randomUUID(), needAI = !cat && !!p.merchant;
  must(await admin.from("transactions").insert({ id, user_id: user, d: p.d, type: "out", cat: cat || "etc", amt: p.amt, memo: p.merchant || "가맹점 확인 필요", method, fixed_id: fx?.id || null }).select("id"));
  await done("saved", p.merchant ? "" : "가맹점 이름을 못 읽었어요", id);
  if (needAI) EdgeRuntime.waitUntil((async () => {
    try {
      const c = await aiCategory(p.merchant, cats);
      // 그사이 직접 고쳤으면 건드리지 않아요
      if (c && c !== "etc") await admin.from("transactions").update({ cat: c }).eq("id", id).eq("user_id", user).eq("cat", "etc").eq("memo", p.merchant).eq("deleted", false);
    } catch (e) { console.error("ai", String(e).slice(0, 200)); }
  })());
  return `기록했어요: ${p.merchant || "결제"} ${won(p.amt)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST만 지원해요" }, 405);
  let b: Any = {};
  try { const t = await req.text(); if (t.length > 20000) return say("글이 너무 길어요", 413); b = JSON.parse(t); } catch { return say("보낸 형식이 달라요. 단축어의 '본문 요청'을 JSON으로 골라 주세요", 400); }
  if (!b || typeof b !== "object") return say("보낸 형식이 달라요", 400);

  if (!b.op) {   // 단축어
    const key = String(b.key || "").trim();
    if (!/^mk_[0-9a-f]{40}$/.test(key)) return say("키가 맞지 않아요. MONEY 설정에서 키를 다시 복사해 주세요", 401);
    const { data: k } = await admin.from("pay_keys").select("user_id").eq("key_hash", await sha(key)).maybeSingle();
    if (!k) return say("키가 맞지 않아요. MONEY 설정에서 키를 다시 복사해 주세요", 401);
    try {
      await admin.from("pay_keys").update({ last_used: new Date().toISOString() }).eq("user_id", k.user_id);
      return say(await receive(k.user_id, b));
    } catch (e) { console.error("receive", String(e).slice(0, 300)); return say("MONEY에 기록하지 못했어요. 앱에서 확인해 주세요", 500); }
  }

  const { data: auth } = await admin.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""));
  const user = auth?.user; if (!user) return json({ error: "로그인이 필요해요" }, 401);
  try {
    if (b.op === "status") { sweep(user.id); const k: Any = must(await admin.from("pay_keys").select("created_at,last_used").eq("user_id", user.id).maybeSingle()); return json({ has: !!k, ...(k || {}) }); }
    if (b.op === "key_new") {
      const key = "mk_" + [...crypto.getRandomValues(new Uint8Array(20))].map((x) => x.toString(16).padStart(2, "0")).join("");
      must(await admin.from("pay_keys").upsert({ user_id: user.id, key_hash: await sha(key), created_at: new Date().toISOString(), last_used: null }).select("user_id"));
      return json({ key });
    }
    if (b.op === "key_del") { must(await admin.from("pay_keys").delete().eq("user_id", user.id).select("user_id")); return json({ ok: true }); }
    if (b.op === "test") {   // 읽어 보기만 하고 저장하지 않아요
      const { p, raw } = read({ text: String(b.text || "") });
      const settings: Any = must(await admin.from("settings").select("data").eq("user_id", user.id).maybeSingle())?.data || {};
      const c = p.merchant ? MBImport.categorize(p.merchant, "out", null) : null;
      return json({ ...p, method: matchCard(settings.cards, p.issuer, raw) || p.issuer || "", cat: c });
    }
    return json({ error: "모르는 요청이에요" }, 400);
  } catch (e) { console.error(e); return json({ error: "잠시 뒤 다시 해 주세요" }, 500); }
});
