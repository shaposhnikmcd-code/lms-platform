/// Службові сповіщення персоналу (поза замовленнями «Поліграфії») — чисті правила, без БД і
/// без пошти: можна імпортувати в клієнт (адмінка «Менеджери» показує, куди зараз ідуть
/// сповіщення). Відправка — `notifyStaff` у `lib/staffNotifications.ts`.
///
/// Отримувачі — ті самі `KonektorManager`, що й для замовлень: головний вимикач `enabled`,
/// тема (`notifyOnGifts` / `notifyOnCatalog`) і канали (пошта / Telegram з власними вимикачами).
/// Нікого з робочим каналом — запасний шлях: лист на env (`GIFT_NOTIFY_EMAILS` /
/// `PRINT_NOTIFY_EMAILS`, через кому), а без нього — на скриньку підтримки.

export type StaffTopic = 'gifts' | 'catalog';

export const STAFF_FALLBACK_EMAIL = 'edu@uimp.com.ua';

/// Яке поле менеджера вмикає тему і з якого env брати запасні адреси.
export const STAFF_TOPICS: Record<StaffTopic, { field: 'notifyOnGifts' | 'notifyOnCatalog'; env: string; label: string }> = {
  gifts: { field: 'notifyOnGifts', env: 'GIFT_NOTIFY_EMAILS', label: 'Сертифікати' },
  catalog: { field: 'notifyOnCatalog', env: 'PRINT_NOTIFY_EMAILS', label: 'Товари без перекладу' },
};

export interface StaffRecipient {
  email: string | null;
  telegramChatId: string | null;
  enabled: boolean;
  emailEnabled: boolean;
  telegramEnabled: boolean;
  notifyOnGifts: boolean;
  notifyOnCatalog: boolean;
}

/// «a@x.ua, B@x.ua ,a@x.ua» → ['a@x.ua', 'b@x.ua']; порожньо → [скринька підтримки].
export function parseNotifyEmails(raw: string | undefined | null): string[] {
  const list = (raw || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? [...new Set(list)] : [STAFF_FALLBACK_EMAIL];
}

/// Адреси запасного шляху теми (env або скринька підтримки). Лише на сервері — env у клієнт
/// не тягнемо; адмінка отримує готовий список з API.
export function staffFallbackEmails(topic: StaffTopic, env: Record<string, string | undefined> = process.env): string[] {
  return parseNotifyEmails(env[STAFF_TOPICS[topic].env]);
}

export interface StaffDeliveryPlan {
  emails: string[];
  telegramChatIds: string[];
  /// true — жодного отримувача з темою і робочим каналом: шлемо запасним шляхом.
  fallback: boolean;
}

/// Кому і куди слати тему. `telegramAvailable` — чи налаштовано бота (без нього Telegram-канал
/// не робочий, і менеджер лише з Telegram не рахується отримувачем). Дублікати адрес і
/// chat_id прибираються. Пошта порівнюється без регістру.
export function planStaffDelivery(
  managers: StaffRecipient[],
  topic: StaffTopic,
  opts: { telegramAvailable: boolean },
): StaffDeliveryPlan {
  const field = STAFF_TOPICS[topic].field;
  const emails = new Set<string>();
  const chats = new Set<string>();
  for (const m of managers) {
    if (!m.enabled || !m[field]) continue;
    const email = m.email?.trim().toLowerCase();
    if (email && m.emailEnabled) emails.add(email);
    const chat = m.telegramChatId?.trim();
    if (chat && m.telegramEnabled && opts.telegramAvailable) chats.add(chat);
  }
  return { emails: [...emails], telegramChatIds: [...chats], fallback: emails.size === 0 && chats.size === 0 };
}
