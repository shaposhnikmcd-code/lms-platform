/// Чисті (без БД) правила подарункових сертифікатів — їх імпортують і серверний код,
/// і клієнтські екрани (адмінка, сторінка активації). Усе, що читає БД, — у
/// `lib/giftCertificates.ts`.

export const GIFT_ORDER_PREFIX = 'gift_';

/// Строк дії нових сертифікатів у місяцях. Адмін міняє в адмінці (AppSetting
/// `giftValidityMonths`); значення фіксується в сертифікаті в момент купівлі.
export const GIFT_VALIDITY_SETTING_KEY = 'giftValidityMonths';
export const GIFT_VALIDITY_DEFAULT_MONTHS = 6;
export const GIFT_VALIDITY_MIN_MONTHS = 1;
export const GIFT_VALIDITY_MAX_MONTHS = 36;

/// Ціна сертифіката на 3 консультації (AppSetting `giftConsultationsPrice`).
export const GIFT_CONSULTATIONS_PRICE_SETTING_KEY = 'giftConsultationsPrice';
export const GIFT_CONSULTATIONS_DEFAULT_PRICE = 2700;
export const GIFT_CONSULTATIONS_COUNT = 3;
export const GIFT_CONSULTATIONS_TITLE = 'Сертифікат на 3 консультації з психологом';

/// За скільки днів до кінця строку дії нагадуємо про неактивований сертифікат.
export const GIFT_EXPIRY_REMINDER_DAYS = 14;

/// Перемикач смужки про сертифікати на головній (AppSetting, 1/0; типово увімкнено).
export const GIFT_HOME_STRIP_SETTING_KEY = 'giftHomeStrip';

/// На скільки днів наперед можна відкласти вручення отримувачу. Строк дії рахується від
/// дня оплати, тому вручення не може зʼїсти його: після листа отримувачу має лишитись
/// щонайменше стільки, скільки триває вікно нагадування.
export const GIFT_DELIVER_MAX_DAYS = 60;
export function giftMaxDeliverDays(validMonths: number): number {
  return Math.max(1, Math.min(GIFT_DELIVER_MAX_DAYS, validMonths * 30 - GIFT_EXPIRY_REMINDER_DAYS));
}

/// Сьогоднішня дата в Києві як `YYYY-MM-DD` (+ зсув у днях) — межі поля «день вручення».
export function kyivDateOffset(days = 0, now: Date = new Date()): string {
  const today = now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  const d = new Date(`${today}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const GIFT_MAX_COURSES = 10;
export const GIFT_NAME_MAX = 120;
export const GIFT_MESSAGE_MAX = 400;

export type GiftKind = 'COURSES' | 'BUNDLE' | 'CONSULTATIONS';
export type GiftStoredStatus = 'PENDING' | 'ACTIVE' | 'REDEEMED' | 'CANCELLED';
/// Те, що бачить людина. EXPIRED — це ACTIVE з `expiresAt` у минулому.
export type GiftDisplayStatus = 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'REDEEMED' | 'CANCELLED';

export function giftDisplayStatus(
  cert: { status: GiftStoredStatus | string; expiresAt: Date | string | null },
  now: Date = new Date(),
): GiftDisplayStatus {
  if (cert.status === 'ACTIVE' && cert.expiresAt && new Date(cert.expiresAt).getTime() < now.getTime()) {
    return 'EXPIRED';
  }
  return cert.status as GiftDisplayStatus;
}

export const GIFT_STATUS_LABEL: Record<GiftDisplayStatus, string> = {
  PENDING: 'Не оплачено',
  ACTIVE: 'Дійсний',
  EXPIRED: 'Строк минув',
  REDEEMED: 'Використано',
  CANCELLED: 'Скасовано',
};

export const GIFT_KIND_LABEL: Record<GiftKind, string> = {
  COURSES: 'Курси',
  BUNDLE: 'Пакет',
  CONSULTATIONS: 'Консультації',
};

/// Назва сертифіката для колонки «Вид» у «Платежах» і «Логах» адмінки (Тип = «Сертифікат»).
/// Єдине місце: обидві таблиці мають показувати однаковий напис.
export function giftAdminLabel(cert: { kind: GiftKind | string; title: string }): string {
  return cert.kind === 'CONSULTATIONS' ? `${GIFT_CONSULTATIONS_COUNT} консультації з психологом` : cert.title;
}

/// Дата закінчення: той самий день через N місяців (31.01 + 1 міс. → останній день лютого).
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/// Код без схожих символів (0/O, 1/I/L), щоб його можна було продиктувати чи набрати з PDF.
export const GIFT_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const GIFT_CODE_RE = /^UIMP-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;

/// Приводить введений код до канонічного вигляду: регістр, пробіли, пропущені дефіси.
export function normalizeGiftCode(raw: string): string | null {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = compact.startsWith('UIMP') ? compact.slice(4) : compact;
  if (body.length !== 8) return null;
  const code = `UIMP-${body.slice(0, 4)}-${body.slice(4)}`;
  return GIFT_CODE_RE.test(code) ? code : null;
}

/// Форма слова після числа: 1 курс · 2 курси · 5 курсів.
export function pluralUk(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/// Форма слова після числа для мови сайту: `forms = [1, 2–4, 5+]`.
/// uk — 1/21/31 «курс», 2–4 «курси», решта «курсів»; pl — лише 1 «kurs», 2–4 (крім 12–14)
/// «kursy», решта «kursów»; en — 1 і «всі інші».
export function pluralForms(locale: string, n: number, forms: readonly [string, string, string]): string {
  if (locale === 'en') return n === 1 ? forms[0] : forms[2];
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (locale === 'pl') {
    if (n === 1) return forms[0];
    return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? forms[1] : forms[2];
  }
  return pluralUk(n, forms[0], forms[1], forms[2]);
}

export function monthsWord(n: number): string {
  return pluralUk(n, 'місяць', 'місяці', 'місяців');
}

export function formatGiftDate(d: Date | string | null | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Kyiv' });
}
