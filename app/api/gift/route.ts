import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { checkRateLimit } from '@/lib/ratelimit';
import { COURSES_CATALOG } from '@/lib/coursesCatalog';
import { getEffectiveCoursePrices } from '@/lib/coursePrice';
import {
  quoteGift,
  createGiftCertificate,
  findOwnedSlugs,
  getGiftContents,
  getGiftValidityMonths,
  getGiftConsultationPackages,
  getGiftConsultationsOnSite,
  courseTitle,
  type GiftSelection,
} from '@/lib/giftCertificates';
import { GIFT_NAME_MAX, GIFT_MESSAGE_MAX, giftMaxDeliverDays, kyivDateOffset, type GiftKind } from '@/lib/giftCertificateRules';

/// Публічний API подарункових сертифікатів.
/// GET  — що можна подарувати: курси й пакети з актуальними цінами, варіанти сертифіката
///        на консультації (кількість + ціна; порожньо, коли їх продаж вимкнено в адмінці —
///        `consultationsOnSite`), строк дії нових сертифікатів.
/// POST — `action: 'quote'`  → ціна обраного з промокодом (+ які курси отримувач уже має,
///                              якщо вказано його пошту);
///        `action: 'create'` → створює сертифікат (PENDING) і повертає `orderReference`
///                              для оплати через `/api/wayforpay`.
/// Консультації: клієнт шле лише `consultationsCount`; ціну сервер бере з налаштування.
/// Такого варіанта нема → 400 з `code: 'consultations_package_unavailable'`; продаж
/// консультацій вимкнено → 400 з `code: 'consultations_not_on_sale'` (і quote, і create).
/// Ціну рахує лише сервер. Доступ до курсів покупка НЕ відкриває.

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KINDS: GiftKind[] = ['COURSES', 'BUNDLE', 'CONSULTATIONS'];

