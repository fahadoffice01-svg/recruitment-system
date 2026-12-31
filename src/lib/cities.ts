/** مدينة بالاسم الموحد. الدولة رمز ISO، والأسماء الأخرى كتابات شائعة للمدينة نفسها */
type City = { ar: string; en: string; country: string; also?: string[] };

const SA: [ar: string, en: string, ...also: string[]][] = [
  ["الرياض", "Riyadh", "Al Riyadh", "Ar Riyadh"],
  ["جدة", "Jeddah", "Jedda", "Jiddah"],
  ["مكة المكرمة", "Makkah", "مكة", "Mecca", "Makkah Al Mukarramah"],
  ["المدينة المنورة", "Madinah", "المدينة", "Medina", "Madina", "Al Madinah", "Al Madinah Al Munawwarah"],
  ["الدمام", "Dammam", "Ad Dammam", "Al Dammam"],
  ["الخبر", "Al Khobar", "Al Khubar"],
  ["الظهران", "Dhahran", "Al Dhahran", "Az Zahran"],
  ["الجبيل", "Jubail", "Al Jubail"],
  ["الأحساء", "Al Ahsa", "الاحساء", "الحساء", "Al Hasa"],
  ["الهفوف", "Al Hofuf", "Al Hufuf"],
  ["القطيف", "Qatif", "Al Qatif"],
  ["رأس تنورة", "Ras Tanura"],
  ["بقيق", "Abqaiq", "Buqayq"],
  ["الخفجي", "Al Khafji"],
  ["حفر الباطن", "Hafar Al Batin", "Hafr Al Batin"],
  ["الطائف", "Taif", "Al Taif", "At Taif"],
  ["رابغ", "Rabigh"],
  ["مدينة الملك عبدالله الاقتصادية", "King Abdullah Economic City", "KAEC", "مدينة الملك عبد الله الاقتصادية"],
  ["الليث", "Al Lith"],
  ["القنفذة", "Al Qunfudhah"],
  ["ينبع", "Yanbu"],
  ["العلا", "Al Ula"],
  ["بدر", "Badr"],
  ["بريدة", "Buraydah", "Buraidah"],
  ["عنيزة", "Unaizah", "Onaizah"],
  ["الرس", "Ar Rass", "Al Rass"],
  ["البكيرية", "Al Bukayriyah"],
  ["حائل", "Hail", "Ha'il"],
  ["تبوك", "Tabuk", "Tabouk"],
  ["نيوم", "NEOM"],
  ["ضباء", "Duba", "Dhuba"],
  ["الوجه", "Al Wajh"],
  ["أملج", "Umluj"],
  ["سكاكا", "Sakaka", "Sakakah"],
  ["دومة الجندل", "Dumat Al Jandal"],
  ["القريات", "Al Qurayyat", "Gurayat"],
  ["عرعر", "Arar"],
  ["رفحاء", "Rafha"],
  ["طريف", "Turaif"],
  ["أبها", "Abha"],
  ["خميس مشيط", "Khamis Mushait", "Khamis Mushayt"],
  ["بيشة", "Bisha", "Bishah"],
  ["محايل عسير", "Muhayil Asir", "محايل", "Muhayil"],
  ["النماص", "Al Namas"],
  ["جازان", "Jazan", "جيزان", "Jizan", "Gizan"],
  ["صبيا", "Sabya"],
  ["أبو عريش", "Abu Arish"],
  ["صامطة", "Samtah"],
  ["نجران", "Najran"],
  ["شرورة", "Sharurah"],
  ["الباحة", "Al Baha", "Al Bahah"],
  ["بلجرشي", "Baljurashi"],
  ["الخرج", "Al Kharj"],
  ["الدرعية", "Diriyah", "Ad Diriyah"],
  ["المجمعة", "Al Majmaah"],
  ["الزلفي", "Az Zulfi", "Al Zulfi"],
  ["شقراء", "Shaqra"],
  ["الدوادمي", "Ad Dawadmi", "Al Dawadmi"],
  ["عفيف", "Afif"],
  ["القويعية", "Al Quwayiyah"],
  ["الأفلاج", "Al Aflaj"],
  ["وادي الدواسر", "Wadi Ad Dawasir", "Wadi Al Dawasir"],
];

