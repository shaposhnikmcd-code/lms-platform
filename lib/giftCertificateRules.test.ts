/// Юніт-тести чистих правил подарункових сертифікатів (`lib/giftCertificateRules.ts`):
/// варіанти сертифіката на консультації (розбір, перевірка, запасний варіант), кількість
/// консультацій у сертифікаті і форми слів uk/en/pl.
/// Запуск: `node --import tsx --test lib/giftCertificateRules.test.ts`.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateConsultationPackages,
  resolveConsultationPackages,
  giftConsultationsCount,
  giftConsultationsLabel,
  giftConsultationsPdfTitle,
  giftConsultationsTitle,
  giftConsultationsRightLine,
  giftAdminLabel,
  fillCountText,
  pluralForms,
  CONSULTATIONS_FORMS_UK,
  GIFT_CONSULTATIONS_COUNT,
  GIFT_CONSULTATIONS_DEFAULT_PRICE,
  GIFT_VALIDITY_DEFAULT_MONTHS,
  GIFT_VALIDITY_MIN_MONTHS,
  GIFT_EXPIRY_REMINDER_DAYS,
  GIFT_ORDER_PREFIX,
  GIFT_MANUAL_ORDER_PREFIX,
  giftMaxDeliverDays,
  giftValidityLine,
  isManualGift,
  monthsWord,
  monthsGenUk,
  addMonths,
  describeGiftEvent,
  giftMailDelivery,
  giftLastMailDelivery,
  giftMailNotice,
  giftProvisionHistory,
  giftProvisionAction,
  giftProvisionFailedSlugs,
} from './giftCertificateRules';

test('строк дії: типово 2 місяці', () => {
  assert.equal(GIFT_VALIDITY_DEFAULT_MONTHS, 2);
});

test('форми «місяць»: називний після числа і родовий після «протягом»', () => {
  const nom: Record<number, string> = { 1: 'місяць', 2: 'місяці', 4: 'місяці', 5: 'місяців', 11: 'місяців', 12: 'місяців', 21: 'місяць', 22: 'місяці', 36: 'місяців' };
  for (const [n, w] of Object.entries(nom)) assert.equal(monthsWord(Number(n)), w, `nom ${n}`);
  const gen: Record<number, string> = { 1: 'місяця', 2: 'місяців', 3: 'місяців', 5: 'місяців', 11: 'місяців', 21: 'місяця', 22: 'місяців', 36: 'місяців' };
  for (const [n, w] of Object.entries(gen)) assert.equal(monthsGenUk(Number(n)), w, `gen ${n}`);
});

test('день вручення: для 1, 2, 3, 6 місяців — додатне вікно, після якого лишається вікно нагадування', () => {
  assert.equal(giftMaxDeliverDays(1), 14);
  assert.equal(giftMaxDeliverDays(2), 42);
  assert.equal(giftMaxDeliverDays(3), 60);
  assert.equal(giftMaxDeliverDays(6), 60);
  // Найгірший випадок — купівля 31.01 (строк у днях найкоротший): після найпізнішого дня
  // вручення до кінця строку має лишатись щонайменше вікно нагадування.
  for (const months of [GIFT_VALIDITY_MIN_MONTHS, 1, 2, 3, 6, 12]) {
    const max = giftMaxDeliverDays(months);
    assert.ok(max > 0, `months ${months}`);
    for (const start of ['2027-01-31', '2026-12-31', '2027-02-01', '2027-07-31']) {
      const from = new Date(`${start}T10:00:00.000Z`);
      const days = (addMonths(from, months).getTime() - from.getTime()) / 86_400_000;
      assert.ok(days - max >= GIFT_EXPIRY_REMINDER_DAYS, `months ${months} from ${start}: ${days} − ${max}`);
    }
  }
});

