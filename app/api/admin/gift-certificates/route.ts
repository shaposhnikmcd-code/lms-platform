import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { isAdmin, getAdminActor } from '@/lib/adminAuth';
import {
  getGiftValidityMonths,
  getGiftConsultationPackages,
  saveGiftConsultationPackages,
  setGiftConsultationsUsed,
  getGiftHomeStrip,
  getGiftConsultationsOnSite,
  issueGiftConsultationsManually,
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
  GIFT_HOME_STRIP_SETTING_KEY,
  GIFT_CONSULTATIONS_ON_SITE_SETTING_KEY,
  GIFT_NAME_MAX,
  isManualGift,
  kyivDateOffset,
  addMonths,
} from '@/lib/giftCertificateRules';
import { revalidateLocalized } from '@/lib/revalidatePaths';
import { revalidatePath } from 'next/cache';

/// Адмінка подарункових сертифікатів (/dashboard/admin/gift-certificates). Лише ADMIN.
/// GET  — усі сертифікати + налаштування (строк дії нових, варіанти консультацій).
/// POST — `{ action, id?, ... }`:
///   set_validity { months }            строк дії НОВИХ сертифікатів (видані не змінюються)
///   set_consultation_packages { packages: [{ count, price }] }
///                                      варіанти сертифіката на консультації (лише для нових покупок)
///   set_home_strip { on }              смужка про сертифікати на головній
///   set_consultations_on_site { on }   продаж сертифікатів на консультації на сайті (/gift)
///   issue_consultations { count, recipientName?, message?, note? }
///                                      видати сертифікат на консультації вручну (не продаж,
///                                      без листів); відповідь несе `issued: { id, code }`
///   change_recipient { id, email, name?, resend? }
///   set_deliver_at { id, date }        перенести день вручення отримувачу (YYYY-MM-DD)
///   resend { id, target: 'buyer' | 'recipient' | 'both' }
///   extend { id, months }              продовжити строк (від сьогодні або від дати закінчення — що пізніше)
///   cancel { id } / restore { id }
///   mark_paid { id }                   оплата надійшла, а підтвердження від WFP загубилось
///   redeem_manual { id, email }        активувати за людину (через підтримку)
///   reprovision { id }                 видати доступ ще раз
///   consultation_used { id, used }     скільки консультацій використано (0…кількість у сертифікаті)
///   note { id, text }

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function listAll() {
  const rows = await prisma.giftCertificate.findMany({
    orderBy: { createdAt: 'desc' },
    take: 1000,
    include: { events: { orderBy: { createdAt: 'desc' }, take: 40 } },
  });
  return rows.map((r) => {
    // Назви курсів, згаданих у журналі (видачі доступу пишуть slug-и) — журнал показує назви.
    const eventSlugs = new Set<string>();
    for (const e of r.events) {
      const m = e.metadata && typeof e.metadata === 'object' && !Array.isArray(e.metadata) ? (e.metadata as Record<string, unknown>) : {};
      for (const key of ['sent', 'skippedOwned', 'failed']) {
        const v = m[key];
        if (Array.isArray(v)) for (const s of v) if (typeof s === 'string') eventSlugs.add(s);
      }
    }
    return {
      ...r,
      courseTitles: r.courseSlugs.map(courseTitle),
      redeemedFreeTitles: r.redeemedFreeSlugs.map(courseTitle),
      slugTitles: Object.fromEntries([...eventSlugs].map((s) => [s, courseTitle(s)])),
    };
  });
}

async function payload() {
  const [certificates, validityMonths, consultationPackages, homeStrip, consultationsOnSite] = await Promise.all([
    listAll(),
    getGiftValidityMonths(),
    getGiftConsultationPackages(),
    getGiftHomeStrip(),
    getGiftConsultationsOnSite(),
  ]);
  return { certificates, settings: { validityMonths, consultationPackages, homeStrip, consultationsOnSite } };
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

    if (action === 'set_consultation_packages') {
      const saved = await saveGiftConsultationPackages(body.packages);
      if (!saved.ok) return bad(saved.error);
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

    if (action === 'set_consultations_on_site') {
      const value = body.on === true ? 1 : 0;
      await prisma.appSetting.upsert({
        where: { key: GIFT_CONSULTATIONS_ON_SITE_SETTING_KEY },
        create: { key: GIFT_CONSULTATIONS_ON_SITE_SETTING_KEY, value },
        update: { value },
      });
      // /gift читає налаштування на кожен запит; головна й /consultations кешуються —
      // смужка про сертифікати на них має змінитись одразу.
      revalidateLocalized('/gift');
      for (const route of ['/[locale]', '/[locale]/consultations']) {
        try { revalidatePath(route, 'page'); } catch { /* маршрут ще не відвідували */ }
      }
      return NextResponse.json(await payload());
    }

    if (action === 'issue_consultations') {
      const r = await issueGiftConsultationsManually({
        count: body.count,
        recipientName: body.recipientName,
        message: body.message,
        note: body.note,
        actor,
      });
      if (!r.ok) return bad(r.error);
      return NextResponse.json({ ...(await payload()), issued: { id: r.certificate.id, code: r.certificate.code } });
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
      if (target !== 'recipient' && isManualGift(cert)) return bad('Сертифікат видано вручну — покупця немає, листа нікому надсилати');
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
      const r = await setGiftConsultationsUsed(cert, body.used, actor);
      if (!r.ok) return bad(r.error);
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
