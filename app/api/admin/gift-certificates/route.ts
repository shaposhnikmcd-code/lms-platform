import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { isAdmin, getAdminActor } from '@/lib/adminAuth';
import {
  getGiftValidityMonths,
  getGiftConsultationsPrice,
  getGiftHomeStrip,
  onGiftPaid,
  logGiftEvent,
  markGiftPaid,
  provisionGift,
  redeemGiftCertificate,
  sendGiftEmails,
  courseTitle,
} from '@/lib/giftCertificates';
import {
  GIFT_VALIDITY_SETTING_KEY,
  GIFT_VALIDITY_MIN_MONTHS,
  GIFT_VALIDITY_MAX_MONTHS,
  GIFT_CONSULTATIONS_PRICE_SETTING_KEY,
  GIFT_CONSULTATIONS_COUNT,
  GIFT_HOME_STRIP_SETTING_KEY,
  GIFT_NAME_MAX,
  kyivDateOffset,
  addMonths,
} from '@/lib/giftCertificateRules';
import { revalidateLocalized } from '@/lib/revalidatePaths';
import { revalidatePath } from 'next/cache';

/// Адмінка подарункових сертифікатів (/dashboard/admin/gift-certificates). Лише ADMIN.
/// GET  — усі сертифікати + налаштування (строк дії нових, ціна консультацій).
/// POST — `{ action, id?, ... }`:
///   set_validity { months }            строк дії НОВИХ сертифікатів (видані не змінюються)
///   set_consultations_price { price }
///   set_home_strip { on }              смужка про сертифікати на головній
///   change_recipient { id, email, name?, resend? }
///   set_deliver_at { id, date }        перенести день вручення отримувачу (YYYY-MM-DD)
///   resend { id, target: 'buyer' | 'recipient' | 'both' }
///   extend { id, months }              продовжити строк (від сьогодні або від дати закінчення — що пізніше)
///   cancel { id } / restore { id }
///   mark_paid { id }                   оплата надійшла, а підтвердження від WFP загубилось
///   redeem_manual { id, email }        активувати за людину (через підтримку)
///   reprovision { id }                 видати доступ ще раз
///   consultation_used { id, used }     скільки консультацій із 3 використано
///   note { id, text }

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function listAll() {
  const rows = await prisma.giftCertificate.findMany({
    orderBy: { createdAt: 'desc' },
    take: 1000,
    include: { events: { orderBy: { createdAt: 'desc' }, take: 40 } },
  });
  return rows.map((r) => ({
    ...r,
    courseTitles: r.courseSlugs.map(courseTitle),
    redeemedFreeTitles: r.redeemedFreeSlugs.map(courseTitle),
  }));
}

