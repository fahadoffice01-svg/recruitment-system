"use client";

import type { ReactNode } from "react";
import { secondaryButtonClass } from "@/components/ui";
import { useReady } from "@/components/use-ready";

/** زر إرسال يطلب التأكيد أولًا عند تمرير رسالة */
export function ConfirmButton({ message, children }: { message?: string; children: ReactNode }) {
  const ready = useReady();
  return (
    <button
      type="submit"
      disabled={!!message && !ready}
      className={secondaryButtonClass}
      onClick={(e) => {
        if (message && !window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
