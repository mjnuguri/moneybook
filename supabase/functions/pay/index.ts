// Money📖 결제 자동 기록 — 아이폰 단축어가 보낸 결제 알림·문자·Apple Pay 거래를 가계부에 넣어요.
// - 단축어: POST { key, text } · { key, title, subtitle, body }(지갑 앱 알림) · { key, amount, merchant, card }(Apple Pay 탭) → 결과를 한 줄 글로 돌려줘요
// - 앱(로그인): POST { op: "status" | "key_new" | "key_del" | "test" }
// 배포: npx supabase@2 functions deploy pay --project-ref qydxvhydponohecpkfks --use-api --no-verify-jwt
/// <reference path="./types.d.ts" />
import { createClient } from "jsr:@supabase/supabase-js@2";
import { isTransitCard, isTransitCharge, matchCard, normalize, parsePay, parseTransit, parseWallet, parseWalletNote, sameShop } from "./parse.js";
import { appOf, appPaid, openText, orderText, paidOn, spentOn, weekDate } from "./opens.js";
import { push } from "./push.ts";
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
  const now = seoul(), str = (x: Any) => x == null ? "" : String(x);
  if (b.title !== undefined || b.subtitle !== undefined || b.body !== undefined) {
    const f = { title: str(b.title), subtitle: str(b.subtitle), body: str(b.body) }, raw = normalize([f.title, f.subtitle, f.body].filter(Boolean).join("\n")).slice(0, 500);
    const transit = isTransitCard(f.title) || (!f.title && isTransitCard(raw.split("\n")[0]));
    return { source: "note", raw, transit, p: (transit ? parseTransit(raw, now) : parseWalletNote(f, now)) as Any, cardText: raw };
  }
  if ((b.amount !== undefined || b.merchant !== undefined) && isTransitCard(str(b.card))) {
    const w: Any = parseWallet({ amount: b.amount, merchant: b.merchant, card: b.card }, now);
    return { source: "wallet", raw: [b.card, b.merchant, b.amount].filter(Boolean).map(String).join("\n").slice(0, 500), transit: true, cardText: str(b.card),
      p: { ...w, balance: null, kind: w.kind === "pay" ? "ride" : "none", why: "티머니 요금이 함께 오지 않았어요" } as Any };
  }
  if (b.amount !== undefined || b.merchant !== undefined) {
    const raw = [b.merchant, b.amount, b.card].filter(Boolean).map(String).join(" · ").slice(0, 500);
    return { source: "wallet", raw, transit: false, p: parseWallet({ amount: b.amount, merchant: b.merchant, card: b.card }, now) as Any, cardText: String(b.card || "") };
  }
  const t = typeof b.text === "string" ? b.text : b.text == null ? "" : Object.values(b.text).filter((x) => typeof x === "string").join("\n");
  const raw = normalize(t).slice(0, 500);
  const transit = isTransitCard(raw.split("\n")[0]) && !/인증\s?번호|\(광고\)|\[광고\]/.test(raw);
  return { source: "text", raw, transit, p: (transit ? parseTransit(raw, now) : parsePay(raw, now)) as Any, cardText: raw };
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
  const { source, raw, transit, p, cardText } = read(b);
  const settings: Any = must(await admin.from("settings").select("data").eq("user_id", user).maybeSingle())?.data || {};
  const cats: Any[] = settings.cats || [], method = transit ? ((settings.cards || []).find((c: Any) => /티머니|t-?money/i.test(c.name))?.name || "티머니") : matchCard(settings.cards, p.issuer, cardText) || p.issuer || (source === "wallet" ? cardText.slice(0, 24) : "");
  const otp = p.kind === "ignore" && p.why === "otp";
  const row: Any = must(await admin.from("pay_inbox").insert({ user_id: user, source, raw: otp ? "(인증번호 글이라 저장하지 않았어요)" : raw, amt: p.amt || 0, merchant: p.merchant || "", d: p.d, hm: p.hm, method, transit, balance: p.balance ?? null }).select().single());
  const done = async (status: string, why: string, tx_id: string | null = null) => { must(await admin.from("pay_inbox").update({ status, why, tx_id }).eq("id", row.id).select("id")); };
  try {
    const later: { ai?: Promise<boolean> } = {};
    const text = await (transit ? settleTransit : settle)(user, { source, raw, p, cardText, settings, cats, method, otp, row, done, later });
    // AI가 카테고리를 고르는 중이면 잠깐(최대 8초) 기다렸다가 알려요
    const ready = later.ai ? Promise.race([later.ai, new Promise<boolean>((r) => setTimeout(() => r(false), 8000))]) : Promise.resolve(false);
    EdgeRuntime.waitUntil(ready.then((byAI) => tell(user, row.id, settings, byAI)).catch((e) => console.error("tell", String(e).slice(0, 200))));
    return text;
  }
  catch (e) { await done("check", "기록하다가 오류가 났어요. 직접 확인해 주세요").catch(() => {}); throw e; }
}

