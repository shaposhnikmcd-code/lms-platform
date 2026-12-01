/// Ціни й промокоди позицій замовлення «Поліграфії» (гра «Конектор» + товари каталогу).
/// Чисті правила без БД — можна імпортувати в клієнт і в тести (`npm run test:printpricing`).
///
/// Один механізм для гри й товарів: запис `CategoryPromoOverride` з категорією
/// `connector` (гра) або `print:<id товару>` (товар) — ціна, стара ціна, два промокоди
/// з фіксованою ціною і вікном дії. Редагується в адмінці «Курси» тим самим рядком і тим
/// самим API (`/api/admin/category-promo/[category]`). Порожня ціна в записі — запасна:
/// для гри `CONNECTOR_DEFAULT_PRICE`, для товару `PrintProduct.price` (початкова ціна,
/// задана при створенні товару; після створення не змінюється).
/// Читання з БД — `getPrintItemPricing` у `lib/printProducts.ts`.

import { isPromoWindowActive } from './promoWindow';

/// Ключ позиції гри в замовленні і категорія її цін.
export const CONNECTOR_PRICE_KEY = 'connector';
export const PRINT_PRICE_CATEGORY_PREFIX = 'print:';

/// Id товару в категорії — те, що генерує Prisma (`cuid`): латиниця й цифри.
const PRODUCT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/// Категорія цін товару каталогу.
export function printPriceCategory(productId: string): string {
  return `${PRINT_PRICE_CATEGORY_PREFIX}${productId}`;
}

/// Id товару з категорії `print:<id>`; null — це не категорія товару (або зіпсована).
export function printProductIdFromCategory(category: string): string | null {
  if (!category.startsWith(PRINT_PRICE_CATEGORY_PREFIX)) return null;
  const id = category.slice(PRINT_PRICE_CATEGORY_PREFIX.length);
  return PRODUCT_ID_RE.test(id) ? id : null;
}

/// Категорія цін позиції замовлення за її ключем ('connector' або id товару).
export function priceCategoryForKey(key: string): string {
  return key === CONNECTOR_PRICE_KEY ? CONNECTOR_PRICE_KEY : printPriceCategory(key);
}

/// Поля запису `CategoryPromoOverride`, потрібні для ціни.
export interface PriceRow {
  price: number | null;
  oldPrice: number | null;
  promo1Code: string | null;
  promo1Price: number | null;
  promo1StartsAt: Date | null;
  promo1ExpiresAt: Date | null;
  promo2Code: string | null;
  promo2Price: number | null;
  promo2StartsAt: Date | null;
  promo2ExpiresAt: Date | null;
}

export interface PromoSlot {
  code: string;
  price: number;
  startsAt: Date | null;
  expiresAt: Date | null;
}

/// Чинна ціна позиції: ціна, перекреслена «стара» і промокоди.
export interface ItemPricing {
  price: number;
  oldPrice: number | null;
  /// Порядок як у сервері досі: спершу слот promo1, потім promo2.
  promos: PromoSlot[];
}

/// ЄДИНА формула чинної ціни: ціна із запису, а якщо її нема — запасна (дефолт гри
/// або початкова ціна товару). Промокоди — лише повні пари «код + ціна».
export function resolveItemPricing(fallbackPrice: number, row: PriceRow | null | undefined): ItemPricing {
  const promos: PromoSlot[] = [];
  if (row?.promo1Code && row.promo1Price !== null) {
    promos.push({ code: row.promo1Code, price: row.promo1Price, startsAt: row.promo1StartsAt, expiresAt: row.promo1ExpiresAt });
  }
  if (row?.promo2Code && row.promo2Price !== null) {
    promos.push({ code: row.promo2Code, price: row.promo2Price, startsAt: row.promo2StartsAt, expiresAt: row.promo2ExpiresAt });
  }
  return {
    price: row?.price ?? fallbackPrice,
    oldPrice: row?.oldPrice ?? null,
    promos,
  };
}

