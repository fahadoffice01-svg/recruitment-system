/**
 * عند تشغيل الخادم نبدأ عمال البريد والمهام المجدولة (pg-boss) في العملية نفسها،
 * فلا حاجة إلى خادم إضافي. يمكن إيقافهم بالمتغير WORKER_ENABLED=false.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.WORKER_ENABLED === "false") return;
  const { startWorker } = await import("./lib/worker");
  const { getBoss } = await import("./lib/queue");
  // لا ننتظر: الخادم يبدأ باستقبال الطلبات حتى لو تأخر الاتصال بالطابور
  void (async () => {
    // قاعدة البيانات قد تعمل بعد التطبيق، كما بعد إعادة تشغيل الخادم. بلا إعادة المحاولة يتوقف البريد والأتمتة بصمت
    for (;;) {
      const error = await getBoss().then(() => null, (e: unknown) => e ?? "unknown");
      if (!error) break;
      console.error("[worker] queue unavailable, retrying in 10s:", error instanceof Error ? error.message : error);
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
    await startWorker();
  })().catch((error) => console.error("[worker] failed to start", error));
}
