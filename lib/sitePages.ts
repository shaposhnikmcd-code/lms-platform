/// Які сторінки сайту сховано адміном. Читає БД — у клієнт лише `import type`.
/// Правила й перелік сторінок — `lib/sitePagesRules.ts`.

import { unstable_cache } from 'next/cache';
import prisma from '@/lib/prisma';
import { SITE_PAGES, SITE_PAGES_CACHE_TAG, type SitePageKey } from '@/lib/sitePagesRules';

/// Стан усіх перемикачів без кешу (для адмінки). Рядка в БД нема = сторінку видно.
export async function readSitePagesState(): Promise<Record<SitePageKey, boolean>> {
  const rows = await prisma.appSetting.findMany({ where: { key: { in: SITE_PAGES.map((p) => p.settingKey) } } });
  const state = {} as Record<SitePageKey, boolean>;
  for (const p of SITE_PAGES) {
    const row = rows.find((r) => r.key === p.settingKey);
    state[p.key] = row ? row.value !== 0 : true;
  }
  return state;
}

/// Шляхи схованих сторінок — для меню, самих сторінок і sitemap.
/// Кеш із тегом: layout лишається статичним (ISR не ламається), а перемикання в
/// адмінці скидає тег і сторінки перезбираються. Збій БД = нічого не сховано
/// (fail-open, як у ціни й продажу Конектора).
const cachedHiddenPaths = unstable_cache(
  async (): Promise<string[]> => {
    const state = await readSitePagesState();
    return SITE_PAGES.filter((p) => !state[p.key]).map((p) => p.path);
  },
  ['site-pages-hidden'],
  { tags: [SITE_PAGES_CACHE_TAG], revalidate: 300 },
);

export async function getHiddenSitePaths(): Promise<string[]> {
  try {
    return await cachedHiddenPaths();
  } catch (e) {
    console.error('[sitePages] read failed, показую всі сторінки:', e);
    return [];
  }
}

export async function isSitePageHidden(key: SitePageKey): Promise<boolean> {
  const def = SITE_PAGES.find((p) => p.key === key)!;
  return (await getHiddenSitePaths()).includes(def.path);
}
