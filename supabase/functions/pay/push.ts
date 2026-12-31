// 기록 알림 (웹 푸시) — 앱이 닫혀 있어도 폰으로 와요. 비밀값(공용): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY
import webpush from "npm:web-push@3.6.7";
// deno-lint-ignore no-explicit-any
type Any = any;
export type Msg = { title: string; body: string; url?: string; tag?: string };

export async function push(admin: Any, user: string, msg: Msg): Promise<number> {
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), prv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !prv) return 0;
  const { data: subs } = await admin.from("pay_push_subs").select("id,endpoint,p256dh,auth").eq("user_id", user);
  if (!subs?.length) return 0;
  webpush.setVapidDetails("https://mjnuguri.github.io/moneybook/", pub, prv);
  const sent = await Promise.all(subs.map(async (s: Any) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 6 * 3600, urgency: "high" });
      await admin.from("pay_push_subs").update({ last_ok: new Date().toISOString() }).eq("id", s.id);
      return 1;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("pay_push_subs").delete().eq("id", s.id);   // 끝난 구독
      else console.error("push fail", code, String((e as Error).message || e).slice(0, 200));
      return 0;
    }
  }));
  return sent.reduce((a: number, b: number) => a + b, 0);
}