test('рядок строку: курси й пакет — «Активуйте … після придбання»', () => {
  const expiresAt = new Date('2027-02-01T10:00:00.000Z');
  assert.equal(
    giftValidityLine({ kind: 'COURSES', expiresAt, validMonths: 2 }),
    'Активуйте сертифікат до 01.02.2027 — протягом 2 місяців після придбання',
  );
  assert.equal(
    giftValidityLine({ kind: 'BUNDLE', expiresAt, validMonths: 1 }),
    'Активуйте сертифікат до 01.02.2027 — протягом 1 місяця після придбання',
  );
  assert.equal(giftValidityLine({ kind: 'COURSES', expiresAt: null, validMonths: 2 }), '');
});

test('рядок строку: консультації — «Усі консультації потрібно використати …», одна — «Консультацію …»', () => {
  const expiresAt = '2027-02-01T10:00:00.000Z';
  assert.equal(
    giftValidityLine({ kind: 'CONSULTATIONS', expiresAt, validMonths: 2, consultationsCount: 3 }),
    'Усі консультації потрібно використати до 01.02.2027 — протягом 2 місяців',
  );
  // Старі сертифікати без кількості = 3.
  assert.equal(
    giftValidityLine({ kind: 'CONSULTATIONS', expiresAt, validMonths: 6, consultationsCount: null }),
    'Усі консультації потрібно використати до 01.02.2027 — протягом 6 місяців',
  );
  assert.equal(
    giftValidityLine({ kind: 'CONSULTATIONS', expiresAt, validMonths: 21, consultationsCount: 1 }),
    'Консультацію потрібно використати до 01.02.2027 — протягом 21 місяця',
  );
});

test('видано вручну: префікс замовлення, який WayForPay не впізнає як сертифікат', () => {
  assert.equal(isManualGift({ orderReference: `${GIFT_MANUAL_ORDER_PREFIX}1_abc` }), true);
  assert.equal(isManualGift({ orderReference: `${GIFT_ORDER_PREFIX}1_abc` }), false);
  assert.equal(`${GIFT_MANUAL_ORDER_PREFIX}1_abc`.startsWith(GIFT_ORDER_PREFIX), false);
});

test('варіанти: коректні — сортуються за кількістю', () => {
  const r = validateConsultationPackages([{ count: 5, price: 4000 }, { count: 1, price: 900 }, { count: 3, price: 2700 }]);
  assert.deepEqual(r, { ok: true, packages: [{ count: 1, price: 900 }, { count: 3, price: 2700 }, { count: 5, price: 4000 }] });
});

test('варіанти: порожньо, не масив, сміття — відмова', () => {
  for (const raw of [[], null, undefined, 'x', 42, {}, [null], ['3'], [{ count: '3', price: 2700 }], [{ count: 3 }], [{ price: 100 }]]) {
    assert.equal(validateConsultationPackages(raw).ok, false, JSON.stringify(raw));
  }
});

test('варіанти: межі кількості 1…20 і ціни 1…1 000 000, лише цілі', () => {
  assert.equal(validateConsultationPackages([{ count: 1, price: 1 }]).ok, true);
  assert.equal(validateConsultationPackages([{ count: 20, price: 1_000_000 }]).ok, true);
  assert.equal(validateConsultationPackages([{ count: 0, price: 100 }]).ok, false);
  assert.equal(validateConsultationPackages([{ count: 21, price: 100 }]).ok, false);
  assert.equal(validateConsultationPackages([{ count: 2.5, price: 100 }]).ok, false);
  assert.equal(validateConsultationPackages([{ count: 3, price: 0 }]).ok, false);
  assert.equal(validateConsultationPackages([{ count: 3, price: 1_000_001 }]).ok, false);
  assert.equal(validateConsultationPackages([{ count: 3, price: 99.5 }]).ok, false);
  assert.equal(validateConsultationPackages([{ count: NaN, price: 100 }]).ok, false);
});

test('варіанти: однакова кількість двічі — відмова', () => {
  const r = validateConsultationPackages([{ count: 3, price: 2700 }, { count: 3, price: 2500 }]);
  assert.equal(r.ok, false);
});

