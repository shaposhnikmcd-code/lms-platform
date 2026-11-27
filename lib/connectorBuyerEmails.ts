/// Листи покупцеві «Поліграфії» (гра «Конектор» + товари каталогу):
///   1) «Замовлення прийнято» — після оплати (WFP-callback, гілка connector);
///   2) «Замовлення відправлено» — коли менеджер/адмін уперше вписав або змінив номер накладної.
/// Листи менеджерам — окремо, у `lib/connectorNotifications.ts` (тут їх не чіпаємо).
/// Відправка лише через `sendEmail` (гард передпроду/localhost діє сам).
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

export type BuyerEmailResult = { sent: boolean; skipped?: boolean; error?: string };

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
    if (r.skipped) return { sent: false, skipped: true };
    return { sent: true };
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : 'send_failed' };
  }
}

export async function sendConnectorOrderPaidEmail(order: BuyerEmailOrder): Promise<BuyerEmailResult> {
  if (!shouldSendPaidEmail(order)) return { sent: false, skipped: true };
  return deliver(order.email.trim(), buildOrderPaidEmail(order));
}

export async function sendConnectorTrackingEmail(order: BuyerEmailOrder, trackingNumber?: string): Promise<BuyerEmailResult> {
  const number = (trackingNumber ?? order.trackingNumber ?? '').trim();
  if (!number || order.paymentStatus !== 'PAID' || !order.email?.trim()) return { sent: false, skipped: true };
  return deliver(order.email.trim(), buildOrderTrackingEmail(order, number));
}
