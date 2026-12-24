"use client";

import type { ReactNode } from "react";
import { secondaryButtonClass } from "@/components/ui";

/** زر إرسال يطلب التأكيد أولًا عند تمرير رسالة */
export function ConfirmButton({ message, children }: { message?: string; children: ReactNode }) {
  return (
    <button
      type="submit"
      className={secondaryButtonClass}
      onClick={(e) => {
        if (message && !window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