export function normalizePromoCode(code: unknown): string {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

/// Результат перевірки коду для однієї позиції:
/// `active` — діє, ціна одиниці = `price`; `not_started` / `expired` — код цієї позиції,
/// але вікно дії зараз закрите; null — у позиції такого коду нема.
export type PromoMatch =
  | { status: 'active'; price: number }
  | { status: 'not_started' | 'expired' }
  | null;

export function matchPromo(pricing: ItemPricing, code: unknown, now: Date = new Date()): PromoMatch {
  const c = normalizePromoCode(code);
  if (!c) return null;
  let inactive: PromoMatch = null;
  for (const slot of pricing.promos) {
    if (slot.code !== c) continue;
    if (isPromoWindowActive(slot.startsAt, slot.expiresAt, now)) {
      return { status: 'active', price: Math.max(1, slot.price) };
    }
    if (!inactive) {
      inactive = { status: slot.startsAt && now.getTime() < slot.startsAt.getTime() ? 'not_started' : 'expired' };
    }
  }
  return inactive;
}

export interface OrderLineInput {
  /// 'connector' або id товару каталогу.
  key: string;
  /// `productId` позиції в БД: null — гра.
  productId: string | null;
  title: string;
  quantity: number;
  pricing: ItemPricing;
}

export interface PricedOrderLine {
  key: string;
  productId: string | null;
  title: string;
  quantity: number;
  /// Фактична ціна одиниці (після промокоду / адмін-тесту) — знімок у `ConnectorOrderItem.unitPrice`.
  unitPrice: number;
  /// Промокод подіяв на цю позицію.
  promoApplied: boolean;
}

/// Сума замовлення «Поліграфії» — те саме рахує `POST /api/connector`.
/// Ціна одиниці кожної позиції:
///   промокод цієї позиції діє (код і вікно) → його ціна (мінімум 1 ₴);
///   інакше адмін/менеджер → 1 ₴;
///   інакше → чинна ціна позиції.
/// Сума = Σ ціна одиниці × кількість. Код, що не підходить жодній позиції, просто ігнорується
/// (як і досі для гри). Промокод має пріоритет над адмін-тестом — так було в гри завжди.
export function priceOrderLines(args: {
  lines: OrderLineInput[];
  promoCode?: unknown;
  staff: boolean;
  now?: Date;
}): { lines: PricedOrderLine[]; amount: number; promoMatched: boolean } {
  const now = args.now ?? new Date();
  let promoMatched = false;
  const lines = args.lines.map((l): PricedOrderLine => {
    const m = matchPromo(l.pricing, args.promoCode, now);
    const promoApplied = m?.status === 'active';
    if (promoApplied) promoMatched = true;
    const unitPrice = m?.status === 'active' ? m.price : args.staff ? 1 : l.pricing.price;
    return { key: l.key, productId: l.productId, title: l.title, quantity: l.quantity, unitPrice, promoApplied };
  });
  const amount = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  return { lines, amount, promoMatched };
}

/// Перевірка коду для форми замовлення (`/api/promo/validate` з `items`): ціни одиниці по
/// позиціях, на які код діє, або причина відмови. Та сама `matchPromo`, що й у сумі замовлення.
export function promoPricesForItems(
  pricingByKey: Map<string, ItemPricing>,
  code: unknown,
  now: Date = new Date(),
): { prices: Record<string, number>; reason: 'not_found' | 'not_started' | 'expired' | null } {
  const prices: Record<string, number> = {};
  let reason: 'not_started' | 'expired' | null = null;
  for (const [key, pricing] of pricingByKey) {
    const m = matchPromo(pricing, code, now);
    if (m?.status === 'active') prices[key] = m.price;
    else if (m && !reason) reason = m.status;
  }
  if (Object.keys(prices).length > 0) return { prices, reason: null };
  return { prices, reason: reason ?? 'not_found' };
}
