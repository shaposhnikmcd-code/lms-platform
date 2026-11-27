/// Юніт-тести листів покупцеві «Поліграфії». Запуск: `npm run test:buyeremails`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOrderPaidEmail,
  buildOrderTrackingEmail,
  shouldSendPaidEmail,
  shouldSendTrackingEmail,
  novaPoshtaTrackingUrl,
  type BuyerEmailOrder,
} from './connectorBuyerEmails';

const base: BuyerEmailOrder = {
  email: 'buyer@example.com',
  fullName: 'Олена Коваленко',
  city: 'Київ',
  postOffice: 'Відділення №12',
  orderReference: 'connector_123_abc',
  amount: 1250,
  paymentStatus: 'PAID',
  source: 'UIMP',
  items: [
    { productId: null, title: 'Гра «Конектор»', quantity: 2 },
    { productId: 'p1', title: '3D стікери «НЕодин»', quantity: 1 },
  ],
};
const noItems: BuyerEmailOrder = { ...base, items: [] };

test('лист «прийнято»: склад, сума, доставка, підтримка', () => {
  const { subject, html } = buildOrderPaidEmail(base);
  assert.match(subject, /connector_123_abc/);
  assert.ok(html.includes('Гра «Конектор» × 2'));
  assert.ok(html.includes('3D стікери «НЕодин»'));
  assert.ok(html.includes('1250 ₴'));
  assert.ok(html.includes('Київ, Відділення №12'));
  assert.ok(html.includes('при отриманні за тарифом перевізника'));
  assert.ok(html.includes('edu@uimp.com.ua'));
  assert.ok(!/старт|запуск/i.test(html));
});

test('замовлення без позицій = «Гра «Конектор»»', () => {
  assert.ok(buildOrderPaidEmail(noItems).html.includes('<li>Гра «Конектор»</li>'));
  assert.ok(buildOrderTrackingEmail({ ...noItems, items: null }, '59000111222333').html.includes('<li>Гра «Конектор»</li>'));
});

test('лист з накладною: номер, посилання НП, склад', () => {
  const { html, subject } = buildOrderTrackingEmail(base, '59000111222333');
  assert.ok(html.includes('59000111222333'));
  assert.ok(html.includes('https://novaposhta.ua/tracking/?cargo_number=59000111222333'));
  assert.ok(html.includes('Відділення №12'));
  assert.match(subject, /59000111222333/);
  assert.equal(novaPoshtaTrackingUrl('a b'), 'https://novaposhta.ua/tracking/?cargo_number=a%20b');
});

test('екранування користувацьких значень', () => {
  const evil = { ...base, fullName: '<script>alert(1)</script>', city: '<b>x</b>', items: [{ productId: 'p', title: '<img src=x onerror=1>', quantity: 1 }] };
  for (const html of [buildOrderPaidEmail(evil).html, buildOrderTrackingEmail(evil, '<script>1</script>').html]) {
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img'));
    assert.ok(!html.includes('<b>x</b>'));
  }
  assert.ok(buildOrderPaidEmail(evil).html.includes('&lt;script&gt;'));
});

test('лист «прийнято»: лише оплачені, не зовнішні продажі', () => {
  assert.equal(shouldSendPaidEmail(base), true);
  assert.equal(shouldSendPaidEmail({ ...base, paymentStatus: 'PENDING' }), false);
  assert.equal(shouldSendPaidEmail({ ...base, source: 'TETYANA' }), false);
  assert.equal(shouldSendPaidEmail({ ...base, email: ' ' }), false);
});

test('накладна: вперше / той самий / інший / очищення / неоплачене', () => {
  const ok = { paymentStatus: 'PAID', source: 'UIMP', email: 'a@b.c' };
  assert.equal(shouldSendTrackingEmail({ ...ok, prevTracking: null, nextTracking: '123' }), true);
  assert.equal(shouldSendTrackingEmail({ ...ok, prevTracking: '123', nextTracking: ' 123 ' }), false);
  assert.equal(shouldSendTrackingEmail({ ...ok, prevTracking: '123', nextTracking: '456' }), true);
  assert.equal(shouldSendTrackingEmail({ ...ok, prevTracking: '123', nextTracking: '' }), false);
  assert.equal(shouldSendTrackingEmail({ ...ok, prevTracking: null, nextTracking: '123', paymentStatus: 'PENDING' }), false);
  assert.equal(shouldSendTrackingEmail({ ...ok, prevTracking: null, nextTracking: '123', source: 'TETYANA' }), false);
});

test('зразки HTML (якщо задано SAMPLE_DIR)', () => {
  const dir = process.env.SAMPLE_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'lyst-paid.html'), `<meta charset="utf-8">${buildOrderPaidEmail(base).html}`);
  fs.writeFileSync(path.join(dir, 'lyst-tracking.html'), `<meta charset="utf-8">${buildOrderTrackingEmail(base, '59000111222333').html}`);
});
