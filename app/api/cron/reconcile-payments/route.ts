/// Reconciliation cron — догенеровує те, що не встигла зробити best-effort фаза
/// callback-у (через тимчасові помилки БД, мережі, missing migrations, тощо).
///
/// Це **страховка**, без якої "PAID-but-not-provisioned" Payment залишився б назавжди
/// (до ручного втручання адміна). Cron робить систему self-healing.
///
/// Три кроки:
///   1) КУРСИ/ПАКЕТИ. Payment-и зі status=PAID, де `enrollmentsCompletedAt` АБО
///      `sendpulseSentAt` ще NULL → `provisionPayment` (idempotent).
///   2) КОНЕКТОР. ConnectorOrder з paymentStatus=PAID, orderStatus=NEW і `paidNotifiedAt`
///      NULL → повторний `notifyManagers('paid')`. Без цього кроку оплачена гра, чия
///      нотифікація впала (Resend/Telegram лягли), тихо лежала б у списку невідправленою.
///   2г) ЛИСТ ПОКУПЦЕВІ «Замовлення прийнято». PAID-замовлення сайту з `buyerEmailSentAt`
///      NULL, оплачені за останні 7 днів (і не раніше 27.11.2026 — див. PAID_EMAIL_RETRY_SINCE),
///      без розбіжності суми → `sendOrderPaidEmailOnce` (claim, тож з callback-ом не дублює).
///   3) АЛЕРТ. Усе, що лишилось зламаним, і Approved-callback-и без замовлення в базі
///      (`skipReason` = `payment_not_found` для курсів/пакетів або `order_not_found`
///      для «Конектора») — пушимо менеджерам на email+Telegram.
///      Дедуплікація: `Payment.provisionAlertedAt` / `PaymentCallbackLog.alertedAt`.
///
/// Усі вікна обмежені 30 днями, щоб не сканувати всю історію.
/// Запускається раз на добу о 04:45 (`45 4 * * *` у vercel.json — Hobby-план дозволяє
/// лише добові cron-и). Авторизація: `Authorization: Bearer ${CRON_SECRET}`.

import { retryGiftProvisioning, deliverDueGifts, sendGiftExpiryReminders } from '@/lib/giftCertificates';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { verifyBearer } from '@/lib/authTiming';
import { provisionPayment, AMOUNT_MISMATCH_MARKER } from '@/lib/paymentProvisioning';
import { notifyManagers, isNotificationDelivered } from '@/lib/connectorNotifications';
import { alertStuckPayments, type StuckPaymentAlertItem } from '@/lib/paymentAlerts';
import { releaseExpiredStockReservations } from '@/lib/printStock';
import {
  callbackLogSaysPaidEmailHandled,
  paidEmailRetryDecision,
  paidEmailRetryWindowStart,
  sendOrderPaidEmailOnce,
} from '@/lib/connectorBuyerEmails';

const SCAN_WINDOW_DAYS = 30;
const MAX_BATCH = 50;

export async function POST(req: NextRequest) {
  return await run(req);
}

export async function GET(req: NextRequest) {
  // GET доступний для зручності тестування з браузера/curl. POST — стандарт для cron.
  return await run(req);
}

