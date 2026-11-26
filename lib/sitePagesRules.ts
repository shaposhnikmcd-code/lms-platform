/// Сторінки сайту, які адмін може сховати (поки вони порожні) і повернути.
/// Чисті правила без БД — можна імпортувати в клієнтські компоненти.
/// Усе з БД — у `lib/sitePages.ts`.

export type SitePageKey = 'news' | 'partners' | 'materials';

export interface SitePageDef {
  key: SitePageKey;
  /// Шлях без локалі — той самий, що в меню (`components/Navbar.tsx`).
  path: string;
  /// Ключ у `AppSetting` (1 — показувати, 0 — сховати; рядка нема = показувати).
  settingKey: string;
  /// Назва в адмінці (dashboard — лише українською).
  label: string;
}

export const SITE_PAGES: SitePageDef[] = [
  { key: 'news', path: '/news', settingKey: 'sitePageNews', label: 'Події та Новини' },
  { key: 'partners', path: '/partners', settingKey: 'sitePagePartners', label: 'Партнери' },
  { key: 'materials', path: '/additional-materials', settingKey: 'sitePageMaterials', label: 'Матеріали' },
];

/// Тег кешу: скидається, коли адмін перемикає сторінку.
export const SITE_PAGES_CACHE_TAG = 'site-pages';
