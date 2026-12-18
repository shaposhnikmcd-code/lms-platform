'use client';

/**
 * Меню шапки: передзавантаження ЗА НАМІРОМ + миттєва підсвітка пункту після кліку.
 * Суть перенесено з Фреї (`src/lib/navigation/use-intent-prefetch.ts`), без фонового
 * прогріву і без `kind: FULL`.
 *
 * 1. НАМІР → ЗАВАНТАЖЕННЯ. Наведення, фокус або натискання кнопки миші просять Next
 *    передзавантажити сторінку — до відпуску кнопки вона вже в памʼяті браузера.
 *    Викликач вішає це ЛИШЕ на пункти, у яких автоматичний prefetch вимкнено
 *    (`prefetch: false`), а сторінка статична (ISR): тоді запит іде в готовий HTML/RSC
 *    з CDN, без функції й бази. Пунктам з автоматичним prefetch це нічого не додає
 *    (Next уже тягне їх, щойно вони видні), а динамічним адресам — коштувало б
 *    рендер функцією й звернення до бази на кожне наведення.
 * 2. КЛІК → ПІДСВІТКА. Підсвітка меню живе від `usePathname()`, а адреса міняється
 *    лише коли прийшла відповідь сервера. Звичайний лівий клік одразу називає адресу,
 *    на яку людина йде (`pendingHref`), і меню підсвічує її, не чекаючи переходу.
 */

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';

/**
 * Скільки маршрут вважається «вже передзавантаженим» — та сама величина, що
 * `experimental.staleTimes.static` у `next.config.mjs` (300 с): доки клієнтський
 * кеш сторінки живий, повторний prefetch нічого не додає, лише зайвий запит на
 * кожен рух миші вздовж меню.
 */
export const PREFETCH_DEDUPE_MS = 300_000;

/**
 * Страхувальний строк оптимістичної підсвітки. Звичайне скидання — зміна адреси.
 * Але перехід можна скасувати (Esc, інший клік, редирект на ту саму адресу) — тоді
 * адреса не зміниться ніколи, і без цього строку меню підсвічувало б сторінку, якої
 * людина не відкрила.
 */
export const PENDING_FALLBACK_MS = 4_000;

export type IntentRouter = { prefetch: (href: string) => unknown };

/**
 * Чи це звичайний лівий клік, що дасть мʼякий перехід у цій вкладці. Модифікатор
 * (⌘/Ctrl/Shift/Alt) і не ліва кнопка відкривають нову вкладку — тут людина
 * лишається на місці, і підсвітка була б неправдою.
 */
export function isPlainLeftClick(e: {
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
}): boolean {
  if (e.defaultPrevented) return false;
  if (typeof e.button === 'number' && e.button !== 0) return false;
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

export function useIntentPrefetch({ router, pathname }: { router: IntentRouter; pathname: string }) {
  // Ref, а не стан: запис часу не має перемальовувати меню на кожен рух миші.
  const prefetchedAt = useRef<Map<string, number>>(new Map());
  // Куди клікнули — РАЗОМ з адресою, з якої клікнули. «Перехід стався» = адреса вже
  // інша (`from !== pathname`) — чисте порівняння в рендері, без setState в ефекті.
  const [pending, setPending] = useState<{ href: string; from: string } | null>(null);
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearFallback = useCallback(() => {
    if (fallbackTimer.current !== null) {
      clearTimeout(fallbackTimer.current);
      fallbackTimer.current = null;
    }
  }, []);

  useEffect(() => clearFallback, [clearFallback]);

  const pendingHref = pending !== null && pending.from === pathname ? pending.href : null;

  const prefetchRoute = useCallback(
    (href: string) => {
      const target = href.split('#')[0];
      if (!target.startsWith('/')) return;
      const now = Date.now();
      const last = prefetchedAt.current.get(target);
      if (last !== undefined && now - last < PREFETCH_DEDUPE_MS) return;
      prefetchedAt.current.set(target, now);
      router.prefetch(target);
    },
    [router],
  );

  /** Обробники НАМІРУ — лише для пунктів зі статичною сторінкою і вимкненим авто-prefetch. */
  const intentProps = useCallback(
    (href: string) => ({
      onMouseEnter: () => prefetchRoute(href),
      onFocus: () => prefetchRoute(href),
      onPointerDown: () => prefetchRoute(href),
    }),
    [prefetchRoute],
  );

  /** Оптимістична підсвітка — для будь-якого пункту меню. */
  const markPending = useCallback(
    (href: string, e: MouseEvent<Element>) => {
      if (!isPlainLeftClick(e)) return;
      const target = href.split('#')[0].split('?')[0];
      if (!target.startsWith('/')) return;
      clearFallback();
      setPending({ href: target, from: pathname });
      fallbackTimer.current = setTimeout(() => {
        fallbackTimer.current = null;
        // Знімаємо рівно свій запис: новий клік лишається.
        setPending((p) => (p !== null && p.href === target ? null : p));
      }, PENDING_FALLBACK_MS);
    },
    [clearFallback, pathname],
  );

  return { intentProps, markPending, pendingHref };
}
