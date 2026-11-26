/// Server-side price resolver для WayForPay Purchase створення.
/// Визначає authoritative ціну на сервері, незалежно від того, що клієнт передав у body.
/// Забезпечує, що clientAmount не може бути підроблений (C1 security fix).

import { orderItemsProductName } from '@/lib/printOrderItems';
import { GIFT_ORDER_PREFIX } from '@/lib/giftCertificateRules';
import prisma from './prisma';
import { COURSES_BY_SLUG } from './coursesCatalog';
import { YEARLY_PROGRAM_CONFIG } from './yearlyProgramConfig';
import { getYearlyProgramSettings } from './yearlyProgramSettings';

export type ResolvedPricingKind = 'course' | 'bundle' | 'yearly' | 'monthly' | 'connector' | 'gift';

export interface ResolvedPricing {
  kind: ResolvedPricingKind;
  basePrice: number;
  productName: string;
  productCount: number;
  bundleId: string | null;
  paymentCourseId: string | null;
  yearlyProgramSubscriptionId: null; // визначається пізніше в route при створенні підписки
}

/// Визначає kind + базову ціну серверно. Повертає null якщо courseId невідомий
/// і orderReference не впізнаний (ні yearly, ні bundle, ні каталог).
export async function resolveServerPricing(args: {
  orderReference: string;
  courseId?: string;
  /// Для bundle CHOICE_FREE — потрібно для productName
  bundleSlugOverride?: string;
}): Promise<{
  kind: ResolvedPricingKind;
  basePrice: number;
  productName: string;
  productCount: number;
  bundleId: string | null;
  paymentCourseId: string | null;
} | null> {
  const { orderReference, courseId } = args;

  // connector: ціна з ConnectorOrder (створюється раніше POST /api/connector)
  if (orderReference.startsWith('connector_')) {
    const order = await prisma.connectorOrder.findUnique({
      where: { orderReference },
      select: { amount: true, items: { select: { productId: true, title: true, quantity: true } } },
    });
    if (!order) return null;
    return {
      kind: 'connector',
      basePrice: order.amount,
      // Склад замовлення — те, що клієнт бачить у віджеті оплати й квитанції WFP.
      // Сума лишається одним рядком (productCount 1): позиції вже зведені в `amount`.
      productName: orderItemsProductName(order.items),
      productCount: 1,
      bundleId: null,
      paymentCourseId: null,
    };
  }

  // Подарунковий сертифікат: сума зафіксована в `GiftCertificate.amount` при створенні
  // (POST /api/gift — там і ціни курсів, і промокод, і адмін-тест). Оплачений чи скасований
  // сертифікат вдруге оплатити не можна → null → 400 «Unknown product».
  if (orderReference.startsWith(GIFT_ORDER_PREFIX)) {
    const cert = await prisma.giftCertificate.findUnique({
      where: { orderReference },
      select: { amount: true, title: true, paymentStatus: true, status: true },
    });
    if (!cert || cert.status !== 'PENDING' || cert.paymentStatus === 'PAID' || cert.paymentStatus === 'REFUNDED') return null;
    const name = `Подарунковий сертифікат: ${cert.title}`;
    return {
      kind: 'gift',
      basePrice: cert.amount,
      productName: name.length > 120 ? `${name.slice(0, 117)}…` : name,
      productCount: 1,
      bundleId: null,
      paymentCourseId: null,
    };
  }

  // yearly program (monthly PREFIX перевіряємо першим — він містить "yearly-program")
  if (orderReference.startsWith(`${YEARLY_PROGRAM_CONFIG.monthlyOrderPrefix}_`)) {
    const settings = await getYearlyProgramSettings(prisma);
    return {
      kind: 'monthly',
      basePrice: settings.monthlyPrice,
      productName: YEARLY_PROGRAM_CONFIG.monthlyProductLabel,
      productCount: 1,
      bundleId: null,
      paymentCourseId: null,
    };
  }
  if (orderReference.startsWith(`${YEARLY_PROGRAM_CONFIG.yearlyOrderPrefix}_`)) {
    const settings = await getYearlyProgramSettings(prisma);
    return {
      kind: 'yearly',
      basePrice: settings.yearlyPrice,
      productName: YEARLY_PROGRAM_CONFIG.yearlyProductLabel,
      productCount: 1,
      bundleId: null,
      paymentCourseId: null,
    };
  }

  // bundle
  if (courseId && courseId.startsWith('bundle_')) {
    const slug = courseId.slice('bundle_'.length);
    const bundle = await prisma.bundle.findUnique({
      where: { slug },
      select: { id: true, price: true, title: true, published: true, suspendedAt: true },
    });
    if (!bundle || !bundle.published || bundle.suspendedAt) return null;
    return {
      kind: 'bundle',
      basePrice: bundle.price,
      productName: bundle.title,
      productCount: 1,
      bundleId: bundle.id,
      paymentCourseId: null,
    };
  }

  // course slug (catalog або override)
  if (courseId && COURSES_BY_SLUG[courseId]) {
    const catalog = COURSES_BY_SLUG[courseId];
    const override = await prisma.coursePriceOverride.findUnique({
      where: { slug: courseId },
      select: { price: true },
    });
    const price = override?.price ?? catalog.price;
    return {
      kind: 'course',
      basePrice: price,
      productName: catalog.titleUk,
      productCount: 1,
      bundleId: null,
      paymentCourseId: courseId,
    };
  }

  return null;
}

