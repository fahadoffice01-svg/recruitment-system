// ينشئ أول مدير للنظام من متغيرات البيئة ADMIN_EMAIL وADMIN_PASSWORD، ويسمي الشركة الأولى من COMPANY_NAME.
// آمن للتشغيل أكثر من مرة: لا يغيّر مديرًا موجودًا ولا اسمًا عُدّل.
import "dotenv/config";
import { hash } from "@node-rs/argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    // اسم الشركة الأولى من COMPANY_NAME مرة واحدة، ثم يُعدّل من صفحة الشركات
    const name = process.env.COMPANY_NAME?.trim();
    if (name) await db.company.updateMany({ where: { id: "company_default", updatedAt: { equals: db.company.fields.createdAt } }, data: { nameAr: name, nameEn: name } });

    if (!email || !password) {
      console.log("ADMIN_EMAIL / ADMIN_PASSWORD not set, skipping admin seed.");
      return;
    }
    if (password.length < 10) throw new Error("ADMIN_PASSWORD must be at least 10 characters.");
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      console.log(`Admin ${email} already exists, nothing to do.`);
      return;
    }
    await db.user.create({
      data: {
        email,
        name: "Admin",
        role: "ADMIN",
        passwordHash: await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 }),
      },
    });
    console.log(`Created admin ${email}.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
