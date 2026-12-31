// 결제 알림·문자 한 건을 읽는 순수 함수 (node·deno로 시험 가능: node supabase/functions/pay/parse.test.mjs)
// 돌려주는 값: { kind: "pay"|"cancel"|"out"|"in"|"foreign"|"ignore"|"unknown", why, amt, merchant, d, hm, issuer, check }

const ISSUERS = [
  ["카카오뱅크", /카카오\s?뱅크|kakaobank/i, ["카카오뱅크", "카뱅"]],
  ["카카오페이", /카카오\s?페이|kakaopay/i, ["카카오페이"]],
  ["토스뱅크", /토스\s?뱅크/, ["토스뱅크", "토스"]],
  ["케이뱅크", /케이\s?뱅크|k\s?bank/i, ["케이뱅크", "케뱅"]],
  ["네이버페이", /네이버\s?페이|n\s?pay/i, ["네이버페이", "네페"]],
  ["KB국민카드", /KB|국민\s?(체크|신용)?\s?카드|국민은행/i, ["kb", "국민"]],
  ["신한카드", /신한\s?(체크|신용)?\s?카드|신한\s?은행|신한\s?\(?\d{4}|신한\s?(체크)?\s?승인|SOL\s?페이/i, ["신한"]],
  ["삼성카드", /삼성\s?(체크|신용)?\s?카드|삼성\s?페이|삼성\s?\(?\d{4}|삼성\s?(체크)?\s?승인/, ["삼성"]],
  ["현대카드", /현대\s?(체크|신용)?\s?카드/, ["현대"]],
  ["롯데카드", /롯데\s?(체크|신용)?\s?카드/, ["롯데"]],
  ["우리카드", /우리\s?(체크|신용)?\s?카드|우리\s?은행|우리\s?\(\d{4}/, ["우리"]],
  ["하나카드", /하나\s?(체크|신용)?\s?카드|하나\s?은행|하나\s?\([\d*]{4}/, ["하나"]],
  ["NH농협카드", /NH|농협\s?(BC|비씨)?\s?(체크|신용)?\s?(카드|은행)/i, ["nh", "농협"]],
  ["IBK기업은행", /IBK|기업\s?은행/i, ["ibk", "기업"]],
  ["비씨카드", /(비씨|BC)\s?카드/i, ["비씨", "bc"]],
  ["토스", /토스|toss/i, ["토스"]],
];
const BRAND = "(?:KB\\s?(?:Pay|국민)?|국민|신한|삼성|현대|롯데|우리|하나|NH\\s?(?:농협)?|농협|IBK\\s?(?:기업)?|기업|비씨|BC|씨티|수협|광주|전북|제주|새마을금고|신협|우체국)";
const pad = n => String(n).padStart(2, "0");
const n = s => Number(String(s).replace(/,/g, ""));

export function normalize(raw) {
  return String(raw ?? "").replace(/\r/g, "\n").replace(/[\u200b\ufeff]/g, "").replace(/\u00a0/g, " ")
    .replace(/[⎸│┃｜|]/g, "\n").replace(/\[?\(?(?:Web|국제|국외)\s?발신\)?\]?/gi, "")
    .replace(/￦|₩/g, "₩").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n+/g, "\n").trim();
}
export function issuerOf(t) { const hit = ISSUERS.find(x => x[1].test(t)); return hit ? hit[0] : null; }

// 내 카드 이름과 맞추기: 카드사 이름이 들어 있는 카드가 하나일 때만 (둘 이상이면 체크·신용으로 가려 보기)
export function matchCard(cards, issuer, text = "") {
  const list = (cards || []).filter(c => c && c.name); if (!list.length) return null;
  const low = s => String(s).toLowerCase().replace(/\s+/g, "");
  const T = low(text), direct = list.filter(c => low(c.name).length >= 3 && T.includes(low(c.name)));
  if (direct.length === 1) return direct[0].name;
  if (!issuer) return null;
  const keys = (ISSUERS.find(x => x[0] === issuer) || [, , [issuer]])[2];
  let m = list.filter(c => keys.some(k => low(c.name).includes(k)));
  if (m.length > 1) { const kind = /체크/.test(text) ? "체크" : /신용|일시불|개월|할부/.test(text) ? "신용" : null; if (kind) { const k = m.filter(c => c.kind === kind); if (k.length) m = k; } }
  return m.length === 1 ? m[0].name : null;
}

// now: 서울 시간 { y, m, d }
export function dateOf(t, now) {
  const today = `${now.y}-${pad(now.m)}-${pad(now.d)}`;
  const hmM = t.match(/(?:^|[^\d:])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/), hm = hmM ? `${pad(hmM[1])}:${hmM[2]}` : null;
  let y = null, m, d, x;
  if ((x = t.match(/(20\d{2})[.\-/년]\s?(\d{1,2})[.\-/월]\s?(\d{1,2})/))) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = t.match(/(?:^|[^\d./])(\d{1,2})\s?[/.\-월]\s?(\d{1,2})일?(?=[\s()]*(?:\([월화수목금토일]\))?\s*\d{1,2}:\d{2})/)) || (x = t.match(/(?:^|[^\d./])(\d{2})\/(\d{2})(?![\d/])/)) || (x = t.match(/(\d{1,2})월\s?(\d{1,2})일/))) { m = +x[1]; d = +x[2]; }
  if (!m || m > 12 || !d || d > 31) return { d: today, hm };
  if (y === null) y = now.y;
  const ts = (a, b, c) => Date.UTC(a, b - 1, c), t0 = ts(now.y, now.m, now.d);
  if (ts(y, m, d) > t0 + 864e5) y -= 1;                       // 12월 결제가 1월에 온 경우
  if (Math.abs(ts(y, m, d) - t0) > 62 * 864e5) return { d: today, hm };   // 너무 먼 날짜는 잘못 읽은 것
  return { d: `${y}-${pad(m)}-${pad(d)}`, hm };
}

const NOT_AMT = /(누적|잔액|잔고|한도|총액?|합계|포인트|적립|할인|잔여|가능|캐시백|마일리지|남은|이번\s?달|이달|월\s?사용)[^\d\n원]{0,8}$/;
function amounts(t) {
  const out = [];
  for (const m of t.matchAll(/(?:₩\s?(\d[\d,]*))|(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d+)\s?원/g)) {
    if (NOT_AMT.test(t.slice(Math.max(0, m.index - 14), m.index))) continue;
    if (/^\s?(할인|적립|캐시백)/.test(t.slice(m.index + m[0].length))) continue;
    const v = n(m[1] || m[2]); if (v > 0 && v < 1e9) out.push({ v, i: m.index, len: m[0].length });
  }
  if (!out.length) for (const m of t.matchAll(/(?:출금|입금|승인|결제|사용)\s?(\d{1,3}(?:,\d{3})+)(?!\d)/g)) out.push({ v: n(m[1]), i: m.index + m[0].length - m[1].length, len: m[1].length });
  return out;
}

const STOP = /^(승인|결제|체크|신용|카드|일시불|완료|알림|안내|사용|이용|출금|입금|본인|국내|해외|온라인|간편결제|자동결제|정상|님|에서|을|를|원|결제완료|승인완료|카드승인|카드결제|승인내역|결제내역|잔액|누적|취소|금액|가맹점|사용처|이용처|거래|통장|계좌|pay|페이)+$/i;
export function merchantOf(t, amt) {
  let s = t;
  if (amt) s = s.slice(0, amt.i) + "\u0001" + s.slice(amt.i + amt.len);
  const label = s.match(/(?:가맹점명?|사용처|이용처|결제처)\s*[:：]\s*([^\n\u0001]+)/); if (label) return clean(label[1]);
  s = s.replace(/(누적|잔액|잔고|한도|총액?|합계|포인트|적립|할인|잔여|캐시백|남은|이번\s?달|이달)[^\n\d]{0,12}[\d,]+\s?원?[^\n]*/g, "\n")
    .replace(/[^\u0001\n]{2,}(?=에서\s?\u0001)/g, x => `\u0002${x}\n`).replace(/에서\s?(?=\u0001)/g, "")
    .replace(/(20\d{2}[.\-/년]\s?)?\d{1,2}\s?[./\-월]\s?\d{1,2}일?\s*(\([월화수목금토일]\))?\s*\d{1,2}:\d{2}(:\d{2})?/g, "\n\u0003")
    .replace(/(?:^|(?<=[\s\n)]))\d{2}\/\d{2}(?!\d)/g, "\n\u0003").replace(/\d{1,2}월\s?\d{1,2}일/g, "\n").replace(/\b\d{1,2}:\d{2}(:\d{2})?/g, "\n\u0003")
    .replace(new RegExp(`\\[[^\\]\\n]{0,20}\\]`, "g"), "\n")
    .replace(/현대카드\s?(?:[A-Z]{1,3}\d?|제로|더\s?\S{1,4})(?=[\s\n]|승인|$)/g, "\n")
    .replace(new RegExp(`${BRAND}\\s?(?:체크|신용|비씨|BC)*\\s?(?:카드|은행|페이|Pay|뱅크)(?:\\s?\\(?[\\d*]{4}\\)?)?`, "gi"), "\n")
    .replace(new RegExp(`(^|\\n)\\s*${BRAND}\\s?(?:체크|신용)?\\s?(?:\\(?[\\d*]{4}\\)?)?\\s*(?=승인|결제|사용|\\n|$)`, "gi"), "\n")
    .replace(/(카카오\s?(뱅크|페이)|토스\s?뱅크|케이\s?뱅크|네이버\s?페이)(\s?(체크|신용)?카드)?/g, "\n").replace(/(^|\n)\s*(토스|toss|kb\s?pay)\s*(?=\n|$)/gi, "\n")
    .replace(/[가-힣]{2,4}\s?(?:고객)?님(?:의|,)?/g, "\n").replace(/[가-힣][*＊○][가-힣*＊○]{0,2}(?:\s?님)?/g, "\n")
    .replace(/\(?[\d*]{4}\)?(?=\s|\n|$|승인)/g, "\n").replace(/[\d*\-]{6,}/g, "\n")
    .replace(/\(?(일시불|할부\s?\d*\s?개월?|\d{1,2}\s?개월(\s?할부)?)\)?/g, "\n")
    .replace(/(결제|승인|사용)(가|이|건이)?\s?(취소|완료|환불)?\s?(되었|됐|처리)[^\n\u0001-\u0003]*/g, "\n")
    .replace(/(승인\s?취소|결제\s?취소|취소\s?완료|취소\s?승인|체크카드\s?출금|체크카드|신용카드|카드\s?승인|카드\s?결제|결제\s?완료|승인\s?완료|해외\s?승인|자동\s?결제|간편\s?결제)/g, "\n")
    .replace(/(^|[\s\n\u0001\u0003)])(?:(?:승인|결제|사용|이용|출금|체크|취소|썼어요|했어요|됐어요|되었습니다|되었어요|했습니다|환불)[.!]?)+(?=[\s\n\u0001\u0002\u0003(]|$)/g, "$1\n");
  const segs = []; let afterTime = false, afterAmt = false;
  for (const part of s.split(/\n/)) for (const p of part.split(/(\u0001|\u0002|\u0003)/)) {
    if (p === "\u0001") { afterAmt = true; continue; } if (p === "\u0003") { afterTime = true; continue; }
    if (p === "\u0002") { segs.push({ mark: true }); continue; }
    const c = clean(p); if (!c || STOP.test(c.replace(/\s/g, "")) || !/[가-힣A-Za-z]/.test(c)) continue;
    const mark = segs.length && segs[segs.length - 1].mark ? segs.pop() : null;
    let sc = (mark ? 6 : 0) + (afterTime ? 3 : 0) + (afterAmt ? 2 : 0) + (c.length >= 2 ? 1 : -3);
    if (!afterAmt && !afterTime && /^[가-힣]{3}$/.test(c)) sc -= 1;       // 이름일 수 있어요
    if (/(요|니다|세요)[.!]?$/.test(c)) sc -= 4;                           // 안내 문장
    segs.push({ c, sc });
  }
  const best = segs.filter(x => x.c).sort((a, b) => b.sc - a.sc)[0];
  return best && best.sc > -2 ? best.c : "";
}
const clean = s => String(s).replace(/[\u0001-\u0003]/g, "").replace(/\((?:주|유|일시불)\)|㈜|주식회사/g, "").replace(/^[\s\-–·:,.()/~*]+|[\s\-–·:,.(/~*]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 40);

// 지갑이 가게 이름 뒤에 붙이는 주소("…점, 경기도 수원시")를 떼고, 한글로 적힌 편의점 이름을 흔한 이름으로
const REGION = "서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청|충북|충남|전라|전북|전남|경상|경북|경남|제주";
const alias = s => s.replace(/^지에스\s?25/, "GS25").replace(/^씨유(?=\s|$)/, "CU");
export const shopName = s => alias(clean(String(s || "").replace(new RegExp(`,\\s*(?:대한민국\\s*)?(?:${REGION})[가-힣]*(?:[\\s,]+[가-힣]+(?:시|군|구|읍|면|동))*\\s*$`), "")));

export function parsePay(raw, now) {
  const t = normalize(raw), base = { amt: 0, merchant: "", ...dateOf(t, now), issuer: issuerOf(t) };
  const ig = why => ({ ...base, kind: "ignore", why });
  if (!t) return ig("빈 글이 왔어요");
  if (/인증\s?번호|인증\s?코드|본인\s?확인|OTP|비밀번호|verification code/i.test(t)) return ig("otp");
  if (/\(광고\)|\[광고\]/.test(t)) return ig("광고예요");
  if (/거절|한도\s?초과|잔액\s?부족|승인\s?불가|(결제|승인)\s?(실패|오류)|결제하지 못/.test(t)) return ig("승인되지 않은 결제예요");
  if (!/승인/.test(t) && /(결제|출금|납부|이체)\s?(예정|예고)|청구|명세서|결제일|이용대금|카드대금|결제대금|내실\s?금액/.test(t)) return ig("카드값·예정 안내예요");
  const A = amounts(t), a = A[0] || null;
  const cancel = /취소|환불/.test(t);
  const pay = /승인|결제|체크카드\s?출금|체크\s?출금|카드\s?(사용|이용)|썼어요|사용\s?(금액|했|완료|\n|$)|이용\s?(금액|했|완료)/.test(t);
  const fx = t.match(/(USD|JPY|EUR|CNY|GBP|HKD|TWD|THB|VND|US\$|\$|€|£|¥)\s?([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s?(USD|JPY|EUR|CNY|GBP|HKD|TWD|THB|VND|달러|엔|유로)(?![가-힣])/i);
  if (!a) {
    if (fx && (pay || cancel)) return { ...base, kind: "foreign", merchant: merchantOf(t.replace(fx[0], "\n"), null), why: `해외 결제 ${fx[0].trim()} · 원화 금액을 넣어 주세요` };
    if (/이번\s?달|(\d{1,2}월|월)\s?(사용|이용)|누적\s?(사용|이용)/.test(t) && !/승인/.test(t)) return ig("사용 합계 안내예요");
    return { ...base, kind: pay || cancel ? "unknown" : "ignore", why: pay || cancel ? "금액을 찾지 못했어요" : "결제 글이 아니에요" };
  }
  const merchant = shopName(merchantOf(t, a)), r = { ...base, amt: a.v, merchant };
  if (cancel) return { ...r, kind: "cancel", part: /부분\s?취소|일부\s?취소/.test(t) };
  if (pay) return { ...r, kind: "pay" };
  if (/입금|받았|들어왔/.test(t)) return { ...r, kind: "in", why: "입금은 자동으로 넣지 않아요" };
  if (/출금|이체|송금|보냈/.test(t)) return { ...r, kind: "out", why: "이체·출금은 자동으로 넣지 않아요" };
  // 지갑 알림이 한 덩어리로 온 경우: "토스뱅크 / 지에스25 역삼점, 경기도 수원시 / ₩3,300"
  const L = t.split("\n");
  if (L.length === 3 && /^₩\s?\d[\d,]*$/.test(L[2]) && issuerOf(L[0]) && L[0].length <= 24) return parseWalletNote({ title: L[0], subtitle: L[1], body: L[2] }, now);
  return { ...r, kind: "ignore", why: "결제 글이 아니에요" };
}

// Apple Pay(지갑 거래)는 금액·가맹점·카드가 따로 와요. "₩5,500", "KRW 5,500", "5500", "US$12.99"
export function parseWallet({ amount, merchant, card }, now) {
  const s = String(amount ?? "").trim(), base = { ...dateOf("", now), merchant: shopName(merchant), issuer: issuerOf(String(card || "")), amt: 0 };
  if (!s) return { ...base, kind: "unknown", why: "금액이 비어 있어요" };
  if (/^-/.test(s)) return { ...base, kind: "unknown", why: "환불로 보여요. 직접 확인해 주세요" };
  if (/(USD|JPY|EUR|CNY|GBP|HKD|TWD|THB|VND|\$|€|£|¥)/i.test(s) || /\d\.\d{1,2}$/.test(s) && !/\.0+$/.test(s)) return { ...base, kind: "foreign", why: `해외 결제 ${s.slice(0, 20)} · 원화 금액을 넣어 주세요` };
  const v = Number(s.replace(/\.0+$/, "").replace(/[^\d]/g, ""));
  return v > 0 && v < 1e9 ? { ...base, kind: "pay", amt: v } : { ...base, kind: "unknown", why: "금액을 찾지 못했어요" };
}

const mk = s => shopName(s).toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
export function sameShop(a, b) { const x = mk(a), y = mk(b); return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x)))); }

