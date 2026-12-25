import Image from "next/image";
import { logoUrl } from "@/lib/logo-type";

/** شعار الشركة على خلفية بيضاء، فيبقى واضحًا في الوضع الداكن. الاسم نص بديل، ولونه محدد لأن next/image يخفيه حتى يفشل التحميل */
export function CompanyLogo({ logo, name, className = "h-12" }: { logo: string; name: string; className?: string }) {
  return <Image src={logoUrl(logo)} alt={name} width={192} height={48} unoptimized style={{ color: "#0f172a" }} className={`w-auto max-w-48 rounded-md bg-white object-contain p-1 ${className}`} />;
}
