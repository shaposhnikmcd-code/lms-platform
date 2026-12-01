import prisma from "@/lib/prisma";
import {
  CONNECTOR_PAUSED_LABEL_DEFAULT,
  CONNECTOR_SALES_LOCALES,
  type ConnectorSalesLocale,
} from "@/lib/connectorSales";
import { CONNECTOR_DEFAULT_PRICE } from "@/lib/connectorPricing";
import {
  CONNECTOR_PRICE_KEY,
  priceCategoryForKey,
  priceOrderLines,
  resolveItemPricing,
  type ItemPricing,
  type OrderLineInput,
  type PriceRow,
} from "@/lib/printPricingRules";

/// Каталог «Поліграфія» — товари з доставкою (наліпки тощо), які замовляються тим самим
/// флоу, що й гра «Конектор»: `POST /api/connector` → `ConnectorOrder` + `ConnectorOrderItem`.
/// Сам Конектор у каталозі НЕ лежить (своя ціна в `CategoryPromoOverride`, свій стан
/// продажу в `ConnectorSalesSetting`), але в замовленні він — така сама позиція з
/// `productId = null`. Єдине місце, де складаються позиції, ціни й назви, — цей файл.
/// Ціни й промокоди гри й товарів — один механізм (`CategoryPromoOverride`, категорії
/// `connector` і `print:<id>`, адмінка «Курси»); `PrintProduct.price` — лише початкова/запасна.

export const PRINT_TITLE_MAX = 120;
export const PRINT_DESCRIPTION_MAX = 2000;
export const PRINT_PRICE_MAX = 100000;
export const PRINT_IMAGES_MAX = 8;

export interface PrintProductRow {
  id: string;
  slug: string;
  titleUk: string;
  titleEn: string | null;
  titlePl: string | null;
  descriptionUk: string;
  descriptionEn: string | null;
  descriptionPl: string | null;
  price: number;
  images: string[];
  active: boolean;
  paused: boolean;
  pausedLabel: string | null;
  pausedNote: string | null;
  pausedLabelEn: string | null;
  pausedNoteEn: string | null;
  pausedLabelPl: string | null;
  pausedNotePl: string | null;
  sortOrder: number;
  /// Залишок, шт.; null — не ведеться (продаж без обмежень).
  stock: number | null;
}

/// Те, що бачить одна мовна версія сайту.
export interface PrintProductPublic {
  id: string;
  slug: string;
  title: string;
  description: string;
  /// Чинна ціна (`getPrintItemPricing`), не `PrintProduct.price`.
  price: number;
  /// Стара (перекреслена) ціна з адмінки «Курси»; null — не показувати.
  oldPrice: number | null;
  images: string[];
  paused: boolean;
  pausedLabel: string;
  pausedNote: string | null;
  /// Залишок, шт.; null — не ведеться (продаж без обмежень), 0 — немає в наявності.
  /// Сервер однаково перевіряє залишок при оформленні (`409 out_of_stock`).
  stock: number | null;
}

function toLocale(locale: string): ConnectorSalesLocale {
  return (CONNECTOR_SALES_LOCALES as readonly string[]).includes(locale)
    ? (locale as ConnectorSalesLocale)
    : "uk";
}

/// Назва й опис: якщо переклад не заповнено — показуємо українські (товар не може
/// лишитись без назви). Пояснення паузи — навпаки, лише своєю мовою (як у Конектора).
/// `pricing` — чинна ціна з `getPrintItemPricing`; без неї — початкова ціна товару.
export function printProductForLocale(p: PrintProductRow, locale: string, pricing?: ItemPricing): PrintProductPublic {
  const loc = toLocale(locale);
  const title = (loc === "en" ? p.titleEn : loc === "pl" ? p.titlePl : null)?.trim() || p.titleUk;
  const description =
    (loc === "en" ? p.descriptionEn : loc === "pl" ? p.descriptionPl : null)?.trim() || p.descriptionUk;
  const label = loc === "en" ? p.pausedLabelEn : loc === "pl" ? p.pausedLabelPl : p.pausedLabel;
  const note = loc === "en" ? p.pausedNoteEn : loc === "pl" ? p.pausedNotePl : p.pausedNote;
  return {
    id: p.id,
    slug: p.slug,
    title,
    description,
    price: pricing?.price ?? p.price,
    oldPrice: pricing?.oldPrice ?? null,
    images: p.images,
    paused: p.paused,
    pausedLabel: label?.trim() || CONNECTOR_PAUSED_LABEL_DEFAULT[loc],
    pausedNote: note?.trim() || null,
    stock: p.stock,
  };
}