// ---------- 티머니(교통카드) ----------
// 지갑 알림 모양(홍콩 교통카드 기준): 제목 "카드 이름", 부제목 "요금 + 지하철/버스", 본문 "새 잔액". 탑승 중이면 요금 없이 잔액만 와요.
const TMONEY = /티머니|t-?\s?money/i;
export const isTransitCard = s => TMONEY.test(String(s || "")) && !/티머니\s?(GO|고|택시|온다)|t-?money\s?go/i.test(String(s || "")) && !issuerOf(String(s || ""));
// 카드로 티머니를 충전한 결제인지 (티머니GO·택시는 진짜 지출이라 빼요)
export const isTransitCharge = m => /^(모바일)?(티머니|tmoney)(충전|교통카드|선불|애플페이|applepay|모바일)*$/i.test(String(m || "").replace(/[\s()\-_·]/g, ""));
const MONEY = /(?:₩|KRW)\s?(\d[\d,]*)|(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d+)\s?원/gi;

export function parseTransit(raw, now) {
  const t = normalize(raw), base = { ...dateOf("", now), amt: 0, balance: null, merchant: "", issuer: null };
  let s = t.split("\n").filter((x, i) => !(i === 0 && isTransitCard(x) && !/\d/.test(x))).join("\n");
  const B = s.match(/(?:잔액|잔고|balance)[^\d\n₩]{0,16}(?:₩|KRW)?\s?(\d[\d,]*)\s?원?/i) || s.match(/(?:₩|KRW)?\s?(\d[\d,]*)\s?원?\s?(?:남음|남았|remaining)/i);
  if (B) { base.balance = n(B[1]); s = s.replace(B[0], "\n\u0004").replace(/\u0004\s?(입니다|이에요|예요|원)?[.!]?/g, ""); }
  const m = [...s.matchAll(MONEY)].map(x => n(x[1] || x[2])).filter(v => v < 1e7);
  if (m.length) base.amt = m[0];
  if (/거절|실패|오류|부족|declined/i.test(s)) return { ...base, amt: 0, kind: "none", why: "결제되지 않았어요" };
  if (/충전|top.?up|reload|added/i.test(s)) return base.amt || base.balance !== null ? { ...base, kind: "charge" } : { ...base, kind: "none", why: "충전 금액이 없어요" };
  if (/환불|취소|refund/i.test(s)) return { ...base, kind: "refund" };
  base.merchant = /지하철|전철|도시철도|train|subway|metro/i.test(s) ? "지하철" : /버스|\bbus\b/i.test(s) ? "버스" : /택시|taxi/i.test(s) ? "택시"
    : clean(s.replace(MONEY, " ").replace(TMONEY, " ").replace(/교통\s?카드|대중\s?교통|에서|(이용|사용|결제|승인)(했|하였|되었|됐)?[^\s\n]*|요금|운임|완료|탑승|승차|하차|진행\s?중|새로?운?\s?|your|new|is|for|at|trip in progress|transit/gi, " "));
  if (!/[가-힣A-Za-z]{2}/.test(base.merchant)) base.merchant = "";
  if (base.amt) return { ...base, kind: "ride" };
  if (base.balance !== null) return { ...base, kind: "balance" };
  return { ...base, kind: "none", why: /진행\s?중|in progress/i.test(t) ? "이동 중이라 요금이 아직 없어요" : "요금과 잔액이 없어요" };
}

