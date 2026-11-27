/// Переклади товарів «Поліграфії» (і текстів паузи гри «Конектор») — чисті правила, без БД
/// і без пошти: можна імпортувати в клієнтські компоненти (позначка «без перекладу» в адмінці).
/// Відправка листа «товар без перекладу» — `sendMissingTranslationsEmail` у `lib/printStock.ts`.

export type TranslatableField = "title" | "description" | "pausedLabel" | "pausedNote";

/// Поля товару (рядок `PrintProduct`) або гри (`ConnectorSalesSetting` — там лише паузні).
/// Будь-яке поле може бути відсутнім — тоді воно не перевіряється.
export interface TranslatableTexts {
  titleUk?: string | null;
  titleEn?: string | null;
  titlePl?: string | null;
  descriptionUk?: string | null;
  descriptionEn?: string | null;
  descriptionPl?: string | null;
  pausedLabel?: string | null;
  pausedLabelEn?: string | null;
  pausedLabelPl?: string | null;
  pausedNote?: string | null;
  pausedNoteEn?: string | null;
  pausedNotePl?: string | null;
}

const FIELDS: Array<{ field: TranslatableField; uk: keyof TranslatableTexts; en: keyof TranslatableTexts; pl: keyof TranslatableTexts }> = [
  { field: "title", uk: "titleUk", en: "titleEn", pl: "titlePl" },
  { field: "description", uk: "descriptionUk", en: "descriptionEn", pl: "descriptionPl" },
  { field: "pausedLabel", uk: "pausedLabel", en: "pausedLabelEn", pl: "pausedLabelPl" },
  { field: "pausedNote", uk: "pausedNote", en: "pausedNoteEn", pl: "pausedNotePl" },
];

const filled = (v: string | null | undefined) => typeof v === "string" && v.trim().length > 0;

/// Яких перекладів бракує. Поле «бракує» мовою X, лише коли українське значення
/// непорожнє, а перекладу X нема (порожньо): перекладати нічого — нічого й не бракує
/// (порожній опис, незаповнені тексти паузи). Назва товару українською обовʼязкова, тож
/// для неї це те саме, що «EN/PL-назва порожня».
export function missingTranslations(p: TranslatableTexts): { en: TranslatableField[]; pl: TranslatableField[] } {
  const en: TranslatableField[] = [];
  const pl: TranslatableField[] = [];
  for (const f of FIELDS) {
    if (!filled(p[f.uk])) continue;
    if (!filled(p[f.en])) en.push(f.field);
    if (!filled(p[f.pl])) pl.push(f.field);
  }
  return { en, pl };
}

export function hasMissingTranslations(m: { en: TranslatableField[]; pl: TranslatableField[] }): boolean {
  return m.en.length > 0 || m.pl.length > 0;
}

export const TRANSLATABLE_FIELD_LABEL: Record<TranslatableField, string> = {
  title: "назва",
  description: "опис",
  pausedLabel: "текст кнопки паузи",
  pausedNote: "пояснення паузи",
};

/// «EN: назва, опис · PL: опис». Порожньо — нічого не бракує.
export function describeMissingTranslations(m: { en: TranslatableField[]; pl: TranslatableField[] }): string {
  const part = (lang: string, fields: TranslatableField[]) =>
    fields.length ? `${lang}: ${fields.map((f) => TRANSLATABLE_FIELD_LABEL[f]).join(", ")}` : null;
  return [part("EN", m.en), part("PL", m.pl)].filter(Boolean).join(" · ");
}

/// Чи збереження змінило українські тексти (саме вони — привід для листа «без перекладу»).
/// Ціна, залишок, фото, переклади — не привід. `before = null` — товар щойно створено.
export function ukTextsChanged(before: TranslatableTexts | null, after: TranslatableTexts): boolean {
  if (!before) return true;
  const norm = (v: string | null | undefined) => (v ?? "").trim();
  return FIELDS.some((f) => f.uk in after && norm(before[f.uk]) !== norm(after[f.uk]));
}

/// Чи збереження ПОГІРШИЛО повноту перекладів: після нього бракує поля/мови, якої до
/// збереження не бракувало (переклад стерли). Збереження, що переклади не чіпало чи
/// покращило, — false. `before = null` (товар щойно створено) — false: там діє `ukTextsChanged`.
export function translationsGotWorse(before: TranslatableTexts | null, after: TranslatableTexts): boolean {
  if (!before) return false;
  const b = missingTranslations(before);
  const a = missingTranslations(after);
  return a.en.some((f) => !b.en.includes(f)) || a.pl.some((f) => !b.pl.includes(f));
}

/// Кому слати службові листи «Поліграфії»: env `PRINT_NOTIFY_EMAILS` (через кому), без нього —
/// скринька підтримки. Той самий підхід, що й `GIFT_NOTIFY_EMAILS` у сертифікатах.
export const PRINT_NOTIFY_FALLBACK_EMAIL = "edu@uimp.com.ua";
export function printNotifyEmails(raw: string | undefined = process.env.PRINT_NOTIFY_EMAILS): string[] {
  const list = (raw || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? [...new Set(list)] : [PRINT_NOTIFY_FALLBACK_EMAIL];
}
