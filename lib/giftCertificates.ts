/// Подарункові сертифікати — уся серверна логіка в одному місці:
/// ціна (з промокодами), створення, підтвердження оплати, листи з PDF, активація
/// отримувачем і видача доступів. Чисті правила (статуси, код, дати) — у
/// `lib/giftCertificateRules.ts`.
///
/// Життєвий цикл:
///   POST /api/gift           → `createGiftCertificate`  (PENDING, сума зафіксована)
///   WFP callback Approved    → `markGiftPaid`           (ACTIVE, expiresAt, листи з PDF)
///   /gift/<code> «Активувати»→ `redeemGiftCertificate`  (REDEEMED, Enrollment + SendPulse)
///   recon-cron               → `retryGiftProvisioning`  (добирає невидані доступи)
///
/// Гроші покупки живуть у `GiftCertificate` (як у `ConnectorOrder`) — рядка `Payment`
/// немає свідомо: жоден наявний шлях видачі доступів не має відкрити курс ПОКУПЦЕВІ.

import crypto from 'crypto';
import type { GiftCertificate, Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { COURSES_BY_SLUG } from '@/lib/coursesCatalog';
import { resolveServerPricing, applyPromoServerSide } from '@/lib/paymentPricing';
import { claimPromoUse, releasePromoUse } from '@/lib/promoUsage';
import { sendCourseAccessEvent } from '@/lib/paymentProvisioning';
import { pickPaymentUser } from '@/lib/paymentUserPick';
import { sendBundlePurchaseEmail } from '@/lib/bundlePurchaseEmail';
import { sendEmail, esc } from '@/lib/mailer';
import { notifyStaff, tgEscape } from '@/lib/staffNotifications';
import { generateGiftCertificatePdf } from '@/lib/giftCertificatePdf';
import {
  GIFT_ORDER_PREFIX,
  GIFT_VALIDITY_SETTING_KEY,
  GIFT_VALIDITY_DEFAULT_MONTHS,
  GIFT_VALIDITY_MIN_MONTHS,
  GIFT_VALIDITY_MAX_MONTHS,
  GIFT_CONSULTATIONS_PRICE_SETTING_KEY,
  GIFT_CONSULTATIONS_DEFAULT_PRICE,
  GIFT_CONSULTATION_PACKAGES_SETTING_KEY,
  GIFT_MAX_COURSES,
  GIFT_EXPIRY_REMINDER_DAYS,
  GIFT_HOME_STRIP_SETTING_KEY,
  GIFT_CONSULTATIONS_ON_SITE_SETTING_KEY,
  GIFT_MANUAL_ORDER_PREFIX,
  GIFT_CONSULTATIONS_MIN_COUNT,
  GIFT_CONSULTATIONS_MAX_COUNT,
  GIFT_NAME_MAX,
  GIFT_MESSAGE_MAX,
  GIFT_CODE_ALPHABET,
  addMonths,
  giftValidityLine,
  formatGiftDate,
  giftDisplayStatus,
  monthsWord,
  normalizeGiftCode,
  pluralUk,
  validateConsultationPackages,
  resolveConsultationPackages,
  giftConsultationsCount,
  giftConsultationsPdfTitle,
  giftConsultationsTitle,
  giftConsultationsRightLine,
  consultationsAccUk,
  giftMailDelivery,
  giftProvisionHistory,
  giftProvisionAction,
  type GiftConsultationPackage,
  type GiftKind,
  type GiftMailDelivery,
} from '@/lib/giftCertificateRules';

const SUPPORT_EMAIL = 'edu@uimp.com.ua';

// ───────────────────────────── налаштування ─────────────────────────────

async function readSetting(key: string, fallback: number, min: number, max: number): Promise<number> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key } });
    const v = row?.value;
    return typeof v === 'number' && v >= min && v <= max ? v : fallback;
  } catch {
    return fallback;
  }
}

export function getGiftValidityMonths(): Promise<number> {
  return readSetting(GIFT_VALIDITY_SETTING_KEY, GIFT_VALIDITY_DEFAULT_MONTHS, GIFT_VALIDITY_MIN_MONTHS, GIFT_VALIDITY_MAX_MONTHS);
}

/// Стара ціна єдиного сертифіката «3 консультації» — лише запасне джерело для
/// `getGiftConsultationPackages`, коли варіантів ще не збережено. Нових записів у цей ключ нема.
function getLegacyConsultationsPrice(): Promise<number> {
  return readSetting(GIFT_CONSULTATIONS_PRICE_SETTING_KEY, GIFT_CONSULTATIONS_DEFAULT_PRICE, 1, 1000000);
}

/// Варіанти сертифіката на консультації, які бачить покупець (відсортовані за кількістю).
/// Нема / зіпсоване налаштування → один запасний варіант «3 консультації» за старою ціною.
export async function getGiftConsultationPackages(): Promise<GiftConsultationPackage[]> {
  let raw: unknown = null;
  try {
    raw = (await prisma.appSetting.findUnique({ where: { key: GIFT_CONSULTATION_PACKAGES_SETTING_KEY } }))?.json ?? null;
  } catch {
    raw = null;
  }
  const parsed = validateConsultationPackages(raw);
  if (parsed.ok) return parsed.packages;
  return resolveConsultationPackages(raw, await getLegacyConsultationsPrice());
}

/// Зберігає варіанти з адмінки. Перевірка — та сама чиста функція, що й у формі.
export async function saveGiftConsultationPackages(raw: unknown): Promise<{ ok: true; packages: GiftConsultationPackage[] } | { ok: false; error: string }> {
  const parsed = validateConsultationPackages(raw);
  if (!parsed.ok) return parsed;
  const json = parsed.packages.map((p) => ({ count: p.count, price: p.price }));
  await prisma.appSetting.upsert({
    where: { key: GIFT_CONSULTATION_PACKAGES_SETTING_KEY },
    create: { key: GIFT_CONSULTATION_PACKAGES_SETTING_KEY, value: 0, json },
    update: { value: 0, json },
  });
  return parsed;
}

/// Чи показувати смужку про сертифікати на головній (вмикає/вимикає адмін).
export async function getGiftHomeStrip(): Promise<boolean> {
  return (await readSetting(GIFT_HOME_STRIP_SETTING_KEY, 1, 0, 1)) === 1;
}

/// Чи продаються сертифікати на консультації на сайті (вмикає адмін; рядка нема чи збій
/// БД = НЕ продаються). Вимкнено — на /gift нема консультацій, а `quoteGift` відмовляє.
/// Ручна видача з адмінки від перемикача не залежить.
export async function getGiftConsultationsOnSite(): Promise<boolean> {
  return (await readSetting(GIFT_CONSULTATIONS_ON_SITE_SETTING_KEY, 0, 0, 1)) === 1;
}

/// Адреса сайту для посилань у листах і QR. На pre це pre-домен (NEXTAUTH_URL).
export function giftBaseUrl(): string {
  return (process.env.NEXTAUTH_URL || 'https://www.uimp.com.ua').replace(/\/+$/, '');
}

export function giftActivationUrl(code: string): string {
  return `${giftBaseUrl()}/gift/${code}`;
}

// ───────────────────────────── ціна ─────────────────────────────

export interface GiftSelection {
  kind: GiftKind;
  courseSlugs?: string[];
  bundleSlug?: string | null;
  /// CONSULTATIONS: обраний варіант (кількість консультацій). Ціну сервер бере з налаштування.
  consultationsCount?: number | null;
  promoCode?: string | null;
}

export interface GiftQuoteLine {
  slug: string | null;
  title: string;
  basePrice: number;
  price: number;
}

