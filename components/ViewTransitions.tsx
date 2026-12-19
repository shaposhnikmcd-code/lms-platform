"use client";

/**
 * ПЕРЕХРЕСНЕ ЗГАСАННЯ СТОРІНОК (View Transitions API) — власна мінімальна реалізація
 * за зразком `next-view-transitions`, без залежності.
 *
 * ── ЯКУ ВАДУ ЦЕ ЛІКУЄ ──────────────────────────────────────────────────────
 * Будь-яка «поява» нової сторінки з прозорості показує між двома сторінками фон.
 * У нас кожна сторінка починається темно-зеленим hero, а фон світлий — тож
 * виходило темне → світле → темне: блимання. Тут нова сторінка проявляється поверх
 * непрозорої старої (одна анімація, звичайне накладання) — проміжного фону немає.
 *
 * ── ЧОМУ БЕЗ ОКРЕМОГО ПЕРЕХОДУ ПІГУЛКИ Й БЕЗ «ВОРІТ» ───────────────────────
 * Раніше перехід ішов у два кроки: окремий `startViewTransition` для пігулки меню
 * (180 мс, +140 мс фори) і лише потім `startViewTransition` сторінки з `GateView`
 * (`use(promise)`). Це давало ~440 мс тиші після кліку й усталення за 608–767 мс:
 * перший перехід затримував другий, а `GateView` змушував React двічі рендерити
 * передзавантажену сторінку.
 *
 * Тепер:
 *  1. На `pointerdown` (або `click` для клавіатури) підсвічуємо пункт меню звичайним
 *     рендером БЕЗ View Transition — для людини кадр встигає ще до відпуску кнопки
 *     (~80–120 мс до `click`), для миттєвого кліку чекаємо рівно 1 кадр (`rAF` +
 *     `MessageChannel`), щоб підсвітка зʼявилась на екрані ≤ 100 мс.
 *  2. На `click` (щойно кадр із підсвіткою намальовано) запускаємо ОДИН
 *     `startViewTransition` для сторінки і всередині колбеку викликаємо `router.push`.
 *     Пігулка вже на новому місці й потрапляє в «старий» знімок, шапка нерухома
 *     (`site-header`), а нова сторінка рендериться один раз і одразу проявляється
 *     поверх старої (210 мс).
 *  3. Контексти розділено: `Link` підписаний лише на стабільні колбеки (`NavActionCtx`),
 *     а на `pendingHref` — лише `Navbar`, тож клік не перерендерює всі посилання сторінки.
 *
 * ── ДИНАМІЧНІ СТОРІНКИ (повільна відповідь) ───────────────────────────────
 * Скелетів (loading.tsx) немає навмисно. Якщо коміт не відбувся за STALL_MS (400 мс),
 * згасання скасовується (`skipTransition()`), колбек завершується, сторінка знову жива,
 * угорі зʼявляється тонка золота лінія, а коли сервер відповість — нова сторінка стане
 * на місце без згасання (світлого кадру немає).
 *
 * ── ЩО НЕ ПЕРЕХОПЛЮЄТЬСЯ ─────────────────────────────────────────────────
 * Кнопки «назад/вперед» браузера — миттєво (Next обробляє `popstate` синхронно).
 * `/courses` — без згасання (там заморожений `bundleAutoTuner` займає rAF).
 * Без підтримки API або з `prefers-reduced-motion: reduce` — звичайний перехід.
 */

import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { usePathname, useRouter } from "next/navigation";

/** Затримка показу золотої лінії для переходів без View Transitions (reduced-motion / /courses). */
const SLOW_MS = 300;
/** Скільки знімок старої сторінки може чекати коміту нової (динамічна сторінка з БД),
 * перш ніж згасання скасовується на користь живої сторінки й золотої лінії. */
const STALL_MS = 400;
/** Страховка: колбек переходу не має висіти вічно. */
const SAFETY_MS = 3_000;
/** Лінія й оптимістична пігулка не мають жити вічно, якщо перехід не стався. */
const GIVE_UP_MS = 8_000;
/** Якщо людина натиснула кнопку миші на посиланні й відвела курсор (click не прийшов),
 * повертаємо підсвітку меню на поточну сторінку. */
const CANCEL_HIGHLIGHT_MS = 200;

/**
 * Сторінки, НА які згасання не робимо — нова сторінка стає на місце одразу.
 * /courses: тюнер пакетів (`bundleAutoTuner`) займає основний потік у rAF одразу після
 * появи сторінки, тож View Transition тримав би стару сторінку замороженою.
 */
const NO_FADE_PATHS = ["/courses"];
const LOCALE_PREFIX = /^\/(?:uk|en|pl)(?=\/|$)/;

