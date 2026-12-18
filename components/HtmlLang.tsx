"use client";

import { useEffect, useRef } from "react";
import { useServerInsertedHTML } from "next/navigation";

/**
 * `<html lang>` для активної мови — БЕЗ читання запиту в кореневому layout.
 *
 * Чому так: кореневий `app/layout.tsx` не отримує `params`, а `getLocale()` там
 * читає заголовки запиту — і цим робив динамічним (ƒ) увесь сайт, ламаючи ISR
 * публічних сторінок. Тепер корінь ставить статичне `lang="uk"` (мова за
 * замовчуванням і мова адмінки), а цей компонент у `[locale]/layout`:
 *  1. під час серверного рендеру вставляє в HTML крихітний скрипт, який міняє
 *     `lang` ще до першого малювання (у статичному HTML — теж);
 *  2. при мʼякому переході між мовами (перемикач мов іде `router.replace`,
 *     сторінка не перезавантажується) виправляє `lang` ефектом.
 * `useServerInsertedHTML` пише скрипт лише в серверний HTML — у браузері React
 * його не створює, тож ні попередження «script tag never executed», ні
 * розбіжності гідратації.
 */
export default function HtmlLang({ lang }: { lang: string }) {
  // Колбек Next кличе на КОЖНЕ скидання потоку HTML — скрипт потрібен один раз.
  const inserted = useRef(false);
  useServerInsertedHTML(() => {
    if (inserted.current) return null;
    inserted.current = true;
    return (
      <script
        // lang — лише "uk" | "en" | "pl" з HTML_LANG; JSON.stringify — на всяк випадок.
        dangerouslySetInnerHTML={{
          __html: `document.documentElement.lang=${JSON.stringify(lang)};`,
        }}
      />
    );
  });

  useEffect(() => {
    if (document.documentElement.lang !== lang) {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  return null;
}
