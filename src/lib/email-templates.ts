/**
 * قوالب البريد الافتراضية بلغتين. يمكن لفريق الموارد البشرية تعديل أي قالب
 * من لوحة التحكم، ويُحفظ التعديل في جدول EmailTemplate ويأخذ الأولوية.
 * المتغيرات تُكتب بالشكل {{name}} وتُستبدل بقيم مهرَّبة (escaped).
 */
export const EMAIL_EVENTS = {
  "auth.password_reset": {
    audience: "user",
    vars: ["name", "link"],
    subjectAr: "إعادة تعيين كلمة المرور",
    subjectEn: "Reset your password",
    bodyAr: "مرحبًا {{name}}،\n\nوصلنا طلب لإعادة تعيين كلمة مرور حسابك. افتح الرابط أدناه خلال ساعة واحدة لاختيار كلمة مرور جديدة.\n\nإن لم تطلب ذلك فتجاهل هذه الرسالة، ولن يتغير شيء في حسابك.",
    bodyEn: "Hello {{name}},\n\nWe received a request to reset your account password. Open the link below within one hour to choose a new one.\n\nIf you didn't ask for this, ignore this email and nothing will change.",
  },
  "auth.security_changed": {
    audience: "user",
    vars: ["name", "change", "time"],
    subjectAr: "تغيير في أمان حسابك",
    subjectEn: "A change to your account security",
    bodyAr: "مرحبًا {{name}}،\n\n{{change}} في حسابك، في {{time}}.\n\nإن لم تكن أنت فغيّر كلمة المرور فورًا من «نسيت كلمة المرور»، وأبلغ مسؤول النظام في الشركة.",
    bodyEn: "Hello {{name}},\n\n{{change}} for your account on {{time}}.\n\nIf this wasn't you, change your password now with “Forgot password” and tell the company's system administrator.",
  },
  "auth.emergency_login": {
    audience: "staff",
    vars: ["email", "time"],
    subjectAr: "دخول بحساب الطوارئ",
    subjectEn: "Emergency account sign-in",
    bodyAr: "دخل حساب الطوارئ {{email}} إلى النظام بكلمة مرور في {{time}}.\n\nإن لم يكن ذلك متوقعًا فغيّروا كلمة مروره فورًا وراجعوا سجل النشاط.",
    bodyEn: "The emergency account {{email}} signed in with a password on {{time}}.\n\nIf this was not expected, change its password now and check the activity log.",
  },
  "api.key_expiring": {
    audience: "staff",
    vars: ["key", "date", "link"],
    subjectAr: "مفتاح الربط «{{key}}» ينتهي قريبًا",
    subjectEn: "API key “{{key}}” expires soon",
    bodyAr: "ينتهي مفتاح الربط «{{key}}» في {{date}}، ثم يتوقف النظام المتصل به عن قراءة البيانات.\n\nأنشئ مفتاحًا جديدًا وضعه في النظام الآخر، ثم أوقف القديم.",
    bodyEn: "The API key “{{key}}” expires on {{date}}. After that, the connected system can no longer read data.\n\nCreate a new key, put it in the other system, then revoke the old one.",
  },
  "webhook.disabled": {
    audience: "staff",
    vars: ["name", "link"],
    subjectAr: "توقفت الإشعارات إلى «{{name}}»",
    subjectEn: "Notifications to “{{name}}” have stopped",
    bodyAr: "لم يستجب «{{name}}» منذ يوم كامل رغم تكرار المحاولة، فأوقفنا الإشعارات الفورية إليه.\n\nراجع سجل الإرسال، ثم شغّله بعد إصلاح الخلل واضغط «إعادة كل ما فشل». ما حدث أثناء التوقف يقرؤه النظام الآخر من واجهة الربط.",
    bodyEn: "“{{name}}” has not accepted any notification for a full day despite repeated attempts, so we stopped sending to it.\n\nCheck the delivery log, then turn it on again once the problem is fixed and choose “Retry all failed”. The other system can read what happened meanwhile from the API.",
  },
  "application.received": {
    audience: "candidate",
    vars: ["name", "job", "link"],
    subjectAr: "استلمنا طلبك: {{job}}",
    subjectEn: "We received your application: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nشكرًا لتقديمك على وظيفة {{job}}. سيراجع فريق التوظيف طلبك، ويمكنك متابعة حالته من حسابك في أي وقت.",
    bodyEn: "Hello {{name}},\n\nThank you for applying for {{job}}. Our hiring team will review your application, and you can follow its status from your account at any time.",
  },
  "application.new": {
    audience: "staff",
    vars: ["candidate", "job", "link"],
    subjectAr: "طلب جديد: {{candidate}} على {{job}}",
    subjectEn: "New application: {{candidate}} for {{job}}",
    bodyAr: "وصل طلب جديد من {{candidate}} على وظيفة {{job}}.",
    bodyEn: "{{candidate}} applied for {{job}}.",
  },
  "application.rejected": {
    audience: "candidate",
    vars: ["name", "job", "link"],
    subjectAr: "بخصوص طلبك على {{job}}",
    subjectEn: "About your application for {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nنشكرك على اهتمامك بوظيفة {{job}} والوقت الذي منحته لنا. بعد المراجعة قررنا عدم المضي في طلبك هذه المرة، ونتمنى أن نراك متقدمًا على وظائف أخرى لدينا.",
    bodyEn: "Hello {{name}},\n\nThank you for your interest in {{job}} and for your time. After review, we decided not to move forward with your application this time. We hope to see you apply for other roles with us.",
  },
  "interview.scheduled": {
    audience: "both",
    vars: ["name", "job", "type", "when", "place", "link"],
    subjectAr: "دعوة لمقابلة: {{job}}",
    subjectEn: "Interview invitation: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nتمت جدولة {{type}} لوظيفة {{job}}.\nالموعد: {{when}}\nالمكان: {{place}}\n\nأرفقنا ملف تقويم لإضافة الموعد إلى تقويمك.",
    bodyEn: "Hello {{name}},\n\nA {{type}} for {{job}} has been scheduled.\nTime: {{when}}\nWhere: {{place}}\n\nA calendar file is attached so you can add it to your calendar.",
  },
  "interview.invite": {
    audience: "candidate",
    vars: ["name", "job", "type", "deadline", "link"],
    subjectAr: "اختر موعد مقابلتك: {{job}}",
    subjectEn: "Choose your interview time: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nيسعدنا دعوتك إلى {{type}} لوظيفة {{job}}. افتح حسابك واختر الموعد الأنسب لك من الأوقات المتاحة.\nآخر وقت للاختيار: {{deadline}}",
    bodyEn: "Hello {{name}},\n\nWe would like to invite you to a {{type}} for {{job}}. Open your account and pick the time that suits you best.\nPlease choose by: {{deadline}}",
  },
  "interview.invite_reminder": {
    audience: "candidate",
    vars: ["name", "job", "type", "deadline", "link"],
    subjectAr: "تذكير: اختر موعد مقابلتك: {{job}}",
    subjectEn: "Reminder: choose your interview time: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nلم تختر بعد موعد {{type}} لوظيفة {{job}}. الأوقات المتاحة في حسابك حتى {{deadline}}.",
    bodyEn: "Hello {{name}},\n\nYou have not picked a time for your {{type}} for {{job}} yet. The available times are in your account until {{deadline}}.",
  },
  "interview.invite_expired": {
    audience: "staff",
    vars: ["candidate", "job", "link"],
    subjectAr: "لم يختر موعد المقابلة: {{candidate}}",
    subjectEn: "No interview time chosen: {{candidate}}",
    bodyAr: "انتهت مهلة اختيار موعد المقابلة ولم يحجز {{candidate}} موعدًا لوظيفة {{job}}. ما زال طلبه نشطًا، ويمكنك إرسال دعوة جديدة أو تحديد الموعد بنفسك.",
    bodyEn: "{{candidate}} did not pick an interview time for {{job}} before the deadline. The application is still active, so you can send a new invitation or set the time yourself.",
  },
  "feedback.reminder": {
    audience: "staff",
    vars: ["job", "when", "link"],
    subjectAr: "تذكير: تقييم مقابلة لوظيفة {{job}}",
    subjectEn: "Reminder: interview feedback for {{job}}",
    bodyAr: "لم يصل تقييمك لمقابلة وظيفة {{job}} التي كانت {{when}}. سجّله وتفاصيلها حاضرة في ذهنك، فقرار المرشح ينتظره.",
    bodyEn: "We have not received your feedback for the {{job}} interview held on {{when}}. Please add it while it is fresh, because the decision depends on it.",
  },
  "feedback.overdue": {
    audience: "staff",
    vars: ["candidate", "job", "when", "names", "link"],
    subjectAr: "تقييم متأخر: {{candidate}}",
    subjectEn: "Overdue interview feedback: {{candidate}}",
    bodyAr: "لم يكتمل تقييم مقابلة {{candidate}} لوظيفة {{job}} التي كانت {{when}}. لم يرسله بعد: {{names}}.",
    bodyEn: "Feedback is incomplete for {{candidate}}'s {{job}} interview held on {{when}}. Still missing from: {{names}}.",
  },
  "interview.cancelled": {
    audience: "both",
    vars: ["name", "job", "type", "when", "link"],
    subjectAr: "إلغاء موعد المقابلة: {{job}}",
    subjectEn: "Interview cancelled: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nأُلغيت {{type}} لوظيفة {{job}} التي كانت في {{when}}.",
    bodyEn: "Hello {{name}},\n\nThe {{type}} for {{job}} on {{when}} has been cancelled.",
  },
  "interview.reminder": {
    audience: "both",
    vars: ["name", "job", "type", "when", "place", "link"],
    subjectAr: "تذكير بموعد المقابلة: {{job}}",
    subjectEn: "Reminder: upcoming interview for {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nنذكّرك بموعد {{type}} لوظيفة {{job}}.\nالموعد: {{when}}\nالمكان: {{place}}",
    bodyEn: "Hello {{name}},\n\nThis is a reminder of the {{type}} for {{job}}.\nTime: {{when}}\nWhere: {{place}}",
  },
  "interview.reschedule_requested": {
    audience: "staff",
    vars: ["candidate", "job", "when", "note", "link"],
    subjectAr: "طلب تغيير موعد مقابلة: {{candidate}}",
    subjectEn: "Reschedule request: {{candidate}}",
    bodyAr: "طلب {{candidate}} تغيير موعد المقابلة على وظيفة {{job}} المقررة في {{when}}.\n\nملاحظته: {{note}}",
    bodyEn: "{{candidate}} asked to reschedule the interview for {{job}} on {{when}}.\n\nTheir note: {{note}}",
  },
  "interview.rescheduled": {
    audience: "both",
    vars: ["name", "job", "type", "when", "place", "link"],
    subjectAr: "تعديل موعد المقابلة: {{job}}",
    subjectEn: "Interview updated: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nعُدّلت تفاصيل {{type}} لوظيفة {{job}}. التفاصيل الحالية:\nالموعد: {{when}}\nالمكان: {{place}}\n\nأرفقنا ملف تقويم محدّثًا.",
    bodyEn: "Hello {{name}},\n\nThe details of the {{type}} for {{job}} have changed. Current details:\nTime: {{when}}\nWhere: {{place}}\n\nAn updated calendar file is attached.",
  },
  "job.approval_requested": {
    audience: "approver",
    vars: ["job", "link"],
    subjectAr: "وظيفة تنتظر اعتمادك: {{job}}",
    subjectEn: "Job awaiting your approval: {{job}}",
    bodyAr: "أُرسلت وظيفة {{job}} لاعتمادك، ولن تُنشر قبل ذلك.",
    bodyEn: "{{job}} was submitted for your approval and stays unpublished until then.",
  },
  "job.assigned": {
    audience: "staff",
    vars: ["job", "link"],
    subjectAr: "وظيفة أُسندت إلى فريق التوظيف: {{job}}",
    subjectEn: "Job ready for recruiting: {{job}}",
    bodyAr: "وظيفة {{job}} جاهزة لمتابعتك. راجع بياناتها في النظام، وأكمل الإعلان إن لم يُنشر بعد.",
    bodyEn: "{{job}} is ready for you. Review its details in the system, and complete the posting if it is not published yet.",
  },
  "requisition.approval_requested": {
    audience: "approver",
    vars: ["job", "link"],
    subjectAr: "طلب احتياج ينتظر اعتمادك: {{job}}",
    subjectEn: "Hiring request awaiting your approval: {{job}}",
    bodyAr: "وصل طلب احتياج لوظيفة {{job}}. راجع سببه وعدد الشواغر ونطاق الراتب ثم قرر. بعد اكتمال الاعتماد يتولى الوظيفة أخصائي التوظيف.",
    bodyEn: "There is a new hiring request for {{job}}. Review the reason, openings and salary range, then decide. Once fully approved, a recruiter takes over the job.",
  },
  "job.auto_closed": {
    audience: "staff",
    vars: ["job", "reason", "remaining", "link"],
    subjectAr: "أُغلق التقديم على {{job}}",
    subjectEn: "Applications closed: {{job}}",
    bodyAr: "أُغلق التقديم على وظيفة {{job}}، والسبب: {{reason}}.\n\nعدد المرشحين الذين ما زالوا قيد النظر: {{remaining}}.",
    bodyEn: "Applications for {{job}} are closed because {{reason}}.\n\nCandidates still under consideration: {{remaining}}.",
  },
  "job.report_ready": {
    audience: "staff",
    vars: ["job", "link"],
    subjectAr: "تقرير إغلاق الوظيفة: {{job}}",
    subjectEn: "Job closing report: {{job}}",
    bodyAr: "أُغلقت وظيفة {{job}} وتقريرها جاهز: سبب الإغلاق، والمعيّنون مقابل الشواغر، والمدة في كل مرحلة، ومصادر المتقدمين. بأعداد دون أسماء.",
    bodyEn: "{{job}} is closed and its report is ready: why it closed, hires against openings, time in each stage and where applicants came from. Numbers only, no names.",
  },
  "job.low_applications": {
    audience: "staff",
    vars: ["job", "count", "date", "link"],
    subjectAr: "طلبات قليلة على {{job}}",
    subjectEn: "Few applications for {{job}}",
    bodyAr: "يُغلق التقديم على وظيفة {{job}} في {{date}}، وعدد طلباتها حتى الآن: {{count}}.\n\nقد يفيد تمديد الموعد أو إعادة نشر الرابط.",
    bodyEn: "Applications for {{job}} close on {{date}}, and it has received {{count}} so far.\n\nConsider extending the date or sharing the link again.",
  },
  "job.talent_match": {
    audience: "staff",
    vars: ["job", "count", "link"],
    subjectAr: "من بنك المواهب لوظيفة {{job}}",
    subjectEn: "From the talent pool for {{job}}",
    bodyAr: "نُشرت وظيفة {{job}}. عدد من يناسبها في بنك المواهب وتمكن دعوته الآن: {{count}}.\n\nلم تُرسل دعوة إلى أحد. راجع القائمة وسبب ظهور كل شخص، ثم ادعُ من تختاره.",
    bodyEn: "{{job}} is published. People in the talent pool who fit it and can be invited now: {{count}}.\n\nNobody has been invited. Review the list and why each person is on it, then invite the people you choose.",
  },
  "automation.rule_matched": {
    audience: "staff",
    vars: ["rule", "job", "count", "link"],
    subjectAr: "{{rule}}: {{job}}",
    subjectEn: "{{rule}}: {{job}}",
    bodyAr: "انطبقت قاعدة «{{rule}}» على مرشحين لوظيفة {{job}}، وعددهم: {{count}}.",
    bodyEn: "The rule “{{rule}}” matched candidates for {{job}}. Count: {{count}}.",
  },
  "offer.approval_requested": {
    audience: "approver",
    vars: ["candidate", "job", "link"],
    subjectAr: "عرض وظيفي ينتظر اعتمادك: {{candidate}}",
    subjectEn: "Offer awaiting your approval: {{candidate}}",
    bodyAr: "جُهّز عرض وظيفي للمرشح {{candidate}} على وظيفة {{job}}. راجع تفاصيله في النظام ثم اعتمده وأرسله.",
    bodyEn: "An offer for {{candidate}} for {{job}} is ready. Review the details in the system, then approve and send it.",
  },
  "review.requested": {
    audience: "staff",
    vars: ["job", "count", "link"],
    subjectAr: "مرشحون ينتظرون رأيك: {{job}}",
    subjectEn: "Candidates awaiting your review: {{job}}",
    bodyAr: "أرسل فريق التوظيف مرشحين لوظيفة {{job}} لتبدي رأيك. العدد: {{count}}.",
    bodyEn: "The hiring team sent you candidates to review for {{job}}. Count: {{count}}.",
  },
  "review.reminder": {
    audience: "staff",
    vars: ["job", "count", "link"],
    subjectAr: "تذكير: مرشحون ينتظرون رأيك: {{job}}",
    subjectEn: "Reminder: candidates awaiting your review: {{job}}",
    bodyAr: "ما زال مرشحون لوظيفة {{job}} ينتظرون رأيك. العدد: {{count}}.",
    bodyEn: "Candidates for {{job}} still await your review. Count: {{count}}.",
  },
  "review.decided": {
    audience: "staff",
    vars: ["candidate", "job", "decision", "link"],
    subjectAr: "رأي المدير المباشر في {{candidate}}: {{decision}}",
    subjectEn: "Hiring manager's review of {{candidate}}: {{decision}}",
    bodyAr: "رأي المدير المباشر في {{candidate}} لوظيفة {{job}}: {{decision}}. الخطوة التالية لفريق التوظيف.",
    bodyEn: "The hiring manager's decision on {{candidate}} for {{job}}: {{decision}}. The next step is with the hiring team.",
  },
  "approval.reminder": {
    audience: "approver",
    vars: ["item", "link"],
    subjectAr: "تذكير: طلب ينتظر اعتمادك: {{item}}",
    subjectEn: "Reminder: awaiting your approval: {{item}}",
    bodyAr: "ما زال هذا الطلب ينتظر قرارك: {{item}}.\n\nإن كنت غائبًا، يمكنك إنابة زميل من صفحة الاعتمادات.",
    bodyEn: "This request still awaits your decision: {{item}}.\n\nIf you are away, you can delegate a colleague from the approvals page.",
  },
  "approval.escalated": {
    audience: "approver",
    vars: ["item", "link"],
    subjectAr: "تصعيد: طلب تأخر اعتماده: {{item}}",
    subjectEn: "Escalated: overdue approval: {{item}}",
    bodyAr: "تأخر المعتمد عن المهلة، فصار بإمكانك البت في هذا الطلب: {{item}}.",
    bodyEn: "The approver missed the deadline, so you can now decide this request: {{item}}.",
  },
  "approval.approved": {
    audience: "staff",
    vars: ["item", "link"],
    subjectAr: "اكتمل الاعتماد: {{item}}",
    subjectEn: "Approval complete: {{item}}",
    bodyAr: "وافق كل المعتمدين على الطلب: {{item}}.",
    bodyEn: "All approvers approved the request: {{item}}.",
  },
  "approval.rejected": {
    audience: "staff",
    vars: ["item", "link"],
    subjectAr: "لم يُعتمد الطلب: {{item}}",
    subjectEn: "Not approved: {{item}}",
    bodyAr: "أعاد أحد المعتمدين هذا الطلب: {{item}}. السبب مذكور في النظام، ويمكنك تعديله وإرساله من جديد.",
    bodyEn: "An approver returned this request: {{item}}. The reason is in the system, and you can edit and resubmit it.",
  },
  "document.requested": {
    audience: "candidate",
    vars: ["name", "job", "documents", "link"],
    subjectAr: "مستندات مطلوبة لطلبك: {{job}}",
    subjectEn: "Documents needed for your application: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nلمتابعة طلبك على وظيفة {{job}} نحتاج إلى:\n{{documents}}\n\nارفعها من حسابك، ولا ترسلها بالبريد.",
    bodyEn: "Hello {{name}},\n\nTo continue with your application for {{job}} we need:\n{{documents}}\n\nPlease upload them in your account and do not send them by email.",
  },
  "document.reminder": {
    audience: "candidate",
    vars: ["name", "job", "documents", "link"],
    subjectAr: "تذكير بمستندات ناقصة: {{job}}",
    subjectEn: "Reminder: documents still missing for {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nطلبك على وظيفة {{job}} ينتظر هذه المستندات:\n{{documents}}\n\nارفعها من حسابك لنتابع طلبك.",
    bodyEn: "Hello {{name}},\n\nYour application for {{job}} is waiting for these documents:\n{{documents}}\n\nPlease upload them in your account so we can continue.",
  },
  "document.rejected": {
    audience: "candidate",
    vars: ["name", "job", "document", "note", "link"],
    subjectAr: "نحتاج نسخة أخرى من مستند: {{job}}",
    subjectEn: "We need another copy of a document: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nلم نتمكن من قبول المستند \"{{document}}\" لوظيفة {{job}}.\nالسبب: {{note}}\n\nارفع نسخة أخرى من حسابك.",
    bodyEn: "Hello {{name}},\n\nWe could not accept the document \"{{document}}\" for {{job}}.\nReason: {{note}}\n\nPlease upload another copy in your account.",
  },
  "message.to_candidate": {
    audience: "candidate",
    vars: ["name", "job", "message", "link"],
    subjectAr: "رسالة من فريق التوظيف: {{job}}",
    subjectEn: "A message from the hiring team: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nوصلتك رسالة من فريق التوظيف بخصوص طلبك على {{job}}:\n\n{{message}}\n\nللرد افتح حسابك. لا يصلنا الرد على هذا البريد.",
    bodyEn: "Hello {{name}},\n\nThe hiring team sent you a message about your application for {{job}}:\n\n{{message}}\n\nTo reply, open your account. Replies to this email do not reach us.",
  },
  "message.to_team": {
    audience: "staff",
    vars: ["candidate", "job", "link"],
    subjectAr: "رد من {{candidate}} على {{job}}",
    subjectEn: "{{candidate}} replied about {{job}}",
    bodyAr: "ردّ {{candidate}} على رسالتك بخصوص وظيفة {{job}}. افتح ملفه لقراءة الرد.",
    bodyEn: "{{candidate}} replied to your message about {{job}}. Open the application to read it.",
  },
  "offer.sent": {
    audience: "candidate",
    vars: ["name", "job", "deadline", "link"],
    subjectAr: "لديك عرض وظيفي: {{job}}",
    subjectEn: "You have a job offer: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nيسعدنا أن نقدم لك عرضًا لوظيفة {{job}}. تجد تفاصيل العرض في حسابك، ويمكنك قبوله أو رفضه من هناك. {{deadline}}",
    bodyEn: "Hello {{name}},\n\nWe're happy to offer you the {{job}} role. You can see the offer details in your account and accept or decline it there. {{deadline}}",
  },
  "offer.reminder": {
    audience: "candidate",
    vars: ["name", "job", "deadline", "link"],
    subjectAr: "تذكير: عرضك لوظيفة {{job}} ينتظر ردك",
    subjectEn: "Reminder: your {{job}} offer awaits your answer",
    bodyAr: "مرحبًا {{name}}،\n\nما زال عرض وظيفة {{job}} ينتظر ردك في حسابك. {{deadline}}",
    bodyEn: "Hello {{name}},\n\nYour offer for {{job}} is still waiting for your answer in your account. {{deadline}}",
  },
  "offer.extended": {
    audience: "candidate",
    vars: ["name", "job", "deadline", "link"],
    subjectAr: "مددنا مهلة عرضك: {{job}}",
    subjectEn: "Your offer has been extended: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nمددنا مهلة الرد على عرض وظيفة {{job}} بالشروط نفسها. {{deadline}}",
    bodyEn: "Hello {{name}},\n\nYou have more time to answer your {{job}} offer. The terms are the same. {{deadline}}",
  },
  "offer.expired": {
    audience: "staff",
    vars: ["candidate", "job", "link"],
    subjectAr: "انتهت مهلة العرض دون رد: {{candidate}}",
    subjectEn: "Offer expired without an answer: {{candidate}}",
    bodyAr: "انتهت مهلة عرض {{candidate}} لوظيفة {{job}} دون رد. ما زال طلبه نشطًا، ويمكنك تمديد العرض بالشروط نفسها أو تجهيز عرض معدّل.",
    bodyEn: "The offer to {{candidate}} for {{job}} expired without an answer. The application is still active, so you can extend the same terms or prepare a revised offer.",
  },
  "offer.responded": {
    audience: "staff",
    vars: ["candidate", "job", "answer", "link"],
    subjectAr: "رد على العرض الوظيفي: {{candidate}}",
    subjectEn: "Offer response: {{candidate}}",
    bodyAr: "{{candidate}} {{answer}} العرض الوظيفي لوظيفة {{job}}.",
    bodyEn: "{{candidate}} {{answer}} the offer for {{job}}.",
  },
  "pool.invited": {
    audience: "candidate",
    vars: ["name", "job", "company", "location", "link"],
    subjectAr: "ندعوك إلى التقديم: {{job}}",
    subjectEn: "You're invited to apply: {{job}}",
    bodyAr: "مرحبًا {{name}}،\n\nأنت في بنك المواهب لدينا بموافقتك، ونرى أن وظيفة {{job}} في {{company}} قد تناسبك.\nالمكان: {{location}}\n\nاقرأ تفاصيل الوظيفة، وقدّم عليها إن رغبت. لم ننشئ طلبًا باسمك.",
    bodyEn: "Hello {{name}},\n\nYou agreed to be in our talent pool, and we think the {{job}} role at {{company}} may suit you.\nLocation: {{location}}\n\nRead the details and apply if you are interested. We have not created an application for you.",
  },
  "pool.expiring": {
    audience: "candidate",
    vars: ["name", "company", "date", "link"],
    subjectAr: "هل نبقي ملفك لوظائف قادمة؟",
    subjectEn: "Shall we keep your profile for future jobs?",
    bodyAr: "مرحبًا {{name}}،\n\nتنتهي موافقتك على بقاء ملفك في بنك المواهب لدى {{company}} في {{date}}.\n\nإن أردت البقاء فمدّد الموافقة من صفحة ملفك الشخصي، وحدّث سيرتك إن تغيّرت. إن لم تفعل شيئًا يخرج ملفك من بنك المواهب في ذلك التاريخ، وقد تُحذف بعده السير القديمة غير المرتبطة بأي طلب.",
    bodyEn: "Hello {{name}},\n\nYour consent to stay in the talent pool of {{company}} ends on {{date}}.\n\nTo stay, extend it from your profile page, and update your resume if it has changed. If you do nothing, your profile leaves the pool on that date, and old resumes not attached to an application may then be deleted.",
  },
  "data_request.received": {
    audience: "staff",
    vars: ["number", "date", "link"],
    subjectAr: "طلب جديد من صاحب بيانات: رقم {{number}}",
    subjectEn: "New data request: no. {{number}}",
    bodyAr: "وصل طلب بيانات رقم {{number}} من متقدم. آخر موعد للرد {{date}}.\n\nعيّن مسؤولًا عنه وردّ عليه من سجل طلبات البيانات.",
    bodyEn: "An applicant sent data request no. {{number}}. The reply is due by {{date}}.\n\nAssign someone and reply from the data requests register.",
  },
  "data_request.due": {
    audience: "staff",
    vars: ["number", "date", "link"],
    subjectAr: "طلب بيانات يقترب موعده: رقم {{number}}",
    subjectEn: "Data request due soon: no. {{number}}",
    bodyAr: "لم يُرد بعد على طلب البيانات رقم {{number}}، وآخر موعد للرد {{date}}.",
    bodyEn: "Data request no. {{number}} has no reply yet. It is due by {{date}}.",
  },
  "data_request.overdue": {
    audience: "staff",
    vars: ["number", "date", "link"],
    subjectAr: "طلب بيانات تجاوز المهلة: رقم {{number}}",
    subjectEn: "Data request overdue: no. {{number}}",
    bodyAr: "انتهت مهلة الرد على طلب البيانات رقم {{number}} في {{date}} دون رد. ردّ عليه الآن، فلصاحبه أن يشتكي إلى الجهة المختصة.",
    bodyEn: "The deadline for data request no. {{number}} passed on {{date}} without a reply. Reply now, as the person may complain to the authority.",
  },
  "data_request.extended": {
    audience: "candidate",
    vars: ["name", "number", "date", "reason", "link"],
    subjectAr: "مددنا مهلة الرد على طلبك رقم {{number}}",
    subjectEn: "More time needed for your data request no. {{number}}",
    bodyAr: "مرحبًا {{name}}،\n\nنحتاج إلى وقت أطول للرد على طلب بياناتك رقم {{number}}. الموعد الجديد {{date}}.\n\nالسبب: {{reason}}",
    bodyEn: "Hello {{name}},\n\nWe need more time to answer your data request no. {{number}}. The new date is {{date}}.\n\nReason: {{reason}}",
  },
  "data_request.closed": {
    audience: "candidate",
    vars: ["name", "number", "link"],
    subjectAr: "ردنا على طلبك رقم {{number}}",
    subjectEn: "Our reply to your data request no. {{number}}",
    bodyAr: "مرحبًا {{name}}،\n\nرددنا على طلب بياناتك رقم {{number}}. اقرأ الرد من صفحة ملفك الشخصي بعد الدخول.",
    bodyEn: "Hello {{name}},\n\nWe have replied to your data request no. {{number}}. Sign in and read the reply on your profile page.",
  },
} as const;

