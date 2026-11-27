/// Сповіщення менеджерам про замовлення гри «Конектор» — email (через Resend) + Telegram (через @connectorgame_bot).
///
/// Дві події:
///   "new"   — нова заявка створена (PENDING). Тригериться у POST /api/connector.
///   "paid"  — замовлення успішно оплачено (PAID). Тригериться у WFP callback (Approved).
/// Окремо (лише Telegram) — `notifyManagersLowStock`: залишок товару чи гри перетнув поріг.
///
/// Логіка:
///   1. Беремо всіх `KonektorManager` з `enabled = true`, які підписані на цю подію (notifyOnNew/notifyOnPaid).
///   2. Для кожного менеджера паралельно: якщо є `email` — шлемо лист; якщо є `telegramChatId` — шлемо TG-повідомлення.
///   3. Помилки одного каналу/менеджера НЕ блокують інших — кожен виклик завернутий у try/catch.
///   4. Функція `notifyManagers` НІКОЛИ не кидає — повертає підсумок. Виклик безпечно робити з API-обробників.

import prisma from '@/lib/prisma';
import { sendEmail, esc } from '@/lib/mailer';
import { sendConnectorMessage, escapeHtml, isConnectorBotConfigured } from '@/lib/telegramConnector';
import { describeOrderItems, orderHasConnector } from '@/lib/printOrderItems';
import { lowStockMessageLine, type StockCrossing } from '@/lib/printStockRules';

export type ConnectorNotificationEvent = 'new' | 'paid';

/// Чи вважати спробу нотифікації доставленою (щоб проставити `ConnectorOrder.paidNotifiedAt`
/// і не смикати recon-cron щодоби). `managersTried === 0` теж рахуємо доставкою: підписаних
/// менеджерів просто немає, повторні спроби нічого не змінять.
export function isNotificationDelivered(r: NotifyResult): boolean {
  return r.managersTried === 0 || r.emailsSent > 0 || r.telegramSent > 0;
}

export interface ConnectorOrderForNotify {
  id: string;
  orderReference: string;
  fullName: string;
  email: string;
  phone: string;
  city: string;
  postOffice: string;
  amount: number;
  gamePrice: number | null;
  shippingCost: number | null;
  callMe: boolean;
  paidAt: Date | null;
  createdAt: Date;
  /// Склад замовлення. Якщо викликач не передав — `notifyManagers` дочитає з БД сам
  /// (callback, recon-cron і зовнішні продажі передають замовлення без позицій).
  items?: Array<{ productId: string | null; title: string; unitPrice: number; quantity: number }>;
}

export interface NotifyResult {
  managersTried: number;
  emailsSent: number;
  /// Resend не сконфігуровано (dev без ключа) — лист НЕ пішов. Окремо від `emailsSent`,
  /// щоб `isNotificationDelivered` не вважав такий прогін доставкою.
  emailsSkipped: number;
  emailsFailed: number;
  telegramSent: number;
  telegramFailed: number;
}

const EVENT_LABEL: Record<ConnectorNotificationEvent, string> = {
  new: '🆕 Нова заявка на «Конектор»',
  paid: '✅ Оплачено замовлення «Конектор»',
};
/// Замовлення без гри (лише товари «Поліграфії») — заголовок без слова «Конектор»,
/// щоб менеджер не поклав у посилку гру за звичкою.
const EVENT_LABEL_PRINT: Record<ConnectorNotificationEvent, string> = {
  new: '🆕 Нова заявка — «Поліграфія»',
  paid: '✅ Оплачено замовлення — «Поліграфія»',
};
function eventTitle(event: ConnectorNotificationEvent, order: ConnectorOrderForNotify): string {
  return orderHasConnector(order.items) ? EVENT_LABEL[event] : EVENT_LABEL_PRINT[event];
}

