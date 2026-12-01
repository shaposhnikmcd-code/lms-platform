import { NextRequest, NextResponse, after } from 'next/server';
import { isAdmin, getAdminActor } from '@/lib/adminAuth';
import {
  CONNECTOR_SALES_SINGLETON_ID,
  getConnectorSalesState,
  setConnectorSalesState,
  setConnectorStock,
  CONNECTOR_PAUSED_LABEL_MAX,
  CONNECTOR_PAUSED_NOTE_MAX,
  CONNECTOR_SALES_LOCALES,
  type ConnectorSalesInput,
} from '@/lib/connectorSales';
import { revalidateLocalized } from '@/lib/revalidatePaths';
import prisma from '@/lib/prisma';
import { CONNECTOR_ITEM_KEY, CONNECTOR_ITEM_TITLE } from '@/lib/printOrderItems';
import {
  PRINT_STOCK_MAX,
  parseAdminStock,
  queueBackInStockAfterSave,
  sendMissingTranslationsEmail,
  waitingCount,
} from '@/lib/printStock';

/// Розсилка «знову в наявності» і лист «без перекладу» йдуть після відповіді (`after`).
export const maxDuration = 60;

/// GET — поточний стан продажу гри «Конектор».
/// POST — body `{ paused: boolean, texts: { uk|en|pl: { label?: string, note?: string } } }`:
///   зупинити/відновити продаж і задати текст кнопки й пояснення на кожну мову. Лише ADMIN.
///   Необовʼязкове `stock` — «В наявності, шт.» (ціле 0…100000 або null/'' — не вести).
///   Лише `{ stock }` без `paused` — змінити тільки залишок, стан продажу й тексти не чіпати.
/// Відповідь: `{ sales, waiting, backInStockQueued? }` — `waiting`: скільки людей чекає листа
/// «знову в наявності»; якщо гра перейшла в «можна купити» (піднято залишок з 0 або знято
/// паузу при залишку null/>0), а на неї чекають, — їм іде лист (`backInStockTrigger`).
/// Змінено українські текст кнопки / пояснення паузи, а EN/PL порожні — лист «товар без
/// перекладу» (`notifyStaff`, тема 'catalog'; нікого з темою — `PRINT_NOTIFY_EMAILS` / edu@).

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const [sales, waiting] = await Promise.all([getConnectorSalesState(), waitingCount(CONNECTOR_ITEM_KEY)]);
  return NextResponse.json({ sales, waiting });
}

function cleanText(raw: unknown, max: number): string | null | 'invalid' {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') return 'invalid';
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > max) return 'invalid';
  return t;
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const hasStock = Object.prototype.hasOwnProperty.call(body, 'stock');
  const stock = hasStock ? parseAdminStock(body.stock) : null;
  if (stock === 'invalid') {
    return NextResponse.json(
      { error: `В наявності — ціле число від 0 до ${PRINT_STOCK_MAX} або порожньо (не вести)` },
      { status: 400 },
    );
  }
  const actor = (await getAdminActor(req))?.email ?? null;
  // Сирий рядок ДО збереження (без підставлених дефолтів): для переходу «купити не можна →
  // можна» і для зміни українських текстів паузи. Рядка нема — продаж відкритий.
  const before = await prisma.connectorSalesSetting.findUnique({ where: { id: CONNECTOR_SALES_SINGLETON_ID } });
  const beforeAvailability = before ? { stock: before.stock, paused: before.paused } : { stock: null, paused: false };
  if (hasStock && body.paused === undefined) {
    await setConnectorStock(stock, actor);
    return respondAfterSave(beforeAvailability);
  }
  if (typeof body.paused !== 'boolean') {
    return NextResponse.json({ error: 'paused має бути boolean' }, { status: 400 });
  }
  const rawTexts = (body.texts && typeof body.texts === 'object' ? body.texts : {}) as Record<
    string,
    Record<string, unknown> | undefined
  >;
  const texts = {} as ConnectorSalesInput['texts'];
  for (const loc of CONNECTOR_SALES_LOCALES) {
    const t = rawTexts[loc] ?? {};
    const label = cleanText(t.label, CONNECTOR_PAUSED_LABEL_MAX);
    if (label === 'invalid') {
      return NextResponse.json(
        { error: `Текст кнопки (${loc.toUpperCase()}) — до ${CONNECTOR_PAUSED_LABEL_MAX} символів` },
        { status: 400 },
      );
    }
    const note = cleanText(t.note, CONNECTOR_PAUSED_NOTE_MAX);
    if (note === 'invalid') {
      return NextResponse.json(
        { error: `Пояснення (${loc.toUpperCase()}) — до ${CONNECTOR_PAUSED_NOTE_MAX} символів` },
        { status: 400 },
      );
    }
    texts[loc] = { label, note };
  }
  await setConnectorSalesState({ paused: body.paused, texts }, actor);
  if (hasStock) await setConnectorStock(stock, actor);
  after(() =>
    sendMissingTranslationsEmail({
      title: CONNECTOR_ITEM_TITLE,
      before: before ?? {},
      after: {
        pausedLabel: texts.uk.label,
        pausedLabelEn: texts.en.label,
        pausedLabelPl: texts.pl.label,
        pausedNote: texts.uk.note,
        pausedNoteEn: texts.en.note,
        pausedNotePl: texts.pl.note,
      },
    }).then(() => undefined),
  );
  return respondAfterSave(beforeAvailability);
}

async function respondAfterSave(before: { stock: number | null; paused: boolean }) {
  // Сторінки гри мають revalidate=0, але перестраховуємось для кешу маршруту.
  revalidateLocalized('/games');
  revalidateLocalized('/links/connector');
  const sales = await getConnectorSalesState();
  // Гра перейшла в «можна купити», а на неї чекають — розсилка після відповіді адміну.
  // Повернення резерву сюди не веде: розсилку запускає лише збереження в адмінці.
  const backInStockQueued = await queueBackInStockAfterSave(CONNECTOR_ITEM_KEY, before);
  const waiting = backInStockQueued > 0 ? 0 : await waitingCount(CONNECTOR_ITEM_KEY);
  return NextResponse.json({ sales, waiting, backInStockQueued });
}
