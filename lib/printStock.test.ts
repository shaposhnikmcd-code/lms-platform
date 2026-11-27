/// Юніт-тести чистих правил залишків «Поліграфії» (`lib/printStockRules.ts`):
/// скільки повертати по замовленню, валідація поля адмінки, доступність товару.
/// Запуск: `node --import tsx --test lib/printStock.test.ts`.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  stockLinesForOrder,
  stockReturnPlan,
  sortStockLines,
  parseAdminStock,
  isStockAvailable,
  stockSubscriptionPendingKey,
  PRINT_STOCK_RESERVATION_MINUTES,
  backInStockTrigger,
  stockThresholdCrossing,
  lowStockMessageLine,
  STOCK_FEW_MAX,
} from './printStockRules';

test('можна купити: пауза при будь-якому залишку — ні; залишок null — так', () => {
  assert.equal(isStockAvailable({ stock: null, paused: true }), false);
  assert.equal(isStockAvailable({ stock: 0, paused: true }), false);
  assert.equal(isStockAvailable({ stock: null, paused: false, active: true }), true);
});

test('розсилка: зняли паузу при залишку 0 — ні; при null чи >0 — так', () => {
  assert.equal(backInStockTrigger({ stock: 0, paused: true }, { stock: 0, paused: false }, 3), null);
  assert.equal(backInStockTrigger({ stock: null, paused: true }, { stock: null, paused: false }, 3), 'became_available');
  assert.equal(backInStockTrigger({ stock: 4, paused: true }, { stock: 4, paused: false }, 1), 'became_available');
});

test('розсилка: підняли залишок з 0 — так, якщо хтось чекає; під паузою — ні', () => {
  assert.equal(backInStockTrigger({ stock: 0, paused: false }, { stock: 10, paused: false }, 2), 'became_available');
  assert.equal(backInStockTrigger({ stock: 0, paused: false }, { stock: 10, paused: false }, 0), null);
  assert.equal(backInStockTrigger({ stock: 0, paused: true }, { stock: 10, paused: true }, 2), null);
  assert.equal(backInStockTrigger(null, { stock: 1, paused: false }, 1), 'became_available');
});

test('розсилка: товар і був доступний, але хтось чекає (минулий збій) — дочищаємо', () => {
  assert.equal(backInStockTrigger({ stock: 5, paused: false }, { stock: 6, paused: false }, 1), 'leftover');
  assert.equal(backInStockTrigger({ stock: 5, paused: false }, { stock: 0, paused: false }, 1), null);
});

test('поріг: >5 → ≤5 — «закінчується», без перетину — нічого', () => {
  assert.equal(STOCK_FEW_MAX, 5);
  assert.equal(stockThresholdCrossing(6, 5), 'low');
  assert.equal(stockThresholdCrossing(10, 1), 'low');
  assert.equal(stockThresholdCrossing(5, 4), null); // уже було мало
  assert.equal(stockThresholdCrossing(20, 6), null); // ще не мало
  assert.equal(stockThresholdCrossing(3, 3), null);
});

test('поріг: → 0 — «закінчився»; обидва пороги одразу — лише «закінчився»', () => {
  assert.equal(stockThresholdCrossing(1, 0), 'out');
  assert.equal(stockThresholdCrossing(4, 0), 'out');
  assert.equal(stockThresholdCrossing(7, 0), 'out');
  assert.equal(stockThresholdCrossing(0, 0), null);
});

test('поріг: залишок не ведеться (null) або зростання — нічого', () => {
  assert.equal(stockThresholdCrossing(null, null), null);
  assert.equal(stockThresholdCrossing(undefined, 3), null);
  assert.equal(stockThresholdCrossing(0, 5), null);
  assert.equal(stockThresholdCrossing(5, 6), null);
});

test('текст сигналу менеджерам', () => {
  assert.equal(
    lowStockMessageLine({ title: 'Наліпки', kind: 'low', left: 3 }),
    '⚠️ <b>Закінчується: Наліпки</b> — лишилось 3 шт.',
  );
  const out = lowStockMessageLine({ title: 'A<b>', kind: 'out', left: 0 }, (s) => s.replace(/</g, '&lt;'));
  assert.equal(
    out,
    '⛔ <b>Закінчився: A&lt;b>.</b> Продаж на сайті зупинився сам. Залишок оновлюється в адмінці → Товари.',
  );
});