test('варіанти: не більше 6', () => {
  const six = [1, 2, 3, 4, 5, 6].map((count) => ({ count, price: count * 900 }));
  assert.equal(validateConsultationPackages(six).ok, true);
  assert.equal(validateConsultationPackages([...six, { count: 7, price: 6300 }]).ok, false);
});

test('запасний варіант: нема / зіпсоване налаштування → 3 консультації за старою ціною', () => {
  assert.deepEqual(resolveConsultationPackages(null, 3100), [{ count: 3, price: 3100 }]);
  assert.deepEqual(resolveConsultationPackages([], 3100), [{ count: 3, price: 3100 }]);
  assert.deepEqual(resolveConsultationPackages([{ count: 99, price: 1 }], 3100), [{ count: 3, price: 3100 }]);
  // Старої ціни нема чи вона зіпсована → 2700.
  assert.deepEqual(resolveConsultationPackages(null, null), [{ count: GIFT_CONSULTATIONS_COUNT, price: GIFT_CONSULTATIONS_DEFAULT_PRICE }]);
  assert.deepEqual(resolveConsultationPackages(null, -5), [{ count: 3, price: 2700 }]);
  // Коректне налаштування стару ціну не чіпає.
  assert.deepEqual(resolveConsultationPackages([{ count: 1, price: 900 }], 3100), [{ count: 1, price: 900 }]);
});

test('кількість у сертифікаті: NULL (старі) = 3, інакше збережене число', () => {
  assert.equal(giftConsultationsCount({ consultationsCount: null }), 3);
  assert.equal(giftConsultationsCount({}), 3);
  assert.equal(giftConsultationsCount({ consultationsCount: 5 }), 5);
  assert.equal(giftConsultationsCount({ consultationsCount: 1 }), 1);
});

test('uk: форми «консультація» для 1, 2, 4, 5, 11, 12, 14, 20, 21, 22, 25', () => {
  const expect: Record<number, string> = {
    1: 'консультація', 2: 'консультації', 4: 'консультації', 5: 'консультацій', 11: 'консультацій', 12: 'консультацій',
    14: 'консультацій', 20: 'консультацій', 21: 'консультація', 22: 'консультації', 25: 'консультацій',
  };
  for (const [n, word] of Object.entries(expect)) assert.equal(pluralForms('uk', Number(n), CONSULTATIONS_FORMS_UK), word, `uk ${n}`);
});

test('uk: назви й рядки сертифіката з правильним відмінком', () => {
  assert.equal(giftConsultationsLabel(1), '1 консультація з психологом');
  assert.equal(giftConsultationsLabel(3), '3 консультації з психологом');
  assert.equal(giftConsultationsLabel(5), '5 консультацій з психологом');
  assert.equal(giftConsultationsPdfTitle(1), 'Одна консультація з психологом');
  assert.equal(giftConsultationsPdfTitle(3), 'Три консультації з психологом');
  assert.equal(giftConsultationsPdfTitle(5), 'П’ять консультацій з психологом');
  assert.equal(giftConsultationsPdfTitle(20), 'Двадцять консультацій з психологом');
  assert.equal(giftConsultationsPdfTitle(21), '21 консультація з психологом');
  assert.equal(giftConsultationsTitle(1), 'Сертифікат на 1 консультацію з психологом');
  assert.equal(giftConsultationsTitle(3), 'Сертифікат на 3 консультації з психологом');
  assert.equal(giftConsultationsTitle(12), 'Сертифікат на 12 консультацій з психологом');
  assert.equal(giftConsultationsRightLine(21), 'Сертифікат дає право на 21 консультацію з будь-яким психологом Інституту.');
});

