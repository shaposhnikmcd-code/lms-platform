'use client';

/**
 * Меню шапки: передзавантаження ЗА НАМІРОМ. Суть — з Фреї
 * (`src/lib/navigation/use-intent-prefetch.ts`), без фонового прогріву і без `kind: FULL`.
 *
 * Наведення, фокус або натискання кнопки миші просять Next передзавантажити сторінку —
 * до відпуску кнопки вона вже в памʼяті браузера. Викликач вішає це ЛИШЕ на пункти, у
 * яких автоматичний prefetch вимкнено (`prefetch: false`), а сторінка статична (ISR):
 * тоді запит іде в готовий HTML/RSC з CDN, без функції й бази. Пунктам з автоматичним
 * prefetch це нічого не додає (Next уже тягне їх, щойно вони видні), а динамічним
 * адресам коштувало б рендер функцією й звернення до бази на кожне наведення.
 *
 * Підсвітку пункту після кліку веде components/ViewTransitions.tsx (разом зі згасанням).
 */

import { useCallback, useRef } from 'react';

/**
 * Скільки маршрут вважається «вже передзавантаженим» — та сама величина, що
 * `experimental.staleTimes.static` у `next.config.mjs` (300 с): доки клієнтський
 * кеш сторінки живий, повторний prefetch нічого не додає, лише зайвий запит на
 * кожен рух миші вздовж меню.
 */
export const PREFETCH_DEDUPE_MS = 300_000;

export type IntentRouter = { prefetch: (href: string) => unknown };

export function useIntentPrefetch({ router }: { router: IntentRouter }) {
  // Ref, а не стан: запис часу не має перемальовувати меню на кожен рух миші.
  const prefetchedAt = useRef<Map<string, number>>(new Map());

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

  return { intentProps };
}
