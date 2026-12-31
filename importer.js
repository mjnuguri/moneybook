// Money📖 은행·카드 내역 파일 해석 — 화면과 분리된 순수 함수 (node로 테스트 가능)
(function (root) {
"use strict";

const KEYS = {
  date:   ["거래일시", "거래일자", "거래일", "이용일시", "이용일자", "이용일", "승인일시", "승인일자", "승인일", "사용일", "결제일자", "일자", "날짜", "date"],
  text:   ["가맹점명", "이용가맹점", "가맹점", "이용하신곳", "이용처", "사용처", "거래내용", "기재내용", "적요", "내용", "받는분", "보낸분", "거래처", "상호", "메모", "description"],
  amount: ["이용금액", "승인금액", "결제금액", "거래금액", "사용금액", "금액", "amount"],
  out:    ["출금액", "출금", "찾으신금액", "지급액", "지급", "인출"],
  in:     ["입금액", "입금", "맡기신금액", "입금금액"],
  status: ["취소여부", "승인구분", "취소", "상태", "구분"],
};
const norm = s => String(s == null ? "" : s).replace(/\s+/g, "").replace(/[()（）\[\]]/g, "").toLowerCase();

function matchCol(header, list, taken) {
  for (const k of list) {
    const i = header.findIndex((h, idx) => !taken.has(idx) && norm(h) === norm(k));
    if (i >= 0) return i;
  }
  for (const k of list) {
    const i = header.findIndex((h, idx) => !taken.has(idx) && norm(h).includes(norm(k)));
    if (i >= 0) return i;
  }
  return -1;
}
function guessMap(header) {
  const taken = new Set(), m = {};
  for (const key of ["date", "out", "in", "amount", "text", "status"]) {
    const i = matchCol(header, KEYS[key], taken);
    m[key] = i; if (i >= 0) taken.add(i);
  }
  // "금액" 열과 출금/입금 열이 같이 있으면 출금/입금을 우선
  if (m.out >= 0 || m.in >= 0) { if (m.amount >= 0 && !/금액/.test(header[m.amount] || "")) m.amount = -1; }
  return m;
}
function findHeader(rows) {
  let best = { idx: -1, score: 0 };
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const row = (rows[r] || []).map(String);
    const m = guessMap(row);
    const score = (m.date >= 0 ? 2 : 0) + (m.amount >= 0 || m.out >= 0 ? 2 : 0) + (m.in >= 0 ? 1 : 0) + (m.text >= 0 ? 1 : 0);
    if (score > best.score) best = { idx: r, score, map: m };
  }
  return best.score >= 4 ? best : { idx: -1, score: best.score, map: null };
}

const pad = n => String(n).padStart(2, "0");
function parseDate(v, yearHint) {
  if (v == null || v === "") return null;
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === "number" && v > 20000 && v < 80000) { // Excel 날짜 일련번호
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/))) return `20${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{1,2})[.\-/월\s]+(\d{1,2})/))) { // 연도 없는 "11/03"
    const now = new Date(); let y = yearHint || now.getFullYear();
    if (!yearHint && (Number(m[1]) > now.getMonth() + 1)) y -= 1;
    return `${y}-${pad(m[1])}-${pad(m[2])}`;
  }
  return null;
}
function parseAmount(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  let s = String(v).trim(), neg = false;
  if (/^\(.*\)$/.test(s) || /^-/.test(s) || /^△|^▲/.test(s)) neg = true;
  const n = Number(s.replace(/[^\d.]/g, ""));
  return isNaN(n) ? 0 : (neg ? -n : n);
}

// rows: 2차원 배열, map: 열 번호, headerIdx: 머리글 줄
function toRecords(rows, map, headerIdx) {
  const out = [];
  let yearHint = null;
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const d = parseDate(row[map.date], yearHint);
    if (!d) continue;
    yearHint = Number(d.slice(0, 4));
    const text = String(row[map.text] ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
    const status = map.status >= 0 ? String(row[map.status] ?? "") : "";
    const cancelled = /취소|거절|실패/.test(status);
    let amt = 0, type = "out";
    if (map.out >= 0 || map.in >= 0) {
      const o = map.out >= 0 ? parseAmount(row[map.out]) : 0, i = map.in >= 0 ? parseAmount(row[map.in]) : 0;
      if (o > 0) { amt = o; type = "out"; } else if (i > 0) { amt = i; type = "in"; } else continue;
    } else if (map.amount >= 0) {
      const a = parseAmount(row[map.amount]);
      if (!a) continue;
      if (a < 0) { amt = -a; type = "refund"; } else { amt = a; type = "out"; }
    } else continue;
    out.push({ d, text, amt: Math.round(amt), type, cancelled });
  }
  return out;
}

// 가맹점 키워드 → 카테고리 id (앞에서부터 먼저 맞는 것)
const RULES = [
  ["subs", ["넷플릭스", "netflix", "유튜브", "youtube", "디즈니", "disney", "티빙", "tving", "웨이브", "wavve", "쿠팡와우", "멜론", "spotify", "스포티파이", "apple.com", "애플", "google", "구글", "네이버플러스", "chatgpt", "openai", "anthropic", "claude", "밀리의서재", "왓챠"]],
  ["phone", ["skt", "sk텔레콤", "kt통신", "케이티", "lgu+", "lg유플러스", "엘지유플러스", "알뜰폰", "통신요금", "헬로모바일"]],
  ["ins", ["보험", "생명", "화재", "손해", "라이나", "메리츠", "db손", "kb손"]],
  ["rent", ["관리비", "월세", "도시가스", "가스공사", "한전", "한국전력", "전기요금", "수도요금", "아파트"]],
  ["loan", ["대출이자", "대출상환", "원리금", "할부금"]],
  ["sav", ["적금", "청약", "저축"]],
  ["inv", ["증권", "투자", "펀드", "isa", "연금저축", "irp"]],
  ["cafe", ["스타벅스", "starbucks", "커피", "카페", "cafe", "이디야", "투썸", "메가엠지씨", "메가커피", "컴포즈", "빽다방", "할리스", "파스쿠찌", "폴바셋", "블루보틀", "공차", "베이커리", "파리바게뜨", "뚜레쥬르", "던킨", "배스킨", "gs25", "지에스25", "cu ", "씨유", "세븐일레븐", "이마트24", "미니스톱", "편의점"]],
  ["trans", ["교통", "지하철", "버스", "티머니", "캐시비", "코레일", "korail", "srt", "택시", "카카오t", "카카오모빌리티", "우티", "타다", "주유", "칼텍스", "sk에너지", "s-oil", "에쓰오일", "현대오일", "알뜰주유", "주차", "하이패스", "도로공사", "쏘카", "그린카", "따릉이"]],
  ["health", ["병원", "의원", "약국", "치과", "한의원", "안과", "피부과", "정형외과", "내과", "소아과", "이비인후과", "검진"]],
  ["fun", ["cgv", "메가박스", "롯데시네마", "인터파크", "예스24", "yes24", "교보문고", "알라딘", "노래", "pc방", "게임", "steam", "닌텐도", "야놀자", "여기어때", "에어비앤비", "airbnb", "호텔", "숙박", "항공", "대한항공", "아시아나", "제주항공", "티웨이", "진에어", "놀이공원", "에버랜드", "롯데월드", "헬스", "필라테스", "요가"]],
  ["home", ["다이소", "이케아", "ikea", "오늘의집", "생활용품", "세탁", "철물"]],
  ["shop", ["쿠팡", "coupang", "11번가", "g마켓", "gmarket", "옥션", "무신사", "29cm", "지그재그", "에이블리", "올리브영", "ssg", "신세계", "롯데온", "위메프", "티몬", "알리익스프레스", "aliexpress", "테무", "temu", "네이버페이", "스마트스토어", "현대백화점", "롯데백화점", "갤러리아", "유니클로", "자라", "zara", "h&m", "나이키", "아디다스"]],
  ["food", ["배달의민족", "배민", "요기요", "쿠팡이츠", "이마트", "홈플러스", "롯데마트", "코스트코", "노브랜드", "마트", "식자재", "정육", "청과", "반찬", "맥도날드", "롯데리아", "버거킹", "맘스터치", "kfc", "서브웨이", "치킨", "bbq", "bhc", "교촌", "피자", "도미노", "김밥", "국밥", "분식", "떡볶이", "식당", "한식", "중식", "일식", "양식", "고기", "삼겹", "갈비", "곱창", "초밥", "스시", "라멘", "우동", "짬뽕", "냉면", "칼국수", "보쌈", "족발", "푸드", "레스토랑", "다이닝", "주점", "포차", "호프", "이자카야"]],
  ["gift", ["축의", "조의", "부조", "꽃집", "플라워", "선물하기"]],
];
const INCOME_RULES = [["salary", ["급여", "월급", "상여", "salary"]], ["bonus", ["환급", "이자", "캐시백"]]];
const normText = s => String(s || "").toLowerCase().replace(/\s+/g, " ");
function categorize(text, type, learned) {
  const t = normText(text);
  if (learned && learned[t]) return learned[t];
  if (type === "in") { for (const [c, ks] of INCOME_RULES) if (ks.some(k => t.includes(k))) return c; return null; }
  for (const [c, ks] of RULES) if (ks.some(k => t.includes(k.toLowerCase()))) return c;
  return null;
}
// 이미 가계부에 있는 기록과 같은지 (같은 날, 같은 금액, 비슷한 내용)
const dupKey = (d, amt, text) => `${d}|${amt}|${normText(text).replace(/[^0-9a-z가-힣]/g, "").slice(0, 12)}`;

const api = { KEYS, guessMap, findHeader, parseDate, parseAmount, toRecords, categorize, dupKey, normText, RULES };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MBImport = api;
})(typeof window !== "undefined" ? window : globalThis);
