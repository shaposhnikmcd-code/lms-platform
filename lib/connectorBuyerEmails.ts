/// Листи покупцеві «Поліграфії» (гра «Конектор» + товари каталогу):
///   1) «Замовлення прийнято» — після оплати (WFP-callback, гілка connector);
///   2) «Замовлення відправлено» — коли менеджер/адмін уперше вписав або змінив номер накладної.
/// Листи менеджерам — окремо, у `lib/connectorNotifications.ts` (тут їх не чіпаємо).
/// Відправка лише через `sendEmail` (гард передпроду/localhost діє сам).
///
/// Лист «прийнято» — рівно один раз: `ConnectorOrder.buyerEmailSentAt` ставиться атомарним
/// claim-ом ДО відправки (`sendOrderPaidEmailOnce`), при збої — знімається. Callback шле одразу;
/// що не пішло — добирає нічний `reconcile-payments` (`paidEmailRetryDecision`).
import prisma from '@/lib/prisma';
import { sendEmail, esc } from '@/lib/mailer';
import { describeOrderItems, type OrderItemLike } from '@/lib/printOrderItems';

const SUPPORT_EMAIL = 'edu@uimp.com.ua';

/// Мінімум полів замовлення, потрібних листам (сумісний з рядком `ConnectorOrder` + `items`).
export interface BuyerEmailOrder {
  email: string;
  fullName: string;
  city: string;
  postOffice: string;
  orderReference: string;
  amount: number;
  paymentStatus: string;
  source?: string | null;
  trackingNumber?: string | null;
  items?: OrderItemLike[] | null;
}

/// `skipped` + `reason`: `'not_eligible'` — лист цьому замовленню не належить (не оплачене,
/// зовнішній продаж, без пошти); `'mailer_guard'` — гард середовища (pre/localhost чи без
/// ключа Resend) свідомо не відправив.
export type BuyerEmailResult = {
  sent: boolean;
  skipped?: boolean;
  reason?: 'not_eligible' | 'mailer_guard';
  error?: string;
};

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

/// Склад замовлення списком (одна позиція — один рядок). Без позицій = «Гра «Конектор»».
function itemsHtml(order: BuyerEmailOrder): string {
  const items = order.items && order.items.length > 0 ? order.items : null;
  if (!items) {
    return `<ul style="margin:8px 0 16px;padding-left:20px"><li>${esc(describeOrderItems(null))}</li></ul>`;
  }
  return `<ul style="margin:8px 0 16px;padding-left:20px">${items
    .map((i) => `<li>${esc(describeOrderItems([i]))}</li>`)
    .join('')}</ul>`;
}

function deliveryHtml(order: BuyerEmailOrder): string {
  return `<p style="margin:8px 0 16px"><strong>Доставка:</strong> ${esc(order.city)}, ${esc(order.postOffice)}</p>`;
}

export function novaPoshtaTrackingUrl(trackingNumber: string): string {
  return `https://novaposhta.ua/tracking/?cargo_number=${encodeURIComponent(trackingNumber)}`;
}

export function buildOrderPaidEmail(order: BuyerEmailOrder): { subject: string; html: string } {
  const body = `
    <p>Вітаємо, ${esc(order.fullName)}! Дякуємо за замовлення — оплату отримано, замовлення прийнято.</p>
    <p style="margin:8px 0"><strong>Номер замовлення:</strong> ${esc(order.orderReference)}</p>
    <p style="margin:8px 0 0"><strong>Склад замовлення:</strong></p>
    ${itemsHtml(order)}
    <p style="margin:8px 0 16px"><strong>Сума, сплачена онлайн:</strong> ${esc(String(order.amount))} ₴</p>
    ${deliveryHtml(order)}
    <p style="margin:8px 0 16px">Доставку ви оплачуєте при отриманні за тарифом перевізника — онлайн вона не входить у суму.</p>
    <p><strong>Що далі:</strong> ми надішлемо вам номер накладної окремим листом, щойно відправимо замовлення.</p>
    <p style="color:#57534e">Якщо є питання — просто відповідайте на цей лист або пишіть на <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>`;
  return { subject: `Замовлення ${order.orderReference} прийнято`, html: emailShell('Дякуємо, замовлення прийнято', body) };
}

