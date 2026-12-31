(() => {
"use strict";
// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const won = n => (Math.round(n) || 0).toLocaleString("ko-KR") + "원";
const man = n => { n = Math.round(n)||0; const a = Math.abs(n); return a >= 10000 ? (n/10000).toLocaleString("ko-KR",{maximumFractionDigits:1})+"만" : n.toLocaleString("ko-KR"); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const pad = n => String(n).padStart(2, "0");
const ymKey = d => d.getFullYear() + "-" + pad(d.getMonth() + 1);
const today = () => { const d = new Date(); return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()); };
const parseAmt = s => Number(String(s).replace(/[^\d]/g, "")) || 0;
const fmtInput = s => { const n = parseAmt(s); return n ? n.toLocaleString("ko-KR") : ""; };
const DOW = ["일","월","화","수","목","금","토"];

// ---------- defaults ----------
const PRESETS = {
  basic:   { name:"기본 50·30·20", needs:50, wants:30, save:20, desc:"고정비 50%, 생활비 30%, 저축 20%" },
  saver:   { name:"목돈 모으기",   needs:50, wants:20, save:30, desc:"생활비를 줄이고 저축을 30%로" },
  tight:   { name:"빠듯한 달",     needs:60, wants:30, save:10, desc:"고정비가 클 때, 저축은 10%부터" },
};
// 직접 정하기: S.settings.split = {needs, wants, save}
// 모아둔 돈(목돈·다른 통장)에서 나간 저축: 이번 달 월급 계산에서 빼요
const POOL = "모아둔 돈";
const fp = n => String(Math.round((Number(n) || 0) * 10) / 10); // 비율 표시 (소수 첫째 자리)
const presetOf = st => st.preset === "custom" && st.split ? { name:"직접 정하기", ...st.split } : (PRESETS[st.preset] || PRESETS.basic);
const DEFAULT_CATS = [
  {id:"rent", name:"주거·관리비", group:"fixed", budget:0},
  {id:"phone",name:"통신비", group:"fixed", budget:0},
  {id:"ins",  name:"보험", group:"fixed", budget:0},
  {id:"subs", name:"구독", group:"fixed", budget:0},
  {id:"loan", name:"대출상환", group:"fixed", budget:0},
  {id:"food", name:"식비", group:"living", budget:0},
  {id:"cafe", name:"카페·간식", group:"living", budget:0},
  {id:"trans",name:"교통", group:"living", budget:0},
  {id:"shop", name:"쇼핑", group:"living", budget:0},
  {id:"home", name:"생활용품", group:"living", budget:0},
  {id:"fun",  name:"문화·여가", group:"living", budget:0},
  {id:"health",name:"의료·건강", group:"living", budget:0},
  {id:"gift", name:"경조사·선물", group:"living", budget:0},
  {id:"etc",  name:"기타", group:"living", budget:0},
  {id:"sav",  name:"적금·저축", group:"save", budget:0},
  {id:"inv",  name:"투자", group:"save", budget:0},
  {id:"emer", name:"비상금", group:"save", budget:0},
];
const INCOME_CATS = [{id:"salary",name:"월급"},{id:"allow",name:"용돈"},{id:"grant",name:"지원금·장학금"},{id:"side",name:"부수입"},{id:"interest",name:"이자·배당"},{id:"resale",name:"중고 판매"},{id:"bonus",name:"상여·환급"},{id:"inc_etc",name:"기타 수입"}];
const OTHER_METHODS = ["현금","계좌이체"];
const GROUP_LABEL = {fixed:"고정비", living:"생활비", save:"저축"};
const DEFAULT_CARDS = [{id:"card1",name:"체크카드",kind:"체크",limit:0},{id:"card2",name:"신용카드",kind:"신용",limit:0}];
const defaultSettings = () => ({ income:0, preset:"basic", payday:25, cats:DEFAULT_CATS.map(c=>({...c})), cards:DEFAULT_CARDS.map(c=>({...c})), fixed:[], goals:[], sample:false });
const methods = () => [...(S.settings?.cards || []).map(c=>c.name), ...OTHER_METHODS];
const CARD_COLORS = ["var(--in)","var(--out)","var(--accent)","var(--save)","var(--warn)","var(--muted)"];
function cardSpend(txs){
  const by = {};
  for (const x of txs) { if (x.type === "in") continue; const k = x.method || "미지정"; (by[k] = by[k] || {amt:0,n:0}); by[k].amt += x.amt; by[k].n++; }
  return by;
}

// ---------- local cache + cloud sync (Supabase) ----------
const CFG = window.MONEYBOOK_CONFIG || {};
const sb = (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase)
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;
const LS = {
  get(k, d){ try { const v = localStorage.getItem("mb2:"+k); return v ? JSON.parse(v) : d; } catch(e) { return d; } },
  set(k, v){ try { localStorage.setItem("mb2:"+k, JSON.stringify(v)); } catch(e) { toast("기기 저장 공간이 부족해요"); } },
  clear(){ try { Object.keys(localStorage).filter(k => k.startsWith("mb2:")).forEach(k => localStorage.removeItem(k)); } catch(e) {} }
};
// D.tx: every record ever seen (all months), keyed by id. D.queue: ids not yet uploaded.
const D = { tx:{}, queue:{ tx:[], settings:false }, lastPull:null, owner:null, mode:null, user:null, status:"local", statusMsg:"", channel:null };
function loadLocal(){
  S.settings = LS.get("settings", null);
  D.tx = LS.get("tx", {}); D.queue = LS.get("queue", { tx:[], settings:false });
  D.lastPull = LS.get("lastPull", null); D.owner = LS.get("owner", null); D.mode = LS.get("mode", null);
}
function persist(){ LS.set("settings", S.settings); LS.set("tx", D.tx); LS.set("queue", D.queue); LS.set("lastPull", D.lastPull); LS.set("owner", D.owner); LS.set("mode", D.mode); }
const monthTx = m => Object.values(D.tx).filter(x => !x.deleted && x.d.startsWith(m));
const toRow = r => ({ id:r.id, d:r.d, type:r.type, cat:r.cat, amt:r.amt, memo:r.memo||"", method:r.method||"", fixed_id:r.fixedId||null, sample:!!r.sample, deleted:!!r.deleted });
const fromRow = w => { const r = { id:w.id, d:String(w.d).slice(0,10), type:w.type, cat:w.cat, amt:Number(w.amt), memo:w.memo||"", method:w.method||"", sample:!!w.sample, deleted:!!w.deleted, ts:Date.parse(w.created_at)||0 }; if (w.fixed_id) r.fixedId = w.fixed_id; return r; };

function putTx(recs){
  for (const r of recs) { D.tx[r.id] = r; if (!D.queue.tx.includes(r.id)) D.queue.tx.push(r.id); }
  persist(); render(); flush();
}
function removeTx(ids){ putTx(ids.filter(id => D.tx[id]).map(id => ({ ...D.tx[id], deleted:true }))); }
async function saveSettings(){ D.queue.settings = true; persist(); flush(); }

function setStatus(s, msg = ""){ D.status = s; D.statusMsg = msg; paintStatus(); }
function statusText(){
  const n = D.queue.tx.length + (D.queue.settings ? 1 : 0);
  if (!sb || D.mode === "local") return ["", "이 기기에만 저장됨"];
  if (!navigator.onLine) return ["pending", `오프라인 · ${n ? n + "건은 " : ""}연결되면 올려요`];
  if (D.status === "error") return ["off", "동기화 오류 · " + D.statusMsg];
  if (D.status === "syncing" || n) return ["pending", "동기화 중…"];
  return ["ok", "동기화됨 · 아이폰·Mac 연동"];
}
function paintStatus(){ const [cls, t] = statusText(); document.querySelectorAll(".syncline").forEach(el => { el.innerHTML = `<span class="syncdot ${cls}"></span>`; el.append(t); }); }

let flushing = false, flushAgain = false;
async function flush(){
  if (!sb || !D.user || !navigator.onLine) { paintStatus(); return; }
  if (flushing) { flushAgain = true; return; }
  flushing = true; setStatus("syncing");
  try {
    if (D.queue.settings && S.settings) {
      const snap = JSON.stringify(S.settings);
      const { error } = await sb.from("settings").upsert({ user_id:D.user.id, data:JSON.parse(snap) });
      if (error) throw error;
      if (JSON.stringify(S.settings) === snap) D.queue.settings = false;
    } else if (!S.settings) D.queue.settings = false;
    while (D.queue.tx.length) {
      const ids = D.queue.tx.slice(0, 200), snaps = {};
      const rows = ids.filter(id => D.tx[id]).map(id => { snaps[id] = JSON.stringify(D.tx[id]); return { ...toRow(D.tx[id]), user_id:D.user.id }; });
      if (rows.length) { const { error } = await sb.from("transactions").upsert(rows); if (error) throw error; }
      // drop from queue only what did not change while uploading
      D.queue.tx = D.queue.tx.filter(id => !(ids.includes(id) && (!D.tx[id] || JSON.stringify(D.tx[id]) === snaps[id])));
      persist();
      if (D.queue.tx.every(id => ids.includes(id))) break;
    }
    persist(); setStatus("ok");
  } catch (e) { setStatus("error", e.message || "알 수 없는 오류"); }
  finally { flushing = false; if (flushAgain) { flushAgain = false; flush(); } }
}

function mergeRow(w){ if (!w || !w.id || D.queue.tx.includes(w.id)) return; D.tx[w.id] = fromRow(w); if (!D.lastPull || w.updated_at > D.lastPull) D.lastPull = w.updated_at; }
let pulling = false;
async function pull(){
  if (!sb || !D.user || !navigator.onLine || pulling) return;
  pulling = true;
  try {
    // overlap by 10 s so rows committed out of order are not missed; merging is idempotent
    let since = D.lastPull ? new Date(Date.parse(D.lastPull) - 10000).toISOString() : null;
    for (;;) {
      let q = sb.from("transactions").select("*").order("updated_at", { ascending:true }).limit(1000);
      if (since) q = q.gte("updated_at", since);
      const { data, error } = await q; if (error) throw error;
      data.forEach(mergeRow);
      if (data.length < 1000) break;
      since = data[data.length - 1].updated_at;
    }
    const { data:srow, error:e2 } = await sb.from("settings").select("data,updated_at").maybeSingle(); if (e2) throw e2;
    if (srow && !D.queue.settings) S.settings = Object.assign(defaultSettings(), srow.data);
    else if (!srow && S.settings) D.queue.settings = true;   // first device: upload local settings
    persist(); softRender(); if (D.queue.settings || D.queue.tx.length) flush(); else setStatus("ok");
    if (!WK.synced && S.settings) { WK.synced = true; syncWorkPay(false); }
  } catch (e) { setStatus("error", e.message || "불러오지 못했어요"); }
  finally { pulling = false; }
}
function subscribeRealtime(){
  if (D.channel) sb.removeChannel(D.channel);
  const f = "user_id=eq." + D.user.id;
  D.channel = sb.channel("mb-" + D.user.id)
    .on("postgres_changes", { event:"*", schema:"public", table:"transactions", filter:f }, p => { if (p.new && p.new.id) { mergeRow(p.new); persist(); softRender(); if (S.view === "pay" || PAY.transit?.active) payLoad(); } })
    .on("postgres_changes", { event:"*", schema:"public", table:"settings", filter:f }, p => { if (p.new && p.new.data && !D.queue.settings) { S.settings = Object.assign(defaultSettings(), p.new.data); persist(); softRender(); } })
    .subscribe();
}
function onLogin(user){
  if (D.user && D.user.id === user.id) return;
  if (D.owner && D.owner !== user.id) { // someone else used this device before: start clean
    LS.clear(); S.settings = null; D.tx = {}; D.queue = { tx:[], settings:false }; D.lastPull = null; Object.assign(PAY, { st:null, rows:[], text:"", res:null, err:"", transit:null });
  } else if (D.mode === "local" || !D.owner) { // bring this device's offline records into the account
    D.queue.tx = Object.keys(D.tx);
  }
  D.user = user; D.owner = user.id; D.mode = "cloud"; S.authView = null; persist();
  render(); subscribeRealtime(); pull(); payLoad(); pushCheck(); openFromPush();
}
async function signOut(){
  if (LS.get("payPush", false)) await pushDisable();
  try { if (D.channel) sb.removeChannel(D.channel); await sb.auth.signOut(); } catch(e) {}
  LS.clear(); S.settings = null; D.tx = {}; D.queue = { tx:[], settings:false }; D.lastPull = null; D.owner = null; D.user = null; D.mode = null;
  Object.assign(PAY, { st:null, rows:[], text:"", res:null, err:"", transit:null }); render();
}

// ---------- state ----------
const S = { view:"home", month:ymKey(new Date()), settings:null, monthDoc:{tx:[]}, prevDoc:{tx:[]}, loaded:false, authView:null };

// ---------- derived ----------
const catById = id => (S.settings?.cats || []).find(c => c.id === id) || INCOME_CATS.find(c => c.id === id) || {id, name:"미분류", group:"living"};
function plan(){
  const st = S.settings, p = presetOf(st), inc = st.income || 0;
  const fixedSum = st.fixed.filter(f => f.src !== "pool").reduce((a,f)=>a+f.amount,0);
  const needs = inc * p.needs/100, wants = inc * p.wants/100, save = inc * p.save/100;
  return { p, inc, fixedSum, needs, wants, save, slack: needs - fixedSum };
}
function totals(txs){
  const t = {in:0,out:0,save:0,pool:0,fixed:0,living:0,byCat:{}};
  for (const x of txs){
    if (x.type === "in") { t.in += x.amt; continue; }
    const g = catById(x.cat).group;
    if (x.method === POOL) { t.pool += x.amt; t.byCat[x.cat] = (t.byCat[x.cat]||0) + x.amt; continue; }
    if (g === "save") t.save += x.amt; else { t.out += x.amt; t[g] = (t[g]||0) + x.amt; }
    t.byCat[x.cat] = (t.byCat[x.cat]||0) + x.amt;
  }
  return t;
}
// 카테고리별 생활비 예산을 월급 배분의 생활비에 맞춰요 (비율은 유지, 합계는 정확히 target)
const catSum = () => S.settings.cats.filter(c=>c.group==="living").reduce((a,c)=>a+(c.budget||0),0);
function syncCats(target){
  const L = S.settings.cats.filter(c => c.group === "living"), sum = catSum();
  const W = {food:.38,cafe:.08,trans:.1,shop:.14,home:.07,fun:.1,health:.05,gift:.04,etc:.04};
  const w = c => sum ? (c.budget || 0) / sum : (W[c.id] ?? .03);
  const tw = L.reduce((a, c) => a + w(c), 0) || 1;
  const next = L.map(c => Math.round(w(c) / tw * target / 100) * 100);
  const big = next.indexOf(Math.max(...next)); next[big] += Math.round(target) - next.reduce((a, b) => a + b, 0);
  L.forEach((c, i) => c.budget = Math.max(0, next[i]));
  S.settings.catsSynced = true;
}
// 배분이 바뀔 때: 카테고리 예산이 생활비와 맞춰져 있던 경우에만 따라가요 (직접 고친 예산은 건드리지 않음)
function followWants(oldWants){
  const sum = catSum(), now = plan().wants;
  if (!sum || Math.round(now) === Math.round(oldWants)) return;
  if (S.settings.catsSynced !== false && Math.abs(sum - oldWants) < 1000) { syncCats(now); toast(`카테고리 예산도 생활비 ${won(now)}에 맞췄어요`); }
}
// 매달 들어오는 수입 (S.settings.incomes): 있으면 월 실수령액 = 합계
const incomes = () => S.settings.incomes || [];
const incomeSum = () => incomes().reduce((a, x) => a + (x.amount || 0), 0);
function syncIncomeFromList(){ if (incomes().length) applyIncome(incomeSum()); }
function incomePending(ym = S.month){
  const now = new Date(), cur = ym === ymKey(now), [y, m] = ym.split("-").map(Number), last = new Date(y, m, 0).getDate();
  const done = new Set(monthTx(ym).filter(x => x.fixedId).map(x => x.fixedId));
  if (ym > ymKey(now)) return [];
  return incomes().filter(x => !done.has(x.id) && (!cur || Math.min(x.day, last) <= now.getDate()));
}
function livingBudget(){
  const sum = S.settings.cats.filter(c=>c.group==="living").reduce((a,c)=>a+(c.budget||0),0);
  return sum || plan().wants;
}
function daysLeft(){
  const [y,m] = S.month.split("-").map(Number), now = new Date();
  const last = new Date(y, m, 0).getDate();
  if (ymKey(now) !== S.month) return ymKey(now) < S.month ? last : 0;
  return last - now.getDate() + 1;
}

// ---------- icons & nav ----------
const ICONS = {
  home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  book:'<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M9 9h6M9 13h6"/>',
  plan:'<circle cx="12" cy="12" r="8"/><path d="M12 4v8l6 4"/>',
  goal:'<path d="M5 21V4m0 0h11l-2 4 2 4H5"/>',
  work:'<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13.5v3l2 1"/>',
  ai:'<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  tools:'<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 7h8M8 11.5h2M12 11.5h0M16 11.5h0M8 15.5h2M12 15.5h0M16 15.5v2"/>',
  asset:'<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M16 14.5h2"/><path d="M6 6l9-3 1.5 3"/>',
  report:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
const NAV = [["home","홈"],["book","내역"],["work","근무"],["plan","예산"],["asset","자산"],["ai","AI 비서"],["tools","플랜"],["report","리포트"]];
const TABS = ["home","book","work","ai","tools"];
const svgI = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
function renderNav(){
  const items = NAV.map(([k,l]) => `<button class="navbtn" data-nav="${k}" aria-current="${S.view===k || (k==="tools" && S.view==="goal") || (k==="book" && S.view==="import")}">${svgI(k)}<span>${l}</span></button>`).join("");
  $("#rail").innerHTML = `<div class="brand"><i></i>Money📖</div>${items}<button class="navbtn" data-nav="settings" aria-current="${S.view==="settings" || S.view==="pay"}">${svgI("gear")}<span>설정</span></button><div class="sync syncline"></div><button class="btn primary add" data-act="add">+ 기록하기</button>`;
  $("#tabbar").innerHTML = NAV.filter(([k]) => TABS.includes(k)).map(([k,l]) => `<button class="navbtn" data-nav="${k}" aria-current="${S.view===k || (k==="tools" && ["goal","plan","report","asset"].includes(S.view)) || (k==="book" && S.view==="import")}">${svgI(k)}<span>${l}</span></button>`).join("");
}

// ---------- views ----------
function monthLabel(){ const [y,m] = S.month.split("-"); return `${y}년 ${Number(m)}월`; }
function topbar(title, withMonth = true){
  return `<div class="top"><div><h1>${title}</h1><div class="mobile-sync syncline"></div></div><div class="topactions">${withMonth ? `<div class="monthnav"><button data-mon="-1" aria-label="이전 달">‹</button><span>${monthLabel()}</span><button data-mon="1" aria-label="다음 달">›</button></div>` : ""}${S.view!=="settings" ? `<button class="gearbtn" data-nav="settings" aria-label="설정">${svgI("gear")}</button>`:""}</div></div>`;
}
function sampleFlag(){ return S.settings.sample ? `<div class="sample-flag"><span>지금 보이는 숫자는 예시 데이터예요.</span><button class="btn sm" data-act="clearSample">예시 지우고 내 장부 시작</button></div>` : ""; }

function viewOnboard(){
  return `<div class="top"><h1>Money📖</h1></div>
  <div class="sheet grid" style="max-width:560px">
    <div><div class="label">시작하기</div><h2 style="margin-top:4px">한 달 실수령액을 알려주세요</h2>
    <p class="note" style="margin:0">월급을 입력하면 고정비·생활비·저축으로 나눌 금액을 바로 계산해 드려요. 나중에 언제든 바꿀 수 있어요.</p></div>
    <div class="field"><label class="label" for="ob-inc">월 실수령액</label><input id="ob-inc" inputmode="numeric" placeholder="예: 2,800,000" class="num"></div>
    <div class="field"><label class="label" for="ob-pay">월급날</label><select id="ob-pay">${Array.from({length:31},(_,i)=>`<option ${i+1===25?"selected":""}>${i+1}</option>`).join("")}</select></div>
    <div class="row"><button class="btn primary" data-act="obStart">내 장부 만들기</button><button class="btn" data-act="loadSample">예시로 먼저 둘러보기</button></div>
  </div>`;
}

function viewHome(){
  const t = totals(S.monthDoc.tx), pl = plan(), lb = livingBudget();
  const livingLeft = lb - (t.living||0), dl = daysLeft();
  const perDay = dl > 0 ? Math.max(0, livingLeft) / dl : 0;
  const balance = (t.in || pl.inc) - t.out - t.save;
  const cats = S.settings.cats.filter(c => c.group === "living" && (c.budget || t.byCat[c.id]));
  const recent = [...S.monthDoc.tx].sort((a,b)=> b.d.localeCompare(a.d) || (b.ts||0)-(a.ts||0)).slice(0,5);
  const fixedPending = S.settings.fixed.filter(f => !S.monthDoc.tx.some(x => x.fixedId === f.id));
  return `${topbar("이번 달 돈 흐름")}${sampleFlag()}
  <div class="grid">
    <section class="sheet hero">
      <div>
        <div class="label">남은 생활비</div>
        <div class="big num ${livingLeft<0?"c-out":""}">${won(livingLeft)}</div>
        <div class="note">생활비 예산 ${won(lb)} 중 ${won(t.living||0)} 사용${catSum() && Math.abs(catSum() - pl.wants) >= 1000 ? ` · <button class="linkbtn" data-act="autoBudget" style="color:inherit">월급 배분 생활비 ${man(pl.wants)}원에 맞추기</button>` : ""}</div>
        <div class="bar ${livingLeft<0?"over":(t.living/lb>.85?"near":"")}" style="margin-top:10px"><i style="width:${Math.min(100,lb?(t.living||0)/lb*100:0)}%"></i></div>
        <div class="trio">
          <div><span class="label">수입</span><span class="num c-in">${won(t.in)}</span></div>
          <div><span class="label">지출</span><span class="num c-out">${won(t.out)}</span></div>
          <div><span class="label">저축</span><span class="num c-save">${won(t.save)}</span>${t.pool?`<span class="note">+ 모아둔 돈에서 ${man(t.pool)}원</span>`:""}</div>
        </div>
      </div>
      <div class="daily">
        <div class="label">오늘부터 하루에 쓸 수 있는 돈</div>
        <div class="num">${dl>0?won(perDay):"—"}</div>
        <div class="note">${dl>0?`이번 달 ${dl}일 남음 · 일주일이면 ${won(perDay*7)}`:"지난 달이에요"}</div>
        <div class="note" style="margin-top:8px">통장 잔액 추정 <b class="num">${won(balance)}</b></div>
      </div>
    </section>
    ${budgetAlertCard(t)}
    ${fixedCard()}
    ${(S.settings.work && S.settings.work.jobs && S.settings.work.jobs.length) ? (() => { const ps = monthPays(S.month); const net = ps.reduce((a, x) => a + x.p.net, 0), min = ps.reduce((a, x) => a + x.p.minutes, 0); return `<button class="ai-entry" data-nav="work"><span class="ai-orb sm" style="background:linear-gradient(140deg,var(--in),#0B7A60)">⏱</span><span><b>이번 달 근무 예상 실수령 ${won(net)}</b><span class="note">${hm(min)} · 근무처 ${ps.filter(x => x.p.minutes).length}곳</span></span><span class="chev">›</span></button>`; })() : ""}
    ${transitCard(true)}
    ${assetHomeCard()}
    ${sb && D.user ? `<button class="ai-entry" data-nav="ai"><span class="ai-orb sm">✦</span><span><b>AI 비서에게 물어보기</b><span class="note">"이번 달 돈 어디서 샜어?" · 월간 리포트</span></span><span class="chev">›</span></button>` : ""}
    ${payCheckN() ? `<div class="notice row" style="justify-content:space-between"><span>자동으로 넣지 못한 결제가 ${payCheckN()}건 있어요.</span><button class="btn sm" data-nav="pay">확인하기</button></div>`:""}
    ${incomePending().length ? `<div class="notice row" style="justify-content:space-between"><span>이번 달 수입 ${incomePending().length}건(${won(incomePending().reduce((a,x)=>a+x.amount,0))})이 아직 기록되지 않았어요.</span><button class="btn sm" data-act="applyIncome">한 번에 기록</button></div>`:""}
    ${fixedPending.length ? `<div class="notice row" style="justify-content:space-between"><span>이번 달 고정비 ${fixedPending.length}건(${won(fixedPending.reduce((a,f)=>a+f.amount,0))})이 아직 기록되지 않았어요.</span><button class="btn sm" data-act="applyFixed">한 번에 기록</button></div>`:""}
    <div class="grid g2">
      <section class="sheet"><h2>카테고리별 예산 <small><button class="btn sm" data-nav="plan">예산 조정</button></small></h2>
        ${cats.length ? cats.map(c => budgetRow(c, t.byCat[c.id]||0)).join("") : `<p class="note">예산 탭에서 카테고리별 예산을 정하면 여기에 진행률이 보여요.</p>`}
      </section>
      <section class="sheet"><h2>최근 기록 <small><button class="btn sm" data-nav="book">전체 보기</button></small></h2>
        ${recent.length ? `<div class="txlist">${recent.map(txRow).join("")}</div>` : `<div class="empty"><strong>아직 기록이 없어요</strong>오른쪽 아래 + 버튼으로 첫 지출을 적어보세요.</div>`}
      </section>
    </div>
    <div class="grid ${S.settings.goals.length ? "g2" : ""}">
      ${cardSection(false)}
      ${S.settings.goals.length ? `<section class="sheet"><h2>저축 목표 <small><button class="btn sm" data-nav="goal">관리</button></small></h2>${S.settings.goals.map(goalRow).join("")}</section>`:""}
    </div>
  </div>`;
}
function budgetRow(c, used){
  const b = c.budget || 0, r = b ? used / b : 0;
  const st = !b ? "" : r > 1 ? `<span class="pill over">${won(used-b)} 초과</span>` : r > .85 ? `<span class="pill near">${Math.round(r*100)}%</span>` : `<span class="pill ok">${Math.round(r*100)}%</span>`;
  return `<div class="brow"><span>${esc(c.name)} ${st}</span><span class="r num">${won(used)}${b?` / ${man(b)}`:""}</span><div class="bar ${r>1?"over":r>.85?"near":""}"><i style="width:${Math.min(100,r*100)}%"></i></div></div>`;
}
function cardSection(withPrev){
  const cur = cardSpend(S.monthDoc.tx), prev = withPrev ? cardSpend(S.prevDoc.tx) : {};
  const cards = S.settings.cards || [];
  const names = [...cards.map(c=>c.name), ...Object.keys(cur).filter(n => !cards.some(c=>c.name===n))];
  const total = Object.values(cur).reduce((a,v)=>a+v.amt,0);
  const rows = names.filter(n => cur[n] || cards.some(c=>c.name===n)).map((n,i) => {
    const c = cards.find(x=>x.name===n), v = cur[n] || {amt:0,n:0}, lim = c?.limit || 0, r = lim ? v.amt/lim : 0;
    const pill = lim ? (r>1?`<span class="pill over">한도 ${won(v.amt-lim)} 초과</span>`:r>.85?`<span class="pill near">${Math.round(r*100)}%</span>`:`<span class="pill ok">${Math.round(r*100)}%</span>`) : "";
    const pv = prev[n]?.amt || 0, dd = v.amt - pv;
    const cmp = withPrev && pv ? `<span class="${dd>0?"c-out":"c-in"}"> · 지난 달보다 ${dd>0?"▲":"▼"}${won(Math.abs(dd))}</span>` : "";
    return `<div class="brow"><span><b style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${CARD_COLORS[i%6]};margin-right:6px"></b>${esc(n)} <span class="note">${c?esc(c.kind):""}</span> ${pill}</span><span class="r num">${won(v.amt)}${lim?` / ${man(lim)}`:""}</span>
      <div class="bar ${r>1?"over":r>.85?"near":""}"><i style="width:${lim?Math.min(100,r*100):(total?v.amt/total*100:0)}%;${lim?"":`background:${CARD_COLORS[i%6]}`}"></i></div>
      <span class="note" style="grid-column:1/-1">${v.n}건 · 전체의 ${total?Math.round(v.amt/total*100):0}%${cmp}</span></div>`;
  }).join("");
  return `<section class="sheet"><h2>카드별 지출 <small>${S.view==="home"?`<button class="btn sm" data-nav="settings">카드 관리</button>`:`합계 <b class="num">${won(total)}</b>`}</small></h2>
    ${total || cards.length ? rows : `<p class="note">설정에서 카드를 등록하고, 기록할 때 결제 카드를 고르면 여기에 모여요.</p>`}
    <p class="note" style="margin:8px 0 0">한도가 없는 카드는 막대가 전체 지출 중 비중을 보여줘요. 저축 이체도 포함돼요.</p></section>`;
}
function txRow(x){
  const c = catById(x.cat), kind = x.type === "in" ? "in" : (c.group === "save" ? "save" : "out");
  const sign = kind === "in" ? "+" : "−";
  return `<button class="tx" data-edit="${esc(x.id)}"><span class="ico ${kind}">${esc(c.name.slice(0,1))}</span><span style="min-width:0"><span class="t" style="display:block">${esc(x.memo || c.name)}</span><span class="s" style="display:block">${esc(c.name)}${x.method?" · "+esc(x.method):""}${x.fixedId?" · 고정":""}</span></span><span class="a num c-${kind}">${sign}${won(x.amt)}</span></button>`;
}
function goalRow(g){
  const r = g.target ? Math.min(1, g.saved / g.target) : 0;
  let eta = "";
  if (g.monthly > 0 && g.saved < g.target) { const m = Math.ceil((g.target - g.saved) / g.monthly); eta = ` · 월 ${man(g.monthly)}원씩이면 약 ${m}개월`; }
  const left = Math.max(0, g.target - g.saved);
  let workLine = "";
  const jobs = (S.settings.work && S.settings.work.jobs) || [];
  if (left > 0 && jobs.length && window.MBWork) {
    const parts = jobs.map(j => { const p = MBWork.monthPay(j, "2099-01", [{ id: "x", job: j.id, date: "2099-01-05", start: j.start, end: j.end, brk: j.brk }], {}); return p.net > 0 ? `${esc(j.name)} ${Math.ceil(left / p.net)}번` : ""; }).filter(Boolean);
    if (parts.length) workLine = `<div class="note work-goal">⏱ 근무로 채우면: ${parts.join(" · ")} <span class="note">(한 번 근무 실수령 기준, 주휴 제외)</span></div>`;
  }
  return `<div class="goal"><div class="row" style="justify-content:space-between"><b>${esc(g.name)}</b><span class="num note">${won(g.saved)} / ${won(g.target)}</span></div><div class="bar"><i style="width:${r*100}%"></i></div><div class="note">${Math.round(r*100)}% 달성${eta}</div>${workLine}</div>`;
}
// 5. 다가오는 고정비 / 6. 예산 경고
function upcomingFixed(){
  const t = new Date(), ym = ymKey(t), day = t.getDate(), last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  const done = new Set(monthTx(ym).filter(x => x.fixedId).map(x => x.fixedId));
  const rest = S.settings.fixed.filter(f => !done.has(f.id) && Math.min(f.day, last) >= day).sort((a, b) => a.day - b.day);
  return { rest, total: rest.reduce((a, f) => a + f.amount, 0), soon: rest.filter(f => Math.min(f.day, last) - day <= 7) };
}
function fixedCard(){
  if (S.month !== ymKey(new Date()) || !S.settings.fixed.length) return "";
  const u = upcomingFixed(); if (!u.rest.length) return "";
  const day = new Date().getDate();
  return `<section class="sheet"><h2>다가오는 고정비 <small>이번 달 남은 합계 <b class="num">${won(u.total)}</b></small></h2>
    ${u.rest.slice(0, 5).map(f => { const dd = f.day - day; return `<div class="brow" style="grid-template-columns:minmax(0,1fr) auto"><span>${esc(f.name)} <span class="pill ${dd <= 3 ? "near" : "ok"}">${dd === 0 ? "오늘" : dd + "일 뒤"}</span><div class="note">${f.day}일 · ${esc(catById(f.cat).name)}</div></span><span class="num">${won(f.amount)}</span></div>`; }).join("")}
    <p class="note" style="margin:8px 0 0">${u.soon.length ? `7일 안에 ${won(u.soon.reduce((a, f) => a + f.amount, 0))}이 빠져나가요. 통장에 남겨두세요.` : "7일 안에 빠져나갈 고정비는 없어요."}</p></section>`;
}
function budgetAlertCard(t){
  const dl = daysLeft(); if (dl <= 0) return "";
  const warn = S.settings.cats.filter(c => c.group === "living" && c.budget > 0).map(c => ({ c, used: t.byCat[c.id] || 0 })).filter(x => x.used / x.c.budget >= 0.8).sort((a, b) => b.used / b.c.budget - a.used / a.c.budget);
  if (!warn.length) return "";
  return `<section class="sheet alert-card"><h2>예산 경고 <small>남은 ${dl}일</small></h2>
    ${warn.map(({ c, used }) => { const left = c.budget - used, over = left < 0; return `<div class="brow" style="grid-template-columns:minmax(0,1fr) auto"><span>${esc(c.name)} <span class="pill ${over ? "over" : "near"}">${over ? won(-left) + " 초과" : Math.round(used / c.budget * 100) + "%"}</span><div class="note">${over ? "남은 기간엔 쓰지 않는 게 좋아요" : `하루 ${won(left / dl)} 이하로 쓰면 맞춰져요`}</div></span><span class="num">${won(used)} / ${man(c.budget)}</span></div>`; }).join("")}
    ${sb && D.user ? `<button class="btn sm ai-ask" data-act="aiBudget" style="margin-top:10px">✦ AI에게 아끼는 방법 물어보기</button>` : ""}</section>`;
}

function viewBook(){
  const filter = S.bookFilter || "all";
  let txs = [...S.monthDoc.tx];
  if (filter !== "all") txs = txs.filter(x => filter === "in" ? x.type === "in" : (x.type !== "in" && catById(x.cat).group === filter));
  if (S.bookCard) txs = txs.filter(x => x.type !== "in" && (x.method || "미지정") === S.bookCard);
  const cardNames = [...new Set([...methods(), ...S.monthDoc.tx.filter(x=>x.type!=="in").map(x=>x.method||"미지정")])];
  const cardChips = `<button data-cardf="" aria-pressed="${!S.bookCard}">모든 결제수단</button>` + cardNames.map(n=>`<button data-cardf="${esc(n)}" aria-pressed="${S.bookCard===n}">${esc(n)}</button>`).join("");
  const cardSum = S.bookCard ? txs.reduce((a,x)=>a+x.amt,0) : 0;
  if (S.bookQ) { const q = S.bookQ.toLowerCase(); txs = txs.filter(x => (x.memo||"").toLowerCase().includes(q) || catById(x.cat).name.includes(q)); }
  txs.sort((a,b)=> b.d.localeCompare(a.d) || (b.ts||0)-(a.ts||0));
  const byDay = {}; txs.forEach(x => (byDay[x.d] = byDay[x.d] || []).push(x));
  const chips = [["all","전체"],["in","수입"],["fixed","고정비"],["living","생활비"],["save","저축"]].map(([k,l])=>`<button data-bf="${k}" aria-pressed="${filter===k}">${l}</button>`).join("");
  return `${topbar("수입·지출 내역")}${sampleFlag()}
  <section class="sheet">
    <div class="row" style="justify-content:space-between;margin-bottom:8px"><div class="chips">${chips}</div>
    <div class="row"><input id="bookQ" class="btn sm" style="width:150px" placeholder="메모 검색" value="${esc(S.bookQ||"")}"><button class="btn sm primary" data-nav="import">↓ 불러오기</button><button class="btn sm" data-act="exportCsv">CSV 내보내기</button></div></div>
    <div class="chips" style="margin-bottom:8px" aria-label="결제수단">${cardChips}</div>
    ${S.bookCard ? `<p class="note" style="margin:0 0 4px">${esc(S.bookCard)} 이번 달 <b class="num">${won(cardSum)}</b> · ${txs.length}건</p>` : ""}
    ${txs.length ? `<div class="txlist">${Object.keys(byDay).map(d => {
      const dt = new Date(d+"T00:00:00"), out = byDay[d].filter(x=>x.type!=="in"&&catById(x.cat).group!=="save").reduce((a,x)=>a+x.amt,0);
      return `<div class="dayhead"><span>${dt.getMonth()+1}월 ${dt.getDate()}일 (${DOW[dt.getDay()]})</span><span class="num">${out?"−"+won(out):""}</span></div>${byDay[d].map(txRow).join("")}`;
    }).join("")}</div>` : `<div class="empty"><strong>이 달에는 기록이 없어요</strong>+ 기록하기로 수입이나 지출을 추가하세요.</div>`}
  </section>`;
}

function viewPlan(){
  const pl = plan(), st = S.settings, t = totals(S.monthDoc.tx);
  const living = st.cats.filter(c=>c.group==="living"), lsum = living.reduce((a,c)=>a+(c.budget||0),0);
  const presets = Object.entries(PRESETS).map(([k,p])=>`<button data-preset="${k}" aria-pressed="${st.preset===k}">${p.name}</button>`).join("")
    + `<button data-preset="custom" aria-pressed="${st.preset==="custom"}">✎ 직접 정하기</button>`;
  const sp = presetOf(st), splitEd = st.preset === "custom" ? `<div class="split-ed">
      ${[["needs","고정비","c-in"],["wants","생활비",""],["save","저축","c-save"]].map(([k,l,c]) => `<div class="field"><label class="label" for="sp-${k}">${l}</label>
        <div class="split-in"><input id="sp-${k}" data-split="${k}" type="number" inputmode="decimal" min="0" max="100" step="0.1" value="${fp(sp[k])}"><span>%</span></div>
        <input type="range" data-split="${k}" min="0" max="100" step="1" value="${sp[k]}" aria-label="${l} 비율">
        <div class="split-amt"><input class="num ${c}" inputmode="numeric" data-splitamt="${k}" value="${fmtInput(Math.round((st.income||0) * sp[k] / 100)) || "0"}" aria-label="${l} 금액"><span>원</span></div></div>`).join("")}
      <p class="note" style="grid-column:1/-1;margin:0">비율(%)이나 금액(원) 중 편한 쪽을 적으세요. 고정비·생활비를 바꾸면 저축이, 저축을 바꾸면 생활비가 자동으로 맞춰져서 합계는 늘 실수령액과 같아요. 실수령액이 바뀌면 고정비·생활비 금액은 그대로 두고 차액을 저축에서 조정해요.</p>
    </div>` : "";
  const emerTarget = (pl.fixedSum + pl.wants) * 3;
  return `${topbar("월급 배분과 예산", false)}${sampleFlag()}
  <div class="grid">
    <section class="sheet">
      <h2>월급 배분 비서 <small>실수령액을 넣으면 자동으로 나눠요</small></h2>
      <div class="grid g2" style="align-items:end">
        <div class="field"><label class="label" for="inc">월 실수령액${incomes().length ? ` <span class="note">· 수입 구성 합계</span>` : ""}</label><input id="inc" class="num" inputmode="numeric" value="${fmtInput(st.income)}"${incomes().length ? ` readonly title="아래 '매달 들어오는 수입'에서 바꿔요"` : ""}></div>
        <div class="field"><span class="label">배분 방식</span><div class="chips">${presets}</div></div>
      </div>
      ${splitEd}
      <div class="stack" aria-hidden="true"><i style="width:${pl.p.needs}%;background:var(--in)"></i><i style="width:${pl.p.wants}%;background:var(--accent)"></i><i style="width:${pl.p.save}%;background:var(--save)"></i></div>
      <div class="alloc">
        <div><span class="label">고정비 ${fp(pl.p.needs)}%</span><span class="num c-in">${won(pl.needs)}</span><span class="note">등록된 고정비 ${won(pl.fixedSum)}</span></div>
        <div><span class="label">생활비 ${fp(pl.p.wants)}%</span><span class="num" style="color:var(--accent)">${won(pl.wants)}</span><span class="note">주당 ${won(pl.wants/4.3)}</span></div>
        <div><span class="label">저축 ${fp(pl.p.save)}%</span><span class="num c-save">${won(pl.save)}</span><span class="note">1년이면 ${won(pl.save*12)}</span></div>
        <div><span class="label">비상금 목표</span><span class="num">${won(emerTarget)}</span><span class="note">한 달 지출의 3개월치</span></div>
      </div>
      ${pl.inc && pl.slack < 0 ? `<p class="notice" style="margin:12px 0 0">고정비가 배분액보다 ${won(-pl.slack)} 많아요. '빠듯한 달' 방식을 쓰거나 구독·통신비부터 줄여보세요.</p>` : pl.inc && pl.slack > 0 ? `<p class="note" style="margin:12px 0 0">고정비 몫에서 ${won(pl.slack)}이 남아요. 저축으로 돌리면 월 ${won(pl.save+pl.slack)}을 모을 수 있어요.</p>`:""}
      ${catSum() && Math.abs(catSum() - pl.wants) >= 1000 ? `<p class="notice" style="margin:12px 0 0">카테고리별 예산 합계가 <b>${won(catSum())}</b>라서, 홈의 '남은 생활비'는 이 금액 기준이에요. 월급 배분의 생활비 ${won(pl.wants)}에 맞추려면 아래 버튼을 누르세요.</p>` : ""}
      <div class="row" style="margin-top:12px"><button class="btn primary" data-act="autoBudget">${catSum() ? `카테고리 예산을 생활비 ${won(pl.wants)}에 맞추기` : `생활비 ${won(pl.wants)}를 카테고리에 자동 배분`}</button></div>
      <p class="note" style="margin:8px 0 0">일반적인 예산 비율을 계산해 주는 도구예요. 금융 상품 추천이나 투자 조언은 아니에요.</p>
    </section>

    <section class="sheet" id="incomes">
      <h2>매달 들어오는 수입 <small>합계 <b class="num c-in">${won(incomeSum())}</b>${incomes().length ? " · 월 실수령액에 자동 반영" : ""}</small></h2>
      <div class="tablewrap"><table><thead><tr><th>항목</th><th>종류</th><th class="n">입금일</th><th class="n">금액</th><th></th></tr></thead><tbody>
      ${incomes().map(x=>`<tr><td>${esc(x.name)}</td><td>${esc((INCOME_CATS.find(c=>c.id===x.cat)||INCOME_CATS[7]).name)}</td><td class="n num">${x.day}일</td><td class="n num c-in">${won(x.amount)}</td><td class="n"><button class="btn sm danger" data-act="delIncome" data-id="${esc(x.id)}">삭제</button></td></tr>`).join("") || `<tr><td colspan="5" class="note">월급, 용돈, 지원금처럼 매달 들어오는 돈을 나눠 적으면 월 실수령액이 합계로 계산돼요.</td></tr>`}
      </tbody></table></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));margin-top:12px;align-items:end">
        <div class="field"><label class="label" for="ic-name">항목</label><input id="ic-name" placeholder="예: 부모님 용돈"></div>
        <div class="field"><label class="label" for="ic-cat">종류</label><select id="ic-cat">${INCOME_CATS.map(c=>`<option value="${c.id}">${c.name}</option>`).join("")}</select></div>
        <div class="field"><label class="label" for="ic-day">입금일</label><input id="ic-day" inputmode="numeric" placeholder="25"></div>
        <div class="field"><label class="label" for="ic-amt">금액</label><input id="ic-amt" class="num" inputmode="numeric" placeholder="300,000"></div>
        <button class="btn" data-act="addIncome">추가</button>
      </div>
      ${!incomes().length && st.income ? `<p class="note" style="margin:10px 0 0">처음 추가하면 지금 적힌 실수령액 ${won(st.income)} 대신 목록 합계를 써요. 월급도 함께 적어 주세요.</p>` : ""}
    </section>

    <section class="sheet">
      <h2>고정비 <small>매달 나가는 돈 · 합계 <b class="num">${won(pl.fixedSum)}</b>${st.fixed.some(f=>f.src==="pool")?` · 모아둔 돈에서 ${won(st.fixed.filter(f=>f.src==="pool").reduce((a,f)=>a+f.amount,0))} 별도`:""}</small></h2>
      <div class="tablewrap"><table><thead><tr><th>항목</th><th>카테고리</th><th class="n">출금일</th><th class="n">금액</th><th></th></tr></thead><tbody>
      ${st.fixed.map(f=>`<tr><td>${esc(f.name)}${f.src==="pool"?` <span class="pill">모아둔 돈에서</span>`:""}</td><td>${esc(catById(f.cat).name)}</td><td class="n num">${f.day}일</td><td class="n num">${won(f.amount)}</td><td class="n"><button class="btn sm danger" data-delfixed="${esc(f.id)}">삭제</button></td></tr>`).join("") || `<tr><td colspan="5" class="note">월세, 통신비, 보험, 구독처럼 매달 같은 돈을 등록하세요.</td></tr>`}
      </tbody></table></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));margin-top:12px;align-items:end">
        <div class="field"><label class="label" for="fx-name">항목</label><input id="fx-name" placeholder="예: 휴대폰 요금"></div>
        <div class="field"><label class="label" for="fx-cat">카테고리</label><select id="fx-cat">${st.cats.filter(c=>c.group!=="living").map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select></div>
        <div class="field"><label class="label" for="fx-day">출금일</label><input id="fx-day" inputmode="numeric" placeholder="25"></div>
        <div class="field"><label class="label" for="fx-amt">금액</label><input id="fx-amt" class="num" inputmode="numeric" placeholder="55,000"></div>
        <div class="field"><label class="label" for="fx-src">어디서 나가나요</label><select id="fx-src"><option value="">이번 달 월급에서</option><option value="pool">모아둔 돈에서</option></select></div>
        <button class="btn" data-act="addFixed">추가</button>
      </div>
    </section>

    <section class="sheet">
      <h2>생활비 카테고리 예산 <small>합계 <b class="num">${won(lsum)}</b> / 배분 ${won(pl.wants)}</small></h2>
      <div class="tablewrap"><table><thead><tr><th>카테고리</th><th class="n">이번 달 사용</th><th class="n">월 예산</th></tr></thead><tbody>
      ${living.map(c=>`<tr><td>${esc(c.name)}</td><td class="n num">${won(t.byCat[c.id]||0)}</td><td class="n"><input class="num budget-in" data-cat="${esc(c.id)}" inputmode="numeric" value="${fmtInput(c.budget)}" style="width:120px;text-align:right;border:1px solid var(--line);border-radius:6px;padding:6px 8px;background:var(--paper)"></td></tr>`).join("")}
      </tbody></table></div>
    </section>
  </div>`;
}

function viewGoal(){
  const g = S.settings.goals;
  return `${topbar("저축 목표", false)}${sampleFlag()}
  <div class="grid g2">
    <section class="sheet"><h2>진행 중인 목표</h2>
      ${g.length ? g.map(x => goalRow(x) + `<div class="row" style="padding-bottom:10px"><input class="btn sm num" id="gadd-${esc(x.id)}" inputmode="numeric" placeholder="금액" style="width:110px"><button class="btn sm" data-gadd="${esc(x.id)}">모은 돈 추가</button><button class="btn sm danger" data-gdel="${esc(x.id)}">삭제</button></div>`).join("") : `<div class="empty"><strong>목표가 없어요</strong>여행, 비상금, 전세자금처럼 모을 이유를 하나 정해보세요.</div>`}
    </section>
    <section class="sheet"><h2>새 목표</h2>
      <div class="grid">
        <div class="field"><label class="label" for="g-name">이름</label><input id="g-name" placeholder="예: 내년 여름 여행"></div>
        <div class="field"><label class="label" for="g-target">목표 금액</label><input id="g-target" class="num" inputmode="numeric" placeholder="2,000,000"></div>
        <div class="field"><label class="label" for="g-monthly">매달 모을 금액</label><input id="g-monthly" class="num" inputmode="numeric" placeholder="${fmtInput(plan().save/2)||"200,000"}"></div>
        <button class="btn primary" data-act="addGoal">목표 만들기</button>
      </div>
    </section>
  </div>`;
}

function viewReport(){
  const t = totals(S.monthDoc.tx), p = totals(S.prevDoc.tx);
  const cats = Object.entries(t.byCat).filter(([id])=>catById(id).group!=="save").sort((a,b)=>b[1]-a[1]);
  const total = cats.reduce((a,[,v])=>a+v,0);
  const COLORS = ["var(--accent)","var(--in)","var(--out)","var(--save)","var(--warn)","var(--muted)"];
  let acc = 0; const R = 70, C = 2*Math.PI*R;
  const top = cats.slice(0,5); const rest = cats.slice(5).reduce((a,[,v])=>a+v,0);
  const segs = [...top.map(([id,v])=>[catById(id).name,v]), ...(rest?[["그 외",rest]]:[])];
  const arcs = segs.map(([n,v],i)=>{ const len = total? v/total*C:0; const s = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="${COLORS[i%6]}" stroke-width="22" stroke-dasharray="${len} ${C-len}" stroke-dashoffset="${-acc}" transform="rotate(-90 90 90)"/>`; acc += len; return s; }).join("");
  // daily bars
  const [y,m] = S.month.split("-").map(Number), last = new Date(y,m,0).getDate();
  const daily = Array(last).fill(0);
  S.monthDoc.tx.forEach(x=>{ if (x.type!=="in" && catById(x.cat).group==="living") daily[Number(x.d.slice(8))-1]+=x.amt; });
  const maxD = Math.max(1,...daily), W = 600, H = 150, bw = W/last;
  const avg = daily.reduce((a,b)=>a+b,0)/ (daysLeft()? Math.max(1,last-daysLeft()+1) : last);
  const yAvg = H-20 - (avg/maxD)*(H-30);
  const bars = daily.map((v,i)=>`<rect x="${i*bw+1}" y="${H-20-(v/maxD)*(H-30)}" width="${Math.max(1,bw-2)}" height="${(v/maxD)*(H-30)}" rx="2" fill="${v>avg*1.5?"var(--out)":"var(--accent)"}"/>`).join("")
    + [1,10,20,last].map(d=>`<text x="${(d-.5)*bw}" y="${H-5}" text-anchor="middle">${d}일</text>`).join("")
    + (avg ? `<line x1="0" x2="${W}" y1="${yAvg}" y2="${yAvg}" stroke="var(--muted)" stroke-dasharray="4 4"/><text x="${W-2}" y="${yAvg-4}" text-anchor="end">평균 ${man(avg)}</text>`:"");
  const diff = (a,b,upGood=false) => { const d = a-b; if (!b) return `<span class="note">—</span>`; const good = upGood ? d>=0 : d<=0; return `<span class="${good?"c-in":"c-out"}">${d>0?"▲":"▼"} ${won(Math.abs(d))}</span>`; };
  const savingRate = t.in ? Math.round(t.save / t.in * 100) : 0;
  return `${topbar("월간 리포트")}${sampleFlag()}
  <div class="grid">
    <div class="grid g3">
      <section class="sheet"><div class="label">총 지출</div><div class="big num c-out" style="font-size:26px">${won(t.out)}</div><div class="note">지난 달 대비 ${diff(t.out,p.out)}</div></section>
      <section class="sheet"><div class="label">저축률</div><div class="big num c-save" style="font-size:26px">${savingRate}%</div><div class="note">수입 ${won(t.in)} 중 ${won(t.save)} 저축</div></section>
      <section class="sheet"><div class="label">생활비 하루 평균</div><div class="big num" style="font-size:26px">${won(avg)}</div><div class="note">고정비·저축 제외</div></section>
    </div>
    <div class="grid g2">
      <section class="sheet"><h2>어디에 썼을까</h2>
        ${total ? `<div class="donutwrap"><svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label="카테고리별 지출 비중"><circle cx="90" cy="90" r="${R}" fill="none" stroke="var(--bg)" stroke-width="22"/>${arcs}<text x="90" y="86" text-anchor="middle" style="font-size:11px">지출 합계</text><text x="90" y="104" text-anchor="middle" style="font-size:14px;fill:var(--ink);font-weight:600">${man(total)}원</text></svg>
        <div class="legend">${segs.map(([n,v],i)=>`<span><b style="background:${COLORS[i%6]}"></b>${esc(n)} <span class="num note" style="margin-left:auto">${Math.round(v/total*100)}% · ${won(v)}</span></span>`).join("")}</div></div>` : `<p class="note">이 달 지출 기록이 없어요.</p>`}
      </section>
      <section class="sheet"><h2>지난 달과 비교</h2>
        <div class="tablewrap"><table><thead><tr><th>구분</th><th class="n">이번 달</th><th class="n">지난 달</th><th class="n">차이</th></tr></thead><tbody>
        ${[["수입","in"],["고정비","fixed"],["생활비","living"],["저축","save"]].map(([l,k])=>`<tr><td>${l}</td><td class="n num">${won(t[k]||0)}</td><td class="n num">${won(p[k]||0)}</td><td class="n num">${diff(t[k]||0,p[k]||0,k==="in"||k==="save")}</td></tr>`).join("")}
        </tbody></table></div>
      </section>
    </div>
    ${cardSection(true)}
    ${(() => { const ins = S.monthDoc.tx.filter(x => x.type === "in"), tot = ins.reduce((a,x)=>a+x.amt,0); if (!tot) return "";
      const by = {}; ins.forEach(x => by[x.cat] = (by[x.cat]||0) + x.amt);
      const rows = Object.entries(by).sort((a,b)=>b[1]-a[1]);
      const COL = ["var(--in)","var(--accent)","var(--save)","var(--warn)","var(--out)","var(--muted)"];
      return `<section class="sheet"><h2>어디서 들어왔을까 <small>이번 달 수입 <b class="num c-in">${won(tot)}</b></small></h2>
        <div class="stack" aria-hidden="true" style="margin:4px 0 12px">${rows.map(([c,v],i)=>`<i style="width:${v/tot*100}%;background:${COL[i%6]}"></i>`).join("")}</div>
        ${rows.map(([c,v],i)=>`<div class="kv-row"><span><i class="dot" style="background:${COL[i%6]}"></i>${esc((INCOME_CATS.find(k=>k.id===c)||{name:"기타 수입"}).name)}</span><span class="num">${won(v)} <span class="note">${Math.round(v/tot*100)}%</span></span></div>`).join("")}
      </section>`; })()}
    <section class="sheet"><h2>날짜별 생활비 <small>평균의 1.5배를 넘은 날은 빨간색</small></h2>
      <div class="tablewrap"><svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:420px;height:auto" role="img" aria-label="날짜별 생활비 막대 그래프">${bars}</svg></div>
    </section>
  </div>`;
}

function viewSettings(){
  const st = S.settings;
  return `${topbar("설정", false)}
  <div class="grid g2">
    <section class="sheet grid"><h2>기본 정보</h2>
      <div class="field"><label class="label" for="set-pay">월급날</label><select id="set-pay">${Array.from({length:31},(_,i)=>`<option ${i+1===st.payday?"selected":""}>${i+1}</option>`).join("")}</select></div>
    </section>
    <section class="sheet grid"><h2>계정과 동기화</h2>
      <p class="note syncline" style="margin:0"></p>
      ${D.user ? `<p class="note" style="margin:0">로그인: ${esc(D.user.email||"")}</p><div class="row"><button class="btn" data-act="syncNow">지금 동기화</button><button class="btn danger" data-act="logout">로그아웃</button></div><p class="note" style="margin:0">아이폰과 Mac에서 같은 계정으로 로그인하면 기록이 자동으로 맞춰져요.</p>`
        : sb ? `<p class="note" style="margin:0">지금은 이 기기에만 저장돼요. 로그인하면 지금까지의 기록을 계정에 올리고 다른 기기와 연동해요.</p><button class="btn primary" data-act="goLogin">로그인하고 동기화 켜기</button>`
        : `<p class="note" style="margin:0">아직 동기화 서버(Supabase)가 설정되지 않았어요. config.js에 주소와 키를 넣으면 로그인과 연동이 켜져요.</p>`}
    </section>
    <section class="sheet grid"><h2>결제 자동 기록</h2>
      <p class="note" style="margin:0">카드로 결제하면 아이폰 단축어가 알림을 보내서, 앱을 열지 않아도 가계부에 적혀요.</p>
      <button class="btn" data-nav="pay" style="justify-self:start">${PAY.st?.last_used ? "연결 상태 보기" : "연결하기"}</button>
    </section>
    <section class="sheet grid" id="cards"><h2>내 카드 <small>한도를 넣으면 사용률을 보여줘요</small></h2>
      <div class="tablewrap"><table><thead><tr><th>카드</th><th>종류</th><th class="n">월 한도·목표</th><th></th></tr></thead><tbody>
      ${(st.cards||[]).map(c=>`<tr><td>${esc(c.name)}</td><td>${esc(c.kind)}</td><td class="n"><input class="num card-limit" data-card="${esc(c.id)}" inputmode="numeric" placeholder="없음" value="${fmtInput(c.limit)}" style="width:110px;text-align:right;border:1px solid var(--line);border-radius:6px;padding:6px 8px;background:var(--paper)"></td><td class="n"><button class="btn sm danger" data-delcard="${esc(c.id)}">삭제</button></td></tr>`).join("") || `<tr><td colspan="4" class="note">등록된 카드가 없어요.</td></tr>`}
      </tbody></table></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(110px,1fr));align-items:end">
        <div class="field"><label class="label" for="card-name">카드 이름</label><input id="card-name" placeholder="예: 생활비 체크카드"></div>
        <div class="field"><label class="label" for="card-kind">종류</label><select id="card-kind"><option>신용</option><option>체크</option></select></div>
        <div class="field"><label class="label" for="card-limit">월 한도·목표</label><input id="card-limit" class="num" inputmode="numeric" placeholder="500,000"></div>
        <button class="btn" data-act="addCard">카드 추가</button>
      </div>
      <p class="note" style="margin:0">삭제해도 지난 기록의 카드 이름은 그대로 남아요.</p>
    </section>
    <section class="sheet grid"><h2>카테고리 추가</h2>
      <div class="field"><label class="label" for="cat-name">이름</label><input id="cat-name" placeholder="예: 반려동물"></div>
      <div class="field"><label class="label" for="cat-group">구분</label><select id="cat-group"><option value="living">생활비</option><option value="fixed">고정비</option><option value="save">저축</option></select></div>
      <button class="btn" data-act="addCat">추가</button>
    </section>
    <section class="sheet grid"><h2>백업</h2>
      <p class="note" style="margin:0">이번 달 내역을 엑셀에서 열 수 있는 CSV로 받아요.</p>
      <div class="row"><button class="btn" data-nav="import">은행·카드 내역 불러오기</button><button class="btn" data-act="exportCsv">이번 달 CSV 받기</button></div>
    </section>
    <section class="sheet grid"><h2>초기화</h2>
      ${S.confirmReset ? `<p class="notice" style="margin:0">설정, 고정비, 목표와 이번 달 기록이 지워져요. 되돌릴 수 없어요.</p><div class="row"><button class="btn danger" data-act="resetYes">지우기</button><button class="btn" data-act="resetNo">취소</button></div>` : `<button class="btn danger" data-act="reset">장부 초기화</button>`}
    </section>
  </div>`;
}

// ---------- 플랜: 계산기 10종 ----------
const C = window.MBCalc;
const R = C.RULES;
const fixedBy = cats => S.settings.fixed.filter(f => cats.includes(f.cat)).reduce((a, f) => a + f.amount, 0);
const grossGuess = () => Math.round((S.settings.income || 0) * 12 / 0.82 / 1e6) * 1e6;
// last 3 full-or-current months of expense records
function recentTx(monthsBack = 3){
  const [y, m] = ymKey(new Date()).split("-").map(Number), keys = [];
  for (let k = 0; k < monthsBack; k++) keys.push(ymKey(new Date(y, m - 1 - k, 1)));
  return { keys, tx: Object.values(D.tx).filter(x => !x.deleted && keys.includes(x.d.slice(0, 7))) };
}
const monthsWithData = txs => Math.max(1, new Set(txs.map(x => x.d.slice(0, 7))).size);
const pct = (n, d = 0) => (n * 100).toFixed(d) + "%";
const ym = monthsAhead => { const d = new Date(); d.setMonth(d.getMonth() + monthsAhead); return `${d.getFullYear()}년 ${d.getMonth() + 1}월`; };
const dur = months => months == null ? "50년 넘게" : months < 12 ? `${months}개월` : `${Math.floor(months / 12)}년${months % 12 ? " " + (months % 12) + "개월" : ""}`;

// result building blocks (all values pass through esc or number formatting)
const H = {
  head: (label, value, sub = "", tone = "") => `<div class="calc-head ${tone}"><div class="label">${esc(label)}</div><div class="calc-big num">${value}</div>${sub ? `<div class="note">${sub}</div>` : ""}</div>`,
  kv: rows => `<div class="kv">${rows.filter(Boolean).map(([k, v, s]) => `<div class="kv-row"><span>${esc(k)}${s ? `<small>${s}</small>` : ""}</span><b class="num">${v}</b></div>`).join("")}</div>`,
  meter: (ratio, marks) => `<div class="meter"><div class="bar ${ratio > 1 ? "over" : ratio > .8 ? "near" : ""}"><i style="width:${Math.min(100, Math.max(0, ratio * 100))}%"></i></div>${marks ? `<div class="meter-marks note">${marks}</div>` : ""}</div>`,
  notes: list => `<ul class="calc-notes">${list.map(t => `<li>${t}</li>`).join("")}</ul>`,
  pill: (t, tone) => `<span class="pill ${tone}">${esc(t)}</span>`,
};
const ruleNote = `기준: ${R.year}년 일반 규정을 단순화한 추정치예요. 대출·세금 결정 전에는 은행·국세청(홈택스)에서 꼭 확인하세요.`;

// field helpers: type won|pct|num|sel|bool ; shared:true → saved in settings.profile
const F = {
  won: (id, label, def, help, extra = {}) => ({ id, label, type:"won", def, help, ...extra }),
  pct: (id, label, def, help, extra = {}) => ({ id, label, type:"pct", def, help, ...extra }),
  num: (id, label, def, unit, help, extra = {}) => ({ id, label, type:"num", def, unit, help, ...extra }),
  sel: (id, label, def, opts, help, extra = {}) => ({ id, label, type:"sel", def, opts, help, ...extra }),
  bool: (id, label, def, help, extra = {}) => ({ id, label, type:"bool", def, help, ...extra }),
};
const GROSS = () => F.won("gross", "세전 연봉", grossGuess(), "원천징수영수증의 총급여. 모르면 월 실수령액으로 추정한 값이에요", { shared:true });

const CALCS = [
  { key:"split", group:"flow", title:"매달 어떻게 나눌까", desc:"월급을 고정비·생활비·저축으로", link:"plan",
    status: () => { const p = plan(); return p.inc ? `저축 ${fp(p.p.save)}% · 월 ${man(p.save)}원` : "월급 입력 필요"; } },
  { key:"month", group:"flow", title:"이번 달 예산", desc:"카테고리별 남은 돈", link:"home",
    status: () => { const t = totals(monthTx(ymKey(new Date()))); return `생활비 ${man(livingBudget() - (t.living || 0))}원 남음`; } },
  { key:"report", group:"flow", title:"월간 리포트", desc:"어디에 썼는지 그래프로", link:"report", status: () => "차트·지난 달 비교" },
  { key:"assets", group:"flow", title:"내 자산·적금", desc:"통장·예금·적금 잔액과 만기, 목돈 정리", link:"asset", status: () => { const L = S.settings.assets || []; return L.length ? `${man(L.reduce((a, x) => a + (x.bal || 0), 0))}원` : "계좌 등록"; } },
  { key:"workpay", group:"flow", title:"근무·급여", desc:"여러 근무처 스케줄과 실수령", link:"work", status: () => { const ps = (S.settings.work && S.settings.work.jobs || []).length ? monthPays(S.month) : []; return ps.length ? `이번 달 ${man(ps.reduce((a, x) => a + x.p.net, 0))}원` : "근무처 등록"; } },
  { key:"recurring", group:"flow", title:"정기지출", desc:"매달 빠지는 돈과 구독 점검",
    status: () => `월 ${man(S.settings.fixed.filter(f => f.src !== "pool").reduce((a, f) => a + f.amount, 0))}원 · ${S.settings.fixed.length}건`,
    fields: () => [],
    compute(){
      const fx = S.settings.fixed, total = fx.reduce((a, f) => a + f.amount, 0), inc = S.settings.income || 0;
      if (!fx.length) return H.head("등록된 정기지출", "0원", "예산 탭의 고정비에 월세·통신비·보험·구독을 등록하면 여기서 점검해요");
      const byCat = {}; fx.forEach(f => byCat[f.cat] = (byCat[f.cat] || 0) + f.amount);
      const subs = fx.filter(f => f.cat === "subs"), subsSum = subs.reduce((a, f) => a + f.amount, 0);
      const r = inc ? total / inc : 0;
      return H.head("매달 자동으로 나가는 돈", won(total), `1년이면 ${won(total * 12)}${inc ? ` · 월급의 ${pct(r)}` : ""}`, r > .5 ? "bad" : "")
        + (inc ? H.meter(r / .5, "월급의 50% 이내가 권장선이에요") : "")
        + H.kv(Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => [catById(c).name, won(v), inc ? pct(v / inc, 1) : ""]))
        + (subs.length ? `<h3 class="calc-sub">구독 ${subs.length}개 · 월 ${won(subsSum)}</h3>` + H.kv(subs.map(f => [f.name, won(f.amount), `1년 ${won(f.amount * 12)}`])) : "")
        + H.notes([
          subs.length ? `구독 하나만 정리해도 1년에 평균 ${won(subsSum / subs.length * 12)}을 아껴요.` : "구독(OTT·음악·클라우드)도 고정비에 등록해 두면 새는 돈이 보여요.",
          "통신비는 알뜰폰 요금제로 바꾸면 보통 월 3~5만 원이 줄어요.",
          `<button class="btn sm" data-nav="plan">고정비 편집하기</button>`]);
    } },
  { key:"loan", group:"check", title:"부채·적정 대출", desc:"내 소득이면 얼마까지 안전할까",
    status: () => S.settings.income ? `안전 한도 약 ${man(calcResult("loan")?.comfortable || 0)}원` : "월급 입력 필요",
    fields: () => [
      GROSS(),
      F.won("takeHome", "월 실수령액", S.settings.income || 0),
      F.won("existingAnnual", "기존 대출 1년 원리금", fixedBy(["loan"]) * 12, "신용대출·학자금·할부 등 1년 동안 갚는 원금+이자"),
      F.pct("rate", "예상 대출 금리", 4.2),
      F.num("years", "상환 기간", 30, "년"),
      F.sel("region", "집 위치", "capital", [["capital","수도권"],["local","비수도권"],["none","주택담보 아님"]]),
      F.won("price", "집값 (모르면 0)", 0, "넣으면 LTV 한도도 같이 계산해요"),
      F.pct("ltv", "LTV", R.ltvNormal * 100, `규제지역은 보통 ${R.ltvRegulated * 100}%`, { adv:true }),
      F.pct("stress", "스트레스 가산금리(수도권)", R.stressCapital, "출처에 따라 3.0%p로 안내되기도 해요", { adv:true }),
      F.pct("dsr", "DSR 한도", R.dsrBank * 100, "은행 40%, 2금융권 50%", { adv:true }),
      F.won("cap", "수도권 주담대 최대 한도", R.capitalLoanCap, "", { adv:true }),
    ],
    calc: v => C.loanCapacity({ ...v, dsr: v.dsr / 100, ltv: v.ltv / 100, stressLocal: R.stressLocal }),
    compute(v, r){
      if (!v.gross || !v.takeHome) return H.head("적정 대출", "—", "세전 연봉과 월 실수령액을 입력해 주세요");
      const lim = x => x === Infinity ? "제한 없음" : won(x);
      return H.head("안전하게 빌릴 수 있는 돈", won(r.comfortable), `월 상환 ${won(r.payment(r.comfortable))} · 실수령의 25% 이내`, "good")
        + H.kv([
          ["조금 빠듯하게 (실수령 35%)", won(r.stretch), `월 ${won(r.payment(r.stretch))}`],
          ["규제상 최대", won(r.regulatoryMax), `${r.binding} 기준에 걸려요 · 월 ${won(r.payment(r.regulatoryMax))}`],
        ])
        + `<h3 class="calc-sub">한도별로 보면</h3>`
        + H.kv([
          ["DSR 기준", won(r.byDsr), `스트레스 금리 +${r.stress}%p 반영`],
          ["LTV 기준", lim(r.byLtv)],
          v.region === "capital" ? ["수도권 한도", lim(r.byCap)] : null,
          ["지금 DSR", pct(r.currentDsr, 1), `안전 금액을 빌리면 ${pct(r.dsrAfter(r.comfortable), 1)}`],
        ])
        + H.notes([
          "규제상 최대는 은행이 빌려줄 수 있는 돈이지, 갚기 편한 돈이 아니에요. 생활비·저축을 지키려면 월 상환액을 실수령의 25~30% 안에 두는 게 일반적인 기준이에요.",
          `금리가 1%p 오르면 안전 금액 기준 월 상환이 ${won(C.pmt(r.comfortable, v.rate + 1, v.years * 12) - r.payment(r.comfortable))} 늘어요.`,
          ruleNote]);
    } },
  { key:"insurance", group:"check", title:"보험", desc:"보험료가 월급에 비해 적당한지",
    status: () => { const p = fixedBy(["ins"]); return p ? `월 ${man(p)}원` : "보험료 입력"; },
    fields: () => [ F.won("premium", "매달 내는 보험료 합계", fixedBy(["ins"])), F.won("takeHome", "월 실수령액", S.settings.income || 0) ],
    compute(v){
      if (!v.takeHome) return H.head("보험료 비중", "—", "월 실수령액을 입력해 주세요");
      const r = v.premium / v.takeHome;
      const [t, tone] = r <= .08 ? ["적정", "ok"] : r <= .12 ? ["점검 필요", "near"] : ["많은 편", "over"];
      return H.head("월급 대비 보험료", pct(r, 1), `${won(v.premium)} / ${won(v.takeHome)} ${H.pill(t, tone)}`, tone === "over" ? "bad" : "")
        + H.meter(r / .12, "일반적으로 실수령의 5~8%면 적정, 10%를 넘으면 점검을 권해요")
        + H.kv([["1년 보험료", won(v.premium * 12)], ["10년이면", won(v.premium * 120)]])
        + H.notes([
          "실손보험이 기본이에요. 같은 보장이 겹치는 보험(실손 2개 등)은 중복으로 보상받지 못해요.",
          "저축·연금 기능이 섞인 보험은 사업비가 빠져서, 같은 돈을 적금·연금저축에 넣는 것과 비교해 보세요.",
          "부양가족이 있다면 사망 보장은 비싼 종신보다 정기보험으로 필요한 기간만 준비하는 방법도 있어요.",
          "해지하기 전에는 새 보험 가입이 가능한지(나이·병력) 먼저 확인하세요."]);
    } },
  { key:"home", group:"future", title:"내 집 마련", desc:"목표 집까지 얼마나 걸릴까",
    status: () => { const r = calcResult("home"); return r && r.months != null ? `${dur(r.months)} 후` : "목표 집값 입력"; },
    fields: () => [
      F.won("price", "목표 집값", 500000000),
      F.won("loan", "받을 대출", 200000000, "부채·적정 대출 계산기의 '안전 금액'을 참고하세요"),
      F.won("savings", "지금 모은 돈", 0),
      F.won("monthly", "매달 모을 돈", Math.round(plan().save || 500000)),
      F.pct("returnPct", "모으는 동안 수익률", 3),
      F.pct("priceGrowthPct", "집값 상승률(연)", 2),
      F.pct("costRate", "취득세·중개비·이사", 2.5, "집값의 약 2~3%", { adv:true }),
      F.pct("rate", "대출 금리", 4.2, "", { adv:true }), F.num("years", "대출 기간", 30, "년", "", { adv:true }),
    ],
    calc: v => C.homePlan(v),
    compute(v, r){
      const pay = C.pmt(v.loan, v.rate, v.years * 12);
      return H.head("내 집 마련까지", r.months === 0 ? "지금 가능" : dur(r.months), r.months ? `${ym(r.months)} 예상 · 그때 집값 약 ${won(r.priceAt(r.months))}` : "", r.months == null ? "bad" : "good")
        + H.kv([
          ["필요한 내 돈 (지금 기준)", won(r.equityNow), `집값 + 부대비용 ${v.costRate}% − 대출`],
          ["모자란 돈", won(r.gapNow)],
          ["대출 월 상환", won(pay), `${v.years}년 원리금균등 · 금리 ${v.rate}%`],
          S.settings.income ? ["월급 대비 상환", pct(pay / S.settings.income), pay / S.settings.income > .3 ? "30%를 넘으면 빠듯해요" : "적정 범위"] : null,
        ])
        + H.notes([
          r.months == null ? "지금 속도로는 50년 안에 닿지 않아요. 매달 모을 돈을 늘리거나 목표 집값·지역을 조정해 보세요." : `매달 ${won(v.monthly * 0.2)}(20%)만 더 모으면 ${dur(C.homePlan({ ...v, monthly: v.monthly * 1.2 }).months)}으로 줄어요.`,
          "무주택 세대주라면 주택청약을 유지하세요. 청약 자격과 소득공제를 같이 챙길 수 있어요.",
          ruleNote]);
    } },
  { key:"retire", group:"future", title:"은퇴", desc:"노후에 필요한 돈과 매달 모을 돈",
    status: () => { const r = calcResult("retire"); return r ? `월 ${man(r.neededMonthly)}원 필요` : "나이 입력"; },
    fields: () => [
      F.num("age", "지금 나이", 32, "세", "", { shared:true }),
      F.num("retireAge", "은퇴 나이", 60, "세"),
      F.num("lifeAge", "기대 수명", 90, "세"),
      F.won("need", "은퇴 후 월 생활비 (지금 돈 가치)", 2500000),
      F.won("pension", "예상 국민연금 (월)", 1000000, "국민연금공단 '내 곁에 국민연금' 앱에서 예상액을 볼 수 있어요"),
      F.won("assets", "지금 모은 노후 자금", 0, "연금저축·IRP·퇴직금 등"),
      F.won("monthly", "매달 노후 대비 저축", Math.round((plan().save || 0) * 0.3)),
      F.pct("preReturn", "은퇴 전 수익률", 4, "", { adv:true }),
      F.pct("postReturn", "은퇴 후 수익률", 3, "", { adv:true }),
      F.pct("inflation", "물가상승률", 2.5, "", { adv:true }),
    ],
    calc: v => C.retirement(v),
    compute(v, r){
      const ok = r.shortfall <= 0;
      return H.head(ok ? "지금 속도면 충분해요" : "매달 이만큼 모아야 해요", ok ? won(r.projected) : won(r.neededMonthly), ok ? `은퇴 때 필요한 돈보다 ${won(-r.shortfall)} 더 모여요` : `지금은 월 ${won(v.monthly)} · ${won(r.neededMonthly - v.monthly)} 부족`, ok ? "good" : "")
        + H.meter(r.corpus ? r.projected / r.corpus : 0, `필요 자금의 ${r.corpus ? pct(r.projected / r.corpus) : "0%"}를 준비하는 속도예요`)
        + H.kv([
          ["은퇴 때 필요한 돈", won(r.corpus), `지금 돈 가치로 ${won(r.corpusToday)}`],
          ["지금 속도로 모이는 돈", won(r.projected), `${r.years}년 동안`],
          ["국민연금 외에 매달 필요한 생활비", won(r.gapToday), `은퇴 시점엔 물가 반영 ${won(r.gapAtRetire)}`],
          ["은퇴 후 기간", `${r.retYears}년`],
        ])
        + H.notes([
          "연금저축·IRP로 모으면 매년 세액공제(최대 16.5%)를 받으면서 노후 자금을 만들 수 있어요. 절세 순서 계산기를 같이 보세요.",
          "수익률·물가는 가정이라 실제와 달라요. 1년에 한 번씩 다시 계산해 보세요."]);
    } },
  { key:"rent", group:"future", title:"월세 vs 전세", desc:"매달 실제로 드는 돈 비교",
    status: () => { const r = calcResult("rent"); return r ? (r.cheaper === "jeonse" ? "전세가 유리" : "월세가 유리") : "조건 입력"; },
    fields: () => [
      F.won("jeonse", "전세 보증금", 300000000),
      F.won("jeonseLoan", "그중 전세대출", 200000000),
      F.pct("jeonseRate", "전세대출 금리", 3.8),
      F.won("wolseDeposit", "월세 보증금", 50000000),
      F.won("wolse", "월세", 900000),
      F.pct("oppRate", "내 돈을 예금에 둘 때 금리", 3, "보증금으로 묶이는 내 돈의 기회비용"),
    ],
    calc: v => C.rentVsJeonse(v),
    compute(v, r){
      const j = r.cheaper === "jeonse";
      return H.head(j ? "전세가 매달 더 싸요" : "월세가 매달 더 싸요", won(r.gap), `1년이면 ${won(r.gap * 12)} 차이`, "good")
        + H.kv([
          ["전세 월 비용", won(r.jeonseMonthly), "대출이자 + 묶인 내 돈의 이자"],
          ["월세 월 비용", won(r.wolseMonthly), "월세 + 보증금의 이자"],
          ["전월세 전환율", pct(r.conversion / 100, 2), "이 비율이 대출 금리보다 높으면 보통 전세가 유리"],
        ])
        + H.notes([
          "전세는 보증금을 돌려받지 못할 위험이 있어요. 전세보증금 반환보증(HUG·HF·SGI) 가입이 가능한 집인지 먼저 확인하세요.",
          "월세는 세액공제(무주택·총급여 8천만 원 이하)를 받을 수 있어 실제 부담이 조금 줄어요."]);
    } },
  { key:"tax", group:"future", title:"절세 순서", desc:"연말정산에서 돌려받는 순서",
    status: () => { const r = calcResult("tax"); return r ? `최대 약 ${man(r.steps.reduce((a, s) => a + (s.best || 0), 0))}원` : "연봉 입력"; },
    fields: () => {
      const { tx } = recentTx(3), n = monthsWithData(tx), cards = S.settings.cards || [];
      const kindOf = m => (cards.find(c => c.name === m) || {}).kind;
      const yr = String(new Date().getFullYear()), ytd = Object.values(D.tx).filter(x => !x.deleted && x.type !== "in" && x.d.startsWith(yr));
      const monthsIn = new Set(ytd.map(x => x.d.slice(0, 7))).size;
      const sum = f => { const a = ytd.filter(x => f(x.method) && catById(x.cat).group !== "save").reduce((s, x) => s + x.amt, 0); if (monthsIn >= 3) return Math.round(a / monthsIn * 12 / 10000) * 10000; return Math.round(tx.filter(x => x.type !== "in" && f(x.method)).reduce((s, x) => s + x.amt, 0) / n * 12 / 10000) * 10000; };
      const ytdOf = f => ytd.filter(x => f(x.method) && catById(x.cat).group !== "save").reduce((s, x) => s + x.amt, 0);
      const ytdHelp = f => `올해 실제 ${Math.round(ytdOf(f) / 10000).toLocaleString("ko-KR")}만 원 (${monthsIn}개월 기록) → 1년 추정`;
      return [
        GROSS(),
        F.bool("homeless", "무주택", true, "", { shared:true }),
        F.bool("householder", "세대주", true, "", { shared:true }),
        F.won("pensionPaid", "올해 연금저축+IRP 낸 돈", 0),
        F.won("rentMonthly", "월세 (없으면 0)", 0),
        F.won("creditSpend", "1년 신용카드 사용액", sum(m => kindOf(m) === "신용"), ytdHelp(m => kindOf(m) === "신용"), { live: true }),
        F.won("checkSpend", "1년 체크카드·현금 사용액", sum(m => kindOf(m) === "체크" || m === "현금"), ytdHelp(m => kindOf(m) === "체크" || m === "현금"), { live: true }),
        F.won("subscriptionPaid", "올해 주택청약 낸 돈", 0),
        F.bool("isaLow", "서민형 ISA 대상 (총급여 5천만 원 이하)", false, "", { adv:true }),
      ];
    },
    calc: v => C.taxPlan(v),
    compute(v, r){
      if (!v.gross) return H.head("절세 순서", "—", "세전 연봉을 입력해 주세요");
      const steps = [...r.steps].sort((a, b) => (a.cost === 0 ? -1 : 0) - (b.cost === 0 ? -1 : 0) || (b.best || 0) - (a.best || 0));
      const sum = steps.filter(s => s.eligible !== false && s.key !== "isa").reduce((a, s) => a + (s.key === "card" ? Math.max(0, s.best - s.now) : s.best || 0), 0);
      return H.head("올해 더 돌려받을 수 있는 돈", "+" + won(sum), `ISA 만기 혜택 제외 · 내 한계세율 약 ${pct(r.marginal, 1)} · 연금 공제율 ${pct(r.pensionRate, 1)}`, "good")
        + `<ol class="steps">${steps.map(s => {
          const off = s.eligible === false;
          const gain = s.key === "card" ? Math.max(0, s.best - s.now) : s.best || 0;
          return `<li class="${off ? "off" : ""}"><div class="row" style="justify-content:space-between"><b>${esc(s.title)}</b><span class="num ${off ? "" : "c-in"}">${off ? "해당 없음" : (s.key === "isa" ? "만기 때 " : "") + "+" + won(gain)}</span></div>
            <div class="note">${esc(s.detail)}${s.cost ? ` · 추가로 낼 돈 ${won(s.cost)}` : s.cost === 0 ? " · 돈이 더 들지 않아요" : ""}</div></li>`;
        }).join("")}</ol>`
        + H.notes([
          "돌려받는 세금은 낸 세금(결정세액)보다 많을 수 없어요. 소득이 낮으면 일부 공제는 효과가 없을 수 있어요.",
          "금액은 연말정산 구조를 단순화한 추정이에요. 실제 환급액은 홈택스 '연말정산 미리보기'로 확인하세요.",
          ruleNote]);
    } },
  { key:"cards", group:"future", title:"통장·카드", desc:"내 소비에 맞는 통장 구조와 카드",
    status: () => { const { tx } = recentTx(3); return tx.length ? `최근 ${monthsWithData(tx)}개월 분석` : "기록이 쌓이면 분석"; },
    fields: () => [ GROSS() ],
    compute(v){
      const { tx } = recentTx(3), n = monthsWithData(tx), p = plan();
      const out = tx.filter(x => x.type !== "in" && catById(x.cat).group === "living");
      const byCat = {}; out.forEach(x => byCat[x.cat] = (byCat[x.cat] || 0) + x.amt / n);
      const top = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 3);
      const TYPE = { food:"외식·배달 할인형", cafe:"카페·편의점 할인형", trans:"대중교통·주유 할인형", shop:"온라인쇼핑 적립형", home:"마트·생활 할인형", fun:"OTT·문화 할인형", health:"병원·약국 할인형", gift:"포인트 적립형", etc:"전 가맹점 적립형" };
      const byMethod = {}; tx.filter(x => x.type !== "in").forEach(x => byMethod[x.method || "미지정"] = (byMethod[x.method || "미지정"] || 0) + x.amt / n);
      const fixedSum = S.settings.fixed.filter(f => f.src !== "pool").reduce((a, f) => a + f.amount, 0), living = livingBudget();
      const threshold = v.gross * R.cardThresholdRate / 12;
      return `<h3 class="calc-sub" style="margin-top:0">통장 4개로 나누기</h3>`
        + H.kv([
          ["① 월급통장", won(fixedSum), "월급이 들어오고 고정비·카드값이 빠져나가요"],
          ["② 생활비통장 (체크카드 연결)", won(living), "매달 이만큼만 옮겨서 쓰면 예산이 저절로 지켜져요"],
          ["③ 비상금통장 (파킹통장)", won((fixedSum + living) * 3), "3개월 생활비가 목표. 언제든 꺼낼 수 있는 고금리 통장"],
          ["④ 저축·투자통장", won(p.save), "월급날 자동이체로 먼저 빼두기"],
        ])
        + `<h3 class="calc-sub">내 소비에 맞는 카드 혜택</h3>`
        + (top.length ? H.kv(top.map(([c, amt], i) => [`${i + 1}. ${catById(c).name}`, `월 ${won(amt)}`, TYPE[c] || "전 가맹점 적립형"])) : `<p class="note">최근 3개월 생활비 기록이 없어요. 기록이 쌓이면 많이 쓰는 분야를 찾아드려요.</p>`)
        + (Object.keys(byMethod).length ? `<h3 class="calc-sub">결제수단별 월평균</h3>` + H.kv(Object.entries(byMethod).sort((a, b) => b[1] - a[1]).map(([k, a]) => [k, won(a)])) : "")
        + H.notes([
          v.gross ? `연말정산 기준: 1년에 ${won(v.gross * R.cardThresholdRate)}(월 ${won(threshold)})까지는 혜택 좋은 신용카드, 그 이상은 체크카드를 쓰면 공제를 더 받아요.` : "세전 연봉을 넣으면 신용카드와 체크카드를 바꿀 시점을 알려드려요.",
          "카드 혜택은 대부분 전월 실적 조건이 있어요. 카드를 여러 장 쓰기보다 주력 1~2장에 몰아 쓰는 게 실적 채우기 쉬워요.",
          "구체적인 카드·통장 상품 추천은 2단계 AI 비서에서 지원할 예정이에요. 혜택은 자주 바뀌니 카드사 홈페이지에서 꼭 확인하세요."]);
    } },
  { key:"fin", group:"future", title:"금융 계산기", desc:"적금·예금·대출 상환·투자 복리",
    status: () => "적금·예금·대출·투자",
    fields: () => [
      F.sel("mode", "계산 종류", "installment", [["installment","적금"],["deposit","예금"],["loan","대출 상환"],["invest","투자 복리"]], "", { rerender:true }),
      F.won("monthly", "매달 넣는 돈", 500000, "", { show: v => v.mode === "installment" || v.mode === "invest" }),
      F.won("amount", "예치금", 10000000, "", { show: v => v.mode === "deposit" }),
      F.won("principal", "대출 원금", 100000000, "", { show: v => v.mode === "loan" }),
      F.won("initial", "처음 넣는 돈", 0, "", { show: v => v.mode === "invest" }),
      F.pct("rate", "연 금리·수익률", 3.5),
      F.num("months", "기간", 12, "개월", "", { show: v => v.mode !== "invest" }),
      F.num("years", "기간", 10, "년", "", { show: v => v.mode === "invest" }),
      F.bool("taxFree", "비과세 (이자소득세 15.4% 없음)", false, "", { show: v => v.mode === "installment" || v.mode === "deposit" }),
      F.bool("compound", "월복리", false, "", { show: v => v.mode === "deposit" }),
    ],
    compute(v){
      if (v.mode === "installment") { const r = C.savingsInstallment(v.monthly, v.rate, v.months, v.taxFree);
        return H.head("만기에 받는 돈", won(r.net), `세후 이자 ${won(r.interest - r.tax)}`, "good") + H.kv([["낸 돈", won(r.principal)], ["세전 이자", won(r.interest)], ["이자소득세", won(r.tax)], ["실제 연 수익률", pct((r.interest - r.tax) / (v.monthly * (v.months + 1) / 2) / (v.months / 12) / 1, 2), "적금은 돈이 나눠 들어가서 표시 금리의 절반쯤만 붙어요"]]); }
      if (v.mode === "deposit") { const r = C.deposit(v.amount, v.rate, v.months, v.taxFree, v.compound);
        return H.head("만기에 받는 돈", won(r.net), `세후 이자 ${won(r.interest - r.tax)}`, "good") + H.kv([["원금", won(r.principal)], ["세전 이자", won(r.interest)], ["이자소득세", won(r.tax)]]); }
      if (v.mode === "loan") { const T = { equal:"원리금균등", principal:"원금균등", bullet:"만기일시" };
        const rows = Object.entries(T).map(([k, l]) => { const s = C.loanSchedule(v.principal, v.rate, v.months, k); return [l, won(s.totalInterest), `첫 달 ${won(s.first)}${k === "bullet" ? " · 마지막 달 원금 한 번에" : k === "principal" ? ` → 마지막 ${won(s.last)}` : ""}`]; });
        const eq = C.loanSchedule(v.principal, v.rate, v.months, "equal");
        return H.head("원리금균등 월 상환", won(eq.first), `총이자 ${won(eq.totalInterest)}`) + `<h3 class="calc-sub">상환 방식별 총이자</h3>` + H.kv(rows) + H.notes(["원금균등은 처음 부담이 크지만 총이자가 가장 적어요.", "만기일시는 매달 부담이 작지만 총이자가 가장 많아요."]); }
      const r = C.investCompound(v.initial, v.monthly, v.rate, v.years);
      return H.head(`${v.years}년 후`, won(r.total), `수익 ${won(r.gain)}`, "good") + H.kv([["넣은 돈", won(r.paid)], ["복리 수익", won(r.gain)], ["수익 비중", pct(r.total ? r.gain / r.total : 0)]]) + H.notes(["수익률은 가정이에요. 투자 상품은 원금 손실이 날 수 있어요."]);
    } },
  { key:"goal", group:"future", title:"저축 목표", desc:"여행·비상금처럼 모을 이유", link:"goal",
    status: () => `${S.settings.goals.length}개 진행 중` },
];
const GROUPS = [["flow","내 돈 이렇게 흘러요"],["check","새는 돈 점검하기"],["future","내 집부터 은퇴까지"]];

function calcValues(def){
  const saved = (S.settings.calc || {})[def.key] || {}, prof = S.settings.profile || {};
  const fields = def.fields ? def.fields() : [];
  const v = {};
  for (const f of fields) { const src = f.shared ? prof : saved; v[f.id] = (src[f.id] !== undefined && !(f.live && !saved["_edited_" + f.id])) ? src[f.id] : f.def; }
  return { fields, v };
}
function calcResult(key){
  const def = CALCS.find(c => c.key === key);
  if (!def || !def.calc) return null;
  try { return def.calc(calcValues(def).v); } catch (e) { return null; }
}
function fieldHtml(f, val){
  const id = "cf-" + f.id, help = f.help ? `<span class="note">${esc(f.help)}</span>` : "";
  if (f.type === "bool") return `<label class="switch" for="${id}"><input type="checkbox" id="${id}" class="calc-in" data-f="${esc(f.id)}" ${val ? "checked" : ""}><span>${esc(f.label)}</span></label>`;
  if (f.type === "sel") return `<div class="field"><label class="label" for="${id}">${esc(f.label)}</label><select id="${id}" class="calc-in" data-f="${esc(f.id)}">${f.opts.map(([k, l]) => `<option value="${esc(k)}" ${k === val ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>${help}</div>`;
  const shown = f.type === "won" ? fmtInput(val) : String(val ?? "");
  const unit = f.type === "won" ? "원" : f.type === "pct" ? "%" : (f.unit || "");
  return `<div class="field"><label class="label" for="${id}">${esc(f.label)}</label><div class="unit-in"><input id="${id}" class="calc-in ${f.type === "won" ? "num" : ""}" data-f="${esc(f.id)}" inputmode="${f.type === "won" ? "numeric" : "decimal"}" value="${esc(shown)}"><span>${unit}</span></div>${help}</div>`;
}
function readCalcForm(def){
  const { fields, v } = calcValues(def);
  document.querySelectorAll(".calc-in").forEach(el => {
    const f = fields.find(x => x.id === el.dataset.f); if (!f) return;
    v[f.id] = f.type === "bool" ? el.checked : f.type === "sel" ? el.value : f.type === "won" ? parseAmt(el.value) : (parseFloat(el.value) || 0);
  });
  return { fields, v };
}
function computeHtml(def, v){
  try { return def.compute(v, def.calc ? def.calc(v) : null); }
  catch (e) { return `<p class="err">계산하지 못했어요. 입력값을 확인해 주세요.</p>`; }
}
function viewTools(){
  if (S.calc) {
    const def = CALCS.find(c => c.key === S.calc);
    if (def && def.fields) {
      const { fields, v } = calcValues(def);
      const vis = fields.filter(f => !f.show || f.show(v));
      const basic = vis.filter(f => !f.adv), adv = vis.filter(f => f.adv);
      return `<div class="top"><div><button class="back" data-calc="">‹ 플랜</button><h1>${esc(def.title)}</h1><div class="note">${esc(def.desc)}</div></div>${sb ? `<div class="topactions"><button class="btn sm ai-ask" data-act="calcAsk">✦ AI에게 물어보기</button></div>` : ""}</div>
      <div class="calc-grid">
        <section class="sheet calc-form">${basic.length ? basic.map(f => fieldHtml(f, v[f.id])).join("") : `<p class="note" style="margin:0">가계부에 등록된 정보로 계산해요.</p>`}
          ${adv.length ? `<details class="adv"><summary>세부 조건</summary><div class="grid">${adv.map(f => fieldHtml(f, v[f.id])).join("")}</div></details>` : ""}</section>
        <section class="sheet calc-out" id="calcOut" aria-live="polite">${computeHtml(def, v)}</section>
      </div>`;
    }
  }
  return `${topbar("플랜", false)}
  <p class="note" style="margin:-8px 0 16px">예산부터 내 집·은퇴까지, 가계부 기록으로 계산해요.</p>
  <div class="grid">${GROUPS.map(([g, label]) => `<section class="sheet"><h2>${label}</h2><div class="tool-list">${CALCS.filter(c => c.group === g).map(c => {
    const n = CALCS.indexOf(c) + 1; let st = ""; try { st = c.status(); } catch (e) {}
    return `<button class="tool-row" data-calc="${esc(c.key)}"><span class="tool-n num">${pad(n)}</span><span class="tool-t"><b>${esc(c.title)}</b><span class="note">${esc(c.desc)}</span></span><span class="tool-s">${esc(st)}</span><span class="chev">›</span></button>`;
  }).join("")}</div></section>`).join("")}
  <p class="note">${ruleNote}</p></div>`;
}
let calcSaveTimer = null;
function onCalcInput(rerenderForm){
  const def = CALCS.find(c => c.key === S.calc); if (!def) return;
  const { fields, v } = readCalcForm(def);
  S.settings.calc = S.settings.calc || {}; S.settings.profile = S.settings.profile || {};
  const mine = S.settings.calc[def.key] = { ...(S.settings.calc[def.key] || {}) };
  fields.forEach(f => { if (f.shared) S.settings.profile[f.id] = v[f.id]; else { if (f.live && mine[f.id] !== v[f.id] && document.activeElement && document.activeElement.dataset.f === f.id) mine["_edited_" + f.id] = true; mine[f.id] = v[f.id]; } });
  if (rerenderForm) render(); else { const out = $("#calcOut"); if (out) out.innerHTML = computeHtml(def, v); }
  clearTimeout(calcSaveTimer); calcSaveTimer = setTimeout(saveSettings, 800);
}

// ---------- AI 비서 ----------
const AI = { msgs: null, busy: false, ctrl: null, focus: null, err: "", remaining: null };
const aiKey = () => "ai:" + (D.user ? D.user.id : "local");
function aiLoad(){ if (AI.msgs === null || AI.owner !== aiKey()) { AI.msgs = LS.get(aiKey(), []); AI.owner = aiKey(); } return AI.msgs; }
function aiSave(){ LS.set(aiKey(), AI.msgs.slice(-40)); }
const AI_SUGGEST = [
  ["이번 달 돈 어디서 샜는지 알려줘", "chat"],
  ["내 소득이면 대출 얼마까지 안전해?", "chat", "loan"],
  ["내 집 마련 계획 현실적으로 세워줘", "chat", "home"],
  ["은퇴 준비 잘 되고 있어?", "chat", "retire"],
  ["절세 뭐부터 하면 돼?", "chat", "tax"],
  ["내 소비 패턴에 맞는 카드·통장 추천해줘", "chat", "cards"],
];
const REPORT_PROMPT = "이번 달 가계부를 바탕으로 월간 리포트를 써줘. 1) 한 줄 요약 2) 잘한 점 3) 새는 돈 TOP3와 원인 4) 다음 달 카테고리별 예산 제안 5) 저축·목표 진행 상황 6) 다음 달에 할 일 3가지 순서로.";

// 가계부 요약 (AI에게 보내는 데이터). 이름·메모 일부만, 숫자는 원 단위 정수
function buildContext(focus){
  const st = S.settings, p = plan(), now = ymKey(new Date());
  const [y, m] = now.split("-").map(Number);
  const months = [0, 1, 2].map(k => ymKey(new Date(y, m - 1 - k, 1)));
  const summarize = mk => {
    const txs = monthTx(mk), t = totals(txs), byCat = {};
    txs.filter(x => x.type !== "in").forEach(x => { const n = catById(x.cat).name; byCat[n] = (byCat[n] || 0) + x.amt; });
    return { 월: mk, 수입: t.in, 지출: t.out, 고정비지출: t.fixed || 0, 생활비지출: t.living || 0, 저축: t.save, 모아둔돈에서저축: t.pool, 카테고리별: byCat, 건수: txs.length };
  };
  const cur = monthTx(now);
  const byCard = {}; cur.filter(x => x.type !== "in").forEach(x => byCard[x.method || "미지정"] = (byCard[x.method || "미지정"] || 0) + x.amt);
  const calcSummary = {};
  const safe = (k, f) => { try { const r = calcResult(k); if (r) calcSummary[k] = f(r); } catch (e) {} };
  safe("loan", r => ({ 안전대출금액: Math.round(r.comfortable), 빠듯한금액: Math.round(r.stretch), 규제상최대: Math.round(r.regulatoryMax), 걸리는규제: r.binding, 현재DSR: +(r.currentDsr * 100).toFixed(1) }));
  safe("home", r => ({ 필요한내돈: Math.round(r.equityNow), 모자란돈: Math.round(r.gapNow), 걸리는개월: r.months }));
  safe("retire", r => ({ 은퇴때필요자금: Math.round(r.corpus), 현재속도예상: Math.round(r.projected), 필요월저축: Math.round(r.neededMonthly) }));
  safe("tax", r => ({ 한계세율: +(r.marginal * 100).toFixed(1), 항목: r.steps.map(s => ({ 항목: s.title, 예상환급: Math.round(s.key === "card" ? Math.max(0, s.best - s.now) : s.best || 0), 해당: s.eligible !== false, 시점: s.key === "isa" ? "ISA 만기 후 연금 이전 때 (올해 아님)" : "올해 연말정산" })) }));
  safe("rent", r => ({ 전세월비용: Math.round(r.jeonseMonthly), 월세월비용: Math.round(r.wolseMonthly), 유리한쪽: r.cheaper === "jeonse" ? "전세" : "월세" }));
  const inputs = {};
  if (focus) { const def = CALCS.find(c => c.key === focus); if (def && def.fields) { const { fields, v } = calcValues(def); fields.forEach(f => inputs[f.label] = v[f.id]); } }
  const ctx = {
    오늘: today(), 월실수령액: st.income, 월급날: st.payday,
    수입구성: (st.incomes || []).map(x => ({ 이름: x.name, 종류: (INCOME_CATS.find(c => c.id === x.cat) || {}).name, 금액: x.amount, 입금일: x.day })),
    자산: (st.assets || []).map(a => ({ 이름: a.name, 종류: asKind(a.kind)[1], 역할: asRole(a.role)[1], 잔액: a.bal, 연금리: a.rate, 매달: a.monthly, 만기: a.maturity })),
    배분방식: `${p.p.name} (고정비 ${fp(p.p.needs)}% · 생활비 ${fp(p.p.wants)}% · 저축 ${fp(p.p.save)}%)`,
    배분금액: { 고정비: Math.round(p.needs), 생활비: Math.round(p.wants), 저축: Math.round(p.save) },
    생활비예산: Object.fromEntries(st.cats.filter(c => c.group === "living" && c.budget).map(c => [c.name, c.budget])),
    고정비목록: st.fixed.map(f => ({ 이름: f.name, 카테고리: catById(f.cat).name, 금액: f.amount, 출금일: f.day })),
    카드: (st.cards || []).map(c => ({ 이름: c.name, 종류: c.kind, 월한도: c.limit || null })),
    이번달카드별지출: byCard,
    최근3개월: months.map(summarize),
    최근기록: [...cur].sort((a, b) => b.d.localeCompare(a.d)).slice(0, 15).map(x => `${x.d.slice(5)} ${x.type === "in" ? "+" : "-"}${x.amt} ${catById(x.cat).name}${x.memo ? " " + x.memo.slice(0, 20) : ""}`),
    저축목표: st.goals.map(g => ({ 이름: g.name, 목표: g.target, 모은돈: g.saved, 월저축: g.monthly })),
    프로필: st.profile || {},
    계산기결과: calcSummary,
    근무: (st.work && st.work.jobs || []).map(j => { const p = MBWork.monthPay(j, now, allShifts(), work().noWeekly); return { 근무처: j.name, 시급: j.wage, 세금: j.tax === "33" ? "3.3%" : j.tax === "daily" ? "일용직(고용보험 0.9%)" : j.tax === "ins" ? "4대보험" : "없음", 다섯명이상: !!j.five, 이번달근무시간: +(p.minutes / 60).toFixed(1), 주휴수당: p.weeklyPay, 세전: p.gross, 예상실수령: p.net, 지급일: p.payDate }; }),
    ...(focus ? { 지금보는계산기: CALCS.find(c => c.key === focus)?.title, 입력값: inputs } : {}),
  };
  return JSON.stringify(ctx);
}

// 아주 작은 마크다운: **굵게**, 목록, 제목, 줄바꿈 (먼저 이스케이프)
function md(text){
  const lines = esc(text).split("\n"); let html = "", list = null;
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    let mm;
    if ((mm = l.match(/^\s*[-•*]\s+(.*)/))) { if (list !== "ul") { close(); html += "<ul>"; list = "ul"; } html += `<li>${inline(mm[1])}</li>`; }
    else if ((mm = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { close(); html += "<ol>"; list = "ol"; } html += `<li>${inline(mm[1])}</li>`; }
    else if ((mm = l.match(/^#{1,4}\s+(.*)/))) { close(); html += `<h4>${inline(mm[1])}</h4>`; }
    else if (!l.trim()) { close(); }
    else { close(); html += `<p>${inline(l)}</p>`; }
  }
  close(); return html;
}

function viewAI(){
  const msgs = aiLoad();
  const ready = !!(sb && D.user);
  const bubbles = msgs.map((m, i) => `<div class="msg ${m.role}">${m.role === "assistant" ? `<div class="bot">AI</div>` : ""}<div class="bubble">${m.role === "assistant" ? md(m.content) || (AI.busy && i === msgs.length - 1 ? `<span class="typing"><i></i><i></i><i></i></span>` : "") : esc(m.content)}</div></div>`).join("");
  return `<div class="top"><div><h1>AI 비서</h1><div class="note">내 가계부를 보고 답해요 · GLM</div></div><div class="topactions">${msgs.length ? `<button class="btn sm" data-act="aiClear">새 대화</button>` : ""}</div></div>
  ${!ready ? `<div class="notice">AI 비서는 로그인한 상태에서만 쓸 수 있어요. 설정에서 로그인해 주세요.</div>` : ""}
  <section class="chat">
    ${msgs.length ? `<div class="msgs" id="msgs">${bubbles}</div>` : `
      <div class="ai-empty">
        <div class="ai-orb">✦</div>
        <h2 style="justify-content:center">무엇이든 물어보세요</h2>
        <p class="note">이번 달 기록, 예산, 카드, 계산기 결과를 함께 보고 답해요.</p>
        <button class="btn primary" data-act="aiReport" ${ready ? "" : "disabled"}>이번 달 리포트 받기</button>
      </div>
      <div class="chips ai-suggest">${AI_SUGGEST.map(([q, mode, f], i) => `<button data-aiq="${i}" ${ready ? "" : "disabled"}>${esc(q)}</button>`).join("")}</div>`}
    ${AI.err ? `<p class="err" style="margin:8px 4px">${esc(AI.err)}</p>` : ""}
    <form class="composer" id="aiForm" onsubmit="return false">
      <textarea id="aiInput" rows="1" placeholder="${ready ? "예: 다음 달 식비 얼마로 잡을까?" : "로그인하면 쓸 수 있어요"}" ${ready ? "" : "disabled"} maxlength="1000">${esc(AI.draft || "")}</textarea>
      ${AI.busy ? `<button class="send" data-act="aiStop" type="button" aria-label="멈추기">■</button>` : `<button class="send" data-act="aiSend" type="submit" aria-label="보내기" ${ready ? "" : "disabled"}>↑</button>`}
    </form>
    <p class="note ai-foot">AI 답변은 참고용이에요. 대출·투자·세금 결정 전에는 금융기관·홈택스에서 확인하세요. 질문할 때 가계부 요약이 Z.ai(GLM) 서버로 전송돼요.${AI.remaining != null ? ` · 오늘 ${AI.remaining}회 남음` : ""}</p>
  </section>`;
}
function scrollChat(){ const el = $("#msgs"); if (el) el.scrollTop = el.scrollHeight; window.scrollTo(0, document.body.scrollHeight); }
function paintLastAnswer(){
  const el = document.querySelector("#msgs .msg.assistant:last-child .bubble");
  const last = AI.msgs[AI.msgs.length - 1];
  if (el && last) { el.innerHTML = md(last.content) || `<span class="typing"><i></i><i></i><i></i></span>`; scrollChat(); }
}
async function aiAsk(question, mode = "chat", focus = null){
  if (AI.busy || !question.trim()) return;
  if (!sb || !D.user) { AI.err = "로그인이 필요해요"; render(); return; }
  aiLoad(); AI.err = ""; AI.draft = "";
  AI.msgs.push({ role: "user", content: question.trim() });
  AI.msgs.push({ role: "assistant", content: "" });
  AI.busy = true; S.view = "ai"; render(); scrollChat();
  const history = AI.msgs.slice(0, -1).slice(-12);
  try {
    const { data } = await sb.auth.getSession();
    const token = data.session && data.session.access_token;
    AI.ctrl = new AbortController();
    const res = await fetch(CFG.supabaseUrl + "/functions/v1/ai", {
      method: "POST", signal: AI.ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, apikey: CFG.supabaseAnonKey },
      body: JSON.stringify({ mode, messages: history, context: buildContext(focus) }),
    });
    if (!res.ok) {
      let msg = "AI에 연결하지 못했어요";
      try { const j = await res.json(); msg = j.error || msg; } catch (e) { if (res.status === 404) msg = "AI 서버 함수가 아직 배포되지 않았어요"; }
      throw new Error(msg);
    }
    const rem = res.headers.get("X-Remaining"); if (rem != null) AI.remaining = Number(rem);
    const reader = res.body.getReader(), dec = new TextDecoder(); let buf = "", last = AI.msgs[AI.msgs.length - 1], painted = 0;
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop();
      for (const line of lines) {
        const t = line.trim(); if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim(); if (payload === "[DONE]") continue;
        try { const j = JSON.parse(payload); const d = j.choices && j.choices[0] && (j.choices[0].delta || j.choices[0].message); if (d && d.content) last.content += d.content; } catch (e) {}
      }
      if (Date.now() - painted > 60) { painted = Date.now(); paintLastAnswer(); }
    }
    if (!last.content) last.content = "답변을 받지 못했어요. 잠시 후 다시 물어봐 주세요.";
  } catch (e) {
    const last = AI.msgs[AI.msgs.length - 1];
    if (e.name === "AbortError") { if (!last.content) last.content = "(멈춤)"; }
    else { AI.msgs.pop(); AI.msgs.pop(); AI.draft = question; AI.err = e instanceof TypeError ? "AI 서버에 연결하지 못했어요. 인터넷 연결을 확인하거나, 서버 함수가 아직 배포되지 않았는지 확인해 주세요." : (e.message || "AI에 연결하지 못했어요"); }
  } finally {
    AI.busy = false; AI.ctrl = null; aiSave(); render(); scrollChat();
  }
}

// ---------- 은행·카드 내역 불러오기 ----------
const IMP = { items: null, rows: null, headerIdx: -1, map: null, header: [], fileName: "", method: "", err: "", busy: false, aiBusy: false, mode: "file", shots: [], loans: null, ins: null };
function resetImport(keepMode){ Object.assign(IMP, { items: null, rows: null, map: null, header: [], fileName: "", err: "", loans: null, ins: null, shots: keepMode ? IMP.shots : [] }); }
// 캡처를 가로 1080px JPEG로 줄여요 (전송량·비용 절약)
function shrinkImage(file){
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1080 / img.width, 4000 / img.height);
      const c = document.createElement("canvas"); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("이미지를 열지 못했어요")); };
    img.src = url;
  });
}
async function addShots(files){
  IMP.err = "";
  for (const f of [...files].slice(0, 5 - IMP.shots.length)) {
    try { IMP.shots.push({ name: f.name, url: await shrinkImage(f) }); } catch (e) { IMP.err = e.message; }
  }
  if (files.length > 5) IMP.err = "캡처는 한 번에 5장까지 읽을 수 있어요.";
  render();
}
function itemsFromRecs(recs){
  const learned = learnedMap();
  const existing = new Set(Object.values(D.tx).filter(x => !x.deleted).map(x => MBImport.dupKey(x.d, x.amt, x.memo)));
  const seen = new Set();
  return recs.map(r => {
    const key = MBImport.dupKey(r.d, r.amt, r.text);
    const dup = existing.has(key) || seen.has(key); seen.add(key);
    const cat = MBImport.categorize(r.text, r.type === "in" ? "in" : "out", learned);
    return { ...r, cat, auto: !!cat, dup, sel: !dup && !r.cancelled && r.type !== "refund" };
  });
}
async function readShots(){
  if (!IMP.shots.length) return;
  if (!sb || !D.user) { IMP.err = "캡처 읽기는 로그인한 상태에서만 쓸 수 있어요."; render(); return; }
  IMP.busy = true; IMP.err = ""; render();
  try {
    const { data } = await sb.auth.getSession();
    const res = await fetch(CFG.supabaseUrl + "/functions/v1/ai", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token, apikey: CFG.supabaseAnonKey },
      body: JSON.stringify({ mode: "vision", images: IMP.shots.map(s => s.url) }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || "캡처를 읽지 못했어요");
    const r = j.result || {};
    const recs = (Array.isArray(r.transactions) ? r.transactions : []).map(t => {
      const d = MBImport.parseDate(t.date); const amt = Math.round(Math.abs(Number(t.amount) || 0));
      return d && amt ? { d, text: String(t.text || "").slice(0, 60), amt, type: t.type === "in" ? "in" : "out", cancelled: !!t.cancelled } : null;
    }).filter(Boolean);
    IMP.items = itemsFromRecs(recs);
    IMP.loans = (Array.isArray(r.loans) ? r.loans : []).filter(l => l && (l.monthly || l.balance)).map(l => ({ name: String(l.name || "대출").slice(0, 40), balance: Math.round(Number(l.balance) || 0), monthly: Math.round(Number(l.monthly) || 0), rate: Number(l.rate) || null, sel: !!l.monthly }));
    IMP.ins = (Array.isArray(r.insurance) ? r.insurance : []).filter(x => x && x.monthly).map(x => ({ name: String(x.name || "보험").slice(0, 40), monthly: Math.round(Number(x.monthly) || 0), sel: true }));
    if (!recs.length && !IMP.loans.length && !IMP.ins.length) IMP.err = "캡처에서 거래·대출·보험 정보를 찾지 못했어요. 내역이 잘 보이는 화면으로 다시 캡처해 주세요.";
  } catch (e) { IMP.err = e.message; }
  IMP.busy = false; render();
}
function loadXLSX(){
  if (window.XLSX) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = "vendor/xlsx.full.min.js"; s.onload = res; s.onerror = () => rej(new Error("엑셀 읽기 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.")); document.head.appendChild(s); });
}
async function readTable(file){
  await loadXLSX();
  const buf = await file.arrayBuffer();
  let wb;
  try {
    if (/\.(csv|txt)$/i.test(file.name)) {
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { text = new TextDecoder("euc-kr").decode(buf); }
      wb = XLSX.read(text.replace(/^﻿/, ""), { type: "string", raw: true });
    } else wb = XLSX.read(buf, { type: "array", cellDates: true });
  } catch (e) {
    throw new Error(/password|encrypt/i.test(String(e.message)) ? "암호가 걸린 파일이에요. 엑셀에서 열어 암호를 풀고 다시 저장한 뒤 올려 주세요." : "파일을 읽지 못했어요. 엑셀(.xlsx·.xls)이나 CSV 파일인지 확인해 주세요.");
  }
  let fallback = null;
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: "" });
    const h = MBImport.findHeader(rows);
    if (h.idx >= 0) return { rows, headerIdx: h.idx, map: h.map };
    if (!fallback && rows.length) fallback = { rows, headerIdx: 0, map: MBImport.guessMap((rows[0] || []).map(String)) };
  }
  if (fallback) return fallback;
  throw new Error("파일에서 거래 내역 표를 찾지 못했어요.");
}
function learnedMap(){
  const m = {};
  Object.values(D.tx).filter(x => !x.deleted && x.memo).sort((a, b) => (a.ts || 0) - (b.ts || 0)).forEach(x => m[MBImport.normText(x.memo)] = x.cat);
  return m;
}
function buildItems(){
  const recs = MBImport.toRecords(IMP.rows, IMP.map, IMP.headerIdx);
  const learned = learnedMap();
  const existing = new Set(Object.values(D.tx).filter(x => !x.deleted).map(x => MBImport.dupKey(x.d, x.amt, x.memo)));
  const seen = new Set();
  IMP.items = recs.map(r => {
    const key = MBImport.dupKey(r.d, r.amt, r.text);
    const dup = existing.has(key) || seen.has(key); seen.add(key);
    const cat = MBImport.categorize(r.text, r.type === "in" ? "in" : "out", learned);
    return { ...r, cat, auto: !!cat, dup, sel: !dup && !r.cancelled && r.type !== "refund" };
  });
}
async function handleImportFile(file){
  if (!file) return;
  IMP.busy = true; IMP.err = ""; IMP.fileName = file.name; render();
  try {
    const t = await readTable(file);
    Object.assign(IMP, t);
    IMP.header = (IMP.rows[IMP.headerIdx] || []).map(h => String(h).trim());
    buildItems();
    if (!IMP.items.length) IMP.err = "날짜와 금액이 있는 줄을 찾지 못했어요. 아래 '열 지정'에서 날짜·금액 열을 직접 골라 주세요.";
  } catch (e) { IMP.err = e.message; IMP.items = null; }
  IMP.busy = false; render();
}
const catOptions = (type, sel) => {
  const list = type === "in" ? INCOME_CATS : S.settings.cats;
  const groups = type === "in" ? [["수입", list]] : [["생활비", list.filter(c => c.group === "living")], ["고정비", list.filter(c => c.group === "fixed")], ["저축", list.filter(c => c.group === "save")]];
  return `<option value="">미분류</option>` + groups.map(([g, cs]) => `<optgroup label="${g}">${cs.map(c => `<option value="${esc(c.id)}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</optgroup>`).join("");
};
function viewImport(){
  const methodsList = methods();
  if (!IMP.method || !methodsList.includes(IMP.method)) IMP.method = methodsList[0] || "";
  const head = `<div class="top"><div><button class="back" data-nav="book">‹ 내역</button><h1>내역 불러오기</h1><div class="note">${IMP.mode === "shot" ? "토스·은행·카드 앱 화면 캡처를 AI가 읽어요" : "은행·카드사에서 받은 엑셀(.xlsx·.xls)이나 CSV 파일"}</div></div></div>
    <div class="seg imp-seg"><button data-impmode="file" aria-pressed="${IMP.mode === "file"}">엑셀·CSV 파일</button><button data-impmode="shot" aria-pressed="${IMP.mode === "shot"}">✦ 캡처로 불러오기</button></div>`;
  const methodSel = `<div class="field"><label class="label" for="imp-method">어느 카드·통장 내역인가요?</label><select id="imp-method">${methodsList.map(m => `<option ${m === IMP.method ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></div>`;
  const shotPick = `<section class="sheet grid imp-pick">
      <div class="shots">${IMP.shots.map((s, i) => `<div class="shot"><img src="${s.url}" alt="캡처 ${i + 1}"><button class="shot-x" data-shotdel="${i}" aria-label="빼기">×</button></div>`).join("")}
        ${IMP.shots.length < 5 ? `<label class="shot add" for="imp-shot"><span>＋</span><small>캡처 추가<br>(최대 5장)</small><input id="imp-shot" type="file" accept="image/png,image/jpeg,image/heic,image/*" multiple hidden></label>` : ""}</div>
      ${methodSel}
      <button class="btn primary" data-act="shotRead" ${IMP.shots.length && !IMP.busy ? "" : "disabled"}>${IMP.busy ? "AI가 캡처를 읽는 중… (10~30초)" : IMP.items || IMP.loans ? "다시 읽기" : `✦ AI로 읽기${IMP.shots.length ? ` (${IMP.shots.length}장)` : ""}`}</button>
      ${IMP.err ? `<p class="err">${esc(IMP.err)}</p>` : ""}
      <p class="note" style="margin:0">토스 <b>소비 내역</b>, <b>대출</b>, <b>보험</b> 화면을 캡처해 올리면 거래는 가계부로, 대출·보험은 고정비로 넣을 수 있어요. 캡처는 AI(Z.ai)로 전송되니 계좌번호·카드번호는 가리고 올려 주세요. 읽은 숫자는 꼭 확인하세요.</p>
    </section>`;
  const pick = `<section class="sheet grid imp-pick">
      <div class="grid g2" style="align-items:end">
        <div class="field"><label class="label" for="imp-method">어느 카드·통장 내역인가요?</label><select id="imp-method">${methodsList.map(m => `<option ${m === IMP.method ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></div>
        <label class="btn primary filebtn" for="imp-file">${IMP.busy ? "읽는 중…" : IMP.items ? "다른 파일 고르기" : "파일 고르기"}<input id="imp-file" type="file" accept=".xlsx,.xls,.csv,.txt,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden></label>
      </div>
      ${IMP.fileName ? `<p class="note" style="margin:0">📄 ${esc(IMP.fileName)}</p>` : ""}
      ${IMP.err ? `<p class="err">${esc(IMP.err)}</p>` : ""}
      <p class="note" style="margin:0">파일은 이 기기 안에서만 읽어요. 서버로 올리지 않고, 고른 기록만 가계부에 저장돼요.</p>
    </section>`;
  if (IMP.mode === "shot") return head + shotPick + importPreview(true);
  if (!IMP.items && !IMP.rows) return head + pick + `<section class="sheet"><h2>파일 받는 곳</h2>${H.kv([
      ["카드사 (현대·신한·KB 등)", "홈페이지·앱", "이용내역 조회 → 엑셀 다운로드 (기간: 최근 1~3개월)"],
      ["은행 (신한·기업·국민 등)", "인터넷뱅킹", "거래내역 조회 → 엑셀 저장"],
      ["토스뱅크·토스", "앱", "엑셀 내보내기가 없으면 다음에 만들 '캡처로 불러오기'를 이용하세요"],
    ])}<p class="note" style="margin:12px 0 0">메뉴 이름은 회사마다 조금씩 달라요. 아이폰에서는 받은 파일이 '파일' 앱에 저장되고, 여기서 바로 고를 수 있어요.</p></section>`;
  return head + pick + importPreview(false);
}
function importPreview(isShot){
  const cols = (IMP.header || []).map((h, i) => [i, h || `${i + 1}번째 열`]);
  const colSel = (key, label) => `<div class="field"><label class="label" for="imp-map-${key}">${label}</label><select id="imp-map-${key}" class="imp-map" data-key="${key}"><option value="-1">없음</option>${cols.map(([i, h]) => `<option value="${i}" ${IMP.map[key] === i ? "selected" : ""}>${esc(h)}</option>`).join("")}</select></div>`;
  const items = IMP.items || [];
  const sel = items.filter(x => x.sel), outSum = sel.filter(x => x.type !== "in").reduce((a, x) => a + x.amt, 0), inSum = sel.filter(x => x.type === "in").reduce((a, x) => a + x.amt, 0);
  const unknown = items.filter(x => x.sel && !x.cat).length, dups = items.filter(x => x.dup).length;
  const list = items.map((x, i) => {
    const badges = [x.dup ? H.pill("이미 있음", "near") : "", x.cancelled ? H.pill("취소", "over") : "", x.type === "refund" ? H.pill("환불", "over") : "", !x.cat && x.sel ? H.pill("미분류", "near") : ""].join("");
    return `<div class="imp-row ${x.sel ? "" : "off"}">
      <input type="checkbox" data-impsel="${i}" ${x.sel ? "checked" : ""} aria-label="가져오기 선택">
      <div class="imp-main"><div class="imp-t">${esc(x.text || "(내용 없음)")} ${badges}</div><div class="note">${esc(x.d.slice(5).replace("-", "."))}</div></div>
      <select data-impcat="${i}" aria-label="카테고리">${catOptions(x.type === "in" ? "in" : "out", x.cat)}</select>
      <span class="num imp-a ${x.type === "in" ? "c-in" : ""}">${x.type === "in" ? "+" : "−"}${won(x.amt)}</span>
    </div>`;
  }).join("");
  const extras = (IMP.loans && IMP.loans.length ? `<section class="sheet"><h2>대출 ${IMP.loans.length}건 <small>고정비(대출상환)로 등록 · 부채 계산기에 반영</small></h2>${IMP.loans.map((l, i) => `<label class="imp-row extra ${l.sel ? "" : "off"}"><input type="checkbox" data-loansel="${i}" ${l.sel ? "checked" : ""}><div class="imp-main"><div class="imp-t">${esc(l.name)}</div><div class="note">${l.balance ? `남은 원금 ${won(l.balance)}` : ""}${l.rate ? ` · 금리 ${esc(l.rate)}%` : ""}</div></div><span></span><span class="num imp-a">월 ${l.monthly ? won(l.monthly) : "?"}</span></label>`).join("")}</section>` : "")
    + (IMP.ins && IMP.ins.length ? `<section class="sheet"><h2>보험 ${IMP.ins.length}건 <small>고정비(보험)로 등록</small></h2>${IMP.ins.map((x, i) => `<label class="imp-row extra ${x.sel ? "" : "off"}"><input type="checkbox" data-inssel="${i}" ${x.sel ? "checked" : ""}><div class="imp-main"><div class="imp-t">${esc(x.name)}</div></div><span></span><span class="num imp-a">월 ${won(x.monthly)}</span></label>`).join("")}</section>` : "");
  const extraCount = (IMP.loans || []).filter(l => l.sel && l.monthly).length + (IMP.ins || []).filter(x => x.sel).length;
  if (isShot && !IMP.items && !extraCount && !(IMP.loans || []).length) return "";
  return `${!isShot && IMP.rows ? `
    <details class="sheet adv"><summary>열 지정 (자동으로 찾았어요 · 틀리면 바꾸기)</summary><div class="grid g3" style="margin-top:12px">${colSel("date", "날짜")}${colSel("text", "내용·가맹점")}${colSel("amount", "금액 (카드)")}${colSel("out", "출금 (통장)")}${colSel("in", "입금 (통장)")}${colSel("status", "취소 여부")}</div></details>` : ""}
    ${items.length || !isShot ? `
    <section class="sheet">
      <h2>${items.length}건 찾았어요 <small>${dups ? `이미 있는 ${dups}건은 빼뒀어요` : ""}</small></h2>
      <div class="row" style="margin-bottom:8px"><button class="btn sm" data-act="impAll">모두 선택</button><button class="btn sm" data-act="impNone">모두 해제</button>
        ${unknown && sb && D.user ? `<button class="btn sm ai-ask" data-act="impAI" ${IMP.aiBusy ? "disabled" : ""}>${IMP.aiBusy ? "AI가 분류하는 중…" : `✦ 미분류 ${unknown}건 AI로 분류`}</button>` : ""}</div>
      <div class="imp-list">${list || `<p class="note">가져올 기록이 없어요.</p>`}</div>
    </section>` : ""}
    ${extras}
    <div class="imp-bar"><span><b>${sel.length}건</b>${extraCount ? ` <b>+ 고정비 ${extraCount}건</b>` : ""} <span class="note">지출 ${won(outSum)}${inSum ? ` · 수입 ${won(inSum)}` : ""}</span></span><button class="btn primary" data-act="impDo" ${sel.length || extraCount ? "" : "disabled"}>가계부에 넣기</button></div>`;
}
async function importAI(){
  const targets = IMP.items.map((x, i) => ({ x, i })).filter(o => o.x.sel && !o.x.cat).slice(0, 150);
  if (!targets.length) return;
  IMP.aiBusy = true; render();
  try {
    const { data } = await sb.auth.getSession();
    const res = await fetch(CFG.supabaseUrl + "/functions/v1/ai", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token, apikey: CFG.supabaseAnonKey },
      body: JSON.stringify({ mode: "classify",
        items: targets.map(o => ({ i: o.i, text: o.x.text, amt: o.x.amt, type: o.x.type === "in" ? "in" : "out" })),
        categories: { out: S.settings.cats.map(c => ({ id: c.id, name: c.name, group: GROUP_LABEL[c.group] })), in: INCOME_CATS.map(c => ({ id: c.id, name: c.name })) } }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || "AI 분류에 실패했어요");
    const valid = new Set([...S.settings.cats.map(c => c.id), ...INCOME_CATS.map(c => c.id)]);
    let n = 0;
    for (const [i, cat] of Object.entries(j.result || {})) { const it = IMP.items[Number(i)]; if (it && !it.cat && valid.has(cat)) { it.cat = cat; n++; } }
    toast(`AI가 ${n}건을 분류했어요. 확인 후 넣어 주세요`);
  } catch (e) { toast(e.message || "AI 분류에 실패했어요"); }
  IMP.aiBusy = false; render();
}
function doImport(){
  const pick = (IMP.items || []).filter(x => x.sel);
  const loans = (IMP.loans || []).filter(l => l.sel && l.monthly), ins = (IMP.ins || []).filter(x => x.sel);
  if (!pick.length && !loans.length && !ins.length) return;
  if (loans.length || ins.length) {
    const day = S.settings.payday || 25;
    loans.forEach(l => S.settings.fixed.push({ id: uid(), name: l.name, cat: "loan", day, amount: l.monthly }));
    ins.forEach(x => S.settings.fixed.push({ id: uid(), name: x.name, cat: "ins", day, amount: x.monthly }));
    S.settings.calc = S.settings.calc || {};
    if (loans.length) S.settings.calc.loan = { ...(S.settings.calc.loan || {}), existingAnnual: S.settings.fixed.filter(f => f.cat === "loan").reduce((a, f) => a + f.amount, 0) * 12 };
    if (ins.length) S.settings.calc.insurance = { ...(S.settings.calc.insurance || {}), premium: S.settings.fixed.filter(f => f.cat === "ins").reduce((a, f) => a + f.amount, 0) };
    saveSettings();
  }
  if (!pick.length) { toast(`고정비 ${loans.length + ins.length}건을 등록했어요`); resetImport(); S.view = "plan"; render(); window.scrollTo(0, 0); return; }
  const now = Date.now();
  putTx(pick.map((x, k) => ({ id: uid(), ts: now + k, type: x.type === "in" ? "in" : "out", cat: x.cat || (x.type === "in" ? "inc_etc" : "etc"), amt: x.amt, d: x.d, memo: x.text, method: IMP.method, sample: false, deleted: false })));
  const latest = pick.map(x => x.d).sort().pop();
  toast(`${pick.length}건을 가계부에 넣었어요${loans.length + ins.length ? ` · 고정비 ${loans.length + ins.length}건 등록` : ""}`);
  resetImport();
  S.month = latest.slice(0, 7); S.view = "book"; render(); window.scrollTo(0, 0);
}

// ---------- 근무·급여 ----------
const WR = window.MBWork.WRULES;
const JOB_COLORS = ["#2F5BEA", "#0E9F7E", "#F0525A", "#7A5AF8", "#E89B0C", "#0EA5E9", "#DB2777", "#64748B"];
const WK = { modal: null, day: null, job: null, repeat: false, synced: false };
function work(){ const w = S.settings.work = S.settings.work || {}; w.jobs = w.jobs || []; w.shifts = w.shifts || {}; w.noWeekly = w.noWeekly || {}; w.paid = w.paid || {}; return w; }
const allShifts = () => Object.values(work().shifts).flat();
const jobById = id => work().jobs.find(j => j.id === id);
function monthPays(ym){ return work().jobs.map(j => ({ job: j, p: MBWork.monthPay(j, ym, allShifts(), work().noWeekly) })); }
function shiftsOn(date){ return (work().shifts[date.slice(0, 7)] || []).filter(s => s.date === date); }
// 이번 달에서 같은 요일 남은 날짜들
function sameWeekdaysLeft(day){ const out = [], dt = new Date(day + "T00:00:00"); for (;;) { dt.setDate(dt.getDate() + 7); const iso = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`; if (!iso.startsWith(day.slice(0, 7))) break; out.push(iso); } return out; }
// 반복을 켜면 이 날 이미 넣은 근무도 남은 같은 요일에 복사하고, 바로 끄면 방금 복사한 것만 되돌려요
function repeatExisting(on){
  const w = work();
  if (!on) {
    const ids = WK.repeatAdded || []; if (!ids.length) return;
    Object.keys(w.shifts).forEach(k => w.shifts[k] = w.shifts[k].filter(s => !ids.includes(s.id)));
    WK.repeatAdded = []; render(); renderWorkModal(); saveSettings(); toast(`반복으로 넣은 근무 ${ids.length}개를 뺐어요`); return;
  }
  const base = shiftsOn(WK.day); if (!base.length) return; // 근무를 고르면 그때 반복돼요
  const added = [];
  for (const dd of sameWeekdaysLeft(WK.day)) for (const s of base) {
    if (shiftsOn(dd).some(x => x.job === s.job)) continue;
    const job = jobById(s.job); if (!job) continue;
    addShift(job, dd, s.start, s.end, s.brk); const k = dd.slice(0, 7); added.push(w.shifts[k][w.shifts[k].length - 1].id);
  }
  WK.repeatAdded = added;
  render(); renderWorkModal(); saveSettings();
  toast(added.length ? `남은 ${DOW[new Date(WK.day + "T00:00:00").getDay()]}요일에 근무 ${added.length}개를 넣었어요` : "남은 같은 요일에 이미 근무가 있어요");
}
function addShift(job, date, start, end, brk){
  const w = work(), key = date.slice(0, 7);
  (w.shifts[key] = w.shifts[key] || []).push({ id: uid(), job: job.id, date, start: start || job.start, end: end || job.end, brk: brk ?? job.brk });
}
const hm = m => { const h = Math.floor(m / 60), r = Math.round(m % 60); return r ? `${h}시간 ${r}분` : `${h}시간`; };
const shortTime = t => t.replace(/^0/, "").replace(/:00$/, "");

function viewWork(){
  const w = work(), ym = S.month;
  if (!w.jobs.length) return `${topbar("근무")}
    <section class="sheet empty" style="padding:36px 20px"><div class="ai-orb">⏱</div><strong>근무처를 먼저 등록해 주세요</strong>
    <p class="note" style="margin:6px 0 16px">시급·월급날·세금 방식을 넣으면 달력에 근무를 찍을 때마다<br>주휴·야간수당과 실수령액을 자동으로 계산해요.</p>
    <button class="btn primary" data-act="wkJobNew">+ 근무처 추가</button></section>`;
  const pays = monthPays(ym).filter(x => x.p.shifts || x.p.weeklyPay);
  const tot = pays.reduce((a, x) => ({ net: a.net + x.p.net, gross: a.gross + x.p.gross, min: a.min + x.p.minutes }), { net: 0, gross: 0, min: 0 });
  const t = today();
  // calendar (일요일 시작)
  const [y, m] = ym.split("-").map(Number), first = new Date(y, m - 1, 1), last = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(`<div class="cal-cell empty"></div>`);
  for (let d = 1; d <= last; d++) {
    const date = `${ym}-${pad(d)}`, list = shiftsOn(date);
    cells.push(`<button class="cal-cell ${date === t ? "today" : ""} ${list.length ? "has" : ""}" data-wkday="${date}"><span class="cal-d">${d}</span>${list.slice(0, 3).map(s => { const j = jobById(s.job); return j ? `<span class="cal-chip" style="--c:${j.color}"><span class="cf">${esc(j.name.slice(0, 5))}</span><span class="ca">${esc(j.name.slice(0, 2))}</span><small>${shortTime(s.start)}-${shortTime(s.end)}</small></span>` : ""; }).join("")}${list.length > 3 ? `<span class="cal-more">+${list.length - 3}</span>` : ""}</button>`);
  }
  const unpaid = monthPays(ym).filter(x => x.job.payDaily
    ? allShifts().some(s => s.job === x.job.id && !w.paid[x.job.id + "|" + s.id] && MBWork.dailyPayDate(s.date) <= t)
    : x.p.net > 0 && x.p.payDate <= t && !w.paid[x.job.id + "|" + ym]);
  return `${topbar("근무")}
  <section class="sheet hero work-hero">
    <div>
      <div class="label">${Number(ym.slice(5))}월 근무 예상 실수령</div>
      <div class="big num">${won(tot.net)}</div>
      <div class="note">총 ${hm(tot.min)} · 세전 ${won(tot.gross)}</div>
      <div class="job-sum">${pays.length ? pays.map(({ job, p }) => `<div><span class="dot" style="background:${job.color}"></span><b>${esc(job.name)}</b><span class="num">${won(p.net)}</span><small>${hm(p.minutes)} · ${p.payDaily ? "다음 날 지급" : `${Number(p.payDate.slice(5, 7))}/${Number(p.payDate.slice(8))} 지급`}</small></div>`).join("") : `<div class="note">이 달에 등록한 근무가 없어요. 달력에서 날짜를 눌러 근무를 넣어 보세요.</div>`}</div>
    </div>
  </section>
  ${unpaid.length ? `<div class="notice row" style="justify-content:space-between"><span>${unpaid.map(x => esc(x.job.name)).join(", ")} 급여일이 지났어요. 가계부 수입으로 넣을까요?</span><button class="btn sm" data-act="wkPayNow">수입으로 넣기</button></div>` : ""}
  <section class="sheet">
    <div class="cal-head">${["일", "월", "화", "수", "목", "금", "토"].map((d, i) => `<span class="${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${d}</span>`).join("")}</div>
    <div class="cal">${cells.join("")}</div>
    <p class="note" style="margin:10px 0 0">날짜를 누르면 근무를 추가·수정해요. 같은 요일 반복도 거기서 할 수 있어요.</p>
  </section>
  ${pays.map(({ job, p }) => workDetail(job, p)).join("")}
  <section class="sheet"><h2>근무처 <small><button class="btn sm" data-act="wkJobNew">+ 추가</button></small></h2>
    ${w.jobs.map(j => `<button class="tool-row" data-wkjob="${esc(j.id)}"><span class="tool-n" style="background:${j.color};color:#fff">${esc(j.name.slice(0, 1))}</span><span class="tool-t"><b>${esc(j.name)}</b><span class="note">시급 ${won(j.wage)} · ${j.tax === "33" ? "3.3%" : j.tax === "daily" ? "일용직 0.9%" : j.tax === "ins" ? "4대보험" : "공제 없음"} · ${j.five ? "5인 이상" : "5인 미만"} · ${j.payDaily ? "다음 날 지급" : `매달 ${j.payday}일`}${Number(j.payOffset) ? "(다음 달)" : ""}</span></span><span class="tool-s">${shortTime(j.start)}–${shortTime(j.end)}</span><span class="chev">›</span></button>`).join("")}
  </section>
  <p class="note">기준: ${WR.year}년 최저임금 ${won(WR.minWage)}, 4대보험 근로자 부담(국민연금 4.75%·건강 3.595%·장기요양·고용 0.9%). 소득세는 추정치예요. 실제 급여명세서와 다를 수 있어요.</p>`;
}
function workDetail(job, p){
  const rows = [["기본급", won(p.base), hm(p.minutes)],
    p.weeklyPay ? ["주휴수당", won(p.weeklyPay), "주 15시간 이상인 주"] : null,
    job.five ? ["야간수당 (+50%)", won(p.nightPay), hm(p.night) + " (22~06시)"] : (p.night ? ["야간수당", "0원", `5인 미만이라 가산 의무 없음 · 야간 ${hm(p.night)}`] : null),
    job.five && p.overtime ? ["연장수당 (+50%)", won(p.otPay), hm(p.overtime)] : null,
    ["세전 합계", won(p.gross)],
    ...(job.tax === "33" ? [["3.3% 원천징수", "−" + won(p.ded.biz)]] : []),
    ...(job.tax === "daily" ? [["고용보험 0.9%", "−" + won(p.ded.employment)], ["소득세(일용)", p.ded.incomeTax ? "−" + won(p.ded.incomeTax) : "0원", "하루 15만원 이하면 소득세가 없어요"],
      ...(p.dailyIns ? [["국민연금", "−" + won(p.ded.pension), `이번 달 ${p.workDays}일 근무 · 8일 이상이라 대상이에요`], ["건강·장기요양", "−" + won(p.ded.health + p.ded.ltc)]]
        : [["국민연금·건강보험", "0원", `이번 달 ${p.workDays}일 근무 · 8일(또는 60시간) 이상이면 붙어요`]])] : []),
    ...(job.tax === "ins" ? (p.insExempt ? [["4대보험", "0원", "월 60시간 미만이라 보통 가입 대상이 아니에요"]] : [["국민연금", "−" + won(p.ded.pension)], ["건강·장기요양", "−" + won(p.ded.health + p.ded.ltc)], ["고용보험", "−" + won(p.ded.employment)]]).concat([["소득세(추정)", "−" + won(p.ded.incomeTax)]]) : []),
  ];
  return `<details class="sheet adv work-detail"><summary><span class="dot" style="background:${job.color}"></span> ${esc(job.name)} 급여 계산 <b class="num">${won(p.net)}</b></summary>
    ${p.belowMin ? `<p class="notice" style="margin:8px 0">시급 ${won(job.wage)}은 ${WR.year}년 최저임금(${won(WR.minWage)})보다 낮아요.</p>` : ""}
    ${H.kv(rows)}
    ${p.weeks.length ? `<h3 class="calc-sub">주휴수당 (주별)</h3>${p.weeks.map(wk => `<label class="wk-week"><input type="checkbox" data-wkweek="${esc(job.id + "|" + wk.key)}" ${wk.excluded ? "" : "checked"}><span>${Number(wk.key.slice(5, 7))}/${Number(wk.key.slice(8))} 주 · ${hm(wk.minutes)}</span><b class="num">${wk.weeklyPay ? won(wk.weeklyPay) : wk.minutes < 900 ? "15시간 미만" : wk.excluded ? "결근 제외" : "0원"}</b></label>`).join("")}<p class="note" style="margin:6px 0 0">그 주에 정해진 날을 빠지면(결근) 주휴수당이 없어요. 체크를 끄면 빼고 계산해요.</p>` : ""}
    <div class="kv-row" style="border:0;padding-top:14px"><span>실수령 예상 · ${p.payDaily ? "근무 다음 날마다 지급" : `${Number(p.payDate.slice(5, 7))}월 ${Number(p.payDate.slice(8))}일 지급`}</span><b class="num" style="color:var(--accent);font-size:18px">${won(p.net)}</b></div>
  </details>`;
}

// ----- 모달: 날짜별 근무 / 근무처 편집 -----
function renderWorkModal(){
  const root = $("#modalRoot");
  if (!WK.modal) { if (!M) root.innerHTML = ""; return; }
  if (WK.modal === "day") {
    const date = WK.day, list = shiftsOn(date), dt = new Date(date + "T00:00:00");
    root.innerHTML = `<div class="modal" data-act="wkClose"><div class="box" role="dialog" aria-label="근무">
      <div class="row" style="justify-content:space-between"><b style="font-size:17px">${dt.getMonth() + 1}월 ${dt.getDate()}일 (${DOW[dt.getDay()]}) 근무</b><button class="btn sm" data-act="wkClose">닫기</button></div>
      ${list.length ? list.map(s => { const j = jobById(s.job), c = MBWork.shiftCalc(s); return `<div class="wk-shift" style="--c:${j ? j.color : "#999"}">
        <div class="row" style="justify-content:space-between"><b>${esc(j ? j.name : "삭제된 근무처")}</b><span class="note">${hm(c.worked)}${c.night ? ` · 야간 ${hm(c.night)}` : ""}</span></div>
        <div class="wk-times"><input type="time" value="${esc(s.start)}" data-wkset="${esc(s.id)}" data-k="start" aria-label="시작"><span>~</span><input type="time" value="${esc(s.end)}" data-wkset="${esc(s.id)}" data-k="end" aria-label="끝"><label class="note">휴게 <input type="number" min="0" step="10" value="${Number(s.brk) || 0}" data-wkset="${esc(s.id)}" data-k="brk" aria-label="휴게(분)">분</label><button class="btn sm danger" data-wkdel="${esc(s.id)}">삭제</button></div>
      </div>`; }).join("") : `<p class="note" style="margin:0">아직 근무가 없어요. 아래에서 근무처를 누르면 기본 시간으로 바로 추가돼요.</p>`}
      <div class="label">근무 추가</div>
      <div class="chips">${work().jobs.map(j => `<button data-wkadd="${esc(j.id)}" style="--c:${j.color}" class="jobchip">${esc(j.name)} <small>${shortTime(j.start)}–${shortTime(j.end)}</small></button>`).join("")}</div>
      <label class="switch" for="wk-repeat"><input type="checkbox" id="wk-repeat" ${WK.repeat ? "checked" : ""}><span>이번 달 남은 ${DOW[dt.getDay()]}요일마다 반복${(() => { const L = sameWeekdaysLeft(WK.day); return L.length ? ` <small class="note">(${L.map(x => Number(x.slice(8))).join("·")}일)</small>` : ` <small class="note">(남은 ${DOW[dt.getDay()]}요일 없음)</small>`; })()}</span></label>
    </div></div>`;
    return;
  }
  const j = WK.job === "new" ? { id: "", name: "", wage: WR.minWage, color: JOB_COLORS[work().jobs.length % JOB_COLORS.length], payday: 10, payOffset: 1, tax: "33", five: false, start: "09:00", end: "18:00", brk: 60 } : jobById(WK.job);
  if (!j) { WK.modal = null; root.innerHTML = ""; return; }
  root.innerHTML = `<div class="modal" data-act="wkClose"><div class="box" role="dialog" aria-label="근무처">
    <div class="row" style="justify-content:space-between"><b style="font-size:17px">${j.id ? "근무처 수정" : "근무처 추가"}</b><button class="btn sm" data-act="wkClose">닫기</button></div>
    <div class="field"><label class="label" for="jb-name">이름</label><input id="jb-name" value="${esc(j.name)}" placeholder="예: 야간 편의점" maxlength="20"></div>
    <div class="grid g2">
      <div class="field"><label class="label" for="jb-wage">시급</label><div class="unit-in"><input id="jb-wage" class="num" inputmode="numeric" value="${fmtInput(j.wage)}"><span>원</span></div></div>
      <div class="field"><label class="label" for="jb-tax">세금</label><select id="jb-tax"><option value="33" ${j.tax === "33" ? "selected" : ""}>3.3% (프리랜서·알바 흔한 방식)</option><option value="daily" ${j.tax === "daily" ? "selected" : ""}>일용직 (쿠팡 물류 등) · 0.9%, 월 8일↑ 연금·건보</option><option value="ins" ${j.tax === "ins" ? "selected" : ""}>4대보험 + 소득세</option><option value="none" ${j.tax === "none" ? "selected" : ""}>공제 없음</option></select></div>
      <div class="field"><label class="label" for="jb-payday">월급날</label><div class="unit-in"><input id="jb-payday" inputmode="numeric" value="${j.payday}"><span>일</span></div></div>
      <div class="field"><label class="label" for="jb-off">지급 시기</label><select id="jb-off"><option value="1" ${!j.payDaily && Number(j.payOffset) ? "selected" : ""}>다음 달에 지급</option><option value="0" ${!j.payDaily && !Number(j.payOffset) ? "selected" : ""}>그달에 지급</option><option value="d" ${j.payDaily ? "selected" : ""}>근무 다음 날 지급 (일급 · 주말 근무는 월요일)</option></select></div>
      <div class="field"><label class="label" for="jb-start">기본 시작</label><input id="jb-start" type="time" value="${esc(j.start)}"></div>
      <div class="field"><label class="label" for="jb-end">기본 끝</label><input id="jb-end" type="time" value="${esc(j.end)}"></div>
      <div class="field"><label class="label" for="jb-brk">기본 휴게(분)</label><div class="unit-in"><input id="jb-brk" inputmode="numeric" value="${Number(j.brk) || 0}"><span>분</span></div></div>
      <div class="field"><span class="label">색</span><div class="colors">${JOB_COLORS.map(c => `<button type="button" class="color ${c === j.color ? "on" : ""}" data-jbcolor="${c}" style="background:${c}" aria-label="색 ${c}"></button>`).join("")}</div></div>
    </div>
    <label class="switch" for="jb-five"><input type="checkbox" id="jb-five" ${j.five ? "checked" : ""}><span>상시 근로자 5인 이상 사업장 (야간·연장 1.5배 적용)</span></label>
    <div class="row" style="justify-content:space-between">${j.id ? `<button class="btn danger" data-act="wkJobDel">근무처 삭제</button>` : "<span></span>"}<button class="btn primary" data-act="wkJobSave" style="min-width:120px">저장</button></div>
    <input type="hidden" id="jb-color" value="${esc(j.color)}">
  </div></div>`;
}
function saveJob(){
  const w = work(), name = $("#jb-name").value.trim().slice(0, 20);
  if (!name) { toast("근무처 이름을 입력해 주세요"); return; }
  const data = { name, wage: parseAmt($("#jb-wage").value) || WR.minWage, tax: $("#jb-tax").value, payday: Math.min(31, Math.max(1, parseAmt($("#jb-payday").value) || 10)), payOffset: $("#jb-off").value === "d" ? 0 : Number($("#jb-off").value), payDaily: $("#jb-off").value === "d", start: $("#jb-start").value || "09:00", end: $("#jb-end").value || "18:00", brk: parseAmt($("#jb-brk").value), color: $("#jb-color").value, five: $("#jb-five").checked };
  if (WK.job === "new") w.jobs.push({ id: "job_" + uid().slice(0, 8), created: today(), ...data });
  else Object.assign(jobById(WK.job), data);
  WK.modal = null; renderWorkModal(); render(); saveSettings();
  if (data.wage < WR.minWage) toast(`시급이 ${WR.year}년 최저임금(${won(WR.minWage)})보다 낮아요`);
}
// 월급날이 지난 달의 급여를 가계부 수입으로 (auto: 근무처 등록 이후 급여만 자동)
function syncWorkPay(manual){
  if (!S.settings || !S.settings.work) return 0;
  const w = work(), t = today(), recs = [];
  const months = Object.keys(w.shifts);
  // 일급: 근무 하루마다 다음 날(주말 근무는 월요일) 수입으로
  for (const job of w.jobs.filter(j => j.payDaily)) for (const s of allShifts().filter(x => x.job === job.id)) {
    const key = job.id + "|" + s.id; if (w.paid[key]) continue;
    const sp = MBWork.shiftPay(job, s);
    if (sp.net <= 0 || sp.payDate > t) continue;
    if (!manual && (!job.created || sp.payDate < job.created)) continue;
    recs.push({ id: uid(), ts: Date.now(), type: "in", cat: "salary", amt: sp.net, d: sp.payDate, memo: `${job.name} ${Number(s.date.slice(5, 7))}/${Number(s.date.slice(8))} 일급`, method: "계좌이체", sample: false, deleted: false });
    w.paid[key] = true;
  }
  // 일급 + 일용직: 한 달 8일 이상이면 국민연금·건강보험이 달이 끝난 뒤 따로 빠져요
  const curYm = t.slice(0, 7);
  for (const job of w.jobs.filter(j => j.payDaily && j.tax === "daily")) for (const ym of months) {
    const key = job.id + "|" + ym + "|ins"; if (w.paid[key] || ym >= curYm) continue;
    const p = MBWork.monthPay(job, ym, allShifts(), w.noWeekly);
    if (!p.dailyIns || !p.insAmt) continue;
    if (!manual && (!job.created || p.payDate < job.created)) continue;
    recs.push({ id: uid(), ts: Date.now(), type: "out", cat: "ins", amt: p.insAmt, d: p.payDate, memo: `${job.name} ${Number(ym.slice(5))}월 국민연금·건강보험 (${p.workDays}일 근무)`, method: "계좌이체", sample: false, deleted: false });
    w.paid[key] = true;
  }
  for (const job of w.jobs.filter(j => !j.payDaily)) for (const ym of months) {
    const key = job.id + "|" + ym; if (w.paid[key]) continue;
    const p = MBWork.monthPay(job, ym, allShifts(), w.noWeekly);
    if (p.net <= 0 || p.payDate > t) continue;
    if (!manual && (!job.created || p.payDate < job.created)) continue;
    recs.push({ id: uid(), ts: Date.now(), type: "in", cat: "salary", amt: p.net, d: p.payDate, memo: `${job.name} ${Number(ym.slice(5))}월 급여`, method: "계좌이체", sample: false, deleted: false });
    w.paid[key] = true;
  }
  if (recs.length) { saveSettings(); putTx(recs); toast(`급여 ${recs.length}건을 가계부 수입에 넣었어요`); }
  return recs.length;
}

// ---------- add/edit modal ----------
let M = null;
function openModal(tx){
  M = tx ? {...tx} : { id:null, type:"out", cat:"food", amt:0, d: defaultDate(), memo:"", method: S.lastMethod || methods()[0] };
  renderModal();
  setTimeout(()=>$("#m-amt")?.focus(), 50);
}
// 연달아 기록할 때 마지막 날짜를 이어서 써요 (마지막 저장 후 30분 동안)
function defaultDate(){
  const L = S.lastDate;
  if (L && Date.now() - L.at < 30 * 60 * 1000) return L.d;
  return S.month === ymKey(new Date()) ? today() : S.month + "-01";
}
function dateHint(d){ return d === today() ? "" : `<span class="note">${Number(d.slice(5,7))}월 ${Number(d.slice(8))}일 기록 중 · <button type="button" class="linkbtn" data-act="mToday">오늘로</button></span>`; }
function renderModal(){
  if (!M) { $("#modalRoot").innerHTML = ""; return; }
  const cats = M.type === "in" ? INCOME_CATS : S.settings.cats.filter(c => M.type === "save" ? c.group === "save" : c.group !== "save");
  if (!cats.some(c=>c.id===M.cat)) M.cat = cats[0].id;
  $("#modalRoot").innerHTML = `<div class="modal" data-act="closeBg"><div class="box" role="dialog" aria-label="기록">
    <div class="row" style="justify-content:space-between"><b style="font-size:17px">${M.id?"기록 수정":"새 기록"}</b><button class="btn sm" data-act="close">닫기</button></div>
    <div class="seg">${[["out","지출"],["in","수입"],["save","저축"]].map(([k,l])=>`<button data-mtype="${k}" aria-pressed="${M.type===k}">${l}</button>`).join("")}</div>
    <input id="m-amt" class="amt-input" inputmode="numeric" placeholder="0원" value="${M.amt?M.amt.toLocaleString("ko-KR"):""}" aria-label="금액">
    <div class="chips" role="group" aria-label="카테고리">${cats.map(c=>`<button data-mcat="${esc(c.id)}" aria-pressed="${M.cat===c.id}">${esc(c.name)}</button>`).join("")}</div>
    ${M.type==="save" ? `<div class="field"><span class="label">어디서 모은 돈인가요</span><div class="seg">${[["pay","이번 달 월급에서"],["pool","모아둔 돈에서"]].map(([k,l])=>`<button type="button" data-act="msrc" data-v="${k}" aria-pressed="${(M.method===POOL)===(k==="pool")}">${l}</button>`).join("")}</div>${M.method===POOL?`<span class="note">이번 달 수입·잔액·저축률 계산에서는 빠지고, 저축 기록으로만 남아요.</span>`:""}</div>` : ""}
    <div class="grid g2"><div class="field"><label class="label" for="m-date">날짜</label><input id="m-date" type="date" value="${esc(M.d)}"><span id="m-datehint">${M.id ? "" : dateHint(M.d)}</span></div>
    ${M.method===POOL ? `<div class="field"><span class="label">출금</span><input type="hidden" id="m-method" value="${POOL}"><span class="note" style="padding:10px 0">모아둔 돈(목돈 통장)</span></div></div>` : `<div class="field"><label class="label" for="m-method">${M.type==="in"?"받은 곳":"결제 카드·수단"}</label><select id="m-method">${[...new Set([...methods(), ...(M.method?[M.method]:[])])].map(x=>`<option ${x===M.method?"selected":""}>${x}</option>`).join("")}</select></div></div>`}
    <div class="field"><label class="label" for="m-memo">메모</label><input id="m-memo" placeholder="예: 점심 김치찌개" value="${esc(M.memo)}"></div>
    <div class="row" style="justify-content:space-between">${M.id?`<button class="btn danger" data-act="delTx">삭제</button>`:"<span></span>"}<button class="btn primary" data-act="saveTx" style="min-width:120px">저장</button></div>
  </div></div>`;
}
function readModal(){ M.amt = parseAmt($("#m-amt").value); M.d = $("#m-date").value || today(); M.method = $("#m-method").value; M.memo = $("#m-memo").value.trim().slice(0,80); }

// ---------- mutations ----------
function toast(t){ const el = document.createElement("div"); el.className = "toast"; el.textContent = t; document.body.appendChild(el); setTimeout(()=>el.remove(), 2200); }

function sampleData(){
  const st = defaultSettings(); st.sample = true; st.income = 2800000; st.preset = "basic";
  const set = (id,b)=>{ st.cats.find(c=>c.id===id).budget = b; };
  set("food",350000); set("cafe",80000); set("trans",90000); set("shop",150000); set("home",60000); set("fun",80000); set("health",30000); set("etc",30000);
  st.fixed = [{id:uid(),name:"월세·관리비",cat:"rent",day:1,amount:550000},{id:uid(),name:"휴대폰 요금",cat:"phone",day:15,amount:55000},{id:uid(),name:"실손보험",cat:"ins",day:20,amount:38000},{id:uid(),name:"OTT·음악 구독",cat:"subs",day:5,amount:24000},{id:uid(),name:"자동이체 적금",cat:"sav",day:26,amount:400000}];
  st.cards = [{id:"card1",name:"체크카드",kind:"체크",limit:600000},{id:"card2",name:"신용카드",kind:"신용",limit:300000}];
  st.goals = [{id:uid(),name:"비상금 600만 원",target:6000000,saved:2100000,monthly:200000},{id:uid(),name:"내년 여름 여행",target:1800000,saved:450000,monthly:150000}];
  const [y,m] = S.month.split("-"), now = new Date(), maxDay = ymKey(now)===S.month ? now.getDate() : 28;
  const tx = []; const add=(d,type,cat,amt,memo,method="체크카드",fixedId)=>{ if(d<=maxDay) tx.push({id:uid(),ts:d,sample:true,deleted:false,type,cat,amt,memo,method,d:`${y}-${m}-${pad(d)}`,...(fixedId?{fixedId}:{})}); };
  add(1,"in","salary",2800000,"11월 급여","계좌이체");
  st.fixed.forEach(f=>add(Math.min(f.day,maxDay),"out",f.cat,f.amount,f.name,"계좌이체",f.id));
  const lunch=["점심 김밥","점심 국밥","점심 샐러드","점심 돈까스","편의점 도시락"];
  for(let d=1; d<=maxDay; d++){
    if(d%7!==0 && d%7!==6) add(d,"out","food",8000+((d*37)%5)*1000,lunch[d%5]);
    if(d%2===0) add(d,"out","cafe",4500,"아메리카노");
    if(d%3===0) add(d,"out","trans",1550*2,"지하철 왕복");
    if(d%6===0) add(d,"out","food",42000+(d%3)*8000,"장보기");
  }
  add(9,"out","shop",59000,"겨울 니트","신용카드"); add(13,"out","fun",28000,"영화 두 편","신용카드");
  add(17,"out","home",23500,"세제·휴지"); add(21,"out","food",68000,"친구 저녁 모임","신용카드"); add(12,"in","side",150000,"중고거래","계좌이체");
  return { st, tx };
}

// ---------- events ----------
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-nav],[data-act],[data-paytab],[data-payadd],[data-paydel],[data-mon],[data-edit],[data-mtype],[data-mcat],[data-preset],[data-bf],[data-calc],[data-aiq],[data-impmode],[data-shotdel],[data-wkday],[data-wkadd],[data-wkdel],[data-wkjob],[data-jbcolor],[data-delcard],[data-cardf],[data-delfixed],[data-gadd],[data-gdel]");
  if (!b) return;
  const d = b.dataset;
  if (d.wkday) { WK.modal = "day"; WK.day = d.wkday; WK.repeat = false; WK.repeatAdded = []; renderWorkModal(); return; }
  if (d.wkjob) { WK.modal = "job"; WK.job = d.wkjob; renderWorkModal(); return; }
  if (d.jbcolor) { $("#jb-color").value = d.jbcolor; document.querySelectorAll(".color").forEach(c => c.classList.toggle("on", c.dataset.jbcolor === d.jbcolor)); return; }
  if (d.wkadd) {
    const job = jobById(d.wkadd); if (!job) return;
    const dates = [WK.day];
    if (WK.repeat) dates.push(...sameWeekdaysLeft(WK.day));
    let n = 0; dates.forEach((dd, i) => { if (i === 0 || !shiftsOn(dd).some(s => s.job === job.id)) { addShift(job, dd); n++; } });
    render(); renderWorkModal(); saveSettings(); if (n > 1) toast(`${job.name} 근무 ${n}일을 넣었어요`); return;
  }
  if (d.wkdel) { const w = work(), key = WK.day.slice(0, 7); w.shifts[key] = (w.shifts[key] || []).filter(s => s.id !== d.wkdel); render(); renderWorkModal(); saveSettings(); return; }
  if (d.impmode) { if (IMP.mode !== d.impmode) { IMP.mode = d.impmode; resetImport(); } render(); return; }
  if (d.shotdel !== undefined) { IMP.shots.splice(Number(d.shotdel), 1); render(); return; }
  if (d.aiq !== undefined) { const q = AI_SUGGEST[Number(d.aiq)]; if (q) aiAsk(q[0], q[1], q[2] || null); return; }
  if (d.calc !== undefined) { const def = CALCS.find(c => c.key === d.calc); if (def && def.link) { S.view = def.link; S.calc = null; } else { S.view = "tools"; S.calc = d.calc || null; } render(); window.scrollTo(0,0); return; }
  if (d.paytab) { PAY.tab = d.paytab; render(); return; }
  if (d.payadd) { payToModal(PAY.rows.find(x => String(x.id) === d.payadd)); return; }
  if (d.paydel) { payRemove(d.paydel); return; }
  if (d.nav) { if (d.nav === "pay") payLoad(); S.view = d.nav; if (d.nav === "tools") S.calc = null; S.confirmReset = false; render(); window.scrollTo(0,0); return; }
  if (d.mon) { const [y,m] = S.month.split("-").map(Number); S.month = ymKey(new Date(y, m-1+Number(d.mon), 1)); subscribeMonth(); return; }
  if (d.edit) { const x = S.monthDoc.tx.find(t=>t.id===d.edit); if (x) openModal({...x, type: x.type==="in"?"in":(catById(x.cat).group==="save"?"save":"out")}); return; }
  if (d.mtype) { readModal(); M.type = d.mtype;
    if (M.type !== "save" && M.method === POOL) M.method = S.lastMethod || methods()[0];
    if (M.type === "save" && !M.id && S.lastSaveSrc === "pool") M.method = POOL;
    renderModal(); return; }
  if (d.mcat) { readModal(); M.cat = d.mcat; renderModal(); return; }
  if (d.preset) { if (d.preset === "custom" && !S.settings.split) { const p = presetOf(S.settings); S.settings.split = { needs:p.needs, wants:p.wants, save:p.save }; } const ow = plan().wants; S.settings.preset = d.preset; followWants(ow); render(); await saveSettings(); return; }
  if (d.bf) { S.bookFilter = d.bf; render(); return; }
  if (d.delcard) { S.settings.cards = S.settings.cards.filter(c=>c.id!==d.delcard); render(); await saveSettings(); return; }
  if (d.cardf !== undefined) { S.bookCard = d.cardf; render(); return; }
  if (d.delfixed) { S.settings.fixed = S.settings.fixed.filter(f=>f.id!==d.delfixed); render(); await saveSettings(); return; }
  if (d.gdel) { S.settings.goals = S.settings.goals.filter(g=>g.id!==d.gdel); render(); await saveSettings(); return; }
  if (d.gadd) { const v = parseAmt($("#gadd-"+CSS.escape(d.gadd)).value); const g = S.settings.goals.find(x=>x.id===d.gadd); if (g && v) { g.saved += v; render(); toast(`${g.name}에 ${won(v)} 추가`); await saveSettings(); } return; }
  switch (d.act) {
    case "add": openModal(); break;
    case "wkClose": if (e.target === b) { WK.modal = null; renderWorkModal(); } break;
    case "wkJobNew": WK.modal = "job"; WK.job = "new"; renderWorkModal(); break;
    case "wkJobSave": saveJob(); break;
    case "wkJobDel": { const w = work(), id = WK.job; w.jobs = w.jobs.filter(j => j.id !== id); Object.keys(w.shifts).forEach(k => w.shifts[k] = w.shifts[k].filter(s => s.job !== id)); WK.modal = null; renderWorkModal(); render(); saveSettings(); toast("근무처를 삭제했어요"); break; }
    case "wkPayNow": if (!syncWorkPay(true)) toast("넣을 급여가 없어요"); break;
    case "impAll": IMP.items.forEach(x => x.sel = true); render(); break;
    case "impNone": IMP.items.forEach(x => x.sel = false); render(); break;
    case "impAI": importAI(); break;
    case "impDo": doImport(); break;
    case "shotRead": readShots(); break;
    case "aiSend": { const el = $("#aiInput"); const q = el ? el.value : ""; if (q.trim()) aiAsk(q, "chat", AI.focus); break; }
    case "aiStop": if (AI.ctrl) AI.ctrl.abort(); break;
    case "aiClear": AI.msgs = []; AI.err = ""; AI.focus = null; aiSave(); render(); break;
    case "aiReport": aiAsk(REPORT_PROMPT, "report"); break;
    case "aiBudget": aiAsk("이번 달 예산을 넘었거나 80% 넘게 쓴 카테고리를 보고, 남은 기간 동안 어떻게 쓰면 예산을 맞출 수 있는지 구체적인 금액으로 알려줘. 다음 달 예산 조정이 필요하면 그것도 제안해줘.", "chat"); break;
    case "calcAsk": { const def = CALCS.find(c => c.key === S.calc); AI.focus = S.calc; aiAsk(`'${def ? def.title : "계산기"}' 계산 결과를 내 가계부 상황에 맞게 해석하고, 다음에 할 일을 알려줘.`, "chat", S.calc); break; }
    case "close": M = null; renderModal(); break;
    case "msrc": readModal(); M.method = d.v === "pool" ? POOL : (S.lastMethod || methods()[0]); renderModal(); break;
    case "mToday": { const i = $("#m-date"); if (i) i.value = today(); S.lastDate = null; const h = $("#m-datehint"); if (h) h.innerHTML = ""; break; }
    case "closeBg": if (e.target === b) { M = null; renderModal(); } break;
    case "saveTx": {
      readModal();
      if (!M.amt) { toast("금액을 입력해 주세요"); return; }
      const old = M.id ? D.tx[M.id] : null;
      const rec = { id: M.id || uid(), ts: M.ts || Date.now(), type: M.type === "in" ? "in" : "out", cat: M.cat, amt: M.amt, d: M.d, memo: M.memo, method: M.method, sample: !!(old && old.sample), deleted:false, ...(M.fixedId?{fixedId:M.fixedId}:{}) };
      if (rec.type === "out") S.lastMethod = rec.method;
      if (!old) S.lastDate = { d: rec.d, at: Date.now() };
      if (M.type === "save") S.lastSaveSrc = rec.method === POOL ? "pool" : "pay";
      const targetMonth = rec.d.slice(0,7), inbox = M.inbox;
      M = null; renderModal(); putTx([rec]); if (inbox) payMark(inbox, rec.id);
      toast(targetMonth===S.month ? "저장했어요" : `${Number(targetMonth.slice(5))}월 장부에 저장했어요`);
      break;
    }
    case "delTx": { const id = M.id; M = null; renderModal(); removeTx([id]); toast("삭제했어요"); break; }
    case "applyFixed": {
      const [y,m] = S.month.split("-"), last = new Date(+y, +m, 0).getDate();
      const pend = S.settings.fixed.filter(f => !S.monthDoc.tx.some(x => x.fixedId === f.id));
      putTx(pend.map(f => ({ id:uid(), ts:Date.now(), type:"out", cat:f.cat, amt:f.amount, d:`${y}-${m}-${pad(Math.min(f.day,last))}`, memo:f.name, method: f.src === "pool" ? POOL : "계좌이체", fixedId:f.id, sample:false, deleted:false })));
      toast(`고정비 ${pend.length}건을 기록했어요`); break;
    }
    case "addIncome": {
      const name = $("#ic-name").value.trim().slice(0,40), amount = parseAmt($("#ic-amt").value), day = Math.min(31, Math.max(1, parseAmt($("#ic-day").value) || 1));
      if (!name || !amount) { toast("항목 이름과 금액을 입력해 주세요"); return; }
      (S.settings.incomes = incomes()).push({ id:"inc_"+uid(), name, amount, day, cat: $("#ic-cat").value });
      syncIncomeFromList(); render(); toast(`월 실수령액이 ${won(incomeSum())}으로 맞춰졌어요`); await saveSettings(); break;
    }
    case "delIncome": {
      const x = incomes().find(i => i.id === d.id); if (!x || !confirm(`'${x.name}'을 수입 목록에서 지울까요?\n이미 기록된 내역은 그대로 남아요.`)) break;
      S.settings.incomes = incomes().filter(i => i.id !== d.id); syncIncomeFromList(); render(); await saveSettings(); break;
    }
    case "applyIncome": {
      const [y,m] = S.month.split("-"), last = new Date(+y, +m, 0).getDate(), pend = incomePending();
      putTx(pend.map(x => ({ id:uid(), ts:Date.now(), type:"in", cat:x.cat, amt:x.amount, d:`${y}-${m}-${pad(Math.min(x.day,last))}`, memo:x.name, method:"계좌이체", fixedId:x.id, sample:false, deleted:false })));
      toast(`수입 ${pend.length}건을 기록했어요`); break;
    }
    case "addFixed": {
      const name = $("#fx-name").value.trim().slice(0,40), amount = parseAmt($("#fx-amt").value), day = Math.min(31, Math.max(1, parseAmt($("#fx-day").value) || 1));
      if (!name || !amount) { toast("항목 이름과 금액을 입력해 주세요"); return; }
      S.settings.fixed.push({ id:uid(), name, amount, day, cat: $("#fx-cat").value, ...($("#fx-src").value === "pool" ? { src:"pool" } : {}) }); render(); await saveSettings(); break;
    }
    case "autoBudget": {
      const wants = plan().wants; if (!wants) { toast("먼저 월 실수령액을 입력해 주세요"); return; }
      const had = catSum(); syncCats(wants);
      render(); toast(had ? "지금 비율 그대로 생활비에 맞췄어요" : "생활비 예산을 나눴어요. 칸을 눌러 조정할 수 있어요"); await saveSettings(); break;
    }
    case "addGoal": {
      const name = $("#g-name").value.trim().slice(0,40), target = parseAmt($("#g-target").value), monthly = parseAmt($("#g-monthly").value);
      if (!name || !target) { toast("목표 이름과 금액을 입력해 주세요"); return; }
      S.settings.goals.push({ id:uid(), name, target, saved:0, monthly }); render(); await saveSettings(); break;
    }
    case "addCard": {
      const name = $("#card-name").value.trim().slice(0,24);
      if (!name) { toast("카드 이름을 입력해 주세요"); return; }
      if (methods().includes(name)) { toast("같은 이름이 이미 있어요"); return; }
      S.settings.cards.push({ id:"card_"+uid(), name, kind: $("#card-kind").value, limit: parseAmt($("#card-limit").value) });
      render(); toast(`'${name}'을 추가했어요`); await saveSettings(); break;
    }
    case "addCat": {
      const name = $("#cat-name").value.trim().slice(0,20); if (!name) return;
      S.settings.cats.push({ id:"c_"+uid(), name, group: $("#cat-group").value, budget:0 }); render(); toast(`'${name}' 카테고리를 추가했어요`); await saveSettings(); break;
    }
    case "obStart": {
      S.settings = defaultSettings(); S.settings.income = parseAmt($("#ob-inc").value); S.settings.payday = Number($("#ob-pay").value);
      S.view = "plan"; render(); await saveSettings(); break;
    }
    case "loadSample": {
      const { st, tx } = sampleData(); S.settings = st; await saveSettings(); putTx(tx); break;
    }
    case "clearSample": {
      const inc = S.settings.income; S.settings = defaultSettings(); S.settings.income = inc;
      await saveSettings(); removeTx(Object.values(D.tx).filter(x => x.sample && !x.deleted).map(x => x.id));
      toast("예시를 지웠어요. 첫 기록을 남겨보세요"); break;
    }
    case "reset": S.confirmReset = true; render(); break;
    case "resetNo": S.confirmReset = false; render(); break;
    case "resetYes": {
      S.confirmReset = false;
      const ids = Object.values(D.tx).filter(x => !x.deleted).map(x => x.id);
      S.settings = null; D.queue.settings = false;
      if (sb && D.user) { try { await sb.from("settings").delete().eq("user_id", D.user.id); } catch(e) {} }
      removeTx(ids); render(); break;
    }
    case "logout": await signOut(); break;
    case "goLogin": S.authView = "signin"; render(); break;
    case "useLocal": D.mode = "local"; S.authView = null; persist(); render(); break;
    case "authToggle": S.authView = S.authView === "signup" ? "signin" : "signup"; S.authErr = ""; render(); break;
    case "authSubmit": {
      const email = $("#au-email").value.trim(), pw = $("#au-pw").value;
      if (!email || pw.length < 6) { S.authErr = "이메일과 6자 이상 비밀번호를 입력해 주세요."; render(); return; }
      b.disabled = true; S.authErr = "";
      try {
        if (S.authView === "signup") {
          const { data, error } = await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
          if (error) throw error;
          if (!data.session) { S.authView = "signin"; S.authErr = ""; render(); toast("확인 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인하세요"); return; }
        } else {
          const { error } = await sb.auth.signInWithPassword({ email, password: pw }); if (error) throw error;
        }
      } catch (err) {
        const m = String(err.message || "");
        S.authErr = /Invalid login/i.test(m) ? "이메일 또는 비밀번호가 맞지 않아요." : /not confirmed/i.test(m) ? "메일함에서 가입 확인 링크를 먼저 눌러 주세요." : /already registered/i.test(m) ? "이미 가입된 이메일이에요. 로그인해 주세요." : "로그인하지 못했어요: " + m;
        render();
      }
      break;
    }
    case "payKey": payNewKey(); break;
    case "payCopyUrl": payCopy(PAY_URL, "주소를 복사했어요"); break;
    case "payCopyKey": payCopy(LS.get("payKey", ""), "키를 복사했어요"); break;
    case "payOff": payOff(); break;
    case "payTry": payTry(); break;
    case "payReload": payLoad(true); break;
    case "pushOn": pushEnable(); break;
    case "pushOff": await pushDisable(); toast("이 기기의 알림을 껐어요"); render(); break;
    case "pushTest": try { const r = await payCall({ op:"push_test" }); toast(r.sent ? "시험 알림을 보냈어요" : "보낼 기기가 없어요. 껐다가 다시 켜 주세요"); } catch (e) { toast(e.message); } break;
    case "trSave": transitSave(true); break;
    case "trOff": if (confirm("티머니 기록을 끌까요?\n끄면 카드로 한 충전을 다시 지출로 적어요. 단축어의 지갑 자동화도 꺼 주세요.")) transitSave(false); break;
    case "syncNow": pull(); flush(); break;
    case "exportCsv": {
      const rows = [["날짜","구분","카테고리","금액","결제수단","메모"]].concat([...S.monthDoc.tx].sort((a,b)=>a.d.localeCompare(b.d)).map(x=>[x.d, x.type==="in"?"수입":GROUP_LABEL[catById(x.cat).group], catById(x.cat).name, x.amt, x.method||"", x.memo||""]));
      const csv = "﻿" + rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(",")).join("\r\n");
      const name = `가계부_${S.month}.csv`, file = new File([csv], name, { type:"text/csv" });
      try {
        if (navigator.canShare && navigator.canShare({ files:[file] }) && matchMedia("(pointer:coarse)").matches) { await navigator.share({ files:[file], title:name }); }
        else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
      } catch (err) { if (err.name !== "AbortError") toast("파일을 저장하지 못했어요"); }
      break;
    }
  }
});
let budgetTimer = null, incTimer = null, splitTimer = null;
function setSplit(k, v, final){
  const sp = S.settings.split || (S.settings.split = { needs:50, wants:30, save:20 });
  if (S.splitBase === undefined) S.splitBase = plan().wants;
  v = Math.max(0, Math.min(100, Number(v) || 0));
  const other = k === "save" ? "wants" : "save", fixedK = ["needs","wants","save"].find(x => x !== k && x !== other);
  sp[k] = Math.min(v, 100 - sp[fixedK]); sp[other] = Math.max(0, 100 - sp[fixedK] - sp[k]);
  const inc = S.settings.income || 0;
  // 화면 숫자만 바로 갱신 (입력 중 포커스 유지), 저장은 잠깐 뒤에
  ["needs","wants","save"].forEach(x => {
    document.querySelectorAll(`[data-split="${x}"]`).forEach(el => { if (el !== document.activeElement || final) el.value = el.type === "range" ? sp[x] : fp(sp[x]); });
    document.querySelectorAll(`[data-splitamt="${x}"]`).forEach(el => { if (el !== document.activeElement || final) el.value = fmtInput(Math.round(inc * sp[x] / 100)) || "0"; });
  });
  if (final) { followWants(S.splitBase); S.splitBase = undefined; }
  clearTimeout(splitTimer); splitTimer = setTimeout(() => { saveSettings(); if (final) render(); }, final ? 0 : 400);
}
// 실수령액: 입력하는 즉시 저장 (아이폰에서 칸을 벗어나지 않고 앱을 닫아도 남도록)
// 직접 정하기: 실수령액이 바뀌어도 고정비·생활비 '금액'은 그대로, 남는 돈은 저축으로
function applyIncome(v){
  const st = S.settings, old = st.income || 0;
  if (v === old) return;
  const oldWants = plan().wants;
  if (st.preset === "custom" && st.split && old && v) {
    const sp = st.split, needs = Math.min(v, old * sp.needs / 100), wants = Math.min(v - needs, old * sp.wants / 100);
    sp.needs = needs / v * 100; sp.wants = wants / v * 100; sp.save = Math.max(0, 100 - sp.needs - sp.wants);
  }
  st.income = v;
  followWants(oldWants);
}
function setIncome(v, final){
  const old = S.incBase !== undefined ? S.incBase : (S.settings.income || 0);
  if (v !== (S.settings.income || 0)) { applyIncome(v); saveSettings(); }
  if (!final) return;
  render();
  // 이번 달 급여 기록이 예전 실수령액과 같다면 같이 바꿀지 물어봐요
  const sal = old && v && v !== old ? S.monthDoc.tx.filter(x => x.type === "in" && x.cat === "salary" && x.amt === old) : [];
  if (sal.length && confirm(`이번 달 급여 기록(${won(old)})도 ${won(v)}으로 바꿀까요?\n홈 화면의 '수입'은 실제 기록을 더해서 보여 줘요.`)) {
    putTx(sal.map(x => ({ ...x, amt: v, ts: x.ts || Date.now() })));
    toast("급여 기록도 바꿨어요");
  }
  S.incBase = undefined;
}
document.addEventListener("input", e => {
  const el = e.target;
  if (el.id === "aiInput") { el.style.height = "auto"; el.style.height = Math.min(160, el.scrollHeight) + "px"; return; }
  if (el.id === "bookQ") { S.bookQ = el.value; const pos = el.selectionStart; render(); const n = $("#bookQ"); n.focus(); n.setSelectionRange(pos,pos); return; }
  if (el.matches(".num[inputmode=numeric]") && el.id !== "m-amt" || el.id === "m-amt" || el.id === "ob-inc") { const v = fmtInput(el.value); if (v !== el.value) el.value = v; }
  if (el.classList.contains("calc-in") && el.tagName === "INPUT" && el.type !== "checkbox") onCalcInput(false);
  if (el.dataset && el.dataset.split) { setSplit(el.dataset.split, el.value, false); return; }
  if (el.dataset && el.dataset.splitamt) { const inc = S.settings.income || 0; if (!inc) return; const v = fmtInput(el.value); if (v !== el.value) el.value = v; setSplit(el.dataset.splitamt, parseAmt(el.value) / inc * 100, false); return; }
  if (el.id === "inc") { if (S.incBase === undefined) S.incBase = S.settings.income || 0; clearTimeout(incTimer); const v = parseAmt(el.value); incTimer = setTimeout(() => { applyIncome(v); saveSettings(); }, 500); }
});
document.addEventListener("change", async e => {
  const el = e.target;
  if (el.id === "inc") { clearTimeout(incTimer); setIncome(parseAmt(el.value), true); }
  if (el.dataset && el.dataset.split) { setSplit(el.dataset.split, el.value, true); return; }
  if (el.dataset && el.dataset.splitamt) { const inc = S.settings.income || 0; if (!inc) { toast("먼저 월 실수령액을 입력해 주세요"); el.value = ""; return; } setSplit(el.dataset.splitamt, parseAmt(el.value) / inc * 100, true); return; }
  if (el.classList.contains("budget-in")) { const c = S.settings.cats.find(x=>x.id===el.dataset.cat); if (c) { c.budget = parseAmt(el.value); S.settings.catsSynced = false; clearTimeout(budgetTimer); budgetTimer = setTimeout(async()=>{ render(); await saveSettings(); }, 300); } }
  if (el.classList.contains("card-limit")) { const c = S.settings.cards.find(x=>x.id===el.dataset.card); if (c) { c.limit = parseAmt(el.value); await saveSettings(); } }
  if (el.classList.contains("calc-in") && (el.tagName === "SELECT" || el.type === "checkbox")) { onCalcInput(true); return; }
  if (el.id === "imp-file") { const f = el.files && el.files[0]; el.value = ""; handleImportFile(f); return; }
  if (el.id === "wk-repeat") { WK.repeat = el.checked; repeatExisting(el.checked); return; }
  if (el.dataset.wkset) { const s = allShifts().find(x => x.id === el.dataset.wkset); if (s) { s[el.dataset.k] = el.dataset.k === "brk" ? Math.max(0, parseInt(el.value) || 0) : el.value; render(); renderWorkModal(); saveSettings(); } return; }
  if (el.dataset.wkweek) { const w = work(); if (el.checked) delete w.noWeekly[el.dataset.wkweek]; else w.noWeekly[el.dataset.wkweek] = true; render(); saveSettings(); return; }
  if (el.id === "imp-method") { IMP.method = el.value; return; }
  if (el.id === "imp-shot") { const fs = el.files ? [...el.files] : []; el.value = ""; addShots(fs); return; }
  if (el.dataset.loansel !== undefined) { const l = IMP.loans[Number(el.dataset.loansel)]; if (l) l.sel = el.checked; render(); return; }
  if (el.dataset.inssel !== undefined) { const x = IMP.ins[Number(el.dataset.inssel)]; if (x) x.sel = el.checked; render(); return; }
  if (el.classList.contains("imp-map")) { IMP.map[el.dataset.key] = Number(el.value); buildItems(); IMP.err = IMP.items.length ? "" : IMP.err; render(); return; }
  if (el.dataset.impcat !== undefined) { const it = IMP.items[Number(el.dataset.impcat)]; if (it) it.cat = el.value || null; render(); return; }
  if (el.dataset.impsel !== undefined) { const it = IMP.items[Number(el.dataset.impsel)]; if (it) it.sel = el.checked; render(); return; }
  if (el.id === "set-pay") { S.settings.payday = Number(el.value); await saveSettings(); }
});
document.addEventListener("keydown", e => {
  if (e.target.id === "aiInput" && e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); const b = document.querySelector('[data-act="aiSend"]'); if (b) b.click(); return; }
  if (e.key === "Escape" && M) { M = null; renderModal(); }
  else if (e.key === "Escape" && WK.modal) { WK.modal = null; renderWorkModal(); }
  if (e.key === "Enter" && M && e.target.closest(".box") && e.target.tagName === "INPUT") { e.preventDefault(); $('[data-act="saveTx"]').click(); }
});
$("#fab").addEventListener("click", () => openModal());

// ---------- render ----------
function viewAuth(){
  const up = S.authView === "signup";
  return `<div class="auth"><div class="sheet">
    <img class="logo" src="icons/icon-192.png" alt="">
    <div><h1>${up ? "계정 만들기" : "Money📖"}</h1><p class="note" style="margin:4px 0 0">${up ? "같은 계정으로 로그인하면 아이폰과 Mac에서 같은 장부를 써요." : "로그인하면 아이폰과 Mac의 기록이 자동으로 맞춰져요."}</p></div>
    <form id="authForm" class="grid" onsubmit="return false">
      <div class="field"><label class="label" for="au-email">이메일</label><input id="au-email" type="email" autocomplete="email" inputmode="email" autocapitalize="off"></div>
      <div class="field"><label class="label" for="au-pw">비밀번호 (6자 이상)</label><input id="au-pw" type="password" autocomplete="${up?"new-password":"current-password"}"></div>
      ${S.authErr ? `<p class="err">${esc(S.authErr)}</p>` : ""}
      <button class="btn primary" data-act="authSubmit" type="submit">${up ? "가입하기" : "로그인"}</button>
    </form>
    <button class="btn" data-act="authToggle">${up ? "이미 계정이 있어요 · 로그인" : "처음이에요 · 계정 만들기"}</button>
    <button class="btn sm" data-act="useLocal" style="justify-self:start">로그인 없이 이 기기에서만 쓰기</button>
  </div></div>`;
}
let renderPending = false;
// 버튼을 누르는 중(손가락·마우스가 눌린 상태)에는 화면을 다시 그리지 않아요.
// 다시 그리면 누르던 버튼이 새 버튼으로 바뀌어서 클릭이 씹혀요(동기화 직후 '추가'·'저장'이 안 눌리던 원인).
const PTR = { down: false, pending: false };
document.addEventListener("pointerdown", () => { PTR.down = true; PTR.t = Date.now(); }, true);
const ptrUp = () => { if (!PTR.down) return; PTR.down = false; if (PTR.pending) { PTR.pending = false; setTimeout(render, 0); } };
document.addEventListener("pointerup", ptrUp, true);
document.addEventListener("pointercancel", ptrUp, true);
window.addEventListener("blur", ptrUp);
function softRender(){ // remote updates: don't yank focus from a field being typed in
  const a = document.activeElement;
  if (a && a.closest && a.closest("#main") && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) { renderPending = true; return; }
  render();
}
document.addEventListener("focusout", () => { if (renderPending) setTimeout(() => { const a = document.activeElement; if (!(a && a.closest && a.closest("#main") && /^(INPUT|SELECT)$/.test(a.tagName))) { renderPending = false; render(); } }, 0); });
function render(){
  if (PTR.down && Date.now() - PTR.t < 3000) { PTR.pending = true; return; } // 3초 넘게 눌린 채면(놓침) 그냥 그려요
  const needAuth = sb && !D.user && D.mode !== "local";
  $(".app").hidden = !!needAuth;
  $("#authRoot").innerHTML = needAuth && S.loaded ? viewAuth() : "";
  if (needAuth) { $("#fab").hidden = true; return; }
  S.monthDoc = { tx: monthTx(S.month) };
  const [y,m] = S.month.split("-").map(Number); S.prevDoc = { tx: monthTx(ymKey(new Date(y, m-2, 1))) };
  renderNav();
  $("#fab").hidden = !S.settings || !S.loaded || (S.view === "tools" && !!S.calc) || S.view === "ai" || S.view === "import" || S.view === "work" || S.view === "pay";
  if (!S.loaded) { $("#main").innerHTML = `<div class="empty"><strong>장부를 여는 중…</strong></div>`; return; }
  if (!S.settings) { $("#main").innerHTML = viewOnboard(); document.querySelectorAll(".rail .navbtn,.tabbar .navbtn,.rail .add").forEach(n=>n.disabled=true); paintStatus(); return; }
  const V = { home:viewHome, book:viewBook, plan:viewPlan, goal:viewGoal, asset:viewAsset, tools:viewTools, ai:viewAI, import:viewImport, work:viewWork, report:viewReport, pay:viewPay, settings:viewSettings };
  $("#main").innerHTML = (V[S.view] || viewHome)();
  document.documentElement.style.setProperty("--gear", matchMedia("(max-width:860px)").matches ? "inline-block" : "none");
  paintStatus();
}
matchMedia("(max-width:860px)").addEventListener?.("change", render);
function subscribeMonth(){ render(); }

// ---------- boot ----------
function boot(){
  loadLocal(); S.loaded = true; render();
  if (!sb || D.mode === "local") { WK.synced = true; setTimeout(() => syncWorkPay(false), 0); }
  window.addEventListener("online", () => { paintStatus(); flush(); pull(); });
  window.addEventListener("offline", paintStatus);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { pull(); flush(); payLoad(); } });
  setInterval(() => { if (document.visibilityState === "visible") pull(); }, 60000);
  if (sb) {
    sb.auth.onAuthStateChange((ev, session) => {
      // run outside the auth callback (supabase-js deadlocks if we await its calls in here)
      setTimeout(() => { if (session && session.user) onLogin(session.user); else if (ev === "SIGNED_OUT") { D.user = null; render(); } }, 0);
    });
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // when a new version takes over, reload once so the new screens show right away
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded && !M) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.addEventListener("message", e => { if (e.data?.type === "open") { openLink = e.data.search; openFromPush(); } });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
    }).catch(() => {});
  }
}
// ---------- 결제 자동 기록 (아이폰 단축어 → supabase/functions/pay) ----------
const PAY_URL = (CFG.supabaseUrl || "") + "/functions/v1/pay";
const PAY = { tab:"push", st:null, rows:[], busy:false, err:"", text:"", res:null, transit:null, pushOn:false };
const PAY_ST = { saved:["기록했어요","ok"], cancelled:["취소 반영","ok"], charged:["충전","ok"], dup:["중복","mut"], check:["확인 필요","near"], ignored:["기록 안 함","mut"], new:["처리 중","mut"] };
const payCheckN = () => PAY.rows.filter(x => x.status === "check").length;
async function payCall(body){
  const { data } = await sb.auth.getSession();
  const r = await fetch(PAY_URL, { method:"POST", headers:{ "Content-Type":"application/json", apikey:CFG.supabaseAnonKey, Authorization:"Bearer " + (data.session?.access_token || "") }, body:JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "서버에 연결하지 못했어요"); return j;
}
async function payLoad(say){
  if (!sb || !D.user || !navigator.onLine) return;
  try {
    const [st, q, t] = await Promise.all([payCall({ op:"status" }), sb.from("pay_inbox").select("*").order("id", { ascending:false }).limit(40), sb.from("pay_transit").select("*").maybeSingle()]);
    if (q.error || t.error) throw q.error || t.error;
    const before = JSON.stringify([PAY.st, PAY.rows, PAY.transit]); PAY.st = st; PAY.transit = t.data || null; PAY.rows = q.data || []; PAY.err = "";
    if (!st.has) LS.set("payKey", "");
    if (before !== JSON.stringify([PAY.st, PAY.rows, PAY.transit]) || say) softRender();
    if (say) toast("새로 불러왔어요");
  } catch (e) { PAY.err = e.message || "불러오지 못했어요"; if (S.view === "pay") softRender(); }
}
async function payNewKey(){
  if (PAY.busy) return;
  if (PAY.st?.has && !confirm("새 키를 만들까요?\n전에 만든 단축어에는 새 키를 다시 넣어야 해요.")) return;
  PAY.busy = true; render();
  try { const j = await payCall({ op:"key_new" }); LS.set("payKey", j.key); PAY.st = { has:true, last_used:null }; toast("키를 만들었어요"); }
  catch (e) { toast(e.message); }
  PAY.busy = false; render();
}
async function payOff(){
  if (!confirm("결제 자동 기록을 끊을까요?\n이미 기록한 내역은 그대로 남아요.")) return;
  try { await payCall({ op:"key_del" }); LS.set("payKey", ""); PAY.st = { has:false }; toast("연결을 끊었어요. 단축어 앱의 자동화도 지워 주세요"); render(); } catch (e) { toast(e.message); }
}
async function payCopy(v, msg){
  if (!v) return;
  try { await navigator.clipboard.writeText(v); toast(msg); } catch (e) { toast("복사하지 못했어요. 길게 눌러 복사해 주세요"); }
}
async function payTry(){
  PAY.text = $("#payText").value; if (!PAY.text.trim()) { toast("결제 글을 붙여넣어 주세요"); return; }
  try { PAY.res = await payCall({ op:"test", text:PAY.text }); } catch (e) { PAY.res = null; toast(e.message); }
  document.activeElement?.blur?.(); render();
}
function payToModal(x){
  if (!x) return;
  const type = /입금|들어왔|받았/.test(x.raw) && !/취소|환불/.test(x.raw) ? "in" : "out", cat = MBImport.categorize(x.merchant, type, learnedMap());
  openModal({ id:null, type, cat: cat || (type === "in" ? "inc_etc" : "etc"), amt:Number(x.amt) || 0, d:x.d || today(), memo:x.merchant || "", method:x.method || S.lastMethod || methods()[0], inbox:x.id });
}
async function payMark(id, txId){
  const x = PAY.rows.find(r => r.id === id); if (x) Object.assign(x, { status:"saved", why:"직접 확인해서 기록했어요", tx_id:txId }); render();
  await sb.from("pay_inbox").update({ status:"saved", why:"직접 확인해서 기록했어요", tx_id:txId }).eq("id", id);
}
async function payRemove(id){
  const { error } = await sb.from("pay_inbox").delete().eq("id", id); if (error) { toast("지우지 못했어요"); return; }
  PAY.rows = PAY.rows.filter(x => String(x.id) !== String(id)); render();
}
// ---------- 기록 알림 (웹 푸시) ----------
const VAPID_PUB = "BNPzJQvyLIXhNSgXdgIXIO0ikxrmkNyQ8J6PI_kW4MDafpnfcq5pFqYE6g53VbsQED4siqOXeWdXE0Ya9jo1-KY";
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isHomeApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushOK = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
async function pushSub(){ if (!pushOK()) return null; const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; }
async function pushSave(sub){
  const j = sub.toJSON();
  const { error } = await sb.from("pay_push_subs").upsert({ user_id:D.user.id, endpoint:j.endpoint, p256dh:j.keys.p256dh, auth:j.keys.auth }, { onConflict:"endpoint" });
  if (error) throw error;
}
async function pushCheck(){   // 켜 둔 기기인지 확인하고, 주소가 바뀌었으면 다시 저장
  if (!sb || !D.user) return;
  try { const sub = Notification.permission === "granted" ? await pushSub() : null; const on = !!sub && LS.get("payPush", false); if (on) await pushSave(sub); if (on !== PAY.pushOn) { PAY.pushOn = on; softRender(); } } catch (e) { /* 다음에 다시 */ }
}
async function pushEnable(){
  if (isIOS() && !isHomeApp()) { toast("홈 화면에 추가한 MONEY에서 켜 주세요"); return; }
  if (!pushOK()) { toast("이 브라우저는 알림을 지원하지 않아요"); return; }
  if (await Notification.requestPermission() !== "granted") { toast("설정 → 알림 → Money에서 허용해 주세요"); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    const p = "=".repeat((4 - VAPID_PUB.length % 4) % 4), raw = Uint8Array.from([...atob((VAPID_PUB + p).replace(/-/g, "+").replace(/_/g, "/"))].map(c => c.charCodeAt(0)));
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:raw });
    await pushSave(sub); LS.set("payPush", true); PAY.pushOn = true; render();
    const r = await payCall({ op:"push_test" }); toast(r.sent ? "시험 알림을 보냈어요" : "켰지만 시험 알림을 못 보냈어요");
  } catch (e) { toast("알림을 켜지 못했어요: " + (e.message || e)); }
}
async function pushDisable(){
  try { const sub = await pushSub(); if (sub) { await sb.from("pay_push_subs").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); } } catch (e) { /* 무시 */ }
  LS.set("payPush", false); PAY.pushOn = false;
}
// 알림을 눌러 열었을 때: 그 기록을 바로 고치거나 지울 수 있게 띄워요
let openLink = location.search;
async function openFromPush(){
  const q = new URLSearchParams(openLink || ""); if (!q.get("tx") && q.get("v") !== "pay") { openLink = ""; return; }
  if (!sb || !D.user) return;
  openLink = ""; if (location.search) history.replaceState(null, "", location.pathname);
  if (q.get("v") === "pay") { S.view = "pay"; payLoad(); render(); window.scrollTo(0, 0); return; }
  const id = q.get("tx"); let x = D.tx[id];
  if (!x) { const { data } = await sb.from("transactions").select("*").eq("id", id).maybeSingle(); if (data) { mergeRow(data); persist(); softRender(); x = D.tx[id]; } }
  if (!x || x.deleted) { toast("이미 지운 기록이에요"); return; }
  openModal({ ...x, type: x.type === "in" ? "in" : (catById(x.cat).group === "save" ? "save" : "out") });
}
function pushPanel(){
  const on = PAY.pushOn, need = isIOS() && !isHomeApp();
  return `<section class="sheet grid"><h2>기록 알림 <small>${on ? "켜짐" : ""}</small></h2>
    <p class="note" style="margin:0">${on ? "결제가 적히면 금액과 남은 예산을 바로 알려줘요. 알림을 누르면 그 기록을 고치거나 지울 수 있어요." : need ? "아이폰은 Safari의 공유 → '홈 화면에 추가'로 만든 MONEY에서만 알림을 받을 수 있어요." : "결제가 적히면 '스타벅스 −5,500원'처럼 바로 알려줘요."}</p>
    <div class="row">${on ? `<button class="btn" data-act="pushTest">시험 알림</button><button class="btn danger" data-act="pushOff">끄기</button>` : `<button class="btn primary" data-act="pushOn" ${need ? "disabled" : ""}>알림 켜기</button>`}</div></section>`;
}
// ---------- 티머니 잔액 ----------
const TR_HOW = { real:"알림에 적힌 잔액", calc:"요금을 빼서 계산한 잔액", manual:"직접 넣은 잔액" };
function transitCard(home){
  const t = PAY.transit; if (!t || !t.active) return "";
  const has = t.balance !== null && t.balance !== undefined, low = has && Number(t.balance) < Number(t.low);
  const at = new Date(t.updated_at).toLocaleString("ko-KR", { month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit" });
  const spent = S.monthDoc.tx.filter(x => x.type === "out" && /티머니|t-?money/i.test(x.method || "")).reduce((a, x) => a + x.amt, 0);
  const inner = `<span class="tr-top"><b>티머니 잔액</b>${low ? `<span class="paybadge near">충전 필요</span>` : ""}</span><span class="tr-bal num">${has ? won(Number(t.balance)) : "아직 몰라요"}</span><span class="note">${has ? `${at} · ${TR_HOW[t.how] || ""}` : "한 번 타거나 잔액을 넣으면 보여요"}${spent ? ` · ${Number(S.month.slice(5))}월에 ${won(spent)} 썼어요` : ""}</span>`;
  return home ? `<button class="sheet trcard" data-nav="pay">${inner}</button>` : `<div class="trcard">${inner}</div>`;
}
async function transitSave(on){
  if (!sb || !D.user) return;
  const old = PAY.transit || {}, bv = $("#trBal")?.value.trim() || "", lv = $("#trLow")?.value.trim() || "";
  const row = { user_id:D.user.id, active:on, low: lv ? parseAmt(lv) : Number(old.low ?? 3000) };
  if (on && bv) { const n = parseAmt(bv); if (n !== Number(old.balance)) Object.assign(row, { balance:n, how:"manual", updated_at:new Date().toISOString() }); }
  const { data, error } = await sb.from("pay_transit").upsert(row).select().single();
  if (error) { toast("저장하지 못했어요. 다시 해 주세요"); return; }
  document.activeElement?.blur?.(); PAY.transit = data; toast(on ? "저장했어요" : "티머니 기록을 껐어요"); render();
}
function transitPanel(){
  const t = PAY.transit, on = !!t?.active;
  return `<section class="sheet grid" id="tmoney"><h2>티머니</h2>${transitCard(false)}
    <p class="note" style="margin:0">${on ? "탈 때마다 요금을 적고 잔액을 맞춰요. 카드로 충전한 돈은 두 번 세지 않게 지출에서 빼요." : "켜 두면 탈 때마다 요금을 적고 남은 잔액을 보여줘요. 지금 잔액을 넣고 시작하세요."}</p>
    <div class="grid g2"><div class="field"><label class="label" for="trBal">지금 잔액</label><input id="trBal" inputmode="numeric" placeholder="예: 8,450" value="${t && t.balance != null ? Number(t.balance).toLocaleString("ko-KR") : ""}"></div>
      <div class="field"><label class="label" for="trLow">이 금액보다 적으면 알려주기</label><input id="trLow" inputmode="numeric" value="${Number(t?.low ?? 3000).toLocaleString("ko-KR")}"></div></div>
    <div class="row"><button class="btn ${on ? "" : "primary"}" data-act="trSave">${on ? "저장" : "티머니 기록 켜기"}</button>${on ? `<button class="btn danger" data-act="trOff">끄기</button>` : ""}</div></section>`;
}
const PAY_OPEN = ["배민", "쿠팡이츠", "카카오T"];
const PAY_TRIG = {
  push: { name:"카드 앱", note:"iOS 27 이상 · 온라인 결제도 돼요", steps:[
    "아이폰 <b>단축어</b> 앱에서 <b>+ → 편집 → 자동화</b>를 눌러요.",
    "<b>알림</b>을 고르고, 쓰는 카드·은행·페이 앱을 골라요. 필터는 비워 두세요.",
    "'수신할 때' 옆의 <b>›</b>를 눌러 <b>자동화</b>가 켜져 있는지 봐요."],
    tip:"아이폰의 Face ID 잠금을 건 앱이나 미리보기를 끈 앱은 알림 내용이 넘어오지 않아요." },
  note: { name:"지갑", note:"iOS 27 이상 · 티머니와 Apple Pay 카드를 함께 받아요", steps:[
    "먼저 <b>설정 → 알림 → 지갑</b>에서 알림을 켜요. <b>지갑</b> 앱에서 티머니 카드의 <b>⋯</b>를 눌러 알림이 켜져 있는지도 봐요.",
    "<b>단축어</b> 앱에서 <b>+ → 편집 → 자동화 → 알림</b>을 고르고, 앱은 <b>지갑</b>만 골라요.",
    "'수신할 때' 옆의 <b>›</b>를 눌러 <b>자동화</b>를 켜요. 복제한 단축어는 꺼져 있으니 꼭 확인해요."],
    tip:"요금이 부제목에 따로 올 수 있어서 세 칸을 나눠 넣어요. 카드 앱용 자동화와는 따로 하나 더 만들어 주세요." },
  sms: { name:"문자", note:"iOS 26 이하에서도 돼요", steps:[
    "아이폰 <b>단축어</b> 앱을 열고 <b>자동화</b>에서 <b>+</b>를 눌러요.",
    "<b>메시지</b>를 고르고, <b>메시지 포함 내용</b>에 <b>승인</b>이라고 적어요.",
    "<b>즉시 실행</b>을 골라요. 그래야 매번 묻지 않아요."],
    tip:"체크카드 문자에 '승인'이 없고 '출금'만 있으면, 같은 자동화를 '출금'으로 하나 더 만들어요." },
  wallet: { name:"카드 댈 때", note:"지갑 알림으로 기록이 안 될 때만 쓰세요", steps:[
    "아이폰 <b>단축어</b> 앱에서 <b>+ → 편집 → 자동화</b>를 눌러요.",
    "<b>지갑</b>(또는 <b>거래</b>)을 고르고, 카드에서 <b>Apple Pay로 쓰는 카드</b>와 <b>티머니</b>를 모두 골라요. 카테고리는 <b>교통</b>까지 전부 켜요.",
    "'댈 때' 옆의 <b>›</b>를 눌러 <b>자동화</b>가 켜져 있는지 봐요."],
    tip:"먼저 지갑 단축어의 <b>자동화</b>가 켜져 있는지 봐요. 켰는데도 기록이 없으면 이 방법을 써 보세요. 그래도 안 되면 <b>설정 → 셀룰러</b>에서 <b>지갑</b>과 <b>단축어</b>가 켜져 있는지 봐요. 같은 결제가 두 번 와도 보통 한 번만 적어요." },
  open: { name:"배달·택시", note:"배민·쿠팡이츠·카카오T를 열면 이번 주에 몇 번 결제했는지, 오늘 얼마 쓸 수 있는지 알려줘요", steps:[
    "먼저 아래 <b>기록 알림</b>을 켜요. 알림은 MONEY가 보내요.",
    "아이폰 <b>단축어</b> 앱에서 <b>+ → 편집 → 자동화 → 앱</b>을 눌러요.",
    "<b>배달의민족</b> 하나만 고르고 <b>열릴 때</b>를 골라요. '닫힐 때'는 꺼 두세요.",
    "옆의 <b>›</b>를 눌러 <b>자동화</b>는 켜고 <b>알리기</b>는 꺼요."],
    done:"<b>▶</b>를 눌러 연결을 허용해요. MONEY 알림이 오면 끝이에요. 30초쯤 뒤에 앱을 직접 열어 확인해 보세요.",
    tip:"쿠팡이츠와 카카오T는 이 단축어를 복제해서 <b>앱</b>과 <code>app</code> 칸만 바꿔요. 복제한 단축어는 자동화가 꺼져 있으니 꼭 켜 주세요. 횟수는 여는 것이 아니라 결제가 가계부에 적힐 때 올라가요. 30초 안에 다시 열면 알리지 않아요." },
};
function viewPay(){
  const back = `<div class="top"><div><button class="back" data-nav="settings">‹ 설정</button><h1>결제 자동 기록</h1><div class="note">카드로 결제하면 가계부에 저절로 적혀요</div></div></div>`;
  if (!sb || !D.user) return `${back}<section class="sheet grid"><p class="note" style="margin:0">로그인해야 쓸 수 있어요. 아이폰 단축어가 내 계정으로 결제를 보내기 때문이에요.</p>${sb ? `<button class="btn primary" data-act="goLogin" style="justify-self:start">로그인하기</button>` : ""}</section>`;
  const st = PAY.st, key = LS.get("payKey", ""), T = PAY_TRIG[PAY.tab], last = PAY.rows[0];
  const when = v => new Date(v).toLocaleString("ko-KR", { month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit" });
  const f = (k, v) => `<tr><td><code>${k}</code></td><td>${v}</td></tr>`;
  const fields = PAY.tab === "open" ? f("key", "복사한 키") + f("app", `<b>${PAY_OPEN.join("</b>, <b>")}</b> 중 하나를 직접 적어요`)
    : PAY.tab === "wallet"
    ? f("key", "복사한 키") + f("amount", "단축어 입력 → 한 번 더 눌러 유형을 <b>거래</b>로 → <b>금액</b>") + f("merchant", "단축어 입력 → 한 번 더 눌러 유형을 <b>거래</b>로 → <b>판매자</b>") + f("card", "단축어 입력 → 한 번 더 눌러 유형을 <b>거래</b>로 → <b>카드 또는 패스</b>")
    : PAY.tab === "note" ? f("key", "복사한 키") + f("title", "단축어 입력 → 한 번 더 눌러 유형을 <b>알림</b>으로 → <b>제목</b>") + f("subtitle", "단축어 입력 → 한 번 더 눌러 유형을 <b>알림</b>으로 → <b>부제목</b>") + f("body", "단축어 입력 → 한 번 더 눌러 유형을 <b>알림</b>으로 → <b>본문</b>")
    : f("key", "복사한 키") + f("text", "<b>단축어 입력</b> (그대로)");
  const r = PAY.res;
  return `${back}
  <div class="grid">
    ${PAY.err ? `<p class="notice" style="margin:0">${esc(PAY.err)}</p>` : ""}
    <section class="sheet grid"><h2>1. 내 전용 키 <small>${st?.last_used ? `마지막으로 받은 때 ${when(st.last_used)}` : st?.has ? "아직 받은 결제가 없어요" : ""}</small></h2>
      ${st?.has ? (key ? `<div class="paycopy"><div><span class="label">주소</span><code>${esc(PAY_URL)}</code></div><button class="btn sm" data-act="payCopyUrl">복사</button></div>
        <div class="paycopy"><div><span class="label">키</span><code>${esc(key)}</code></div><button class="btn sm" data-act="payCopyKey">복사</button></div>
        <p class="note" style="margin:0">키가 있으면 누구나 내 가계부에 결제를 적을 수 있어요. 다른 사람에게 보여주지 마세요. 내역을 볼 수는 없어요.</p>`
        : `<p class="note" style="margin:0">키는 만든 기기에서만 보여요. 이 기기에서 연결하려면 새 키를 만들어 주세요.</p>`)
        : `<p class="note" style="margin:0">단축어가 내 가계부에만 적을 수 있게 해 주는 열쇠예요. 연결할 아이폰에서 만들어 주세요.</p>`}
      <div class="row"><button class="btn ${st?.has ? "" : "primary"}" data-act="payKey" ${PAY.busy || !st ? "disabled" : ""}>${st?.has ? "새 키 만들기" : "키 만들기"}</button>${st?.has ? `<button class="btn danger" data-act="payOff">연결 끊기</button>` : ""}</div>
    </section>
    <section class="sheet grid"><h2>2. 단축어 만들기 <small>처음 한 번만</small></h2>
      <div class="seg paytabs">${Object.entries(PAY_TRIG).map(([k, x]) => `<button data-paytab="${k}" aria-pressed="${PAY.tab === k}">${x.name}</button>`).join("")}</div>
      <p class="note" style="margin:0">${T.note}</p>
      <ol class="paysteps">${T.steps.map(x => `<li>${x}</li>`).join("")}
        <li>동작에서 <b>URL 콘텐츠 가져오기</b>를 찾아 넣고, URL에 위에서 복사한 <b>주소</b>를 붙여넣어요.</li>
        <li>그 동작을 펼쳐서 메소드는 <b>POST</b>, 본문 요청은 <b>JSON</b>으로 바꿔요.</li>
        <li><b>새로운 필드 추가 → 텍스트</b>로 아래 칸을 넣어요. 왼쪽 이름은 영어 소문자 그대로 적어요.
          <table class="payfields"><thead><tr><th>키 이름</th><th>넣을 것</th></tr></thead><tbody>${fields}</tbody></table></li>
        <li>${T.done || "<b>▶</b>를 한 번 눌러 연결을 허용해요. 아래에 '연결 성공'이 뜨면 끝이에요."}</li>
      </ol>
      <p class="note" style="margin:0">${T.tip}</p>
    </section>
    ${pushPanel()}
    ${transitPanel()}
    <section class="sheet grid"><h2>최근 받은 결제 <small><button class="btn sm" data-act="payReload">새로고침</button></small></h2>
      ${PAY.rows.length ? `<div class="payrows">${PAY.rows.map(x => { const [l, c] = PAY_ST[x.status] || [x.status, "mut"]; const can = ["check", "ignored"].includes(x.status) && !/^\(인증번호/.test(x.raw);
        return `<div class="payrow"><div class="payrow-top"><b>${esc(x.merchant || (x.amt > 0 ? "가맹점 없음" : "받은 글"))}</b>${x.amt > 0 ? `<span class="num">${won(x.amt)}</span>` : ""}<span class="paybadge ${c}">${l}</span></div>
          <div class="note">${when(x.at)}${x.method ? " · " + esc(x.method) : ""}${x.why ? " · " + esc(x.why) : ""}</div>
          ${(x.status !== "saved" || x.why) && x.raw ? `<div class="payraw">${esc(x.raw)}</div>` : ""}
          ${can ? `<div class="row"><button class="btn sm" data-payadd="${x.id}">직접 기록하기</button><button class="btn sm" data-paydel="${x.id}">지우기</button></div>` : ""}</div>`; }).join("")}</div>
        <p class="note" style="margin:0">받은 글은 30일 뒤에 지워져요. 인증번호가 든 글은 저장하지 않아요.</p>`
      : `<div class="empty"><strong>아직 받은 결제가 없어요</strong>단축어를 만든 뒤 결제하면 여기에 떠요. 안 뜨면 아직 연결되지 않은 거예요.</div>`}
    </section>
    <section class="sheet grid"><h2>내 카드 글 읽어 보기 <small>저장하지 않아요</small></h2>
      <p class="note" style="margin:0">전에 받은 결제 문자나 알림을 붙여넣으면 어떻게 읽는지 보여줘요.</p>
      <textarea id="payText" rows="4" placeholder="예: 신한카드(1234)승인 5,500원(일시불)12/31 09:10 스타벅스">${esc(PAY.text)}</textarea>
      <button class="btn" data-act="payTry" style="justify-self:start">읽어 보기</button>
      ${r ? `<div class="payrow"><div class="payrow-top"><b>${r.kind === "pay" ? "이렇게 기록돼요" : r.kind === "ride" ? "티머니 이용으로 기록돼요" : r.kind === "charge" ? "티머니 충전으로 읽었어요" : r.kind === "balance" ? "티머니 잔액만 읽었어요" : r.kind === "cancel" ? "취소로 읽었어요" : ["foreign", "unknown"].includes(r.kind) ? "직접 확인이 필요해요" : "기록하지 않아요"}</b></div><div class="note">${[r.amt ? won(r.amt) : "", r.merchant, r.cat ? catById(r.cat).name : "", r.method, r.balance != null ? "잔액 " + won(r.balance) : "", r.d, r.why === "otp" ? "인증번호예요" : r.why].filter(Boolean).map(esc).join(" · ")}</div></div>` : ""}
    </section>
    <section class="sheet"><h2>알아두세요</h2><ul class="paytips">
      <li>카드 이름에 카드사 이름을 넣어 두면(예: 신한 체크) 결제한 카드도 맞춰 적어요. <button class="linkbtn" data-nav="settings">내 카드 고치기</button></li>
      <li>결제가 취소되면 원래 기록을 지워요. 일부만 취소되면 확인 필요로 남겨요.</li>
      <li>입금·이체·카드값 출금은 적지 않아요. 월급이나 저축과 겹치지 않게 하려고요.</li>
      <li>아이폰이 알림을 가끔 건너뛸 수 있어요. 한 달에 한 번 카드 내역 불러오기로 맞춰 보면 정확해요.</li>
      <li>처음 보는 가게는 가게 이름만 AI에 보내 카테고리를 정해요. 직접 고치면 다음부터 그대로 따라가요.</li></ul></section>
  </div>`;
}

// ---------- 자산 ----------
// 자산(계좌) — 통장·예금·적금·청약·투자 계좌의 잔액과 만기를 한곳에서 봐요.
// 데이터는 S.settings.assets 에 저장돼 아이폰·Mac이 같이 맞춰져요.
const AS_KINDS = [
  ["bank", "입출금통장", "🏦"], ["parking", "파킹통장·CMA", "🅿️"], ["deposit", "예금", "🔒"], ["install", "적금", "🌱"],
  ["sub", "청약", "🏠"], ["invest", "ISA·투자", "📈"], ["pension", "연금", "🧓"], ["etc", "기타", "💼"],
];
const AS_ROLES = [
  ["emergency", "비상금", "언제든 꺼낼 수 있어야 하는 돈", "var(--warn)"],
  ["living", "생활비", "이번 달에 쓸 돈", "var(--accent)"],
  ["short", "단기 목표", "1~3년 안에 쓸 돈 (여행·이사·차)", "var(--in)"],
  ["long", "장기 자금", "3년 이상 묵힐 돈 (집·노후)", "var(--save)"],
];
const AS_TAX = 0.154; // 이자소득세 15.4% (일반과세 기준)
const asKind = k => AS_KINDS.find(x => x[0] === k) || AS_KINDS[7];
const asRole = k => AS_ROLES.find(x => x[0] === k) || AS_ROLES[1];
const assets = () => (S.settings.assets = S.settings.assets || []);
let AS = { edit: null }; // null | "new" | id

const monthsBetween = (a, b) => { if (!a || !b) return 0; const [y1, m1, d1] = a.split("-").map(Number), [y2, m2, d2] = b.split("-").map(Number); return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0)); };
const daysTo = d => d ? Math.round((new Date(d + "T00:00:00") - new Date(today() + "T00:00:00")) / 864e5) : null;

// 만기 예상(세후). 적금은 매달 같은 돈을 넣는 단리, 예금은 단리 기준의 대략치예요.
function asMaturity(a){
  const r = (a.rate || 0) / 100;
  if (a.kind === "install" && a.monthly && a.start && a.maturity) {
    const n = monthsBetween(a.start, a.maturity); if (!n) return null;
    const principal = a.monthly * n, interest = a.monthly * r * n * (n + 1) / 2 / 12;
    return { principal, interest: interest * (1 - AS_TAX), total: principal + interest * (1 - AS_TAX), n };
  }
  if (a.kind === "deposit" && a.bal && a.maturity) {
    const n = monthsBetween(a.start || today(), a.maturity) || 12, interest = a.bal * r * n / 12;
    return { principal: a.bal, interest: interest * (1 - AS_TAX), total: a.bal + interest * (1 - AS_TAX), n };
  }
  return null;
}

// Pulse(주식 앱) 포트폴리오 평가금액: 같은 계정 정보(user_metadata.market_pf_value)에서 읽어 '장기 자금'으로 보여 줘요
let pulseAt = 0;
function pulseAsset(){
  const m = D.user && D.user.user_metadata && D.user.user_metadata.market_pf_value;
  if (sb && D.user && Date.now() - pulseAt > 5 * 60e3) { pulseAt = Date.now(); sb.auth.getUser().then(({ data }) => { const n = data && data.user; if (!n) return; const old = JSON.stringify(m || null), nv = JSON.stringify((n.user_metadata || {}).market_pf_value || null); D.user = n; if (old !== nv) softRender(); }).catch(() => {}); }
  if (!m || !m.krw) return null;
  return { id: "pulse", auto: true, kind: "invest", role: "long", name: "Pulse 주식", bank: `${m.n || 0}종목 · 자동`, bal: m.krw, cost: m.cost || 0, at: m.at };
}
function asSummary(){
  const pa = pulseAsset(), L = pa ? [...assets(), pa] : assets(), total = L.reduce((s, a) => s + (a.bal || 0), 0);
  const byRole = Object.fromEntries(AS_ROLES.map(([k]) => [k, 0])); L.forEach(a => byRole[a.role || "living"] += a.bal || 0);
  const pl = plan(), monthNeed = pl.fixedSum + pl.wants, emerTarget = monthNeed * 3;
  const hist = S.settings.assetHist || {}, [y, m] = ymKey(new Date()).split("-").map(Number);
  const prevKey = ymKey(new Date(y, m - 2, 1)), prev = hist[prevKey];
  const soon = L.filter(a => a.maturity && daysTo(a.maturity) >= 0).sort((a, b) => a.maturity.localeCompare(b.maturity));
  const monthlyIn = L.reduce((s, a) => s + (a.monthly || 0), 0);
  return { L, total, byRole, monthNeed, emerTarget, prev, soon, monthlyIn };
}

function asCheck(sm){
  const out = [], { L, byRole, monthNeed, emerTarget } = sm;
  const emer = byRole.emergency, months = monthNeed ? emer / monthNeed : 0;
  out.push(emerTarget && emer >= emerTarget
    ? ["ok", "비상금 3개월치 확보", `비상금 ${won(emer)} · 약 ${months.toFixed(1)}개월치를 버틸 수 있어요. 6개월치(약 ${man(Math.round(monthNeed * 6 / 1e5) * 1e5)}원)까지 늘리면 더 든든해요.`]
    : ["todo", "비상금 3개월치 먼저 채우기", monthNeed ? `목표 ${won(emerTarget)} 중 ${won(emer)} (${pct(emerTarget ? emer / emerTarget : 0)}). 한 달 필요한 돈(고정비+생활비) 약 ${man(Math.round(monthNeed / 1e4) * 1e4)}원 × 3개월 기준이에요.` : "예산에서 실수령액과 고정비를 넣으면 목표 금액을 계산해요."]);
  const lockedEmer = L.filter(a => a.role === "emergency" && ["deposit", "install", "invest", "pension", "sub"].includes(a.kind));
  if (lockedEmer.length) out.push(["warn", "비상금은 바로 꺼낼 수 있는 곳에", `${lockedEmer.map(a => a.name).join(", ")}: 중도 해지하면 이자를 손해 보거나 값이 흔들릴 수 있어요. 비상금은 보통 파킹통장·CMA처럼 언제든 빼는 곳에 둬요.`]);
  else if (emer) out.push(["ok", "비상금은 바로 꺼낼 수 있는 곳에", "비상금이 입출금·파킹 계좌에 있어서 급할 때 바로 쓸 수 있어요."]);
  const idle = L.filter(a => a.kind === "bank").reduce((s, a) => s + (a.bal || 0), 0) - monthNeed;
  if (monthNeed && idle > 500000) out.push(["warn", "입출금통장에 머무는 돈", `한 달 쓸 돈보다 약 ${man(Math.round(idle / 1e5) * 1e5)}원이 더 있어요. 이자가 거의 없는 통장이라면 파킹통장·예금으로 옮기는 걸 생각해 볼 만해요.`]);
  const riskyShort = L.filter(a => a.role === "short" && a.kind === "invest");
  if (riskyShort.length) out.push(["warn", "1~3년 안에 쓸 돈은 원금 지키기", `${riskyShort.map(a => a.name).join(", ")}: 쓸 때 값이 떨어져 있을 수 있어요. 쓸 날이 정해진 돈은 보통 예금·적금처럼 원금이 지켜지는 곳에 둬요.`]);
  const due = sm.soon.filter(a => daysTo(a.maturity) <= 30);
  if (due.length) out.push(["todo", "만기 후 어디에 둘지 미리 정하기", due.map(a => `${a.name} ${dLabel(a.maturity)}`).join(" · ") + ". 만기된 돈이 입출금통장에서 놀지 않도록 다음 계획을 정해 두세요."]);
  if (byRole.long && !L.some(a => ["invest", "pension"].includes(a.kind))) out.push(["info", "장기 자금은 세금 혜택 계좌도 알아보기", "3년 이상 묵힐 돈이라면 ISA·연금저축처럼 세금 혜택이 있는 계좌가 있어요. 조건과 위험은 금융회사에서 꼭 확인하세요."]);
  if (!L.length) out.unshift(["info", "계좌부터 등록하기", "통장·적금·예금을 하나씩 등록하면 아래 점검이 자동으로 채워져요."]);
  return out;
}
const dLabel = d => { const n = daysTo(d); return n === 0 ? "오늘 만기" : n > 0 ? `D-${n}` : "만기 지남"; };

function asRow(a){
  if (a.auto) { const pl = a.bal - (a.cost || 0), r = a.cost ? pl / a.cost : 0;
    return `<div class="as-row"><span class="as-ic">📈</span><span class="as-t"><b>${esc(a.name)}</b> <span class="as-role" style="--c:var(--save)">장기 자금</span><span class="note">ISA·투자 · Pulse 포트폴리오에서 자동으로 가져와요${a.at ? ` · ${new Date(a.at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 기준` : ""}</span>
      ${a.cost ? `<span class="note">투자 원금 ${won(a.cost)} · 손익 <b class="${pl >= 0 ? "c-in" : "c-out"}">${pl >= 0 ? "+" : "−"}${won(Math.abs(pl))} (${(r * 100).toFixed(1)}%)</b></span>` : ""}</span>
      <span class="as-r"><b class="num">${won(a.bal)}</b><a class="btn sm" href="../market/#/pf">Pulse에서 보기</a></span></div>`; }
  const [, kn, ic] = asKind(a.kind), [, rn, , rc] = asRole(a.role), mt = asMaturity(a);
  const meta = [a.bank, a.rate ? `연 ${a.rate}%` : "", a.monthly ? `매달 ${man(a.monthly)}원` : "", a.maturity ? `만기 ${a.maturity.slice(2).replace(/-/g, ".")} (${dLabel(a.maturity)})` : ""].filter(Boolean).join(" · ");
  return `<div class="as-row">
    <span class="as-ic">${ic}</span>
    <span class="as-t"><b>${esc(a.name)}</b> <span class="as-role" style="--c:${rc}">${rn}</span><span class="note">${esc(kn)}${meta ? " · " + esc(meta) : ""}</span>
      ${mt ? `<span class="note">만기 예상 <b class="num">${won(mt.total)}</b> (세후 이자 ${won(mt.interest)})</span>` : ""}</span>
    <span class="as-r"><b class="num">${won(a.bal || 0)}</b>
      <span class="row" style="gap:4px;justify-content:flex-end"><input class="btn sm num as-bal" inputmode="numeric" data-asbal="${esc(a.id)}" placeholder="새 잔액" aria-label="${esc(a.name)} 새 잔액"><button class="btn sm" data-as="edit" data-id="${esc(a.id)}">수정</button></span></span>
  </div>`;
}

function asForm(){
  const a = AS.edit === "new" ? { kind: "parking", role: "emergency" } : assets().find(x => x.id === AS.edit) || {};
  const opt = (L, v) => L.map(x => `<option value="${x[0]}" ${x[0] === v ? "selected" : ""}>${x[1]}</option>`).join("");
  return `<section class="sheet" id="as-form"><h2>${AS.edit === "new" ? "계좌 추가" : "계좌 수정"}</h2>
    <div class="grid g2">
      <div class="field"><label class="label" for="as-kind">종류</label><select id="as-kind">${opt(AS_KINDS, a.kind)}</select></div>
      <div class="field"><label class="label" for="as-role">이 돈의 역할</label><select id="as-role">${opt(AS_ROLES, a.role)}</select></div>
      <div class="field"><label class="label" for="as-name">이름</label><input id="as-name" maxlength="30" placeholder="예: 비상금 파킹통장" value="${esc(a.name || "")}"></div>
      <div class="field"><label class="label" for="as-bank">은행·증권사</label><input id="as-bank" maxlength="20" placeholder="예: 우리은행" value="${esc(a.bank || "")}"></div>
      <div class="field"><label class="label" for="as-bal">지금 잔액</label><input id="as-bal" class="num" inputmode="numeric" placeholder="0" value="${fmtInput(a.bal || 0)}"></div>
      <div class="field"><label class="label" for="as-rate">금리 (연 %)</label><input id="as-rate" inputmode="decimal" placeholder="예: 3.5" value="${a.rate || ""}"></div>
      <div class="field"><label class="label" for="as-monthly">매달 넣는 돈</label><input id="as-monthly" class="num" inputmode="numeric" placeholder="적금·청약이면 입력" value="${fmtInput(a.monthly || 0)}"></div>
      <div class="field"><label class="label" for="as-start">가입일</label><input id="as-start" type="date" value="${esc(a.start || "")}"></div>
      <div class="field"><label class="label" for="as-mat">만기일</label><input id="as-mat" type="date" value="${esc(a.maturity || "")}"></div>
    </div>
    <p class="note">만기 예상은 단리·이자소득세 15.4% 기준 대략치예요. 실제 금액은 은행 앱에서 확인하세요.</p>
    <div class="row" style="justify-content:space-between">${AS.edit !== "new" ? `<button class="btn danger" data-as="del" data-id="${esc(AS.edit)}">삭제</button>` : "<span></span>"}
      <span class="row"><button class="btn" data-as="cancel">취소</button><button class="btn primary" data-as="save">저장</button></span></div>
  </section>`;
}

function viewAsset(){
  const sm = asSummary(), { L, total, byRole, prev } = sm;
  const diff = prev !== undefined ? total - prev : null;
  const bar = total ? AS_ROLES.map(([k, n, , c]) => byRole[k] ? `<i style="width:${byRole[k] / total * 100}%;background:${c}" title="${n}"></i>` : "").join("") : "";
  const sorted = [...L].sort((a, b) => AS_ROLES.findIndex(r => r[0] === a.role) - AS_ROLES.findIndex(r => r[0] === b.role) || (b.bal || 0) - (a.bal || 0));
  const icon = { ok: "✅", todo: "⬜", warn: "⚠️", info: "💡" };
  return `${topbar("내 자산", false)}${sampleFlag()}
  <div class="grid">
    <section class="sheet hero as-hero">
      <div><div class="label">총 자산</div><div class="big num">${won(total)}</div>
        <div class="note">${diff === null ? "다음 달부터 지난달과 비교해 보여 드려요" : `지난달보다 <b class="${diff >= 0 ? "c-in" : "c-out"}">${diff >= 0 ? "▲" : "▼"} ${won(Math.abs(diff))}</b>`}${sm.monthlyIn ? ` · 매달 ${man(sm.monthlyIn)}원씩 쌓는 중` : ""}</div>
        ${total ? `<div class="stack" style="margin-top:12px">${bar}</div>
        <div class="as-legend">${AS_ROLES.map(([k, n, , c]) => `<span><i style="background:${c}"></i>${n} <b class="num">${man(byRole[k])}원</b></span>`).join("")}</div>` : ""}
      </div>
      <div class="as-soon"><div class="label">다가오는 만기</div>
        ${sm.soon.length ? sm.soon.slice(0, 3).map(a => { const mt = asMaturity(a); return `<div class="kv-row"><span>${esc(a.name)} <span class="pill">${dLabel(a.maturity)}</span></span><b class="num">${won(mt ? mt.total : a.bal || 0)}</b></div>`; }).join("") : `<p class="note">예금·적금에 만기일을 넣으면 여기서 D-day를 보여 줘요.</p>`}
      </div>
    </section>
    ${AS.edit ? asForm() : ""}
    <section class="sheet"><h2>계좌 <small><button class="btn sm primary" data-as="new">+ 계좌 추가</button></small></h2>
      ${sorted.length ? sorted.map(asRow).join("") : `<div class="empty"><strong>등록된 계좌가 없어요</strong>월급통장, 비상금 통장, 적금부터 하나씩 넣어 보세요. 계좌번호는 필요 없고 이름과 잔액만 있으면 돼요.</div>`}
      ${sorted.length ? `<p class="note" style="margin-top:8px">잔액이 바뀌면 '새 잔액' 칸에 적고 칸 밖을 누르면 저장돼요.</p>` : ""}
    </section>
    <section class="sheet"><h2>목돈 정리 체크리스트 <small>일반적인 순서예요</small></h2>
      <div class="as-check">${asCheck(sm).map(([s, t, d]) => `<div class="as-ck ${s}"><span>${icon[s]}</span><span><b>${esc(t)}</b><span class="note">${esc(d)}</span></span></div>`).join("")}</div>
      <p class="note" style="margin-top:10px">특정 상품을 추천하는 게 아니라, 돈을 쓰임새별로 나눠 두는 일반적인 원칙이에요. 가입 전에는 상품 설명서와 금융회사 안내를 꼭 확인하세요.</p>
    </section>
  </div>`;
}

// 홈 화면 카드
function assetHomeCard(){
  const L = assets(); if (!L.length && !pulseAsset()) return `<button class="ai-entry" data-nav="asset"><span class="ai-orb sm" style="background:linear-gradient(140deg,var(--save),#5B3BD6)">💰</span><span><b>통장·적금도 한곳에서 보기</b><span class="note">목돈·비상금·만기를 정리해요</span></span><span class="chev">›</span></button>`;
  const sm = asSummary(), next = sm.soon[0];
  return `<button class="ai-entry" data-nav="asset"><span class="ai-orb sm" style="background:linear-gradient(140deg,var(--save),#5B3BD6)">💰</span><span><b>내 자산 ${won(sm.total)}</b><span class="note">${next ? `${esc(next.name)} 만기 ${dLabel(next.maturity)}` : `계좌 ${L.length}개 · 비상금 ${man(sm.byRole.emergency)}원`}</span></span><span class="chev">›</span></button>`;
}

function asSnapshot(){ (S.settings.assetHist = S.settings.assetHist || {})[ymKey(new Date())] = asSummary().total; }
function asSave(){
  const name = $("#as-name").value.trim().slice(0, 30);
  if (!name) { toast("이름을 입력해 주세요"); return; }
  const rec = { kind: $("#as-kind").value, role: $("#as-role").value, name, bank: $("#as-bank").value.trim().slice(0, 20),
    bal: parseAmt($("#as-bal").value), rate: Math.max(0, Math.min(30, parseFloat($("#as-rate").value) || 0)), monthly: parseAmt($("#as-monthly").value),
    start: $("#as-start").value || "", maturity: $("#as-mat").value || "", updated: today() };
  if (AS.edit === "new") assets().push({ id: uid(), ...rec });
  else { const a = assets().find(x => x.id === AS.edit); if (a) Object.assign(a, rec); }
  AS.edit = null; asSnapshot(); render(); saveSettings(); toast("저장했어요");
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-as]"); if (!b) return;
  const k = b.dataset.as;
  if (k === "new") { AS.edit = "new"; render(); setTimeout(() => { $("#as-form")?.scrollIntoView({ behavior: "smooth", block: "start" }); $("#as-name")?.focus(); }, 30); }
  else if (k === "edit") { AS.edit = b.dataset.id; render(); setTimeout(() => $("#as-form")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30); }
  else if (k === "cancel") { AS.edit = null; render(); }
  else if (k === "save") asSave();
  else if (k === "del") { const a = assets().find(x => x.id === b.dataset.id); if (a && confirm(`'${a.name}' 계좌를 목록에서 지울까요?`)) { S.settings.assets = assets().filter(x => x.id !== a.id); AS.edit = null; asSnapshot(); render(); saveSettings(); } }
});
document.addEventListener("change", e => {
  const el = e.target; if (!el.dataset || !el.dataset.asbal) return;
  const v = parseAmt(el.value), a = assets().find(x => x.id === el.dataset.asbal); if (!a || !el.value.trim()) return;
  a.bal = v; a.updated = today(); asSnapshot(); render(); saveSettings(); toast(`${a.name} 잔액 ${won(v)}`);
});

boot();
})();