export interface GiftQuote {
  kind: GiftKind;
  title: string;
  lines: GiftQuoteLine[];
  basePrice: number;
  total: number;
  promoApplied: boolean;
  /// Глобальний `PromoCode` з лімітом використань, який треба зайняти при створенні.
  promoId: string | null;
  courseSlugs: string[];
  bundleId: string | null;
  /// CONSULTATIONS: кількість консультацій обраного варіанта; для інших видів null.
  consultationsCount: number | null;
}

/// `code` — машинний код відмови, за яким сторінка показує свій текст.
export type GiftQuoteResult = { ok: true; quote: GiftQuote } | { ok: false; error: string; code?: string };

/// Обраного варіанта консультацій уже нема в налаштуваннях (адмін змінив їх, поки сторінка
/// була відкрита) — сторінка просить оновитись.
export const GIFT_CONSULTATIONS_UNAVAILABLE = 'consultations_package_unavailable';

/// Продаж сертифікатів на консультації на сайті вимкнено (AppSetting `giftConsultationsOnSite`).
export const GIFT_CONSULTATIONS_OFF = 'consultations_not_on_sale';

/// Рахує, скільки коштує подарунок, — лише на сервері, тими самими функціями, що й
/// звичайна купівля курсу/пакета («ціна стандартна, промокоди та акції також діють»).
export async function quoteGift(sel: GiftSelection): Promise<GiftQuoteResult> {
  const promo = typeof sel.promoCode === 'string' && sel.promoCode.trim() ? sel.promoCode.trim() : null;

  if (sel.kind === 'CONSULTATIONS') {
    // Продаж вимкнено — ні ціни, ні створення (та сама перевірка для `quote` і `create`).
    if (!(await getGiftConsultationsOnSite())) {
      return { ok: false, code: GIFT_CONSULTATIONS_OFF, error: 'Сертифікати на консультації зараз не продаються' };
    }
    // Промокод на консультації не діє (як і до появи варіантів): ціна — рівно ціна варіанта.
    const packages = await getGiftConsultationPackages();
    const wanted = sel.consultationsCount;
    // Без кількості (сторінка, відкрита до появи варіантів) — лише коли варіант один.
    const pkg = wanted == null ? (packages.length === 1 ? packages[0] : undefined) : packages.find((p) => p.count === wanted);
    if (!pkg) {
      return { ok: false, code: GIFT_CONSULTATIONS_UNAVAILABLE, error: 'Цей варіант сертифіката більше недоступний — оновіть сторінку' };
    }
    const title = giftConsultationsTitle(pkg.count);
    return {
      ok: true,
      quote: {
        kind: 'CONSULTATIONS',
        title,
        lines: [{ slug: null, title, basePrice: pkg.price, price: pkg.price }],
        basePrice: pkg.price,
        total: pkg.price,
        promoApplied: false,
        promoId: null,
        courseSlugs: [],
        bundleId: null,
        consultationsCount: pkg.count,
      },
    };
  }

  if (sel.kind === 'BUNDLE') {
    const slug = typeof sel.bundleSlug === 'string' ? sel.bundleSlug.trim() : '';
    if (!slug) return { ok: false, error: 'Оберіть пакет' };
    const courseKey = `bundle_${slug}`;
    const resolved = await resolveServerPricing({ orderReference: '', courseId: courseKey });
    if (!resolved || resolved.kind !== 'bundle' || !resolved.bundleId || resolved.basePrice <= 0) {
      return { ok: false, error: 'Цей пакет зараз недоступний' };
    }
    const { finalPrice, promoId } = await applyPromoServerSide({ promoCode: promo, courseId: courseKey, basePrice: resolved.basePrice });
    return {
      ok: true,
      quote: {
        kind: 'BUNDLE',
        title: resolved.productName,
        lines: [{ slug: courseKey, title: resolved.productName, basePrice: resolved.basePrice, price: finalPrice }],
        basePrice: resolved.basePrice,
        total: finalPrice,
        promoApplied: finalPrice !== resolved.basePrice,
        promoId,
        courseSlugs: [],
        bundleId: resolved.bundleId,
        consultationsCount: null,
      },
    };
  }

  const slugs = [...new Set((sel.courseSlugs ?? []).filter((s): s is string => typeof s === 'string' && !!s.trim()).map((s) => s.trim()))];
  if (slugs.length === 0) return { ok: false, error: 'Оберіть хоча б один курс' };
  if (slugs.length > GIFT_MAX_COURSES) return { ok: false, error: `Не більше ${GIFT_MAX_COURSES} курсів в одному сертифікаті` };

  const lines: GiftQuoteLine[] = [];
  let promoId: string | null = null;
  for (const slug of slugs) {
    if (!COURSES_BY_SLUG[slug]) return { ok: false, error: 'Один із курсів не знайдено' };
    const resolved = await resolveServerPricing({ orderReference: '', courseId: slug });
    if (!resolved || resolved.kind !== 'course' || resolved.basePrice <= 0) {
      return { ok: false, error: `Курс «${COURSES_BY_SLUG[slug].titleUk}» не можна подарувати` };
    }
    const applied = await applyPromoServerSide({ promoCode: promo, courseId: slug, basePrice: resolved.basePrice });
    if (applied.promoId) promoId = applied.promoId;
    lines.push({ slug, title: resolved.productName, basePrice: resolved.basePrice, price: applied.finalPrice });
  }
  const basePrice = lines.reduce((s, l) => s + l.basePrice, 0);
  const total = lines.reduce((s, l) => s + l.price, 0);
  return {
    ok: true,
    quote: {
      kind: 'COURSES',
      title: lines.map((l) => l.title).join(', '),
      lines,
      basePrice,
      total,
      promoApplied: total !== basePrice,
      promoId,
      courseSlugs: slugs,
      bundleId: null,
      consultationsCount: null,
    },
  };
}

// ───────────────────────────── створення ─────────────────────────────

function generateCode(): string {
  const bytes = crypto.randomBytes(8);
  let body = '';
  for (let i = 0; i < 8; i++) body += GIFT_CODE_ALPHABET[bytes[i] % GIFT_CODE_ALPHABET.length];
  return `UIMP-${body.slice(0, 4)}-${body.slice(4)}`;
}

export async function logGiftEvent(
  certificateId: string,
  type: string,
  actor: string | null = null,
  metadata?: Prisma.InputJsonValue,
): Promise<void> {
  try {
    await prisma.giftCertificateEvent.create({ data: { certificateId, type, actor, metadata } });
  } catch (e) {
    console.error('[gift] event log failed:', type, e);
  }
}

export interface CreateGiftInput extends GiftSelection {
  buyerName: string;
  buyerEmail: string;
  buyerPhone?: string | null;
  delivery: 'TO_RECIPIENT' | 'TO_BUYER';
  recipientName?: string | null;
  recipientEmail?: string | null;
  message?: string | null;
  /// День, коли лист має піти отримувачу (лише `TO_RECIPIENT`); null — одразу після оплати.
  deliverAt?: Date | null;
  locale?: string;
  /// ADMIN/MANAGER — символічна ціна 1 ₴ для перевірки флоу (як у курсів і Конектора).
  isAdminTest?: boolean;
}

export type CreateGiftResult =
  | { ok: true; certificate: GiftCertificate }
  | { ok: false; error: string; code?: string };

