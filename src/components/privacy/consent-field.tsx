import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

export type ShownNotice = { id: string; number: number };

/** رابط النسخة التي ستُسجل مع الموافقة، ولو نُشرت أحدث منها. يُفتح في نافذة أخرى حتى لا يضيع ما كُتب في النموذج */
export const noticeLink = ({ number }: ShownNotice) => function NoticeLink(text: ReactNode) {
  return <Link href={`/privacy?version=${number}`} target="_blank" className="font-medium underline">{text}</Link>;
};

/** موافقة غير محددة مسبقًا، مع معرّف النسخة المعروضة ليُسجل مع الموافقة */
export function ConsentField({ notice, children }: { notice: ShownNotice; children: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="hidden" name="noticeId" value={notice.id} />
      <input type="checkbox" name="consent" required className="mt-1" />
      <span>{children}</span>
    </label>
  );
}
