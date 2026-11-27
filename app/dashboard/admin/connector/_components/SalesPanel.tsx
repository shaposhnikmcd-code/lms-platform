'use client';

import { useEffect, useState } from 'react';
import { HiOutlinePauseCircle, HiOutlinePlayCircle } from 'react-icons/hi2';
import type { Theme } from '../../_components/adminTheme';
import { AdminPanel } from '../../_components/AdminShell';
import type { ConnectorSalesState, ConnectorSalesLocale } from '@/lib/connectorSales';
import {
  CONNECTOR_PAUSED_LABEL_DEFAULT,
  CONNECTOR_PAUSED_LABEL_MAX,
  CONNECTOR_PAUSED_NOTE_MAX,
  CONNECTOR_SALES_LOCALES,
} from '@/lib/connectorSales';

/// Панель «Продаж гри» в адмінці Конектора: зупинити/відновити продаж на /games і
/// /links/connector і задати тексти, які клієнт бачить замість «Замовити», — окремо
/// для української, англійської та польської версій. Пише через
/// `POST /api/admin/connector/sales`. Публічні сторінки читають стан на кожен
/// запит (revalidate=0), тож зміна видна одразу.
/// «В наявності, шт.» — залишок гри (порожньо — не ведеться); «чекають: N» — скільки людей
/// лишили пошту, щоб дізнатись, коли гра зʼявиться (їм іде лист, щойно її знову можна купити).

const LOCALE_TITLE: Record<ConnectorSalesLocale, string> = {
  uk: '🇺🇦 Українська',
  en: '🇬🇧 English',
  pl: '🇵🇱 Polski',
};

const NOTE_PLACEHOLDER: Record<ConnectorSalesLocale, string> = {
  uk: 'Напр.: Нова партія — у грудні. Напишіть нам, і ми повідомимо, коли гра зʼявиться',
  en: 'E.g.: New batch arrives in December. Contact us and we will let you know',
  pl: 'Np.: Nowa partia w grudniu. Napisz do nas, a damy znać, gdy gra będzie dostępna',
};

type Draft = Record<ConnectorSalesLocale, { label: string; note: string }>;

const STOCK_MAX = 100000;

type SalesResponse = { sales?: ConnectorSalesState; waiting?: number; backInStockQueued?: number; error?: string };

function toDraft(s: ConnectorSalesState): Draft {
  return {
    uk: { label: s.texts.uk.label, note: s.texts.uk.note ?? '' },
    en: { label: s.texts.en.label, note: s.texts.en.note ?? '' },
    pl: { label: s.texts.pl.label, note: s.texts.pl.note ?? '' },
  };
}

