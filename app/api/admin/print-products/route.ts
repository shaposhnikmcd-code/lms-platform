import { NextRequest, NextResponse, after } from 'next/server';
import prisma from '@/lib/prisma';
import { isAdmin, getAdminActor } from '@/lib/adminAuth';
import { revalidateLocalized } from '@/lib/revalidatePaths';
import {
  PRINT_TITLE_MAX,
  PRINT_DESCRIPTION_MAX,
  PRINT_PRICE_MAX,
  PRINT_IMAGES_MAX,
  getPrintItemPricing,
} from '@/lib/printProducts';
import { CONNECTOR_PAUSED_LABEL_MAX, CONNECTOR_PAUSED_NOTE_MAX } from '@/lib/connectorSales';
import type { TranslatableTexts } from '@/lib/printTranslations';
import {
  PRINT_STOCK_MAX,
  parseAdminStock,
  queueBackInStockAfterSave,
  sendMissingTranslationsEmail,
  waitingCountsByProduct,
} from '@/lib/printStock';

/// Розсилка «знову в наявності» і лист «товар без перекладу» йдуть після відповіді (`after`).
export const maxDuration = 60;

/// Каталог «Поліграфія» в адмінці (вкладка «Товари» на /dashboard/admin/connector). Лише ADMIN.
/// GET   — усі товари (включно з прихованими).
/// POST  — створити товар.
/// PATCH — змінити товар за `id` (передаються лише поля, які міняються). Ціну — ні: вона
///         задається при створенні, а далі міняється в адмінці «Курси» (рядок товару).
/// Видалення немає свідомо: товар ховають з сайту (`active=false`), щоб історія
/// замовлень не втрачала посилання на нього.
/// `stock` — «В наявності, шт.»: ціле 0…100000 або null/'' (не вести). У списку кожен товар
/// має ще `waiting` — скільки людей чекає листа «знову в наявності».
/// Після збереження, якщо товар перейшов у «можна купити» (піднято залишок з 0 або знято
/// паузу при залишку null/>0), а на нього хтось чекає, — усім чекаючим іде лист (у відповіді
/// `backInStockQueued` = скільки; правило — `backInStockTrigger`).
/// Створення товару, зміна українських назви/опису/текстів паузи або стертий переклад, коли бракує EN/PL
/// перекладу, — сповіщення «товар без перекладу» (`notifyStaff`, тема 'catalog'; `missingTranslations`).

type Clean = string | null | 'invalid';

function text(raw: unknown, max: number, multiline = false): Clean {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') return 'invalid';
  const t = multiline
    ? raw.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    : raw.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > max) return 'invalid';
  return t;
}

/// Фото — лише з нашого Cloudinary (завантажені через /api/upload) або з /public сайту.
function cleanImages(raw: unknown): string[] | 'invalid' {
  if (!Array.isArray(raw) || raw.length > PRINT_IMAGES_MAX) return 'invalid';
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') return 'invalid';
    const u = v.trim();
    const ok = /^https:\/\/res\.cloudinary\.com\/[^\s]+$/.test(u) || /^\/[A-Za-z0-9/_.\- ]+\.(jpe?g|png|webp)$/i.test(u);
    if (!ok || u.length > 500) return 'invalid';
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

function slugify(title: string): string {
  const map: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch',
    ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia',
  };
  const s = title
    .toLowerCase()
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'tovar';
}

type Body = Record<string, unknown>;