type ViewTransitionLike = {
  skipTransition: () => void;
  ready: Promise<void>;
  finished: Promise<void>;
  updateCallbackDone: Promise<void>;
};
type DocWithVT = Document & {
  startViewTransition?: (cb: () => Promise<void>) => ViewTransitionLike;
};

type NavApi = {
  /** Миттєве підсвічування пункту меню на `pointerdown` (ще до `click`). */
  highlight: (url: URL) => void;
  /** Перехід на внутрішню адресу; false — «не моя справа», хай іде звичайно. */
  navigate: (url: URL) => boolean;
};

const NavActionCtx = createContext<NavApi | null>(null);
const PendingHrefCtx = createContext<string | null>(null);

export function useViewTransitionNav(): NavApi | null {
  return useContext(NavActionCtx);
}

export function usePendingHref(): string | null {
  return useContext(PendingHrefCtx);
}

/** Виконує `fn` одразу після того, як браузер домалює поточний кадр (rAF → MessageChannel). */
function scheduleAfterPaint(fn: () => void): () => void {
  let cancelled = false;
  let ch: MessageChannel | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const rafId = requestAnimationFrame(() => {
    if (cancelled) return;
    if (typeof MessageChannel !== "undefined") {
      ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch?.port1.close();
        ch?.port2.close();
        if (!cancelled) fn();
      };
      ch.port2.postMessage(null);
    } else {
      timer = setTimeout(() => {
        if (!cancelled) fn();
      }, 0);
    }
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
    if (timer !== null) clearTimeout(timer);
    if (ch) {
      ch.port1.close();
      ch.port2.close();
    }
  };
}

