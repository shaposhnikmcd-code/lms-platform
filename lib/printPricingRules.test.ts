/// Юніт-тести чистих правил ціни замовлення «Поліграфії» (`lib/printPricingRules.ts`):
/// чинна ціна, промокоди позицій із вікном дії, сума замовлення, адмін-тест.
/// Запуск: `node --import tsx --test lib/printPricingRules.test.ts`.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONNECTOR_PRICE_KEY,
  matchPromo,
  priceCategoryForKey,
  priceOrderLines,
  printPriceCategory,
  printProductIdFromCategory,
  promoPricesForItems,
  resolveItemPricing,
  type ItemPricing,
  type OrderLineInput,
  type PriceRow,
} from './printPricingRules';

const NOW = new Date('2026-12-01T12:00:00Z');
const BEFORE = new Date('2026-11-01T00:00:00Z');
const AFTER = new Date('2027-01-01T00:00:00Z');

function row(p: Partial<PriceRow>): PriceRow {
  return {
    price: null, oldPrice: null,
    promo1Code: null, promo1Price: null, promo1StartsAt: null, promo1ExpiresAt: null,
    promo2Code: null, promo2Price: null, promo2StartsAt: null, promo2ExpiresAt: null,
    ...p,
  };
}

const game = (r: Partial<PriceRow> = {}): OrderLineInput => ({
  key: CONNECTOR_PRICE_KEY, productId: null, title: 'Гра «Конектор»', quantity: 1, pricing: resolveItemPricing(1099, row(r)),
});
const stickers = (quantity: number, r: Partial<PriceRow> = {}): OrderLineInput => ({
  key: 'stk1', productId: 'stk1', title: 'Наліпки', quantity, pricing: resolveItemPricing(150, row(r)),
});

test('категорії: гра, товар, розбір назад', () => {
  assert.equal(priceCategoryForKey('connector'), 'connector');
  assert.equal(priceCategoryForKey('abc123'), 'print:abc123');
  assert.equal(printPriceCategory('abc123'), 'print:abc123');
  assert.equal(printProductIdFromCategory('print:abc123'), 'abc123');
  assert.equal(printProductIdFromCategory('connector'), null);
  assert.equal(printProductIdFromCategory('print:'), null);
  assert.equal(printProductIdFromCategory('print:a b'), null);
});

test('чинна ціна: запис цін перекриває запасну; без запису — запасна', () => {
  assert.equal(resolveItemPricing(150, null).price, 150);
  assert.equal(resolveItemPricing(150, row({})).price, 150);
  assert.equal(resolveItemPricing(150, row({ price: 120, oldPrice: 180 })).price, 120);
  assert.equal(resolveItemPricing(150, row({ oldPrice: 180 })).oldPrice, 180);
  // неповна пара «код + ціна» промокодом не вважається
  assert.equal(resolveItemPricing(150, row({ promo1Code: 'X' })).promos.length, 0);
});

test('без промокоду: сума = Σ ціна × кількість', () => {
  const r = priceOrderLines({ lines: [game(), stickers(2)], staff: false, now: NOW });
  assert.equal(r.amount, 1099 + 2 * 150);
  assert.equal(r.promoMatched, false);
  assert.deepEqual(r.lines.map((l) => l.unitPrice), [1099, 150]);
});

test('промокод гри в замовленні гра + товар діє лише на гру', () => {
  const r = priceOrderLines({
    lines: [game({ promo2Code: 'GAME', promo2Price: 900 }), stickers(2)],
    promoCode: 'game',
    staff: false,
    now: NOW,
  });
  assert.deepEqual(r.lines.map((l) => [l.unitPrice, l.promoApplied]), [[900, true], [150, false]]);
  assert.equal(r.amount, 900 + 300);
});

test('промокод товару діє лише на товар', () => {
  const r = priceOrderLines({
    lines: [game({ promo2Code: 'GAME', promo2Price: 900 }), stickers(2, { promo2Code: 'STK', promo2Price: 100 })],
    promoCode: ' stk ',
    staff: false,
    now: NOW,
  });
  assert.deepEqual(r.lines.map((l) => l.unitPrice), [1099, 100]);
  assert.equal(r.amount, 1099 + 200);
});

