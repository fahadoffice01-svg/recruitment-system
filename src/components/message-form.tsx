"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import type { MessageState } from "@/actions/messages";
import { TemplateInsert, type InsertableTemplate } from "@/components/template-insert";
import { FormError, buttonClass, inputClass } from "@/components/ui";
import { MESSAGE_MAX } from "@/lib/message-rules";

type Props = {
  action: (prev: MessageState, formData: FormData) => Promise<MessageState>;
  locale: string;
  applicationId: string;
  /** وقت آخر رسالة ظاهرة، فلا يُعدّ مجابًا ما وصل بعد فتح الصفحة */
  seen?: string;
  label: string;
  templates?: InsertableTemplate[];
};

/** كتابة رسالة، من فريق التوظيف أو من المتقدم. النص يبقى عند الخطأ ويُفرَّغ بعد الإرسال */
export function MessageForm({ action, locale, applicationId, seen, label, templates = [] }: Props) {
  const t = useTranslations("Messages");
  const [state, dispatch, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  // العودة إلى صفحة أُخفيت تعيد تشغيل الأثر، فيُفرَّغ النموذج مرة واحدة لكل إرسال ولا تضيع مسودة كُتبت بعده
  const cleared = useRef<MessageState>(undefined);
  useEffect(() => {
    if (!state?.ok || cleared.current === state) return;
    cleared.current = state;
    ref.current?.reset();
  }, [state]);
  return (
    <form
      action={dispatch}
      ref={ref}
      data-message-form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="applicationId" value={applicationId} />
      {seen ? <input type="hidden" name="seen" value={seen} /> : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <TemplateInsert templates={templates} />
      <textarea name="message" required maxLength={MESSAGE_MAX} rows={3} aria-label={label} placeholder={label} className={`${inputClass} [unicode-bidi:plaintext]`} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass}>{t("send")}</button>
        {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("sent")}</p> : null}
      </div>
    </form>
  );
}
