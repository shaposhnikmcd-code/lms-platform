"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { routing } from "@/i18n/routing";

/**
 * Поява вмісту сторінки (200 мс) — замість жорсткого кадру, коли Next міняє сторінку.
 * Суть перенесено з Фреї (`src/components/shell/page-transition.tsx`, #9668).
 * Правила анімації й «чому» — у `app/globals.css` біля `.uimp-page-enter`.
 *
 * Обгортає ЛИШЕ зону вмісту: Navbar/Footer (публічна частина) і шапка з кнопкою
 * «Назад» (dashboard) стоять поза нею — вони не перемонтовуються і не блимають.
 *
 * `key` = шлях БЕЗ мови і БЕЗ `?query`. CSS-анімація грає раз на життя вузла: без
 * `key` друга сторінка приїхала б без появи. Мову зрізаємо, бо `/courses` і
 * `/en/courses` — та сама сторінка (а сам layout мови при перемиканні й так
 * перемонтовується). `?query` у ключі немає навмисно: зміна лише параметра — це
 * та сама сторінка (фільтр, вкладка), і перемонтаж погасив би стан форм і
 * прогнав появу там, де людина нічого не відкривала. Заразом без
 * `useSearchParams()` не потрібен `<Suspense>` над кожною сторінкою.
 */

const LOCALE_PREFIX = new RegExp(`^/(?:${routing.locales.join("|")})(?=/|$)`);

/** `/en/courses` → `/courses`, `/uk` → `/`, `/dashboard/admin` → без змін. */
export function normalizeRoutePath(pathname: string | null): string {
  const stripped = (pathname || "/").replace(LOCALE_PREFIX, "");
  return stripped === "" ? "/" : stripped;
}

export default function PageTransition({
  fadeOnlyPaths,
  children,
}: {
  /**
   * Шляхи (без мови, точний збіг), де поява — ЛИШЕ прозорістю, без зсуву на 4 px.
   * `/courses`: авто-тюнер пакетів (`bundleAutoTuner.ts`) міряє пакети на маунті
   * через `getBoundingClientRect` — зсув під час заміру не має шансу щось зсунути.
   */
  fadeOnlyPaths?: readonly string[];
  children: ReactNode;
}) {
  const path = normalizeRoutePath(usePathname());
  const fadeOnly = fadeOnlyPaths?.includes(path) ?? false;
  return (
    <div key={path} className={fadeOnly ? "uimp-page-enter uimp-page-enter--fade" : "uimp-page-enter"}>
      {children}
    </div>
  );
}
