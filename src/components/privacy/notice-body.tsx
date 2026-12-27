import { noticeBlocks } from "@/lib/privacy-text";

/** نص الإشعار بلغته. يُعرض نصًا فقط، فلا يُنفَّذ أي وسم كُتب فيه */
export function NoticeBody({ body }: { body: string }) {
  return (
    <div className="space-y-3 leading-7">
      {noticeBlocks(body).map((b, i) =>
        b.type === "heading" ? (
          <h2 key={i} className="pt-4 text-xl font-semibold">{b.text}</h2>
        ) : b.type === "text" ? (
          <p key={i}>{b.text}</p>
        ) : (
          <ul key={i} className="list-disc space-y-1 ps-6">
            {b.items.map((item, n) => <li key={n}>{item}</li>)}
          </ul>
        ),
      )}
    </div>
  );
}