test('«Вид» у Платежах/Логах: число з сертифіката, старі — 3', () => {
  assert.equal(giftAdminLabel({ kind: 'CONSULTATIONS', title: 'x', consultationsCount: null }), '3 консультації з психологом');
  assert.equal(giftAdminLabel({ kind: 'CONSULTATIONS', title: 'x', consultationsCount: 5 }), '5 консультацій з психологом');
  assert.equal(giftAdminLabel({ kind: 'COURSES', title: 'Курс' }), 'Курс');
});

test('en: 1 consultation / N consultations', () => {
  const forms = ['consultation', 'consultations', 'consultations'] as const;
  for (const n of [2, 4, 5, 11, 12, 14, 20, 21, 22, 25]) assert.equal(pluralForms('en', n, forms), 'consultations', `en ${n}`);
  assert.equal(pluralForms('en', 1, forms), 'consultation');
});

test('pl: 1 konsultacja / 2–4 konsultacje / 5+ konsultacji; 12–14 i 21 → konsultacji', () => {
  const forms = ['konsultacja', 'konsultacje', 'konsultacji'] as const;
  const expect: Record<number, string> = {
    1: 'konsultacja', 2: 'konsultacje', 4: 'konsultacje', 5: 'konsultacji', 11: 'konsultacji', 12: 'konsultacji',
    14: 'konsultacji', 20: 'konsultacji', 21: 'konsultacji', 22: 'konsultacje', 25: 'konsultacji',
  };
  for (const [n, word] of Object.entries(expect)) assert.equal(pluralForms('pl', Number(n), forms), word, `pl ${n}`);
});

test('підстановка числа в текст сторінки', () => {
  const forms = { consultations: ['konsultacja', 'konsultacje', 'konsultacji'] as const, consultationsAcc: ['konsultację', 'konsultacje', 'konsultacji'] as const };
  assert.equal(fillCountText('To bon na {n} {consultationsAcc}.', 'pl', 1, forms), 'To bon na 1 konsultację.');
  assert.equal(fillCountText('{n} {consultations} z psychologiem', 'pl', 3, forms), '3 konsultacje z psychologiem');
  assert.equal(fillCountText('{n} {consultations}', 'pl', 12, forms), '12 konsultacji');
});

// ── журнал подій: правда про листи й видачу доступу ──

const texts = (lines: { text: string }[]) => lines.map((l) => l.text);

test('журнал: результат sendEmail → що сталось з листом', () => {
  assert.deepEqual(giftMailDelivery('buyer', { ok: true }), { role: 'buyer', outcome: 'sent' });
  assert.deepEqual(giftMailDelivery('buyer', { ok: true, skipped: true }), { role: 'buyer', outcome: 'skipped' });
  assert.deepEqual(giftMailDelivery('recipient', { ok: true, redirectedTo: 'qa@x.ua' }), { role: 'recipient', outcome: 'redirected', redirectedTo: 'qa@x.ua' });
  assert.deepEqual(giftMailDelivery('buyer', { ok: false, error: 'boom' }), { role: 'buyer', outcome: 'failed', error: 'boom' });
});

test('журнал: лист справді пішов / тестовий сайт / тестова скринька', () => {
  const sent = describeGiftEvent({ type: 'email_sent', metadata: { deliveries: [{ role: 'buyer', outcome: 'sent' }, { role: 'recipient', outcome: 'sent' }] } });
  assert.deepEqual(texts(sent), ['Лист надіслано: покупцеві, отримувачу']);
  const skipped = describeGiftEvent({ type: 'email_sent', metadata: { deliveries: [{ role: 'buyer', outcome: 'skipped' }] } });
  assert.deepEqual(texts(skipped), ['Лист НЕ надіслано — тестовий сайт: покупцеві']);
  assert.equal(skipped[0].tone, 'warn');
  const redirected = describeGiftEvent({ type: 'email_sent', metadata: { deliveries: [{ role: 'buyer', outcome: 'redirected', redirectedTo: 'qa@x.ua' }, { role: 'recipient', outcome: 'redirected', redirectedTo: 'qa@x.ua' }] } });
  assert.deepEqual(texts(redirected), ['Лист надіслано на тестову скриньку qa@x.ua (а не покупцеві й отримувачу)']);
});