/**
 * ما يُقترح عند الكتابة. القائمة ليست مغلقة: مدينة ليست فيها تُقبل كما كُتبت، وتدخل التصفية بنصها.
 * الاسم العربي هو المحفوظ في قاعدة البيانات، فلا يُغيَّر اسم موجود دون ترحيل بيانات.
 */
export const CITIES: readonly City[] = [
  ...SA.map(([ar, en, ...also]) => ({ ar, en, also, country: "SA" })),
  { ar: "دبي", en: "Dubai", country: "AE" },
  { ar: "أبوظبي", en: "Abu Dhabi", country: "AE", also: ["أبو ظبي"] },
  { ar: "الشارقة", en: "Sharjah", country: "AE" },
  { ar: "الدوحة", en: "Doha", country: "QA" },
  { ar: "المنامة", en: "Manama", country: "BH" },
  { ar: "مدينة الكويت", en: "Kuwait City", country: "KW", also: ["الكويت", "Kuwait"] },
  { ar: "مسقط", en: "Muscat", country: "OM" },
  { ar: "القاهرة", en: "Cairo", country: "EG" },
];

/** توحيد الكتابة كدالة text_key في قاعدة البيانات، مع عدّ الشرطة مسافة */
export const cityKey = (value: string) =>
  value.replace(/-/g, " ").replace(/\s+/g, " ").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");

/** كل كتابة معروفة للمدينة، ومنها الاسم اللاتيني بأداة التعريف متصلة أو محذوفة */
export const cityKeys = (city: City) => [
  ...new Set([city.ar, city.en, ...(city.also ?? [])].map(cityKey).flatMap((k) => (k.startsWith("al ") ? [k, k.slice(3), `al${k.slice(3)}`] : [k]))),
];

const byKey = new Map(CITIES.flatMap((city) => cityKeys(city).map((key) => [key, city] as const)));

export const findCity = (value: string | null | undefined): City | undefined => (value ? byKey.get(cityKey(value)) : undefined);

/** الاسم الذي يُحفظ: الموحد إن عُرفت المدينة، وإلا ما كُتب */
export const canonicalCity = (value: string) => findCity(value)?.ar ?? value.replace(/\s+/g, " ").trim();

/** الاسم الذي يُعرض بلغة الصفحة */
export function cityName<T extends string | null | undefined>(value: T, locale: string): T | string {
  const city = findCity(value);
  return city ? (locale === "ar" ? city.ar : city.en) : value;
}

const bare = (name: string) => name.replace(/^al[ -]/i, "");
const spellings = (city: City) => [city.ar, city.en, ...(city.also ?? [])].map(bare);

/**
 * تصفية المتقدمين بالمدينة. من كتب الحي مع المدينة يبقى بأي كتابة لها،
 * وبداية الاسم تكفي (Riy أو جد)، لأن المحفوظ هو الاسم العربي وحده.
 */
export function cityWhere(value: string) {
  const key = cityKey(value);
  const city = byKey.get(key);
  const names = city ? spellings(city) : [value.trim(), ...(key.length > 1 ? CITIES.filter((c) => cityKeys(c).some((k) => k.startsWith(key))).map((c) => c.ar) : [])];
  return { OR: [...new Set(names)].map((name) => ({ city: { contains: name, mode: "insensitive" as const } })) };
}

type JobPlace = { location: string; otherLocations: readonly string[] };

export const MAX_OTHER_CITIES = 9;

/** المدن الأخرى بأسمائها الموحدة، بلا تكرار ولا مدينة الوظيفة الأولى */
export const otherCities = (location: string, others: readonly string[]) => [...new Set(others.map(canonicalCity))].filter((c) => c && c !== canonicalCity(location));

/** كل مدن الوظيفة، وأولها الأساسية */
export const jobCities = (job: JobPlace) => [job.location, ...job.otherLocations].filter(Boolean);

/** مدينة العرض ما زالت من مدن الوظيفة. وفي وظيفة بمدينة واحدة يكفي ألا يُذكر غيرها */
export function isOfferCity(city: string | null, job: JobPlace) {
  const cities = jobCities(job);
  return city === null ? cities.length < 2 : cities.includes(city);
}

export const cityNames = (cities: readonly string[], locale: string) => cities.map((c) => cityName(c, locale)).join(locale === "ar" ? "، " : ", ");
