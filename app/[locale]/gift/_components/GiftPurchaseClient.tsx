'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import type { GiftContent } from '../_content/uk';
import { pluralForms, pluralUk, kyivDateOffset, normalizeGiftCode, GIFT_MESSAGE_MAX, GIFT_NAME_MAX, type GiftKind } from '@/lib/giftCertificateRules';

/// Сторінка купівлі подарункового сертифіката. Три кроки на одній сторінці: що подарувати →
/// як вручити → дані покупця; праворуч — підсумок із ціною, яку рахує сервер
/// (`POST /api/gift` action=quote), і кнопка оплати (створення сертифіката → WayForPay).

interface CourseOption { slug: string; title: string; price: number; icon: string }
interface BundleOption { slug: string; title: string; price: number; courses: string[]; choiceCount: number }

interface Props {
  content: GiftContent;
  locale: string;
  courses: CourseOption[];
  bundles: BundleOption[];
  validityMonths: number;
  /// На скільки днів наперед можна відкласти лист отримувачу (рахує сервер зі строку дії).
  maxDeliverDays: number;
  consultationsPrice: number;
  initialKind: GiftKind;
  initialCourse: string | null;
  initialBundle: string | null;
}

interface Quote {
  lines: { title: string; basePrice: number; price: number }[];
  basePrice: number;
  total: number;
  promoApplied: boolean;
  promoRejected: boolean;
  ownedByRecipient: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GREEN = '#1C3A2E';
const GOLD = '#D4A017';

export default function GiftPurchaseClient({
  content: t, locale, courses, bundles, validityMonths, maxDeliverDays, consultationsPrice, initialKind, initialCourse, initialBundle,
}: Props) {
  const router = useRouter();
  const [kind, setKind] = useState<GiftKind>(initialKind);
  const [selected, setSelected] = useState<string[]>(initialCourse ? [initialCourse] : []);
  const [bundleSlug, setBundleSlug] = useState<string | null>(initialBundle);
  const [delivery, setDelivery] = useState<'TO_RECIPIENT' | 'TO_BUYER'>('TO_RECIPIENT');
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [message, setMessage] = useState('');
  const [deliverMode, setDeliverMode] = useState<'now' | 'later'>('now');
  const [deliverOn, setDeliverOn] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [promoInput, setPromoInput] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [haveCode, setHaveCode] = useState('');
  const [haveCodeError, setHaveCodeError] = useState(false);
  const quoteSeq = useRef(0);

  const hasSelection = kind === 'CONSULTATIONS' || (kind === 'COURSES' ? selected.length > 0 : !!bundleSlug);
  const recipientEmailValid = EMAIL_RE.test(recipientEmail.trim());

  // Ціну рахує сервер. Запит — із затримкою, щоб не смикати його на кожну літеру пошти.
  useEffect(() => {
    if (!hasSelection) { setQuote(null); return; }
    const seq = ++quoteSeq.current;
    setQuoteLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/gift', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'quote', kind, courseSlugs: selected, bundleSlug,
            promoCode: kind === 'CONSULTATIONS' ? '' : promoCode,
            recipientEmail: delivery === 'TO_RECIPIENT' && recipientEmailValid ? recipientEmail.trim() : '',
          }),
        });
        const data = (await res.json().catch(() => ({}))) as Quote & { error?: string };
        if (seq !== quoteSeq.current) return;
        setQuote(res.ok && Array.isArray(data.lines) ? data : null);
      } catch {
        if (seq === quoteSeq.current) setQuote(null);
      } finally {
        if (seq === quoteSeq.current) setQuoteLoading(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [kind, selected, bundleSlug, promoCode, delivery, recipientEmail, recipientEmailValid, hasSelection]);

  const validityText = useMemo(
    () => t.validity.replace('{months}', String(validityMonths)).replace('{monthsWord}', pluralForms(locale, validityMonths, t.monthsForms)),
    [t.validity, t.monthsForms, validityMonths, locale],
  );

  // Що буде написано на сертифікаті — тими самими словами, що й у PDF (він українською
  // для всіх мов сайту): один курс — його назва, кілька — «N онлайн-курсів Інституту».
  const previewTitle = useMemo(() => {
    if (kind === 'CONSULTATIONS') return '3 консультації з психологом';
    if (kind === 'BUNDLE') return bundles.find((b) => b.slug === bundleSlug)?.title ?? '';
    if (selected.length === 1) return courses.find((c) => c.slug === selected[0])?.title ?? '';
    if (selected.length > 1) return `${selected.length} ${pluralUk(selected.length, 'онлайн-курс', 'онлайн-курси', 'онлайн-курсів')} Інституту`;
    return '';
  }, [kind, bundles, bundleSlug, courses, selected]);

  const toggleCourse = (slug: string) =>
    setSelected((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]));

  const canPay =
    hasSelection && !!quote && !submitting &&
    buyerName.trim().length >= 2 && EMAIL_RE.test(buyerEmail.trim()) &&
    (delivery === 'TO_BUYER' || (recipientEmailValid && (deliverMode === 'now' || !!deliverOn)));

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!canPay) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/gift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create', kind, courseSlugs: selected, bundleSlug,
          promoCode: kind === 'CONSULTATIONS' ? '' : promoCode,
          buyerName, buyerEmail, buyerPhone, delivery,
          recipientName, recipientEmail: delivery === 'TO_RECIPIENT' ? recipientEmail : '',
          message, locale,
          deliverOn: delivery === 'TO_RECIPIENT' && deliverMode === 'later' ? deliverOn : '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { orderReference?: string; amount?: number; error?: string };
      if (!res.ok || !data.orderReference) throw new Error(data.error || t.payError);

      const payRes = await fetch('/api/wayforpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderReference: data.orderReference, amount: data.amount, productName: t.metaTitle,
          productPrice: data.amount, productCount: 1, clientEmail: buyerEmail.trim(), clientName: buyerName.trim(),
        }),
      });
      if (!payRes.ok) throw new Error(t.payError);
      const payData = (await payRes.json()) as Record<string, unknown>;
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = 'https://secure.wayforpay.com/pay';
      form.style.display = 'none';
      for (const [key, value] of Object.entries(payData)) {
        for (const v of Array.isArray(value) ? value : [value]) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = key;
          input.value = String(v);
          form.appendChild(input);
        }
      }
      document.body.appendChild(form);
      form.submit();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t.payError);
      setSubmitting(false);
    }
  }

  function goToCode(e: React.FormEvent) {
    e.preventDefault();
    const code = normalizeGiftCode(haveCode);
    if (!code) { setHaveCodeError(true); return; }
    router.push(`/gift/${code}`);
  }

  const input = 'block w-full px-3.5 py-3 border border-gray-200 rounded-lg bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-[#D4A017] focus:border-transparent';
  const label = 'block text-sm font-medium text-gray-700 mb-1.5';
  const hint = 'mt-1 text-xs text-gray-500';
  const card = 'bg-white rounded-2xl border border-[rgba(28,58,46,0.08)] shadow-[0_2px_12px_rgba(28,58,46,0.04)] p-5 sm:p-7';
  const tabBtn = (active: boolean) =>
    `px-4 py-2 rounded-full text-sm font-semibold border transition-colors ${
      active ? 'bg-[#1C3A2E] border-[#1C3A2E] text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-[#D4A017]'
    }`;
  const choice = (active: boolean) =>
    `w-full text-left rounded-xl border px-4 py-3 transition-colors cursor-pointer ${
      active ? 'border-[#D4A017] bg-[#FBF5E6]' : 'border-gray-200 bg-white hover:border-[#D4A017]/60'
    }`;

  return (
    <main style={{ background: '#FAF6F0' }} className="min-h-screen">
      {/* Hero */}
      <section style={{ background: 'linear-gradient(160deg, #12281F 0%, #1C3A2E 100%)' }} className="px-5 py-12 sm:py-16">
        <div className="max-w-5xl mx-auto grid gap-8 md:grid-cols-[1fr_340px] items-end">
          <div>
            <p className="text-[11px] tracking-[0.25em] uppercase font-semibold mb-4" style={{ color: '#D4A843' }}>◆ {t.eyebrow}</p>
            <h1 className="text-4xl sm:text-5xl font-bold leading-tight" style={{ color: '#F5EBD6' }}>{t.title}</h1>
            <p className="mt-4 text-base sm:text-lg leading-relaxed max-w-xl" style={{ color: 'rgba(245,235,214,0.82)' }}>{t.lead}</p>
            <p className="mt-3 text-sm" style={{ color: '#F2C76D' }} data-gift-validity>{validityText}</p>
            {t.languageNote && <p className="mt-2 text-sm" style={{ color: 'rgba(245,235,214,0.7)' }}>{t.languageNote}</p>}
          </div>
          <form onSubmit={goToCode} className="rounded-2xl p-5" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(212,168,67,0.35)' }}>
            <label htmlFor="have-code" className="block text-sm font-semibold mb-2" style={{ color: '#F5EBD6' }}>{t.haveCodeTitle}</label>
            <div className="flex gap-2">
              <input id="have-code" value={haveCode} onChange={(e) => { setHaveCode(e.target.value); setHaveCodeError(false); }}
                placeholder={t.haveCodePlaceholder} autoComplete="off"
                className="flex-1 min-w-0 px-3 py-2.5 rounded-lg bg-white text-[15px] uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-[#D4A017]" />
              <button type="submit" className="px-4 py-2.5 rounded-lg text-sm font-bold whitespace-nowrap" style={{ background: GOLD, color: 'white' }}>{t.haveCodeButton}</button>
            </div>
            {haveCodeError && <p className="mt-2 text-xs" style={{ color: '#fca5a5' }}>{t.haveCodeError}</p>}
          </form>
        </div>
      </section>

      <form onSubmit={pay} className="max-w-5xl mx-auto px-5 py-10 grid gap-6 lg:grid-cols-[1fr_340px] items-start">
        <div className="space-y-6">
          {/* 1. Що подарувати */}
          <section className={card}>
            <h2 className="text-xl font-bold mb-4" style={{ color: GREEN }}>{t.step1}</h2>
            <div className="flex flex-wrap gap-2 mb-4">
              <button type="button" className={tabBtn(kind === 'COURSES')} onClick={() => setKind('COURSES')}>{t.tabCourses}</button>
              {bundles.length > 0 && <button type="button" className={tabBtn(kind === 'BUNDLE')} onClick={() => setKind('BUNDLE')}>{t.tabBundle}</button>}
              <button type="button" className={tabBtn(kind === 'CONSULTATIONS')} onClick={() => setKind('CONSULTATIONS')}>{t.tabConsultations}</button>
            </div>

            {kind === 'COURSES' && (
              <>
                <p className="text-sm text-gray-500 mb-3">{t.coursesHint}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {courses.map((c) => {
                    const active = selected.includes(c.slug);
                    return (
                      <label key={c.slug} className={choice(active)}>
                        <span className="flex items-start gap-3">
                          <input type="checkbox" checked={active} onChange={() => toggleCourse(c.slug)} className="mt-1 w-4 h-4 accent-[#D4A017]" />
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold" style={{ color: GREEN }}>{c.icon} {c.title}</span>
                            <span className="block text-sm text-gray-600 mt-0.5 tabular-nums">{c.price.toLocaleString('uk-UA')} {t.currency}</span>
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}

            {kind === 'BUNDLE' && (
              <>
                <p className="text-sm text-gray-500 mb-3">{t.bundleHint}</p>
                <div className="space-y-2">
                  {bundles.map((b) => {
                    const active = bundleSlug === b.slug;
                    return (
                      <label key={b.slug} className={choice(active)}>
                        <span className="flex items-start gap-3">
                          <input type="radio" name="bundle" checked={active} onChange={() => setBundleSlug(b.slug)} className="mt-1 w-4 h-4 accent-[#D4A017]" />
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold" style={{ color: GREEN }}>{b.title}</span>
                            <span className="block text-xs text-gray-500 mt-0.5">
                              {b.courses.join(' · ')}
                              {b.choiceCount > 0 ? ` · ${t.bundleChoice.replace('{n}', String(b.choiceCount)).replace('{freeCourses}', pluralForms(locale, b.choiceCount, t.freeCoursesForms))}` : ''}
                            </span>
                            <span className="block text-sm text-gray-700 mt-1 tabular-nums">{b.price.toLocaleString('uk-UA')} {t.currency}</span>
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}

            {kind === 'CONSULTATIONS' && (
              <div className="rounded-xl border border-[#D4A017] bg-[#FBF5E6] px-4 py-4">
                <p className="text-base font-semibold" style={{ color: GREEN }}>{t.consultationsTitle}</p>
                <p className="text-sm text-gray-600 mt-1.5 leading-relaxed">{t.consultationsText}</p>
                <p className="text-lg font-bold mt-2 tabular-nums" style={{ color: GREEN }}>{consultationsPrice.toLocaleString('uk-UA')} {t.currency}</p>
              </div>
            )}
          </section>

          {/* 2. Як вручити */}
          <section className={card}>
            <h2 className="text-xl font-bold mb-4" style={{ color: GREEN }}>{t.step2}</h2>
            <div className="grid gap-2 sm:grid-cols-2 mb-5">
              <label className={choice(delivery === 'TO_RECIPIENT')}>
                <span className="flex items-start gap-3">
                  <input type="radio" name="delivery" checked={delivery === 'TO_RECIPIENT'} onChange={() => setDelivery('TO_RECIPIENT')} className="mt-1 w-4 h-4 accent-[#D4A017]" />
                  <span>
                    <span className="block text-sm font-semibold" style={{ color: GREEN }}>{t.deliverRecipient}</span>
                    <span className="block text-xs text-gray-500 mt-1">{t.deliverRecipientHint}</span>
                  </span>
                </span>
              </label>
              <label className={choice(delivery === 'TO_BUYER')}>
                <span className="flex items-start gap-3">
                  <input type="radio" name="delivery" checked={delivery === 'TO_BUYER'} onChange={() => setDelivery('TO_BUYER')} className="mt-1 w-4 h-4 accent-[#D4A017]" />
                  <span>
                    <span className="block text-sm font-semibold" style={{ color: GREEN }}>{t.deliverBuyer}</span>
                    <span className="block text-xs text-gray-500 mt-1">{t.deliverBuyerHint}</span>
                  </span>
                </span>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="gift-recipient-name" className={label}>{t.recipientName}</label>
                <input id="gift-recipient-name" className={input} maxLength={GIFT_NAME_MAX} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
                <p className={hint}>{t.recipientNameHint}</p>
              </div>
              {delivery === 'TO_RECIPIENT' && (
                <div>
                  <label htmlFor="gift-recipient-email" className={label}>{t.recipientEmail} <span className="text-red-500">*</span></label>
                  <input id="gift-recipient-email" type="email" required className={input} value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="name@gmail.com" />
                </div>
              )}
            </div>
            {delivery === 'TO_RECIPIENT' && (
              <fieldset className="mt-4" data-gift-deliver-when>
                <legend className={label}>{t.deliverWhen}</legend>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="deliver-when" checked={deliverMode === 'now'} onChange={() => setDeliverMode('now')} className="w-4 h-4 accent-[#D4A017]" />
                    {t.deliverNow}
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="deliver-when" checked={deliverMode === 'later'} onChange={() => setDeliverMode('later')} className="w-4 h-4 accent-[#D4A017]" />
                    {t.deliverLater}
                  </label>
                  {deliverMode === 'later' && (
                    <input id="gift-deliver-on" type="date" required aria-label={t.deliverLater} value={deliverOn}
                      min={kyivDateOffset(1)} max={kyivDateOffset(maxDeliverDays)} onChange={(e) => setDeliverOn(e.target.value)}
                      className="px-3 py-2 border border-gray-200 rounded-lg bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-[#D4A017] focus:border-transparent" />
                  )}
                </div>
                {deliverMode === 'later' && <p className={hint}>{t.deliverLaterHint}</p>}
              </fieldset>
            )}
            <div className="mt-4">
              <label htmlFor="gift-message" className={label}>{t.message}</label>
              <textarea id="gift-message" className={`${input} min-h-[84px]`} maxLength={GIFT_MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
              <p className={hint}>{t.messageHint}</p>
            </div>

            {quote && quote.ownedByRecipient.length > 0 && delivery === 'TO_RECIPIENT' && (
              <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-gift-owned-warning>
                <p className="font-semibold">{t.ownedWarningTitle}</p>
                <ul className="list-disc pl-5 mt-1">{quote.ownedByRecipient.map((x) => <li key={x}>{x}</li>)}</ul>
                <p className="mt-1">{t.ownedWarningText}</p>
              </div>
            )}
          </section>

          {/* 3. Дані покупця */}
          <section className={card}>
            <h2 className="text-xl font-bold mb-4" style={{ color: GREEN }}>{t.step3}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="gift-buyer-name" className={label}>{t.buyerName} <span className="text-red-500">*</span></label>
                <input id="gift-buyer-name" required className={input} maxLength={GIFT_NAME_MAX} value={buyerName} onChange={(e) => setBuyerName(e.target.value)} autoComplete="name" />
              </div>
              <div>
                <label htmlFor="gift-buyer-phone" className={label}>{t.buyerPhone} <span className="text-gray-400 font-normal">({t.optional})</span></label>
                <input id="gift-buyer-phone" type="tel" className={input} value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} autoComplete="tel" placeholder="+380" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="gift-buyer-email" className={label}>{t.buyerEmail} <span className="text-red-500">*</span></label>
                <input id="gift-buyer-email" type="email" required className={input} value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} autoComplete="email" placeholder="name@gmail.com" />
                <p className={hint}>{t.buyerEmailHint}</p>
              </div>
            </div>
          </section>
        </div>

        {/* Підсумок */}
        <aside className={`${card} lg:sticky lg:top-24`} data-gift-summary>
          <h2 className="text-lg font-bold mb-3" style={{ color: GREEN }}>{t.summary}</h2>
          {hasSelection && previewTitle && (
            <figure className="mb-4" data-gift-preview>
              <div
                lang="uk"
                className="relative flex flex-col items-center justify-center rounded-lg px-4 py-5 text-center"
                style={{ aspectRatio: '1.414 / 1', background: '#12281F', boxShadow: 'inset 0 0 0 5px #12281F, inset 0 0 0 6px #D4A843' }}
              >
                <span className="text-[8px] font-semibold tracking-[0.3em]" style={{ color: '#D4A843' }}>UIMP</span>
                <span className="mt-1.5 text-[17px] leading-tight" style={{ color: '#F5EBD6', fontFamily: 'Georgia, "Times New Roman", serif' }}>Подарунковий сертифікат</span>
                <span className="my-2 block h-px w-10" style={{ background: '#D4A843' }} />
                <span className="line-clamp-2 text-[12.5px] leading-snug" style={{ color: '#F2C76D', fontFamily: 'Georgia, "Times New Roman", serif' }}>{previewTitle}</span>
                {recipientName.trim() && (
                  <span className="mt-2 max-w-full truncate text-[11.5px]" style={{ color: '#F5EBD6', fontFamily: 'Georgia, "Times New Roman", serif' }}>Для: {recipientName.trim()}</span>
                )}
                {message.trim() && (
                  <span className="mt-1 line-clamp-2 text-[10px] italic leading-snug" style={{ color: 'rgba(245,235,214,0.7)', fontFamily: 'Georgia, "Times New Roman", serif' }}>«{message.trim()}»</span>
                )}
              </div>
              <figcaption className="mt-1.5 text-center text-[11px] text-gray-400">{t.previewLabel}</figcaption>
            </figure>
          )}
          {!hasSelection ? (
            <p className="text-sm text-gray-500">{t.summaryEmpty}</p>
          ) : (
            <>
              <ul className="space-y-2 text-sm text-gray-700">
                {(quote?.lines ?? []).map((l) => (
                  <li key={l.title} className="flex justify-between gap-3">
                    <span>{l.title}</span>
                    <span className="whitespace-nowrap tabular-nums">
                      {l.price !== l.basePrice && <s className="text-gray-400 mr-1.5">{l.basePrice.toLocaleString('uk-UA')}</s>}
                      {l.price.toLocaleString('uk-UA')} {t.currency}
                    </span>
                  </li>
                ))}
              </ul>

              {kind !== 'CONSULTATIONS' && (
                <div className="mt-4">
                  <label htmlFor="gift-promo" className={label}>{t.promo}</label>
                  <div className="flex gap-2">
                    <input id="gift-promo" className={`${input} uppercase py-2.5`} value={promoInput} onChange={(e) => setPromoInput(e.target.value)} autoComplete="off" />
                    <button type="button" onClick={() => setPromoCode(promoInput.trim())} disabled={!promoInput.trim() && !promoCode}
                      className="px-3.5 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: GOLD }}>
                      {t.promoApply}
                    </button>
                  </div>
                  {promoCode && quote?.promoApplied && <p className="mt-1 text-xs text-amber-700">✓ {t.promoApplied}</p>}
                  {promoCode && quote?.promoRejected && <p className="mt-1 text-xs text-red-600">{t.promoRejected}</p>}
                </div>
              )}

              <div className="mt-4 pt-3 border-t border-gray-200 flex justify-between items-baseline">
                <span className="font-bold" style={{ color: GREEN }}>{t.total}</span>
                <span className="text-2xl font-bold tabular-nums" style={{ color: GOLD }} data-gift-total>
                  {quote ? `${quote.total.toLocaleString('uk-UA')} ${t.currency}` : quoteLoading ? '…' : '—'}
                </span>
              </div>
              <p className="mt-2 text-xs text-gray-500">{validityText}</p>
            </>
          )}

          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          <button type="submit" disabled={!canPay}
            className="mt-4 w-full font-bold py-3.5 px-5 rounded-xl text-white text-base transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ background: GOLD }}>
            {submitting ? t.paying : t.pay}
          </button>
          <p className="mt-2 text-[11px] text-gray-400 text-center">
            {t.agree.split(/<link>|<\/link>/).map((part, i) =>
              i === 1 ? (
                <Link key={i} href="/offer" prefetch={false} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[#D4A017]">{part}</Link>
              ) : (
                <span key={i}>{part}</span>
              ),
            )}
          </p>
        </aside>
      </form>
    </main>
  );
}