async function payload() {
  const [certificates, validityMonths, consultationsPrice, homeStrip] = await Promise.all([
    listAll(),
    getGiftValidityMonths(),
    getGiftConsultationsPrice(),
    getGiftHomeStrip(),
  ]);
  return { certificates, settings: { validityMonths, consultationsPrice, homeStrip } };
}

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json(await payload());
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = typeof body.action === 'string' ? body.action : '';
  const actor = (await getAdminActor(req))?.email ?? null;
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

  try {
    if (action === 'set_validity') {
      const months = body.months;
      if (typeof months !== 'number' || !Number.isInteger(months) || months < GIFT_VALIDITY_MIN_MONTHS || months > GIFT_VALIDITY_MAX_MONTHS) {
        return bad(`Строк дії — від ${GIFT_VALIDITY_MIN_MONTHS} до ${GIFT_VALIDITY_MAX_MONTHS} місяців`);
      }
      await prisma.appSetting.upsert({
        where: { key: GIFT_VALIDITY_SETTING_KEY },
        create: { key: GIFT_VALIDITY_SETTING_KEY, value: months },
        update: { value: months },
      });
      revalidateLocalized('/gift');
      return NextResponse.json(await payload());
    }

    if (action === 'set_consultations_price') {
      const price = body.price;
      if (typeof price !== 'number' || !Number.isInteger(price) || price < 1 || price > 1000000) return bad('Ціна — ціле число гривень');
      await prisma.appSetting.upsert({
        where: { key: GIFT_CONSULTATIONS_PRICE_SETTING_KEY },
        create: { key: GIFT_CONSULTATIONS_PRICE_SETTING_KEY, value: price },
        update: { value: price },
      });
      revalidateLocalized('/gift');
      return NextResponse.json(await payload());
    }

    if (action === 'set_home_strip') {
      const value = body.on === true ? 1 : 0;
      await prisma.appSetting.upsert({
        where: { key: GIFT_HOME_STRIP_SETTING_KEY },
        create: { key: GIFT_HOME_STRIP_SETTING_KEY, value },
        update: { value },
      });
      try { revalidatePath('/[locale]', 'page'); } catch { /* маршрут ще не відвідували */ }
      return NextResponse.json(await payload());
    }

    const id = typeof body.id === 'string' ? body.id : '';
    const cert = id ? await prisma.giftCertificate.findUnique({ where: { id } }) : null;
    if (!cert) return bad('Сертифікат не знайдено', 404);

    if (action === 'change_recipient') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, GIFT_NAME_MAX) : undefined;
      if (!EMAIL_RE.test(email)) return bad('Вкажіть коректну пошту отримувача');
      if (cert.status === 'REDEEMED') return bad('Сертифікат уже активовано — пошту отримувача змінити не можна');
      const updated = await prisma.giftCertificate.update({
        where: { id },
        // Пошта отримувача є → сертифікат «надісланий отримувачу», щоб повторна відправка
        // знала, кому слати.
        data: { recipientEmail: email, ...(name !== undefined ? { recipientName: name || null } : {}), delivery: 'TO_RECIPIENT' },
      });
      await logGiftEvent(id, 'recipient_changed', actor, { from: cert.recipientEmail, to: email });
      if (body.resend === true && updated.paymentStatus === 'PAID' && updated.status === 'ACTIVE') {
        await sendGiftEmails(updated, { only: 'recipient', actor });
      }
      return NextResponse.json(await payload());
    }

    if (action === 'set_deliver_at') {
      const date = typeof body.date === 'string' ? body.date.trim() : '';
      if (cert.delivery !== 'TO_RECIPIENT' || !cert.recipientEmail) return bad('У сертифіката немає пошти отримувача');
      if (cert.recipientSentAt) return bad('Отримувачу сертифікат уже надіслано');
      if (cert.status !== 'ACTIVE') return bad('День вручення можна змінити лише в оплаченого невикористаного сертифіката');
      const lastDay = cert.expiresAt ? cert.expiresAt.toISOString().slice(0, 10) : '9999-12-31';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < kyivDateOffset(1) || date >= lastDay) return bad('День вручення — від завтра і до кінця строку дії сертифіката');
      const deliverAt = new Date(`${date}T00:00:00.000Z`);
      if (Number.isNaN(deliverAt.getTime())) return bad('Невалідна дата');
      await prisma.giftCertificate.update({ where: { id }, data: { deliverAt } });
      await logGiftEvent(id, 'deliver_date_changed', actor, { from: cert.deliverAt?.toISOString() ?? null, to: deliverAt.toISOString() });
      return NextResponse.json(await payload());
    }

    if (action === 'resend') {
      if (cert.paymentStatus !== 'PAID' || cert.status === 'CANCELLED' || cert.status === 'PENDING') return bad('Надсилати можна лише оплачений чинний сертифікат');
      const target = body.target === 'buyer' ? 'buyer' : body.target === 'recipient' ? 'recipient' : undefined;
      if (target === 'recipient' && !cert.recipientEmail) return bad('У сертифіката немає пошти отримувача');
      const r = await sendGiftEmails(cert, { only: target, actor });
      if (!r.ok) return bad(`Лист не надіслано: ${r.error ?? 'невідома помилка'}`, 502);
      return NextResponse.json(await payload());
    }

    if (action === 'extend') {
      const months = body.months;
      if (typeof months !== 'number' || !Number.isInteger(months) || months < 1 || months > GIFT_VALIDITY_MAX_MONTHS) return bad('На скільки місяців продовжити?');
      if (cert.status !== 'ACTIVE') return bad('Продовжити можна лише оплачений невикористаний сертифікат');
      const now = new Date();
      const from = cert.expiresAt && cert.expiresAt.getTime() > now.getTime() ? cert.expiresAt : now;
      const expiresAt = addMonths(from, months);
      // Новий строк — нове нагадування перед його кінцем.
      await prisma.giftCertificate.update({ where: { id }, data: { expiresAt, expiryReminderSentAt: null } });
      await logGiftEvent(id, 'extended', actor, { from: cert.expiresAt?.toISOString() ?? null, to: expiresAt.toISOString(), months });
      return NextResponse.json(await payload());
    }

    if (action === 'cancel') {
      if (cert.status === 'CANCELLED') return bad('Уже скасовано');
      await prisma.giftCertificate.update({ where: { id }, data: { status: 'CANCELLED' } });
      await logGiftEvent(id, 'cancelled', actor, { prevStatus: cert.status });
      return NextResponse.json(await payload());
    }

    if (action === 'restore') {
      if (cert.status !== 'CANCELLED') return bad('Сертифікат не скасовано');
      const status = cert.paymentStatus !== 'PAID' ? 'PENDING' : cert.redeemedAt ? 'REDEEMED' : 'ACTIVE';
      await prisma.giftCertificate.update({ where: { id }, data: { status } });
      await logGiftEvent(id, 'restored', actor, { status });
      return NextResponse.json(await payload());
    }

    if (action === 'mark_paid') {
      if (cert.paymentStatus === 'PAID' && cert.status !== 'PENDING') return bad('Сертифікат уже оплачено');
      if (cert.paymentStatus === 'PAID') {
        // Оплата зафіксована, але активацію було затримано (розбіжність суми) — активуємо.
        const now = new Date();
        const updated = await prisma.giftCertificate.update({
          where: { id },
          data: { status: 'ACTIVE', expiresAt: addMonths(now, cert.validMonths) },
        });
        await logGiftEvent(id, 'paid', actor, { manual: true, afterHold: true });
        await onGiftPaid(updated, actor);
      } else {
        await prisma.giftCertificate.update({ where: { id }, data: { paymentStatus: 'PENDING' } });
        const paid = await markGiftPaid(cert.orderReference);
        if (paid.outcome !== 'paid') return bad('Не вдалось позначити оплаченим');
        await logGiftEvent(id, 'note', actor, { text: 'Оплату підтверджено вручну з адмінки' });
        await onGiftPaid(paid.certificate, actor);
      }
      return NextResponse.json(await payload());
    }

    if (action === 'redeem_manual') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!EMAIL_RE.test(email)) return bad('Вкажіть пошту, на яку відкрити доступ');
      const freeSlugs = Array.isArray(body.freeSlugs) ? body.freeSlugs.filter((s): s is string => typeof s === 'string') : [];
      const r = await redeemGiftCertificate({ code: cert.code, email, freeSlugs, confirmOwned: true, actor });
      if (!r.ok) return bad(r.message, 409);
      return NextResponse.json(await payload());
    }

    if (action === 'reprovision') {
      if (cert.status !== 'REDEEMED') return bad('Сертифікат ще не активовано');
      const r = await provisionGift(id);
      if (!r.ok) return bad(`Доступ видано не повністю: ${r.errors.join('; ')}`, 502);
      return NextResponse.json(await payload());
    }

    if (action === 'consultation_used') {
      const used = body.used;
      if (cert.kind !== 'CONSULTATIONS') return bad('Це не сертифікат на консультації');
      if (typeof used !== 'number' || !Number.isInteger(used) || used < 0 || used > GIFT_CONSULTATIONS_COUNT) return bad('Кількість — від 0 до 3');
      if (cert.paymentStatus !== 'PAID' || cert.status === 'CANCELLED' || cert.status === 'PENDING') return bad('Сертифікат не оплачено або скасовано');
      const done = used >= GIFT_CONSULTATIONS_COUNT;
      await prisma.giftCertificate.update({
        where: { id },
        data: {
          consultationsUsed: used,
          status: done ? 'REDEEMED' : 'ACTIVE',
          redeemedAt: done ? (cert.redeemedAt ?? new Date()) : null,
        },
      });
      await logGiftEvent(id, 'consultation_used', actor, { from: cert.consultationsUsed, to: used });
      return NextResponse.json(await payload());
    }

    if (action === 'note') {
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1000) : '';
      await prisma.giftCertificate.update({ where: { id }, data: { adminNote: text || null } });
      return NextResponse.json(await payload());
    }

    return bad('Невідома дія');
  } catch (e) {
    console.error('❌ [admin gift] action failed:', action, e);
    return bad('Помилка сервера', 500);
  }
}