test('повернення: замовлення з позиціями — по кожному товару, кількості складено', () => {
  const items = [
    { productId: null, quantity: 2 },
    { productId: 'p_b', quantity: 1 },
    { productId: 'p_a', quantity: 3 },
    { productId: 'p_b', quantity: 4 },
  ];
  const plan = stockReturnPlan(items, { connector: 5, p_a: 0, p_b: 10 });
  assert.deepEqual(plan, [
    { key: 'connector', quantity: 2 },
    { key: 'p_a', quantity: 3 },
    { key: 'p_b', quantity: 5 },
  ]);
});

test('повернення: замовлення без позицій — це «1 × Конектор»', () => {
  assert.deepEqual(stockReturnPlan([], { connector: 0 }), [{ key: 'connector', quantity: 1 }]);
  assert.deepEqual(stockReturnPlan(null, { connector: 3 }), [{ key: 'connector', quantity: 1 }]);
  assert.deepEqual(stockReturnPlan(undefined, { connector: 3 }), [{ key: 'connector', quantity: 1 }]);
});

test('повернення: залишок не ведеться (null) або товар невідомий — нічого не повертаємо', () => {
  const items = [
    { productId: null, quantity: 1 },
    { productId: 'p_a', quantity: 2 },
    { productId: 'p_gone', quantity: 1 },
  ];
  assert.deepEqual(stockReturnPlan(items, { connector: null, p_a: 7 }), [{ key: 'p_a', quantity: 2 }]);
  assert.deepEqual(stockReturnPlan([], { connector: null }), []);
  assert.deepEqual(stockReturnPlan([], {}), []);
});

test('повернення: нульові/биті кількості ігноруються', () => {
  assert.deepEqual(stockLinesForOrder([{ productId: 'p_a', quantity: 0 }, { productId: 'p_a', quantity: 1.5 }]), []);
});

test('порядок оновлень стабільний: гра першою, далі товари за id', () => {
  assert.deepEqual(
    sortStockLines([
      { key: 'z', quantity: 1 },
      { key: 'connector', quantity: 1 },
      { key: 'a', quantity: 1 },
    ]).map((l) => l.key),
    ['connector', 'a', 'z'],
  );
});

test('поле адмінки «В наявності»: ціле 0…100000 або порожньо', () => {
  assert.equal(parseAdminStock(null), null);
  assert.equal(parseAdminStock(undefined), null);
  assert.equal(parseAdminStock(''), null);
  assert.equal(parseAdminStock('  '), null);
  assert.equal(parseAdminStock(0), 0);
  assert.equal(parseAdminStock('12'), 12);
  assert.equal(parseAdminStock(100000), 100000);
  assert.equal(parseAdminStock(100001), 'invalid');
  assert.equal(parseAdminStock(-1), 'invalid');
  assert.equal(parseAdminStock('-1'), 'invalid');
  assert.equal(parseAdminStock(2.5), 'invalid');
  assert.equal(parseAdminStock('3 шт'), 'invalid');
  assert.equal(parseAdminStock(true), 'invalid');
});

test('доступність для листа «знову в наявності»', () => {
  assert.equal(isStockAvailable({ stock: 3, paused: false, active: true }), true);
  assert.equal(isStockAvailable({ stock: null, paused: false }), true);
  assert.equal(isStockAvailable({ stock: 0, paused: false }), false);
  assert.equal(isStockAvailable({ stock: 3, paused: true }), false);
  assert.equal(isStockAvailable({ stock: 3, paused: false, active: false }), false);
});

test('ключ підписки: пошта в нижньому регістрі', () => {
  assert.equal(stockSubscriptionPendingKey('connector', ' Ann@Mail.com '), 'connector|ann@mail.com');
});

test('резерв тримається 30 хвилин', () => {
  assert.equal(PRINT_STOCK_RESERVATION_MINUTES, 30);
});