function fmtMoney(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${value.toLocaleString('uk-UA')} ₴`;
}

function fmtDate(d: Date): string {
  return d.toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' });
}

function buildAdminLink(): string {
  const base = process.env.NEXTAUTH_URL || 'https://uimp.com.ua';
  return `${base.replace(/\/+$/, '')}/dashboard/admin/connector`;
}

/// Додаткові опції сповіщення. `warning` — червоний банер угорі листа / перший рядок
/// у Telegram + помітка в темі листа. Використовується, коли замовлення оплачене, але
/// відправляти його НЕ можна (наприклад, розбіжність суми у WFP-callback).
export interface NotifyOptions {
  warning?: string | null;
}

function buildEmailHtml(event: ConnectorNotificationEvent, order: ConnectorOrderForNotify, warning?: string | null): string {
  const title = eventTitle(event, order);
  const isPaid = event === 'paid';
  // Попередження перебиває «зелений успіх»: менеджер має одразу бачити, що це не
  // звичайне оплачене замовлення.
  const accent = warning ? '#dc2626' : (isPaid ? '#16a34a' : '#D4A017');
  const adminLink = buildAdminLink();

  const rows: Array<[string, string]> = [
    ['Замовлення', `<code>${esc(order.orderReference)}</code>`],
    ['Склад', `<strong>${esc(describeOrderItems(order.items))}</strong>`],
    ['Клієнт', esc(order.fullName)],
    ['Email', `<a href="mailto:${esc(order.email)}">${esc(order.email)}</a>`],
    ['Телефон', `<a href="tel:${esc(order.phone)}">${esc(order.phone)}</a>${order.callMe ? ' <span style="color:#b45309">📞 просив передзвонити</span>' : ''}`],
    ['Адреса', esc(`${order.city}, ${order.postOffice}`)],
    ['Оплата онлайн', `<strong>${esc(fmtMoney(order.amount))}</strong>${order.gamePrice !== null ? ` <span style="color:#78716c">(гра ${esc(fmtMoney(order.gamePrice))})</span>` : ''}`],
    ['Доставка', `при отриманні за тарифом НП${order.shippingCost ? ` <span style="color:#78716c">· орієнтовно ${esc(fmtMoney(order.shippingCost))}</span>` : ''}`],
    [isPaid ? 'Оплачено' : 'Створено', esc(fmtDate(isPaid ? (order.paidAt ?? order.createdAt) : order.createdAt))],
  ];

  const rowsHtml = rows
    .map(
      ([k, v]) => `
        <tr>
          <td style="padding:8px 12px;color:#78716c;font-size:13px;border-bottom:1px solid #f5f5f4;white-space:nowrap;vertical-align:top">${esc(k)}</td>
          <td style="padding:8px 12px;color:#1c1917;font-size:14px;border-bottom:1px solid #f5f5f4">${v}</td>
        </tr>`,
    )
    .join('');

  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fafaf9;padding:24px;color:#1c1917">
      <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e7e5e4;border-radius:12px;overflow:hidden">
        <div style="background:${accent};color:#fff;padding:18px 24px">
          <div style="font-size:18px;font-weight:600">${esc(title)}</div>
        </div>
        ${warning
          ? `<div style="background:#fef2f2;border-bottom:2px solid #dc2626;color:#991b1b;padding:16px 24px;font-size:15px;font-weight:600;line-height:1.45">${esc(warning)}</div>`
          : ''}
        <table style="width:100%;border-collapse:collapse;margin:0">
          ${rowsHtml}
        </table>
        <div style="padding:18px 24px;background:#fafaf9;border-top:1px solid #e7e5e4">
          <a href="${esc(adminLink)}" style="display:inline-block;background:${accent};color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-size:14px;font-weight:500">Відкрити в адмінці</a>
        </div>
      </div>
      <div style="text-align:center;color:#a8a29e;font-size:11px;margin-top:16px">
        UIMP · автоматичне сповіщення менеджеру
      </div>
    </div>
  `;
}