export function buildOrderTrackingEmail(order: BuyerEmailOrder, trackingNumber: string): { subject: string; html: string } {
  const body = `
    <p>${esc(order.fullName)}, ваше замовлення відправлено Новою Поштою.</p>
    <p style="margin:18px 0 4px;color:#57534e;font-size:13px">Номер накладної</p>
    <p style="margin:0 0 8px;font-size:28px;font-weight:700;letter-spacing:1px;color:#12281F">${esc(trackingNumber)}</p>
    ${button(novaPoshtaTrackingUrl(trackingNumber), 'Відстежити посилку')}
    <p style="margin:8px 0 0"><strong>Склад замовлення:</strong></p>
    ${itemsHtml(order)}
    ${deliveryHtml(order)}
    <p style="margin:8px 0 16px">Доставку оплачуєте при отриманні за тарифом перевізника.</p>
    <p style="color:#57534e">Питання — на <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>`;
  return { subject: `Замовлення ${order.orderReference} відправлено — накладна ${trackingNumber}`, html: emailShell('Ваше замовлення відправлено', body) };
}

/// Лист «прийнято» — лише оплаченим замовленням власного сайту; зовнішні продажі
/// (інший сайт, `source != UIMP`) покупець робив не в нас.
export function shouldSendPaidEmail(order: Pick<BuyerEmailOrder, 'paymentStatus' | 'source' | 'email'>): boolean {
  return order.paymentStatus === 'PAID' && (!order.source || order.source === 'UIMP') && !!order.email?.trim();
}

/// Лист з накладною: номер встановлено вперше або змінено на інший; те саме значення,
/// очищення поля й неоплачені замовлення — без листа.
export function shouldSendTrackingEmail(args: {
  prevTracking: string | null | undefined;
  nextTracking: string | null | undefined;
  paymentStatus: string;
  source?: string | null;
  email?: string | null;
}): boolean {
  const next = (args.nextTracking ?? '').trim();
  const prev = (args.prevTracking ?? '').trim();
  if (!next || next === prev) return false;
  if (args.paymentStatus !== 'PAID') return false;
  if (args.source && args.source !== 'UIMP') return false;
  return !!args.email?.trim();
}

async function deliver(to: string, mail: { subject: string; html: string }): Promise<BuyerEmailResult> {
  try {
    const r = await sendEmail({ to, subject: mail.subject, html: mail.html, replyTo: SUPPORT_EMAIL });
    if (!r.ok) return { sent: false, error: r.error || 'send_failed' };
    if (r.skipped) return { sent: false, skipped: true, reason: 'mailer_guard' };
    return { sent: true };
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : 'send_failed' };
  }
}

export async function sendConnectorOrderPaidEmail(order: BuyerEmailOrder): Promise<BuyerEmailResult> {
  if (!shouldSendPaidEmail(order)) return { sent: false, skipped: true, reason: 'not_eligible' };
  return deliver(order.email.trim(), buildOrderPaidEmail(order));
}

export async function sendConnectorTrackingEmail(order: BuyerEmailOrder, trackingNumber?: string): Promise<BuyerEmailResult> {
  const number = (trackingNumber ?? order.trackingNumber ?? '').trim();
  if (!number || order.paymentStatus !== 'PAID' || !order.email?.trim()) return { sent: false, skipped: true, reason: 'not_eligible' };
  return deliver(order.email.trim(), buildOrderTrackingEmail(order, number));
}

// ─────────────────────────────────────────────────────────────────────────────
// «Замовлення прийнято» — рівно один раз, з добором нічним cron-ом
// ─────────────────────────────────────────────────────────────────────────────

/// Позначка в `managerNote`, яку WFP-callback ставить при розбіжності суми («НЕ відправляти
/// до зʼясування»). Такому замовленню лист «прийнято» не йде — ні з callback-а, ні з cron-а.
export const CONNECTOR_AMOUNT_MISMATCH_NOTE_MARKER = 'РОЗБІЖНІСТЬ СУМИ';

/// Нижня межа добору: cron НЕ шле лист замовленням, оплаченим раніше. Чому: колонку
/// `buyerEmailSentAt` додано 27.11.2026 — у всіх старіших замовлень вона NULL, хоча лист їм
/// або вже пішов з callback-а (листи є з 26.11), або тоді ще не існував; без межі cron
/// розіслав би «прийнято» заднім числом. Проміжок між цією датою і викатом прикриває
/// журнал callback-ів (`sentPerCallbackLog`): старий код писав туди `connector:buyer_email_*`.
export const PAID_EMAIL_RETRY_SINCE = new Date('2026-11-27T00:00:00Z');
/// Скільки днів після оплати cron ще добирає лист (пізніше «прийнято» вже недоречний).
export const PAID_EMAIL_RETRY_DAYS = 7;