export default function SalesPanel({ theme, initial }: { theme: Theme; initial: ConnectorSalesState }) {
  const dark = theme === 'dark';
  const [sales, setSales] = useState<ConnectorSalesState>(initial);
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [stockDraft, setStockDraft] = useState<string>(initial.stock === null ? '' : String(initial.stock));
  /// Скільки людей чекає листа «знову в наявності»; null — ще не завантажено.
  const [waiting, setWaiting] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/admin/connector/sales')
      .then((r) => r.json())
      .then((d: SalesResponse) => {
        if (typeof d.waiting === 'number') setWaiting(d.waiting);
      })
      .catch(() => {});
  }, []);

  const stockDirty = stockDraft.trim() !== (sales.stock === null ? '' : String(sales.stock));

  function backInStockText(n: number | undefined): string {
    return n && n > 0 ? ` Лист «знову в наявності» надсилається ${n} ${n === 1 ? 'людині' : 'людям'}, які чекали.` : '';
  }

  async function saveStock() {
    const t = stockDraft.trim();
    const stock = t === '' ? null : Number(t);
    if (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > STOCK_MAX)) {
      setMsg({ ok: false, text: `В наявності — ціле число від 0 до ${STOCK_MAX} або порожньо (не вести)` });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/admin/connector/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock }),
      });
      const data = (await res.json().catch(() => ({}))) as SalesResponse;
      if (!res.ok || !data.sales) {
        setMsg({ ok: false, text: data.error ?? `Помилка ${res.status}` });
        return;
      }
      setSales(data.sales);
      setStockDraft(data.sales.stock === null ? '' : String(data.sales.stock));
      if (typeof data.waiting === 'number') setWaiting(data.waiting);
      setMsg({
        ok: true,
        text:
          (data.sales.stock === null
            ? 'Залишок гри не ведеться — продаж без обмежень.'
            : `Залишок гри збережено: ${data.sales.stock} шт.`) + backInStockText(data.backInStockQueued),
      });
    } catch {
      setMsg({ ok: false, text: 'Не вдалось зберегти — перевірте зʼєднання і спробуйте ще раз.' });
    } finally {
      setBusy(false);
    }
  }

  const dirty =
    sales.paused &&
    CONNECTOR_SALES_LOCALES.some(
      (loc) => draft[loc].label.trim() !== sales.texts[loc].label || draft[loc].note.trim() !== (sales.texts[loc].note ?? ''),
    );

  function setField(loc: ConnectorSalesLocale, field: 'label' | 'note', value: string) {
    setDraft((d) => ({ ...d, [loc]: { ...d[loc], [field]: value } }));
  }

  async function save(paused: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/admin/connector/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused, texts: draft }),
      });
      const data = (await res.json().catch(() => ({}))) as SalesResponse;
      if (!res.ok || !data.sales) {
        setMsg({ ok: false, text: data.error ?? `Помилка ${res.status}` });
        return;
      }
      setSales(data.sales);
      setDraft(toDraft(data.sales));
      if (typeof data.waiting === 'number') setWaiting(data.waiting);
      setMsg({
        ok: true,
        text:
          (data.sales.paused
            ? 'Продаж зупинено — на сайті замість кнопки «Замовити» показується ваш текст.'
            : 'Продаж відновлено — кнопка «Замовити» знову на сайті.') + backInStockText(data.backInStockQueued),
      });
    } catch {
      setMsg({ ok: false, text: 'Не вдалось зберегти — перевірте зʼєднання і спробуйте ще раз.' });
    } finally {
      setBusy(false);
    }
  }

  const inputCls = `w-full px-3 py-1.5 rounded-lg border text-[12px] outline-none transition-colors ${
    dark
      ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 placeholder:text-slate-600 focus:border-amber-400/40'
      : 'bg-white/80 border-stone-300/60 text-stone-800 placeholder:text-stone-400 focus:border-amber-600/50'
  }`;
  const labelCls = `block mb-1 text-[10px] uppercase tracking-[0.18em] font-medium ${dark ? 'text-slate-500' : 'text-stone-500'}`;
  const secondaryBtn = `inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-[13px] font-medium transition-colors disabled:opacity-50 ${
    dark
      ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]'
      : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100'
  }`;

  return (
    <AdminPanel theme={theme} padding="px-4 py-3" className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-[200px]">
          <span className={labelCls}>Продаж гри на сайті</span>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-semibold border ${
              sales.paused
                ? dark
                  ? 'bg-rose-500/15 text-rose-200 border-rose-500/30'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
                : dark
                  ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${sales.paused ? 'bg-rose-400' : 'bg-emerald-400'}`} />
            {sales.paused ? 'Зупинено' : 'Відкрито'}
          </span>
          {sales.updatedAt && (
            <p className={`mt-1.5 text-[11px] ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
              Змінено{' '}
              {new Date(sales.updatedAt).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
              {sales.updatedBy ? ` · ${sales.updatedBy}` : ''}
            </p>
          )}
        </div>

        <div>
          <span className={labelCls}>В наявності, шт.</span>
          <div className="flex items-center gap-2">
            <input
              aria-label="В наявності, шт."
              inputMode="numeric"
              value={stockDraft}
              onChange={(e) => setStockDraft(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="порожньо — не вести"
              className={`${inputCls} w-40 tabular-nums ${
                sales.stock === 0 ? (dark ? '!border-rose-500/50 !text-rose-200' : '!border-rose-400 !text-rose-700') : ''
              }`}
            />
            {stockDirty && (
              <button type="button" disabled={busy} onClick={saveStock} className={secondaryBtn}>
                Зберегти залишок
              </button>
            )}
          </div>
          <p className={`mt-1 text-[11px] ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
            {sales.stock === 0 ? (
              <span className={`font-semibold ${dark ? 'text-rose-300' : 'text-rose-700'}`}>Немає в наявності — сайт не приймає замовлення гри</span>
            ) : sales.stock === null ? (
              'Залишок не ведеться'
            ) : (
              `Списується при кожному замовленні`
            )}
            {waiting !== null && waiting > 0 && (
              <span className={dark ? 'text-amber-300' : 'text-amber-700'}> · чекають: {waiting}</span>
            )}
          </p>
        </div>

        <div className="flex items-end gap-2">
          {sales.paused ? (
            <>
              {dirty && (
                <button type="button" disabled={busy} onClick={() => save(true)} className={secondaryBtn}>
                  Зберегти тексти
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => save(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-[13px] font-semibold transition-colors disabled:opacity-50 bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
              >
                <HiOutlinePlayCircle className="text-base" />
                Відновити продаж
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => save(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-[13px] font-semibold transition-colors disabled:opacity-50 bg-rose-600 border-rose-600 text-white hover:bg-rose-700"
            >
              <HiOutlinePauseCircle className="text-base" />
              Зупинити продаж
            </button>
          )}
        </div>
      </div>

      <div className={`mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[150px_minmax(200px,300px)_1fr] items-center`}>
        <span className={labelCls}>Мова сторінки</span>
        <span className={labelCls}>Текст замість кнопки «Замовити»</span>
        <span className={labelCls}>Пояснення під кнопкою (необовʼязково)</span>
        {CONNECTOR_SALES_LOCALES.map((loc) => (
          <div key={loc} className="contents">
            <span className={`text-[12px] font-medium ${dark ? 'text-slate-300' : 'text-stone-700'}`}>{LOCALE_TITLE[loc]}</span>
            <input
              aria-label={`Текст кнопки (${loc})`}
              value={draft[loc].label}
              maxLength={CONNECTOR_PAUSED_LABEL_MAX}
              onChange={(e) => setField(loc, 'label', e.target.value)}
              placeholder={CONNECTOR_PAUSED_LABEL_DEFAULT[loc]}
              className={inputCls}
            />
            <input
              aria-label={`Пояснення (${loc})`}
              value={draft[loc].note}
              maxLength={CONNECTOR_PAUSED_NOTE_MAX}
              onChange={(e) => setField(loc, 'note', e.target.value)}
              placeholder={NOTE_PLACEHOLDER[loc]}
              className={inputCls}
            />
          </div>
        ))}
      </div>

      <p className={`mt-2 text-[11px] ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
        Діє на сторінки /games і /links/connector. Порожній текст кнопки — підставиться стандартний для цієї мови; порожнє
        пояснення — рядка під кнопкою не буде. Поки продаж зупинено, сайт не приймає нові замовлення.
      </p>
      {msg && (
        <p className={`mt-2 text-[12px] ${msg.ok ? (dark ? 'text-emerald-300' : 'text-emerald-700') : dark ? 'text-rose-300' : 'text-rose-700'}`}>
          {msg.text}
        </p>
      )}
    </AdminPanel>
  );
}