const left = (label: string, v: number) => v >= 0 ? `${label} ${won(v)} 남음` : `${label} ${won(-v)} 초과`;
// 이번 달 생활비를 배터리처럼: "🔋 이번 달 생활비 104,500원 남음 52%" + 막대
async function budget(user: string, settings: Any, month: string): Promise<{ list: Any[]; battery: string; rest: number | null }> {
  const cats: Any[] = settings.cats || [], group = (c: string) => cats.find((k) => k.id === c)?.group || "living";
  const list: Any[] = must(await admin.from("transactions").select("id,cat,amt,method,memo").eq("user_id", user).eq("deleted", false).eq("type", "out").gte("d", month + "-01").lte("d", new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10))) || [];
  // 앱 홈의 '남은 생활비'와 같은 기준: 카테고리 예산 합계, 없으면 월급 배분의 생활비
  const wants = settings.preset === "custom" && settings.split ? settings.split.wants : settings.preset === "saver" ? 20 : 30;
  const total = cats.filter((c) => c.group === "living").reduce((a, c) => a + (c.budget || 0), 0) || Math.round((settings.income || 0) * (wants || 0) / 100);
  if (!total) return { list, battery: "", rest: null };
  const rest = total - list.filter((t) => group(t.cat) === "living" && t.method !== "모아둔 돈").reduce((a, t) => a + Number(t.amt), 0);
  const pct = Math.max(0, Math.min(100, Math.floor(rest / total * 100))), n = rest > 0 ? Math.max(1, Math.round(pct / 10)) : 0;
  return { list, rest, battery: `${pct > 20 ? "🔋" : "🪫"} ${left("이번 달 생활비", rest)}${rest >= 0 ? ` ${pct}%` : ""}\n${"▰".repeat(n)}${"▱".repeat(10 - n)}` };
}

// 배달·택시 앱을 열었을 때: 이번 주에 몇 번 결제했는지와 오늘 쓸 수 있는 돈을 알려요 (여는 것만으로는 횟수가 늘지 않아요)
const OPEN_GAP = 3e4;
async function weekPaid(user: string, app: { name: string; kind: string }): Promise<number> {
  const rows: Any[] = must(await admin.from("transactions").select("memo").eq("user_id", user).eq("deleted", false).eq("type", "out").gte("d", weekDate())) || [];
  return rows.filter((x) => paidOn(app, x.memo)).length;
}
async function opened(user: string, raw: Any): Promise<string> {
  const app = appOf(raw); if (!app) return "앱 이름이 비어 있어요. app 칸에 배민처럼 적어 주세요";
  const last: Any = must(await admin.from("pay_opens").select("at").eq("user_id", user).eq("app", app.name).order("id", { ascending: false }).limit(1).maybeSingle());
  if (last && Date.now() - Date.parse(last.at) < OPEN_GAP) return "방금 알려줬어요";   // 결제하러 다른 앱에 다녀온 경우
  must(await admin.from("pay_opens").insert({ user_id: user, app: app.name }).select("id"));
  EdgeRuntime.waitUntil(Promise.resolve(admin.from("pay_opens").delete().eq("user_id", user).lt("at", new Date(Date.now() - 864e5).toISOString())).then(() => {}));
  const t = seoul(), month = `${t.y}-${String(t.m).padStart(2, "0")}`;
  const [count, set] = await Promise.all([
    weekPaid(user, app),
    admin.from("settings").select("data").eq("user_id", user).maybeSingle(),
  ]);
  const { list, rest } = await budget(user, (must(set) as Any)?.data || {}, month), used = list.filter((x) => spentOn(app.kind, x.memo));
  const msg = openText({ name: app.name, kind: app.kind, count, rest, days: new Date(Date.UTC(t.y, t.m, 0)).getUTCDate() - t.d + 1, uses: used.length, spent: used.reduce((a, x) => a + Number(x.amt), 0) });
  const sent = await push(admin, user, { ...msg, url: "./", tag: "app-open" });
  return sent ? msg.title : "알림을 받을 기기가 없어요. MONEY에서 기록 알림을 켜 주세요";
}