export async function createGiftCertificate(input: CreateGiftInput): Promise<CreateGiftResult> {
  let quoted = await quoteGift(input);
  if (!quoted.ok) return quoted;
  let quote = quoted.quote;

  // Промокод з лімітом використань займаємо ДО фіксації суми. Не вдалось (ліміт вичерпали
  // паралельні покупці) — перераховуємо без промокоду, як робить роут оплати курсів.
  let claimedPromoId: string | null = null;
  if (quote.promoId && !input.isAdminTest) {
    if (await claimPromoUse(quote.promoId)) {
      claimedPromoId = quote.promoId;
    } else {
      quoted = await quoteGift({ ...input, promoCode: null });
      if (!quoted.ok) return quoted;
      quote = quoted.quote;
    }
  }

  const amount = input.isAdminTest ? 1 : quote.total;
  const validMonths = await getGiftValidityMonths();
  const orderReference = `${GIFT_ORDER_PREFIX}${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const certificate = await prisma.giftCertificate.create({
        data: {
          code: generateCode(),
          orderReference,
          kind: quote.kind,
          courseSlugs: quote.courseSlugs,
          bundleId: quote.bundleId,
          consultationsCount: quote.consultationsCount,
          title: quote.title,
          amount,
          basePrice: quote.basePrice,
          promoCode: quote.promoApplied && input.promoCode ? input.promoCode.trim().toUpperCase() : null,
          promoCodeId: claimedPromoId,
          buyerName: input.buyerName,
          buyerEmail: input.buyerEmail.trim().toLowerCase(),
          buyerPhone: input.buyerPhone || null,
          delivery: input.delivery,
          recipientName: input.recipientName || null,
          recipientEmail: input.recipientEmail ? input.recipientEmail.trim().toLowerCase() : null,
          message: input.message || null,
          deliverAt: input.delivery === 'TO_RECIPIENT' ? input.deliverAt ?? null : null,
          validMonths,
          locale: input.locale && ['uk', 'en', 'pl'].includes(input.locale) ? input.locale : 'uk',
        },
      });
      await logGiftEvent(certificate.id, 'created', null, {
        amount,
        basePrice: quote.basePrice,
        delivery: input.delivery,
        ...(quote.consultationsCount ? { consultationsCount: quote.consultationsCount } : {}),
      });
      return { ok: true, certificate };
    } catch (e) {
      // Збіг коду (unique) — генеруємо інший. Будь-що інше — нагору.
      const code = (e as { code?: string }).code;
      if (code !== 'P2002') {
        if (claimedPromoId) await releasePromoUse(claimedPromoId).catch(() => {});
        throw e;
      }
    }
  }
  if (claimedPromoId) await releasePromoUse(claimedPromoId).catch(() => {});
  return { ok: false, error: 'Не вдалось створити сертифікат. Спробуйте ще раз.' };
}

// ───────────────────────────── склад і «вже має» ─────────────────────────────

export interface GiftContents {
  /// Курси, які отримувач точно отримає (для пакета — платні + фіксовані безкоштовні).
  slugs: string[];
  /// Пакет CHOICE_FREE: з цих курсів отримувач обирає `choiceCount` при активації.
  choicePool: string[];
  choiceCount: number;
}

export async function getGiftContents(cert: Pick<GiftCertificate, 'kind' | 'courseSlugs' | 'bundleId'>): Promise<GiftContents> {
  if (cert.kind === 'COURSES') return { slugs: cert.courseSlugs, choicePool: [], choiceCount: 0 };
  if (cert.kind === 'BUNDLE' && cert.bundleId) {
    const bundle = await prisma.bundle.findUnique({ where: { id: cert.bundleId }, include: { courses: true } });
    if (!bundle) return { slugs: [], choicePool: [], choiceCount: 0 };
    const paid = bundle.courses.filter((c) => !c.isFree).map((c) => c.courseSlug);
    const free = bundle.courses.filter((c) => c.isFree).map((c) => c.courseSlug);
    if (bundle.type === 'CHOICE_FREE') {
      return { slugs: [...new Set(paid)], choicePool: [...new Set(free)], choiceCount: Math.min(bundle.freeCount, free.length) };
    }
    return { slugs: [...new Set([...paid, ...free])], choicePool: [], choiceCount: 0 };
  }
  return { slugs: [], choicePool: [], choiceCount: 0 };
}

export function courseTitle(slug: string): string {
  return COURSES_BY_SLUG[slug]?.titleUk ?? slug;
}

/// Які з курсів уже є в людини з цією поштою (будь-який регістр, не видалені акаунти).
export async function findOwnedSlugs(email: string, slugs: string[]): Promise<string[]> {
  const normalized = email.trim().toLowerCase();
  if (!normalized || slugs.length === 0) return [];
  const rows = await prisma.enrollment.findMany({
    where: {
      courseId: { in: slugs },
      user: { email: { equals: normalized, mode: 'insensitive' }, deletedAt: null },
    },
    select: { courseId: true },
  });
  return [...new Set(rows.map((r) => r.courseId))];
}

// ───────────────────────────── оплата ─────────────────────────────

export type MarkPaidResult =
  | { outcome: 'not_found' }
  | { outcome: 'already'; prevStatus: string }
  | { outcome: 'paid'; certificate: GiftCertificate; prevStatus: string };

/// Атомарно фіксує оплату: PENDING → PAID/ACTIVE, старт строку дії. Два одночасні
/// callback-и не задвоять листи: другий отримає `already`.
/// `holdReason` (розбіжність суми) — гроші фіксуємо, але сертифікат НЕ активуємо і листи
/// не шлемо: адмін розбирається вручну.
export async function markGiftPaid(orderReference: string, holdReason?: string | null): Promise<MarkPaidResult> {
  const existing = await prisma.giftCertificate.findUnique({ where: { orderReference } });
  if (!existing) return { outcome: 'not_found' };
  const now = new Date();
  const claim = await prisma.giftCertificate.updateMany({
    where: { orderReference, paymentStatus: { notIn: ['PAID', 'REFUNDED'] } },
    data: holdReason
      ? { paymentStatus: 'PAID', paidAt: now, adminNote: holdReason.slice(0, 500) }
      : { paymentStatus: 'PAID', paidAt: now, status: 'ACTIVE', expiresAt: addMonths(now, existing.validMonths) },
  });
  if (claim.count === 0) return { outcome: 'already', prevStatus: existing.paymentStatus };
  const certificate = await prisma.giftCertificate.findUniqueOrThrow({ where: { orderReference } });
  await logGiftEvent(certificate.id, 'paid', null, holdReason ? { hold: holdReason } : { expiresAt: certificate.expiresAt?.toISOString() });
  return { outcome: 'paid', certificate, prevStatus: existing.paymentStatus };
}

/// Оплата не пройшла (Declined/Expired): позначаємо і повертаємо зайняте використання промокоду.
export async function markGiftPaymentFailed(orderReference: string): Promise<boolean> {
  const cert = await prisma.giftCertificate.findUnique({ where: { orderReference }, select: { id: true, promoCodeId: true } });
  if (!cert) return false;
  const flip = await prisma.giftCertificate.updateMany({
    where: { orderReference, paymentStatus: 'PENDING' },
    data: { paymentStatus: 'FAILED', promoCodeId: null },
  });
  if (flip.count > 0 && cert.promoCodeId) await releasePromoUse(cert.promoCodeId).catch(() => {});
  return flip.count > 0;
}

export type GiftRefundResult =
  | { outcome: 'not_found' }
  | { outcome: 'already' }
  | { outcome: 'partial' }
  | { outcome: 'cancelled' }
  | { outcome: 'redeemed' };

/// WayForPay повернув гроші за сертифікат. Повне повернення невикористаного сертифіката
/// скасовує його автоматично (гроші повернуто — подарунок недійсний, активувати не можна).
/// Уже активований лишається активованим: чи забирати доступ у людини, вирішує підтримка.
/// Часткове повернення нічого не міняє. У всіх випадках підтримка отримує лист.
export async function handleGiftRefund(orderReference: string, refundedAmount: number | null): Promise<GiftRefundResult> {
  const cert = await prisma.giftCertificate.findUnique({ where: { orderReference } });
  if (!cert) return { outcome: 'not_found' };
  if (cert.paymentStatus === 'REFUNDED') return { outcome: 'already' };

  if (refundedAmount !== null && refundedAmount < cert.amount) {
    await logGiftEvent(cert.id, 'refunded', null, { partial: true, refundedAmount, amount: cert.amount });
    await alertStaffAboutGift(
      cert,
      `Часткове повернення коштів за сертифікат ${cert.code}`,
      'Часткове повернення коштів',
      `<p>WayForPay повернув <strong>${refundedAmount.toLocaleString('uk-UA')} ₴</strong> із ${cert.amount.toLocaleString('uk-UA')} ₴ за подарунковий сертифікат. Сертифікат <strong>не змінено</strong> — якщо його треба скасувати, зробіть це в адмінці.</p>`,
      'staff_notified',
      `Повернуто ${refundedAmount.toLocaleString('uk-UA')} ₴ із ${cert.amount.toLocaleString('uk-UA')} ₴ — сертифікат не змінено`,
    );
    return { outcome: 'partial' };
  }

  const wasRedeemed = cert.status === 'REDEEMED';
  const flip = await prisma.giftCertificate.updateMany({
    where: { id: cert.id, paymentStatus: { not: 'REFUNDED' } },
    data: { paymentStatus: 'REFUNDED', ...(wasRedeemed ? {} : { status: 'CANCELLED' }) },
  });
  if (flip.count === 0) return { outcome: 'already' };
  await logGiftEvent(cert.id, 'refunded', null, { refundedAmount, prevStatus: cert.status, cancelled: !wasRedeemed });
  await alertStaffAboutGift(
    cert,
    `Повернення коштів за сертифікат ${cert.code}`,
    'Повернення коштів за сертифікат',
    wasRedeemed
      ? `<p>WayForPay повернув гроші за подарунковий сертифікат, який <strong>уже активовано</strong>${cert.redeemedEmail ? ` на ${esc(cert.redeemedEmail)}` : ''}. Доступ до навчання лишився відкритим — вирішіть, чи закривати його.</p>`
      : `<p>WayForPay повернув гроші за подарунковий сертифікат. Його <strong>скасовано автоматично</strong>: активувати його вже не можна.</p>`,
    'staff_notified',
    wasRedeemed
      ? `${cert.amount.toLocaleString('uk-UA')} ₴ повернуто, сертифікат уже активовано — доступ лишився відкритим`
      : `${cert.amount.toLocaleString('uk-UA')} ₴ повернуто, сертифікат скасовано автоматично`,
  );
  return { outcome: wasRedeemed ? 'redeemed' : 'cancelled' };
}

// ───────────────────────────── PDF і листи ─────────────────────────────

export async function buildGiftPdf(cert: GiftCertificate): Promise<Uint8Array> {
  let lines: string[] = [];
  if (cert.kind === 'COURSES' && cert.courseSlugs.length > 1) {
    lines = cert.courseSlugs.map(courseTitle);
  } else if (cert.kind === 'BUNDLE') {
    const contents = await getGiftContents(cert);
    lines = contents.slugs.map(courseTitle);
    if (contents.choiceCount > 0) {
      const n = contents.choiceCount;
      lines.push(`+ ${n} ${pluralUk(n, 'безкоштовний курс', 'безкоштовні курси', 'безкоштовних курсів')} на вибір`);
    }
  }
  const host = giftBaseUrl().replace(/^https?:\/\//, '').replace(/^www\./, '');
  return generateGiftCertificatePdf({
    kind: cert.kind,
    code: cert.code,
    // Під заголовком «Подарунковий сертифікат» слово «сертифікат» удруге не пишемо.
    title: cert.kind === 'CONSULTATIONS' ? giftConsultationsPdfTitle(giftConsultationsCount(cert)) : cert.kind === 'COURSES' && cert.courseSlugs.length > 1 ? `${cert.courseSlugs.length} ${pluralUk(cert.courseSlugs.length, 'онлайн-курс', 'онлайн-курси', 'онлайн-курсів')} Інституту` : cert.title,
    lines,
    consultationsCount: cert.kind === 'CONSULTATIONS' ? giftConsultationsCount(cert) : undefined,
    recipientName: cert.recipientName,
    message: cert.message,
    expiresAt: cert.expiresAt,
    validMonths: cert.validMonths,
    activationUrl: giftActivationUrl(cert.code),
    activationHost: `${host}/gift`,
    supportEmail: SUPPORT_EMAIL,
  });
}

export function giftPdfFilename(cert: Pick<GiftCertificate, 'code'>): string {
  return `UIMP-podarunkovyi-sertyfikat-${cert.code.replace(/^UIMP-/, '')}.pdf`;
}

function emailShell(title: string, bodyHtml: string): string {
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f6f1e7;padding:24px;color:#1c1917">
    <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e7e0d0;border-radius:12px;overflow:hidden">
      <div style="background:#12281F;color:#F2C76D;padding:22px 28px;font-size:20px;font-weight:600">${esc(title)}</div>
      <div style="padding:24px 28px;font-size:15px;line-height:1.6;color:#292524">${bodyHtml}</div>
    </div>
    <div style="text-align:center;color:#a8a29e;font-size:11px;margin-top:16px">Український інститут Душеопіки та Психотерапії · ${SUPPORT_EMAIL}</div>
  </div>`;
}

