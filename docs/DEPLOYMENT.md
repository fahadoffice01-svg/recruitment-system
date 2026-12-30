<div dir="rtl">

# دليل التشغيل على خادم الشركة

يشرح هذا الدليل تشغيل نظام التوظيف على خادم مملوك للشركة أو خادم افتراضي (VPS)، بحيث تبقى بيانات المتقدمين تحت سيطرتكم.

## المتطلبات

- خادم Linux بذاكرة 4 غيغابايت ومساحة 40 غيغابايت على الأقل.
- Docker مع Docker Compose 2.24 أو أحدث.
- نطاق فرعي يشير إلى عنوان الخادم، مثل `jobs.company.com` (سجل DNS من النوع A).
- فتح المنفذين 80 و443 فقط في جدار الحماية.
- حساب SMTP لبريد الشركة لإرسال الإشعارات.

## خطوات التشغيل الأول

```bash
git clone <رابط المستودع> recruitment-system
cd recruitment-system
cp .env.example .env
```

عدّل القيم التالية في `.env`:

| المتغير | القيمة |
| --- | --- |
| `POSTGRES_PASSWORD` و`S3_SECRET_KEY` | كلمات مرور طويلة وعشوائية (`openssl rand -base64 24`) |
| `AUTH_SECRET` | ناتج `openssl rand -base64 32` |
| `ADMIN_EMAIL` و`ADMIN_PASSWORD` | حساب أول مدير للنظام |
| `DOMAIN` | النطاق، مثل `jobs.company.com` |
| `SMTP_HOST` و`SMTP_PORT` و`SMTP_USER` و`SMTP_PASSWORD` و`SMTP_SECURE` | بيانات بريد الشركة |
| `SMTP_FROM` | المرسل، مثل `"التوظيف <careers@company.com>"` |
| `COMPANY_NAME` | اسم الشركة الأولى عند أول تشغيل، ثم يُعدّل من صفحة الشركات. ومع تعدد الشركات هو اسم المجموعة في رسائل الحساب |
| `RETENTION_MONTHS` | مدة الاحتفاظ بالطلبات المرفوضة (افتراضيًا 12) |
| `DOCUMENT_RETENTION_DAYS` | أيام بقاء مستندات المتقدم بعد رفض طلبه أو سحبه (افتراضيًا 30) |

ثم شغّل النظام:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

ما يحدث عند التشغيل:

1. تُطبَّق الـ migrations ويُنشأ حساب المدير الأول.
2. يحصل Caddy على شهادة HTTPS من Let's Encrypt ويجددها تلقائيًا.
3. يبدأ التطبيق مع عمال البريد والمهام المجدولة.
4. تؤخذ نسخة احتياطية فورًا، ثم يوميًا الساعة 2 فجرًا.

تحقق من التشغيل بفتح `https://<DOMAIN>/api/health`، ثم ادخل بحساب المدير وغيّر كلمة المرور.

## الدخول الموحد لفريق العمل (SSO)

اختياري. يدخل الموظف بحساب الشركة عبر أي جهة هوية تدعم OpenID Connect، مثل Microsoft Entra ID وGoogle Workspace وOkta وKeycloak. المتقدمون يبقون على البريد وكلمة المرور.

1. سجّل تطبيق ويب لدى جهة الهوية، واجعل عنوان العودة (redirect URI): `https://<DOMAIN>/api/auth/callback/sso`.
2. اضبط القيم التالية في `.env` ثم أعد التشغيل:

| المتغير | القيمة |
| --- | --- |
| `OIDC_ISSUER` | عنوان جهة الهوية كما يظهر في `issuer` حرفيًا. في Entra ID: `https://login.microsoftonline.com/<tenant-id>/v2.0`، ولا يُقبل العنوان العام `common` |
| `OIDC_CLIENT_ID` و`OIDC_CLIENT_SECRET` | من تسجيل التطبيق |
| `OIDC_TRUST_EMAIL` | `true` مع Entra ID لأنه لا يؤكد البريد في رده. اضبطه فقط إن كان بريد الموظف لا يعدّله إلا مسؤول الشركة |
| `SSO_REQUIRED` | `true` يمنع دخول الموظفين بكلمة مرور. فعّله بعد تجربة الدخول الموحد |
| `SSO_EMERGENCY_EMAIL` | مدير النظام الذي يبقى دخوله بكلمة مرور إن تعطلت جهة الهوية. الفارغ يعني `ADMIN_EMAIL` |