async function run(req: NextRequest) {
  if (!verifyBearer(req.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const cutoff = new Date(Date.now() - SCAN_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  // ─────────────────────────────────────────────────────────────────────────
  // КРОК 1 — курси/пакети
  // ─────────────────────────────────────────────────────────────────────────
  // Беремо тільки course/bundle. Yearly/monthly з yearlyProgramSubscriptionId не належать
  // цьому крону — у них своя логіка SP access (sendpulseAccessOpenedAt) у `yearly-subscriptions`.
  const stuck = await prisma.payment.findMany({
    where: {
      status: 'PAID',
      yearlyProgramSubscriptionId: null,
      createdAt: { gt: cutoff },
      AND: [
        { OR: [{ enrollmentsCompletedAt: null }, { sendpulseSentAt: null }] },
        // Платежі, де сума callback-у не збіглась із сумою Payment, callback свідомо
        // лишив без провіжинінгу. Без цього виключення cron «полікував» би їх за добу
        // і видав курси в обхід перевірки суми. Розбирає менеджер вручну.
        //
        // `provisionError: null` у цьому OR — обов'язковий. Голий
        // `NOT: { provisionError: { startsWith: … } }` перетворюється на SQL
        // `NOT (col LIKE '…%')`, який для NULL дає NULL, а не TRUE — тобто відсікав
        // РІВНО ті платежі, заради яких крон і існує: оплачені, без помилки, без доступу.
        {
          OR: [
            { provisionError: null },
            { NOT: { provisionError: { startsWith: AMOUNT_MISMATCH_MARKER } } },
          ],
        },
      ],
    },
    take: MAX_BATCH,
    orderBy: { paidAt: 'asc' },
    include: {
      user: { select: { email: true } },
      course: { select: { title: true } },
      bundle: { select: { title: true } },
    },
  });

  type PerPaymentResult = {
    orderReference: string;
    enrollmentsCreated: string[];
    sendpulseSent: string[];
    errors: string[];
  };
  const results: PerPaymentResult[] = [];
  let healed = 0;
  let stillBroken = 0;
  /// Платежі, які лишились зламаними і по яких алерт ще не йшов.
  const alertItems: StuckPaymentAlertItem[] = [];
  const alertedPaymentIds: string[] = [];

  for (const payment of stuck) {
    try {
      const provision = await provisionPayment(payment);
      const fullyHealed = provision.errors.length === 0;
      if (fullyHealed) healed += 1;
      else {
        stillBroken += 1;
        if (!payment.provisionAlertedAt) {
          alertItems.push({
            kind: 'provision_failed',
            orderReference: payment.orderReference,
            amount: payment.amount,
            currency: payment.currency,
            clientEmail: payment.user?.email ?? null,
            productLabel: payment.bundle?.title ?? payment.course?.title ?? '—',
            reason: provision.errors.join('; ').slice(0, 300),
            paidAt: payment.paidAt,
          });
          alertedPaymentIds.push(payment.id);
        }
      }
      results.push({
        orderReference: payment.orderReference,
        enrollmentsCreated: provision.enrollmentsCreated,
        sendpulseSent: provision.sendpulseSent,
        errors: provision.errors,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stillBroken += 1;
      if (!payment.provisionAlertedAt) {
        alertItems.push({
          kind: 'provision_failed',
          orderReference: payment.orderReference,
          amount: payment.amount,
          currency: payment.currency,
          clientEmail: payment.user?.email ?? null,
          productLabel: payment.bundle?.title ?? payment.course?.title ?? '—',
          reason: `unhandled: ${msg.slice(0, 200)}`,
          paidAt: payment.paidAt,
        });
        alertedPaymentIds.push(payment.id);
      }
      results.push({
        orderReference: payment.orderReference,
        enrollmentsCreated: [],
        sendpulseSent: [],
        errors: [`unhandled: ${msg.slice(0, 200)}`],
      });
    }
  }

  // Платежі з AMOUNT_MISMATCH свідомо не лікуємо (див. фільтр вище), але про них теж
  // треба сказати вголос: гроші прийшли, доступу немає, і сам собою кейс не розсмокчеться.
  const mismatched = await prisma.payment.findMany({
    where: {
      status: 'PAID',
      createdAt: { gt: cutoff },
      provisionError: { startsWith: AMOUNT_MISMATCH_MARKER },
      provisionAlertedAt: null,
    },
    take: MAX_BATCH,
    include: {
      user: { select: { email: true } },
      course: { select: { title: true } },
      bundle: { select: { title: true } },
    },
  });
  for (const p of mismatched) {
    alertItems.push({
      kind: 'provision_failed',
      orderReference: p.orderReference,
      amount: p.amount,
      currency: p.currency,
      clientEmail: p.user?.email ?? null,
      productLabel: p.bundle?.title ?? p.course?.title ?? '—',
      reason: (p.provisionError ?? AMOUNT_MISMATCH_MARKER).slice(0, 300),
      paidAt: p.paidAt,
    });
    alertedPaymentIds.push(p.id);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // КРОК 2 — осиротілі оплачені замовлення «Конектора»
  // ─────────────────────────────────────────────────────────────────────────
  const orphanConnectors = await prisma.connectorOrder.findMany({
    where: {
      paymentStatus: 'PAID',
      orderStatus: 'NEW',
      paidNotifiedAt: null,
      createdAt: { gt: cutoff },
    },
    take: MAX_BATCH,
    orderBy: { paidAt: 'asc' },
  });

  let connectorNotified = 0;
  let connectorStillSilent = 0;
  const connectorResults: Array<{ orderReference: string; notified: boolean }> = [];
  for (const order of orphanConnectors) {
    try {
      const notify = await notifyManagers('paid', order);
      const delivered = isNotificationDelivered(notify);
      if (delivered) {
        await prisma.connectorOrder.update({
          where: { id: order.id },
          data: { paidNotifiedAt: new Date() },
        });
        connectorNotified += 1;
      } else {
        connectorStillSilent += 1;
      }
      connectorResults.push({ orderReference: order.orderReference, notified: delivered });
    } catch (e) {
      connectorStillSilent += 1;
      console.error('❌ [recon] connector notify failed:', order.orderReference, e);
      connectorResults.push({ orderReference: order.orderReference, notified: false });
    }
  }

  // КРОК 2а — залишок «Поліграфії», що завис у неоплачених за 30 хв замовленнях, повертаємо
  // (те саме «ледаче» звільнення, що й перед показом /games і перед списанням).
  let stockReleased = 0;
  try {
    stockReleased = await releaseExpiredStockReservations({ force: true, limit: 200 });
    if (stockReleased > 0) console.log(`[recon] print stock released: ${stockReleased}`);
  } catch (e) {
    console.error('❌ [recon] print stock release failed:', e);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // КРОК 2г — лист покупцеві «Замовлення прийнято», якщо з callback-а він не пішов
  // ─────────────────────────────────────────────────────────────────────────
  const buyerEmailResults: Array<{ orderReference: string; result: string }> = [];
  try {
    const now = new Date();
    const candidates = await prisma.connectorOrder.findMany({
      where: {
        paymentStatus: 'PAID',
        source: 'UIMP',
        buyerEmailSentAt: null,
        paidAt: { gte: paidEmailRetryWindowStart(now), lte: now },
      },
      select: {
        id: true,
        orderReference: true,
        paymentStatus: true,
        source: true,
        email: true,
        paidAt: true,
        buyerEmailSentAt: true,
        managerNote: true,
      },
      take: MAX_BATCH,
      orderBy: { paidAt: 'asc' },
    });
    const logs = candidates.length
      ? await prisma.paymentCallbackLog.findMany({
          where: { orderReference: { in: candidates.map((o) => o.orderReference) }, kind: 'connector' },
          select: { orderReference: true, skipReason: true, actionsTaken: true },
        })
      : [];
    for (const order of candidates) {
      const own = logs.filter((l) => l.orderReference === order.orderReference);
      const decision = paidEmailRetryDecision(order, {
        now,
        amountMismatch: own.some((l) => l.skipReason === 'amount_mismatch'),
        sentPerCallbackLog: own.some((l) => callbackLogSaysPaidEmailHandled(l.actionsTaken)),
      });
      if (decision === 'skip') continue;
      if (decision === 'mark_sent') {
        // Лист пішов ще старим кодом callback-а (до колонки) — лише позначка, без листа.
        await prisma.connectorOrder.updateMany({
          where: { id: order.id, buyerEmailSentAt: null },
          data: { buyerEmailSentAt: order.paidAt ?? now },
        });
        buyerEmailResults.push({ orderReference: order.orderReference, result: 'marked_from_log' });
        continue;
      }
      const result = await sendOrderPaidEmailOnce(order.id);
      buyerEmailResults.push({ orderReference: order.orderReference, result });
    }
    if (buyerEmailResults.length > 0) {
      console.log('[recon] connector buyer emails:', buyerEmailResults.map((r) => `${r.orderReference}:${r.result}`).join(', '));
    }
  } catch (e) {
    console.error('❌ [recon] connector buyer emails failed:', e);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // КРОК 2б — активовані подарункові сертифікати, де доступ не видано до кінця
  // (SendPulse лежав у момент активації). Ідемпотентно, не валить решту кроків.
  // ─────────────────────────────────────────────────────────────────────────
  try {
    const gift = await retryGiftProvisioning(MAX_BATCH);
    if (gift.tried > 0) console.log(`[recon] gift provisioning: tried=${gift.tried} fixed=${gift.fixed}`);
  } catch (e) {
    console.error('❌ [recon] gift provisioning failed:', e);
  }

  // КРОК 2в — сертифікати з відкладеним врученням, чий день настав (лист отримувачу), і
  // нагадування про строк дії, що спливає. Обидва ідемпотентні й не валять решту кроків.
  try {
    const delivered = await deliverDueGifts(MAX_BATCH);
    if (delivered.due > 0) console.log(`[recon] gift scheduled delivery: due=${delivered.due} sent=${delivered.sent}`);
  } catch (e) {
    console.error('❌ [recon] gift scheduled delivery failed:', e);
  }
  try {
    const reminded = await sendGiftExpiryReminders(MAX_BATCH);
    if (reminded.due > 0) console.log(`[recon] gift expiry reminders: due=${reminded.due} sent=${reminded.sent}`);
  } catch (e) {
    console.error('❌ [recon] gift expiry reminders failed:', e);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // КРОК 3 — Approved-callback-и, для яких Payment так і не знайшовся
  // ─────────────────────────────────────────────────────────────────────────
  const orphanCallbacks = await prisma.paymentCallbackLog.findMany({
    where: {
      createdAt: { gt: cutoff },
      skipped: true,
      // `order_not_found` — той самий клас проблеми, але для «Конектора»: WFP підтвердив
      // оплату, а замовлення з таким orderReference у базі немає. Раніше цей кейс
      // маркувався як `already_paid` і не потрапляв сюди взагалі.
      skipReason: { in: ['payment_not_found', 'order_not_found'] },
      // Тільки підтверджені оплати. Ті самі skipReason-и виникають і на Declined/Expired
      // («відмова по неіснуючому замовленню») — там грошей не рухалось, і алерт був би
      // чистим шумом, який ще й з'їдає дедуплікацію реальних кейсів.
      transactionStatus: 'Approved',
      alertedAt: null,
    },
    take: MAX_BATCH,
    orderBy: { createdAt: 'asc' },
  });
  for (const log of orphanCallbacks) {
    alertItems.push({
      kind: 'payment_not_found',
      orderReference: log.orderReference ?? '—',
      amount: log.amount,
      currency: log.currency ?? 'UAH',
      clientEmail: log.clientEmail,
      productLabel: log.kind === 'connector' ? 'Конектор' : log.kind,
      reason: log.error ?? 'Callback підтвердив оплату, але замовлення з таким orderReference немає в базі',
      paidAt: log.createdAt,
    });
  }

  // Один дайджест на прохід. Помітки ставимо ЛИШЕ якщо алерт реально доставлено —
  // інакше збій пошти зам'яв би проблему назавжди.
  const alert = await alertStuckPayments(alertItems);
  const alertDelivered = alertItems.length > 0 && (alert.emailsSent > 0 || alert.telegramSent > 0);
  if (alertDelivered) {
    const now = new Date();
    if (alertedPaymentIds.length > 0) {
      await prisma.payment.updateMany({
        where: { id: { in: alertedPaymentIds } },
        data: { provisionAlertedAt: now },
      });
    }
    if (orphanCallbacks.length > 0) {
      await prisma.paymentCallbackLog.updateMany({
        where: { id: { in: orphanCallbacks.map((l) => l.id) } },
        data: { alertedAt: now },
      });
    }
  }

  return NextResponse.json({
    ok: true,
    scanned: stuck.length,
    healed,
    stillBroken,
    connector: {
      scanned: orphanConnectors.length,
      notified: connectorNotified,
      stillSilent: connectorStillSilent,
      results: connectorResults,
      stockReleased,
      buyerEmails: buyerEmailResults,
    },
    alert: {
      items: alertItems.length,
      delivered: alertDelivered,
      ...alert,
    },
    timestamp: new Date().toISOString(),
    results,
  });
}
