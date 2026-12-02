'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { HiOutlineChevronDown, HiOutlineChevronRight, HiOutlineArrowDownTray, HiOutlinePlus, HiOutlineXMark } from 'react-icons/hi2';
import { useAdminTheme, type Theme } from '../../_components/adminTheme';
import { AdminShell, AdminPanel } from '../../_components/AdminShell';
import {
  GIFT_STATUS_LABEL,
  GIFT_KIND_LABEL,
  GIFT_CONSULTATIONS_MAX_PACKAGES,
  GIFT_CONSULTATIONS_COUNT,
  GIFT_CONSULTATIONS_MIN_COUNT,
  GIFT_CONSULTATIONS_MAX_COUNT,
  GIFT_NAME_MAX,
  GIFT_MESSAGE_MAX,
  giftConsultationsCount,
  isManualGift,
  validateConsultationPackages,
  giftDisplayStatus,
  formatGiftDate,
  monthsWord,
  normalizeGiftCode,
  describeGiftEvent,
  giftLastMailDelivery,
  giftMailNotice,
  type GiftEventTone,
  type GiftDisplayStatus,
  type GiftKind,
  type GiftConsultationPackage,
} from '@/lib/giftCertificateRules';

/// Облік подарункових сертифікатів: хто купив, кому, статус, активація й використання.
/// Усі дії йдуть через `POST /api/admin/gift-certificates` і повертають свіжий список.
/// Пошук за кодом вгорі — це й «перевірка справжності»: є такий код чи ні і в якому він стані.

interface GiftEvent {
  id: string;
  type: string;
  actor: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

interface Gift {
  id: string;
  code: string;
  orderReference: string;
  kind: GiftKind;
  title: string;
  courseTitles: string[];
  amount: number;
  basePrice: number;
  promoCode: string | null;
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  status: 'PENDING' | 'ACTIVE' | 'REDEEMED' | 'CANCELLED';
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string | null;
  delivery: 'TO_RECIPIENT' | 'TO_BUYER';
  recipientName: string | null;
  recipientEmail: string | null;
  message: string | null;
  validMonths: number;
  paidAt: string | null;
  expiresAt: string | null;
  emailSentAt: string | null;
  emailError: string | null;
  deliverAt: string | null;
  recipientSentAt: string | null;
  expiryReminderSentAt: string | null;
  redeemedAt: string | null;
  redeemedEmail: string | null;
  redeemedFreeTitles: string[];
  provisionedAt: string | null;
  provisionError: string | null;
  /// Скільки консультацій дає сертифікат; NULL у старих = 3 (`giftConsultationsCount`).
  consultationsCount: number | null;
  consultationsUsed: number;
  adminNote: string | null;
  createdAt: string;
  events: GiftEvent[];
  /// slug → назва для курсів, згаданих у журналі (видача доступу).
  slugTitles?: Record<string, string>;
}

interface Payload {
  certificates: Gift[];
  settings: { validityMonths: number; consultationPackages: GiftConsultationPackage[]; homeStrip: boolean; consultationsOnSite: boolean };
  /// Лише у відповідь на `issue_consultations`: щойно виданий вручну сертифікат.
  issued?: { id: string; code: string };
}

const STATUS_FILTERS: { value: 'ALL' | GiftDisplayStatus; label: string }[] = [
  { value: 'ALL', label: 'Усі' },
  { value: 'ACTIVE', label: 'Дійсні' },
  { value: 'REDEEMED', label: 'Використані' },
  { value: 'EXPIRED', label: 'Строк минув' },
  { value: 'PENDING', label: 'Не оплачені' },
  { value: 'CANCELLED', label: 'Скасовані' },
];

/// Колір рядка журналу: помітне — amber (лист реально не пішов адресату), помилка — rose.
function eventToneCls(tone: GiftEventTone, dark: boolean): string {
  if (tone === 'warn') return dark ? 'text-amber-300' : 'text-amber-700';
  if (tone === 'bad') return dark ? 'text-rose-300' : 'text-rose-700';
  if (tone === 'muted') return dark ? 'text-slate-500' : 'text-stone-500';
  return dark ? 'text-slate-100' : 'text-stone-900';
}

function statusTone(s: GiftDisplayStatus, dark: boolean): string {
  const map: Record<GiftDisplayStatus, string> = {
    ACTIVE: dark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200',
    REDEEMED: dark ? 'bg-sky-500/15 text-sky-200 border-sky-500/30' : 'bg-sky-50 text-sky-800 border-sky-200',
    EXPIRED: dark ? 'bg-amber-500/15 text-amber-200 border-amber-500/30' : 'bg-amber-50 text-amber-800 border-amber-300',
    PENDING: dark ? 'bg-white/[0.05] text-slate-300 border-white/[0.1]' : 'bg-stone-100 text-stone-600 border-stone-300/70',
    CANCELLED: dark ? 'bg-rose-500/15 text-rose-200 border-rose-500/30' : 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return map[s];
}

/// Рядок форми варіантів консультацій: поля як текст, щоб порожнє поле не ставало нулем.
interface PackageDraft { key: number; count: string; price: string }

let draftKey = 0;
function toDrafts(packages: GiftConsultationPackage[]): PackageDraft[] {
  return packages.map((p) => ({ key: ++draftKey, count: String(p.count), price: String(p.price) }));
}
function fromDrafts(drafts: PackageDraft[]): { count: number; price: number }[] {
  return drafts.map((d) => ({ count: d.count === '' ? NaN : Number(d.count), price: d.price === '' ? NaN : Number(d.price) }));
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function GiftCertificatesView({ initialSearch = '' }: { initialSearch?: string }) {
  const { theme, setTheme } = useAdminTheme();
  const dark = theme === 'dark';

  const [data, setData] = useState<Payload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<'ALL' | GiftDisplayStatus>('ALL');
  const [search, setSearch] = useState(initialSearch);
  const [openId, setOpenId] = useState<string | null>(null);
  const [monthsDraft, setMonthsDraft] = useState('');
  const [packagesDraft, setPackagesDraft] = useState<PackageDraft[]>([]);
  /// Ручна видача: смуга з формою під рядком фільтрів і рядок «відкрийте PDF» після створення.
  const [issueOpen, setIssueOpen] = useState(false);
  const [issuedCode, setIssuedCode] = useState<string | null>(null);

  const apply = useCallback((p: Payload) => {
    setData(p);
    setMonthsDraft(String(p.settings.validityMonths));
    setPackagesDraft(toDrafts(p.settings.consultationPackages));
  }, []);

  useEffect(() => {
    fetch('/api/admin/gift-certificates')
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Payload & { error?: string };
        if (!r.ok || !d.certificates) throw new Error(d.error ?? `Помилка ${r.status}`);
        apply(d);
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : 'Не вдалось завантажити'));
  }, [apply]);

  const act = useCallback(
    async (body: Record<string, unknown>, okText: string): Promise<Payload | null> => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch('/api/admin/gift-certificates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const d = (await res.json().catch(() => ({}))) as Payload & { error?: string };
        if (!res.ok || !d.certificates) {
          setMsg({ ok: false, text: d.error ?? `Помилка ${res.status}` });
          return null;
        }
        apply(d);
        setMsg({ ok: true, text: okText });
        return d;
      } catch {
        setMsg({ ok: false, text: 'Не вдалось виконати — перевірте зʼєднання.' });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [apply],
  );

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const asCode = normalizeGiftCode(search)?.toLowerCase() ?? null;
    return data.certificates.filter((c) => {
      const st = giftDisplayStatus(c);
      if (filter !== 'ALL' && st !== filter) return false;
      if (!q) return true;
      if (asCode && c.code.toLowerCase() === asCode) return true;
      const hay = `${c.code} ${c.buyerName} ${c.buyerEmail} ${c.recipientName ?? ''} ${c.recipientEmail ?? ''} ${c.redeemedEmail ?? ''} ${c.title}`.toLowerCase();
      return hay.includes(q);
    });
  }, [data, filter, search]);

