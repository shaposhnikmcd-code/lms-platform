/// Юніт-тести службових сповіщень персоналу: вибір отримувачів (`planStaffDelivery`),
/// запасні адреси і сам `notifyStaff` з підміненими відправниками (без БД, пошти й Telegram).
/// Запуск: `npm run test:staffnotify`.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  planStaffDelivery,
  parseNotifyEmails,
  staffFallbackEmails,
  STAFF_FALLBACK_EMAIL,
  type StaffRecipient,
} from './staffNotificationRules';

function mgr(over: Partial<StaffRecipient> = {}): StaffRecipient {
  return {
    email: 'a@x.ua',
    telegramChatId: '111',
    enabled: true,
    emailEnabled: true,
    telegramEnabled: true,
    notifyOnGifts: true,
    notifyOnCatalog: false,
    ...over,
  };
}

const TG = { telegramAvailable: true };

test('тема ввімкнена: пошта і Telegram', () => {
  assert.deepEqual(planStaffDelivery([mgr()], 'gifts', TG), { emails: ['a@x.ua'], telegramChatIds: ['111'], fallback: false });
});

test('тема вимкнена — нікого, запасний шлях', () => {
  assert.deepEqual(planStaffDelivery([mgr()], 'catalog', TG), { emails: [], telegramChatIds: [], fallback: true });
  assert.equal(planStaffDelivery([mgr({ notifyOnGifts: false })], 'gifts', TG).fallback, true);
});

test('головний вимикач вимкнено — не отримує', () => {
  assert.equal(planStaffDelivery([mgr({ enabled: false })], 'gifts', TG).fallback, true);
});

test('лише пошта / лише Telegram / обидва', () => {
  assert.deepEqual(planStaffDelivery([mgr({ telegramChatId: null })], 'gifts', TG), { emails: ['a@x.ua'], telegramChatIds: [], fallback: false });
  assert.deepEqual(planStaffDelivery([mgr({ email: null })], 'gifts', TG), { emails: [], telegramChatIds: ['111'], fallback: false });
  assert.deepEqual(planStaffDelivery([mgr({ emailEnabled: false })], 'gifts', TG), { emails: [], telegramChatIds: ['111'], fallback: false });
  assert.deepEqual(planStaffDelivery([mgr({ telegramEnabled: false })], 'gifts', TG), { emails: ['a@x.ua'], telegramChatIds: [], fallback: false });
});

test('без бота менеджер лише з Telegram не рахується — запасний шлях', () => {
  assert.equal(planStaffDelivery([mgr({ email: null })], 'gifts', { telegramAvailable: false }).fallback, true);
  assert.deepEqual(planStaffDelivery([mgr()], 'gifts', { telegramAvailable: false }).telegramChatIds, []);
});

test('канали вимкнені в усіх — запасний шлях', () => {
  assert.equal(planStaffDelivery([mgr({ emailEnabled: false, telegramEnabled: false })], 'gifts', TG).fallback, true);
  assert.equal(planStaffDelivery([], 'gifts', TG).fallback, true);
});

test('дублікати адрес і chat_id прибираються, пошта без регістру', () => {
  const plan = planStaffDelivery([mgr({ email: 'A@x.ua ' }), mgr(), mgr({ notifyOnCatalog: true, email: 'b@x.ua', telegramChatId: '222' })], 'gifts', TG);
  assert.deepEqual(plan.emails, ['a@x.ua', 'b@x.ua']);
  assert.deepEqual(plan.telegramChatIds, ['111', '222']);
});

test('запасні адреси: env через кому без дублів, без env — edu@', () => {
  assert.deepEqual(parseNotifyEmails('A@x.ua, b@x.ua ,a@x.ua,'), ['a@x.ua', 'b@x.ua']);
  assert.deepEqual(parseNotifyEmails(''), [STAFF_FALLBACK_EMAIL]);
  assert.deepEqual(parseNotifyEmails(undefined), ['edu@uimp.com.ua']);
  assert.deepEqual(staffFallbackEmails('gifts', { GIFT_NOTIFY_EMAILS: 'g@x.ua', PRINT_NOTIFY_EMAILS: 'p@x.ua' }), ['g@x.ua']);
  assert.deepEqual(staffFallbackEmails('catalog', { GIFT_NOTIFY_EMAILS: 'g@x.ua', PRINT_NOTIFY_EMAILS: 'p@x.ua' }), ['p@x.ua']);
  assert.deepEqual(staffFallbackEmails('catalog', {}), ['edu@uimp.com.ua']);
});

// ── notifyStaff з підміненими відправниками ──

async function run(managers: StaffRecipient[] | Error, env: Record<string, string | undefined> = {}) {
  const { notifyStaff } = await import('./staffNotifications');
  const emails: string[] = [];
  const chats: string[] = [];
  const r = await notifyStaff(
    'gifts',
    { subject: 'S', html: '<p>H</p>', telegramText: 'T' },
    {
      loadManagers: async () => {
        if (managers instanceof Error) throw managers;
        return managers;
      },
      sendEmail: async ({ to }) => {
        emails.push(to);
        return { ok: true };
      },
      sendTelegram: async ({ chatId }) => {
        chats.push(chatId);
      },
      telegramAvailable: true,
      env,
    },
  );
  return { r, emails, chats };
}

test('notifyStaff: менеджер з темою — по одному виклику кожного каналу, без запасного шляху', async () => {
  const { r, emails, chats } = await run([mgr()]);
  assert.deepEqual(emails, ['a@x.ua']);
  assert.deepEqual(chats, ['111']);
  assert.equal(r.fallback, false);
  assert.equal(r.recipients, 1);
});

test('notifyStaff: нікого — лист на env, без env — на edu@', async () => {
  const a = await run([], { GIFT_NOTIFY_EMAILS: 'g@x.ua' });
  assert.deepEqual(a.emails, ['g@x.ua']);
  assert.equal(a.r.fallback, true);
  const b = await run([mgr({ enabled: false })]);
  assert.deepEqual(b.emails, ['edu@uimp.com.ua']);
  assert.deepEqual(b.chats, []);
});

test('notifyStaff: база впала — запасний шлях, не кидає', async () => {
  const { r, emails } = await run(new Error('db down'));
  assert.equal(r.fallback, true);
  assert.deepEqual(emails, ['edu@uimp.com.ua']);
});
