'use client';

import { useState } from 'react';
import type { PublicGift } from '@/lib/giftCertificates';
import type { GiftContent } from '../_content/uk';
import { formatGiftDate, pluralForms, fillCountText, giftConsultationsCount, GIFT_NAME_MAX } from '@/lib/giftCertificateRules';

/// Картка сертифіката + форма активації. Доступ відкривається на пошту, яку вкаже людина:
/// сайт заводить запис про навчання і шле подію в навчальну платформу, а та — лист із входом.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function GiftActivateClient({ gift, content: t, locale }: { gift: PublicGift; content: GiftContent; locale: string }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState(gift.recipientName ?? '');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [owned, setOwned] = useState<string[] | null>(null);
  const [done, setDone] = useState<{ email: string; courses: string[] } | null>(null);

  const needChoice = gift.choiceCount > 0;
  const choiceOk = !needChoice || chosen.length === gift.choiceCount;
  const canSubmit = EMAIL_RE.test(email.trim()) && choiceOk && !busy;

  const toggle = (slug: string) =>
    setChosen((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : prev.length < gift.choiceCount ? [...prev, slug] : prev,
    );

  async function activate(confirmOwned: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/gift/${gift.code}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), name: name.trim(), freeSlugs: chosen, confirmOwned }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean; email?: string; courses?: string[]; error?: string; message?: string; owned?: string[];
      };
      if (res.ok && data.success) {
        setDone({ email: data.email ?? email.trim(), courses: data.courses ?? [] });
        return;
      }
      if (data.error === 'partly_owned') {
        setOwned(data.owned ?? []);
        return;
      }
      setOwned(null);
      setError((data.error && t.errors[data.error]) || data.message || t.activateError);
    } catch {
      setError(t.activateNetworkError);
    } finally {
      setBusy(false);
    }
  }

  const card = 'bg-white rounded-2xl border border-[rgba(28,58,46,0.08)] shadow-sm overflow-hidden';
  const input = 'block w-full px-3.5 py-3 border border-gray-200 rounded-lg bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-[#D4A017] focus:border-transparent';
  const label = 'block text-sm font-medium text-gray-700 mb-1.5';

  return (
    <div className={card} data-gift-status={gift.status}>
      {/* Шапка-сертифікат */}
      <div className="px-7 py-7 text-center" style={{ background: 'linear-gradient(160deg, #12281F 0%, #1C3A2E 100%)' }}>
        <p className="text-[11px] tracking-[0.25em] uppercase font-semibold" style={{ color: '#D4A843' }}>{t.title}</p>
        <h1 className="mt-2 text-2xl font-bold leading-snug" style={{ color: '#F5EBD6' }}>{gift.title}</h1>
        {gift.recipientName && <p className="mt-2 text-sm" style={{ color: 'rgba(245,235,214,0.8)' }}>{t.activateFor}: {gift.recipientName}</p>}
        <p className="mt-3 inline-block px-3 py-1 rounded-full text-sm tracking-wider" style={{ background: 'rgba(212,168,67,0.15)', color: '#F2C76D' }}>{gift.code}</p>
      </div>

      <div className="px-7 py-7">
        {gift.message && <p className="mb-5 pl-4 border-l-[3px] border-[#D4A017] text-gray-600 italic">{gift.message}</p>}

        {done ? (
          <div data-gift-done>
            <h2 className="text-xl font-bold text-[#1C3A2E]">✓ {t.activateSuccessTitle}</h2>
            <p className="mt-2 text-gray-600">{t.activateSuccessText.replace('{email}', done.email)}</p>
            {done.courses.length > 0 && (
              <>
                <p className="mt-4 text-sm font-semibold text-[#1C3A2E]">{t.activateSuccessCourses}</p>
                <ul className="list-disc pl-5 mt-1 text-sm text-gray-700">{done.courses.map((c) => <li key={c}>{c}</li>)}</ul>
              </>
            )}
          </div>
        ) : gift.status === 'REDEEMED' ? (
          <p className="text-gray-700">{t.statusRedeemed.replace('{date}', formatGiftDate(gift.redeemedAt))}</p>
        ) : gift.status === 'EXPIRED' ? (
          <p className="text-gray-700">{t.statusExpired.replace('{date}', formatGiftDate(gift.expiresAt))}</p>
        ) : gift.status === 'CANCELLED' || gift.status === 'PENDING' ? (
          <p className="text-gray-700">{t.statusCancelled}</p>
        ) : (
          <>
            <p className="text-sm font-semibold text-emerald-700">✓ {t.statusGenuine}{gift.expiresAt ? ` · ${t.activateValidUntil.replace('{date}', formatGiftDate(gift.expiresAt))}` : ''}</p>

            {gift.kind === 'CONSULTATIONS' ? (
              <p className="mt-4 text-gray-700 leading-relaxed">
                {fillCountText(t.activateConsultations, locale, gift.consultationsCount ?? giftConsultationsCount({}), {
                  consultations: t.consultationsForms,
                  consultationsAcc: t.consultationsAccForms,
                })}
              </p>
            ) : (
              <form
                className="mt-5 space-y-5"
                onSubmit={(e) => { e.preventDefault(); if (canSubmit) activate(false); }}
              >
                {gift.courses.length > 0 && (
                  <div>
                    <p className="text-sm font-semibold text-[#1C3A2E]">{t.activateIncludes}</p>
                    <ul className="list-disc pl-5 mt-1 text-sm text-gray-700">{gift.courses.map((c) => <li key={c.slug}>{c.title}</li>)}</ul>
                  </div>
                )}

                {needChoice && (
                  <div>
                    <p className="text-sm font-semibold text-[#1C3A2E]">{t.activateChoose.replace('{n}', String(gift.choiceCount)).replace('{freeCourses}', pluralForms(locale, gift.choiceCount, t.freeCoursesForms))}</p>
                    <div className="mt-2 space-y-2">
                      {gift.choicePool.map((c) => {
                        const active = chosen.includes(c.slug);
                        return (
                          <label key={c.slug} className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 cursor-pointer text-sm ${active ? 'border-[#D4A017] bg-[#FBF5E6]' : 'border-gray-200'}`}>
                            <input type="checkbox" checked={active} onChange={() => toggle(c.slug)} className="w-4 h-4 accent-[#D4A017]" />
                            {c.title}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="gift-activate-name" className={label}>{t.activateName}</label>
                  <input id="gift-activate-name" className={input} maxLength={GIFT_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </div>
                <div>
                  <label htmlFor="gift-activate-email" className={label}>{t.activateEmail} <span className="text-red-500">*</span></label>
                  <input id="gift-activate-email" type="email" required className={input} value={email}
                    onChange={(e) => { setEmail(e.target.value); setOwned(null); setError(null); }} autoComplete="email" placeholder="name@gmail.com" />
                  <p className="mt-1 text-xs text-gray-500">{t.activateEmailHint}</p>
                </div>

                {owned && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-gift-partly-owned>
                    <p className="font-semibold">{t.activatePartlyOwned}</p>
                    <ul className="list-disc pl-5 mt-1">{owned.map((x) => <li key={x}>{x}</li>)}</ul>
                    <button type="button" disabled={busy} onClick={() => activate(true)} className="mt-3 px-4 py-2 rounded-lg font-semibold text-white disabled:opacity-50" style={{ background: '#D4A017' }}>
                      {t.activatePartlyConfirm}
                    </button>
                  </div>
                )}
                {error && <p className="text-sm text-red-600" data-gift-error>{error}</p>}

                {!owned && (
                  <button type="submit" disabled={!canSubmit} className="w-full font-bold py-3.5 rounded-xl text-white text-base disabled:opacity-50 disabled:cursor-not-allowed" style={{ background: '#D4A017' }}>
                    {busy ? t.activating : t.activateButton}
                  </button>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
