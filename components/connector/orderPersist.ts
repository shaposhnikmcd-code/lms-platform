/// Збереження замовлення «Поліграфії» в `localStorage`: склад (що і скільки) і поля форми
/// доставки. Читати лише після монтування (на сервері storage нема) — інакше розсинхрон
/// гідратації. Будь-яка помилка storage (приватне вікно, квота) тихо ігнорується.

/// Сторінка `/games` (склад + форма).
export const PRINT_ORDER_KEY = 'uimp.print.order.v1';
/// `/links/connector` (там лише гра) — тільки поля форми, окремим ключем.
export const GAME_ORDER_KEY = 'uimp.print.order.v1.game';

const VERSION = 1;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const ITEM_MAX_QTY = 20;
export const ORDER_MAX_QTY = 50;

export interface StoredOrder {
  items?: Record<string, number>;
  form?: unknown;
}

export function readOrder(key: string): StoredOrder | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || data.v !== VERSION || typeof data.ts !== 'number') {
      window.localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - data.ts > TTL_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return { items: data.items, form: data.form };
  } catch {
    return null;
  }
}

/// Оновлює лише передані частини запису (склад і форму пишуть різні компоненти).
export function patchOrder(key: string, patch: StoredOrder): void {
  try {
    const prev = readOrder(key) ?? {};
    window.localStorage.setItem(key, JSON.stringify({ v: VERSION, ts: Date.now(), ...prev, ...patch }));
  } catch {
    /* storage недоступний — замовлення просто не збережеться */
  }
}

export function clearOrder(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/// Скільки одиниць однієї позиції можна замовити: межа 20 і, якщо залишок ведеться, сам залишок.
export function itemLimit(stock: number | null | undefined): number {
  return typeof stock === 'number' ? Math.max(0, Math.min(ITEM_MAX_QTY, Math.floor(stock))) : ITEM_MAX_QTY;
}

/// Звіряє збережений склад із поточним каталогом: чужі ключі (товару нема, на паузі,
/// прихований) тихо зникають, кількість обрізається межами 20 на позицію і 50 на замовлення,
/// а ще залишком (`stocks[key]` — число; null / нема — залишок не ведеться).
export function sanitizeItems(
  stored: unknown,
  allowedKeys: string[],
  stocks?: Record<string, number | null | undefined>,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!stored || typeof stored !== 'object') return out;
  const src = stored as Record<string, unknown>;
  let total = 0;
  for (const key of allowedKeys) {
    const q = src[key];
    if (typeof q !== 'number' || !Number.isFinite(q)) continue;
    const qty = Math.min(itemLimit(stocks?.[key]), Math.floor(q), ORDER_MAX_QTY - total);
    if (qty <= 0) continue;
    out[key] = qty;
    total += qty;
  }
  return out;
}
