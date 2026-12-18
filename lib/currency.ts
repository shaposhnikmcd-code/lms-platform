export function getCurrency(locale: string): string {
  switch (locale) {
    case 'pl': return 'UAH';
    case 'en': return 'UAH';
    default: return 'грн';
  }
}

/**
 * Детерміноване форматування ціни у форматі uk-UA (нерозривний пробіл як роздільник тисяч).
 * Не залежить від системної локалі Node чи браузера → виключає React hydration mismatch (#418).
 */
export function formatPrice(amount: number): string {
  const [intPart, fracPart] = String(amount).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  return fracPart !== undefined ? `${grouped},${fracPart}` : grouped;
}