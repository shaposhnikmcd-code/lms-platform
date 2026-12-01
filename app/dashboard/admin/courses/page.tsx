import prisma from "@/lib/prisma";
import { COURSES_CATALOG } from "@/lib/coursesCatalog";
import { PSYCHOLOGY_COURSE } from "@/app/[locale]/courses/psychology-basics/config";
import { MILITARY_PSYCHOLOGY_COURSE } from "@/app/[locale]/courses/military-psychology/config";
import { syncCatalogCourses } from "@/lib/syncCatalogCourses";
import { CONNECTOR_DEFAULT_PRICE } from "@/lib/connectorPricing";
import { printPriceCategory } from "@/lib/printPricingRules";
import { YEARLY_DEFAULT_PRICE, MONTHLY_DEFAULT_PRICE } from "@/lib/yearlyPricing";
import { getYearlySendpulseCourseId } from "@/lib/yearlyProgramConfig";
import CoursesView from "./_components/CoursesView";

export const revalidate = 30;

const FALLBACK_OLD_PRICE: Record<string, number | null> = {
  "psychology-basics": Number(PSYCHOLOGY_COURSE.priceOld),
  "military-psychology": Number(MILITARY_PSYCHOLOGY_COURSE.priceOld),
};

export default async function AdminCourses() {
  await syncCatalogCourses();

  const [overrides, dbCourses, categoryPromos, yearlySpCourseId, printProducts] = await Promise.all([
    prisma.coursePriceOverride.findMany(),
    prisma.course.findMany({ select: { slug: true, id: true, sendpulseCourseId: true } }),
    prisma.categoryPromoOverride.findMany(),
    getYearlySendpulseCourseId(prisma),
    // Товари «Поліграфії» — і приховані теж: ціну й промокод можна підготувати до показу.
    prisma.printProduct.findMany({
      orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, titleUk: true, price: true, active: true },
    }),
  ]);
  const overridesBySlug = new Map(overrides.map((o) => [o.slug, o]));
  const dbBySlug = new Map(dbCourses.map((c) => [c.slug ?? c.id, c]));

  const rows = COURSES_CATALOG.map((c) => {
    const o = overridesBySlug.get(c.slug);
    const db = dbBySlug.get(c.slug);
    return {
      slug: c.slug,
      titleUk: c.titleUk,
      icon: c.icon,
      accent: c.accent,
      defaultPrice: c.price,
      defaultOldPrice: FALLBACK_OLD_PRICE[c.slug] ?? null,
      hasOverride: !!o,
      overridePrice: o?.price ?? null,
      overrideOldPrice: o?.oldPrice ?? null,
      promo1Code: o?.promo1Code ?? null,
      promo1Price: o?.promo1Price ?? null,
      promo1StartsAt: o?.promo1StartsAt ? o.promo1StartsAt.toISOString() : null,
      promo1ExpiresAt: o?.promo1ExpiresAt ? o.promo1ExpiresAt.toISOString() : null,
      promo2Code: o?.promo2Code ?? null,
      promo2Price: o?.promo2Price ?? null,
      promo2StartsAt: o?.promo2StartsAt ? o.promo2StartsAt.toISOString() : null,
      promo2ExpiresAt: o?.promo2ExpiresAt ? o.promo2ExpiresAt.toISOString() : null,
      sendpulseCourseId: db?.sendpulseCourseId ?? null,
    };
  });

  const promosByCategory = new Map(categoryPromos.map((c) => [c.category, c]));
  const CATEGORY_DEFAULT_PRICE: Record<'bundle' | 'connector' | 'yearly' | 'monthly', number | null> = {
    bundle: null,
    connector: CONNECTOR_DEFAULT_PRICE,
    yearly: YEARLY_DEFAULT_PRICE,
    monthly: MONTHLY_DEFAULT_PRICE,
  };
  const buildCategoryRow = (
    category: string,
    titleUk: string,
    icon: string,
    accent: string,
    hint: string,
    /// Запасна ціна (коли в записі ціни нема): дефолт із коду або початкова ціна товару.
    defaultPrice: number | null,
  ) => {
    const p = promosByCategory.get(category);
    return {
      category,
      titleUk,
      icon,
      accent,
      hint,
      defaultPrice,
      price: p?.price ?? null,
      oldPrice: p?.oldPrice ?? null,
      promo1Code: p?.promo1Code ?? null,
      promo1Price: p?.promo1Price ?? null,
      promo1StartsAt: p?.promo1StartsAt ? p.promo1StartsAt.toISOString() : null,
      promo1ExpiresAt: p?.promo1ExpiresAt ? p.promo1ExpiresAt.toISOString() : null,
      promo2Code: p?.promo2Code ?? null,
      promo2Price: p?.promo2Price ?? null,
      promo2StartsAt: p?.promo2StartsAt ? p.promo2StartsAt.toISOString() : null,
      promo2ExpiresAt: p?.promo2ExpiresAt ? p.promo2ExpiresAt.toISOString() : null,
      /// SP ID — редагований для Річної (yearly + monthly спільний SP-курс); інші = null.
      sendpulseCourseId: category === 'yearly' || category === 'monthly' ? yearlySpCourseId : null,
    };
  };
  const categoryRows = [
    buildCategoryRow('yearly', 'Річна програма', '📅', '#9C6FB6', '(Річна підписка)', CATEGORY_DEFAULT_PRICE.yearly),
    buildCategoryRow('monthly', 'Річна програма', '🔁', '#6FA8B6', '(Місячний платіж)', CATEGORY_DEFAULT_PRICE.monthly),
    // Доставка в онлайн-оплату не входить (платиться при отриманні), тож промокод діє лише на ціну.
    buildCategoryRow('connector', 'Гра Конектор', '🧩', '#7C9D7C', 'Поліграфія · доставка при отриманні', CATEGORY_DEFAULT_PRICE.connector),
    // Товари каталогу «Поліграфія»: той самий механізм, що й у гри (категорія `print:<id>`).
    ...printProducts.map((pp) =>
      buildCategoryRow(
        printPriceCategory(pp.id),
        pp.active ? pp.titleUk : `${pp.titleUk} (приховано)`,
        '🛍',
        '#7C9D7C',
        pp.active ? 'Поліграфія · доставка при отриманні' : 'Поліграфія · прихований із сайту',
        pp.price,
      ),
    ),
    buildCategoryRow('bundle', 'Пакети курсів', '📦', '#D4A843', 'Один промокод на всі пакети', CATEGORY_DEFAULT_PRICE.bundle),
  ];

  return <CoursesView rows={rows} categoryRows={categoryRows} />;
}