export default function ViewTransitions({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const finishRef = useRef<(() => void) | null>(null);
  const pendingRef = useRef<string | null>(null);
  const pillPaintedForRef = useRef<string | null>(null);
  const navSeqRef = useRef(0);
  const cancelNavPaintRef = useRef<(() => void) | null>(null);
  const cancelPillTrackRef = useRef<(() => void) | null>(null);
  const cancelHighlightRef = useRef<(() => void) | null>(null);
  const giveUpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Layout-ефект на зміні адреси = «нова сторінка вже в DOM» (до малювання):
  // завершує колбек згасання, і браузер знімає нову сторінку.
  useLayoutEffect(() => {
    pendingRef.current = null;
    pillPaintedForRef.current = null;
    const finish = finishRef.current;
    finishRef.current = null;
    finish?.();
  }, [pathname]);

  // Куди клікнули (для миттєвої підсвітки меню) і чи чекаємо сервер (золота лінія).
  const [pending, setPending] = useState<string | null>(null);
  const [slow, setSlow] = useState<string | null>(null);

  // Адреса змінилась (будь-яким шляхом, і «назад» теж) — очікування скінчилось.
  // Скидання під час рендеру: без зайвого кадру зі старим станом пігулки чи лінії.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setPending(null);
    setSlow(null);
  }

  const showSlowLine = slow !== null && slow === pathname;

  const clearHighlightCancel = useCallback(() => {
    cancelHighlightRef.current?.();
    cancelHighlightRef.current = null;
  }, []);

  const highlight = useCallback(
    (url: URL) => {
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname) return;

      const target = url.pathname;
      clearHighlightCancel();
      cancelPillTrackRef.current?.();

      pendingRef.current = target;
      pillPaintedForRef.current = null;
      setPending(target);

      cancelPillTrackRef.current = scheduleAfterPaint(() => {
        if (pendingRef.current === target) {
          pillPaintedForRef.current = target;
        }
      });

      // Якщо кнопку миші відпустили поза посиланням (click не стався) — прибираємо підсвітку.
      let timer: ReturnType<typeof setTimeout> | null = null;
      const onUp = () => {
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        timer = setTimeout(() => {
          if (pendingRef.current === target) {
            pendingRef.current = null;
            pillPaintedForRef.current = null;
            setPending((p) => (p === target ? null : p));
          }
        }, CANCEL_HIGHLIGHT_MS);
      };
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
      cancelHighlightRef.current = () => {
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        if (timer !== null) clearTimeout(timer);
      };
    },
    [clearHighlightCancel],
  );

  const navigate = useCallback(
    (url: URL): boolean => {
      if (url.origin !== window.location.origin) return false;
      // Лише інша СТОРІНКА. Зміна лише ?query чи #якоря — та сама сторінка, звичайний шлях.
      if (url.pathname === window.location.pathname) return false;

      clearHighlightCancel();
      cancelNavPaintRef.current?.();
      cancelNavPaintRef.current = null;
      cancelPillTrackRef.current?.();
      cancelPillTrackRef.current = null;

      // Якщо попередній перехід ще не встиг завершитись — закриваємо його чисто.
      const prevFinish = finishRef.current;
      finishRef.current = null;
      prevFinish?.();

      const seq = ++navSeqRef.current;
      const href = url.pathname + url.search + url.hash;
      const from = pathnameRef.current;
      const target = url.pathname;

      if (giveUpTimer.current) clearTimeout(giveUpTimer.current);
      giveUpTimer.current = setTimeout(() => {
        if (seq !== navSeqRef.current) return;
        pendingRef.current = null;
        pillPaintedForRef.current = null;
        setPending((p) => (p === target ? null : p));
        setSlow((s) => (s === from ? null : s));
      }, GIVE_UP_MS);

      const doc = document as DocWithVT;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const noFade = NO_FADE_PATHS.includes(target.replace(LOCALE_PREFIX, "") || "/");

      // Перехід без View Transitions (reduced-motion, немає API, або /courses):
      // підсвічуємо пункт меню одразу (≤ 100 мс), а для /courses тримаємо активний
      // цикл кадрів (BeginMainFrame) на час коміту, щоб браузер устиг намалювати
      // нову сторінку ДО важкого rAF-тюнера пакетів.
      if (typeof doc.startViewTransition !== "function" || reduced || noFade) {
        const alreadyPainted = pillPaintedForRef.current === target;
        pendingRef.current = target;
        if (!alreadyPainted) {
          flushSync(() => {
            setSlow(null);
            setPending(target);
          });
        } else {
          setSlow(null);
        }
        let done = false;
        let rafId = 0;
        const slowTimer = setTimeout(() => {
          if (!done && seq === navSeqRef.current) setSlow(from);
        }, SLOW_MS);
        if (noFade) {
          const tick = () => {
            if (!done && seq === navSeqRef.current) rafId = requestAnimationFrame(tick);
          };
          rafId = requestAnimationFrame(tick);
        }
        finishRef.current = () => {
          done = true;
          clearTimeout(slowTimer);
          if (rafId) cancelAnimationFrame(rafId);
        };
        const go = () => {
          if (seq !== navSeqRef.current) return;
          startTransition(() => {
            router.push(href);
          });
        };
        if (noFade && !alreadyPainted) {
          cancelNavPaintRef.current = scheduleAfterPaint(go);
        } else {
          go();
        }
        return true;
      }

      const alreadyPainted = pillPaintedForRef.current === target;
      pendingRef.current = target;
      if (!alreadyPainted) {
        flushSync(() => {
          setSlow(null);
          setPending(target);
        });
      } else {
        setSlow(null);
      }

      const startVT = doc.startViewTransition.bind(doc);
      const startPage = () => {
        if (seq !== navSeqRef.current) return;
        let stall: ReturnType<typeof setTimeout> | undefined;
        let settled = false;
        const page = startVT(
          () =>
            new Promise<void>((resolve) => {
              const done = () => {
                if (settled) return;
                settled = true;
                clearTimeout(safety);
                clearTimeout(stall);
                resolve();
              };
              const safety = setTimeout(done, SAFETY_MS);
              finishRef.current = done;
              // Якщо сервер думає довше STALL_MS (динамічна сторінка) — скасовуємо
              // згасання й розморожуємо сторінку: показуємо золоту лінію, а нова
              // сторінка стане на місце одразу після відповіді без блимання.
              stall = setTimeout(() => {
                if (settled || seq !== navSeqRef.current) return;
                page.skipTransition();
                done();
                setSlow(from);
              }, STALL_MS);
              router.push(href);
            }),
        );
        page.ready.catch(() => {});
        page.finished.catch(() => {});
        page.updateCallbackDone.catch(() => {});
      };

      if (alreadyPainted) {
        // Людина встигла побачити підсвітку ще між pointerdown і click — стартуємо одразу.
        startPage();
      } else {
        // Миттєвий клік (клавіатура / короткий тап / автотест): віддаємо браузеру 1 кадр,
        // щоб підсвітка меню намалювалась на екрані ≤ 100 мс, і одразу стартуємо згасання.
        cancelNavPaintRef.current = scheduleAfterPaint(startPage);
      }

      return true;
    },
    [clearHighlightCancel, router],
  );

  // Стабільний обʼєкт на весь час життя layout — жоден `<Link>` не перерендерюється при зміні сторінки.
  const navApi = useMemo<NavApi>(() => ({ highlight, navigate }), [highlight, navigate]);

  return (
    <NavActionCtx.Provider value={navApi}>
      <PendingHrefCtx.Provider value={pending}>
        {showSlowLine && <div className="uimp-nav-progress" aria-hidden="true" />}
        {children}
      </PendingHrefCtx.Provider>
    </NavActionCtx.Provider>
  );
}