// 기록한 결과를 폰 알림으로: 무엇을 얼마 적었는지와 남은 예산
async function tell(user: string, id: number, settings: Any, byAI = false) {
  const { count } = await admin.from("pay_push_subs").select("id", { count: "exact", head: true }).eq("user_id", user);
  if (!count) return;
  const x: Any = must(await admin.from("pay_inbox").select("*").eq("id", id).maybeSingle());
  if (!x || !["saved", "charged", "cancelled", "check"].includes(x.status)) return;
  const name = x.merchant || "결제", bal = async () => { const t: Any = must(await admin.from("pay_transit").select("balance,low").eq("user_id", user).maybeSingle()); return t?.balance == null ? "" : `티머니 잔액 ${won(Number(t.balance))}${Number(t.balance) < Number(t.low) ? " · 충전 필요" : ""}`; };
  const url = x.tx_id && x.status === "saved" ? `./?tx=${x.tx_id}` : "./?v=pay", tag = `pay-${x.id}`;
  if (x.status === "check") return void await push(admin, user, { title: `${name} 확인이 필요해요`, body: x.why, url, tag });
  if (x.status === "charged") return void await push(admin, user, { title: `티머니 ${won(Number(x.amt))} 충전`, body: await bal() || "충전은 지출로 넣지 않았어요", url, tag });
  if (x.status === "cancelled") return void await push(admin, user, { title: `${name} ${won(Number(x.amt))} 취소`, body: "가계부에서 지웠어요", url, tag });
  const { list, battery } = await budget(user, settings, String(x.d).slice(0, 7));
  const cats: Any[] = settings.cats || [], me = list.find((t) => t.id === x.tx_id), cat = cats.find((c) => c.id === me?.cat), living = cat?.group === "living";
  const info = [cat && cat.id !== "etc" ? `✓ ${cat.name}` : "눌러서 카테고리를 고르면 다음부터 기억해요"];
  if (x.transit) info.push(await bal());
  else if (living && cat.budget && cat.id !== "etc") info.push(left("예산", cat.budget - list.filter((t) => t.cat === cat.id).reduce((a, t) => a + Number(t.amt), 0)));
  const app = x.transit ? null : appPaid(me?.memo ?? x.merchant);
  if (app) info.unshift(orderText(app, Math.max(1, await weekPaid(user, app))));
  if (byAI && cat && cat.id !== "etc") info.push("다르면 눌러서 고치기");
  await push(admin, user, { title: `${name} −${won(Number(x.amt))}`, body: [living ? battery : "", info.filter(Boolean).join(" · ")].filter(Boolean).join("\n"), url, tag });
}

