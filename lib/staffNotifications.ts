/// Службові сповіщення персоналу поза замовленнями «Поліграфії»: сертифікати (тема 'gifts')
/// і «товар без перекладу» (тема 'catalog'). Кому і куди — налаштовує адміністратор у вкладці
/// «Менеджери» розділу «Поліграфія» (перемикачі «Сертифікати» / «Товари без перекладу»).
///
/// Канали — ті самі, що й у сповіщеннях про замовлення (`lib/connectorNotifications.ts`):
/// пошта через `sendEmail` (гард не-прод середовищ у `lib/mailer.ts`) і Telegram ботом
/// @connectorgame_bot через `sendConnectorMessage` (на preview заглушений у
/// `lib/telegramConnector.ts`). Нікого з темою і робочим каналом — запасний шлях: лист на
/// env (`GIFT_NOTIFY_EMAILS` / `PRINT_NOTIFY_EMAILS`) або edu@. Правила вибору — чисті
/// функції в `lib/staffNotificationRules.ts`.

import prisma from '@/lib/prisma';
import { sendEmail, type EmailAttachment, type SendEmailArgs } from '@/lib/mailer';
import { sendConnectorMessage, isConnectorBotConfigured } from '@/lib/telegramConnector';
import {
  STAFF_TOPICS,
  planStaffDelivery,
  staffFallbackEmails,
  type StaffRecipient,
  type StaffTopic,
} from '@/lib/staffNotificationRules';

export type { StaffTopic } from '@/lib/staffNotificationRules';
/// Екранування даних для `telegramText` (parse_mode=HTML) — те саме, що в сповіщеннях про замовлення.
export { escapeHtml as tgEscape } from '@/lib/telegramConnector';

export interface StaffMessage {
  subject: string;
  html: string;
  /// Короткий текст для Telegram (parse_mode=HTML — дані з БД екранувати `escapeHtml`).
  telegramText: string;
  attachments?: EmailAttachment[];
  replyTo?: string;
}

export interface StaffNotifyResult {
  /// Менеджерів, які отримали хоч одним каналом (0 при запасному шляху).
  recipients: number;
  /// Адреси, на які лист реально пішов (без пропущених гардом середовища).
  sentTo: string[];
  emailsSent: number;
  emailsSkipped: number;
  emailsFailed: number;
  telegramSent: number;
  telegramFailed: number;
  /// Лист пішов запасним шляхом (env або edu@), бо нікого з темою нема.
  fallback: boolean;
}

/// Підміна відправників і джерела менеджерів — для проб і тестів; у коді не передається.
export interface StaffNotifyDeps {
  loadManagers?: (topic: StaffTopic) => Promise<StaffRecipient[]>;
  sendEmail?: (args: SendEmailArgs) => Promise<{ ok: boolean; error?: string; skipped?: boolean }>;
  sendTelegram?: (args: { chatId: string; text: string }) => Promise<unknown>;
  telegramAvailable?: boolean;
  env?: Record<string, string | undefined>;
}

async function loadManagersFromDb(topic: StaffTopic): Promise<StaffRecipient[]> {
  return prisma.konektorManager.findMany({
    where: { enabled: true, [STAFF_TOPICS[topic].field]: true },
    select: {
      email: true,
      telegramChatId: true,
      enabled: true,
      emailEnabled: true,
      telegramEnabled: true,
      notifyOnGifts: true,
      notifyOnCatalog: true,
    },
  });
}

/// Шле службове сповіщення теми всім, хто її ввімкнув, їхніми каналами; нікого — запасним
/// шляхом. НІКОЛИ не кидає (виклики — з callback-ів і обробників адмінки), повертає підсумок.
export async function notifyStaff(topic: StaffTopic, msg: StaffMessage, deps: StaffNotifyDeps = {}): Promise<StaffNotifyResult> {
  const result: StaffNotifyResult = {
    recipients: 0,
    sentTo: [],
    emailsSent: 0,
    emailsSkipped: 0,
    emailsFailed: 0,
    telegramSent: 0,
    telegramFailed: 0,
    fallback: false,
  };
  const send = deps.sendEmail ?? sendEmail;
  const sendTg = deps.sendTelegram ?? sendConnectorMessage;

  let managers: StaffRecipient[] = [];
  try {
    managers = await (deps.loadManagers ?? loadManagersFromDb)(topic);
  } catch (e) {
    // База недоступна — краще запасний лист, ніж тиша.
    console.error(`❌ [staffNotify] ${topic}: не вдалося отримати менеджерів:`, e);
  }

  const telegramAvailable = deps.telegramAvailable ?? isConnectorBotConfigured();
  const plan = planStaffDelivery(managers, topic, { telegramAvailable });
  const emails = plan.fallback ? staffFallbackEmails(topic, deps.env) : plan.emails;
  result.fallback = plan.fallback;
  result.recipients = managers.filter((m) => !planStaffDelivery([m], topic, { telegramAvailable }).fallback).length;

  await Promise.allSettled([
    ...emails.map(async (to) => {
      try {
        const r = await send({ to, subject: msg.subject, html: msg.html, attachments: msg.attachments, replyTo: msg.replyTo });
        if (r.skipped) result.emailsSkipped += 1;
        else if (r.ok) {
          result.emailsSent += 1;
          result.sentTo.push(to);
        } else {
          result.emailsFailed += 1;
          console.error(`❌ [staffNotify] ${topic}: email→${to} failed:`, r.error);
        }
      } catch (e) {
        result.emailsFailed += 1;
        console.error(`❌ [staffNotify] ${topic}: email→${to} threw:`, e);
      }
    }),
    ...plan.telegramChatIds.map(async (chatId) => {
      try {
        await sendTg({ chatId, text: msg.telegramText });
        result.telegramSent += 1;
      } catch (e) {
        result.telegramFailed += 1;
        console.error(`❌ [staffNotify] ${topic}: telegram→${chatId} failed:`, e);
      }
    }),
  ]);

  if (plan.fallback) {
    console.log(`[staffNotify] ${topic}: нікого з темою — запасний шлях на ${emails.join(', ')}`);
  }
  return result;
}