function button(url: string, label: string): string {
  return `<p style="margin:22px 0"><a href="${esc(url)}" style="display:inline-block;background:#D4A843;color:#12281F;padding:12px 26px;text-decoration:none;border-radius:8px;font-weight:700">${esc(label)}</a></p>`;
}

function contentsHtml(cert: GiftCertificate): string {
  if (cert.kind === 'COURSES' && cert.courseSlugs.length > 1) {
    return `<ul style="margin:8px 0 16px;padding-left:20px">${cert.courseSlugs.map((s) => `<li>${esc(courseTitle(s))}</li>`).join('')}</ul>`;
  }
  return `<p style="margin:8px 0 16px;font-weight:600">${esc(cert.title)}</p>`;
}

function howToUseHtml(cert: GiftCertificate): string {
  if (cert.kind === 'CONSULTATIONS') {
    return `<p>Щоб записатись на консультацію, напишіть нам на <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> — ми допоможемо обрати психолога і час. ${giftConsultationsRightLine(giftConsultationsCount(cert))}</p>`;
  }
  const url = giftActivationUrl(cert.code);
  return `<p>Код сертифіката: <strong style="font-size:17px;letter-spacing:1px">${esc(cert.code)}</strong></p>
    <p>Щоб отримати доступ до навчання, відкрийте сторінку активації, вкажіть свою пошту — і на неї прийде лист із доступом до навчальної платформи.</p>
    ${button(url, 'Активувати сертифікат')}`;
}

