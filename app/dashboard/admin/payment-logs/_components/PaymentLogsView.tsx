'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useEffect, useRef } from 'react';
import {
  HiOutlineClipboardDocumentList,
  HiOutlineCheckCircle,
  HiOutlineArrowUturnLeft,
  HiOutlineShieldExclamation,
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineClipboard,
  HiCheck,
  HiOutlineInformationCircle,
} from 'react-icons/hi2';
import { useAdminTheme, type Theme } from '../../_components/adminTheme';
import { AdminShell, AdminPanel } from '../../_components/AdminShell';
import SourceBadge, { type SaleSource } from '../../_components/SourceBadge';

export interface LogRow {
  id: string;
  createdAt: string; // ISO
  kind: string;
  /// Для kind === 'monthly': true — підписка з автосписанням, false — разова на 1 міс.,
  /// null — не знайшли відповідний Payment (легасі/orphan запис).
  autoRenew: boolean | null;
  transactionStatus: string | null;
  signatureValid: boolean | null;
  skipped: boolean;
  amount: number | null;
  currency: string | null;
  clientName: string | null;
  clientEmail: string | null;
  /// Телефон (Yearly — з підписки, Конектор — з замовлення). null для course/bundle.
  clientPhone: string | null;
  /// Telegram username (тільки Yearly). null інакше. Префікс "@" вже є.
  clientTelegram: string | null;
  /// Email що ввели в WFP-формі, якщо відрізняється від email юзера (рідкісний кейс — корисно для саппорту)
  walletEmail: string | null;
  ip: string | null;
  actionsTaken: string | null;
  skipReason: string | null;
  sendpulseSlugs: string | null;
  orderReference: string | null;
  /// Резолвиться серверно: назва курсу/пакета, тип підписки, або "Гра Конектор".
  /// null — якщо не вдалось знайти (orphan log, видалений Payment тощо).
  productName: string | null;
  saleSource: SaleSource;
}

export interface PaymentLogsData {
  logs: LogRow[];
  total: number;
  approvedCount: number;
  skippedCount: number;
  invalidSigCount: number;
  kind: 'all' | 'course' | 'bundle' | 'yearly' | 'monthly' | 'connector' | 'gift' | 'unknown';
  page: number;
  totalPages: number;
  pageSize: number;
  /// Поточний пошуковий запит (email/імʼя). Порожній рядок = без пошуку.
  query: string;
}

const KIND_TABS: { value: PaymentLogsData['kind']; label: string }[] = [
  { value: 'all',       label: 'Всі' },
  { value: 'course',    label: 'Курси' },
  { value: 'bundle',    label: 'Пакети' },
  { value: 'yearly',    label: 'Річна' },
  { value: 'monthly',   label: 'Місячна' },
  { value: 'connector', label: 'Конектор' },
  { value: 'gift',      label: 'Сертифікати' },
  { value: 'unknown',   label: 'Невідомо' },
];

