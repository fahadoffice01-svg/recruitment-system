import { connection } from "next/server";
import { CompanyLogo } from "@/components/company-logo";
import { listCompanies, pick } from "@/lib/jobs";

/** اسم الموقع في أعلى الصفحات: شعار الشركة أو اسمها إن كانت وحدها، واسم النظام للمجموعة */
export async function Brand({ locale, fallback }: { locale: string; fallback: string }) {
  await connection();
  const companies = await listCompanies();
  if (companies.length !== 1) return fallback;
  const [company] = companies;
  const name = pick(company, "name", locale);
  return company.logo ? <CompanyLogo logo={company.logo} name={name} className="h-9" /> : name;
}
