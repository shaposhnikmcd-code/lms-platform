/// Чисті (без БД) правила подарункових сертифікатів — їх імпортують і серверний код,
/// і клієнтські екрани (адмінка, сторінка активації). Усе, що читає БД, — у
/// `lib/giftCertificates.ts`.

export const GIFT_ORDER_PREFIX = 'gift_';

/// Сертифікат, виданий адміном вручну (не продаж): `orderReference` з цим префіксом.
/// Свідомо НЕ починається з `gift_` — WayForPay, ціна замовлення і «дякуємо» його не
/// впізнають. Грошей нема: `amount` = 0, `paidAt` = NULL, покупця нема (`buyerEmail` = '').
/// `paymentStatus` = PAID тут означає «оплата не потрібна» — щоб відмітка консультацій,
/// PDF, продовження й скасування працювали як у купленого. У грошових підсумках
/// (шапка адмінки сертифікатів, «Платежі») такі сертифікати НЕ рахуються — `isManualGift`.
export const GIFT_MANUAL_ORDER_PREFIX = 'gift-manual_';

export function isManualGift(cert: { orderReference: string }): boolean {
  return cert.orderReference.startsWith(GIFT_MANUAL_ORDER_PREFIX);
}

/// Чи продаються сертифікати на консультації на сайті (AppSetting, 1/0; рядка нема = ні).
export const GIFT_CONSULTATIONS_ON_SITE_SETTING_KEY = 'giftConsultationsOnSite';

/// Строк дії нових сертифікатів у місяцях. Адмін міняє в адмінці (AppSetting
/// `giftValidityMonths`); значення фіксується в сертифікаті в момент купівлі.
export const GIFT_VALIDITY_SETTING_KEY = 'giftValidityMonths';
export const GIFT_VALIDITY_DEFAULT_MONTHS = 2;
export const GIFT_VALIDITY_MIN_MONTHS = 1;
export const GIFT_VALIDITY_MAX_MONTHS = 36;

/// Сертифікат на консультації: варіанти «кількість + ціна» задає адмін (AppSetting
/// `giftConsultationPackages`, поле `json` = `[{ count, price }]`), покупець обирає один;
/// кількість фіксується в сертифікаті (`consultationsCount`).
export const GIFT_CONSULTATION_PACKAGES_SETTING_KEY = 'giftConsultationPackages';
/// Стара ціна єдиного сертифіката «3 консультації». Лише запасне джерело для читання,
/// коли варіантів ще не збережено, — нових записів у цей ключ не робити.
export const GIFT_CONSULTATIONS_PRICE_SETTING_KEY = 'giftConsultationsPrice';
export const GIFT_CONSULTATIONS_DEFAULT_PRICE = 2700;
/// Кількість консультацій запасного варіанта і старих сертифікатів (`consultationsCount` = NULL).
/// Для конкретного сертифіката — лише `giftConsultationsCount(cert)`.
export const GIFT_CONSULTATIONS_COUNT = 3;
export const GIFT_CONSULTATIONS_MIN_COUNT = 1;
export const GIFT_CONSULTATIONS_MAX_COUNT = 20;
export const GIFT_CONSULTATIONS_MIN_PRICE = 1;
export const GIFT_CONSULTATIONS_MAX_PRICE = 1_000_000;
export const GIFT_CONSULTATIONS_MAX_PACKAGES = 6;

export interface GiftConsultationPackage {
  count: number;
  price: number;
}

