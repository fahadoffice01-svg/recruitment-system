import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

class Rollback extends Error {}

/** معاملة تتراجع عن كل ما كتبته إذا أعادت الدالة false، فلا يبقى نصف تغيير */
export async function inTransaction(run: (tx: Prisma.TransactionClient) => Promise<boolean>): Promise<boolean> {
  try {
    await db.$transaction(async (tx) => {
      if (!(await run(tx))) throw new Rollback();
    });
    return true;
  } catch (error) {
    if (error instanceof Rollback) return false;
    throw error;
  }
}