function buildTelegramText(event: ConnectorNotificationEvent, order: ConnectorOrderForNotify, warning?: string | null): string {
  const title = eventTitle(event, order);
  const isPaid = event === 'paid';
  const adminLink = buildAdminLink();

  const callMeBadge = order.callMe ? '\n📞 <i>клієнт просив передзвонити</i>' : '';
  const priceBreakdown =
    order.gamePrice !== null ? ` <i>(гра ${escapeHtml(fmtMoney(order.gamePrice))})</i>` : '';
  // Доставка в оплату не входить — покупець платить її на пошті. Орієнтир з калькулятора
  // НП показуємо окремим рядком, щоб менеджер не сплутав його з оплаченою сумою.
  const deliveryLine = `📦 доставка при отриманні${order.shippingCost ? ` <i>(орієнт. ${escapeHtml(fmtMoney(order.shippingCost))})</i>` : ''}`;

  return [
    ...(warning ? [`<b>${escapeHtml(warning)}</b>`, ''] : []),
    `<b>${escapeHtml(title)}</b>`,
    '',
    `👤 <b>${escapeHtml(order.fullName)}</b>`,
    `✉️ ${escapeHtml(order.email)}`,
    `📱 ${escapeHtml(order.phone)}${callMeBadge}`,
    `📍 ${escapeHtml(`${order.city}, ${order.postOffice}`)}`,
    `🛍 <b>${escapeHtml(describeOrderItems(order.items))}</b>`,
    `💰 <b>${escapeHtml(fmtMoney(order.amount))}</b> онлайн${priceBreakdown}`,
    deliveryLine,
    `🧾 <code>${escapeHtml(order.orderReference)}</code>`,
    `🕐 ${escapeHtml(fmtDate(isPaid ? (order.paidAt ?? order.createdAt) : order.createdAt))}`,
    '',
    `<a href="${escapeHtml(adminLink)}">Відкрити в адмінці →</a>`,
  ].join('\n');
}

