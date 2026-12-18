"use client";

/**
 * ПЕРЕХРЕСНЕ ЗГАСАННЯ СТОРІНОК (View Transitions API) — власна мінімальна реалізація
 * за зразком `next-view-transitions`, без залежності.
 *
 * ── ЯКУ ВАДУ ЦЕ ЛІКУЄ ──────────────────────────────────────────────────────
 * Будь-яка «поява» нової сторінки з прозорості показує між двома сторінками фон.
 * У нас кожна сторінка починається темно-зеленим hero, а фон світлий — тож
 * виходило темне → світле → темне: блимання. Тут стара сторінка гасне, ПОКИ нова
 * проявляється (браузер змішує два знімки, `plus-lighter`), проміжного фону немає.
 *
 * ── ЯК ───────────────────────────────────────────────────────────────────
 * Клік по `Link` (components/ViewTransitionLink.tsx) кличе `navigate`:
 *  1. окремий короткий перехід — лише пігулка меню: вона пливе до нового пункту з
 *     першого кадру, сторінка під нею ще та сама;
 *  2. `router.push` у React-переході: нова сторінка рендериться У ФОНІ, стара жива;
 *     коміт тримають «ворота» (`GateView`, після `children`), які зачиняються лише в
 *     рендері з НОВОЮ адресою — тобто коли роутер уже має нову сторінку (для
 *     динамічної — коли відповів сервер) і React дорендерив її до кінця;
 *  3. ворота дійшли → (пігулка вже майже допливла) `startViewTransition` знімає стару
 *     сторінку → ворота відчиняються → коміт → layout-ефект на зміні адреси
 *     завершує колбек → браузер накладає нову сторінку на стару.
 * Тож «заморожений» кадр — лише знімок і коміт, а не рендер чи сервер.
 *
 * ── ДИНАМІЧНІ СТОРІНКИ (повільна відповідь) ───────────────────────────────
 * Поки сервер думає, стара сторінка стоїть і живе. Скелетів (loading.tsx) немає
 * навмисно: з ними Next комітив би сірий скелет одразу, і згасання йшло б у скелет.
 * Якщо за SLOW_MS нова сторінка не готова — угорі тонка золота лінія. Якщо знімок
 * уже зроблено, а коміту немає довше за STALL_MS, згасання скасовується: сторінка
 * знову жива, лінія, нова стане на місце без згасання (світлого кадру немає — немає
 * прозорості).
 *
 * ── ЩО НЕ ПЕРЕХОПЛЮЄТЬСЯ ─────────────────────────────────────────────────
 * Кнопки «назад/вперед» браузера — миттєво, як і було: Next обробляє `popstate`
 * синхронно, і знімок «старої» сторінки вже не встигнути зробити надійно.
 * Без підтримки API або з `prefers-reduced-motion: reduce` — звичайний перехід.
 */

