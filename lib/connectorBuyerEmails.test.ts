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
  paidEmailRetryDecision,
  paidEmailRetryWindowStart,
  callbackLogSaysPaidEmailHandled,
  PAID_EMAIL_RETRY_SINCE,
  type BuyerEmailOrder,
} from './connectorBuyerEmails';

// ─── нічний добір листа «прийнято» ───────────────────────────────────────────
const NOW = new Date('2026-12-10T04:45:00Z');
const paidOrder = {
  paymentStatus: 'PAID',
  source: 'UIMP',
  email: 'buyer@example.com',
  paidAt: new Date('2026-12-09T12:00:00Z') as Date | null,
  buyerEmailSentAt: null as Date | null,
  managerNote: null as string | null,
};
const ctx = { now: NOW, amountMismatch: false, sentPerCallbackLog: false };

test('cron: оплачене вчора, лист не пішов — слати', () => {
  assert.equal(paidEmailRetryDecision(paidOrder, ctx), 'send');
});

test('cron: уже позначено, не оплачене, зовнішній продаж, без пошти — не чіпати', () => {
  assert.equal(paidEmailRetryDecision({ ...paidOrder, buyerEmailSentAt: NOW }, ctx), 'skip');
  assert.equal(paidEmailRetryDecision({ ...paidOrder, paymentStatus: 'PENDING' }, ctx), 'skip');
  assert.equal(paidEmailRetryDecision({ ...paidOrder, source: 'TETYANA' }, ctx), 'skip');
  assert.equal(paidEmailRetryDecision({ ...paidOrder, email: ' ' }, ctx), 'skip');
});

test('cron: старше 7 днів або до 27.11.2026 — не чіпати', () => {
  assert.equal(paidEmailRetryDecision({ ...paidOrder, paidAt: new Date('2026-12-02T12:00:00Z') }, ctx), 'skip');
  assert.equal(paidEmailRetryDecision({ ...paidOrder, paidAt: new Date('2026-12-03T12:00:00Z') }, ctx), 'send');
  const early = { now: new Date('2026-11-29T04:45:00Z'), amountMismatch: false, sentPerCallbackLog: false };
  assert.equal(paidEmailRetryDecision({ ...paidOrder, paidAt: new Date('2026-11-26T20:00:00Z') }, early), 'skip');
  assert.equal(paidEmailRetryDecision({ ...paidOrder, paidAt: new Date('2026-11-27T09:00:00Z') }, early), 'send');
  assert.equal(paidEmailRetryWindowStart(early.now).getTime(), PAID_EMAIL_RETRY_SINCE.getTime());
  assert.equal(paidEmailRetryDecision({ ...paidOrder, paidAt: null }, ctx), 'skip');
});

test('cron: розбіжність суми (журнал або позначка менеджеру) — не чіпати', () => {
  assert.equal(paidEmailRetryDecision(paidOrder, { ...ctx, amountMismatch: true }), 'skip');
  assert.equal(
    paidEmailRetryDecision({ ...paidOrder, managerNote: '⚠️ РОЗБІЖНІСТЬ СУМИ: сплачено 1 ₴ із 500 ₴' }, ctx),
    'skip',
  );
});

test('cron: лист пішов ще старим кодом (журнал callback-а) — лише позначка', () => {
  assert.equal(callbackLogSaysPaidEmailHandled('connector:paid,connector:managers_notified,connector:buyer_email_sent'), true);
  assert.equal(callbackLogSaysPaidEmailHandled('connector:paid,connector:buyer_email_skipped'), true);
  assert.equal(callbackLogSaysPaidEmailHandled('connector:paid,connector:buyer_email_failed'), false);
  assert.equal(callbackLogSaysPaidEmailHandled(null), false);
  assert.equal(paidEmailRetryDecision(paidOrder, { ...ctx, sentPerCallbackLog: true }), 'mark_sent');
});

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