/// Шле сповіщення усім підписаним менеджерам. Безпечна для виклику з критичних
/// шляхів (POST /api/connector, WFP callback) — не кидає, повертає підсумок.
export async function notifyManagers(
  event: ConnectorNotificationEvent,
  order: ConnectorOrderForNotify,
  options?: NotifyOptions,
): Promise<NotifyResult> {
  const warning = options?.warning?.trim() || null;
  if (order.items === undefined) {
    try {
      const items = await prisma.connectorOrderItem.findMany({
        where: { orderId: order.id },
        select: { productId: true, title: true, unitPrice: true, quantity: true },
      });
      order = { ...order, items };
    } catch (e) {
      // Без складу сповіщення все одно корисніше, ніж жодного.
      console.error('[connectorNotifications] items load failed:', e);
    }
  }
  const result: NotifyResult = {
    managersTried: 0,
    emailsSent: 0,
    emailsSkipped: 0,
    emailsFailed: 0,
    telegramSent: 0,
    telegramFailed: 0,
  };

  let managers: Array<{
    id: string;
    label: string;
    email: string | null;
    telegramChatId: string | null;
    emailEnabled: boolean;
    telegramEnabled: boolean;
    notifyOnNew: boolean;
    notifyOnPaid: boolean;
  }>;
  try {
    managers = await prisma.konektorManager.findMany({
      where: {
        enabled: true,
        ...(event === 'new' ? { notifyOnNew: true } : { notifyOnPaid: true }),
      },
      select: {
        id: true,
        label: true,
        email: true,
        telegramChatId: true,
        emailEnabled: true,
        telegramEnabled: true,
        notifyOnNew: true,
        notifyOnPaid: true,
      },
    });
  } catch (e) {
    console.error('❌ [connectorNotify] не вдалося отримати менеджерів:', e);
    return result;
  }

  if (managers.length === 0) return result;
  result.managersTried = managers.length;

  // При попередженні тема листа має кричати вже у списку вхідних — звичайний
  // «✅ Оплачено» там виглядав би як штатне замовлення на відправку.
  const subject = warning
    ? `⚠️ РОЗБІЖНІСТЬ СУМИ — ${order.fullName} (замовлення на ${fmtMoney(order.amount)})`
    : `${eventTitle(event, order)} — ${order.fullName} (${fmtMoney(order.amount)})`;
  const html = buildEmailHtml(event, order, warning);
  const tgText = buildTelegramText(event, order, warning);
  const tgEnabled = isConnectorBotConfigured();

  await Promise.allSettled(
    managers.flatMap((m) => {
      const tasks: Array<Promise<void>> = [];

      if (m.email && m.emailEnabled) {
        tasks.push(
          (async () => {
            try {
              const r = await sendEmail({ to: m.email!, subject, html });
              if (r.skipped) result.emailsSkipped += 1;
              else if (r.ok) result.emailsSent += 1;
              else {
                result.emailsFailed += 1;
                console.error(`❌ [connectorNotify] email→${m.email} failed:`, r.error);
              }
            } catch (e) {
              result.emailsFailed += 1;
              console.error(`❌ [connectorNotify] email→${m.email} threw:`, e);
            }
          })(),
        );
      }

      if (m.telegramChatId && m.telegramEnabled && tgEnabled) {
        tasks.push(
          (async () => {
            try {
              await sendConnectorMessage({ chatId: m.telegramChatId!, text: tgText });
              result.telegramSent += 1;
            } catch (e) {
              result.telegramFailed += 1;
              console.error(`❌ [connectorNotify] telegram→${m.telegramChatId} failed:`, e);
            }
          })(),
        );
      }

      return tasks;
    }),
  );

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Залишок «Поліграфії»: «закінчується» / «закінчився»
// ─────────────────────────────────────────────────────────────────────────────

/// Сигнал менеджерам у Telegram, коли списання (оформлення замовлення на сайті, зовнішній
/// продаж гри, повторне списання після запізнілої оплати) перетнуло поріг залишку:
/// > STOCK_FEW_MAX → ≤ STOCK_FEW_MAX («⚠️ Закінчується») або > 0 → 0 («⛔ Закінчився»).
/// Перетин визначає `stockThresholdCrossing` з результату атомарного UPDATE … RETURNING,
/// тож кожен перетин — рівно одне повідомлення без нового поля в базі. Повернення резерву
/// і ручна зміна залишку адміном сюди не ведуть.
/// Адресати — увімкнені менеджери з Telegram, підписані хоч на одну подію замовлень.
/// Канал — той самий бот, що й сповіщення про замовлення (на preview заглушений у
/// `lib/telegramConnector.ts`). НІКОЛИ не кидає.
export async function notifyManagersLowStock(
  crossings: StockCrossing[],
): Promise<{ managersTried: number; telegramSent: number; telegramFailed: number }> {
  const result = { managersTried: 0, telegramSent: 0, telegramFailed: 0 };
  if (crossings.length === 0) return result;
  try {
    if (!isConnectorBotConfigured()) {
      console.warn('[connectorNotify] low stock: бот не налаштований —', crossings.map((c) => `${c.title}:${c.kind}`).join(', '));
      return result;
    }
    const managers = await prisma.konektorManager.findMany({
      where: {
        enabled: true,
        telegramEnabled: true,
        telegramChatId: { not: null },
        OR: [{ notifyOnNew: true }, { notifyOnPaid: true }],
      },
      select: { telegramChatId: true },
    });
    result.managersTried = managers.length;
    const text = [
      ...crossings.map((c) => lowStockMessageLine(c, escapeHtml)),
      '',
      `<a href="${escapeHtml(buildAdminLink())}">Відкрити в адмінці →</a>`,
    ].join('\n');
    await Promise.allSettled(
      managers.map(async (m) => {
        try {
          await sendConnectorMessage({ chatId: m.telegramChatId!, text });
          result.telegramSent += 1;
        } catch (e) {
          result.telegramFailed += 1;
          console.error(`❌ [connectorNotify] low stock telegram→${m.telegramChatId} failed:`, e);
        }
      }),
    );
  } catch (e) {
    console.error('❌ [connectorNotify] low stock failed:', e);
  }
  return result;
}
