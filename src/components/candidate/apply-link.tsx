"use client";

import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { cleanSource } from "@/lib/source";

/** زر التقديم يحمل مصدر الزيارة (مثل linkedin) إلى نموذج التقديم */
export function ApplyLink({ slug, label, className }: { slug: string; label: string; className: string }) {
  const params = useSearchParams();
  const source = cleanSource(params.get("source") ?? params.get("utm_source"));
  const href = `/careers/${slug}/apply${source ? `?source=${source}` : ""}`;
  return <Link href={href} className={className}>{label}</Link>;
}
