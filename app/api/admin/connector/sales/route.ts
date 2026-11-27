import { NextRequest, NextResponse, after } from 'next/server';
import { isAdmin, getAdminActor } from '@/lib/adminAuth';
import {
  getConnectorSalesState,
  setConnectorSalesState,
  setConnectorStock,
  CONNECTOR_PAUSED_LABEL_MAX,
  CONNECTOR_PAUSED_NOTE_MAX,
  CONNECTOR_SALES_LOCALES,
  type ConnectorSalesInput,
} from '@/lib/connectorSales';
import { revalidateLocalized } from '@/lib/revalidatePaths';
import { CONNECTOR_ITEM_KEY } from '@/lib/printOrderItems';
import { PRINT_STOCK_MAX, isStockAvailable, parseAdminStock, sendBackInStockEmails, waitingCount } from '@/lib/printStock';

/// Розсилка «знову в наявності» йде після відповіді (`after`), з паузами між листами.
export const maxDuration = 60;

/// GET — поточний стан продажу гри «Конектор».
/// POST — body `{ paused: boolean, texts: { uk|en|pl: { label?: string, note?: string } } }`:
///   зупинити/відновити продаж і задати текст кнопки й пояснення на кожну мову. Лише ADMIN.
///   Необовʼязкове `stock` — «В наявності, шт.» (ціле 0…100000 або null/'' — не вести).
///   Лише `{ stock }` без `paused` — змінити тільки залишок, стан продажу й тексти не чіпати.
/// Відповідь: `{ sales, waiting, backInStockQueued? }` — `waiting`: скільки людей чекає листа
/// «знову в наявності»; якщо гру знову можна купити, а на неї чекають, — їм іде лист.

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
  if (hasStock && body.paused === undefined) {
    await setConnectorStock(stock, actor);
    return respondAfterSave();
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
  return respondAfterSave();
}

async function respondAfterSave() {
  // Сторінки гри мають revalidate=0, але перестраховуємось для кешу маршруту.
  revalidateLocalized('/games');
  revalidateLocalized('/links/connector');
  const sales = await getConnectorSalesState();
  let waiting = await waitingCount(CONNECTOR_ITEM_KEY);
  let backInStockQueued = 0;
  // Гру знову можна купити, а на неї чекають — розсилка після відповіді адміну.
  // Повернення резерву сюди не веде: розсилку запускає лише збереження в адмінці.
  if (waiting > 0 && isStockAvailable(sales)) {
    backInStockQueued = waiting;
    waiting = 0;
    after(() => sendBackInStockEmails(CONNECTOR_ITEM_KEY).then(() => undefined));
  }
  return NextResponse.json({ sales, waiting, backInStockQueued });
}
