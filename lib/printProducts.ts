import prisma from "@/lib/prisma";
import {
  CONNECTOR_PAUSED_LABEL_DEFAULT,
  CONNECTOR_SALES_LOCALES,
  type ConnectorSalesLocale,
} from "@/lib/connectorSales";

/// Каталог «Поліграфія» — товари з доставкою (наліпки тощо), які замовляються тим самим
/// флоу, що й гра «Конектор»: `POST /api/connector` → `ConnectorOrder` + `ConnectorOrderItem`.
/// Сам Конектор у каталозі НЕ лежить (своя ціна в `CategoryPromoOverride`, свій стан
/// продажу в `ConnectorSalesSetting`), але в замовленні він — така сама позиція з
/// `productId = null`. Єдине місце, де складаються позиції, ціни й назви, — цей файл.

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
  price: number;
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
export function printProductForLocale(p: PrintProductRow, locale: string): PrintProductPublic {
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
    price: p.price,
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
    return rows.map((r) => printProductForLocale(r, locale));
  } catch {
    return [];
  }
}

export * from "@/lib/printOrderItems";