/// Перевіряє, чи поточний момент входить у вікно дії промокоду.
/// `null` для startsAt — активний з самого створення; `null` для expiresAt — без терміну.
/// Експортовано, щоб переюзати з `/api/promo/validate` (єдина дефініція = single source of truth).
export function isPromoWindowActive(
  startsAt: Date | null | undefined,
  expiresAt: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (startsAt && now.getTime() < startsAt.getTime()) return false;
  if (expiresAt && now.getTime() >= expiresAt.getTime()) return false;
  return true;
}

/// Застосовує promo код до базової ціни на сервері (без довіри до клієнта).
/// Повертає { discountedPrice, promoId } — і потім саме ROUTE вирішує коли
/// інкрементувати usedCount (has be after Payment is successfully created).
///
/// Спочатку перевіряємо per-course override-промо в `CoursePriceOverride`
/// (керується з адмінки `/dashboard/admin/courses`). Той самий код може існувати
/// на різних курсах із різними цінами. Якщо знайдено — повертаємо фіксовану ціну,
/// без promoId (бо це не лічильник, без maxUses/expiry).
///
/// Якщо per-course не знайдено — fallback на глобальну `PromoCode` модель.
export async function applyPromoServerSide(args: {
  promoCode: string | null | undefined;
  courseId: string | null | undefined;
  basePrice: number;
  /// Опційно — щоб відсікти продукти з власною промо-системою (конектор).
  orderReference?: string | null;
}): Promise<{ finalPrice: number; promoId: string | null }> {
  const { promoCode, courseId, basePrice, orderReference } = args;
  if (!promoCode) return { finalPrice: basePrice, promoId: null };
  // Конектор СВІДОМО виключений (як і Річна нижче): промо для гри застосовує
  // `/api/connector` через `CategoryPromoOverride` category='connector', і результат
  // уже зашитий у `ConnectorOrder.amount`. Будь-який промо тут — це друга знижка
  // поверх першої, причому непомітна для менеджера (сума в замовленні не змінюється).
  if (orderReference && (orderReference.startsWith('connector_') || orderReference.startsWith(GIFT_ORDER_PREFIX))) {
    return { finalPrice: basePrice, promoId: null };
  }
  const code = promoCode.toUpperCase();
  const now = new Date();

  // 1) Per-course override-промо (тільки для звичайних курсів-каталогу)
  if (courseId && COURSES_BY_SLUG[courseId]) {
    const override = await prisma.coursePriceOverride.findUnique({
      where: { slug: courseId },
      select: {
        promo1Code: true,
        promo1Price: true,
        promo1StartsAt: true,
        promo1ExpiresAt: true,
        promo2Code: true,
        promo2Price: true,
        promo2StartsAt: true,
        promo2ExpiresAt: true,
      },
    });
    if (override) {
      if (
        override.promo1Code &&
        override.promo1Code === code &&
        override.promo1Price !== null &&
        isPromoWindowActive(override.promo1StartsAt, override.promo1ExpiresAt, now)
      ) {
        return { finalPrice: Math.max(1, override.promo1Price), promoId: null };
      }
      if (
        override.promo2Code &&
        override.promo2Code === code &&
        override.promo2Price !== null &&
        isPromoWindowActive(override.promo2StartsAt, override.promo2ExpiresAt, now)
      ) {
        return { finalPrice: Math.max(1, override.promo2Price), promoId: null };
      }
    }
  }

  // 1b) Категорійний промокод (bundle / yearly / monthly) — один код на всю
  // категорію, керується з /dashboard/admin/courses.
  const categoryKey: string | null =
    courseId && courseId.startsWith('bundle_')
      ? 'bundle'
      : courseId === YEARLY_PROGRAM_CONFIG.monthlyOrderPrefix
      ? 'monthly'
      : courseId === YEARLY_PROGRAM_CONFIG.yearlyOrderPrefix
      ? 'yearly'
      : null;
  if (categoryKey) {
    const cat = await prisma.categoryPromoOverride.findUnique({
      where: { category: categoryKey },
      select: {
        promo1Code: true,
        promo1Price: true,
        promo1StartsAt: true,
        promo1ExpiresAt: true,
        promo2Code: true,
        promo2Price: true,
        promo2StartsAt: true,
        promo2ExpiresAt: true,
      },
    });
    if (
      cat?.promo1Code &&
      cat.promo1Code === code &&
      cat.promo1Price !== null &&
      isPromoWindowActive(cat.promo1StartsAt, cat.promo1ExpiresAt, now)
    ) {
      return { finalPrice: Math.max(1, cat.promo1Price), promoId: null };
    }
    if (
      cat?.promo2Code &&
      cat.promo2Code === code &&
      cat.promo2Price !== null &&
      isPromoWindowActive(cat.promo2StartsAt, cat.promo2ExpiresAt, now)
    ) {
      return { finalPrice: Math.max(1, cat.promo2Price), promoId: null };
    }
  }

  // 2) Global PromoCode fallback.
  // Річна програма СВІДОМО виключена: у неї власний механізм знижок — категорійні
  // промо вище (`CategoryPromoOverride` yearly/monthly з фіксованою ціною). Загальний
  // PromoCode (courseId=null) на «yearly-program*» був би тихою дірою: для MONTHLY
  // знижена сума йде в `regularAmount`, тобто множиться на ВСІ 9 списань, а callback
  // валідує рекурент проти суми першого платежу — тож заниження ніде не спливає.
  if (courseId && courseId.startsWith(YEARLY_PROGRAM_CONFIG.yearlyOrderPrefix)) {
    return { finalPrice: basePrice, promoId: null };
  }
  const promo = await prisma.promoCode.findUnique({
    where: { code },
  });
  if (!promo || !promo.active) return { finalPrice: basePrice, promoId: null };
  if (promo.expiresAt && promo.expiresAt < new Date()) return { finalPrice: basePrice, promoId: null };
  if (promo.maxUses && promo.usedCount >= promo.maxUses) return { finalPrice: basePrice, promoId: null };
  if (promo.courseId && promo.courseId !== courseId) return { finalPrice: basePrice, promoId: null };

  let discounted = basePrice;
  if (promo.discountType === 'PERCENTAGE') {
    discounted = Math.max(1, Math.round(basePrice * (1 - promo.discountValue / 100)));
  } else {
    discounted = Math.max(1, basePrice - promo.discountValue);
  }

  return { finalPrice: discounted, promoId: promo.id };
}