// 지갑 앱 알림(신용·체크카드): 제목 카드, 부제목·본문에 가맹점과 금액. 제목이 가맹점이고 본문이 "금액 + 카드"인 모양도 있어요
export function parseWalletNote({ title, subtitle, body }, now) {
  const T = normalize(title), rest = normalize([subtitle, body].filter(Boolean).join("\n")), all = T + "\n" + rest;
  const base = { ...dateOf("", now), amt: 0, merchant: "", issuer: issuerOf(all) };
  if (/거절|실패|declined|pending/i.test(rest)) return { ...base, kind: "ignore", why: "승인되지 않은 결제예요" };
  const fx = rest.match(/(?:USD|JPY|EUR|CNY|GBP|HKD|TWD|THB|VND|US\$|\$|€|£|¥)\s?\d[\d,.]*/i), won = [...rest.matchAll(MONEY)][0];
  if (!fx && !won) return { ...base, kind: "ignore", why: "결제 금액이 없는 지갑 알림이에요" };
  const hit = won ? won[0] : fx[0], left = rest.replace(hit, "\n").split("\n").map(x => clean(x.replace(/에서\s*$|\bat\b|(결제|사용|승인|환불|취소)(됨|했[^\s]*|되[^\s]*|완료)?|refund(ed)?/gi, " "))).filter(x => /[가-힣A-Za-z]/.test(x));
  const cardInRest = !issuerOf(T) && left.some(x => issuerOf(x) || /\bwith\b|카드/i.test(x));
  const r = parseWallet({ amount: hit.replace(/원$/, ""), merchant: cardInRest ? T : left[0] || "", card: all }, now);
  return /환불|취소|refund/i.test(rest) && r.kind === "pay" ? { ...r, kind: "cancel" } : r;
}