export type EmailEvent = keyof typeof EMAIL_EVENTS;

/**
 * رسالة إعادة التعيين تحمل رابطًا سريًا، فلا يعدّلها أحد من لوحة التحكم:
 * نص معدّل قد يرسل الرابط إلى موقع آخر ويتيح الاستيلاء على حساب المدير.
 * وتنبيهات مدير النظام ثابتة أيضًا حتى لا تُخفى، ومعها رسائل طلبات البيانات لأن مضمونها مطلوب نظامًا.
 */
const FIXED_EVENTS: readonly EmailEvent[] = ["auth.password_reset", "auth.security_changed", "auth.emergency_login", "api.key_expiring", "webhook.disabled", "data_request.received", "data_request.due", "data_request.overdue", "data_request.extended", "data_request.closed"];
export const isCustomizable = (event: EmailEvent) => !FIXED_EVENTS.includes(event);

export function isEmailEvent(value: string): value is EmailEvent {
  return Object.hasOwn(EMAIL_EVENTS, value);
}

export type TemplateText = { subject: string; body: string };

export function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fill(template: string, vars: Record<string, string>, escape: (s: string) => string) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => escape(vars[key] ?? ""));
}

/** يحوّل القالب إلى موضوع ونص عادي وHTML بالاتجاه الصحيح للغة */
export function renderEmail(
  template: TemplateText,
  vars: Record<string, string>,
  locale: "ar" | "en",
  opts: { company: string; linkLabel: string; leaveLabel?: string; logo?: { cid: string; width: number; height: number } | null },
) {
  // الموضوع سطر واحد دائمًا، حتى لا يُحقن أي ترويسة بريد
  const subject = fill(template.subject, vars, (s) => s).replace(/[\r\n]+/g, " ").slice(0, 200);
  const text = fill(template.body, vars, (s) => s) + (vars.link ? `\n\n${opts.linkLabel}: ${vars.link}` : "") + (vars.leave ? `\n\n${opts.leaveLabel}: ${vars.leave}` : "");
  const dir = locale === "ar" ? "rtl" : "ltr";
  // نص القالب نفسه يُهرَّب أيضًا، فهو نص عادي وليس HTML
  const paragraphs = fill(escapeHtml(template.body), vars, escapeHtml)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  const button = vars.link
    ? `<p style="margin:24px 0"><a href="${escapeHtml(vars.link)}" style="background:#0f172a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escapeHtml(opts.linkLabel)}</a></p>`
    : "";
  // خارج نص القالب، فلا يحذفه من يعدّله
  const leave = vars.leave ? `<p style="margin:24px 0 0;font-size:12px"><a href="${escapeHtml(vars.leave)}" style="color:#475569">${escapeHtml(opts.leaveLabel ?? "")}</a></p>` : "";
  const brand = opts.logo
    ? `<img src="cid:${opts.logo.cid}" alt="${escapeHtml(opts.company)}" width="${opts.logo.width}" height="${opts.logo.height}" style="border:0">`
    : escapeHtml(opts.company);
  const html = `<!doctype html><html lang="${locale}" dir="${dir}"><body style="margin:0;background:#f8fafc;font-family:Tahoma,Arial,sans-serif;color:#0f172a"><div style="max-width:560px;margin:0 auto;padding:32px 24px;text-align:${dir === "rtl" ? "right" : "left"}"><h1 style="font-size:18px;margin:0 0 24px">${brand}</h1>${paragraphs}${button}${leave}</div></body></html>`;
  return { subject, text, html };
}

/** الأعلى يُرسل أولًا: رسائل الحساب، ثم المواعيد، ثم ما يصل إلى المتقدم، ثم تنبيهات الفريق. فدفعة كبيرة لا تؤخر موعدًا */
export function emailPriority(event: EmailEvent): number {
  if (event.startsWith("auth.")) return 10;
  if (event.startsWith("interview.")) return 7;
  return EMAIL_EVENTS[event].audience === "candidate" ? 5 : 0;
}
