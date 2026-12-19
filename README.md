<div dir="rtl">

# نظام التوظيف

نظام توظيف لشركة تقنية معلومات: نشر الوظائف، استقبال الطلبات والسير الذاتية، فرز المرشحين، جدولة المقابلات، ومتابعة حالة كل مرشح. يخدم فريق الموارد البشرية (لوحة تحكم) والمتقدمين (بوابة تقديم وحساب).

## التقنيات

| الطبقة | التقنية |
| --- | --- |
| الإطار | Next.js 16 مع TypeScript |
| التصميم | Tailwind CSS 4 |
| اللغات | next-intl (العربية افتراضيًا مع RTL، والإنجليزية) |
| قاعدة البيانات | PostgreSQL 17 مع Prisma 7 |
| تخزين السير الذاتية | SeaweedFS بواجهة S3 (داخل خوادمكم) |
| البريد في التطوير | Mailpit |
| التشغيل | Docker Compose وGitHub Actions |

## التشغيل بأمر واحد (Docker)

```bash
cp .env.example .env   # ثم غيّر كلمات المرور
docker compose up -d --build
```

- التطبيق: http://localhost:3000 (يحوّل إلى `/ar`)
- فحص الصحة: http://localhost:3000/api/health
- صندوق البريد التجريبي: http://localhost:8025

## التطوير المحلي

```bash
npm install
cp .env.example .env
npm run services:up    # قاعدة البيانات والتخزين والبريد فقط
npm run db:migrate     # تطبيق الـ migrations
npm run dev
```

## الأوامر

| الأمر | الوظيفة |
| --- | --- |
| `npm run dev` | تشغيل بيئة التطوير |
| `npm run build` | بناء نسخة الإنتاج |
| `npm run lint` | فحص الكود |
| `npm run typecheck` | فحص الأنواع |
| `npm run db:migrate` | إنشاء وتطبيق migration جديد |
| `npm run db:deploy` | تطبيق الـ migrations في الإنتاج |

## هيكل المشروع

```
prisma/schema.prisma      نموذج البيانات
prisma/migrations/        ترحيلات قاعدة البيانات
messages/ar.json, en.json نصوص الواجهة باللغتين
src/app/[locale]/         الصفحات (كل لغة تحت مسارها)
src/i18n/                 إعدادات اللغات والتوجيه
src/proxy.ts              توجيه الزائر إلى لغته
src/lib/db.ts             اتصال Prisma
docker/                   سكربتات حاويات Docker
```

## الخصوصية

بيانات المتقدمين لا تغادر خوادم الشركة. حاوية السير الذاتية خاصة ولا تقبل أي طلب بدون مفاتيح، والأسرار تُحفظ في `.env` الذي لا يُرفع إلى المستودع.

</div>