/// Розбір і перевірка варіантів — і для збереження з адмінки (сервер і форма), і для
/// читання налаштування. Повертає варіанти, відсортовані за кількістю.
export function validateConsultationPackages(
  raw: unknown,
): { ok: true; packages: GiftConsultationPackage[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'Додайте хоча б один варіант' };
  if (raw.length > GIFT_CONSULTATIONS_MAX_PACKAGES) return { ok: false, error: `Не більше ${GIFT_CONSULTATIONS_MAX_PACKAGES} варіантів` };
  const packages: GiftConsultationPackage[] = [];
  for (const item of raw) {
    const count = (item as { count?: unknown } | null)?.count;
    const price = (item as { price?: unknown } | null)?.price;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < GIFT_CONSULTATIONS_MIN_COUNT || count > GIFT_CONSULTATIONS_MAX_COUNT) {
      return { ok: false, error: `Кількість консультацій — ціле число від ${GIFT_CONSULTATIONS_MIN_COUNT} до ${GIFT_CONSULTATIONS_MAX_COUNT}` };
    }
    if (typeof price !== 'number' || !Number.isInteger(price) || price < GIFT_CONSULTATIONS_MIN_PRICE || price > GIFT_CONSULTATIONS_MAX_PRICE) {
      return { ok: false, error: `Ціна — ціле число гривень від ${GIFT_CONSULTATIONS_MIN_PRICE} до ${GIFT_CONSULTATIONS_MAX_PRICE.toLocaleString('uk-UA')}` };
    }
    if (packages.some((p) => p.count === count)) return { ok: false, error: `Варіант на ${count} ${consultationsAccUk(count)} вказано двічі` };
    packages.push({ count, price });
  }
  return { ok: true, packages: packages.sort((a, b) => a.count - b.count) };
}

/// Варіанти, які бачить покупець. Некоректне, порожнє чи відсутнє налаштування → один
/// запасний варіант «3 консультації» за старою ціною (`giftConsultationsPrice` або 2700) —
/// тобто без жодних дій усе працює як до появи варіантів.
export function resolveConsultationPackages(raw: unknown, legacyPrice: number | null | undefined): GiftConsultationPackage[] {
  const parsed = validateConsultationPackages(raw);
  if (parsed.ok) return parsed.packages;
  const price =
    typeof legacyPrice === 'number' && Number.isInteger(legacyPrice) && legacyPrice >= GIFT_CONSULTATIONS_MIN_PRICE && legacyPrice <= GIFT_CONSULTATIONS_MAX_PRICE
      ? legacyPrice
      : GIFT_CONSULTATIONS_DEFAULT_PRICE;
  return [{ count: GIFT_CONSULTATIONS_COUNT, price }];
}

/// Скільки консультацій дає сертифікат. NULL (куплені до появи варіантів) = 3.
export function giftConsultationsCount(cert: { consultationsCount?: number | null }): number {
  const n = cert.consultationsCount;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : GIFT_CONSULTATIONS_COUNT;
}

/// Форми слова «консультація» після числа: [1, 2–4, 5+] — для `pluralForms` / `pluralUk`.
export const CONSULTATIONS_FORMS_UK = ['консультація', 'консультації', 'консультацій'] as const;
/// Знахідний відмінок («на 1 консультацію», «на 3 консультації», «на 5 консультацій»).
export const CONSULTATIONS_ACC_FORMS_UK = ['консультацію', 'консультації', 'консультацій'] as const;

export function consultationsAccUk(n: number): string {
  return pluralUk(n, ...CONSULTATIONS_ACC_FORMS_UK);
}

/// «3 консультації з психологом» — колонка «Вид», заголовок PDF, живий вигляд на /gift.
export function giftConsultationsLabel(n: number): string {
  return `${n} ${pluralUk(n, ...CONSULTATIONS_FORMS_UK)} з психологом`;
}

const COUNT_WORDS_FEM_UK = [
  'Одна', 'Дві', 'Три', 'Чотири', 'П’ять', 'Шість', 'Сім', 'Вісім', 'Дев’ять', 'Десять',
  'Одинадцять', 'Дванадцять', 'Тринадцять', 'Чотирнадцять', 'П’ятнадцять',
  'Шістнадцять', 'Сімнадцять', 'Вісімнадцять', 'Дев’ятнадцять', 'Двадцять',
] as const;

/// Заголовок PDF сертифіката на консультації — число СЛОВОМ («Три консультації з психологом»):
/// цифра 3 шрифтом заголовка (Cormorant, мінускульні цифри) читається як літера «з».
/// Поза 1…20 — цифрою, як `giftConsultationsLabel`.
export function giftConsultationsPdfTitle(n: number): string {
  const word = Number.isInteger(n) ? COUNT_WORDS_FEM_UK[n - 1] : undefined;
  if (!word) return giftConsultationsLabel(n);
  return `${word} ${pluralUk(n, ...CONSULTATIONS_FORMS_UK)} з психологом`;
}

