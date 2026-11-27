/// Чисті (без БД) правила залишків «Поліграфії» і гри «Конектор». Можна імпортувати
/// в клієнтські компоненти. Усе, що читає чи пише БД, — у `lib/printStock.ts`.
///
/// Ключ товару — той самий, що й у запиті клієнта (`items[].productId`):
/// `'connector'` для гри, id `PrintProduct` для товару каталогу.

import { CONNECTOR_ITEM_KEY, type OrderItemLike } from "@/lib/printOrderItems";

/// Скільки хвилин неоплачене замовлення тримає списаний залишок. Після цього залишок
/// повертається «ледаче» (`releaseExpiredStockReservations`). Одна константа на все.
export const PRINT_STOCK_RESERVATION_MINUTES = 30;

/// Межа значення, яке адмін може ввести в «В наявності, шт.».
export const PRINT_STOCK_MAX = 100000;

/// Попередження в `managerNote`, коли оплата прийшла вже після повернення резерву, а
/// списати знову не вдалося (товару не вистачає). Гроші однаково зафіксовані.
export const LATE_PAYMENT_STOCK_WARNING =
  "⚠️ Оплачено після зняття резерву — перевірте наявність";

export interface StockLine {
  /// `'connector'` або id товару каталогу.
  key: string;
  quantity: number;
}

/// Товару не вистачило при оформленні: `available` — скільки лишилось зараз.
export interface StockShortage {
  productId: string;
  available: number;
}

/// Позиції замовлення → рядки залишку (по одному на товар, кількості складено).
/// Замовлення без позицій (старі, зовнішні продажі) — це «1 × Конектор».
export function stockLinesForOrder(items: Pick<OrderItemLike, "productId" | "quantity">[] | null | undefined): StockLine[] {
  if (!items || items.length === 0) return [{ key: CONNECTOR_ITEM_KEY, quantity: 1 }];
  const byKey = new Map<string, number>();
  for (const i of items) {
    if (!Number.isInteger(i.quantity) || i.quantity <= 0) continue;
    const key = i.productId ?? CONNECTOR_ITEM_KEY;
    byKey.set(key, (byKey.get(key) ?? 0) + i.quantity);
  }
  return sortStockLines([...byKey].map(([key, quantity]) => ({ key, quantity })));
}

/// Стабільний порядок оновлень (гра першою, далі товари за id) — щоб два паралельні
/// замовлення з кількома товарами брали блокування рядків в одному порядку.
export function sortStockLines(lines: StockLine[]): StockLine[] {
  return [...lines].sort((a, b) => {
    if (a.key === b.key) return 0;
    if (a.key === CONNECTOR_ITEM_KEY) return -1;
    if (b.key === CONNECTOR_ITEM_KEY) return 1;
    return a.key < b.key ? -1 : 1;
  });
}

/// Скільки повертати по замовленню: рядки лише тих товарів, чий залишок ведеться зараз
/// (`stocks[key]` — число). `null` / невідомий товар — залишок не ведеться, повертати нічого.
export function stockReturnPlan(
  items: Pick<OrderItemLike, "productId" | "quantity">[] | null | undefined,
  stocks: Record<string, number | null | undefined>,
): StockLine[] {
  return stockLinesForOrder(items).filter((l) => typeof stocks[l.key] === "number");
}

/// Значення поля «В наявності, шт.» з адмінки: ціле 0…PRINT_STOCK_MAX або порожньо (null).
/// `'invalid'` — показати помилку.
export function parseAdminStock(raw: unknown): number | null | "invalid" {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!t) return null;
    if (!/^\d+$/.test(t)) return "invalid";
    raw = Number(t);
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > PRINT_STOCK_MAX) return "invalid";
  return raw;
}

/// «Лишилось N» на сайті і сигнал менеджерам «Закінчується» — при залишку 1…STOCK_FEW_MAX.
/// Одне джерело порога для сторінки й сповіщень.
export const STOCK_FEW_MAX = 5;

/// ЄДИНЕ правило «чи можна купити зараз» (товар каталогу або гра): видно на сайті, продаж
/// не зупинено І (залишок не ведеться АБО > 0). Ним користуються: підписка «повідомити»
/// (приймається, коли купити НЕ можна), розсилка «знову в наявності», адмінка.
export function isStockAvailable(p: { stock: number | null; paused: boolean; active?: boolean }): boolean {
  if (p.active === false || p.paused) return false;
  return p.stock === null || p.stock > 0;
}

type Availability = { stock: number | null; paused: boolean; active?: boolean };

/// Чи запускати розсилку «знову в наявності» після збереження в адмінці.
/// `became_available` — стан перейшов із «купити не можна» в «можна» (піднято залишок з 0
/// або знято паузу при залишку null/>0). `leftover` — товар і до збереження був доступний,
/// але хтось ще чекає (минулого разу пошта відмовила чи впертись у ліміт листів за раз) —
/// дочищаємо. null — не запускати (купити досі не можна або ніхто не чекає).
export function backInStockTrigger(
  before: Availability | null,
  after: Availability,
  waiting: number,
): "became_available" | "leftover" | null {
  if (waiting <= 0 || !isStockAvailable(after)) return null;
  return before && isStockAvailable(before) ? "leftover" : "became_available";
}

/// Перетин порогу залишку при списанні (результат атомарного UPDATE … RETURNING):
/// `'out'` — було > 0, стало 0; `'low'` — було > STOCK_FEW_MAX, стало 1…STOCK_FEW_MAX.
/// Обидва пороги одразу (напр. 7 → 0) — лише `'out'`. Залишок не ведеться (null) — null.
export function stockThresholdCrossing(
  before: number | null | undefined,
  after: number | null | undefined,
  fewMax: number = STOCK_FEW_MAX,
): "low" | "out" | null {
  if (typeof before !== "number" || typeof after !== "number") return null;
  if (after >= before) return null;
  if (before > 0 && after <= 0) return "out";
  if (before > fewMax && after <= fewMax) return "low";
  return null;
}

/// Перетин порогу по одному товару — для сповіщення менеджерам.
export interface StockCrossing {
  /// `'connector'` або id товару каталогу.
  key: string;
  /// Назва українською (як у листах і замовленнях).
  title: string;
  kind: "low" | "out";
  /// Залишок після списання.
  left: number;
}

/// Текст повідомлення менеджерам у Telegram (HTML-режим; назву екранує викликач-функція).
export function lowStockMessageLine(c: Pick<StockCrossing, "title" | "kind" | "left">, escape: (s: string) => string = (s) => s): string {
  return c.kind === "out"
    ? `⛔ <b>Закінчився: ${escape(c.title)}.</b> Продаж на сайті зупинився сам. Залишок оновлюється в адмінці → Товари.`
    : `⚠️ <b>Закінчується: ${escape(c.title)}</b> — лишилось ${c.left} шт.`;
}

/// Ключ незавершеної підписки «повідомити»: унікальний серед ще не сповіщених.
export function stockSubscriptionPendingKey(productKey: string, email: string): string {
  return `${productKey}|${email.trim().toLowerCase()}`;
}