test('кілька одиниць: 2 × промо-ціна; без коду — 2 × звичайна', () => {
  const s = stickers(2, { promo1Code: 'STK', promo1Price: 100 });
  assert.equal(priceOrderLines({ lines: [s], promoCode: 'STK', staff: false, now: NOW }).amount, 200);
  assert.equal(priceOrderLines({ lines: [s], staff: false, now: NOW }).amount, 300);
});

test('однаковий код на гру й товар — у кожної позиції своя ціна', () => {
  const r = priceOrderLines({
    lines: [game({ promo1Code: 'ALL', promo1Price: 999 }), stickers(3, { promo1Code: 'ALL', promo1Price: 120 })],
    promoCode: 'ALL',
    staff: false,
    now: NOW,
  });
  assert.equal(r.amount, 999 + 3 * 120);
});

test('вікно дії: до — не діє, під час — діє, після — не діє', () => {
  const pricing = (startsAt: Date | null, expiresAt: Date | null): ItemPricing =>
    resolveItemPricing(150, row({ promo1Code: 'STK', promo1Price: 100, promo1StartsAt: startsAt, promo1ExpiresAt: expiresAt }));
  assert.deepEqual(matchPromo(pricing(AFTER, null), 'STK', NOW), { status: 'not_started' });
  assert.deepEqual(matchPromo(pricing(BEFORE, AFTER), 'STK', NOW), { status: 'active', price: 100 });
  assert.deepEqual(matchPromo(pricing(null, BEFORE), 'STK', NOW), { status: 'expired' });
  // межа: expiresAt === now — уже не діє (як `isPromoWindowActive`)
  assert.deepEqual(matchPromo(pricing(null, NOW), 'STK', NOW), { status: 'expired' });
  const line = { ...stickers(2), pricing: pricing(AFTER, null) };
  assert.equal(priceOrderLines({ lines: [line], promoCode: 'STK', staff: false, now: NOW }).amount, 300);
});

test('невідомий код ігнорується — сума як без коду', () => {
  const r = priceOrderLines({
    lines: [game({ promo2Code: 'GAME', promo2Price: 900 }), stickers(1, { promo2Code: 'STK', promo2Price: 100 })],
    promoCode: 'NOPE',
    staff: false,
    now: NOW,
  });
  assert.equal(r.promoMatched, false);
  assert.equal(r.amount, 1099 + 150);
});

test('адмін/менеджер: 1 ₴ за одиницю; промокод позиції має пріоритет (як у гри досі)', () => {
  const r = priceOrderLines({ lines: [game(), stickers(3)], staff: true, now: NOW });
  assert.equal(r.amount, 1 + 3);
  const withPromo = priceOrderLines({
    lines: [game(), stickers(3, { promo1Code: 'STK', promo1Price: 100 })],
    promoCode: 'STK',
    staff: true,
    now: NOW,
  });
  assert.deepEqual(withPromo.lines.map((l) => l.unitPrice), [1, 100]);
});

test('промо-ціна 0 → мінімум 1 ₴', () => {
  const r = priceOrderLines({ lines: [stickers(2, { promo1Code: 'FREE', promo1Price: 0 })], promoCode: 'FREE', staff: false, now: NOW });
  assert.equal(r.amount, 2);
});

test('перевірка для форми: ціни по позиціях і причина відмови', () => {
  const map = new Map<string, ItemPricing>([
    ['connector', resolveItemPricing(1099, row({ promo2Code: 'GAME', promo2Price: 900 }))],
    ['stk1', resolveItemPricing(150, row({ promo1Code: 'STK', promo1Price: 100, promo1StartsAt: AFTER }))],
  ]);
  assert.deepEqual(promoPricesForItems(map, 'game', NOW), { prices: { connector: 900 }, reason: null });
  assert.deepEqual(promoPricesForItems(map, 'STK', NOW), { prices: {}, reason: 'not_started' });
  assert.deepEqual(promoPricesForItems(map, 'NOPE', NOW), { prices: {}, reason: 'not_found' });
  // форма і сервер рахують однаково
  const lines = [game({ promo2Code: 'GAME', promo2Price: 900 }), stickers(2)];
  const server = priceOrderLines({ lines, promoCode: 'GAME', staff: false, now: NOW });
  const { prices } = promoPricesForItems(new Map(lines.map((l) => [l.key, l.pricing])), 'GAME', NOW);
  const form = lines.reduce((s, l) => s + (prices[l.key] ?? l.pricing.price) * l.quantity, 0);
  assert.equal(form, server.amount);
});