import {
  createContext,
  startTransition,
  use,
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

/** Скільки «стара сторінка стоїть» до того, як показати лінію очікування. */
const SLOW_MS = 300;
/** Скільки знімок старої сторінки може стояти, чекаючи коміту нової (рендер важкої
 * сторінки — до ~300 мс), перш ніж згасання скасовується на користь живої сторінки. */
const STALL_MS = 400;
/** Страховка: колбек переходу не має висіти вічно (браузер і сам скасує за ~4 с). */
const SAFETY_MS = 3_000;
/** Лінія й оптимістична пігулка не мають жити вічно, якщо перехід не стався. */
const GIVE_UP_MS = 8_000;

/**
 * Сторінки, НА які згасання не робимо — нова сторінка стає на місце одразу.
 *
 * /courses: тюнер пакетів (bundleAutoTuner, заморожений) одразу після появи сторінки
 * займає основний потік на ~1,5 с у `requestAnimationFrame`. Згасання View Transitions
 * стартує в тому самому кадрі після його rAF-колбеків — тож стара сторінка стояла б
 * замороженою ці 1,5 с, а згасання пройшло б уже після (виміряно: кадрів немає з
 * 0,4 до 2,0 с). Без згасання браузер малює нову сторінку ДО тюнера, як і раніше;
 * світлого кадру немає, бо прозорості немає. Пігулка меню пливе так само.
 */
const NO_FADE_PATHS = ["/courses"];

/**
 * Скільки пігулка пливе, перш ніж може стартувати згасання сторінки (рух пігулки —
 * 180 мс у globals.css). Новий перехід завершує попередній; на 140 мс із 180 крива
 * ease-out пройшла ~95 % шляху, тож доскок непомітний, а згасання не чекає зайвого.
 */
const PILL_HEAD_START_MS = 140;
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

type Api = {
  /** Перехід на внутрішню адресу; false — «не моя справа», хай іде звичайно. */
  navigate: (url: URL) => boolean;
  /** Шлях (з префіксом мови, як у `usePathname`), куди людина щойно клікнула. */
  pendingHref: string | null;
};

const Ctx = createContext<Api | null>(null);

export function useViewTransitionNav(): Api | null {
  return useContext(Ctx);
}

/**
 * «Ворота» коміту нової сторінки. Стоять ПІСЛЯ `children`: React доходить до них лише
 * тоді, коли вся нова сторінка вже відрендерена (і дані динамічної сторінки прийшли).
 * Тут React чекає (`use`) — коміт не відбувається, стара сторінка жива. Провайдер
 * отримує сигнал «готово», знімає стару сторінку (`startViewTransition`) і лише тоді
 * відчиняє ворота: коміт займає мілісекунди, тож «заморожений» кадр — 1–2 кадри.
 */
type Gate = {
  /** Адреса, на яку йдемо (як у `usePathname`). */
  target: string;
  promise: Promise<void>;
  release: () => void;
  reached: boolean;
  onReach: () => void;
};

function GateView({ gate }: { gate: Gate | null }) {
  // Ворота стоять лише в тому рендері, де вже НОВА адреса: стан роутера для
  // динамічної сторінки приходить окремим оновленням, коли сервер відповів, — і
  // лише тоді «нова сторінка готова». Рендер без нової адреси (лише наш стан)
  // комітиться як є: на екрані нічого не міняється.
  const pathname = usePathname();
  if (!gate || pathname !== gate.target) return null;
  if (!gate.reached) {
    gate.reached = true;
    queueMicrotask(gate.onReach);
  }
  use(gate.promise);
  return null;
}

function makeGate(target: string, onReach: () => void): Gate {
  let release = () => {};
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { target, promise, release, reached: false, onReach };
}

export default function ViewTransitions({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  // Layout-ефект на зміні адреси = «нова сторінка вже в DOM» (до малювання):
  // тут завершується колбек згасання, і браузер знімає нову сторінку.
  const [gate, setGate] = useState<Gate | null>(null);
  const finishRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const finish = finishRef.current;
    finishRef.current = null;
    finish?.();
  }, [pathname]);

  // Куди клікнули (для пігулки меню) і чи чекаємо сервер довше за SLOW_MS (лінія).
  const [pending, setPending] = useState<string | null>(null);
  const [slow, setSlow] = useState<string | null>(null);
  const giveUpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Адреса змінилась (будь-яким шляхом, і «назад» теж) — очікування скінчилось.
  // Скидання ПІД ЧАС РЕНДЕРУ (похідний стан), а не в ефекті: без зайвого кадру,
  // у якому пігулка чи лінія ще показували б минулий перехід.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setPending(null);
    setSlow(null);
  }

  // `slow` тримає адресу, з якої чекаємо: запізнілий таймер на новій сторінці лінії не покаже.
  const showSlowLine = slow !== null && slow === pathname;

  const navigate = useCallback(
    (url: URL): boolean => {
      if (url.origin !== window.location.origin) return false;
      // Лише інша СТОРІНКА. Зміна лише ?query чи #якоря — та сама сторінка, звичайний шлях.
      if (url.pathname === window.location.pathname) return false;

      const href = url.pathname + url.search + url.hash;
      const from = pathname;
      const target = url.pathname;
      if (giveUpTimer.current) clearTimeout(giveUpTimer.current);
      giveUpTimer.current = setTimeout(() => {
        setPending((p) => (p === target ? null : p));
        setSlow((s) => (s === from ? null : s));
      }, GIVE_UP_MS);

      const doc = document as DocWithVT;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (typeof doc.startViewTransition !== "function" || reduced) {
        setPending(target);
        let done = false;
        setTimeout(() => {
          if (!done) setSlow(from);
        }, SLOW_MS);
        finishRef.current = () => {
          done = true;
        };
        router.push(href);
        return true;
      }

      setSlow(null);
      const startVT = doc.startViewTransition.bind(doc);

      // 1) Пігулка меню пливе до нового пункту ОДРАЗУ (сторінка під нею та сама,
      //    тож її «згасання» в собі не видно).
      const pill = startVT(async () => {
        flushSync(() => setPending(target));
      });
      let pillStartedAt = 0;
      pill.ready.then(
        () => {
          pillStartedAt = performance.now();
        },
        () => {},
      );
      pill.finished.catch(() => {});
      pill.updateCallbackDone.catch(() => {});

      // 2) Нова сторінка рендериться у фоні; коміт тримають ворота.
      const noFade = NO_FADE_PATHS.includes(target.replace(LOCALE_PREFIX, "") || "/");
      const g = makeGate(target, () => {
        clearTimeout(slowTimer);
        if (noFade) {
          g.release();
          return;
        }
        // Згасання сторінки — коли пігулка пройшла майже весь шлях (PILL_HEAD_START_MS),
        // а не після її `finished`: той приходить із запізненням, бо основний потік
        // зайнятий новою сторінкою, і додавав ~200 мс до кожного переходу.
        const left = pillStartedAt
          ? pillStartedAt + PILL_HEAD_START_MS - performance.now()
          : PILL_HEAD_START_MS;
        setTimeout(startPage, Math.max(0, left));
      });
      const startPage = () => {
        let stall: ReturnType<typeof setTimeout> | undefined;
        const page = startVT(
          () =>
            new Promise<void>((resolve) => {
              const safety = setTimeout(resolve, SAFETY_MS);
              finishRef.current = () => {
                clearTimeout(safety);
                clearTimeout(stall);
                resolve();
              };
              g.release();
              // Ворота можуть «дійти» раніше, ніж прийшли дані динамічної сторінки
              // (React дорендерює сусідів, поки сторінка чекає сервер). Тоді знімок
              // уже зроблено, і екран стоїть до коміту. Стоїть довше STALL_MS —
              // скасовуємо згасання: сторінка жива, золота лінія, нова стане на
              // місце без згасання, коли прийде.
              stall = setTimeout(() => {
                page.skipTransition();
                setSlow(from);
              }, STALL_MS);
            }),
        );
        page.ready.catch(() => {});
        page.finished.catch(() => {});
        page.updateCallbackDone.catch(() => {});
      };
      // 3) Сервер думає довше за SLOW_MS — тонка лінія; стара сторінка тим часом жива.
      const slowTimer = setTimeout(() => {
        if (!g.reached) setSlow(from);
      }, SLOW_MS);

      startTransition(() => {
        setGate(g);
        router.push(href);
      });
      return true;
    },
    [pathname, router],
  );

  const api = useMemo<Api>(() => ({ navigate, pendingHref: pending }), [navigate, pending]);

  return (
    <Ctx.Provider value={api}>
      {showSlowLine && <div className="uimp-nav-progress" aria-hidden="true" />}
      {children}
      <GateView gate={gate} />
    </Ctx.Provider>
  );
}