export async function GET() {
  const [prices, bundles, validityMonths, consultationPackages, consultationsOnSite] = await Promise.all([
    getEffectiveCoursePrices(),
    prisma.bundle.findMany({
      where: { published: true, suspendedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { slug: true, title: true, price: true, type: true, freeCount: true, courses: { select: { courseSlug: true, isFree: true } } },
    }),
    getGiftValidityMonths(),
    getGiftConsultationPackages(),
    getGiftConsultationsOnSite(),
  ]);
  const courses = COURSES_CATALOG.map((c) => ({ slug: c.slug, title: c.titleUk, price: prices.get(c.slug) ?? c.price }))
    .filter((c) => c.price > 0);
  return NextResponse.json({
    courses,
    bundles: bundles
      .filter((b) => b.price > 0)
      .map((b) => ({
        slug: b.slug,
        title: b.title,
        price: b.price,
        courses: b.courses.filter((c) => !c.isFree || b.type !== 'CHOICE_FREE').map((c) => courseTitle(c.courseSlug)),
        choiceCount: b.type === 'CHOICE_FREE' ? b.freeCount : 0,
      })),
    validityMonths,
    consultationsOnSite,
    consultationPackages: consultationsOnSite ? consultationPackages : [],
  });
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function parseSelection(body: Record<string, unknown>): GiftSelection | null {
  const kind = body.kind as GiftKind;
  if (!KINDS.includes(kind)) return null;
  return {
    kind,
    courseSlugs: Array.isArray(body.courseSlugs) ? body.courseSlugs.filter((s): s is string => typeof s === 'string').slice(0, 30) : [],
    bundleSlug: typeof body.bundleSlug === 'string' ? body.bundleSlug : null,
    consultationsCount: typeof body.consultationsCount === 'number' && Number.isInteger(body.consultationsCount) ? body.consultationsCount : null,
    promoCode: typeof body.promoCode === 'string' ? body.promoCode.slice(0, 64) : null,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = body.action === 'create' ? 'create' : 'quote';

    // Сама ціна публічна — щедрий ліміт: сторінка перераховує її на кожну зміну вибору.
    const rl = await checkRateLimit(req, action === 'create' ? 'payment' : 'giftQuote');
    if (!rl.ok) return rl.response!;

    const selection = parseSelection(body);
    if (!selection) return NextResponse.json({ error: 'Оберіть, що подарувати' }, { status: 400 });

    const recipientEmail = str(body.recipientEmail, 254).toLowerCase();

    if (action === 'quote') {
      // Промокод (перебір кодів) і «чи має вже цей курс» (відкриває стороннім, що купувала
      // людина з цією поштою) — на тіснішому ліміті. Вичерпано: з промокодом — відмова,
      // без нього — ціну віддаємо, а перевірку «вже має» мовчки пропускаємо (її повторить
      // активація).
      const wantsOwned = !!recipientEmail && EMAIL_RE.test(recipientEmail) && selection.kind !== 'CONSULTATIONS';
      let ownedAllowed = wantsOwned;
      if (wantsOwned || selection.promoCode?.trim()) {
        const tight = await checkRateLimit(req, 'giftCheck');
        if (!tight.ok) {
          if (selection.promoCode?.trim()) return tight.response!;
          ownedAllowed = false;
        }
      }
      const quoted = await quoteGift(selection);
      if (!quoted.ok) return NextResponse.json({ error: quoted.error, code: quoted.code }, { status: 400 });
      const q = quoted.quote;
      let owned: string[] = [];
      if (ownedAllowed) {
        const contents = await getGiftContents({ kind: q.kind, courseSlugs: q.courseSlugs, bundleId: q.bundleId });
        owned = (await findOwnedSlugs(recipientEmail, contents.slugs)).map(courseTitle);
      }
      return NextResponse.json({
        lines: q.lines.map((l) => ({ title: l.title, basePrice: l.basePrice, price: l.price })),
        basePrice: q.basePrice,
        total: q.total,
        promoApplied: q.promoApplied,
        promoRejected: !!selection.promoCode?.trim() && !q.promoApplied,
        ownedByRecipient: owned,
      });
    }

    const buyerName = str(body.buyerName, GIFT_NAME_MAX);
    const buyerEmail = str(body.buyerEmail, 254).toLowerCase();
    const buyerPhone = str(body.buyerPhone, 32);
    const delivery = body.delivery === 'TO_RECIPIENT' ? 'TO_RECIPIENT' : 'TO_BUYER';
    const recipientName = str(body.recipientName, GIFT_NAME_MAX);
    const message = str(body.message, GIFT_MESSAGE_MAX);

    if (buyerName.length < 2) return NextResponse.json({ error: 'Вкажіть ваше імʼя' }, { status: 400 });
    if (!EMAIL_RE.test(buyerEmail)) return NextResponse.json({ error: 'Вкажіть вашу пошту' }, { status: 400 });
    if (buyerPhone) {
      const digits = buyerPhone.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) return NextResponse.json({ error: 'Невалідний номер телефону' }, { status: 400 });
    }
    if (delivery === 'TO_RECIPIENT' && !EMAIL_RE.test(recipientEmail)) {
      return NextResponse.json({ error: 'Вкажіть пошту отримувача — на неї прийде сертифікат' }, { status: 400 });
    }

    // День вручення отримувачу: від завтра (за Києвом) і не далі, ніж дозволяє строк дії.
    let deliverAt: Date | null = null;
    const deliverOn = typeof body.deliverOn === 'string' ? body.deliverOn.trim() : '';
    if (delivery === 'TO_RECIPIENT' && deliverOn) {
      const maxDays = giftMaxDeliverDays(await getGiftValidityMonths());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(deliverOn) || deliverOn < kyivDateOffset(1) || deliverOn > kyivDateOffset(maxDays)) {
        return NextResponse.json({ error: `Оберіть день вручення: від завтра і не пізніше ніж за ${maxDays} днів` }, { status: 400 });
      }
      deliverAt = new Date(`${deliverOn}T00:00:00.000Z`);
      if (Number.isNaN(deliverAt.getTime())) return NextResponse.json({ error: 'Невалідна дата вручення' }, { status: 400 });
    }

    const session = await getServerSession(authOptions);
    const role = (session?.user as { role?: string } | undefined)?.role;
    const isAdminTest = role === 'ADMIN' || role === 'MANAGER';

    const created = await createGiftCertificate({
      ...selection,
      buyerName,
      buyerEmail,
      buyerPhone: buyerPhone || null,
      delivery,
      recipientName: recipientName || null,
      recipientEmail: recipientEmail && EMAIL_RE.test(recipientEmail) ? recipientEmail : null,
      message: message || null,
      deliverAt,
      locale: str(body.locale, 5) || 'uk',
      isAdminTest,
    });
    if (!created.ok) return NextResponse.json({ error: created.error, code: created.code }, { status: 400 });

    return NextResponse.json({
      success: true,
      orderReference: created.certificate.orderReference,
      amount: created.certificate.amount,
    });
  } catch (e) {
    console.error('❌ [gift] POST failed:', e);
    return NextResponse.json({ error: 'Помилка сервера' }, { status: 500 });
  }
}