async function settle(user: string, { source, raw, p, settings, cats, method, otp, row, done, later }: Any): Promise<string> {
  sweep(user);
  if (!raw) { await done("ignored", "내용 없이 왔어요 · ▶로 눌렀다면 연결 성공이에요"); return "연결됐어요! 이제 결제하면 기록돼요"; }

  if (["ignore", "in", "out"].includes(p.kind)) { await done("ignored", otp ? "인증번호예요" : p.why); return `기록 안 함: ${otp ? "인증번호예요" : p.why}`; }
  if (p.kind === "foreign" || p.kind === "unknown") { await done("check", p.why); return `확인 필요: ${p.why}`; }

  // 같은 결제가 알림·문자·Apple Pay로 두 번 온 경우: 먼저 온 것(번호가 작은 것)만 남겨요
  const isCancel = p.kind === "cancel";
  const near: Any[] = must(await admin.from("pay_inbox").select("*").eq("user_id", user).eq("amt", p.amt).lt("id", row.id).gte("at", new Date(Date.now() - 10 * 6e4).toISOString()).in("status", ["new", "saved", "cancelled"]).order("id", { ascending: false })) || [];
  const cancelRow = (x: Any) => x.status === "cancelled" || (x.status === "new" && /취소|환불|refund/i.test(x.raw)), shopLike = (x: Any) => sameShop(x.merchant, p.merchant) || !x.merchant || !p.merchant;
  // 결제 → 환불 → 다시 결제: 그사이에 반대 기록이 있으면 새 결제(또는 새 환불)예요
  const turned = Math.max(0, ...near.filter((x: Any) => !x.transit && cancelRow(x) !== isCancel && shopLike(x)).map((x: Any) => Number(x.id)));
  const same = near.find((x: Any) => {
    if (x.transit || cancelRow(x) !== isCancel || Number(x.id) < turned) return false;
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

  // 티머니를 탈 때마다 적고 있으면, 카드로 한 충전은 지출이 아니라 잔액으로만 더해요
  if (isTransitCharge(p.merchant)) {
    const T: Any = must(await admin.from("pay_transit").select("*").eq("user_id", user).maybeSingle());
    if (T?.active) {
      must(await admin.from("pay_inbox").update({ transit: true }).eq("id", row.id).select("id"));
      return await settleTransit(user, { source, raw, p: { ...p, kind: "charge", balance: null }, settings, cats, method, row, done });
    }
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
  if (needAI) EdgeRuntime.waitUntil(later.ai = (async () => {
    try {
      const c = await aiCategory(p.merchant, cats);
      // 그사이 직접 고쳤으면 건드리지 않아요
      if (c && c !== "etc") await admin.from("transactions").update({ cat: c }).eq("id", id).eq("user_id", user).eq("cat", "etc").eq("memo", p.merchant).eq("deleted", false);
      return !!c && c !== "etc";
    } catch (e) { console.error("ai", String(e).slice(0, 200)); return false; }
  })());
  return `기록했어요: ${p.merchant || "결제"} ${won(p.amt)}`;
}

const TRANSIT_KINDS = ["saved", "charged", "new"];
async function settleTransit(user: string, { source, raw, p, cats, method, row, done }: Any): Promise<string> {
  sweep(user);
  if (p.kind === "none") { await done("ignored", p.why); return `기록 안 함: ${p.why}`; }
  const T: Any = must(await admin.from("pay_transit").select("*").eq("user_id", user).maybeSingle());
  const prev: number | null = T?.balance ?? null, real: number | null = p.balance ?? null, low = T?.low ?? 3000;
  const setBalance = async (v: number | null, how: string) => {
    const b = v === null ? null : Math.max(0, v);
    must(await admin.from("pay_transit").upsert({ user_id: user, active: T?.active ?? true, low, balance: b, how: b === null ? "" : how, updated_at: new Date().toISOString() }).select("user_id"));
    return b === null ? "" : ` · 잔액 ${won(b)}${b < low ? " · 충전이 필요해요" : ""}`;
  };
  const recent: Any[] = must(await admin.from("pay_inbox").select("*").eq("user_id", user).eq("transit", true).lt("id", row.id).gte("at", new Date(Date.now() - 3 * 36e5).toISOString()).in("status", TRANSIT_KINDS).order("id", { ascending: false })) || [];
  const age = (x: Any) => Date.now() - Date.parse(x.at), isCharge = (x: Any) => x.status === "charged" || (x.status === "new" && /충전|top.?up/i.test(x.raw + x.merchant)) || (x.status === "new" && !/티머니|t-?money/i.test(String(x.raw).split("\n")[0]));

  let kind = p.kind, amt = p.amt || 0, why = "";
  if (kind === "refund") { if (real !== null) await setBalance(real, "real"); await done("check", "티머니 환불이에요. 원래 기록을 확인해 주세요"); return "확인 필요: 티머니 환불"; }
  // 요금 없이 잔액만 온 알림: 지난 잔액과 견줘서 요금을 알아내요
  if (!amt && real !== null) {
    const diff = prev === null ? 0 : prev - real;
    if (kind === "charge" ? diff >= 0 : diff === 0) { const tail = await setBalance(real, "real"); await done("ignored", prev === null ? "잔액만 저장했어요" : "요금이 그대로라 잔액만 확인했어요"); return `티머니${tail}`; }
    kind = diff < 0 ? "charge" : "ride"; amt = Math.abs(diff); why = kind === "ride" ? "잔액 차이로 계산한 요금이에요" : "잔액 차이로 계산한 충전이에요";
  }

  const dup = recent.find((x: Any) => {
    if (Number(x.amt) !== amt || isCharge(x) !== (kind === "charge")) return false;
    if (kind === "charge") return x.balance != null && real !== null ? Number(x.balance) === real : age(x) < 10 * 6e4 && (x.source !== source || x.raw === raw || !!x.balance !== !!real);
    if (x.balance != null && real !== null) return Number(x.balance) === real;
    return x.raw === raw ? age(x) < 9e4 : x.source !== source && age(x) < 3 * 6e4;
  });
  if (dup) { const tail = await setBalance(real ?? prev, real !== null ? "real" : T?.how || "calc"); await done("dup", "방금 기록한 것과 같아요", dup.tx_id); return `이미 기록했어요: 티머니 ${won(amt)}${tail}`; }

  if (kind === "charge") {
    must(await admin.from("pay_inbox").update({ amt, merchant: "티머니 충전" }).eq("id", row.id).select("id"));
    const tail = await setBalance(real ?? (prev === null ? null : prev + amt), real !== null ? "real" : "calc");
    await done("charged", why || "충전은 지출로 넣지 않고 탈 때 기록해요");
    return `티머니 충전 ${won(amt)}${tail}`;
  }

  // 탈 때 잔액 차이로 먼저 적었는데 내릴 때 전체 요금이 온 경우: 새로 빠진 만큼만 적어요
  if (p.amt && real !== null && prev !== null && prev - real >= 0 && prev - real < amt && recent.some((x: Any) => x.status === "saved" && String(x.why).startsWith("잔액 차이"))) {
    amt = prev - real; why = "잔액 차이로 계산한 추가 요금이에요";
    if (!amt) { const tail = await setBalance(real, "real"); await done("dup", "잔액 차이로 이미 기록했어요"); return `이미 기록했어요: 티머니${tail}`; }
  }
  if (!why && real !== null && prev !== null && T?.how === "real" && prev - real > amt) why = `그사이 못 받은 이용이 ${won(prev - real - amt)} 있을 수 있어요`;
  const memo = p.merchant || "대중교통", ride = ["", "지하철", "버스", "택시"].includes(p.merchant), has = (c: Any) => c && cats.some((x: Any) => x.id === c) ? c : null;
  const cat = (ride ? has("trans") : has(MBImport.categorize(p.merchant, "out", null))) || "etc", id = crypto.randomUUID();
  must(await admin.from("transactions").insert({ id, user_id: user, d: p.d, type: "out", cat, amt, memo, method, fixed_id: null }).select("id"));
  must(await admin.from("pay_inbox").update({ amt, merchant: memo }).eq("id", row.id).select("id"));
  const tail = await setBalance(real ?? (prev === null ? null : prev - amt), real !== null ? "real" : "calc");
  await done("saved", why, id);
  return `티머니 ${memo} ${won(amt)}${tail}`;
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
      return say(b.app !== undefined ? await opened(k.user_id, b.app) : await receive(k.user_id, b));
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
    if (b.op === "push_test") {
      const settings: Any = must(await admin.from("settings").select("data").eq("user_id", user.id).maybeSingle())?.data || {}, t = seoul();
      const { battery } = await budget(user.id, settings, `${t.y}-${String(t.m).padStart(2, "0")}`);
      return json({ sent: await push(admin, user.id, { title: "스타벅스 −5,500원", body: [battery, "✓ 시험 알림 · 결제하면 이렇게 와요"].filter(Boolean).join("\n"), url: "./?v=pay", tag: "pay-test" }) });
    }
    if (b.op === "test") {   // 읽어 보기만 하고 저장하지 않아요
      const { p, raw, transit } = read({ text: String(b.text || "") });
      if (transit) return json({ ...p, kind: p.kind === "none" ? "ignore" : p.kind, method: "티머니", cat: p.kind === "ride" ? "trans" : null });
      const settings: Any = must(await admin.from("settings").select("data").eq("user_id", user.id).maybeSingle())?.data || {};
      const c = p.merchant ? MBImport.categorize(p.merchant, "out", null) : null;
      return json({ ...p, method: matchCard(settings.cards, p.issuer, raw) || p.issuer || "", cat: c });
    }
    return json({ error: "모르는 요청이에요" }, 400);
  } catch (e) { console.error(e); return json({ error: "잠시 뒤 다시 해 주세요" }, 500); }
});
