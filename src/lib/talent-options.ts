import "server-only";
import { getFormatter, getTranslations } from "next-intl/server";
import { db } from "@/lib/db";
import { GROUP, type PoolOption } from "@/lib/talent-pool";

// منفصل عن talent-pool.ts لأن الترجمة لا تعمل في المهام الخلفية

/** ما يمكن للمتقدم الموافقة عليه الآن: كل شركة تستخدم بنك المواهب، والمجموعة كلها إن زادت على واحدة */
export async function poolOptions(locale: string): Promise<PoolOption[]> {
  const [t, format, companies] = await Promise.all([
    getTranslations({ locale, namespace: "TalentPool" }),
    getFormatter({ locale }),
    db.company.findMany({ where: { archivedAt: null, talentPoolMonths: { gt: 0 } }, orderBy: { createdAt: "asc" }, select: { id: true, nameAr: true, nameEn: true, talentPoolMonths: true } }),
  ]);
  const options = companies.map((c) => {
    const name = locale === "ar" ? c.nameAr : c.nameEn;
    return { target: c.id, companyIds: [c.id], name, months: c.talentPoolMonths, text: t("consent", { name, months: c.talentPoolMonths }) };
  });
  if (options.length < 2) return options;
  // أقصر مدة بين الشركات، فلا يبقى الملف عند إحداها أكثر مما اختارت
  const months = Math.min(...options.map((o) => o.months));
  const group = t("group");
  return [...options, { target: GROUP, companyIds: options.map((o) => o.target), name: group, months, text: t("consent", { name: `${group} (${format.list(options.map((o) => o.name))})`, months }) }];
}

/** ما لم تشمله موافقة قائمة */
export function uncovered(options: PoolOption[], live: { companyIds: string[] }[]): PoolOption[] {
  const covered = new Set(live.flatMap((c) => c.companyIds));
  return options.filter((o) => o.companyIds.some((id) => !covered.has(id)));
}

/** الموافقة من النموذج، أو null إن لم يوافق أو تغيّر العرض بعد فتح الصفحة: لا نسجل إلا نصًا رآه كما هو */
export async function chosenOption(formData: FormData, locale: string): Promise<PoolOption | null> {
  if (formData.get("pool") !== "on") return null;
  const target = String(formData.get("poolTarget") ?? "");
  const option = (await poolOptions(locale)).find((o) => o.target === target);
  return option && option.text === String(formData.get("poolText") ?? "") ? option : null;
}
