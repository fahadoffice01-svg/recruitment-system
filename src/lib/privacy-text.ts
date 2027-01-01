/** نص إشعار الخصوصية: عرضه، والنص المبدئي لنسخة لم تكتب الشركة إشعارها بعد */

export type NoticeBlock = { type: "heading"; text: string } | { type: "text"; text: string } | { type: "list"; items: string[] };

/** سطر يبدأ بـ ## عنوان، وبـ - بند في قائمة، وغيرهما فقرة */
export function noticeBlocks(body: string): NoticeBlock[] {
  const blocks: NoticeBlock[] = [];
  for (const line of body.split(/\r?\n/).map((l) => l.trim())) {
    const last = blocks.at(-1);
    if (!line) continue;
    if (line.startsWith("## ")) blocks.push({ type: "heading", text: line.slice(3) });
    else if (!line.startsWith("- ")) blocks.push({ type: "text", text: line });
    else if (last?.type === "list") last.items.push(line.slice(2));
    else blocks.push({ type: "list", items: [line.slice(2)] });
  }
  return blocks;
}

const arUnit = (n: number, [one, two, few, many, other]: string[]) => {
  switch (new Intl.PluralRules("ar").select(n)) {
    case "one":
      return one;
    case "two":
      return two;
    case "few":
      return `${n} ${few}`;
    case "many":
      return `${n} ${many}`;
    default:
      return `${n} ${other}`;
  }
};
const arMonths = (n: number) => arUnit(n, ["شهر واحد", "شهرين", "أشهر", "شهرًا", "شهر"]);
const arDays = (n: number) => arUnit(n, ["يوم واحد", "يومين", "أيام", "يومًا", "يوم"]);
const en = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/**
 * يصف ما يفعله النظام فعلًا، ويترك ما لا يعرفه (هوية الجهة وموقع الخوادم والأساس النظامي) لمراجعة الشركة.
 * null في المدة يعني أن الحذف التلقائي متوقف.
 */
