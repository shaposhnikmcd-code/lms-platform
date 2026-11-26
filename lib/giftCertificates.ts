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
import { generateGiftCertificatePdf } from '@/lib/giftCertificatePdf';
import {
  GIFT_ORDER_PREFIX,
  GIFT_VALIDITY_SETTING_KEY,
  GIFT_VALIDITY_DEFAULT_MONTHS,
  GIFT_VALIDITY_MIN_MONTHS,
  GIFT_VALIDITY_MAX_MONTHS,
  GIFT_CONSULTATIONS_PRICE_SETTING_KEY,
  GIFT_CONSULTATIONS_DEFAULT_PRICE,
  GIFT_CONSULTATIONS_TITLE,
  GIFT_CONSULTATIONS_COUNT,
  GIFT_MAX_COURSES,
  GIFT_CODE_ALPHABET,
  addMonths,
  formatGiftDate,
  giftDisplayStatus,
  monthsWord,
  normalizeGiftCode,
  pluralUk,
  type GiftKind,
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

export function getGiftConsultationsPrice(): Promise<number> {
  return readSetting(GIFT_CONSULTATIONS_PRICE_SETTING_KEY, GIFT_CONSULTATIONS_DEFAULT_PRICE, 1, 1000000);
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
}

export type GiftQuoteResult = { ok: true; quote: GiftQuote } | { ok: false; error: string };

/// Рахує, скільки коштує подарунок, — лише на сервері, тими самими функціями, що й
/// звичайна купівля курсу/пакета («ціна стандартна, промокоди та акції також діють»).
export async function quoteGift(sel: GiftSelection): Promise<GiftQuoteResult> {
  const promo = typeof sel.promoCode === 'string' && sel.promoCode.trim() ? sel.promoCode.trim() : null;

  if (sel.kind === 'CONSULTATIONS') {
    const price = await getGiftConsultationsPrice();
    return {
      ok: true,
      quote: {
        kind: 'CONSULTATIONS',
        title: GIFT_CONSULTATIONS_TITLE,
        lines: [{ slug: null, title: GIFT_CONSULTATIONS_TITLE, basePrice: price, price }],
        basePrice: price,
        total: price,
        promoApplied: false,
        promoId: null,
        courseSlugs: [],
        bundleId: null,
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
  locale?: string;
  /// ADMIN/MANAGER — символічна ціна 1 ₴ для перевірки флоу (як у курсів і Конектора).
  isAdminTest?: boolean;
}

export type CreateGiftResult =
  | { ok: true; certificate: GiftCertificate }
  | { ok: false; error: string };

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
          validMonths,
          locale: input.locale && ['uk', 'en', 'pl'].includes(input.locale) ? input.locale : 'uk',
        },
      });
      await logGiftEvent(certificate.id, 'created', null, { amount, basePrice: quote.basePrice, delivery: input.delivery });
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
    title: cert.kind === 'CONSULTATIONS' ? `${GIFT_CONSULTATIONS_COUNT} консультації з психологом` : cert.kind === 'COURSES' && cert.courseSlugs.length > 1 ? `${cert.courseSlugs.length} ${pluralUk(cert.courseSlugs.length, 'онлайн-курс', 'онлайн-курси', 'онлайн-курсів')} Інституту` : cert.title,
    lines,
    recipientName: cert.recipientName,
    message: cert.message,
    expiresAt: cert.expiresAt,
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
    return `<p>Щоб записатись на консультацію, напишіть нам на <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> — ми допоможемо обрати психолога і час. Сертифікат дає право на 3 консультації з будь-яким психологом Інституту.</p>`;
  }
  const url = giftActivationUrl(cert.code);
  return `<p>Код сертифіката: <strong style="font-size:17px;letter-spacing:1px">${esc(cert.code)}</strong></p>
    <p>Щоб отримати доступ до навчання, відкрийте сторінку активації, вкажіть свою пошту — і на неї прийде лист із доступом до навчальної платформи.</p>
    ${button(url, 'Активувати сертифікат')}`;
}

