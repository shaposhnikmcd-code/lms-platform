import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/ratelimit';
import { CONNECTOR_ITEM_KEY } from '@/lib/printOrderItems';
import { isStockAvailable, stockTarget, subscribeStockNotify } from '@/lib/printStock';

/// «Повідомити, коли зʼявиться» на /games. Публічний.
/// POST `{ productId: 'connector' | <id товару>, email, locale: 'uk'|'en'|'pl' }`.
///   200 `{ success: true }` — пошту записано (повтор тієї ж пошти — теж 200, без дубля;
///       відповідь не каже, чи пошта вже була).
///   400 `{ success: false, error: 'invalid_email' | 'invalid_product' }`.
///   404 `{ success: false, error: 'product_not_found' }`.
///   409 `{ success: false, error: 'in_stock', stock: number | null }` — товар зараз можна
///       купити (`isStockAvailable`): підписка приймається, лише коли купити НЕ можна —
///       залишок 0 АБО продаж зупинено (пауза), для гри так само.
///   429 — ліміт запитів (`printStockNotify`).

const EMAIL_MAX = 254;

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit(req, 'printStockNotify');
  if (!rl.ok) return rl.response!;

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ success: false, error: 'invalid_email' }, { status: 400 });
    }
    const productKey = typeof body.productId === 'string' ? body.productId.trim() : '';
    if (!productKey || productKey.length > 64) {
      return NextResponse.json({ success: false, error: 'invalid_product' }, { status: 400 });
    }
    const locale = typeof body.locale === 'string' ? body.locale : 'uk';

    const target = await stockTarget(productKey);
    if (!target || (productKey !== CONNECTOR_ITEM_KEY && !target.active)) {
      return NextResponse.json({ success: false, error: 'product_not_found' }, { status: 404 });
    }
    if (isStockAvailable(target)) {
      return NextResponse.json({ success: false, error: 'in_stock', stock: target.stock }, { status: 409 });
    }

    await subscribeStockNotify({ productKey, email, locale });
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error('[print-stock/notify] failed:', e);
    return NextResponse.json({ success: false, error: 'server_error' }, { status: 500 });
  }
}
