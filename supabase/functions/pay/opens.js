// 배달·택시 앱을 열었을 때 띄우는 알림 문구 (순수 함수, node로 시험 가능)
/** @type {[string, RegExp, RegExp, string][]} */
const APPS = [
  ["배민", /배민|배달의\s?민족|baemin/i, /배달의\s?민족|배민|우아한\s?형제들/i, "배달"],
  ["쿠팡이츠", /쿠팡\s?이츠|coupang\s?eats/i, /쿠팡\s?이츠|coupang\s?eats/i, "배달"],
  ["요기요", /요기요|yogiyo/i, /요기요/i, "배달"],
  ["카카오T", /카카오\s?(t|티|택시)|kakao\s?t/i, /카카오\s?(t|티|택시|모빌리티)|택시/i, "택시"],
];
const won = n => Math.round(n).toLocaleString("ko-KR") + "원";

// 단축어가 보낸 앱 이름 → { name, kind }. 목록에 없는 앱도 이름 그대로 써요
export function appOf(raw) {
  const s = String(raw ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 20);
  const hit = APPS.find(a => a[1].test(s));
  return s ? { name: hit ? hit[0] : s, kind: hit ? hit[3] : "" } : null;
}
// 이 앱으로 쓴 결제인지. 배달은 배달앱을 모두 합쳐요 (앱마다 결제 이름이 제각각이라)
export const spentOn = (kind, memo) => !!kind && APPS.some(a => a[3] === kind && a[2].test(String(memo || "")));

// 서울 시간으로 이번 주 월요일 0시
export function weekStart(now = Date.now()) {
  const d = new Date(now + 9 * 36e5), back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back) - 9 * 36e5);
}
export const weekDate = (now = Date.now()) => new Date(weekStart(now).getTime() + 9 * 36e5).toISOString().slice(0, 10);

// 이 앱에서 결제한 기록인지 (택시는 어느 앱이든 합쳐요)
export function paidOn({ name, kind }, memo) {
  if (kind === "택시") return spentOn(kind, memo);
  const a = APPS.find(x => x[0] === name), m = String(memo || "");
  return a ? a[2].test(m) : m.toLowerCase().replace(/\s/g, "").includes(name.toLowerCase().replace(/\s/g, ""));
}
// 결제한 가게 이름이 배달·택시 앱이면 그 앱
export function appPaid(memo) { const a = APPS.find(x => x[2].test(String(memo || ""))); return a ? { name: a[0], kind: a[3] } : null; }
export const orderText = ({ name, kind }, count) => kind === "택시" ? `이번 주 택시 ${count}번째예요` : `이번 주 ${name} ${count}번째 주문이에요`;

// count: 이번 주에 결제한 횟수, rest: 남은 생활비(예산이 없으면 null), days: 오늘을 포함해 이번 달 남은 날
export function openText({ name, kind, count, rest, days, uses, spent }) {
  const lines = [], title = kind === "택시" ? (count ? `이번 주 택시 ${count}번 탔어요` : "이번 주 택시는 아직 안 탔어요")
    : kind === "배달" ? (count ? `이번 주 ${name} ${count}번 시켰어요` : `이번 주 ${name} 주문은 아직 없어요`)
    : (count ? `이번 주 ${name}에서 ${count}번 결제했어요` : `이번 주 ${name} 결제는 아직 없어요`);
  if (rest !== null) lines.push(rest > 0 ? `오늘 쓸 수 있는 돈 ${won(Math.floor(rest / Math.max(1, days)))}이에요` : rest === 0 ? "이번 달 생활비를 다 썼어요" : `이번 달 생활비를 벌써 ${won(-rest)} 넘겼어요`);
  if (uses) lines.push(`이번 달 ${kind} ${uses}번 · ${won(spent)} 썼어요`);
  return { title: `👀 ${title}`, body: lines.join("\n") || "꼭 필요한지 한 번만 더 생각해 봐요" };
}