/// Товари для сайту. Fail-safe: збій БД → порожній каталог (сторінка гри лишається робочою).
export async function getPublicPrintProducts(locale: string): Promise<PrintProductPublic[]> {
  try {
    const rows = await prisma.printProduct.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const pricing = await getPrintItemPricing({ products: rows });
    return rows.map((r) => printProductForLocale(r, locale, pricing.get(r.id)));
  } catch {
    return [];
  }
}

const PRICE_ROW_SELECT = {
  category: true,
  price: true,
  oldPrice: true,
  promo1Code: true,
  promo1Price: true,
  promo1StartsAt: true,
  promo1ExpiresAt: true,
  promo2Code: true,
  promo2Price: true,
  promo2StartsAt: true,
  promo2ExpiresAt: true,
} as const;

/// ЄДИНЕ читання цін «Поліграфії» з БД: чинна ціна, стара ціна й промокоди гри і товарів
/// (одним запитом до `CategoryPromoOverride`). Ключ мапи — 'connector' або id товару.
/// Формула — `resolveItemPricing` (`lib/printPricingRules.ts`). Читають: сторінка /games
/// (`getPublicPrintProducts`), форма замовлення (через `/api/promo/validate`),
/// `POST /api/connector`, список товарів в адмінці.
export async function getPrintItemPricing(input: {
  connector?: boolean;
  products?: { id: string; price: number }[];
}): Promise<Map<string, ItemPricing>> {
  const products = input.products ?? [];
  const keys = [...(input.connector ? [CONNECTOR_PRICE_KEY] : []), ...products.map((p) => p.id)];
  const out = new Map<string, ItemPricing>();
  if (keys.length === 0) return out;
  const rows = await prisma.categoryPromoOverride.findMany({
    where: { category: { in: keys.map(priceCategoryForKey) } },
    select: PRICE_ROW_SELECT,
  });
  const byCategory = new Map<string, PriceRow>(rows.map((r) => [r.category, r]));
  if (input.connector) {
    out.set(CONNECTOR_PRICE_KEY, resolveItemPricing(CONNECTOR_DEFAULT_PRICE, byCategory.get(CONNECTOR_PRICE_KEY)));
  }
  for (const p of products) {
    out.set(p.id, resolveItemPricing(p.price, byCategory.get(priceCategoryForKey(p.id))));
  }
  return out;
}

/// Ціни за ключами з форми ('connector' / id товару). Невідомі й приховані товари пропускаються.
export async function getPrintItemPricingByKeys(keys: string[]): Promise<Map<string, ItemPricing>> {
  const ids = [...new Set(keys.filter((k) => k !== CONNECTOR_PRICE_KEY))];
  const products = ids.length
    ? await prisma.printProduct.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, price: true } })
    : [];
  return getPrintItemPricing({ connector: keys.includes(CONNECTOR_PRICE_KEY), products });
}

/// Позиції й сума замовлення для `POST /api/connector`: ціни з `getPrintItemPricing`,
/// промокод і адмін-тест — `priceOrderLines`. Гра першою, далі товари в переданому порядку.
export async function priceConnectorOrder(args: {
  connectorQty: number;
  products: { id: string; titleUk: string; price: number; quantity: number }[];
  promoCode?: unknown;
  staff: boolean;
  connectorTitle: string;
}) {
  const pricing = await getPrintItemPricing({ connector: args.connectorQty > 0, products: args.products });
  const lines: OrderLineInput[] = [];
  if (args.connectorQty > 0) {
    lines.push({
      key: CONNECTOR_PRICE_KEY,
      productId: null,
      title: args.connectorTitle,
      quantity: args.connectorQty,
      pricing: pricing.get(CONNECTOR_PRICE_KEY)!,
    });
  }
  for (const p of args.products) {
    lines.push({ key: p.id, productId: p.id, title: p.titleUk, quantity: p.quantity, pricing: pricing.get(p.id)! });
  }
  return priceOrderLines({ lines, promoCode: args.promoCode, staff: args.staff });
}

export * from "@/lib/printOrderItems";