3. أضف الموظف من صفحة المستخدمين ببريد الشركة، ويمكن ترك كلمة المرور فارغة. أول دخول له يربط الحساب بهويته. من لم يُضف لا يدخل.

احفظ كلمة مرور حساب الطوارئ ورموزه الاحتياطية في مكان آمن وجرّبه كل ربع سنة. كل دخول به يرسل تنبيهًا إلى مدراء النظام.

لإضافة الموظفين وإيقاف المغادرين تلقائيًا من جهة الهوية فعّل [المزامنة](SCIM.md). ودونها، عند مغادرة موظف عطّل حسابه في صفحة المستخدمين أيضًا: إيقافه لدى جهة الهوية يمنع الدخول الجديد، أما جلسته المفتوحة فتبقى حتى 8 ساعات.

## التحقق بخطوتين (MFA)

لمن يدخل بكلمة مرور من فريق العمل. يفعّله الموظف من «أمان الحساب» بتطبيق مصادقة، ويحفظ 10 رموز احتياطية. من يدخل بحساب الشركة تتولى جهة الهوية خطوته الثانية.

- `MFA_REQUIRED=true` يلزم به كل موظف يدخل بكلمة مرور: لا يصل إلى لوحة التحكم حتى يفعّله. أبلغ الموظفين قبل ضبطه.
- من فقد هاتفه ورموزه يعيد مدير نظام آخر ضبطه من صفحة المستخدمين، بعد التأكد من هويته.
- إن كان مدير النظام الوحيد، فمن يملك الخادم يوقفه عنه، ثم يفعّله من جديد:

```bash
docker compose exec db psql -U recruit -d recruitment -c "update \"User\" set \"mfaSecret\"=null, \"mfaEnabledAt\"=null, \"mfaLastStep\"=null, \"mfaRecovery\"='{}' where email='admin@example.com'"
```

تغيير `AUTH_SECRET` يعطل رموز التطبيقات عند كل الموظفين، وتبقى الرموز الاحتياطية تعمل.

## التحديث إلى إصدار جديد

```bash
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

الـ migrations تُطبَّق تلقائيًا قبل تشغيل التطبيق الجديد.

## النسخ الاحتياطي والاستعادة

تُحفظ النسخ في مجلد `backups/` على الخادم لمدة 14 يومًا (`BACKUP_KEEP_DAYS`):

- `db_<التاريخ>.dump`: قاعدة البيانات.
- `files_<التاريخ>.tar.gz`: ملفات السير الذاتية.

انسخ هذا المجلد يوميًا إلى مكان آخر داخل الشركة (خادم نسخ احتياطي أو قرص خارجي)، لأن النسخة على الخادم نفسه لا تحمي من تعطله.

الاستعادة:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml stop app
docker compose exec -T db pg_restore --clean --if-exists -U recruit -d recruitment < backups/db_<التاريخ>.dump
docker compose stop storage
docker run --rm -v recruitment-system_storagedata:/data -v "$PWD/backups":/b alpine sh -c "rm -rf /data/* && tar -xzf /b/files_<التاريخ>.tar.gz -C /data"
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

## المراقبة

- السجلات: `docker compose logs -f app`.
- فحص الصحة للمراقبة الخارجية: `https://<DOMAIN>/api/health` يعيد `200` عند سلامة قاعدة البيانات.
- رسائل البريد الفاشلة تُعاد تلقائيًا حتى 5 مرات، وتظهر الأخطاء في سجلات التطبيق بالبادئة `[queue]` أو `[worker]`.

## ملاحظات

- حدود محاولات الدخول وإنشاء الحسابات محفوظة في ذاكرة التطبيق، وهذا يكفي لنسخة واحدة من التطبيق. عند تشغيل أكثر من نسخة تُنقل إلى قاعدة البيانات.

</div>
