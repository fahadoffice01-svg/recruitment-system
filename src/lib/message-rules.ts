export const MESSAGE_MAX = 2000;

/** ما يُستبدل في الرسالة لكل مرشح */
export const MESSAGE_VARS = ["name", "job", "company"] as const;
export type MessageVars = Record<(typeof MESSAGE_VARS)[number], string>;
const KNOWN = new RegExp(`\\{\\{\\s*(${MESSAGE_VARS.join("|")})\\s*\\}\\}`, "g");

export const fillMessage = (body: string, vars: MessageVars) => body.replace(KNOWN, (_, key: keyof MessageVars) => vars[key]);
/** {{كلمة}} لا يعرفها النظام تصل إلى المرشح كما كُتبت، فتُرفض حيث لا يراها أحد قبل الإرسال */
export const hasUnknownVar = (body: string) => /\{\{|\}\}/.test(body.replace(KNOWN, ""));

/** قوالب يُبدأ بها، تُضاف بزر ثم تُعدّل كغيرها */
export const SUGGESTED_TEMPLATES = [
  {
    nameAr: "هل ما زلت مهتمًا؟",
    nameEn: "Are you still interested?",
    bodyAr: "مرحبًا {{name}}،\n\nنراجع الآن طلبك على وظيفة {{job}} في {{company}}. هل ما زلت مهتمًا بها؟\n\nيكفي أن ترد على هذه الرسالة من حسابك.",
    bodyEn: "Hello {{name}},\n\nWe are now reviewing your application for {{job}} at {{company}}. Are you still interested?\n\nYou can simply reply to this message from your account.",
  },
  {
    nameAr: "طلبك ما زال قيد المراجعة",
    nameEn: "Still under review",
    bodyAr: "مرحبًا {{name}}،\n\nطلبك على وظيفة {{job}} ما زال قيد المراجعة، وأخذت منا وقتًا أطول مما توقعنا. سنخبرك بالنتيجة فور صدورها.\n\nشكرًا لصبرك.",
    bodyEn: "Hello {{name}},\n\nYour application for {{job}} is still under review. It is taking us longer than we expected, and we will tell you the outcome as soon as we have it.\n\nThank you for your patience.",
  },
  {
    nameAr: "الاستعداد للمقابلة",
    nameEn: "Preparing for the interview",
    bodyAr: "مرحبًا {{name}}،\n\nنتطلع إلى مقابلتك بخصوص وظيفة {{job}}. جهّز مثالين من أعمالك السابقة لنتحدث عنهما، واكتب ما تريد أن تسألنا عنه.\n\nإن احتجت إلى أي ترتيب خاص في المقابلة فأخبرنا بالرد على هذه الرسالة.",
    bodyEn: "Hello {{name}},\n\nWe look forward to your interview for {{job}}. Please have two examples of your past work ready to talk about, and note down what you would like to ask us.\n\nIf you need any special arrangement for the interview, reply to this message and let us know.",
  },
  {
    nameAr: "موعد البدء وفترة الإشعار",
    nameEn: "Start date and notice period",
    bodyAr: "مرحبًا {{name}}،\n\nلنرتب الخطوات القادمة في وظيفة {{job}}، متى تستطيع أن تبدأ العمل؟ وهل لديك فترة إشعار في عملك الحالي؟",
    bodyEn: "Hello {{name}},\n\nTo plan the next steps for {{job}}, when could you start? Do you have a notice period in your current job?",
  },
];

/** المراسلة لطلب نشط أو معيّن. بعد الرفض أو السحب تبقى مقروءة للطرفين */
export const MESSAGE_STATUSES = ["ACTIVE", "HIRED"] as const;
export const openToMessages = (status: string) => (MESSAGE_STATUSES as readonly string[]).includes(status);
