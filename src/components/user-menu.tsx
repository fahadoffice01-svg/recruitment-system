import { getLocale, getTranslations } from "next-intl/server";
import { logoutAction } from "@/actions/auth";
import { Link } from "@/i18n/navigation";
import { getCurrentUser } from "@/lib/dal";
import { homePathFor, isStaff } from "@/lib/roles";
import { secondaryButtonClass } from "./ui";

/** يقرأ الجلسة، لذلك يُعرض داخل Suspense في الترويسة */
export async function UserMenu() {
  const [user, t, locale] = await Promise.all([
    getCurrentUser(),
    getTranslations("Header"),
    getLocale(),
  ]);

  if (!user) {
    return (
      <div className="flex items-center gap-2">
        <Link href="/login" className={secondaryButtonClass}>
          {t("login")}
        </Link>
        <Link href="/register" className={secondaryButtonClass}>
          {t("register")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Link href={homePathFor(user.role)} className={secondaryButtonClass}>
        {isStaff(user.role) ? t("dashboard") : t("account")}
      </Link>
      <form action={logoutAction}>
        <input type="hidden" name="locale" value={locale} />
        <button type="submit" className={secondaryButtonClass}>
          {t("logout")}
        </button>
      </form>
    </div>
  );
}