  const counts = useMemo(() => {
    const c = { total: 0, active: 0, redeemed: 0, revenue: 0, manual: 0 };
    for (const g of data?.certificates ?? []) {
      if (g.paymentStatus !== 'PAID') continue;
      // Видані вручну — не продаж: ні в «Оплачено», ні в суму не йдуть.
      if (isManualGift(g)) { c.manual += 1; continue; }
      c.total += 1;
      c.revenue += g.amount;
      const st = giftDisplayStatus(g);
      if (st === 'ACTIVE') c.active += 1;
      if (st === 'REDEEMED') c.redeemed += 1;
    }
    return c;
  }, [data]);

  const muted = dark ? 'text-slate-500' : 'text-stone-500';
  const strong = dark ? 'text-slate-100' : 'text-stone-900';
  const inputCls = `px-3 py-1.5 rounded-lg border text-[12px] outline-none transition-colors ${
    dark
      ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 placeholder:text-slate-600 focus:border-amber-400/40'
      : 'bg-white/80 border-stone-300/60 text-stone-800 placeholder:text-stone-400 focus:border-amber-600/50'
  }`;
  const labelCls = `block mb-1 text-[10px] uppercase tracking-[0.18em] font-medium ${muted}`;
  const btn = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors disabled:opacity-50 ${
    dark ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]' : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100'
  }`;

  // Варіанти консультацій: перевірка тією ж чистою функцією, що й на сервері.
  const packagesCheck = validateConsultationPackages(fromDrafts(packagesDraft));
  const packagesChanged =
    !!data &&
    JSON.stringify(packagesCheck.ok ? packagesCheck.packages : fromDrafts(packagesDraft)) !== JSON.stringify(data.settings.consultationPackages);
  const setDraft = (key: number, field: 'count' | 'price', value: string) =>
    setPackagesDraft((prev) => prev.map((d) => (d.key === key ? { ...d, [field]: value.replace(/[^\d]/g, '') } : d)));

  const searchedCode = normalizeGiftCode(search);
  const codeVerdict =
    data && searchedCode
      ? data.certificates.find((c) => c.code === searchedCode) ?? null
      : undefined;

  return (
    <AdminShell
      theme={theme}
      setTheme={setTheme}
      eyebrow="Admin · Подарункові сертифікати"
      title="Подарункові сертифікати"
      subtitle="Облік сертифікатів на курси, пакети й консультації: покупець, отримувач, статус, активація."
      maxWidth="max-w-7xl"
    >
      {loadError ? (
        <AdminPanel theme={theme} padding="p-6"><p className={dark ? 'text-rose-300' : 'text-rose-700'}>{loadError}</p></AdminPanel>
      ) : !data ? (
        <AdminPanel theme={theme} padding="p-6"><p className={`text-sm ${muted}`}>Завантаження…</p></AdminPanel>
      ) : (
        <>
          {/* Налаштування — одна компактна панель */}
          <AdminPanel theme={theme} padding="px-4 py-2.5" className="mb-4">
            <div data-gift-settings className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px]">
              <div className="flex items-center gap-2">
                <label htmlFor="gift-validity-months" className={`whitespace-nowrap ${strong}`}>Строк дії нових, міс.</label>
                <input id="gift-validity-months" aria-label="Строк дії, місяців" inputMode="numeric" className={`${inputCls} w-12 text-center tabular-nums`} value={monthsDraft}
                  onChange={(e) => setMonthsDraft(e.target.value.replace(/[^\d]/g, ''))} />
                <button type="button" className={btn} disabled={busy || monthsDraft === String(data.settings.validityMonths) || !monthsDraft}
                  onClick={() => act({ action: 'set_validity', months: Number(monthsDraft) }, 'Строк дії для нових сертифікатів збережено. Уже видані не змінились.')}>
                  Зберегти
                </button>
              </div>
              <span aria-hidden="true" className={`hidden sm:block h-5 w-px ${dark ? 'bg-white/[0.08]' : 'bg-stone-300/70'}`} />
              <label className={`flex items-center gap-2 cursor-pointer whitespace-nowrap ${strong}`} title="Смужка про подарункові сертифікати на головній сторінці сайту">
                <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={data.settings.homeStrip} disabled={busy}
                  onChange={(e) => act({ action: 'set_home_strip', on: e.target.checked }, e.target.checked ? 'Смужку про сертифікати на головній увімкнено.' : 'Смужку на головній прибрано.')} />
                Показувати на головній
              </label>
              <label className={`flex items-center gap-2 cursor-pointer whitespace-nowrap ${strong}`}
                title={data.settings.consultationsOnSite
                  ? 'Покупець бачить варіанти консультацій на сторінці «Подарувати». Зміни діють лише на нові покупки.'
                  : 'Зараз на сторінці «Подарувати» консультацій немає. Варіанти запрацюють, щойно продаж увімкнуть.'}>
                <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={data.settings.consultationsOnSite} disabled={busy} data-gift-consult-on-site
                  onChange={(e) => act({ action: 'set_consultations_on_site', on: e.target.checked }, e.target.checked ? 'Сертифікати на консультації знову продаються на сайті.' : 'Продаж сертифікатів на консультації на сайті вимкнено.')} />
                Продавати консультації на сайті
              </label>
              <div className={`ml-auto text-[12px] tabular-nums ${muted}`} data-gift-summary>
                Оплачено: <b className={strong}>{counts.total}</b> · дійсних: <b className={strong}>{counts.active}</b> · використано: <b className={strong}>{counts.redeemed}</b> · на суму <b className={strong}>{counts.revenue.toLocaleString('uk-UA')} ₴</b>
                {counts.manual > 0 && <> · видано вручну: <b className={strong}>{counts.manual}</b></>}
              </div>
            </div>
            <p className={`mt-1 text-[11px] ${muted}`}>
              Новий сертифікат діє {data.settings.validityMonths} {monthsWord(data.settings.validityMonths)} від дня оплати — це число показується і на сайті; зміна стосується лише нових.
            </p>

            {/* Варіанти «кількість + ціна» — лише коли консультації продаються на сайті */}
            {data.settings.consultationsOnSite && (
              <div data-gift-consult-packages
                className={`mt-2 pt-2 border-t flex flex-wrap items-center gap-x-2.5 gap-y-2 text-[12px] ${dark ? 'border-white/[0.06]' : 'border-stone-300/40'}`}>
                <span className={`whitespace-nowrap ${strong}`}>Варіанти консультацій:</span>
                {packagesDraft.map((d) => (
                  <div key={d.key} data-gift-consult-package-row
                    className={`inline-flex items-center gap-1 rounded-lg border pl-1 pr-0.5 py-0.5 ${dark ? 'border-white/[0.08] bg-white/[0.02]' : 'border-stone-300/60 bg-white/50'}`}>
                    <input aria-label="Кількість консультацій" title="Кількість консультацій" inputMode="numeric"
                      className={`${inputCls} !px-1.5 !py-1 w-10 text-center tabular-nums`} value={d.count}
                      onChange={(e) => setDraft(d.key, 'count', e.target.value)} />
                    <span className={muted}>конс. ×</span>
                    <input aria-label="Ціна, ₴" title="Ціна, ₴" inputMode="numeric"
                      className={`${inputCls} !px-1.5 !py-1 w-16 text-right tabular-nums`} value={d.price}
                      onChange={(e) => setDraft(d.key, 'price', e.target.value)} />
                    <span className={muted}>₴</span>
                    <button type="button" disabled={busy || packagesDraft.length <= 1}
                      aria-label="Видалити варіант"
                      title={packagesDraft.length <= 1 ? 'Останній варіант видалити не можна' : 'Видалити варіант'}
                      className={`ml-0.5 inline-flex items-center justify-center w-6 h-6 rounded-md transition-colors disabled:opacity-30 ${
                        dark ? 'text-slate-400 hover:bg-rose-500/15 hover:text-rose-300' : 'text-stone-500 hover:bg-rose-50 hover:text-rose-700'
                      }`}
                      onClick={() => setPackagesDraft((prev) => prev.filter((x) => x.key !== d.key))}>
                      <HiOutlineXMark />
                    </button>
                  </div>
                ))}
                <button type="button" className={btn} disabled={busy || packagesDraft.length >= GIFT_CONSULTATIONS_MAX_PACKAGES}
                  onClick={() => setPackagesDraft((prev) => [...prev, { key: ++draftKey, count: '', price: '' }])}>
                  <HiOutlinePlus /> Додати варіант
                </button>
                <button type="button" className={btn} disabled={busy || !packagesCheck.ok || !packagesChanged}
                  title="Зміни діють лише на нові покупки"
                  onClick={() => act({ action: 'set_consultation_packages', packages: fromDrafts(packagesDraft) }, 'Варіанти сертифіката на консультації збережено. Уже куплені сертифікати не змінились.')}>
                  Зберегти
                </button>
                {!packagesCheck.ok && packagesChanged && <span className={`text-[12px] ${dark ? 'text-rose-300' : 'text-rose-700'}`}>{packagesCheck.error}</span>}
              </div>
            )}
          </AdminPanel>

          {msg && (
            <p className={`mb-3 text-[13px] ${msg.ok ? (dark ? 'text-emerald-300' : 'text-emerald-700') : dark ? 'text-rose-300' : 'text-rose-700'}`}>{msg.text}</p>
          )}

          <AdminPanel theme={theme} padding="p-0">
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 border-b ${dark ? 'border-white/[0.06] bg-black/20' : 'border-stone-300/40 bg-stone-50/60'}`}>
              <input
                aria-label="Пошук"
                className={`${inputCls} w-full sm:w-72`}
                placeholder="Код сертифіката, імʼя або пошта…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5">
                {STATUS_FILTERS.map((f) => (
                  <button key={f.value} type="button" onClick={() => setFilter(f.value)}
                    className={`px-2.5 py-1 rounded-md border text-[12px] font-medium transition-colors ${
                      filter === f.value
                        ? 'bg-amber-600 border-amber-600 text-white'
                        : dark ? 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]' : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100'
                    }`}>
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
                <span className={`text-[11px] tabular-nums whitespace-nowrap ${muted}`}>Показано {rows.length} з {data.certificates.length}</span>
                <button type="button" disabled={busy} aria-expanded={issueOpen} data-gift-issue-open
                  onClick={() => { setIssueOpen((v) => !v); setIssuedCode(null); }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-br from-amber-500 to-amber-600 text-white text-[12px] font-semibold shadow-sm hover:shadow-md transition-shadow whitespace-nowrap disabled:opacity-50">
                  <HiOutlinePlus className="text-[14px]" />
                  Створити сертифікат на консультації
                </button>
              </div>
            </div>

            {issueOpen && (
              <IssueConsultations theme={theme} busy={busy} act={act} btn={btn} inputCls={inputCls} labelCls={labelCls}
                validityMonths={data.settings.validityMonths}
                onCancel={() => setIssueOpen(false)}
                onIssued={(issued) => {
                  setMsg(null);
                  setIssueOpen(false);
                  setIssuedCode(issued.code);
                  setFilter('ALL');
                  setSearch('');
                  setOpenId(issued.id);
                }} />
            )}

            {issuedCode && (
              <div data-gift-issued
                className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2 border-b text-[13px] ${
                  dark ? 'border-white/[0.06] bg-emerald-500/[0.07] text-emerald-300' : 'border-stone-300/40 bg-emerald-50/70 text-emerald-800'
                }`}>
                <span className="min-w-0">
                  Сертифікат на консультації видано вручну. Листи нікому не надсилались — відкрийте PDF і передайте його людині.
                </span>
                <a href={`/api/gift/${issuedCode}/pdf`} target="_blank" rel="noreferrer" className={btn} data-gift-issued-pdf>
                  <HiOutlineArrowDownTray /> Відкрити PDF {issuedCode}
                </a>
                <button type="button" aria-label="Закрити повідомлення" title="Закрити" onClick={() => setIssuedCode(null)}
                  className={`ml-auto inline-flex items-center justify-center w-7 h-7 rounded-md transition-colors ${dark ? 'text-slate-400 hover:bg-white/[0.08]' : 'text-stone-500 hover:bg-stone-200/60'}`}>
                  <HiOutlineXMark />
                </button>
              </div>
            )}

            {/* Перевірка справжності за кодом */}
            {codeVerdict !== undefined && (
              <div className={`px-5 py-2.5 text-[13px] border-b ${dark ? 'border-white/[0.06]' : 'border-stone-300/40'} ${
                codeVerdict && codeVerdict.paymentStatus === 'PAID'
                  ? dark ? 'text-emerald-300' : 'text-emerald-700'
                  : dark ? 'text-rose-300' : 'text-rose-700'
              }`} data-code-verdict>
                {codeVerdict === null
                  ? `Сертифіката з кодом ${searchedCode} не існує.`
                  : codeVerdict.paymentStatus !== 'PAID'
                    ? `Код ${codeVerdict.code} створено, але НЕ оплачено — сертифікат недійсний.`
                    : `Код ${codeVerdict.code} справжній. Стан: ${GIFT_STATUS_LABEL[giftDisplayStatus(codeVerdict)]}${codeVerdict.expiresAt ? `, діє до ${formatGiftDate(codeVerdict.expiresAt)}` : ''}.`}
              </div>
            )}

            {rows.length === 0 ? (
              <p className={`p-12 text-center text-sm ${muted}`}>{data.certificates.length === 0 ? 'Сертифікатів ще немає' : 'Нічого не знайдено'}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className={`text-left text-[10px] uppercase tracking-[0.18em] ${muted}`}>
                      <th className="px-3 py-2.5 w-8" />
                      <th className="px-3 py-2.5">Створено</th>
                      <th className="px-3 py-2.5">Код</th>
                      <th className="px-3 py-2.5">Що подаровано</th>
                      <th className="px-3 py-2.5">Покупець</th>
                      <th className="px-3 py-2.5">Отримувач</th>
                      <th className="px-3 py-2.5 text-right">Сума</th>
                      <th className="px-3 py-2.5">Статус</th>
                      <th className="px-3 py-2.5">Діє до</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((g) => {
                      const st = giftDisplayStatus(g);
                      const open = openId === g.id;
                      return (
                        <Fragment key={g.id}>
                          <tr
                            className={`border-t cursor-pointer ${dark ? 'border-white/[0.05] hover:bg-white/[0.02]' : 'border-stone-200/70 hover:bg-stone-50/60'}`}
                            onClick={() => setOpenId(open ? null : g.id)}
                            data-gift-row={g.code}
                          >
                            <td className={`px-3 py-2.5 ${muted}`}>{open ? <HiOutlineChevronDown /> : <HiOutlineChevronRight />}</td>
                            <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${muted}`}>{formatGiftDate(g.createdAt)}</td>
                            <td className={`px-3 py-2.5 font-mono text-[12px] whitespace-nowrap ${strong}`}>{g.code}</td>
                            <td className="px-3 py-2.5 max-w-[260px]">
                              <span className={`mr-1.5 text-[11px] ${muted}`}>{GIFT_KIND_LABEL[g.kind]}</span>
                              <span className={strong} title={g.title}>{g.title.length > 60 ? `${g.title.slice(0, 58)}…` : g.title}</span>
                            </td>
                            <td className="px-3 py-2.5">
                              {isManualGift(g) ? (
                                <span className={`text-[12px] font-medium ${dark ? 'text-amber-300' : 'text-amber-800'}`}>Видано вручну</span>
                              ) : (
                                <>
                                  <div className={strong}>{g.buyerName}</div>
                                  <div className={`text-[11px] ${muted}`}>{g.buyerEmail}</div>
                                </>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              {g.recipientEmail || g.recipientName ? (
                                <>
                                  <div className={strong}>{g.recipientName || '—'}</div>
                                  <div className={`text-[11px] ${muted}`}>{g.recipientEmail || 'пошту не вказано'}</div>
                                </>
                              ) : (
                                <span className={`text-[12px] ${muted}`}>вручає покупець</span>
                              )}
                            </td>
                            <td className={`px-3 py-2.5 text-right tabular-nums whitespace-nowrap ${strong}`}>
                              {isManualGift(g) ? <span className={`text-[12px] ${muted}`}>без оплати</span> : `${g.amount.toLocaleString('uk-UA')} ₴`}
                              {g.promoCode && <div className={`text-[10px] ${dark ? 'text-amber-300' : 'text-amber-700'}`}>промо {g.promoCode}</div>}
                            </td>
                            <td className="px-3 py-2.5">
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${statusTone(st, dark)}`}>{GIFT_STATUS_LABEL[st]}</span>
                              {g.kind === 'CONSULTATIONS' && g.paymentStatus === 'PAID' && (
                                <div className={`mt-1 text-[10px] ${muted}`}>консультацій: {g.consultationsUsed} з {giftConsultationsCount(g)}</div>
                              )}
                              {g.status === 'REDEEMED' && g.kind !== 'CONSULTATIONS' && !g.provisionedAt && (
                                <div className={`mt-1 text-[10px] ${dark ? 'text-rose-300' : 'text-rose-700'}`}>доступ видано не повністю</div>
                              )}
                              {g.paymentStatus === 'PAID' && g.status === 'PENDING' && (
                                <div className={`mt-1 text-[10px] ${dark ? 'text-rose-300' : 'text-rose-700'}`}>оплачено, не активовано</div>
                              )}
                            </td>
                            <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${muted}`}>{formatGiftDate(g.expiresAt)}</td>
                          </tr>
                          {open && (
                            <tr className={dark ? 'bg-black/20' : 'bg-stone-50/70'}>
                              <td colSpan={9} className="px-5 py-4">
                                <Details g={g} theme={theme} busy={busy} act={act} btn={btn} inputCls={inputCls} labelCls={labelCls} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </AdminPanel>
        </>
      )}
    </AdminShell>
  );
}

function Details({
  g, theme, busy, act, btn, inputCls, labelCls,
}: {
  g: Gift;
  theme: Theme;
  busy: boolean;
  act: (body: Record<string, unknown>, okText: string) => Promise<unknown>;
  btn: string;
  inputCls: string;
  labelCls: string;
}) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-500' : 'text-stone-500';
  const strong = dark ? 'text-slate-100' : 'text-stone-900';
  const st = giftDisplayStatus(g);
  const paid = g.paymentStatus === 'PAID';
  const manual = isManualGift(g);
  const live = paid && (st === 'ACTIVE' || st === 'EXPIRED');
  const consultTotal = giftConsultationsCount(g);
  // Правда про листи з журналу: на тестовому сайті «надіслано» в полях дат не означає,
  // що лист дійшов адресату (міг піти лише в лог або на тестову скриньку).
  const recipientMail = g.recipientSentAt ? giftLastMailDelivery(g.events, 'recipient') : null;
  const mailNotice = giftMailNotice([
    giftLastMailDelivery(g.events, 'buyer'),
    ...(g.delivery === 'TO_RECIPIENT' && !g.deliverAt ? [recipientMail] : []),
  ]);
  const recipientNotice = giftMailNotice([recipientMail]);

  const [recipientEmail, setRecipientEmail] = useState(g.recipientEmail ?? '');
  const [recipientName, setRecipientName] = useState(g.recipientName ?? '');
  const [extendMonths, setExtendMonths] = useState('3');
  const [deliverDate, setDeliverDate] = useState(g.deliverAt ? g.deliverAt.slice(0, 10) : '');
  const [redeemEmail, setRedeemEmail] = useState(g.recipientEmail ?? '');
  const [note, setNote] = useState(g.adminNote ?? '');

  const danger = 'inline-flex items-center px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors disabled:opacity-50 bg-rose-600 border-rose-600 text-white hover:bg-rose-700';

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr_300px]">
      {/* Що це за сертифікат */}
      <div className="space-y-2 text-[13px]">
        <p className={labelCls}>Сертифікат</p>
        {g.courseTitles.length > 1 ? (
          <ul className={`list-disc pl-5 ${strong}`}>{g.courseTitles.map((t) => <li key={t}>{t}</li>)}</ul>
        ) : (
          <p className={strong}>{g.title}</p>
        )}
        {manual ? (
          <p className={strong} data-gift-manual>Видано вручну {fmtDateTime(g.createdAt)} — не продаж: у сумі оплат і в «Платежах» не рахується.</p>
        ) : (
          <>
            <p className={muted}>
              Оплата: {paid ? `оплачено ${fmtDateTime(g.paidAt)}` : g.paymentStatus === 'FAILED' ? 'не пройшла' : 'не оплачено'} · {g.amount.toLocaleString('uk-UA')} ₴
              {g.basePrice !== g.amount ? ` (без знижки ${g.basePrice.toLocaleString('uk-UA')} ₴)` : ''}
            </p>
            <p className={muted}>Замовлення: <span className="font-mono text-[11px]">{g.orderReference}</span></p>
          </>
        )}
        <p className={muted}>Строк: {g.validMonths} {monthsWord(g.validMonths)}{g.expiresAt ? `, діє до ${formatGiftDate(g.expiresAt)}` : ''}</p>
        {!manual && <p className={muted} data-gift-delivery>
          Вручення: {g.delivery === 'TO_RECIPIENT' ? 'лист отримувачу' : 'PDF покупцеві'} ·{' '}
          {g.emailSentAt
            ? mailNotice
              ? <span className={eventToneCls(mailNotice.tone, dark)}>{mailNotice.text} {fmtDateTime(g.emailSentAt)}</span>
              : `${g.delivery === 'TO_RECIPIENT' && g.deliverAt && !g.recipientSentAt ? 'покупцеві лист' : 'лист'} надіслано ${fmtDateTime(g.emailSentAt)}`
            : paid ? 'лист ще не надіслано' : 'лист піде після оплати'}
        </p>}
        {g.delivery === 'TO_RECIPIENT' && g.deliverAt && (
          <p className={g.recipientSentAt ? muted : strong}>
            День вручення: {formatGiftDate(g.deliverAt)} ·{' '}
            {g.recipientSentAt
              ? recipientNotice
                ? <span className={eventToneCls(recipientNotice.tone, dark)}>отримувачу {recipientNotice.text} {fmtDateTime(g.recipientSentAt)}</span>
                : `отримувачу надіслано ${fmtDateTime(g.recipientSentAt)}`
              : 'отримувачу ще не надіслано (піде вранці цього дня; «Надіслати» — піде одразу)'}
          </p>
        )}
        {g.expiryReminderSentAt && <p className={muted}>Нагадування про строк надіслано {fmtDateTime(g.expiryReminderSentAt)}</p>}
        {g.emailError && <p className={dark ? 'text-rose-300' : 'text-rose-700'}>Помилка листа: {g.emailError}</p>}
        {g.message && <p className={`italic ${muted}`}>Побажання: «{g.message}»</p>}
        {g.buyerPhone && <p className={muted}>Телефон покупця: {g.buyerPhone}</p>}
        {g.redeemedAt && (
          <p className={strong}>
            {g.kind === 'CONSULTATIONS' ? 'Використано повністю' : 'Активовано'} {fmtDateTime(g.redeemedAt)}
            {g.redeemedEmail ? ` · доступ на ${g.redeemedEmail}` : ''}
          </p>
        )}
        {g.redeemedFreeTitles.length > 0 && <p className={muted}>Обрані безкоштовні: {g.redeemedFreeTitles.join(', ')}</p>}
        {g.provisionError && <p className={dark ? 'text-rose-300' : 'text-rose-700'}>Видача доступу: {g.provisionError}</p>}
        {paid && g.status !== 'PENDING' && g.status !== 'CANCELLED' && (
          <a href={`/api/gift/${g.code}/pdf`} target="_blank" rel="noreferrer" className={`${btn} mt-1`}>
            <HiOutlineArrowDownTray /> Відкрити PDF
          </a>
        )}
      </div>

      {/* Дії */}
      <div className="space-y-4 text-[13px]">
        <p className={labelCls}>Дії</p>

        {paid && g.status === 'PENDING' && (
          <div>
            <p className={`mb-1.5 ${dark ? 'text-rose-300' : 'text-rose-700'}`}>Оплату зафіксовано, але сертифікат не активовано{g.adminNote ? `: ${g.adminNote}` : ''}.</p>
            <button type="button" className={btn} disabled={busy} onClick={() => act({ action: 'mark_paid', id: g.id }, 'Сертифікат активовано, листи надіслано.')}>
              Активувати сертифікат і надіслати листи
            </button>
          </div>
        )}
        {!paid && g.status !== 'CANCELLED' && (
          <div>
            <button type="button" className={btn} disabled={busy}
              onClick={() => { if (window.confirm('Позначити оплаченим? Робіть це лише якщо гроші точно надійшли (видно в кабінеті WayForPay).')) act({ action: 'mark_paid', id: g.id }, 'Позначено оплаченим, листи надіслано.'); }}>
              Гроші надійшли — позначити оплаченим
            </button>
          </div>
        )}

        {live && g.kind !== 'CONSULTATIONS' && (
          <div>
            <label className={labelCls}>Пошта отримувача</label>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Імʼя отримувача" className={`${inputCls} w-40`} placeholder="Імʼя" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
              <input aria-label="Пошта отримувача" className={`${inputCls} w-56`} placeholder="email@example.com" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} />
              <button type="button" className={btn} disabled={busy || !recipientEmail.trim()}
                onClick={() => act({ action: 'change_recipient', id: g.id, email: recipientEmail, name: recipientName, resend: true }, 'Пошту отримувача змінено, сертифікат надіслано на нову адресу.')}>
                Змінити і надіслати
              </button>
            </div>
          </div>
        )}
        {live && g.delivery === 'TO_RECIPIENT' && g.deliverAt && !g.recipientSentAt && (
          <div>
            <label className={labelCls}>День вручення отримувачу</label>
            <div className="flex flex-wrap gap-2">
              <input aria-label="День вручення" type="date" className={`${inputCls} w-44`} value={deliverDate} onChange={(e) => setDeliverDate(e.target.value)} />
              <button type="button" className={btn} disabled={busy || !deliverDate || deliverDate === g.deliverAt.slice(0, 10)}
                onClick={() => act({ action: 'set_deliver_at', id: g.id, date: deliverDate }, 'День вручення змінено.')}>
                Перенести
              </button>
            </div>
          </div>
        )}
        {paid && g.kind === 'CONSULTATIONS' && g.status !== 'CANCELLED' && g.status !== 'PENDING' && (
          <div>
            <label className={labelCls}>Використано консультацій</label>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: consultTotal + 1 }, (_, n) => (
                <button key={n} type="button" disabled={busy}
                  onClick={() => act({ action: 'consultation_used', id: g.id, used: n }, `Відмічено: ${n} з ${consultTotal}.`)}
                  className={`w-9 h-8 rounded-lg border text-[13px] font-semibold tabular-nums transition-colors ${
                    g.consultationsUsed === n ? 'bg-amber-600 border-amber-600 text-white' : btn
                  }`}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {paid && !manual && g.status !== 'CANCELLED' && g.status !== 'PENDING' && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={busy} onClick={() => act({ action: 'resend', id: g.id, target: 'buyer' }, 'Лист покупцеві надіслано.')}>
              Надіслати покупцеві ще раз
            </button>
            {g.recipientEmail && g.delivery === 'TO_RECIPIENT' && (
              <button type="button" className={btn} disabled={busy} onClick={() => act({ action: 'resend', id: g.id, target: 'recipient' }, 'Лист отримувачу надіслано.')}>
                Надіслати отримувачу ще раз
              </button>
            )}
          </div>
        )}

        {live && (
          <div>
            <label className={labelCls}>Продовжити строк дії</label>
            <div className="flex items-center gap-2">
              <input aria-label="Місяців" inputMode="numeric" className={`${inputCls} w-16 tabular-nums`} value={extendMonths} onChange={(e) => setExtendMonths(e.target.value.replace(/[^\d]/g, ''))} />
              <span className={muted}>міс.</span>
              <button type="button" className={btn} disabled={busy || !extendMonths} onClick={() => act({ action: 'extend', id: g.id, months: Number(extendMonths) }, 'Строк дії продовжено.')}>
                Продовжити
              </button>
            </div>
          </div>
        )}

        {st === 'ACTIVE' && g.kind !== 'CONSULTATIONS' && (
          <div>
            <label className={labelCls}>Активувати за людину</label>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Пошта для доступу" className={`${inputCls} w-56`} placeholder="пошта, на яку відкрити доступ" value={redeemEmail} onChange={(e) => setRedeemEmail(e.target.value)} />
              <button type="button" className={btn} disabled={busy || !redeemEmail.trim()}
                onClick={() => { if (window.confirm(`Активувати сертифікат і відкрити доступ на ${redeemEmail}? Скасувати це не можна.`)) act({ action: 'redeem_manual', id: g.id, email: redeemEmail }, 'Сертифікат активовано, доступ відкрито.'); }}>
                Активувати
              </button>
            </div>
          </div>
        )}

        {g.status === 'REDEEMED' && g.kind !== 'CONSULTATIONS' && (
          <button type="button" className={btn} disabled={busy} onClick={() => act({ action: 'reprovision', id: g.id }, 'Доступ видано ще раз.')}>
            Видати доступ ще раз
          </button>
        )}

        <div className="flex flex-wrap gap-2">
          {g.status === 'CANCELLED' ? (
            <button type="button" className={btn} disabled={busy} onClick={() => act({ action: 'restore', id: g.id }, 'Сертифікат відновлено.')}>Відновити</button>
          ) : (
            <button type="button" className={danger} disabled={busy}
              onClick={() => { if (window.confirm(manual ? 'Скасувати сертифікат? Скористатись ним стане неможливо.' : 'Скасувати сертифікат? Активувати його стане неможливо. Гроші це не повертає — повернення робиться окремо у WayForPay.')) act({ action: 'cancel', id: g.id }, 'Сертифікат скасовано.'); }}>
              Скасувати сертифікат
            </button>
          )}
        </div>

        <div>
          <label className={labelCls}>Примітка адміна</label>
          <div className="flex gap-2">
            <input aria-label="Примітка" className={`${inputCls} flex-1`} value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className={btn} disabled={busy || note === (g.adminNote ?? '')} onClick={() => act({ action: 'note', id: g.id, text: note }, 'Примітку збережено.')}>Зберегти</button>
          </div>
        </div>
      </div>

      {/* Події */}
      <div className="text-[12px]">
        <p className={labelCls}>Події</p>
        <ul className="space-y-1.5">
          {g.events.map((e) => {
            const [head, ...rest] = describeGiftEvent(e, (s) => g.slugTitles?.[s] ?? s);
            return (
              <li key={e.id} className="break-words" data-gift-event={e.type}>
                <span className={`tabular-nums ${muted}`}>{fmtDateTime(e.createdAt)}</span>{' '}
                <span className={eventToneCls(head.tone, dark)}>{head.text}</span>
                {e.actor && <span className={muted}> · {e.actor}</span>}
                {rest.map((l, i) => (
                  <span key={i} className={`block pl-3 ${eventToneCls(l.tone, dark)}`}>{l.text}</span>
                ))}
              </li>
            );
          })}
          {g.events.length === 0 && <li className={muted}>—</li>}
        </ul>
      </div>
    </div>
  );
}

/// Ручна видача сертифіката на консультації (не продаж): компактна смуга під рядком фільтрів,
/// відкривається кнопкою «Створити сертифікат на консультації». Листи нікому не йдуть —
/// після створення батько показує рядок «відкрийте PDF» з кнопкою.
function IssueConsultations({
  theme, busy, act, btn, inputCls, labelCls, validityMonths, onIssued, onCancel,
}: {
  theme: Theme;
  busy: boolean;
  act: (body: Record<string, unknown>, okText: string) => Promise<Payload | null>;
  btn: string;
  inputCls: string;
  labelCls: string;
  validityMonths: number;
  onIssued: (issued: { id: string; code: string }) => void;
  onCancel: () => void;
}) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-500' : 'text-stone-500';
  const [count, setCount] = useState(String(GIFT_CONSULTATIONS_COUNT));
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');

  const n = Number(count);
  const countOk = count !== '' && Number.isInteger(n) && n >= GIFT_CONSULTATIONS_MIN_COUNT && n <= GIFT_CONSULTATIONS_MAX_COUNT;

  async function submit() {
    if (!countOk) return;
    const d = await act(
      { action: 'issue_consultations', count: n, recipientName: name, message, note },
      'Сертифікат на консультації видано вручну. Листи нікому не надсилались — відкрийте PDF і передайте його людині.',
    );
    if (d?.issued) onIssued(d.issued);
  }

  return (
    <div data-gift-issue-consult
      className={`px-5 py-3 border-b ${dark ? 'border-white/[0.06] bg-amber-500/[0.04]' : 'border-stone-300/40 bg-amber-50/40'}`}>
      <div className="grid gap-x-3 gap-y-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] items-end">
        <div>
          <label htmlFor="gift-issue-count" className={`${labelCls} whitespace-nowrap`}>Консультацій</label>
          <input id="gift-issue-count" aria-label="Кількість консультацій" inputMode="numeric" className={`${inputCls} w-full tabular-nums`} value={count}
            onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, ''))} />
        </div>
        <div>
          <label htmlFor="gift-issue-name" className={`${labelCls} truncate`} title="Для кого (імʼя на сертифікаті)">Для кого (імʼя на сертифікаті)</label>
          <input id="gift-issue-name" aria-label="Для кого" className={`${inputCls} w-full`} maxLength={GIFT_NAME_MAX} placeholder="необовʼязково" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label htmlFor="gift-issue-message" className={`${labelCls} truncate`}>Побажання</label>
          <input id="gift-issue-message" aria-label="Побажання" className={`${inputCls} w-full`} maxLength={GIFT_MESSAGE_MAX} placeholder="необовʼязково — буде на сертифікаті" value={message} onChange={(e) => setMessage(e.target.value)} />
        </div>
        <div>
          <label htmlFor="gift-issue-note" className={`${labelCls} truncate`}>Нотатка для себе</label>
          <input id="gift-issue-note" aria-label="Нотатка для себе" className={`${inputCls} w-full`} maxLength={500} placeholder="необовʼязково — бачить лише адмін" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={btn} disabled={busy || !countOk} onClick={submit}>Створити</button>
          <button type="button" className={btn} disabled={busy} onClick={onCancel}>Скасувати</button>
        </div>
      </div>
      <p className={`mt-1.5 text-[11px] ${muted}`}>
        {!countOk && <span className={`mr-2 ${dark ? 'text-rose-300' : 'text-rose-700'}`}>Кількість: від {GIFT_CONSULTATIONS_MIN_COUNT} до {GIFT_CONSULTATIONS_MAX_COUNT}.</span>}
        Діятиме {validityMonths} {monthsWord(validityMonths)} від сьогодні. Це не продаж: суми нема, листи не надсилаються.
      </p>
    </div>
  );
}