test('журнал: стара подія без deliveries — з `skipped` у metadata видно, що лист не пішов', () => {
  assert.deepEqual(texts(describeGiftEvent({ type: 'email_sent', metadata: { sentTo: ['buyer'], error: null, skipped: ['buyer'] } })), ['Лист НЕ надіслано — тестовий сайт: покупцеві']);
  assert.deepEqual(texts(describeGiftEvent({ type: 'email_sent', metadata: { sentTo: ['buyer', 'recipient'], error: null } })), ['Лист надіслано: покупцеві, отримувачу']);
  assert.deepEqual(texts(describeGiftEvent({ type: 'email_sent', metadata: null })), ['Лист надіслано']);
  assert.deepEqual(texts(describeGiftEvent({ type: 'provisioned', metadata: { slugs: ['a'], errors: [] } })), ['Доступ видано']);
  assert.deepEqual(texts(describeGiftEvent({ type: 'buyer_notified', metadata: { ok: true, error: null } })), ['Покупцеві: подарунок активовано']);
});

test('журнал: видача доступу — на яку пошту, які курси, які вже були', () => {
  const title = (s: string) => ({ a: 'Курс А', b: 'Курс Б' })[s] ?? s;
  assert.deepEqual(
    texts(describeGiftEvent({ type: 'provisioned', metadata: { email: 'x@y.ua', sent: ['a'], skippedOwned: ['b'], failed: [] } }, title)),
    ['Доступ видано на x@y.ua: Курс А', 'Курс уже був, лист про доступ не надсилався: Курс Б'],
  );
  assert.deepEqual(
    texts(describeGiftEvent({ type: 'provisioned', metadata: { email: 'x@y.ua', sent: [], skippedOwned: ['a', 'b'], failed: [] } }, title)),
    ['Доступ видано на x@y.ua — нових курсів нема, усі вже були', 'Курс уже був, лист про доступ не надсилався: Курс А, Курс Б'],
  );
  const failed = describeGiftEvent({ type: 'provision_failed', metadata: { email: 'x@y.ua', sent: [], skippedOwned: ['b'], failed: ['a'] } }, title);
  assert.deepEqual(texts(failed), ['Доступ видано не повністю на x@y.ua', 'Не вдалось видати: Курс А', 'Курс уже був, лист про доступ не надсилався: Курс Б']);
  assert.equal(failed[0].tone, 'bad');
});

test('журнал: «подарунок активовано» — пропуск листа позначається', () => {
  const l = describeGiftEvent({ type: 'buyer_notified', metadata: { ok: true, error: null, delivery: { role: 'buyer', outcome: 'skipped' } } });
  assert.deepEqual(texts(l), ['Покупцеві: подарунок активовано', 'Лист НЕ надіслано — тестовий сайт']);
  assert.equal(l[1].tone, 'warn');
});

test('рядок «Вручення»: останній лист ролі з журналу і короткий текст', () => {
  const events = [
    { type: 'email_sent', metadata: { deliveries: [{ role: 'buyer', outcome: 'skipped' }] } },
    { type: 'email_sent', metadata: { deliveries: [{ role: 'buyer', outcome: 'sent' }, { role: 'recipient', outcome: 'sent' }] } },
  ];
  assert.equal(giftLastMailDelivery(events, 'buyer')?.outcome, 'skipped');
  assert.equal(giftLastMailDelivery(events, 'recipient')?.outcome, 'sent');
  assert.deepEqual(giftMailNotice([giftLastMailDelivery(events, 'buyer')]), { text: 'лист НЕ надіслано — тестовий сайт', tone: 'warn' });
  assert.equal(giftMailNotice([giftLastMailDelivery(events, 'recipient')]), null);
  assert.equal(giftMailNotice([null]), null);
  assert.deepEqual(
    giftMailNotice([{ role: 'buyer', outcome: 'redirected', redirectedTo: 'qa@x.ua' }, { role: 'recipient', outcome: 'redirected', redirectedTo: 'qa@x.ua' }]),
    { text: 'лист надіслано на тестову скриньку qa@x.ua', tone: 'warn' },
  );
});