/// Шле листи з PDF: покупцеві — завжди (підтвердження + сертифікат); отримувачу — якщо
/// обрано «надіслати одразу». `only` — повторна відправка з адмінки одному з них.
/// Не кидає: результат пишеться в `emailSentAt` / `emailError` і в журнал подій.
export async function sendGiftEmails(
  cert: GiftCertificate,
  opts: { only?: 'buyer' | 'recipient'; actor?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  try {
    const pdf = await buildGiftPdf(cert);
    const attachments = [{ filename: giftPdfFilename(cert), content: pdf, contentType: 'application/pdf' }];
    const valid = cert.expiresAt ? `<p>Сертифікат дійсний до <strong>${esc(formatGiftDate(cert.expiresAt))}</strong>.</p>` : '';
    const errors: string[] = [];
    const sentTo: string[] = [];

    const toRecipient = cert.delivery === 'TO_RECIPIENT' && !!cert.recipientEmail;

    if (opts.only !== 'recipient') {
      const body = `
        <p>Доброго дня${cert.buyerName ? `, ${esc(cert.buyerName)}` : ''}!</p>
        <p>Дякуємо за покупку. Ваш подарунковий сертифікат готовий — він у вкладенні до цього листа (PDF).</p>
        ${contentsHtml(cert)}
        ${valid}
        ${toRecipient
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
      if (r.ok) sentTo.push('buyer'); else errors.push(`buyer: ${r.error ?? 'unknown'}`);
    }

    if (toRecipient && opts.only !== 'buyer') {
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
      if (r.ok) sentTo.push('recipient'); else errors.push(`recipient: ${r.error ?? 'unknown'}`);
    }

    const error = errors.length ? errors.join('; ').slice(0, 500) : null;
    await prisma.giftCertificate.update({
      where: { id: cert.id },
      data: { ...(sentTo.length ? { emailSentAt: new Date() } : {}), emailError: error },
    });
    await logGiftEvent(cert.id, error ? 'email_failed' : 'email_sent', opts.actor ?? null, { sentTo, error });
    return error ? { ok: false, error } : { ok: true };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    console.error('[gift] sendGiftEmails failed:', cert.code, e);
    await prisma.giftCertificate.update({ where: { id: cert.id }, data: { emailError: msg } }).catch(() => {});
    await logGiftEvent(cert.id, 'email_failed', opts.actor ?? null, { error: msg });
    return { ok: false, error: msg };
  }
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
      continue;
    }
    // Курс, який у людини вже був, у SendPulse не шлемо: вона там уже навчається.
    if (hadIt && firstTime) continue;
    try {
      await sendCourseAccessEvent({ email: cert.redeemedEmail, slug, price: cert.amount });
    } catch (e) {
      errors.push(`sendpulse[${slug}]: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);
    }
  }

  const ok = errors.length === 0;
  await prisma.giftCertificate.update({
    where: { id: cert.id },
    data: { provisionedAt: ok ? new Date() : cert.provisionedAt, provisionError: ok ? null : errors.join('; ').slice(0, 1000) },
  });
  await logGiftEvent(cert.id, ok ? 'provisioned' : 'provision_failed', null, { slugs, errors });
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

  if (cert.kind === 'BUNDLE' && cert.bundleId) {
    try {
      await sendBundlePurchaseEmail({ to: user.email, name: user.name, bundleId: cert.bundleId, freeSlugs: contents.choiceCount > 0 ? chosen : [] });
    } catch (e) {
      console.error('[gift] bundle email failed:', cert.code, e);
    }
  }

  const fresh = await prisma.giftCertificate.findUniqueOrThrow({ where: { id: cert.id } });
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
    recipientName: cert.recipientName,
    message: cert.message,
    expiresAt: cert.expiresAt?.toISOString() ?? null,
    redeemedAt: cert.redeemedAt?.toISOString() ?? null,
  };
}

export type PublicGift = NonNullable<Awaited<ReturnType<typeof loadPublicGift>>>;

export { monthsWord };
