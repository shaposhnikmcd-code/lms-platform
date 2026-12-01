'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import type { GiftContent } from '../_content/uk';
import {
  pluralForms, pluralUk, kyivDateOffset, normalizeGiftCode, fillCountText, giftConsultationsLabel,
  GIFT_MESSAGE_MAX, GIFT_NAME_MAX, type GiftKind, type GiftConsultationPackage,
} from '@/lib/giftCertificateRules';

/// Сторінка купівлі подарункового сертифіката: перший екран із сертифікатом → що можна
/// подарувати → як це працює → конструктор (що подарувати → як вручити → дані покупця,
/// поруч підсумок із ціною, яку рахує сервер — `POST /api/gift` action=quote — і кнопка
/// оплати: створення сертифіката → WayForPay) → активація коду → часті питання.
/// Сертифікат на сторінці намальовано в кольорах справжнього PDF (темно-зелений із золотом).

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
  /// Варіанти сертифіката на консультації (кількість + ціна) — задає адмін; щонайменше один.
  consultationPackages: GiftConsultationPackage[];
  /// Чи продаються консультації на сайті (перемикач в адмінці). Ні — нема ні картки, ні
  /// вкладки, а тексти сторінки — без згадки про консультації (`t.noConsultations`).
  consultationsOnSite: boolean;
  initialConsultations: number;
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
const DEEP = '#142B22';
const GOLD = '#D4A843';
const GOLD_SOFT = '#F2C76D';
const GOLD_TEXT = '#8A6A1F';
const CREAM = '#F5EBD6';
/// Локальний шрифт із globals.css (є лише Regular та Italic — тому вага 400, без «жирного»).
const SERIF = '"CormorantGaramond", Georgia, "Times New Roman", serif';

/// Приклад на першому екрані. Сертифікат українською на всіх мовах сайту — як і PDF.
const SAMPLE = { title: 'Основи психології', name: 'Олена', message: 'З днем народження! Нехай це навчання стане для тебе відкриттям' };

/// Сертифікат у кольорах PDF: темно-зелене тло, подвійна золота рамка.
function CertificateCard({ title, name, message, size }: { title: string; name?: string; message?: string; size: 'hero' | 'summary' }) {
  const hero = size === 'hero';
  return (
    <div
      lang="uk"
      className="relative flex flex-col items-center justify-center text-center"
      style={{
        aspectRatio: '1.414 / 1',
        background: '#12281F',
        borderRadius: hero ? 10 : 8,
        padding: hero ? '9%' : '8%',
        boxShadow: hero
          ? 'inset 0 0 0 8px #12281F, inset 0 0 0 9px #D4A843, inset 0 0 0 13px #183227, inset 0 0 0 14px rgba(212,168,67,0.45), 0 40px 80px rgba(0,0,0,0.5)'
          : 'inset 0 0 0 5px #12281F, inset 0 0 0 6px #D4A843',
      }}
    >
      <span className="font-semibold" style={{ color: GOLD, fontSize: hero ? 11 : 8, letterSpacing: '0.34em' }}>UIMP</span>
      <span style={{ color: CREAM, fontFamily: SERIF, fontSize: hero ? 'clamp(20px, 2.4vw, 30px)' : 18, lineHeight: 1.1, marginTop: hero ? 10 : 6 }}>
        Подарунковий сертифікат
      </span>
      <span className="block h-px" style={{ background: GOLD, width: hero ? 64 : 40, margin: hero ? '16px 0' : '8px 0' }} />
      <span className="line-clamp-2" style={{ color: GOLD_SOFT, fontFamily: SERIF, fontSize: hero ? 'clamp(18px, 2vw, 25px)' : 14, lineHeight: 1.2 }}>{title}</span>
      {name && (
        <span className="max-w-full truncate" style={{ color: CREAM, fontFamily: SERIF, fontSize: hero ? 17 : 12, marginTop: hero ? 14 : 8 }}>Для: {name}</span>
      )}
      {message && (
        <span className="line-clamp-2 italic" style={{ color: 'rgba(245,235,214,0.72)', fontFamily: SERIF, fontSize: hero ? 16 : 11, lineHeight: 1.35, marginTop: hero ? 8 : 4 }}>«{message}»</span>
      )}
    </div>
  );
}

const Icon = {
  clock: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={GOLD} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  mail: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={GOLD} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>,
  calendar: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={GOLD} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4" /></svg>,
  book: (c: string) => <svg aria-hidden="true" width="42" height="42" viewBox="0 0 48 48" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 10c6-2 12-2 18 2 6-4 12-4 18-2v28c-6-2-12-2-18 2-6-4-12-4-18-2V10Z" /><path d="M24 12v28" /></svg>,
  stack: (c: string) => <svg aria-hidden="true" width="42" height="42" viewBox="0 0 48 48" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="26" height="32" rx="3" /><path d="M14 14h26v26a3 3 0 0 1-3 3H17" /><path d="M14 20h12M14 26h12" /></svg>,
  talk: (c: string) => <svg aria-hidden="true" width="42" height="42" viewBox="0 0 48 48" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 12a4 4 0 0 1 4-4h18a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H20l-8 6v-6a4 4 0 0 1-4-4V12Z" /><path d="M38 18a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4v5l-6-5h-8" /></svg>,
};