// ── видача доступу: слати подію в SendPulse чи пропустити («курс уже був») ──

type Ev = { type: string; metadata: unknown };
const act = (slug: string, hadEnrollment: boolean, firstTime: boolean, eventsNewestFirst: Ev[]) =>
  giftProvisionAction(slug, { hadEnrollment, firstTime, history: giftProvisionHistory(eventsNewestFirst) });

test('видача: перша спроба — курс, що вже був, пропускається, новий шлеться', () => {
  const ev: Ev[] = [{ type: 'redeemed', metadata: { email: 'x@y.ua', slugs: ['a', 'b'], alreadyOwned: ['b'] } }];
  assert.equal(act('a', false, true, ev), 'send');
  assert.equal(act('b', true, true, ev), 'skip_owned');
});

test('видача: перша спроба впала на SendPulse → повтор шле, хоч Enrollment уже є', () => {
  const ev: Ev[] = [
    { type: 'provision_failed', metadata: { email: 'x@y.ua', slugs: ['a'], sent: [], skippedOwned: [], failed: ['a'], errors: ['sendpulse[a]: HTTP 500'] } },
    { type: 'redeemed', metadata: { email: 'x@y.ua', slugs: ['a'], alreadyOwned: [] } },
  ];
  assert.equal(act('a', true, true, ev), 'send');
});

test('видача: «Видати доступ ще раз» після успішної видачі — шлеться всім, як і раніше', () => {
  assert.equal(act('a', true, false, []), 'send');
  assert.equal(act('b', false, false, []), 'send');
});

test('видача: стара подія provision_failed лише з рядками errors', () => {
  const meta = { slugs: ['a', 'b', 'c'], errors: ['sendpulse[a]: HTTP 502', 'enrollment[c-x]: boom', 'no_expected_slugs'] };
  assert.deepEqual(giftProvisionFailedSlugs(meta), ['a', 'c-x']);
  const ev: Ev[] = [{ type: 'provision_failed', metadata: meta }, { type: 'redeemed', metadata: { slugs: ['a', 'b'], alreadyOwned: ['b'] } }];
  assert.equal(act('a', true, true, ev), 'send');
  assert.equal(act('b', true, true, ev), 'skip_owned');
});

test('видача: змішано — один курс був до активації, другий упав; береться ОСТАННЯ спроба', () => {
  const ev: Ev[] = [
    { type: 'provision_failed', metadata: { email: 'x@y.ua', sent: [], skippedOwned: ['own'], failed: ['new'] } },
    { type: 'provision_failed', metadata: { email: 'x@y.ua', sent: ['done'], skippedOwned: ['own'], failed: ['new', 'done-later'] } },
    { type: 'redeemed', metadata: { alreadyOwned: ['own'] } },
  ];
  assert.equal(act('new', true, true, ev), 'send');
  assert.equal(act('own', true, true, ev), 'skip_owned');
  // 'done' пішов у першій спробі, 'done-later' — у другій (останні failed його не мають): удруге не шлемо.
  assert.equal(act('done', true, true, ev), 'skip_owned');
  assert.equal(act('done-later', true, true, ev), 'skip_owned');
});

test('видача: спроба перервалась до запису в журнал — курс, якого не було при активації, шлеться', () => {
  const ev: Ev[] = [{ type: 'redeemed', metadata: { alreadyOwned: ['own'] } }];
  assert.equal(act('new', true, true, ev), 'send');
  assert.equal(act('own', true, true, ev), 'skip_owned');
  // Журналу активації нема зовсім — поведінка як до виправлення.
  assert.equal(act('new', true, true, []), 'skip_owned');
});