export function paidEmailRetryWindowStart(now: Date): Date {
  const weekAgo = new Date(now.getTime() - PAID_EMAIL_RETRY_DAYS * 24 * 60 * 60 * 1000);
  return weekAgo > PAID_EMAIL_RETRY_SINCE ? weekAgo : PAID_EMAIL_RETRY_SINCE;
}

/// Callback уже залишив слід про лист у журналі (`PaymentCallbackLog.actionsTaken`): пішов
/// або свідомо пропущений. Так писав і код до появи `buyerEmailSentAt`.
export function callbackLogSaysPaidEmailHandled(actionsTaken: string | null | undefined): boolean {
  const a = actionsTaken ?? '';
  return a.includes('connector:buyer_email_sent') || a.includes('connector:buyer_email_skipped');
}

/// Рішення нічного cron-а щодо листа «прийнято» для одного замовлення:
///   `'send'`      — лист не пішов, шлемо (через claim);
///   `'mark_sent'` — за журналом callback-а лист уже пішов до появи колонки: лише позначка;
///   `'skip'`      — не чіпати (не оплачене / не наш сайт / без пошти / уже позначено /
///                   поза вікном / розбіжність суми).
export function paidEmailRetryDecision(
  order: {
    paymentStatus: string;
    source?: string | null;
    email?: string | null;
    paidAt: Date | null;
    buyerEmailSentAt: Date | null;
    managerNote?: string | null;
  },
  ctx: { now: Date; amountMismatch: boolean; sentPerCallbackLog: boolean },
): 'send' | 'mark_sent' | 'skip' {
  if (order.buyerEmailSentAt) return 'skip';
  if (!shouldSendPaidEmail({ paymentStatus: order.paymentStatus, source: order.source, email: order.email ?? '' })) return 'skip';
  if (!order.paidAt || order.paidAt < paidEmailRetryWindowStart(ctx.now) || order.paidAt > ctx.now) return 'skip';
  if (ctx.amountMismatch || (order.managerNote ?? '').includes(CONNECTOR_AMOUNT_MISMATCH_NOTE_MARKER)) return 'skip';
  if (ctx.sentPerCallbackLog) return 'mark_sent';
  return 'send';
}

export type PaidEmailOnceResult = 'sent' | 'skipped_guard' | 'failed' | 'claimed_elsewhere' | 'not_eligible';

/// Лист «прийнято» рівно один раз — для callback-а і cron-а. Claim: `buyerEmailSentAt` з NULL
/// на «зараз» (updateMany WHERE NULL — переможець лише один), потім відправка. Відправка впала —
/// позначку знято, cron спробує наступної ночі. Гард середовища (`skipped`) рахується як
/// «надіслано» — інакше cron на pre крутив би це замовлення щоночі; у журнал іде чесне
/// `skipped_guard`. Не кидає.
export async function sendOrderPaidEmailOnce(orderId: string): Promise<PaidEmailOnceResult> {
  try {
    const order = await prisma.connectorOrder.findUnique({
      where: { id: orderId },
      include: { items: { select: { productId: true, title: true, quantity: true } } },
    });
    if (!order || !shouldSendPaidEmail(order)) return 'not_eligible';
    const claim = await prisma.connectorOrder.updateMany({
      where: { id: orderId, buyerEmailSentAt: null },
      data: { buyerEmailSentAt: new Date() },
    });
    if (claim.count === 0) return 'claimed_elsewhere';
    const r = await sendConnectorOrderPaidEmail(order);
    if (r.sent) return 'sent';
    if (r.skipped && r.reason === 'mailer_guard') return 'skipped_guard';
    console.error('[buyerEmails] order paid email failed:', order.orderReference, r.error ?? r.reason);
    await prisma.connectorOrder
      .updateMany({ where: { id: orderId }, data: { buyerEmailSentAt: null } })
      .catch((e) => console.error('[buyerEmails] claim release failed:', order.orderReference, e));
    return 'failed';
  } catch (e) {
    console.error('[buyerEmails] sendOrderPaidEmailOnce failed:', orderId, e);
    return 'failed';
  }
}