/// Назва-знімок нового сертифіката (`GiftCertificate.title`): «Сертифікат на 5 консультацій з психологом».
export function giftConsultationsTitle(n: number): string {
  return `Сертифікат на ${n} ${consultationsAccUk(n)} з психологом`;
}

/// «Сертифікат дає право на N консультацій з будь-яким психологом Інституту.» — PDF і листи.
export function giftConsultationsRightLine(n: number): string {
  return `Сертифікат дає право на ${n} ${consultationsAccUk(n)} з будь-яким психологом Інституту.`;
}

/// За скільки днів до кінця строку дії нагадуємо про неактивований сертифікат.
export const GIFT_EXPIRY_REMINDER_DAYS = 14;

/// Перемикач смужки про сертифікати на головній (AppSetting, 1/0; типово увімкнено).
export const GIFT_HOME_STRIP_SETTING_KEY = 'giftHomeStrip';

/// На скільки днів наперед можна відкласти вручення отримувачу. Строк дії рахується від
/// дня оплати, тому вручення не може зʼїсти його: після листа отримувачу має лишитись
/// щонайменше стільки, скільки триває вікно нагадування. Місяць рахуємо найкоротшим (28
/// днів): 31.01 + 1 міс. = 28.02, тобто строк у днях може бути меншим за N × 30.
/// 1 міс. → 14 днів, 2 → 42, 3 і більше → 60.
export const GIFT_DELIVER_MAX_DAYS = 60;
export function giftMaxDeliverDays(validMonths: number): number {
  return Math.max(1, Math.min(GIFT_DELIVER_MAX_DAYS, validMonths * 28 - GIFT_EXPIRY_REMINDER_DAYS));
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
export function giftAdminLabel(cert: { kind: GiftKind | string; title: string; consultationsCount?: number | null }): string {
  return cert.kind === 'CONSULTATIONS' ? giftConsultationsLabel(giftConsultationsCount(cert)) : cert.title;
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

/// Підставляє число в текст сторінки: `{n}` → число, `{<ключ>}` → форма слова з `forms[ключ]`
/// для цього числа і мови (напр. `{consultations}`, `{consultationsAcc}`, `{meetings}`).
export function fillCountText(
  template: string,
  locale: string,
  n: number,
  forms: Record<string, readonly [string, string, string]>,
): string {
  let out = template.replace(/\{n\}/g, String(n));
  for (const [key, f] of Object.entries(forms)) out = out.split(`{${key}}`).join(pluralForms(locale, n, f));
  return out;
}

export function monthsWord(n: number): string {
  return pluralUk(n, 'місяць', 'місяці', 'місяців');
}

/// Родовий відмінок після «протягом»: 1 місяця · 2 місяців · 5 місяців · 21 місяця.
export function monthsGenUk(n: number): string {
  return pluralUk(n, 'місяця', 'місяців', 'місяців');
}

/// Рядок строку дії на PDF і в листах (замість старого «Дійсний до …»):
///  - курси / пакет: «Активуйте сертифікат до ДД.ММ.РРРР — протягом N місяців після придбання»;
///  - консультації: «Усі консультації потрібно використати до ДД.ММ.РРРР — протягом N місяців»
///    (одна консультація — «Консультацію потрібно використати …»).
/// Дата і N — із самого сертифіката. Строку ще нема (не оплачено) → ''.
export function giftValidityLine(cert: {
  kind: GiftKind | string;
  expiresAt: Date | string | null;
  validMonths: number;
  consultationsCount?: number | null;
}): string {
  if (!cert.expiresAt) return '';
  const date = formatGiftDate(cert.expiresAt);
  const span = `протягом ${cert.validMonths} ${monthsGenUk(cert.validMonths)}`;
  if (cert.kind === 'CONSULTATIONS') {
    const lead = giftConsultationsCount(cert) === 1 ? 'Консультацію потрібно використати' : 'Усі консультації потрібно використати';
    return `${lead} до ${date} — ${span}`;
  }
  return `Активуйте сертифікат до ${date} — ${span} після придбання`;
}

export function formatGiftDate(d: Date | string | null | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Kyiv' });
}