/// Розбирає поля товару з тіла запиту. `partial` — для PATCH: відсутні поля не чіпаємо.
function parseFields(body: Body, partial: boolean): { data: Record<string, unknown> } | { error: string } {
  const data: Record<string, unknown> = {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);

  if (!partial || has('titleUk')) {
    const v = text(body.titleUk, PRINT_TITLE_MAX);
    if (v === 'invalid' || v === null) return { error: `Назва (українською) обовʼязкова, до ${PRINT_TITLE_MAX} символів` };
    data.titleUk = v;
  }
  for (const k of ['titleEn', 'titlePl'] as const) {
    if (!has(k)) continue;
    const v = text(body[k], PRINT_TITLE_MAX);
    if (v === 'invalid') return { error: `Назва — до ${PRINT_TITLE_MAX} символів` };
    data[k] = v;
  }
  if (has('descriptionUk')) {
    const v = text(body.descriptionUk, PRINT_DESCRIPTION_MAX, true);
    if (v === 'invalid') return { error: `Опис — до ${PRINT_DESCRIPTION_MAX} символів` };
    data.descriptionUk = v ?? '';
  }
  for (const k of ['descriptionEn', 'descriptionPl'] as const) {
    if (!has(k)) continue;
    const v = text(body[k], PRINT_DESCRIPTION_MAX, true);
    if (v === 'invalid') return { error: `Опис — до ${PRINT_DESCRIPTION_MAX} символів` };
    data[k] = v;
  }
  // Ціна — лише при створенні (початкова). Далі чинна ціна живе в адмінці «Курси»
  // (`CategoryPromoOverride` `print:<id>`), тож у PATCH поле `price` ігнорується: інакше
  // було б два місця, де «живе» ціна товару (стара вкладка адмінки ще може його слати).
  if (!partial) {
    const p = body.price;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > PRINT_PRICE_MAX) {
      return { error: `Ціна — ціле число від 1 до ${PRINT_PRICE_MAX} ₴` };
    }
    data.price = p;
  }
  if (has('images')) {
    const imgs = cleanImages(body.images);
    if (imgs === 'invalid') return { error: `Фото — до ${PRINT_IMAGES_MAX} штук, завантажені через адмінку` };
    data.images = imgs;
  }
  for (const k of ['active', 'paused'] as const) {
    if (!has(k)) continue;
    if (typeof body[k] !== 'boolean') return { error: `${k} має бути boolean` };
    data[k] = body[k];
  }
  for (const k of ['pausedLabel', 'pausedLabelEn', 'pausedLabelPl'] as const) {
    if (!has(k)) continue;
    const v = text(body[k], CONNECTOR_PAUSED_LABEL_MAX);
    if (v === 'invalid') return { error: `Текст замість кнопки — до ${CONNECTOR_PAUSED_LABEL_MAX} символів` };
    data[k] = v;
  }
  for (const k of ['pausedNote', 'pausedNoteEn', 'pausedNotePl'] as const) {
    if (!has(k)) continue;
    const v = text(body[k], CONNECTOR_PAUSED_NOTE_MAX);
    if (v === 'invalid') return { error: `Пояснення — до ${CONNECTOR_PAUSED_NOTE_MAX} символів` };
    data[k] = v;
  }
  if (has('stock')) {
    const v = parseAdminStock(body.stock);
    if (v === 'invalid') return { error: `В наявності — ціле число від 0 до ${PRINT_STOCK_MAX} або порожньо (не вести)` };
    data.stock = v;
  }
  if (has('sortOrder')) {
    const n = body.sortOrder;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100000) return { error: 'Порядок — ціле число' };
    data.sortOrder = n;
  }
  return { data };
}

async function listProducts() {
  const [rows, waiting] = await Promise.all([
    prisma.printProduct.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    waitingCountsByProduct(),
  ]);
  // `price` у відповіді — ЧИННА ціна (та, що на сайті й в оплаті), `initialPrice` — початкова.
  const pricing = await getPrintItemPricing({ products: rows });
  return rows.map((r) => ({
    ...r,
    price: pricing.get(r.id)?.price ?? r.price,
    initialPrice: r.price,
    waiting: waiting[r.id] ?? 0,
  }));
}

/// Лист «товар без перекладу» після відповіді адміну. Збій листа збереження не ламає.
function queueTranslationsEmail(before: TranslatableTexts | null, saved: TranslatableTexts & { titleUk: string }) {
  after(() => sendMissingTranslationsEmail({ title: saved.titleUk, before, after: saved }).then(() => undefined));
}

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json({ products: await listProducts() });
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Body;
  const parsed = parseFields(body, false);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const actor = (await getAdminActor(req))?.email ?? null;
  const base = slugify(String(parsed.data.titleUk));
  let slug = base;
  for (let i = 2; await prisma.printProduct.findUnique({ where: { slug }, select: { id: true } }); i++) {
    slug = `${base}-${i}`;
  }
  const last = await prisma.printProduct.aggregate({ _max: { sortOrder: true } });
  const created = await prisma.printProduct.create({
    data: {
      ...(parsed.data as { titleUk: string; price: number }),
      slug,
      sortOrder: (last._max.sortOrder ?? 0) + 10,
      updatedBy: actor,
    },
  });
  revalidateLocalized('/games');
  queueTranslationsEmail(null, created);
  return NextResponse.json({ products: await listProducts() });
}

export async function PATCH(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Body;
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return NextResponse.json({ error: 'id обовʼязковий' }, { status: 400 });
  const parsed = parseFields(body, true);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  // Стан ДО збереження: для переходу «купити не можна → можна» і для зміни українських текстів.
  const before = await prisma.printProduct.findUnique({ where: { id } });
  if (!before) return NextResponse.json({ error: 'Товар не знайдено' }, { status: 404 });

  const actor = (await getAdminActor(req))?.email ?? null;
  const saved = await prisma.printProduct.update({ where: { id }, data: { ...parsed.data, updatedBy: actor } });
  revalidateLocalized('/games');
  queueTranslationsEmail(before, saved);
  const backInStockQueued = await queueBackInStockAfterSave(id, before);
  return NextResponse.json({ products: await listProducts(), backInStockQueued });
}