export default function PaymentLogsView({ data }: { data: PaymentLogsData }) {
  const { theme, setTheme } = useAdminTheme();
  const dark = theme === 'dark';

  const buildUrl = (overrides: { page?: number; pageSize?: number; q?: string; kind?: PaymentLogsData['kind'] }) => {
    const qs = new URLSearchParams();
    const targetKind = overrides.kind ?? data.kind;
    if (targetKind !== 'all') qs.set('kind', targetKind);
    const targetPage = overrides.page ?? data.page;
    const targetSize = overrides.pageSize ?? data.pageSize;
    const targetQuery = (overrides.q ?? data.query).trim();
    if (targetPage > 1) qs.set('page', String(targetPage));
    if (targetSize !== 25) qs.set('pageSize', String(targetSize));
    if (targetQuery) qs.set('q', targetQuery);
    const s = qs.toString();
    return s ? `/dashboard/admin/payment-logs?${s}` : '/dashboard/admin/payment-logs';
  };

  // Стандартне відкриття — скролимо до верху, перекриваючи browser scroll-restoration.
  // Інакше при поверненні з іншої сторінки браузер може показати сторінку посередині.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, []);

  // Локальний інпут з 350 мс debounce → пушимо URL з ?q= через Next router (SSR refetch).
  const router = useRouter();
  const [searchInput, setSearchInput] = useState(data.query);
  // Якщо URL змінився ззовні (kind tab, paginate), синхронізуємо input.
  useEffect(() => { setSearchInput(data.query); }, [data.query]);
  useEffect(() => {
    const next = searchInput.trim();
    if (next === data.query) return;
    const tid = setTimeout(() => {
      router.push(buildUrl({ page: 1, q: next }), { scroll: false });
    }, 350);
    return () => clearTimeout(tid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  return (
    <AdminShell
      theme={theme}
      setTheme={setTheme}
      eyebrow="Admin · Логи платежів"
      title="Логи платежів"
      subtitle={
        <>
          Всі виклики{' '}
          <code className={`text-[11px] px-1.5 py-0.5 rounded ${dark ? 'bg-white/[0.06] text-slate-300' : 'bg-stone-200/70 text-stone-700'}`}>
            /api/wayforpay/callback
          </code>
          {' '}— хто стукав, з яким статусом, і що система зробила.
        </>
      }
      maxWidth="max-w-[1420px]"
    >
      {/* KPI strip */}
      <div
        className={`mb-6 rounded-2xl grid grid-cols-2 lg:grid-cols-4 overflow-hidden backdrop-blur-sm border divide-y lg:divide-y-0 lg:divide-x ${
          dark
            ? 'bg-white/[0.03] border-white/[0.06] divide-white/[0.06]'
            : 'bg-white/55 border-stone-300/50 divide-stone-300/40 shadow-[0_1px_2px_rgba(68,64,60,0.04)]'
        }`}
      >
        <Kpi theme={theme} icon={HiOutlineClipboardDocumentList} label="Всього викликів" value={data.total.toLocaleString()} />
        <Kpi theme={theme} icon={HiOutlineCheckCircle} label="Approved · оброблено" value={data.approvedCount.toLocaleString()} tone="success" />
        <Kpi theme={theme} icon={HiOutlineArrowUturnLeft} label="Skipped · дублі" value={data.skippedCount.toLocaleString()} />
        <Kpi
          theme={theme}
          icon={HiOutlineShieldExclamation}
          label="Invalid signature"
          value={data.invalidSigCount.toLocaleString()}
          tone={data.invalidSigCount > 0 ? 'danger' : 'neutral'}
        />
      </div>

      {/* Tabs + search */}
      <div className="mb-5 flex items-center gap-3 flex-wrap">
      <div
        className={`inline-flex rounded-xl p-0.5 border ${
          dark ? 'bg-black/30 border-white/[0.06]' : 'bg-stone-100/80 border-stone-300/50'
        }`}
      >
        {KIND_TABS.map(t => {
          const active = t.value === data.kind;
          return (
            <Link
              key={t.value}
              href={buildUrl({ page: 1, kind: t.value })}
              scroll={false}
              className={`px-3 py-1.5 text-[12px] font-medium rounded-lg transition-all ${
                active
                  ? dark
                    ? 'bg-white/10 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'bg-stone-900 text-white shadow-sm'
                  : dark
                    ? 'text-slate-500 hover:text-slate-200'
                    : 'text-stone-500 hover:text-stone-900'
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </div>

        <div className="relative">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Пошук за іменем або email…"
            aria-label="Пошук за іменем або email"
            className={`w-64 sm:w-72 text-[12px] rounded-lg px-3 py-1.5 outline-none transition-colors border ${
              dark
                ? 'bg-black/30 border-white/[0.08] text-slate-100 placeholder:text-slate-500 focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/20'
                : 'bg-white border-stone-300/70 text-stone-800 placeholder:text-stone-400 focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/20'
            }`}
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Очистити пошук"
              className={`absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 inline-flex items-center justify-center rounded-full text-[11px] leading-none transition-colors ${
                dark
                  ? 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.08]'
                  : 'text-stone-500 hover:text-stone-900 hover:bg-stone-200/70'
              }`}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Table panel */}
      <AdminPanel theme={theme} padding="p-0">
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-[13px]">
            <colgroup>
              <col style={{ width: '110px' }} />
              <col style={{ width: '220px' }} />
              <col style={{ width: '110px' }} />
              <col style={{ width: '200px' }} />
              <col style={{ width: '110px' }} />
              <col style={{ width: '90px' }} />
              <col style={{ width: '110px' }} />
              <col style={{ width: '130px' }} />
              <col style={{ width: '130px' }} />
              <col style={{ width: '130px' }} />
            </colgroup>
            <thead className={`border-b ${dark ? 'border-white/[0.06] bg-black/10' : 'border-stone-300/40 bg-stone-50/40'}`}>
              <tr>
                <Th theme={theme}>Час</Th>
                <Th theme={theme}>Клієнт</Th>
                <Th theme={theme} align="center">Тип</Th>
                <Th theme={theme}>Вид</Th>
                <Th theme={theme}>
                  <span className="inline-flex items-center gap-1.5">
                    Статус
                    <StatusInfoButton theme={theme} />
                  </span>
                </Th>
                <Th theme={theme}>Сума</Th>
                <Th theme={theme}>IP</Th>
                <Th theme={theme}>Дії</Th>
                <Th theme={theme}>SendPulse</Th>
                <Th theme={theme}>Order ref</Th>
              </tr>
            </thead>
            <tbody className={dark ? 'divide-y divide-white/[0.04]' : 'divide-y divide-stone-200/60'}>
              {data.logs.length === 0 ? (
                <tr>
                  <td colSpan={10} className={`px-4 py-14 text-center text-sm ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
                    Логів немає
                  </td>
                </tr>
              ) : (
                data.logs.map(log => {
                  const dt = new Date(log.createdAt);
                  return (
                    <tr key={log.id} className={dark ? 'hover:bg-white/[0.02]' : 'hover:bg-stone-50/60'}>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <p className={`text-[13px] tabular-nums ${dark ? 'text-slate-200' : 'text-stone-800'}`}>
                          {fmtKyivDate(dt)}
                        </p>
                        <p className={`text-[11px] tabular-nums ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
                          {fmtKyivTime(dt)}
                        </p>
                      </td>
                      <td
                        className="px-4 py-2.5 max-w-[220px]"
                        title={[
                          log.clientName,
                          log.clientEmail,
                          log.walletEmail ? `WFP: ${log.walletEmail}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      >
                        {log.clientName || log.clientEmail ? (
                          <div className="flex items-center gap-2 min-w-0">
                            <SourceBadge source={log.saleSource} size={16} />
                            <div className="flex flex-col gap-0.5 min-w-0">
                              <span className={`text-[13px] font-medium truncate ${dark ? 'text-slate-100' : 'text-stone-900'}`}>
                                {log.clientName ?? '—'}
                              </span>
                              <span className={`text-[11px] truncate ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
                                {log.clientEmail ?? ''}
                              </span>
                              {log.clientPhone && (
                                <span className={`text-[11px] inline-flex items-center gap-1 truncate ${dark ? 'text-slate-400' : 'text-stone-600'}`}>
                                  <span aria-hidden>📞</span>
                                  <span>{log.clientPhone}</span>
                                </span>
                              )}
                              {log.clientTelegram && (
                                <span className={`text-[11px] inline-flex items-center gap-1 truncate ${dark ? 'text-sky-300/85' : 'text-sky-700'}`}>
                                  <span aria-hidden>✈</span>
                                  <span>{log.clientTelegram}</span>
                                </span>
                              )}
                              {log.walletEmail && (
                                <span
                                  className={`text-[10px] truncate ${dark ? 'text-amber-400/70' : 'text-amber-700/80'}`}
                                  title={`Email вказаний у формі WFP: ${log.walletEmail}`}
                                >
                                  WFP: {log.walletEmail}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className={`text-[11px] ${dark ? 'text-slate-600' : 'text-stone-400'}`}>—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <TypePill theme={theme} kind={log.kind} />
                      </td>
                      <td className="px-4 py-2.5 w-[200px] max-w-[200px]">
                        {log.productName ? (
                          <CopyableCell
                            theme={theme}
                            text={log.productName}
                            showCopy={false}
                            textClassName={`text-[11px] font-semibold tracking-[-0.005em] rounded-md border px-2 py-0.5 ${kindPillClasses(log.kind, dark)}`}
                          />
                        ) : (
                          <span className={`text-[11px] ${dark ? 'text-slate-600' : 'text-stone-400'}`}>—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge
                          theme={theme}
                          transactionStatus={log.transactionStatus}
                          signatureValid={log.signatureValid}
                          skipped={log.skipped}
                        />
                      </td>
                      <td className={`px-4 py-2.5 text-[12px] tabular-nums whitespace-nowrap ${dark ? 'text-slate-300' : 'text-stone-700'}`}>
                        {log.amount != null ? `${log.amount} ${log.currency ?? 'UAH'}` : '—'}
                      </td>
                      <td className={`px-4 py-2.5 text-[11px] tabular-nums ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
                        {log.ip ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 w-[100px] max-w-[100px]">
                        {log.actionsTaken || log.skipReason ? (
                          <div className="flex flex-col gap-1 min-w-0">
                            {log.skipReason && (
                              <CopyableCell
                                theme={theme}
                                text={`skip:${log.skipReason}`}
                                showCopy={false}
                                textClassName={`text-[12px] font-medium tracking-[-0.005em] ${dark ? 'text-slate-100' : 'text-stone-900'}`}
                              />
                            )}
                            {log.actionsTaken && (
                              <CopyableCell
                                theme={theme}
                                text={log.actionsTaken}
                                showCopy={false}
                                textClassName={`text-[12px] font-medium tracking-[-0.005em] ${dark ? 'text-slate-100' : 'text-stone-900'}`}
                              />
                            )}
                          </div>
                        ) : (
                          <span className={`text-[11px] ${dark ? 'text-slate-600' : 'text-stone-400'}`}>—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 w-[100px] max-w-[100px]">
                        {log.sendpulseSlugs ? (
                          <CopyableCell
                            theme={theme}
                            text={log.sendpulseSlugs}
                            showCopy={false}
                            textClassName={`text-[12px] font-medium tracking-[-0.005em] ${dark ? 'text-slate-100' : 'text-stone-900'}`}
                          />
                        ) : (
                          <span className={`text-[11px] ${dark ? 'text-slate-600' : 'text-stone-400'}`}>—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 w-[100px] max-w-[100px]">
                        {log.orderReference ? (
                          <CopyableCell
                            theme={theme}
                            text={log.orderReference}
                            showCopy={false}
                            textClassName={`text-[12px] font-medium tracking-[-0.005em] ${dark ? 'text-slate-100' : 'text-stone-900'}`}
                          />
                        ) : (
                          <span className={`text-[11px] ${dark ? 'text-slate-600' : 'text-stone-400'}`}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {data.total > 0 && (
          <ServerPaginationBar
            theme={theme}
            page={data.page}
            totalPages={data.totalPages}
            total={data.total}
            pageSize={data.pageSize}
            buildUrl={buildUrl}
          />
        )}
      </AdminPanel>
    </AdminShell>
  );
}

/// Комірка з двома діями:
/// - Клік по тексту → розгорнути (текст переноситься, можна виділяти). Клік поза
///   коміркою згортає.
/// - Клік по іконці кліпборду → копіює в буфер, на 1.5с показує зелений check
///   + маленький "Скопійовано" toast над коміркою.
/// Hover-ефекту з повним текстом немає — повний текст видно після розгортання кліком.
function CopyableCell({
  text,
  textClassName,
  theme,
  showCopy = true,
}: {
  text: string;
  textClassName?: string;
  theme: Theme;
  /// За замовчуванням поряд з текстом є іконка "скопіювати". Для колонок типу
  /// "Вид" (назва курсу/пакета) копіювання не має сенсу — можна вимкнути.
  showCopy?: boolean;
}) {
  const dark = theme === 'dark';
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);

  // Клік поза коміркою → згортаємо.
  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [expanded]);

  const handleToggleExpand = () => {
    // Під час активного виділення не перемикаємо стан — юзер виділяє текст.
    const sel = window.getSelection?.();
    if (sel && sel.toString().length > 0) return;
    setExpanded(prev => !prev);
  };

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard недоступний — fallback: юзер виділить і скопіює руками
    }
  };

  const containerBg = expanded
    ? dark ? 'bg-white/[0.05] ring-1 ring-white/10' : 'bg-stone-900/[0.04] ring-1 ring-stone-900/10'
    : dark ? 'hover:bg-white/[0.05]' : 'hover:bg-stone-900/[0.04]';
  const focusRing = dark ? 'focus-visible:ring-amber-400/40' : 'focus-visible:ring-amber-600/40';

  return (
    <span ref={wrapperRef} className="group/copy relative inline-flex w-full max-w-full">
      <span
        className={`inline-flex items-start gap-1.5 w-full max-w-full rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 transition-colors ${containerBg}`}
      >
        <button
          type="button"
          onClick={handleToggleExpand}
          aria-label={expanded ? 'Згорнути поле' : 'Розгорнути поле повністю'}
          aria-expanded={expanded}
          className={`text-left min-w-0 flex-1 cursor-pointer select-text outline-none focus-visible:ring-2 ${focusRing} rounded-sm`}
        >
          <span
            className={`block ${expanded ? 'whitespace-normal break-all' : 'truncate'} ${textClassName ?? ''}`}
          >
            {text}
          </span>
        </button>
        {showCopy && (
          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? 'Скопійовано' : 'Скопіювати в буфер'}
            className={`flex-shrink-0 inline-flex items-center justify-center w-4 h-4 mt-[1px] rounded transition-all outline-none focus-visible:ring-2 cursor-pointer ${focusRing} ${
              copied
                ? dark ? 'text-emerald-300' : 'text-emerald-600'
                : dark
                  ? 'text-slate-500 opacity-40 group-hover/copy:opacity-100 hover:text-slate-200'
                  : 'text-stone-500 opacity-40 group-hover/copy:opacity-100 hover:text-stone-900'
            }`}
          >
            {copied ? <HiCheck className="w-3.5 h-3.5" /> : <HiOutlineClipboard className="w-3.5 h-3.5" />}
          </button>
        )}
      </span>

      {copied && (
        <span
          role="status"
          aria-live="polite"
          className={`pointer-events-none absolute bottom-full left-0 mb-1.5 z-20 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold shadow-lg border whitespace-nowrap ${
            dark
              ? 'bg-slate-900 border-emerald-500/30 text-emerald-300 shadow-black/40'
              : 'bg-stone-900 border-emerald-400/40 text-emerald-300 shadow-stone-900/30'
          }`}
        >
          <HiCheck className="w-3 h-3" /> Скопійовано
          <span
            className={`absolute top-full left-3 w-0 h-0 border-l-[5px] border-r-[5px] border-t-[5px] border-l-transparent border-r-transparent ${
              dark ? 'border-t-slate-900' : 'border-t-stone-900'
            }`}
          />
        </span>
      )}
    </span>
  );
}

function Kpi({
  label,
  value,
  icon: Icon,
  tone = 'neutral',
  theme,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'neutral' | 'success' | 'warning' | 'danger';
  theme: Theme;
}) {
  const dark = theme === 'dark';
  const toneColor = {
    neutral: dark ? 'text-white' : 'text-stone-900',
    success: dark ? 'text-emerald-300' : 'text-emerald-800',
    warning: dark ? 'text-amber-300' : 'text-amber-800',
    danger:  dark ? 'text-rose-300 drop-shadow-[0_0_10px_rgba(251,113,133,0.35)]' : 'text-rose-700 drop-shadow-[0_0_8px_rgba(190,18,60,0.2)]',
  }[tone];
  return (
    <div className="px-5 py-5">
      <div className="flex items-center gap-2 mb-2">
        <Icon className={`text-sm ${dark ? 'text-slate-500' : 'text-stone-500'}`} />
        <div className={`text-[10px] uppercase tracking-[0.18em] font-medium ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
          {label}
        </div>
      </div>
      <div className={`text-[24px] font-semibold tabular-nums leading-none ${toneColor}`}>
        {value}
      </div>
    </div>
  );
}

function Th({
  children,
  theme,
  title,
  align = 'left',
}: {
  children: React.ReactNode;
  theme: Theme;
  title?: string;
  align?: 'left' | 'center' | 'right';
}) {
  const dark = theme === 'dark';
  const alignCls = align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';
  return (
    <th
      title={title}
      className={`${alignCls} px-4 py-3 text-[10px] font-semibold uppercase tracking-[0.18em] whitespace-nowrap ${dark ? 'text-slate-500' : 'text-stone-500'} ${title ? 'cursor-help' : ''}`}
    >
      {children}
    </th>
  );
}

/// Пілл-стилі (bg+text+border) по kind — синхронізовано з TypePill.
/// Переюзається для колонки "Вид" щоб текст мав такий же кольоровий фон як Тип.
function kindPillClasses(kind: string, dark: boolean): string {
  switch (kind) {
    case 'course':    return dark ? 'bg-sky-500/15 text-sky-300 border-sky-500/20'          : 'bg-sky-500/10 text-sky-800 border-sky-500/25';
    case 'bundle':    return dark ? 'bg-violet-500/15 text-violet-300 border-violet-500/20' : 'bg-violet-500/10 text-violet-800 border-violet-500/25';
    case 'yearly':
    case 'monthly':   return dark ? 'bg-amber-500/15 text-amber-300 border-amber-500/20'    : 'bg-amber-500/10 text-amber-800 border-amber-500/25';
    case 'connector': return dark ? 'bg-orange-500/15 text-orange-300 border-orange-500/20' : 'bg-orange-500/10 text-orange-800 border-orange-500/25';
    case 'gift':      return dark ? 'bg-rose-500/15 text-rose-300 border-rose-500/20'       : 'bg-rose-500/10 text-rose-800 border-rose-500/25';
    default:          return dark ? 'bg-slate-500/20 text-slate-400 border-slate-500/20'    : 'bg-stone-200/70 text-stone-600 border-stone-300/70';
  }
}

function TypePill({ kind, theme }: { kind: string; theme: Theme }) {
  const dark = theme === 'dark';
  // Тип = широка категорія. monthly і yearly — одна програма, один пілл.
  // Вид (поруч) деталізує: "Річна підписка" / "Місячна Автоплатіж" / "Місячна на 1 міс.".
  const map: Record<string, { label: string; dark: string; light: string }> = {
    course:    { label: 'Курс',           dark: 'bg-sky-500/15 text-sky-300 border-sky-500/20',            light: 'bg-sky-500/10 text-sky-800 border-sky-500/25' },
    bundle:    { label: 'Пакет',          dark: 'bg-violet-500/15 text-violet-300 border-violet-500/20',   light: 'bg-violet-500/10 text-violet-800 border-violet-500/25' },
    yearly:    { label: 'Річна програма', dark: 'bg-amber-500/15 text-amber-300 border-amber-500/20',      light: 'bg-amber-500/10 text-amber-800 border-amber-500/25' },
    monthly:   { label: 'Річна програма', dark: 'bg-amber-500/15 text-amber-300 border-amber-500/20',      light: 'bg-amber-500/10 text-amber-800 border-amber-500/25' },
    connector: { label: 'Гра',            dark: 'bg-orange-500/15 text-orange-300 border-orange-500/20',   light: 'bg-orange-500/10 text-orange-800 border-orange-500/25' },
    gift:      { label: 'Сертифікат',     dark: 'bg-rose-500/15 text-rose-300 border-rose-500/20',         light: 'bg-rose-500/10 text-rose-800 border-rose-500/25' },
    unknown:   { label: '?',              dark: 'bg-slate-500/20 text-slate-400 border-slate-500/20',      light: 'bg-stone-200/70 text-stone-600 border-stone-300/70' },
  };
  const m = map[kind] ?? map.unknown;
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-semibold border ${dark ? m.dark : m.light}`}>
      {m.label}
    </span>
  );
}

function StatusInfoButton({ theme }: { theme: Theme }) {
  const dark = theme === 'dark';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  type Item = {
    badge: { transactionStatus: string | null; signatureValid: boolean | null; skipped: boolean };
    summary: string;
    causes?: string[];
  };
  const items: Item[] = [
    {
      badge: { transactionStatus: 'Approved', signatureValid: true, skipped: false },
      summary: 'WayForPay підтвердив успішну оплату. Платіж зарахований, доступ відкрито, листи надіслано.',
    },
    {
      badge: { transactionStatus: 'Declined', signatureValid: true, skipped: false },
      summary: 'Банк або WayForPay відхилив транзакцію. Можливі причини:',
      causes: [
        'недостатньо коштів на картці',
        'картка заблокована, прострочена або не для онлайн-платежів',
        'не пройшла перевірка 3DS / SCA',
        'клієнт натиснув "Скасувати" на формі',
        'перевищено ліміт банку',
      ],
    },
    {
      badge: { transactionStatus: 'Expired', signatureValid: true, skipped: false },
      summary: 'Час оплати вийшов — клієнт відкрив форму WayForPay, але не завершив платіж у відведений термін (~30 хв). Доступ не відкрито.',
    },
    {
      badge: { transactionStatus: 'InProcessing', signatureValid: true, skipped: false },
      summary: 'Платіж проходить обробку на стороні банку (3DS, антифрод). Тимчасовий стан — фінальний callback з Approved або Declined прийде пізніше.',
    },
    {
      badge: { transactionStatus: null, signatureValid: false, skipped: false },
      summary: 'Підпис callback-у не співпадає — потенційна підробка або неправильний merchantSecret. Доступ НЕ відкрито, лог зберігається для розслідування.',
    },
    {
      badge: { transactionStatus: null, signatureValid: true, skipped: true },
      summary: 'Лог отримано, але оброблено без дії. Можливі причини:',
      causes: [
        'дублікат orderReference (callback прийшов повторно)',
        'тестовий callback від WayForPay',
        'не вдалося ідентифікувати продукт за orderReference',
      ],
    },
  ];

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label="Що означають статуси"
        className={`inline-flex items-center justify-center w-5 h-5 rounded-full border transition-colors ${
          dark
            ? 'text-amber-300 border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25'
            : 'text-amber-800 border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25'
        }`}
      >
        <HiOutlineInformationCircle className="text-[14px]" />
      </button>
      {open && (
        <div
          className={`absolute right-0 top-full mt-1.5 w-[460px] rounded-xl py-2 z-30 backdrop-blur-md border normal-case tracking-normal ${
            dark
              ? 'bg-[#161821]/95 border-white/[0.08] shadow-[0_12px_32px_rgba(0,0,0,0.5)]'
              : 'bg-white/95 border-stone-300/60 shadow-[0_12px_32px_rgba(68,64,60,0.15)]'
          }`}
        >
          <div className={`px-3 pb-2 mb-1 border-b text-[11px] font-semibold uppercase tracking-[0.18em] ${
            dark ? 'border-white/[0.06] text-slate-400' : 'border-stone-200 text-stone-500'
          }`}>
            Статуси WayForPay callback
          </div>
          {items.map((it, i) => (
            <div key={i} className="px-3 py-2 flex items-start gap-3">
              <span className="shrink-0 w-[110px] flex justify-start mt-0.5">
                <StatusBadge
                  theme={theme}
                  transactionStatus={it.badge.transactionStatus}
                  signatureValid={it.badge.signatureValid}
                  skipped={it.badge.skipped}
                />
              </span>
              <div className="min-w-0 flex-1">
                <p className={`text-[12px] leading-snug ${dark ? 'text-slate-300' : 'text-stone-700'}`}>
                  {it.summary}
                </p>
                {it.causes && (
                  <ul className={`mt-1 space-y-0.5 text-[11.5px] leading-snug list-disc pl-4 ${dark ? 'text-slate-400' : 'text-stone-600'}`}>
                    {it.causes.map((c, j) => <li key={j}>{c}</li>)}
                  </ul>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StatusBadge({
  transactionStatus,
  signatureValid,
  skipped,
  theme,
}: {
  transactionStatus: string | null;
  signatureValid: boolean | null;
  skipped: boolean;
  theme: Theme;
}) {
  const dark = theme === 'dark';
  let label = transactionStatus ?? '—';
  let darkCls = 'bg-slate-500/20 text-slate-400 border-slate-500/20';
  let lightCls = 'bg-stone-200/70 text-stone-600 border-stone-300/70';

  if (signatureValid === false) {
    label = 'Invalid sig';
    darkCls = 'bg-rose-500/15 text-rose-300 border-rose-500/20';
    lightCls = 'bg-rose-500/10 text-rose-700 border-rose-500/25';
  } else if (skipped) {
    label = 'Skipped';
    // neutral — уже встановлено вище
  } else if (transactionStatus === 'Approved') {
    label = 'Approved';
    darkCls = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20';
    lightCls = 'bg-emerald-500/10 text-emerald-800 border-emerald-500/25';
  } else if (transactionStatus === 'Declined' || transactionStatus === 'Expired') {
    darkCls = 'bg-rose-500/15 text-rose-300 border-rose-500/20';
    lightCls = 'bg-rose-500/10 text-rose-700 border-rose-500/25';
  }

  return (
    <span className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded-md border ${dark ? darkCls : lightCls}`}>
      {label}
    </span>
  );
}

function ServerPaginationBar({
  theme,
  page,
  totalPages,
  total,
  pageSize,
  buildUrl,
}: {
  theme: Theme;
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  buildUrl: (overrides: { page?: number; pageSize?: number }) => string;
}) {
  const dark = theme === 'dark';
  const pageStart = (page - 1) * pageSize;
  const pageEnd = Math.min(pageStart + pageSize, total);
  const pages = computePageList(page, totalPages);
  const btnBase = 'inline-flex items-center justify-center h-7 min-w-7 px-2 rounded-md text-[12px] tabular-nums transition-colors';
  const btnIdle = dark
    ? 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] border border-white/[0.06]'
    : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100 border border-stone-300/50';
  const btnActive = dark
    ? 'bg-amber-400/15 text-amber-200 border border-amber-400/30'
    : 'bg-amber-100 text-amber-800 border border-amber-300/60';
  const btnDisabled = dark
    ? 'text-slate-600 border border-white/[0.04] cursor-not-allowed pointer-events-none'
    : 'text-stone-300 border border-stone-200/60 cursor-not-allowed pointer-events-none';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t text-[12px] ${
      dark ? 'border-white/[0.06] text-slate-400' : 'border-stone-300/40 text-stone-600'
    }`}>
      <div className="tabular-nums">
        Показано <span className={dark ? 'text-slate-200' : 'text-stone-800'}>{pageStart + 1}–{pageEnd}</span> з{' '}
        <span className={dark ? 'text-slate-200' : 'text-stone-800'}>{total}</span>
      </div>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2">
          <span>На сторінці:</span>
          {/* page-size — server-side, тому через нативний <select> з window.location */}
          <select
            value={pageSize}
            onChange={(e) => {
              const next = Number(e.target.value);
              window.location.href = buildUrl({ pageSize: next, page: 1 });
            }}
            className={`h-7 px-2 rounded-md text-[12px] outline-none ${
              dark
                ? 'bg-white/[0.04] border border-white/[0.08] text-slate-200'
                : 'bg-white/80 border border-stone-300/60 text-stone-800'
            }`}
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </label>
        <div className="flex items-center gap-1">
          {page > 1 ? (
            <Link href={buildUrl({ page: page - 1 })} className={`${btnBase} ${btnIdle}`} aria-label="Попередня сторінка">
              <HiOutlineChevronLeft className="text-sm" />
            </Link>
          ) : (
            <span className={`${btnBase} ${btnDisabled}`}><HiOutlineChevronLeft className="text-sm" /></span>
          )}
          {pages.map((p, i) =>
            p === '…' ? (
              <span key={`dots-${i}`} className={`${btnBase} ${dark ? 'text-slate-600' : 'text-stone-400'}`}>…</span>
            ) : p === page ? (
              <span key={p} className={`${btnBase} ${btnActive}`} aria-current="page">{p}</span>
            ) : (
              <Link key={p} href={buildUrl({ page: p })} className={`${btnBase} ${btnIdle}`}>{p}</Link>
            ),
          )}
          {page < totalPages ? (
            <Link href={buildUrl({ page: page + 1 })} className={`${btnBase} ${btnIdle}`} aria-label="Наступна сторінка">
              <HiOutlineChevronRight className="text-sm" />
            </Link>
          ) : (
            <span className={`${btnBase} ${btnDisabled}`}><HiOutlineChevronRight className="text-sm" /></span>
          )}
        </div>
      </div>
    </div>
  );
}

const KYIV_DATE_FMT = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const KYIV_TIME_FMT = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function fmtKyivDate(d: Date): string {
  return KYIV_DATE_FMT.format(d);
}

function fmtKyivTime(d: Date): string {
  return KYIV_TIME_FMT.format(d);
}

function computePageList(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | '…')[] = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push('…');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push('…');
  pages.push(total);
  return pages;
}
