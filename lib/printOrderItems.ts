/// Чисті (без БД) правила для позицій замовлення «Поліграфії» — їх імпортують і серверні
/// роути, і клієнтські екрани менеджера/адміна. Усе, що читає БД, — у `lib/printProducts.ts`.

/// Ключ позиції «Конектор» у запиті клієнта (`items[].productId`).
export const CONNECTOR_ITEM_KEY = "connector";
export const CONNECTOR_ITEM_TITLE = "Гра «Конектор»";

/// Межі кількості: на одну позицію і на все замовлення (одна посилка).
export const ORDER_ITEM_MAX_QTY = 20;
export const ORDER_TOTAL_MAX_QTY = 50;

export interface OrderItemLike {
  productId: string | null;
  title: string;
  quantity: number;
}

/// Короткий опис складу замовлення: «Гра «Конектор» × 2, 3D стікери «НЕодин» × 1».
/// Замовлення без позицій (до появи каталогу, зовнішні продажі) — це одна гра.
export function describeOrderItems(items: OrderItemLike[] | null | undefined): string {
  if (!items || items.length === 0) return CONNECTOR_ITEM_TITLE;
  return items.map((i) => (i.quantity > 1 ? `${i.title} × ${i.quantity}` : i.title)).join(", ");
}

/// Колонка «Вид» в адмінці (Платежі / Логи). Звичайне замовлення однієї гри лишається
/// «Конектор», щоб назви в обох таблицях збігались, як і раніше.
export function orderItemsAdminLabel(items: OrderItemLike[] | null | undefined): string {
  if (!items || items.length === 0) return "Конектор";
  return items
    .map((i) => {
      const name = i.productId === null ? "Конектор" : i.title;
      return i.quantity > 1 ? `${name} × ${i.quantity}` : name;
    })
    .join(" + ");
}

/// Назва товару для WayForPay (віджет оплати, лист, квитанція). WFP обрізає довгі назви,
/// тому тримаємо розумну межу.
export function orderItemsProductName(items: OrderItemLike[] | null | undefined): string {
  if (!items || items.length === 0) return "Гра Конектор";
  if (items.length === 1 && items[0].productId === null && items[0].quantity === 1) return "Гра Конектор";
  const s = describeOrderItems(items);
  return s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

export function orderHasConnector(items: OrderItemLike[] | null | undefined): boolean {
  return !items || items.length === 0 || items.some((i) => i.productId === null);
}

/// true — звичайне замовлення «одна гра» (у т.ч. старі замовлення без позицій).
export function isPlainConnectorOrder(items: OrderItemLike[] | null | undefined): boolean {
  if (!items || items.length === 0) return true;
  return items.length === 1 && items[0].productId === null && items[0].quantity === 1;
}

/// Позначка складу для таблиць менеджера й адміна. null для звичайного «1 × гра» —
/// там нічого додатково показувати не треба.
export function orderItemsBadge(items: OrderItemLike[] | null | undefined): string | null {
  return isPlainConnectorOrder(items) ? null : orderItemsAdminLabel(items);
}
