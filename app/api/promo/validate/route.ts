import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { checkRateLimit } from '@/lib/ratelimit';
import { COURSES_BY_SLUG } from '@/lib/coursesCatalog';
import { YEARLY_PROGRAM_CONFIG } from '@/lib/yearlyProgramConfig';
import { isPromoWindowActive } from '@/lib/paymentPricing';
import { getPrintItemPricingByKeys } from '@/lib/printProducts';
import { promoPricesForItems } from '@/lib/printPricingRules';

/// Якщо код збігся, але вікно дії ще не настало / вже минуло — повертаємо точне
/// повідомлення замість generic "не знайдено", щоб користувач не плутався.
function windowFeedback(
  startsAt: Date | null | undefined,
  expiresAt: Date | null | undefined,
  now: Date,
): string {
  if (startsAt && now.getTime() < startsAt.getTime()) return 'Промокод ще не активний';
  if (expiresAt && now.getTime() >= expiresAt.getTime()) return 'Промокод прострочений';
  return 'Промокод не активний';
}

export async function POST(req: NextRequest) {
  try {
    const rl = await checkRateLimit(req, 'promo');
    if (!rl.ok) return rl.response!;

    const { code, courseId, items } = await req.json();

    if (!code) {
      return NextResponse.json({ valid: false, message: 'Промокод не вказано' });
    }

    const upper = String(code).toUpperCase();
    const now = new Date();

    // 0) Замовлення «Поліграфії» (форма /games і /links/connector): `items` — ключі позицій
    // форми ('connector' / id товару). Код перевіряється проти промокодів кожної позиції тією ж
    // функцією, що рахує суму в `POST /api/connector`; у відповіді — ціна одиниці по позиціях,
    // на які він діє (`prices`), або причина відмови (`reason`). Без `items` — старий шлях нижче.
    if (courseId === 'connector' && Array.isArray(items)) {
      const keys = items.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 64).slice(0, 30);
      const pricing = await getPrintItemPricingByKeys(keys);
      const { prices, reason } = promoPricesForItems(pricing, upper, now);
      if (!reason) {
        return NextResponse.json({
          valid: true,
          discountType: 'FIXED_PRICE',
          prices,
          ...(typeof prices.connector === 'number' ? { fixedPrice: prices.connector } : {}),
        });
      }
      const message =
        reason === 'not_started' ? 'Промокод ще не активний' : reason === 'expired' ? 'Промокод прострочений' : 'Промокод не знайдено';
      return NextResponse.json({ valid: false, reason, message });
    }

    // 1) Per-course override-промо: керується з /dashboard/admin/courses.
    // Той самий код може існувати на різних курсах із різними цінами; перевіряємо
    // тільки в межах поточного курсу.
    if (courseId && typeof courseId === 'string' && COURSES_BY_SLUG[courseId]) {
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
        if (override.promo1Code === upper && override.promo1Price !== null) {
          if (!isPromoWindowActive(override.promo1StartsAt, override.promo1ExpiresAt, now)) {
            return NextResponse.json({
              valid: false,
              message: windowFeedback(override.promo1StartsAt, override.promo1ExpiresAt, now),
            });
          }
          return NextResponse.json({
            valid: true,
            discountType: 'FIXED_PRICE',
            fixedPrice: Math.max(1, override.promo1Price),
          });
        }
        if (override.promo2Code === upper && override.promo2Price !== null) {
          if (!isPromoWindowActive(override.promo2StartsAt, override.promo2ExpiresAt, now)) {
            return NextResponse.json({
              valid: false,
              message: windowFeedback(override.promo2StartsAt, override.promo2ExpiresAt, now),
            });
          }
          return NextResponse.json({
            valid: true,
            discountType: 'FIXED_PRICE',
            fixedPrice: Math.max(1, override.promo2Price),
          });
        }
      }
    }

    // 1b) Категорійний промокод (bundle / connector / yearly / monthly) — один код на всю категорію.
    const categoryKey: string | null =
      typeof courseId === 'string' && courseId.startsWith('bundle_')
        ? 'bundle'
        : courseId === 'connector'
        ? 'connector'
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
      if (cat?.promo1Code === upper && cat.promo1Price !== null) {
        if (!isPromoWindowActive(cat.promo1StartsAt, cat.promo1ExpiresAt, now)) {
          return NextResponse.json({
            valid: false,
            message: windowFeedback(cat.promo1StartsAt, cat.promo1ExpiresAt, now),
          });
        }
        return NextResponse.json({
          valid: true,
          discountType: 'FIXED_PRICE',
          fixedPrice: Math.max(1, cat.promo1Price),
        });
      }
      if (cat?.promo2Code === upper && cat.promo2Price !== null) {
        if (!isPromoWindowActive(cat.promo2StartsAt, cat.promo2ExpiresAt, now)) {
          return NextResponse.json({
            valid: false,
            message: windowFeedback(cat.promo2StartsAt, cat.promo2ExpiresAt, now),
          });
        }
        return NextResponse.json({
          valid: true,
          discountType: 'FIXED_PRICE',
          fixedPrice: Math.max(1, cat.promo2Price),
        });
      }
    }

    // 2) Global PromoCode fallback.
    // Річна програма СВІДОМО виключена — дзеркалить серверний guard у
    // `applyPromoServerSide` (lib/paymentPricing.ts). Без цього форма показувала б
    // знижку, а WFP списував повну ціну: у Річної власний механізм знижок —
    // категорійні промо (гілка 1b вище) з фіксованою ціною.
    if (typeof courseId === 'string' && courseId.startsWith(YEARLY_PROGRAM_CONFIG.yearlyOrderPrefix)) {
      return NextResponse.json({ valid: false, message: 'Промокод не діє на Річну програму' });
    }
    const promo = await prisma.promoCode.findUnique({
      where: { code: upper },
    });

    if (!promo) {
      return NextResponse.json({ valid: false, message: 'Промокод не знайдено' });
    }

    if (!promo.active) {
      return NextResponse.json({ valid: false, message: 'Промокод неактивний' });
    }

    if (promo.expiresAt && promo.expiresAt < new Date()) {
      return NextResponse.json({ valid: false, message: 'Промокод прострочений' });
    }

    if (promo.maxUses && promo.usedCount >= promo.maxUses) {
      return NextResponse.json({ valid: false, message: 'Промокод вичерпано' });
    }

    if (promo.courseId && promo.courseId !== courseId) {
      return NextResponse.json({ valid: false, message: 'Промокод не дійсний для цього курсу' });
    }

    return NextResponse.json({
      valid: true,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
    });
  } catch (error) {
    console.error('Помилка перевірки промокоду:', error);
    return NextResponse.json({ valid: false, message: 'Помилка сервера' }, { status: 500 });
  }
}
