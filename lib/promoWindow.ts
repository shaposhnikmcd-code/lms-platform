/// Вікно дії промокоду — чиста функція без БД (можна імпортувати в клієнт і в тести).
/// Єдина дефініція: `lib/paymentPricing.ts` реекспортує її, щоб старі імпорти працювали.

/// Перевіряє, чи поточний момент входить у вікно дії промокоду.
/// `null` для startsAt — активний з самого створення; `null` для expiresAt — без терміну.
export function isPromoWindowActive(
  startsAt: Date | null | undefined,
  expiresAt: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (startsAt && now.getTime() < startsAt.getTime()) return false;
  if (expiresAt && now.getTime() >= expiresAt.getTime()) return false;
  return true;
}