/// Шле листи з PDF: покупцеві — завжди (підтвердження + сертифікат); отримувачу — якщо
/// обрано «надіслати отримувачу». Коли покупець обрав день вручення (`deliverAt` у
/// майбутньому), перший виклик отримувачу НЕ шле — це зробить cron (`deliverDueGifts`)
/// того дня; покупцеві в листі пишемо дату. `only` — відправка одному з них: повторна з
/// адмінки або відкладена cron-ом (вона шле завжди, дату не перевіряє).
/// Не кидає: результат пишеться в `emailSentAt` / `emailError` і в журнал подій.
export async function sendGiftEmails(
  cert: GiftCertificate,
  opts: { only?: 'buyer' | 'recipient'; actor?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  try {
    const pdf = await buildGiftPdf(cert);
    const attachments = [{ filename: giftPdfFilename(cert), content: pdf, contentType: 'application/pdf' }];
    // Той самий рядок строку, що й на PDF: «Активуйте … до …» / «Усі консультації … до …».
    const validLine = giftValidityLine(cert);
    const valid = validLine ? `<p><strong>${esc(validLine)}.</strong></p>` : '';
    const errors: string[] = [];
    const sentTo: string[] = [];
    /// Листи, які пошта свідомо не відправила (pre/localhost без тест-скриньки).
    const skippedTo: string[] = [];
    /// Що насправді сталось з кожним листом — для журналу (`describeGiftEvent`).
    const deliveries: GiftMailDelivery[] = [];

    const toRecipient = cert.delivery === 'TO_RECIPIENT' && !!cert.recipientEmail;
    const deferred = toRecipient && !opts.only && !!cert.deliverAt && !cert.recipientSentAt && cert.deliverAt.getTime() > Date.now();

    // Виданий вручну сертифікат покупця не має (`buyerEmail` = '') — йому лист не шлемо.
    if (opts.only !== 'recipient' && cert.buyerEmail) {
      const body = `
        <p>Доброго дня${cert.buyerName ? `, ${esc(cert.buyerName)}` : ''}!</p>
        <p>Дякуємо за покупку. Ваш подарунковий сертифікат готовий — він у вкладенні до цього листа (PDF).</p>
        ${contentsHtml(cert)}
        ${valid}
        ${deferred
          ? `<p>Ми надішлемо сертифікат отримувачу на <strong>${esc(cert.recipientEmail!)}</strong> вранці <strong>${esc(formatGiftDate(cert.deliverAt))}</strong>. До того дня отримувач нічого не отримає.</p>`
          : toRecipient
          ? `<p>Ми вже надіслали сертифікат отримувачу на <strong>${esc(cert.recipientEmail!)}</strong>.</p>`
          : `<p>Передайте сертифікат тому, кому він призначений: роздрукуйте PDF або перешліть файл.</p>`}
        ${howToUseHtml(cert)}`;
      const r = await sendEmail({
        to: cert.buyerEmail,
        subject: 'Ваш подарунковий сертифікат UIMP',
        html: emailShell('Подарунковий сертифікат', body),
        attachments,
        replyTo: SUPPORT_EMAIL,
      });
      if (r.ok) { sentTo.push('buyer'); if (r.skipped) skippedTo.push('buyer'); } else errors.push(`buyer: ${r.error ?? 'unknown'}`);
      deliveries.push(giftMailDelivery('buyer', r));
    }

    if (toRecipient && opts.only !== 'buyer' && !deferred) {
      const body = `
        <p>Доброго дня${cert.recipientName ? `, ${esc(cert.recipientName)}` : ''}!</p>
        <p><strong>${esc(cert.buyerName)}</strong> дарує вам подарунковий сертифікат Українського інституту Душеопіки та Психотерапії.</p>
        ${contentsHtml(cert)}
        ${cert.message ? `<p style="border-left:3px solid #D4A843;padding:6px 14px;color:#57534e;font-style:italic">${esc(cert.message)}</p>` : ''}
        ${valid}
        ${howToUseHtml(cert)}
        <p style="color:#78716c;font-size:13px">Сертифікат також у вкладенні до цього листа (PDF).</p>`;
      const r = await sendEmail({
        to: cert.recipientEmail!,
        subject: `${cert.buyerName} дарує вам сертифікат UIMP`,
        html: emailShell('Вам подарунок 🎁', body),
        attachments,
        replyTo: SUPPORT_EMAIL,
      });
      if (r.ok) { sentTo.push('recipient'); if (r.skipped) skippedTo.push('recipient'); } else errors.push(`recipient: ${r.error ?? 'unknown'}`);
      deliveries.push(giftMailDelivery('recipient', r));
    }

    const error = errors.length ? errors.join('; ').slice(0, 500) : null;
    await prisma.giftCertificate.update({
      where: { id: cert.id },
      data: {
        ...(sentTo.length ? { emailSentAt: new Date() } : {}),
        ...(sentTo.includes('recipient') ? { recipientSentAt: new Date() } : {}),
        emailError: error,
      },
    });
    await logGiftEvent(cert.id, error ? 'email_failed' : 'email_sent', opts.actor ?? null, {
      sentTo,
      error,
      ...(skippedTo.length ? { skipped: skippedTo } : {}),
      deliveries: deliveries as unknown as Prisma.InputJsonValue,
      ...(deferred ? { recipientScheduledFor: cert.deliverAt!.toISOString() } : {}),
    });
    return error ? { ok: false, error } : { ok: true };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    console.error('[gift] sendGiftEmails failed:', cert.code, e);
    await prisma.giftCertificate.update({ where: { id: cert.id }, data: { emailError: msg } }).catch(() => {});
    await logGiftEvent(cert.id, 'email_failed', opts.actor ?? null, { error: msg });
    return { ok: false, error: msg };
  }
}

/// Усе, що має статись одразу після підтвердженої оплати: листи з PDF і — для сертифіката
/// на консультації — повідомлення підтримці (ним користуються вручну, тож про купівлю
/// має знати людина). Викликають callback WayForPay і «позначити оплаченим» в адмінці.
export async function onGiftPaid(cert: GiftCertificate, actor: string | null = null): Promise<{ ok: boolean; error?: string }> {
  const mail = await sendGiftEmails(cert, { actor });
  if (cert.kind === 'CONSULTATIONS') await notifyStaffConsultationsGift(cert);
  return mail;
}

function giftAdminLink(cert: Pick<GiftCertificate, 'code'>): string {
  return `${giftBaseUrl()}/dashboard/admin/gift-certificates?q=${encodeURIComponent(cert.code)}`;
}

/// Лист підтримці про сертифікат, який потребує уваги людини (повернення коштів, доступ
/// не видано). `html` — уже готовий HTML (усе з БД екранувати через `esc`); `tgDetail` —
/// рядок суті для Telegram (сирий текст, екранується тут). Кому й куди — `notifyStaff`
/// (тема 'gifts', вкладка «Менеджери» в «Поліграфії»). Не кидає.
async function alertStaffAboutGift(cert: GiftCertificate, subject: string, title: string, html: string, eventType: string, tgDetail: string): Promise<void> {
  try {
    const link = giftAdminLink(cert);
    const body = `
      ${html}
      <p style="margin-top:14px;color:#57534e;font-size:13px">Сертифікат <strong>${esc(cert.code)}</strong> · ${esc(cert.title)} · покупець ${esc(cert.buyerName)} (${esc(cert.buyerEmail)})</p>
      ${button(link, 'Відкрити в адмінці')}`;
    const r = await notifyStaff('gifts', {
      subject,
      html: emailShell(title, body),
      telegramText: [
        `⚠️ <b>${tgEscape(title)}</b>`,
        `🎁 <code>${tgEscape(cert.code)}</code> · ${tgEscape(cert.title)}`,
        tgEscape(tgDetail),
        `<a href="${tgEscape(link)}">Відкрити в адмінці →</a>`,
      ].join('\n'),
    });
    await logGiftEvent(cert.id, eventType, null, { sent: r.sentTo, telegram: r.telegramSent, fallback: r.fallback });
  } catch (e) {
    console.error('[gift] staff alert failed:', cert.code, e);
  }
}

/// Лист підтримці «куплено сертифікат на консультації». Не кидає.
async function notifyStaffConsultationsGift(cert: GiftCertificate): Promise<void> {
  try {
    const link = giftAdminLink(cert);
    const row = (k: string, v: string) => `<tr><td style="padding:3px 14px 3px 0;color:#78716c;white-space:nowrap">${esc(k)}</td><td style="padding:3px 0">${v}</td></tr>`;
    const body = `
      <p>На сайті купили подарунковий сертифікат на ${giftConsultationsCount(cert)} ${consultationsAccUk(giftConsultationsCount(cert))} з психологом. Отримувач напише на цю скриньку, щоб записатись.</p>
      <table style="border-collapse:collapse;font-size:14px;margin:10px 0 4px">
        ${row('Номер', `<strong>${esc(cert.code)}</strong>`)}
        ${row('Покупець', `${esc(cert.buyerName)} · ${esc(cert.buyerEmail)}${cert.buyerPhone ? ` · ${esc(cert.buyerPhone)}` : ''}`)}
        ${row('Отримувач', cert.recipientName || cert.recipientEmail ? `${esc(cert.recipientName ?? '')}${cert.recipientEmail ? ` · ${esc(cert.recipientEmail)}` : ''}` : 'вручає покупець')}
        ${cert.deliverAt && !cert.recipientSentAt ? row('Лист отримувачу', `піде ${esc(formatGiftDate(cert.deliverAt))}`) : ''}
        ${row('Сплачено', `${cert.amount.toLocaleString('uk-UA')} ₴`)}
        ${row('Дійсний до', esc(formatGiftDate(cert.expiresAt)))}
      </table>
      ${button(link, 'Відкрити в адмінці')}
      <p style="color:#78716c;font-size:13px">Використані консультації відмічаються в картці сертифіката.</p>`;
    const n = giftConsultationsCount(cert);
    const r = await notifyStaff('gifts', {
      subject: `Куплено сертифікат на консультації — ${cert.buyerName}`,
      html: emailShell('Сертифікат на консультації', body),
      replyTo: cert.buyerEmail,
      telegramText: [
        `🎁 <b>Куплено сертифікат на ${n} ${tgEscape(consultationsAccUk(n))}</b>`,
        `<code>${tgEscape(cert.code)}</code> · ${tgEscape(cert.buyerName)} · ${tgEscape(cert.buyerEmail)}`,
        `💰 ${cert.amount.toLocaleString('uk-UA')} ₴`,
        `<a href="${tgEscape(link)}">Відкрити в адмінці →</a>`,
      ].join('\n'),
    });
    await logGiftEvent(cert.id, 'staff_notified', null, { sent: r.sentTo, telegram: r.telegramSent, fallback: r.fallback });
  } catch (e) {
    console.error('[gift] staff notify failed:', cert.code, e);
  }
}

/// Лист покупцеві «ваш подарунок активовано». Пошту, на яку відкрито доступ, не розкриваємо.
/// Не шлемо, якщо покупець активував сертифікат сам (та сама пошта). Не кидає.
async function notifyBuyerRedeemed(cert: GiftCertificate): Promise<void> {
  try {
    if (!cert.redeemedEmail || cert.redeemedEmail.toLowerCase() === cert.buyerEmail.toLowerCase()) return;
    const body = `
      <p>Доброго дня${cert.buyerName ? `, ${esc(cert.buyerName)}` : ''}!</p>
      <p>Ваш подарунок дійшов: сертифікат активовано ${esc(formatGiftDate(cert.redeemedAt))}${cert.recipientName ? `, і ${esc(cert.recipientName)} вже має доступ до навчання` : ''}.</p>
      ${contentsHtml(cert)}
      <p>Дякуємо, що даруєте навчання.</p>`;
    const r = await sendEmail({ to: cert.buyerEmail, subject: 'Ваш подарунок активовано', html: emailShell('Подарунок активовано', body), replyTo: SUPPORT_EMAIL });
    await logGiftEvent(cert.id, 'buyer_notified', null, {
      ok: r.ok,
      error: r.error ?? null,
      delivery: giftMailDelivery('buyer', r) as unknown as Prisma.InputJsonValue,
    });
  } catch (e) {
    console.error('[gift] buyer notify failed:', cert.code, e);
  }
}

/// Cron: сертифікати, чий день вручення настав, а лист отримувачу ще не пішов.
/// Невдала відправка лишає `recipientSentAt` порожнім — наступний прохід повторить.
export async function deliverDueGifts(maxBatch = 50): Promise<{ due: number; sent: number }> {
  const due = await prisma.giftCertificate.findMany({
    where: {
      status: 'ACTIVE',
      paymentStatus: 'PAID',
      delivery: 'TO_RECIPIENT',
      recipientEmail: { not: null },
      recipientSentAt: null,
      deliverAt: { lte: new Date() },
    },
    orderBy: { deliverAt: 'asc' },
    take: maxBatch,
  });
  let sent = 0;
  for (const cert of due) {
    try {
      if ((await sendGiftEmails(cert, { only: 'recipient' })).ok) sent += 1;
    } catch (e) {
      console.error('[gift] scheduled delivery failed:', cert.code, e);
    }
  }
  return { due: due.length, sent };
}

/// Cron: за `GIFT_EXPIRY_REMINDER_DAYS` днів до кінця строку нагадуємо про невикористаний
/// сертифікат — покупцеві завжди, отримувачу — якщо лист із сертифікатом йому вже пішов.
/// Одне нагадування на сертифікат (атомарний claim); продовження строку його скидає.
export async function sendGiftExpiryReminders(maxBatch = 50): Promise<{ due: number; sent: number }> {
  const now = new Date();
  const until = new Date(now.getTime() + GIFT_EXPIRY_REMINDER_DAYS * 24 * 60 * 60 * 1000);
  const due = await prisma.giftCertificate.findMany({
    where: { status: 'ACTIVE', paymentStatus: 'PAID', expiryReminderSentAt: null, expiresAt: { gt: now, lte: until } },
    orderBy: { expiresAt: 'asc' },
    take: maxBatch,
  });
  let sent = 0;
  for (const cert of due) {
    try {
      const claim = await prisma.giftCertificate.updateMany({ where: { id: cert.id, expiryReminderSentAt: null }, data: { expiryReminderSentAt: now } });
      if (claim.count === 0) continue;

      const targets = new Set<string>();
      if (cert.buyerEmail) targets.add(cert.buyerEmail.toLowerCase());
      if (cert.delivery === 'TO_RECIPIENT' && cert.recipientEmail && cert.recipientSentAt) targets.add(cert.recipientEmail.toLowerCase());
      // Нема кому (виданий вручну, без пошти отримувача): позначку лишаємо, щоб cron не
      // повертався до нього щодня, і нічого не шлемо.
      if (targets.size === 0) continue;
      const left = Math.max(0, giftConsultationsCount(cert) - cert.consultationsUsed);
      const body = `
        <p>Доброго дня!</p>
        <p>Нагадуємо: подарунковий сертифікат дійсний до <strong>${esc(formatGiftDate(cert.expiresAt))}</strong>${cert.kind === 'CONSULTATIONS' ? ` — невикористаних консультацій: ${left}` : ', і його ще не активовано'}.</p>
        ${contentsHtml(cert)}
        ${howToUseHtml(cert)}
        <p style="color:#78716c;font-size:13px">Якщо сертифікат призначений іншій людині — перешліть їй цей лист. Сертифікат також у вкладенні (PDF).</p>`;
      const pdf = await buildGiftPdf(cert);
      const ok: string[] = [];
      for (const to of targets) {
        const r = await sendEmail({
          to,
          subject: `Подарунковий сертифікат UIMP діє до ${formatGiftDate(cert.expiresAt)}`,
          html: emailShell('Строк дії сертифіката спливає', body),
          attachments: [{ filename: giftPdfFilename(cert), content: pdf, contentType: 'application/pdf' }],
          replyTo: SUPPORT_EMAIL,
        });
        if (r.ok) ok.push(to);
      }
      if (ok.length === 0) {
        // Жоден лист не пішов — знімаємо позначку, завтра спробуємо ще раз.
        await prisma.giftCertificate.update({ where: { id: cert.id }, data: { expiryReminderSentAt: null } });
        continue;
      }
      await logGiftEvent(cert.id, 'expiry_reminder', null, { sent: ok.length, expiresAt: cert.expiresAt?.toISOString() });
      sent += 1;
    } catch (e) {
      console.error('[gift] expiry reminder failed:', cert.code, e);
      await prisma.giftCertificate.update({ where: { id: cert.id }, data: { expiryReminderSentAt: null } }).catch(() => {});
    }
  }
  return { due: due.length, sent };
}

// ───────────────────────────── активація ─────────────────────────────

/// Знаходить акаунт за поштою або створює новий — за тими самими правилами, що й роут
/// оплати курсів (нормалізація регістру, дублі пошти, звільнення слоту після видалення).
async function findOrCreateUserByEmail(email: string, name: string | null): Promise<{ id: string; email: string; name: string | null }> {
  const normalized = email.trim().toLowerCase();
  const same = await prisma.user.findMany({
    where: { email: { equals: normalized, mode: 'insensitive' }, deletedAt: null },
    include: { yearlyProgramSubscriptions: { select: { status: true } } },
  });
  const picked = pickPaymentUser(same.map((u) => ({ ...u, yearlyStatuses: u.yearlyProgramSubscriptions.map((s) => s.status as string) })));
  if (picked) return { id: picked.id, email: picked.email, name: picked.name };
  const zombie = await prisma.user.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' } } });
  if (zombie && zombie.deletedAt) {
    await prisma.user.update({ where: { id: zombie.id }, data: { email: `deleted_${Date.now()}_${zombie.email}` } });
  }
  const created = await prisma.user.create({ data: { email: normalized, name: name?.trim() || '' } });
  return { id: created.id, email: created.email, name: created.name };
}

/// Видає доступи за вже активованим сертифікатом: Enrollment (idempotent) + подія
/// SendPulse на кожен курс. Повторний виклик безпечний — його робить recon-cron і кнопка
/// «Видати доступ ще раз» в адмінці.
export async function provisionGift(certId: string): Promise<{ ok: boolean; errors: string[] }> {
  const cert = await prisma.giftCertificate.findUnique({ where: { id: certId } });
  if (!cert || cert.status !== 'REDEEMED' || !cert.redeemedUserId || !cert.redeemedEmail) {
    return { ok: false, errors: ['not_redeemed'] };
  }
  if (cert.kind === 'CONSULTATIONS') return { ok: true, errors: [] };

  const contents = await getGiftContents(cert);
  const slugs = [...new Set([...contents.slugs, ...cert.redeemedFreeSlugs])];
  const errors: string[] = [];
  if (slugs.length === 0) errors.push('no_expected_slugs');

  const firstTime = !cert.provisionedAt;
  // Повтор після невдалої видачі: Enrollment тих курсів уже створила попередня спроба,
  // тож «курс уже був» визначаємо за журналом (що не вдалось, що було до активації).
  const history = giftProvisionHistory(
    firstTime
      ? await prisma.giftCertificateEvent.findMany({
          where: { certificateId: cert.id, type: { in: ['redeemed', 'provisioned', 'provision_failed'] } },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: { type: true, metadata: true },
        })
      : [],
  );
  // Для журналу: куди і що пішло в SendPulse, що пропущено (курс уже був), що не вдалось.
  const sent: string[] = [];
  const skippedOwned: string[] = [];
  const failed: string[] = [];
  for (const slug of slugs) {
    let hadIt = false;
    try {
      const before = await prisma.enrollment.findUnique({
        where: { userId_courseId: { userId: cert.redeemedUserId, courseId: slug } },
        select: { id: true },
      });
      hadIt = !!before;
      if (!before) await prisma.enrollment.create({ data: { userId: cert.redeemedUserId, courseId: slug } });
    } catch (e) {
      errors.push(`enrollment[${slug}]: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);
      failed.push(slug);
      continue;
    }
    // Курс, який у людини вже був, у SendPulse не шлемо: вона там уже навчається.
    if (giftProvisionAction(slug, { hadEnrollment: hadIt, firstTime, history }) === 'skip_owned') {
      skippedOwned.push(slug);
      continue;
    }
    try {
      await sendCourseAccessEvent({ email: cert.redeemedEmail, slug, price: cert.amount });
      sent.push(slug);
    } catch (e) {
      errors.push(`sendpulse[${slug}]: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);
      failed.push(slug);
    }
  }

  const ok = errors.length === 0;
  await prisma.giftCertificate.update({
    where: { id: cert.id },
    data: { provisionedAt: ok ? new Date() : cert.provisionedAt, provisionError: ok ? null : errors.join('; ').slice(0, 1000) },
  });
  await logGiftEvent(cert.id, ok ? 'provisioned' : 'provision_failed', null, {
    email: cert.redeemedEmail,
    slugs,
    sent,
    skippedOwned,
    failed,
    errors,
  });
  return { ok, errors };
}

export type RedeemResult =
  | { ok: true; certificate: GiftCertificate; slugs: string[]; alreadyOwned: string[]; provisionOk: boolean }
  | { ok: false; code: 'not_found' | 'not_active' | 'expired' | 'consultations' | 'invalid_choice' | 'all_owned' | 'partly_owned' | 'race'; message: string; owned?: string[] };

export async function redeemGiftCertificate(args: {
  code: string;
  email: string;
  name?: string | null;
  freeSlugs?: string[];
  /// Отримувач бачив, що частина курсів у нього вже є, і погодився активувати.
  confirmOwned?: boolean;
  actor?: string | null;
}): Promise<RedeemResult> {
  const cert = await prisma.giftCertificate.findUnique({ where: { code: args.code } });
  if (!cert) return { ok: false, code: 'not_found', message: 'Сертифікат із таким кодом не знайдено' };
  const display = giftDisplayStatus(cert);
  if (display === 'EXPIRED') return { ok: false, code: 'expired', message: `Строк дії сертифіката минув ${formatGiftDate(cert.expiresAt)}. Напишіть нам: ${SUPPORT_EMAIL}` };
  if (display !== 'ACTIVE') return { ok: false, code: 'not_active', message: 'Цей сертифікат не можна активувати' };
  if (cert.kind === 'CONSULTATIONS') return { ok: false, code: 'consultations', message: `Щоб скористатись сертифікатом на консультації, напишіть нам: ${SUPPORT_EMAIL}` };

  const contents = await getGiftContents(cert);
  const chosen = [...new Set(args.freeSlugs ?? [])];
  if (contents.choiceCount > 0) {
    if (chosen.length !== contents.choiceCount || chosen.some((s) => !contents.choicePool.includes(s))) {
      return { ok: false, code: 'invalid_choice', message: `Оберіть ${contents.choiceCount} безкоштовних курсів із запропонованих` };
    }
  }
  const slugs = [...new Set([...contents.slugs, ...(contents.choiceCount > 0 ? chosen : [])])];
  if (slugs.length === 0) return { ok: false, code: 'not_active', message: `Не вдалось визначити склад сертифіката. Напишіть нам: ${SUPPORT_EMAIL}` };

  const owned = await findOwnedSlugs(args.email, slugs);
  if (owned.length === slugs.length) {
    return {
      ok: false,
      code: 'all_owned',
      owned,
      message: 'За цією поштою доступ до цього навчання вже є. Сертифікат лишається дійсним: передайте його іншій людині або напишіть нам — замінимо курс.',
    };
  }
  if (owned.length > 0 && !args.confirmOwned) {
    return {
      ok: false,
      code: 'partly_owned',
      owned,
      message: 'Частина курсів із сертифіката у вас уже є. Активуйте, щоб отримати решту, або передайте сертифікат іншій людині.',
    };
  }

  const user = await findOrCreateUserByEmail(args.email, args.name ?? cert.recipientName);
  const now = new Date();
  const claim = await prisma.giftCertificate.updateMany({
    where: { id: cert.id, status: 'ACTIVE', expiresAt: { gt: now } },
    data: { status: 'REDEEMED', redeemedAt: now, redeemedEmail: user.email, redeemedUserId: user.id, redeemedFreeSlugs: contents.choiceCount > 0 ? chosen : [] },
  });
  if (claim.count === 0) return { ok: false, code: 'race', message: 'Цей сертифікат щойно було активовано' };
  await logGiftEvent(cert.id, 'redeemed', args.actor ?? null, { email: user.email, slugs, alreadyOwned: owned });

  const provision = await provisionGift(cert.id);
  if (!provision.ok) {
    // Людина бачить «сертифікат активовано», а листа з входом не отримає, доки recon-cron
    // (раз на добу) не добере доступ. Підтримка має знати одразу, а не від самої людини.
    await alertStaffAboutGift(
      cert,
      `Сертифікат ${cert.code} активовано, але доступ не видано`,
      'Доступ за сертифікатом не видано',
      `<p>Сертифікат активовано на <strong>${esc(user.email)}</strong>, але доступ до навчання видано не повністю:</p>
       <p style="font-family:monospace;font-size:12.5px;color:#9f1239">${esc(provision.errors.join('; ').slice(0, 600))}</p>
       <p>Система спробує ще раз уночі. Щоб не чекати — кнопка «Видати доступ ще раз» у картці сертифіката.</p>`,
      'staff_notified',
      `Активовано на ${user.email}, доступ видано не повністю — «Видати доступ ще раз» у картці`,
    );
  }

  if (cert.kind === 'BUNDLE' && cert.bundleId) {
    try {
      await sendBundlePurchaseEmail({ to: user.email, name: user.name, bundleId: cert.bundleId, freeSlugs: contents.choiceCount > 0 ? chosen : [] });
    } catch (e) {
      console.error('[gift] bundle email failed:', cert.code, e);
    }
  }

  const fresh = await prisma.giftCertificate.findUniqueOrThrow({ where: { id: cert.id } });
  await notifyBuyerRedeemed(fresh);
  return { ok: true, certificate: fresh, slugs, alreadyOwned: owned, provisionOk: provision.ok };
}

/// Recon: активовані сертифікати, де доступ не видано до кінця (SendPulse лежав тощо).
export async function retryGiftProvisioning(maxBatch = 20): Promise<{ tried: number; fixed: number }> {
  const stuck = await prisma.giftCertificate.findMany({
    where: { status: 'REDEEMED', provisionedAt: null, kind: { not: 'CONSULTATIONS' } },
    orderBy: { redeemedAt: 'asc' },
    take: maxBatch,
    select: { id: true },
  });
  let fixed = 0;
  for (const c of stuck) {
    try {
      if ((await provisionGift(c.id)).ok) fixed += 1;
    } catch (e) {
      console.error('[gift] recon provision failed:', c.id, e);
    }
  }
  return { tried: stuck.length, fixed };
}

// ───────────────────────────── консультації ─────────────────────────────

/// Адмін відмічає, скільки консультацій використано: 0…`giftConsultationsCount(cert)`.
/// Використано всі — сертифікат REDEEMED; менше — знову ACTIVE.
export async function setGiftConsultationsUsed(
  cert: GiftCertificate,
  used: unknown,
  actor: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (cert.kind !== 'CONSULTATIONS') return { ok: false, error: 'Це не сертифікат на консультації' };
  const total = giftConsultationsCount(cert);
  if (typeof used !== 'number' || !Number.isInteger(used) || used < 0 || used > total) return { ok: false, error: `Кількість — від 0 до ${total}` };
  if (cert.paymentStatus !== 'PAID' || cert.status === 'CANCELLED' || cert.status === 'PENDING') return { ok: false, error: 'Сертифікат не оплачено або скасовано' };
  const done = used >= total;
  await prisma.giftCertificate.update({
    where: { id: cert.id },
    data: {
      consultationsUsed: used,
      status: done ? 'REDEEMED' : 'ACTIVE',
      redeemedAt: done ? (cert.redeemedAt ?? new Date()) : null,
    },
  });
  await logGiftEvent(cert.id, 'consultation_used', actor, { from: cert.consultationsUsed, to: used, total });
  return { ok: true };
}

/// Адмін видає сертифікат на консультації вручну (не продаж): одразу ACTIVE, строк —
/// чинний `giftValidityMonths` від сьогодні. Грошей нема (`amount` = 0, `paidAt` = NULL,
/// `orderReference` = `gift-manual_…` — див. `isManualGift`), покупця нема, листи НЕ
/// шлються нікому. Далі — як куплений: PDF, відмітка консультацій, продовження, скасування.
/// Від перемикача продажу консультацій на сайті не залежить.
export async function issueGiftConsultationsManually(args: {
  count: unknown;
  recipientName?: unknown;
  message?: unknown;
  note?: unknown;
  actor: string | null;
}): Promise<{ ok: true; certificate: GiftCertificate } | { ok: false; error: string }> {
  const count = args.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < GIFT_CONSULTATIONS_MIN_COUNT || count > GIFT_CONSULTATIONS_MAX_COUNT) {
    return { ok: false, error: `Кількість консультацій — ціле число від ${GIFT_CONSULTATIONS_MIN_COUNT} до ${GIFT_CONSULTATIONS_MAX_COUNT}` };
  }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const recipientName = text(args.recipientName, GIFT_NAME_MAX);
  const message = text(args.message, GIFT_MESSAGE_MAX);
  const note = text(args.note, 500);
  const validMonths = await getGiftValidityMonths();
  const now = new Date();

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const certificate = await prisma.giftCertificate.create({
        data: {
          code: generateCode(),
          orderReference: `${GIFT_MANUAL_ORDER_PREFIX}${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
          kind: 'CONSULTATIONS',
          consultationsCount: count,
          title: giftConsultationsTitle(count),
          amount: 0,
          basePrice: 0,
          paymentStatus: 'PAID',
          status: 'ACTIVE',
          buyerName: '',
          buyerEmail: '',
          delivery: 'TO_BUYER',
          recipientName: recipientName || null,
          message: message || null,
          validMonths,
          expiresAt: addMonths(now, validMonths),
          adminNote: note || null,
          locale: 'uk',
        },
      });
      await logGiftEvent(certificate.id, 'created_manual', args.actor, { consultationsCount: count, validMonths });
      return { ok: true, certificate };
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e;
    }
  }
  return { ok: false, error: 'Не вдалось створити сертифікат. Спробуйте ще раз.' };
}

// ───────────────────────────── публічний вигляд ─────────────────────────────

/// Те, що можна показати будь-кому, хто знає код: стан і склад сертифіката.
/// Пошту покупця й отримувача НЕ віддаємо — код може потрапити до сторонньої людини.
/// Неоплачений сертифікат для світу не існує (його код ніде не видавався) → null.
export async function loadPublicGift(rawCode: string) {
  const code = normalizeGiftCode(rawCode);
  if (!code) return null;
  const cert = await prisma.giftCertificate.findUnique({ where: { code } });
  if (!cert || cert.paymentStatus !== 'PAID') return null;
  const contents = await getGiftContents(cert);
  return {
    code: cert.code,
    kind: cert.kind,
    status: giftDisplayStatus(cert),
    title: cert.title,
    courses: contents.slugs.map((slug) => ({ slug, title: courseTitle(slug) })),
    choicePool: contents.choicePool.map((slug) => ({ slug, title: courseTitle(slug) })),
    choiceCount: contents.choiceCount,
    consultationsCount: cert.kind === 'CONSULTATIONS' ? giftConsultationsCount(cert) : null,
    recipientName: cert.recipientName,
    message: cert.message,
    expiresAt: cert.expiresAt?.toISOString() ?? null,
    redeemedAt: cert.redeemedAt?.toISOString() ?? null,
  };
}

export type PublicGift = NonNullable<Awaited<ReturnType<typeof loadPublicGift>>>;

export { monthsWord };
