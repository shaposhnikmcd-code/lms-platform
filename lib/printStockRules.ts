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

/// Товар знову можна купити: видно на сайті, продаж не зупинено, залишок не 0.
export function isStockAvailable(p: { stock: number | null; paused: boolean; active?: boolean }): boolean {
  if (p.active === false || p.paused) return false;
  return p.stock === null || p.stock > 0;
}

/// Ключ незавершеної підписки «повідомити»: унікальний серед ще не сповіщених.
export function stockSubscriptionPendingKey(productKey: string, email: string): string {
  return `${productKey}|${email.trim().toLowerCase()}`;
}