export default function GiftPurchaseClient({
  content: t, locale, courses, bundles, validityMonths, maxDeliverDays, consultationPackages, consultationsOnSite, initialConsultations, initialKind, initialCourse, initialBundle,
}: Props) {
  const router = useRouter();
  const [kind, setKind] = useState<GiftKind>(initialKind);
  const [selected, setSelected] = useState<string[]>(initialCourse ? [initialCourse] : []);
  const [bundleSlug, setBundleSlug] = useState<string | null>(initialBundle);
  const [consultCount, setConsultCount] = useState<number>(initialConsultations);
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
  /// Для якої кількості консультацій порахована відповідь сервера (інакше стара ціна лишалась під новим вибором).
  const [quoteConsultCount, setQuoteConsultCount] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /// Сервер не порахував ціну, бо обраного варіанта консультацій уже нема.
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [haveCode, setHaveCode] = useState('');
  const [haveCodeError, setHaveCodeError] = useState(false);
  const quoteSeq = useRef(0);

  const hasSelection = kind === 'CONSULTATIONS' || (kind === 'COURSES' ? selected.length > 0 : !!bundleSlug);
  const recipientEmailValid = EMAIL_RE.test(recipientEmail.trim());

  // Ціну рахує сервер. Запит — із затримкою, щоб не смикати його на кожну літеру пошти.
  useEffect(() => {
    if (!hasSelection) { setQuote(null); setQuoteError(null); return; }
    const seq = ++quoteSeq.current;
    const askedCount = consultCount;
    setQuoteLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/gift', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'quote', kind, courseSlugs: selected, bundleSlug, consultationsCount: consultCount,
            promoCode: kind === 'CONSULTATIONS' ? '' : promoCode,
            recipientEmail: delivery === 'TO_RECIPIENT' && recipientEmailValid ? recipientEmail.trim() : '',
          }),
        });
        const data = (await res.json().catch(() => ({}))) as Quote & { error?: string; code?: string };
        if (seq !== quoteSeq.current) return;
        setQuote(res.ok && Array.isArray(data.lines) ? data : null);
        setQuoteConsultCount(askedCount);
        setQuoteError(!res.ok && data.code === 'consultations_package_unavailable' ? t.consultationsUnavailable : null);
      } catch {
        if (seq === quoteSeq.current) setQuote(null);
      } finally {
        if (seq === quoteSeq.current) setQuoteLoading(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [kind, selected, bundleSlug, consultCount, promoCode, delivery, recipientEmail, recipientEmailValid, hasSelection, t.consultationsUnavailable]);

  const validityText = useMemo(
    () => t.validity.replace('{months}', String(validityMonths)).replace('{monthsWord}', pluralForms(locale, validityMonths, t.monthsForms)),
    [t.validity, t.monthsForms, validityMonths, locale],
  );

  // Що буде написано на сертифікаті — тими самими словами, що й у PDF (він українською
  // для всіх мов сайту): один курс — його назва, кілька — «N онлайн-курсів Інституту».
  const previewTitle = useMemo(() => {
    if (kind === 'CONSULTATIONS') return giftConsultationsLabel(consultCount);
    if (kind === 'BUNDLE') return bundles.find((b) => b.slug === bundleSlug)?.title ?? '';
    if (selected.length === 1) return courses.find((c) => c.slug === selected[0])?.title ?? '';
    if (selected.length > 1) return `${selected.length} ${pluralUk(selected.length, 'онлайн-курс', 'онлайн-курси', 'онлайн-курсів')} Інституту`;
    return '';
  }, [kind, bundles, bundleSlug, courses, selected, consultCount]);

  /// Тексти про консультації з числом обраного варіанта і правильною формою слова.
  const consultForms = { consultations: t.consultationsForms, consultationsAcc: t.consultationsAccForms, meetings: t.meetingsForms };
  const consultText = (tpl: string, n: number) => fillCountText(tpl, locale, n, consultForms);
  const consultPkg = consultationPackages.find((p) => p.count === consultCount) ?? consultationPackages[0];

  const toggleCourse = (slug: string) =>
    setSelected((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]));

  // Консультації: назва й ціна варіанта — одразу з даних сторінки; відповідь сервера лише підтверджує
  // (інша сума — показуємо її). Відповідь на інший варіант, ніж обраний зараз, не береться.
  const isConsult = kind === 'CONSULTATIONS';
  const confirmedQuote = isConsult ? (quoteConsultCount === consultCount ? quote : null) : quote;
  const summaryLines = confirmedQuote?.lines ?? (isConsult && consultPkg && !quoteError
    ? [{ title: giftConsultationsLabel(consultCount), basePrice: consultPkg.price, price: consultPkg.price }]
    : []);
  const summaryTotal = confirmedQuote ? confirmedQuote.total : isConsult && consultPkg && !quoteError ? consultPkg.price : null;

  const canPay =
    hasSelection && !!confirmedQuote && !submitting &&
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
          action: 'create', kind, courseSlugs: selected, bundleSlug, consultationsCount: consultCount,
          promoCode: kind === 'CONSULTATIONS' ? '' : promoCode,
          buyerName, buyerEmail, buyerPhone, delivery,
          recipientName, recipientEmail: delivery === 'TO_RECIPIENT' ? recipientEmail : '',
          message, locale,
          deliverOn: delivery === 'TO_RECIPIENT' && deliverMode === 'later' ? deliverOn : '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { orderReference?: string; amount?: number; error?: string; code?: string };
      if (data.code === 'consultations_package_unavailable') throw new Error(t.consultationsUnavailable);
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

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const chooseKind = (k: GiftKind) => { setKind(k); scrollTo('gift-builder'); };

  const money = (n: number) => `${n.toLocaleString('uk-UA')} ${t.currency}`;
  const from = (n: number) => t.priceFrom.replace('{price}', money(n));
  const minCourse = courses.length ? Math.min(...courses.map((c) => c.price)) : 0;
  const minBundle = bundles.length ? Math.min(...bundles.map((b) => b.price)) : 0;
  const consultMany = consultationPackages.length > 1;
  const consultMin = consultationPackages[0];
  const consultMax = consultationPackages[consultationPackages.length - 1];
  const minConsult = Math.min(...consultationPackages.map((p) => p.price));
  const [titleBefore, titleEm, titleAfter] = t.heroTitle.split(/<em>|<\/em>/);
  /// «1. Що подарувати» → номер окремо золотим, назва поруч.
  const stepParts = (s: string) => { const m = s.match(/^(\d+)\.\s*(.*)$/); return m ? { n: m[1], text: m[2] } : { n: '', text: s }; };

  const input = 'block w-full px-4 py-3.5 border border-[#D8CFBF] rounded-xl bg-[#FFFDF9] text-base text-[#1C3A2E] focus:outline-none focus:ring-2 focus:ring-[#D4A843] focus:border-transparent';
  const label = 'block text-sm font-semibold text-[#1C3A2E] mb-2';
  const hint = 'mt-1.5 text-[13px] leading-relaxed text-[#5F6F67]';
  const card = 'bg-white rounded-[20px] border border-[#E9E2D6] p-6 sm:p-8';
  const h2 = 'text-[clamp(32px,4vw,50px)] leading-[1.05] text-[#1C3A2E]';
  const tabBtn = (active: boolean) =>
    `min-h-[44px] px-5 rounded-[10px] text-[15px] font-semibold transition-colors ${active ? 'bg-[#1C3A2E] text-white' : 'text-[#1C3A2E] hover:bg-white'}`;
  const choice = (active: boolean) =>
    `block w-full text-left rounded-[14px] border-2 px-4 py-4 transition-colors cursor-pointer ${
      active ? 'border-[#B8891F] bg-[#FBF3DF]' : 'border-[#E9E2D6] bg-white hover:border-[#D4A843]'
    }`;
  const StepTitle = ({ text }: { text: string }) => {
    const p = stepParts(text);
    return (
      <h3 className="flex items-baseline gap-3 mb-5">
        {p.n && <span style={{ fontFamily: SERIF, color: '#B8891F', fontSize: 34, lineHeight: 1 }}>{p.n}</span>}
        <span className="text-[21px] font-bold text-[#1C3A2E]">{p.text}</span>
      </h3>
    );
  };

  const kinds: { k: GiftKind; title: string; text: string; meta: string; price: string; icon: (c: string) => React.ReactNode }[] = [
    { k: 'COURSES', title: t.kindCourseTitle, text: t.kindCourseText, meta: t.kindCourseMeta.replace('{n}', String(courses.length)), price: from(minCourse), icon: Icon.book },
    ...(bundles.length > 0
      ? [{ k: 'BUNDLE' as GiftKind, title: t.kindBundleTitle, text: t.kindBundleText, meta: t.kindBundleMeta.replace('{n}', String(bundles.length)), price: from(minBundle), icon: Icon.stack }]
      : []),
    ...(consultationsOnSite
      ? [{
          k: 'CONSULTATIONS' as GiftKind,
          title: t.kindConsultTitle,
          text: consultMany ? t.kindConsultTextMany : consultText(t.kindConsultText, consultMin.count),
          meta: consultMany
            ? consultText(t.kindConsultMetaRange, consultMax.count).replace('{min}', String(consultMin.count)).replace('{max}', String(consultMax.count))
            : consultText(t.kindConsultMeta, consultMin.count),
          price: consultMany ? from(minConsult) : money(consultMin.price),
          icon: Icon.talk,
        }]
      : []),
  ];
  /// Тексти, що згадують консультації поза вкладкою: без продажу консультацій — інші.
  const copy = consultationsOnSite ? t : { ...t, ...t.noConsultations };
  /// Середня з трьох карток — темна; коли пакетів немає і карток дві, обидві світлі.
  const darkIndex = kinds.length === 3 ? 1 : -1;

  return (
    <main style={{ background: '#FAF6F0' }} className="min-h-screen">
      {/* Перший екран */}
      <section style={{ background: DEEP }} className="relative overflow-hidden">
        <svg aria-hidden="true" viewBox="0 0 900 900" className="pointer-events-none absolute -right-44 -top-40 h-[980px] w-[980px] opacity-50">
          <g fill="none" stroke={GOLD} strokeWidth="1">
            <circle cx="450" cy="450" r="120" opacity="0.55" /><circle cx="450" cy="450" r="190" opacity="0.42" />
            <circle cx="450" cy="450" r="260" opacity="0.32" /><circle cx="450" cy="450" r="330" opacity="0.22" /><circle cx="450" cy="450" r="400" opacity="0.14" />
          </g>
        </svg>
        <div className="relative max-w-[1280px] mx-auto px-5 sm:px-8 py-14 sm:py-20 lg:py-24 flex flex-wrap items-center gap-x-14 gap-y-12">
          <div className="flex-[1_1_480px] min-w-0">
            <p className="flex items-center gap-3 text-[12px] tracking-[0.28em] uppercase font-semibold" style={{ color: GOLD_SOFT }}>
              <span className="inline-block h-px w-9" style={{ background: GOLD }} />{t.heroEyebrow}
            </p>
            <h1 className="mt-6 text-[clamp(42px,6vw,82px)] leading-[0.98]" style={{ color: '#FAF6F0', fontFamily: SERIF }}>
              {titleBefore}<em className="italic" style={{ color: GOLD_SOFT }}>{titleEm}</em>{titleAfter}
            </h1>
            <p className="mt-6 text-[18px] sm:text-[19px] leading-relaxed max-w-[540px]" style={{ color: '#D5DDD8' }}>{copy.heroLead}</p>
            {t.languageNote && <p className="mt-3 text-sm max-w-[540px]" style={{ color: '#B9C6BF' }}>{t.languageNote}</p>}
            <div className="mt-9 flex flex-wrap gap-3.5">
              <button type="button" onClick={() => scrollTo('gift-builder')}
                className="min-h-[56px] px-8 rounded-xl text-[17px] font-bold transition-transform hover:-translate-y-0.5"
                style={{ background: GOLD, color: DEEP, boxShadow: '0 10px 30px rgba(212,168,67,0.28)' }}>
                {t.heroCta}
              </button>
              <button type="button" onClick={() => scrollTo('gift-activate')}
                className="min-h-[56px] px-6 rounded-xl text-[16px] font-semibold transition-colors hover:bg-white/10"
                style={{ color: '#FAF6F0', border: '1px solid rgba(250,246,240,0.35)' }}>
                {t.heroActivate}
              </button>
            </div>
            <ul className="mt-12 flex flex-wrap gap-x-10 gap-y-3.5 text-sm" style={{ color: '#B9C6BF' }}>
              <li className="flex items-center gap-2.5" data-gift-validity>{Icon.clock}{validityText}</li>
              <li className="flex items-center gap-2.5">{Icon.mail}{t.factPdf}</li>
              <li className="flex items-center gap-2.5">{Icon.calendar}{t.factDay}</li>
            </ul>
          </div>

          <div className="flex-[1_1_420px] min-w-0 flex justify-center py-6" aria-hidden="true">
            <div className="relative w-full max-w-[540px]">
              <div className="absolute inset-0 rounded-[10px]" style={{ background: '#FBF7EE', transform: 'rotate(5deg) translate(22px, 16px)', boxShadow: '0 30px 60px rgba(0,0,0,0.35)' }} />
              <div className="relative" style={{ transform: 'rotate(-3deg)' }}>
                <CertificateCard size="hero" title={SAMPLE.title} name={SAMPLE.name} message={SAMPLE.message} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Що можна подарувати */}
      <section className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-16 sm:pt-24">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <h2 className={h2} style={{ fontFamily: SERIF }}>{t.kindsTitle}</h2>
          <p className="text-base leading-relaxed text-[#47594F] max-w-[440px]">{copy.kindsLead}</p>
        </div>
        <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {kinds.map((kd, i) => {
            const dark = i === darkIndex;
            return (
              <button key={kd.k} type="button" onClick={() => chooseKind(kd.k)}
                className={`group text-left rounded-[20px] p-8 flex flex-col gap-3.5 transition-transform hover:-translate-y-1 ${dark ? '' : 'bg-white border border-[#E9E2D6]'}`}
                style={dark ? { background: GREEN, color: '#FAF6F0' } : { color: GREEN }}>
                {kd.icon(dark ? GOLD_SOFT : '#B8891F')}
                <span className="mt-1.5 text-[32px] leading-tight" style={{ fontFamily: SERIF }}>{kd.title}</span>
                <span className="text-[15.5px] leading-relaxed" style={{ color: dark ? '#D5DDD8' : '#47594F' }}>{kd.text}</span>
                <span className="mt-auto pt-5 flex items-baseline justify-between gap-4 border-t" style={{ borderColor: dark ? 'rgba(250,246,240,0.18)' : '#EFE9DD' }}>
                  <span className="text-[13px]" style={{ color: dark ? '#B9C6BF' : '#5F6F67' }}>{kd.meta}</span>
                  <span className="text-xl font-bold tabular-nums whitespace-nowrap" style={dark ? { color: GOLD_SOFT } : undefined}>{kd.price}</span>
                </span>
                <span className="text-sm font-semibold underline underline-offset-4 decoration-transparent group-hover:decoration-current" style={{ color: dark ? GOLD_SOFT : GOLD_TEXT }}>{t.kindChoose} →</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Як це працює */}
      <section className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-16 sm:pt-20">
        <ol className="grid gap-10 md:grid-cols-3">
          {[[t.how1Title, copy.how1Text], [t.how2Title, t.how2Text], [t.how3Title, t.how3Text]].map(([title, text], i) => (
            <li key={title} className="border-t border-[#1C3A2E] pt-5">
              <span className="block text-[66px] leading-none" style={{ fontFamily: SERIF, color: '#B8891F' }}>0{i + 1}</span>
              <span className="mt-4 block text-xl font-bold text-[#1C3A2E]">{title}</span>
              <span className="mt-2.5 block text-[15.5px] leading-relaxed text-[#47594F]">{text}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* Конструктор */}
      <section id="gift-builder" className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-16 sm:pt-24 scroll-mt-24">
        <h2 className={h2} style={{ fontFamily: SERIF }}>{t.builderTitle}</h2>
        <p className="mt-3 text-base text-[#47594F]">{t.builderLead}</p>

        <form onSubmit={pay} className="mt-10 grid gap-7 lg:grid-cols-[minmax(0,1fr)_400px] items-start">
          <div className="space-y-6 min-w-0">
            {/* 1. Що подарувати */}
            <section className={card}>
              <StepTitle text={t.step1} />
              <div className="inline-flex flex-wrap gap-1.5 rounded-[14px] bg-[#F4EEE3] p-1.5 mb-5">
                <button type="button" className={tabBtn(kind === 'COURSES')} aria-pressed={kind === 'COURSES'} onClick={() => setKind('COURSES')}>{t.tabCourses}</button>
                {bundles.length > 0 && <button type="button" className={tabBtn(kind === 'BUNDLE')} aria-pressed={kind === 'BUNDLE'} onClick={() => setKind('BUNDLE')}>{t.tabBundle}</button>}
                {consultationsOnSite && <button type="button" className={tabBtn(kind === 'CONSULTATIONS')} aria-pressed={kind === 'CONSULTATIONS'} onClick={() => setKind('CONSULTATIONS')}>{t.tabConsultations}</button>}
              </div>

              {kind === 'COURSES' && (
                <>
                  <p className="text-sm text-[#5F6F67] mb-4">{t.coursesHint}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {courses.map((c) => {
                      const active = selected.includes(c.slug);
                      return (
                        <label key={c.slug} className={choice(active)}>
                          <span className="flex items-center gap-3.5">
                            <input type="checkbox" checked={active} onChange={() => toggleCourse(c.slug)} className="w-5 h-5 shrink-0 accent-[#1C3A2E]" />
                            <span className="min-w-0">
                              <span className="block text-[15.5px] font-semibold leading-snug text-[#1C3A2E]">{c.title}</span>
                              <span className="block text-sm text-[#5F6F67] mt-0.5 tabular-nums">{money(c.price)}</span>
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
                  <p className="text-sm text-[#5F6F67] mb-4">{t.bundleHint}</p>
                  <div className="space-y-3">
                    {bundles.map((b) => {
                      const active = bundleSlug === b.slug;
                      return (
                        <label key={b.slug} className={choice(active)}>
                          <span className="flex items-start gap-3.5">
                            <input type="radio" name="bundle" checked={active} onChange={() => setBundleSlug(b.slug)} className="mt-1 w-5 h-5 shrink-0 accent-[#1C3A2E]" />
                            <span className="min-w-0">
                              <span className="block text-[15.5px] font-semibold leading-snug text-[#1C3A2E]">{b.title}</span>
                              <span className="block text-[13px] leading-relaxed text-[#5F6F67] mt-1">
                                {b.courses.join(' · ')}
                                {b.choiceCount > 0 ? ` · ${t.bundleChoice.replace('{n}', String(b.choiceCount)).replace('{freeCourses}', pluralForms(locale, b.choiceCount, t.freeCoursesForms))}` : ''}
                              </span>
                              <span className="block text-[15px] font-semibold text-[#1C3A2E] mt-1.5 tabular-nums">{money(b.price)}</span>
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}

              {kind === 'CONSULTATIONS' && !consultMany && (
                <div className="rounded-[14px] border-2 border-[#B8891F] bg-[#FBF3DF] px-5 py-5">
                  <p className="text-[26px] leading-tight text-[#1C3A2E]" style={{ fontFamily: SERIF }}>{consultText(t.consultationsTitle, consultPkg.count)}</p>
                  <p className="text-[15px] text-[#47594F] mt-2 leading-relaxed">{consultText(t.consultationsText, consultPkg.count)}</p>
                  <p className="text-xl font-bold mt-3 tabular-nums text-[#1C3A2E]">{money(consultPkg.price)}</p>
                </div>
              )}

              {kind === 'CONSULTATIONS' && consultMany && (
                <fieldset data-gift-consult-options>
                  <legend className="text-sm text-[#5F6F67] mb-4">{t.consultationsChoose}</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {consultationPackages.map((p) => {
                      const active = consultPkg.count === p.count;
                      return (
                        <label key={p.count} className={choice(active)} data-gift-consult-option={p.count}>
                          <span className="flex items-center gap-3.5">
                            <input type="radio" name="consultations" checked={active} onChange={() => setConsultCount(p.count)} className="w-5 h-5 shrink-0 accent-[#1C3A2E]" />
                            <span className="min-w-0">
                              <span className="block text-[15.5px] font-semibold leading-snug text-[#1C3A2E]">{consultText(t.consultationsTitle, p.count)}</span>
                              <span className="block text-sm text-[#5F6F67] mt-0.5 tabular-nums">{money(p.price)}</span>
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-[15px] text-[#47594F] mt-4 leading-relaxed">{consultText(t.consultationsText, consultPkg.count)}</p>
                </fieldset>
              )}
            </section>

            {/* 2. Як вручити */}
            <section className={card}>
              <StepTitle text={t.step2} />
              <div className="grid gap-3 sm:grid-cols-2 mb-6">
                <label className={choice(delivery === 'TO_RECIPIENT')}>
                  <span className="flex items-start gap-3.5">
                    <input type="radio" name="delivery" checked={delivery === 'TO_RECIPIENT'} onChange={() => setDelivery('TO_RECIPIENT')} className="mt-0.5 w-5 h-5 shrink-0 accent-[#1C3A2E]" />
                    <span>
                      <span className="block text-base font-bold text-[#1C3A2E]">{t.deliverRecipient}</span>
                      <span className="block text-sm leading-relaxed text-[#47594F] mt-1.5">{t.deliverRecipientHint}</span>
                    </span>
                  </span>
                </label>
                <label className={choice(delivery === 'TO_BUYER')}>
                  <span className="flex items-start gap-3.5">
                    <input type="radio" name="delivery" checked={delivery === 'TO_BUYER'} onChange={() => setDelivery('TO_BUYER')} className="mt-0.5 w-5 h-5 shrink-0 accent-[#1C3A2E]" />
                    <span>
                      <span className="block text-base font-bold text-[#1C3A2E]">{t.deliverBuyer}</span>
                      <span className="block text-sm leading-relaxed text-[#47594F] mt-1.5">{t.deliverBuyerHint}</span>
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
                    <label htmlFor="gift-recipient-email" className={label}>{t.recipientEmail} <span className="text-red-600">*</span></label>
                    <input id="gift-recipient-email" type="email" required className={input} value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="name@gmail.com" />
                  </div>
                )}
              </div>
              {delivery === 'TO_RECIPIENT' && (
                <fieldset className="mt-5" data-gift-deliver-when>
                  <legend className={label}>{t.deliverWhen}</legend>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-[15px] text-[#1C3A2E]">
                    <label className="inline-flex items-center gap-2.5 cursor-pointer min-h-[44px]">
                      <input type="radio" name="deliver-when" checked={deliverMode === 'now'} onChange={() => setDeliverMode('now')} className="w-5 h-5 accent-[#1C3A2E]" />
                      {t.deliverNow}
                    </label>
                    <label className="inline-flex items-center gap-2.5 cursor-pointer min-h-[44px]">
                      <input type="radio" name="deliver-when" checked={deliverMode === 'later'} onChange={() => setDeliverMode('later')} className="w-5 h-5 accent-[#1C3A2E]" />
                      {t.deliverLater}
                    </label>
                    {deliverMode === 'later' && (
                      <input id="gift-deliver-on" type="date" required aria-label={t.deliverLater} value={deliverOn}
                        min={kyivDateOffset(1)} max={kyivDateOffset(maxDeliverDays)} onChange={(e) => setDeliverOn(e.target.value)}
                        className="px-4 py-3 border border-[#D8CFBF] rounded-xl bg-[#FFFDF9] text-base text-[#1C3A2E] focus:outline-none focus:ring-2 focus:ring-[#D4A843] focus:border-transparent" />
                    )}
                  </div>
                  {deliverMode === 'later' && <p className={hint}>{t.deliverLaterHint}</p>}
                </fieldset>
              )}
              <div className="mt-5">
                <label htmlFor="gift-message" className={label}>{t.message}</label>
                <textarea id="gift-message" className={`${input} min-h-[96px]`} maxLength={GIFT_MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
                <p className={hint}>{t.messageHint}</p>
              </div>

              {quote && quote.ownedByRecipient.length > 0 && delivery === 'TO_RECIPIENT' && (
                <div className="mt-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-gift-owned-warning>
                  <p className="font-semibold">{t.ownedWarningTitle}</p>
                  <ul className="list-disc pl-5 mt-1">{quote.ownedByRecipient.map((x) => <li key={x}>{x}</li>)}</ul>
                  <p className="mt-1">{t.ownedWarningText}</p>
                </div>
              )}
            </section>

            {/* 3. Дані покупця */}
            <section className={card}>
              <StepTitle text={t.step3} />
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="gift-buyer-name" className={label}>{t.buyerName} <span className="text-red-600">*</span></label>
                  <input id="gift-buyer-name" required className={input} maxLength={GIFT_NAME_MAX} value={buyerName} onChange={(e) => setBuyerName(e.target.value)} autoComplete="name" />
                </div>
                <div>
                  <label htmlFor="gift-buyer-phone" className={label}>{t.buyerPhone} <span className="text-[#5F6F67] font-normal">({t.optional})</span></label>
                  <input id="gift-buyer-phone" type="tel" className={input} value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} autoComplete="tel" placeholder="+380" />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="gift-buyer-email" className={label}>{t.buyerEmail} <span className="text-red-600">*</span></label>
                  <input id="gift-buyer-email" type="email" required className={input} value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} autoComplete="email" placeholder="name@gmail.com" />
                  <p className={hint}>{t.buyerEmailHint}</p>
                </div>
              </div>
            </section>
          </div>

          {/* Підсумок */}
          <aside className="rounded-3xl p-6 sm:p-7 lg:sticky lg:top-24" style={{ background: DEEP, color: '#FAF6F0' }} data-gift-summary>
            <h3 className="text-[12px] tracking-[0.24em] uppercase font-semibold" style={{ color: GOLD_SOFT }}>{t.summary}</h3>
            <figure className="mt-5" data-gift-preview>
              <div className="rounded-[10px] p-2" style={{ background: 'rgba(250,246,240,0.07)', border: '1px solid rgba(212,168,67,0.28)' }}>
                <CertificateCard size="summary" title={previewTitle || '…'} name={recipientName.trim() || undefined} message={message.trim() || undefined} />
              </div>
              <figcaption className="mt-2 text-center text-[12px]" style={{ color: '#B9C6BF' }}>{t.previewLabel}</figcaption>
            </figure>

            {!hasSelection ? (
              <p className="mt-6 text-[15px]" style={{ color: '#B9C6BF' }}>{t.summaryEmpty}</p>
            ) : (
              <>
                <ul className="mt-6 space-y-2.5 text-[15px]" style={{ color: '#D5DDD8' }}>
                  {summaryLines.map((l) => (
                    <li key={l.title} className="flex justify-between gap-4">
                      <span>{l.title}</span>
                      <span className="whitespace-nowrap tabular-nums">
                        {l.price !== l.basePrice && <s className="mr-1.5" style={{ color: '#8FA097' }}>{l.basePrice.toLocaleString('uk-UA')}</s>}
                        {money(l.price)}
                      </span>
                    </li>
                  ))}
                </ul>

                {kind !== 'CONSULTATIONS' && (
                  <div className="mt-5">
                    <label htmlFor="gift-promo" className="block text-sm font-semibold mb-2" style={{ color: '#FAF6F0' }}>{t.promo}</label>
                    <div className="flex gap-2">
                      <input id="gift-promo" value={promoInput} onChange={(e) => setPromoInput(e.target.value)} autoComplete="off"
                        className="block w-full min-w-0 px-3.5 py-3 rounded-xl bg-white text-[15px] uppercase text-[#1C3A2E] focus:outline-none focus:ring-2 focus:ring-[#D4A843]" />
                      <button type="button" onClick={() => setPromoCode(promoInput.trim())} disabled={!promoInput.trim() && !promoCode}
                        className="px-4 rounded-xl text-sm font-semibold disabled:opacity-50" style={{ border: `1px solid ${GOLD}`, color: GOLD_SOFT }}>
                        {t.promoApply}
                      </button>
                    </div>
                    {promoCode && quote?.promoApplied && <p className="mt-1.5 text-[13px]" style={{ color: GOLD_SOFT }}>✓ {t.promoApplied}</p>}
                    {promoCode && quote?.promoRejected && <p className="mt-1.5 text-[13px]" style={{ color: '#FCA5A5' }}>{t.promoRejected}</p>}
                  </div>
                )}

                <div className="mt-5 pt-5 flex justify-between items-baseline gap-4" style={{ borderTop: '1px solid rgba(250,246,240,0.18)' }}>
                  <span className="text-[15px]" style={{ color: '#B9C6BF' }}>{t.total}</span>
                  <span className="text-[42px] leading-none tabular-nums whitespace-nowrap" style={{ color: GOLD_SOFT, fontFamily: SERIF }} data-gift-total>
                    {summaryTotal !== null ? money(summaryTotal) : quoteLoading ? '…' : '—'}
                  </span>
                </div>
                <p className="mt-3 text-[13px]" style={{ color: '#B9C6BF' }}>{validityText}</p>
              </>
            )}

            {quoteError && <p className="mt-4 text-sm" style={{ color: '#FCA5A5' }} data-gift-quote-error>{quoteError}</p>}

            {error && <p className="mt-4 text-sm" style={{ color: '#FCA5A5' }}>{error}</p>}
            <button type="submit" disabled={!canPay}
              className="mt-6 w-full min-h-[58px] font-bold px-5 rounded-[14px] text-lg transition-opacity disabled:opacity-45 disabled:cursor-not-allowed"
              style={{ background: GOLD, color: DEEP }}>
              {submitting ? t.paying : t.pay}
            </button>
            <p className="mt-3.5 text-[12.5px] leading-relaxed text-center" style={{ color: '#B9C6BF' }}>
              {t.agree.split(/<link>|<\/link>/).map((part, i) =>
                i === 1 ? (
                  <Link key={i} href="/offer" prefetch={false} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" style={{ color: GOLD_SOFT }}>{part}</Link>
                ) : (
                  <span key={i}>{part}</span>
                ),
              )}
            </p>
          </aside>
        </form>
      </section>

      {/* Активація */}
      <section id="gift-activate" className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-14 scroll-mt-24">
        <form onSubmit={goToCode} className="bg-white border border-[#E9E2D6] rounded-3xl px-6 py-8 sm:px-10 sm:py-9 flex flex-wrap items-center justify-between gap-7">
          <div className="flex-[1_1_340px] min-w-0">
            <h2 className="text-[34px] leading-tight text-[#1C3A2E]" style={{ fontFamily: SERIF }}>{t.activateBlockTitle}</h2>
            <p className="mt-2.5 text-base leading-relaxed text-[#47594F]">{t.activateBlockText}</p>
          </div>
          <div className="flex-[1_1_360px] min-w-0">
            <label htmlFor="have-code" className="sr-only">{t.haveCodeTitle}</label>
            <div className="flex flex-wrap gap-3">
              <input id="have-code" value={haveCode} onChange={(e) => { setHaveCode(e.target.value); setHaveCodeError(false); }}
                placeholder={t.haveCodePlaceholder} autoComplete="off"
                className="flex-[1_1_200px] min-w-0 min-h-[54px] px-4 rounded-xl border border-[#D8CFBF] bg-[#FFFDF9] text-[17px] uppercase tracking-wider text-[#1C3A2E] focus:outline-none focus:ring-2 focus:ring-[#D4A843] focus:border-transparent" />
              <button type="submit" className="min-h-[54px] px-7 rounded-xl text-base font-bold text-white whitespace-nowrap" style={{ background: GREEN }}>{t.haveCodeButton}</button>
            </div>
            {haveCodeError && <p className="mt-2 text-sm text-red-700">{t.haveCodeError}</p>}
          </div>
        </form>
      </section>

      {/* Питання */}
      <section className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-16 sm:pt-20 pb-20 sm:pb-28">
        <h2 className={h2} style={{ fontFamily: SERIF }}>{t.faqTitle}</h2>
        <dl className="mt-9 grid gap-x-14 md:grid-cols-2">
          {t.faq.map((f) => (
            <div key={f.q} className="border-t border-[#D8CFBF] py-6">
              <dt className="text-lg font-bold text-[#1C3A2E]">{f.q}</dt>
              <dd className="mt-2 text-[15.5px] leading-relaxed text-[#47594F]">{f.a.replace('{validity}', validityText)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
