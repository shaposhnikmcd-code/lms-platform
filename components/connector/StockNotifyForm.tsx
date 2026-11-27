'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';

/// Тексти залишків «Поліграфії» (на сторінці, у формі й у блоці «Повідомити»).
/// Живуть у `_content/{uk,en,pl}.ts` сторінок, сюди приходять пропом.
export interface StockLabels {
  /// «Лишилось {n}»
  few: string;
  /// Неактивна кнопка замість «У замовлення»
  none: string;
  /// Підказка біля неактивного «+» на межі залишку
  noMore: string;
  notifyTitle: string;
  emailPlaceholder: string;
  notifyBtn: string;
  /// «Напишемо на {email}, щойно товар зʼявиться»
  notifyDone: string;
  badEmail: string;
  inStock: string;
  tooMany: string;
  notifyError: string;
  /// «Поки ви оформлювали, частину товару купили: {list}»
  raced: string;
  /// Один елемент списку: «{title} — лишилось {n}»
  racedItem: string;
}

/// Скільки одиниць вважаємо «мало» — показуємо «Лишилось N».
export { STOCK_FEW_MAX } from '@/lib/printStockRules';

/// Запасні (українські) тексти, якщо сторінка не передала свої.
export const DEFAULT_STOCK_LABELS: StockLabels = {
  few: 'Лишилось {n}',
  none: 'Немає в наявності',
  noMore: 'Більше немає в наявності',
  notifyTitle: 'Повідомити, коли зʼявиться',
  emailPlaceholder: 'Ваша пошта',
  notifyBtn: 'Повідомити',
  notifyDone: 'Напишемо на {email}, щойно товар зʼявиться',
  badEmail: 'Перевірте адресу пошти',
  inStock: 'Товар уже в наявності — оновіть сторінку',
  tooMany: 'Забагато спроб, спробуйте за кілька хвилин',
  notifyError: 'Не вдалося надіслати. Спробуйте ще раз.',
  raced: 'Поки ви оформлювали, частину товару купили: {list}',
  racedItem: '{title} — лишилось {n}',
};

const EMAIL_RE =/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Status = 'idle' | 'sending' | 'done' | 'bad_email' | 'in_stock' | 'too_many' | 'error';

/// Компактна форма «Повідомити, коли зʼявиться»: пошта → `POST /api/print-stock/notify`.
export default function StockNotifyForm({
  productKey,
  labels,
  dark = false,
}: {
  /// `'connector'` або id товару каталогу.
  productKey: string;
  labels: StockLabels;
  dark?: boolean;
}) {
  const rawLocale = useLocale();
  const locale = rawLocale === 'en' || rawLocale === 'pl' ? rawLocale : 'uk';
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [sentTo, setSentTo] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const value = email.trim();
    if (!EMAIL_RE.test(value)) {
      setStatus('bad_email');
      return;
    }
    setStatus('sending');
    try {
      const res = await fetch('/api/print-stock/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: productKey, email: value, locale }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setSentTo(value);
        setStatus('done');
      } else if (res.status === 429) {
        setStatus('too_many');
      } else if (res.status === 409 && data?.error === 'in_stock') {
        setStatus('in_stock');
      } else if (res.status === 400 && data?.error === 'invalid_email') {
        setStatus('bad_email');
      } else {
        setStatus('error');
      }
    } catch {
      setStatus('error');
    }
  };

  const text = dark ? '#D5DDD8' : '#47594F';
  const message =
    status === 'bad_email' ? labels.badEmail
    : status === 'in_stock' ? labels.inStock
    : status === 'too_many' ? labels.tooMany
    : status === 'error' ? labels.notifyError
    : null;

  if (status === 'done') {
    return (
      <p role="status" data-stock-notify="done" className="mt-3 flex min-h-[68px] w-full items-center text-sm leading-snug" style={{ color: text }}>
        <span>{'✓ '}{labels.notifyDone.replace('{email}', sentTo)}</span>
      </p>
    );
  }

  return (
    <form onSubmit={submit} noValidate data-stock-notify="form" className="mt-3 w-full text-left">
      <p className="mb-1.5 text-[13px] font-semibold" style={{ color: text }}>{labels.notifyTitle}</p>
      <div className="flex gap-2">
        <input
          type="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); if (status !== 'sending') setStatus('idle'); }}
          placeholder={labels.emailPlaceholder}
          aria-label={labels.emailPlaceholder}
          aria-invalid={status === 'bad_email'}
          autoComplete="email"
          className="min-w-0 flex-1 rounded-lg border bg-white px-3 py-2.5 text-sm text-[#1C3A2E] focus:outline-none focus:ring-2 focus:ring-[#D4A843]"
          style={{ borderColor: status === 'bad_email' ? '#B8891F' : '#D8CFBF' }}
        />
        <button
          type="submit"
          disabled={status === 'sending'}
          className="shrink-0 rounded-lg px-4 py-2.5 text-sm font-bold disabled:opacity-60"
          style={dark ? { background: '#D4A843', color: '#142B22' } : { background: '#1C3A2E', color: '#FFFFFF' }}
        >
          {labels.notifyBtn}
        </button>
      </div>
      {message && <p role="alert" className="mt-1.5 text-[12.5px]" style={{ color: dark ? '#F2C76D' : '#8A6A1F' }}>{message}</p>}
    </form>
  );
}
