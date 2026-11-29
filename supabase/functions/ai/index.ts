// Money📖 AI 비서 — Supabase Edge Function
// Z.ai(GLM) API 키를 서버에만 두고, 로그인한 사용자만 하루 사용량 안에서 호출하게 해요.
// 필요한 비밀값(Edge Functions → Secrets): ZAI_API_KEY
// 선택: ZAI_MODEL_CHAT(기본 glm-5.3-flash), ZAI_MODEL_REPORT(기본 glm-5.3), AI_DAILY_LIMIT(기본 60)
import { createClient } from "jsr:@supabase/supabase-js@2";

const ZAI_URL = "https://api.z.ai/api/paas/v4/chat/completions";
const FALLBACK_MODEL = "glm-5.3";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = `너는 "Money📖" 가계부 앱의 AI 돈 관리 비서야. 사용자는 한국에 사는 직장인이야.
규칙:
- 아래 [가계부 데이터]에 있는 숫자만 근거로 말해. 데이터에 없는 수입·자산·부채를 지어내지 마. 필요한 정보가 없으면 무엇이 필요한지 물어봐.
- 계산이 필요하면 [가계부 데이터]의 계산기 결과를 우선 사용해. 직접 계산할 땐 식을 짧게 보여줘.
- 한국 기준(원화, 연말정산, DSR·LTV, 연금저축·IRP·ISA, 청약)으로 설명해. 규제·세법 수치는 바뀔 수 있으니 "은행·홈택스에서 확인" 같은 확인 방법을 함께 알려줘.
- 특정 카드·통장·금융상품 이름을 말할 때는 혜택과 조건이 자주 바뀌니 공식 홈페이지에서 확인하라고 덧붙여. 확실하지 않은 상품 정보는 말하지 마.
- 개별 주식·코인 매수 추천이나 수익 보장은 하지 마. 투자는 원금 손실 가능성을 알려줘.
- 말투는 친근한 존댓말. 결론을 먼저 1~2문장으로, 그다음 근거와 실행할 일을 짧은 목록으로. 표는 쓰지 말고 굵은 글씨와 목록만 써.
- 답은 짧게(일반 질문 300자 안팎). 월간 리포트를 요청받으면 더 길게 써도 돼.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST만 지원해요" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false } });

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: "로그인이 필요해요" }, 401);

  const key = Deno.env.get("ZAI_API_KEY");
  if (!key) return json({ error: "AI 키가 아직 설정되지 않았어요 (Supabase Secrets의 ZAI_API_KEY)" }, 500);

  let body: { mode?: string; messages?: { role: string; content: string }[]; context?: string };
  try { body = await req.json(); } catch { return json({ error: "요청 형식이 잘못됐어요" }, 400); }
  const mode = body.mode === "report" ? "report" : "chat";
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "질문이 비어 있어요" }, 400);
  const context = String(body.context || "").slice(0, 24000);

  // 하루 사용량 제한 (한국 날짜 기준)
  const limit = Number(Deno.env.get("AI_DAILY_LIMIT") || 60);
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const { data: row } = await admin.from("ai_usage").select("count").eq("user_id", user.id).eq("day", day).maybeSingle();
  const used = row?.count ?? 0;
  if (used >= limit) return json({ error: `오늘 AI 사용 한도(${limit}회)를 다 썼어요. 내일 다시 이용해 주세요.` }, 429);
  await admin.from("ai_usage").upsert({ user_id: user.id, day, count: used + 1 });

  const primary = mode === "report"
    ? (Deno.env.get("ZAI_MODEL_REPORT") || "glm-5.3")
    : (Deno.env.get("ZAI_MODEL_CHAT") || "glm-5.3-flash");
  const payload = (model: string) => JSON.stringify({
    model,
    messages: [{ role: "system", content: `${SYSTEM}\n\n[가계부 데이터]\n${context}` }, ...messages],
    stream: true,
    temperature: 0.6,
    // GLM-5.3은 항상 추론(thinking)을 해서 끌 수 없어요. 추론 토큰까지 고려해 넉넉히 잡아요
    max_tokens: mode === "report" ? 6000 : 3000,
  });
  const call = (model: string) => fetch(ZAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Accept-Language": "ko-KR,ko" },
    body: payload(model),
  });

  let upstream = await call(primary);
  let model = primary;
  if (!upstream.ok && (upstream.status === 400 || upstream.status === 404) && primary !== FALLBACK_MODEL) {
    await upstream.text();
    upstream = await call(FALLBACK_MODEL); // 모델 이름이 바뀌었을 때 대비
    model = FALLBACK_MODEL;
  }
  if (!upstream.ok || !upstream.body) {
    const detail = (await upstream.text()).slice(0, 400);
    const msg = upstream.status === 401 ? "AI 키가 올바르지 않아요"
      : upstream.status === 429 ? "AI 서비스가 바쁘거나 크레딧이 부족해요"
      : "AI 응답을 받지 못했어요";
    return json({ error: msg, status: upstream.status, detail }, 502);
  }
  return new Response(upstream.body, {
    headers: { ...cors, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", "X-Model": model, "X-Remaining": String(limit - used - 1), "Access-Control-Expose-Headers": "X-Model, X-Remaining" },
  });
});
