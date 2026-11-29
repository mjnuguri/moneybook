// Money📖 계산 엔진 — 화면과 분리된 순수 함수들 (node로 테스트 가능)
// 규제·세법 수치는 RULES 한 곳에 모아 두었어요. 바뀌면 여기만 고치면 돼요.
(function (root) {
"use strict";

const RULES = {
  year: 2026,
  // 대출 (은행권). 출처마다 수치가 달라 화면에서 직접 바꿀 수 있게 기본값으로만 사용
  dsrBank: 0.40,
  dsrSecond: 0.50,
  stressCapital: 1.5,   // 수도권 주담대 스트레스 가산금리(%p) — 출처에 따라 3.0%p로 안내되기도 함
  stressLocal: 0.75,    // 비수도권
  ltvRegulated: 0.40,
  ltvNormal: 0.70,
  capitalLoanCap: 600000000, // 수도권 주담대 최대 한도(원)
  // 세금 (2026년 귀속, 2027년 1월 연말정산)
  pensionSavingsLimit: 6000000,
  pensionTotalLimit: 9000000,
  pensionRateLow: 0.165, pensionRateHigh: 0.132, pensionThreshold: 55000000,
  rentCreditLimit: 10000000, rentRateLow: 0.17, rentRateHigh: 0.15, rentIncomeMax: 80000000,
  housingSubLimit: 3000000, housingSubRate: 0.40, housingSubIncomeMax: 70000000,
  cardThresholdRate: 0.25, cardCreditRate: 0.15, cardCheckRate: 0.30,
  cardLimitLow: 3000000, cardLimitHigh: 2500000, cardLimitIncome: 70000000,
  isaTaxFree: 2000000, isaTaxFreeLow: 4000000, isaToPensionBonus: 3000000,
  interestTax: 0.154,
};

// ---------- 기본 금융 함수 ----------
// 원리금균등 월 상환액
function pmt(principal, annualRatePct, months) {
  if (!(principal > 0) || !(months > 0)) return 0;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / months;
  return principal * r / (1 - Math.pow(1 + r, -months));
}
// 월 납입 n개월 후 모이는 돈 (월복리)
function fvMonthly(monthly, annualRatePct, months) {
  const i = Math.pow(1 + annualRatePct / 100, 1 / 12) - 1;
  if (i === 0) return monthly * months;
  return monthly * (Math.pow(1 + i, months) - 1) / i;
}
function grow(amount, annualRatePct, years) { return amount * Math.pow(1 + annualRatePct / 100, years); }

// 대출 상환 방식별 총이자
function loanSchedule(principal, annualRatePct, months, type) {
  const r = annualRatePct / 100 / 12;
  if (type === "bullet") {
    const interest = principal * r * months;
    return { first: principal * r, last: principal * r + principal, totalInterest: interest };
  }
  if (type === "principal") { // 원금균등
    const base = principal / months;
    let interest = 0;
    for (let k = 0; k < months; k++) interest += (principal - base * k) * r;
    return { first: base + principal * r, last: base + base * r, totalInterest: interest };
  }
  const m = pmt(principal, annualRatePct, months);
  return { first: m, last: m, totalInterest: m * months - principal };
}

// ---------- 소득세 대략 추정 ----------
function earnedIncomeDeduction(gross) {
  let d;
  if (gross <= 5e6) d = gross * 0.7;
  else if (gross <= 15e6) d = 3.5e6 + (gross - 5e6) * 0.4;
  else if (gross <= 45e6) d = 7.5e6 + (gross - 15e6) * 0.15;
  else if (gross <= 1e8) d = 12e6 + (gross - 45e6) * 0.05;
  else d = 14.75e6 + (gross - 1e8) * 0.02;
  return Math.min(d, 20e6);
}
const BRACKETS = [[14e6, 0.06], [50e6, 0.15], [88e6, 0.24], [150e6, 0.35], [300e6, 0.38], [500e6, 0.40], [1e9, 0.42], [Infinity, 0.45]];
// 과세표준 대략치 (근로소득공제·본인공제·4대보험 정도만 반영)
function taxableIncome(gross) { return Math.max(0, gross - earnedIncomeDeduction(gross) - 1.5e6 - gross * 0.09); }
// 한계세율 (지방소득세 10% 포함)
function marginalRate(gross) {
  const t = taxableIncome(gross);
  for (const [cap, r] of BRACKETS) if (t <= cap) return r * 1.1;
  return 0.45 * 1.1;
}

// ---------- 1. 적정 대출 ----------
// v: gross(세전 연봉), takeHome(월 실수령), existingAnnual(기존 대출 연간 원리금), rate, years, region('capital'|'local'|'none'),
//    price(집값, 0이면 LTV 무시), regulated(bool), dsr(0.4), stress(%p), ltv, cap
function loanCapacity(v) {
  const months = Math.round(v.years * 12);
  const stress = v.region === "capital" ? v.stress : v.region === "local" ? v.stressLocal : 0;
  const annualPerWon = pmt(1, v.rate + stress, months) * 12;
  const dsrRoom = Math.max(0, v.gross * v.dsr - v.existingAnnual);
  const byDsr = annualPerWon > 0 ? dsrRoom / annualPerWon : 0;
  const byLtv = v.price > 0 ? v.price * v.ltv : Infinity;
  const byCap = v.region === "capital" && v.cap > 0 ? v.cap : Infinity;
  const regulatoryMax = Math.min(byDsr, byLtv, byCap);
  const binding = regulatoryMax === byDsr ? "DSR" : regulatoryMax === byLtv ? "LTV" : "한도";
  const currentDsr = v.gross > 0 ? v.existingAnnual / v.gross : 0;
  const existingMonthly = v.existingAnnual / 12;
  const perWonMonthly = pmt(1, v.rate, months);
  const safeAt = share => perWonMonthly > 0 ? Math.max(0, v.takeHome * share - existingMonthly) / perWonMonthly : 0;
  const comfortable = Math.min(safeAt(0.25), regulatoryMax);
  const stretch = Math.min(safeAt(0.35), regulatoryMax);
  return {
    byDsr, byLtv, byCap, regulatoryMax, binding, currentDsr, stress,
    comfortable, stretch,
    payment: x => pmt(x, v.rate, months),
    dsrAfter: x => v.gross > 0 ? (v.existingAnnual + pmt(x, v.rate + stress, months) * 12) / v.gross : 0,
  };
}

// ---------- 2. 내 집 마련 ----------
// v: price, costRate(%), loan, savings, monthly, returnPct, priceGrowthPct
function homePlan(v) {
  const needAt = t => v.price * Math.pow(1 + v.priceGrowthPct / 100, t / 12) * (1 + v.costRate / 100) - v.loan;
  const haveAt = t => grow(v.savings, v.returnPct, t / 12) + fvMonthly(v.monthly, v.returnPct, t);
  let months = null;
  for (let t = 0; t <= 600; t++) if (haveAt(t) >= needAt(t)) { months = t; break; }
  return { equityNow: needAt(0), gapNow: Math.max(0, needAt(0) - v.savings), months, priceAt: t => v.price * Math.pow(1 + v.priceGrowthPct / 100, t / 12) };
}

// ---------- 3. 은퇴 ----------
// v: age, retireAge, lifeAge, need(월 생활비, 현재가치), pension(월 연금, 현재가치), assets, monthly, preReturn, postReturn, inflation
function retirement(v) {
  const years = Math.max(0, v.retireAge - v.age), retYears = Math.max(0, v.lifeAge - v.retireAge);
  const infl = v.inflation / 100;
  const gapToday = Math.max(0, v.need - v.pension);
  const gapAtRetire = gapToday * Math.pow(1 + infl, years);
  const real = (1 + v.postReturn / 100) / (1 + infl) - 1;
  const m = Math.pow(1 + real, 1 / 12) - 1, N = retYears * 12;
  const corpus = m === 0 ? gapAtRetire * N : gapAtRetire * (1 - Math.pow(1 + m, -N)) / m;
  const assetsAt = grow(v.assets, v.preReturn, years);
  const projected = assetsAt + fvMonthly(v.monthly, v.preReturn, years * 12);
  const unit = fvMonthly(1, v.preReturn, years * 12);
  const neededMonthly = unit > 0 ? Math.max(0, (corpus - assetsAt) / unit) : 0;
  return { years, retYears, gapToday, gapAtRetire, corpus, projected, shortfall: corpus - projected, neededMonthly, corpusToday: corpus / Math.pow(1 + infl, years) };
}

// ---------- 4. 월세 vs 전세 ----------
// v: jeonse, jeonseLoan, jeonseRate, wolseDeposit, wolse, oppRate
function rentVsJeonse(v) {
  const opp = v.oppRate / 100 / 12;
  const jeonseMonthly = Math.max(0, v.jeonse - v.jeonseLoan) * opp + v.jeonseLoan * v.jeonseRate / 100 / 12;
  const wolseMonthly = v.wolse + v.wolseDeposit * opp;
  const diff = v.jeonse - v.wolseDeposit;
  const conversion = diff > 0 ? v.wolse * 12 / diff * 100 : 0; // 전월세 전환율(%)
  return { jeonseMonthly, wolseMonthly, cheaper: jeonseMonthly <= wolseMonthly ? "jeonse" : "wolse", gap: Math.abs(jeonseMonthly - wolseMonthly), conversion };
}

// ---------- 5. 절세 순서 ----------
// v: gross, pensionPaid(올해 연금저축+IRP 납입), homeless(무주택), householder(세대주), rentMonthly,
//    creditSpend, checkSpend (연간), subscriptionPaid(연간 청약 납입), isaLow(서민형)
function taxPlan(v, R = RULES) {
  const mr = marginalRate(v.gross);
  const steps = [];
  // 카드
  const threshold = v.gross * R.cardThresholdRate;
  const total = v.creditSpend + v.checkSpend;
  const creditOver = Math.max(0, v.creditSpend - threshold);
  const checkOver = Math.max(0, v.checkSpend - Math.max(0, threshold - v.creditSpend));
  const cardLimit = v.gross <= R.cardLimitIncome ? R.cardLimitLow : R.cardLimitHigh;
  const cardDeductNow = Math.min(cardLimit, creditOver * R.cardCreditRate + checkOver * R.cardCheckRate);
  // 같은 금액을 기준선 이후 전부 체크카드로 썼다면
  const overAll = Math.max(0, total - threshold);
  const cardDeductBest = Math.min(cardLimit, overAll * R.cardCheckRate);
  steps.push({ key: "card", title: "카드 쓰는 순서 바꾸기", cost: 0,
    now: cardDeductNow * mr, best: cardDeductBest * mr, threshold,
    detail: `연봉의 25%(${Math.round(threshold).toLocaleString("ko-KR")}원)까지는 혜택 좋은 신용카드, 그 이후는 체크카드·현금영수증(공제율 30%)` });
  // 월세
  if (v.rentMonthly > 0) {
    const ok = v.homeless && v.gross <= R.rentIncomeMax;
    const rate = v.gross <= R.pensionThreshold ? R.rentRateLow : R.rentRateHigh;
    steps.push({ key: "rent", title: "월세 세액공제 신청", cost: 0, eligible: ok,
      best: ok ? Math.min(v.rentMonthly * 12, R.rentCreditLimit) * rate : 0,
      detail: ok ? `연 월세의 ${Math.round(rate * 100)}% 돌려받아요 (한도 연 1,000만 원 월세까지)` : "총급여 8천만 원 이하 무주택 세대만 받을 수 있어요" });
  }
  // 연금저축 → IRP
  const pRate = v.gross <= R.pensionThreshold ? R.pensionRateLow : R.pensionRateHigh;
  const paid = Math.min(v.pensionPaid, R.pensionTotalLimit);
  const savingsPart = Math.max(0, R.pensionSavingsLimit - Math.min(paid, R.pensionSavingsLimit));
  const irpPart = Math.max(0, R.pensionTotalLimit - Math.max(paid, R.pensionSavingsLimit));
  steps.push({ key: "pension", title: "연금저축 600만 원 채우기", cost: savingsPart, best: savingsPart * pRate,
    detail: `납입액의 ${(pRate * 100).toFixed(1)}%를 세액공제로 돌려받아요. 55세 이후 연금으로 받는 돈이라 중도 해지하면 공제받은 세금을 다시 내요` });
  steps.push({ key: "irp", title: "IRP로 나머지 300만 원 채우기", cost: irpPart, best: irpPart * pRate,
    detail: "연금저축과 합쳐 연 900만 원까지 세액공제. 중도 인출이 더 까다로우니 여유 자금으로만" });
  // 주택청약
  const subOk = v.homeless && v.householder && v.gross <= R.housingSubIncomeMax;
  steps.push({ key: "sub", title: "주택청약 연 300만 원 넣기", cost: Math.max(0, R.housingSubLimit - v.subscriptionPaid), eligible: subOk,
    best: subOk ? Math.max(0, R.housingSubLimit - v.subscriptionPaid) * R.housingSubRate * mr : 0,
    detail: subOk ? "납입액의 40%를 소득에서 빼줘요. 내 집 마련 청약 자격도 함께 쌓여요" : "총급여 7천만 원 이하 무주택 세대주만 소득공제를 받아요. 청약 자격은 따로 쌓여요" });
  // ISA
  const isaFree = v.isaLow ? R.isaTaxFreeLow : R.isaTaxFree;
  steps.push({ key: "isa", title: "ISA 계좌로 투자하기", cost: null, best: R.isaToPensionBonus * pRate,
    detail: `수익 ${isaFree / 10000}만 원까지 비과세, 넘는 수익은 9.9% 분리과세. 만기 후 연금계좌로 옮기면 그해 300만 원 추가 세액공제(약 ${Math.round(R.isaToPensionBonus * pRate).toLocaleString("ko-KR")}원)` });
  return { marginal: mr, pensionRate: pRate, steps };
}

// ---------- 6. 적금·예금 ----------
function savingsInstallment(monthly, ratePct, months, taxFree) {
  const interest = monthly * (ratePct / 100 / 12) * months * (months + 1) / 2; // 단리 적금
  const tax = taxFree ? 0 : interest * RULES.interestTax;
  return { principal: monthly * months, interest, tax, net: monthly * months + interest - tax };
}
function deposit(amount, ratePct, months, taxFree, compound) {
  const interest = compound ? amount * (Math.pow(1 + ratePct / 100 / 12, months) - 1) : amount * ratePct / 100 * months / 12;
  const tax = taxFree ? 0 : interest * RULES.interestTax;
  return { principal: amount, interest, tax, net: amount + interest - tax };
}
function investCompound(initial, monthly, ratePct, years) {
  const total = grow(initial, ratePct, years) + fvMonthly(monthly, ratePct, years * 12);
  const paid = initial + monthly * years * 12;
  return { total, paid, gain: total - paid };
}

const api = { RULES, pmt, fvMonthly, grow, loanSchedule, marginalRate, taxableIncome, loanCapacity, homePlan, retirement, rentVsJeonse, taxPlan, savingsInstallment, deposit, investCompound };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MBCalc = api;
})(typeof window !== "undefined" ? window : globalThis);