export function defaultNotice({ months, days }: { months: number | null; days: number | null }): { bodyAr: string; bodyEn: string } {
  return {
    bodyAr: `يوضح هذا الإشعار كيف نستخدم بياناتك عندما تنشئ حسابًا أو تتقدم إلى وظيفة هنا.

## البيانات التي نجمعها
- بيانات الحساب: الاسم والبريد الإلكتروني وكلمة مرور تُحفظ مشفرة.
- بيانات الملف: الجوال والمدينة وسنوات الخبرة والروابط المهنية، وكلها اختيارية.
- بيانات التقديم: السيرة الذاتية وإجاباتك عن أسئلة الوظيفة، والرسالة التعريفية إن كتبتها.
- ما ينتج عن التوظيف: مواعيد المقابلات وتقييمها، والعرض الوظيفي، ومراسلاتك مع فريق التوظيف، والمستندات التي نطلبها منك في مراحل لاحقة.

الاسم والبريد والسيرة وأسئلة الوظيفة لازمة للتقديم، ولا يمكننا استقبال طلبك بدونها.

## لماذا نستخدمها
نستخدم بياناتك للتوظيف فقط: دراسة طلبك، والتواصل معك، وترتيب المقابلات، وإعداد العرض. ويكون ذلك بموافقتك عند إنشاء الحساب وعند كل تقديم.

## كيف يُتخذ القرار
- إجابة لا تحقق شرطًا إلزاميًا في الوظيفة تستبعد الطلب تلقائيًا.
- ننبه فريق التوظيف إن تشابه الجوال، أو الاسم والمدينة، بين حسابين. التنبيه للمراجعة فقط ولا يستبعد أحدًا.
- قد تُرتَّب الطلبات بنقاط محسوبة من إجاباتك. النقاط للترتيب فقط، ولا يُرفض طلب بسببها تلقائيًا.

## من يطلع عليها
- فريق التوظيف والمدير المباشر والمقيّمون في الشركة صاحبة الوظيفة، ومن يدير التوظيف في مجموعتها.
- إن وافقت على بنك المواهب، يرى فريق التوظيف في الشركات المذكورة في موافقتك ملفك وسيرك، وقد يدعوك إلى التقديم.
- من يعتمد العرض الوظيفي يرى اسمك وراتب العرض.
- عند تعيينك قد تُنقل بياناتك إلى أنظمة الموارد البشرية في الشركة. وقد يصل إلى أنظمتها المتصلة وضع الطلبات دون أسماء أصحابها.
- لا نبيع بياناتك، ولا نرسل سيرتك إلى خدمة خارجية لتحليلها.

## مدة الاحتفاظ
- ${months ? `تُحذف الطلبات المرفوضة والمنسحبة بعد ${arMonths(months)}، ومعها السير غير المرتبطة بأي طلب.` : "لا يوجد حذف تلقائي للطلبات المغلقة حاليًا، ويمكنك حذف حسابك في أي وقت."}
- ${days ? `تُحذف المستندات المرفوعة في المراحل بعد ${arDays(days)} من رفض الطلب أو سحبه.` : "تُحذف المستندات المرفوعة في المراحل مع حذف الطلب."}
- إن وافقت على بنك المواهب، وهي موافقة مستقلة واختيارية، يبقى ملفك وسيرك لوظائف قادمة حتى تنتهي مدتها أو تسحبها.
- يبقى حسابك وطلبك القائم وبيانات تعيينك حتى تحذف الحساب.
- قد تبقى نسخة من المحذوف في النسخ الاحتياطية حتى تنتهي مدتها.
- نحتفظ بأعداد عامة عن كل وظيفة لا تدل عليك، وبسجل للإجراءات في النظام برموز داخلية دون اسمك أو بيانات تواصلك.

## حقوقك
- الاطلاع على بياناتك وتنزيل نسخة منها من صفحة ملفك الشخصي.
- تصحيح بياناتك من الصفحة نفسها.
- سحب طلبك من صفحة حسابك.
- سحب موافقتك وحذف حسابك وبياناتك من صفحة ملفك الشخصي.
- طلب ما لا تجده في هذه الصفحات، أو الاعتراض، من صفحة ملفك الشخصي أو بالتواصل معنا. نرد خلال 30 يومًا، وقد نمددها مرة واحدة مع بيان السبب.
- نحتفظ بسجل طلبك وتاريخه ونتيجته إثباتًا للرد، ويُمحى النص واسمك من طلب أرسلته من حسابك عند حذف الحساب. ولمحوهما من طلب أرسلته بغيره تواصل معنا.
- تقديم شكوى إلى الهيئة السعودية للبيانات والذكاء الاصطناعي (سدايا).`,
    bodyEn: `This notice explains how we use your data when you create an account or apply for a job here.

## Data we collect
- Account data: your name, email address and a password stored in encrypted form.
- Profile data: mobile number, city, years of experience and professional links, all optional.
- Application data: your resume, your answers to the job questions, and a cover letter if you write one.
- Data created during hiring: interview times and evaluations, the job offer, your messages with the hiring team, and documents we ask you for in later stages.

Your name, email, resume and the job questions are needed to apply. We cannot receive your application without them.

## Why we use it
We use your data for recruitment only: to review your application, contact you, arrange interviews and prepare an offer. We do so with your consent, given when you create an account and each time you apply.

## How decisions are made
- An answer that does not meet a mandatory job requirement excludes the application automatically.
- The hiring team is alerted when two accounts share a mobile number, or a name and city. The alert is for review only and excludes no one.
- Applications may be sorted by points calculated from your answers. Points are for sorting only and never reject an application automatically.

## Who can see it
- The hiring team, hiring manager and interviewers of the company that posted the job, and those who manage hiring in its group.
- If you agree to join the talent pool, the hiring teams of the companies named in your consent can see your profile and resumes, and may invite you to apply.
- Those who approve a job offer see your name and the offered salary.
- If you are hired, your data may be transferred to the company's HR systems. Its connected systems may also receive the status of applications, without applicants' names.
- We do not sell your data or send your resume to an outside service for analysis.

## How long we keep it
- ${months ? `Rejected and withdrawn applications are deleted after ${en(months, "month")}, along with resumes not attached to any application.` : "Closed applications are not deleted automatically at present. You can delete your account at any time."}
- ${days ? `Documents uploaded during the stages are deleted ${en(days, "day")} after an application is rejected or withdrawn.` : "Documents uploaded during the stages are deleted with the application."}
- If you agree to join the talent pool, which is a separate and optional consent, your profile and resumes stay for future jobs until it ends or you withdraw it.
- Your account, open applications and hiring data remain until you delete the account.
- Deleted data may remain in backups until those expire.
- We keep general counts for each job that do not identify you, and a log of actions in the system that uses internal codes, without your name or contact details.

## Your rights
- View your data and download a copy of it from your profile page.
- Correct your data on the same page.
- Withdraw an application from your account page.
- Withdraw your consent and delete your account and data from your profile page.
- Object, or ask for anything you cannot find on these pages, from your profile page or by contacting us. We reply within 30 days, and may extend this once and tell you why.
- We keep a record of your request, its dates and its outcome as proof of our reply. For a request sent from your account, its text and your name are erased when you delete the account. For a request sent another way, contact us to erase them.
- Complain to the Saudi Data and Artificial Intelligence Authority (SDAIA).`,
  };
}
