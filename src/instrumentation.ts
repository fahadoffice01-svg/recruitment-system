/**
 * عند تشغيل الخادم نبدأ عمال البريد والمهام المجدولة (pg-boss) في العملية نفسها،
 * فلا حاجة إلى خادم إضافي. يمكن إيقافهم بالمتغير WORKER_ENABLED=false.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.WORKER_ENABLED === "false") return;
  const { startWorker } = await import("./lib/worker");
  // لا ننتظر: الخادم يبدأ باستقبال الطلبات حتى لو تأخر الاتصال بالطابور
  startWorker().catch((error) => console.error("[worker] failed to start", error));
}
