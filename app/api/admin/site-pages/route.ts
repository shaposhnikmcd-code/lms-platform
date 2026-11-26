import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import prisma from '@/lib/prisma';
import { isAdmin } from '@/lib/adminAuth';
import { readSitePagesState } from '@/lib/sitePages';
import { SITE_PAGES, SITE_PAGES_CACHE_TAG } from '@/lib/sitePagesRules';

/// Перемикачі «Сторінки сайту» на головній адмінки (лише ADMIN).
///   GET                      → { pages: { news, partners, materials } }  (true = показується)
///   POST { key, visible }    → те саме після зміни

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json({ pages: await readSitePagesState() });
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const def = SITE_PAGES.find((p) => p.key === body.key);
  if (!def || typeof body.visible !== 'boolean') return NextResponse.json({ error: 'Невідома сторінка' }, { status: 400 });

  const value = body.visible ? 1 : 0;
  await prisma.appSetting.upsert({
    where: { key: def.settingKey },
    create: { key: def.settingKey, value },
    update: { value },
  });

  // Меню живе в layout кожної сторінки сайту, тому скидаємо і тег даних, і весь кеш маршрутів.
  revalidateTag(SITE_PAGES_CACHE_TAG);
  try { revalidatePath('/[locale]', 'layout'); } catch { /* маршрут ще не відвідували */ }

  return NextResponse.json({ pages: await readSitePagesState() });
}
