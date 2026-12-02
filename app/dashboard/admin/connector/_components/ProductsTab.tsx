'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { HiOutlinePlus, HiOutlinePhoto, HiOutlineXMark, HiOutlineChevronRight, HiOutlineStar } from 'react-icons/hi2';
import type { Theme } from '../../_components/adminTheme';
import { AdminPanel } from '../../_components/AdminShell';
import type { ConnectorSalesState, ConnectorSalesLocale } from '@/lib/connectorSales';
import {
  missingTranslations,
  describeMissingTranslations,
  TRANSLATABLE_FIELD_LABEL,
  type TranslatableField,
} from '@/lib/printTranslations';

type MissingTranslations = { en: TranslatableField[]; pl: TranslatableField[] };
import {
  CONNECTOR_PAUSED_LABEL_DEFAULT,
  CONNECTOR_PAUSED_LABEL_MAX,
  CONNECTOR_PAUSED_NOTE_MAX,
} from '@/lib/connectorSales';

/// Вкладка «Товари» в розділі «Поліграфія» адмінки: усе, що продається на сторінці /games («Поліграфія») —
/// гра «Конектор» першим рядком і товари каталогу (наліпки тощо) такими самими рядками.
/// Адмін міняє назву, опис, ціну й фото товару, ховає його з сайту або зупиняє продаж зі своїм
/// текстом; у гри — залишок, зупинку продажу і тексти замість кнопки «Замовити».
/// Усі тексти: українські видимі, EN/PL — у згорнутому блоку «Переклади».
/// «В наявності, шт.» — залишок (порожньо — не ведеться); «чекають: N» — скільки людей
/// лишили пошту, щоб дізнатись, коли товар/гра зʼявиться.
/// Товари пишуть через `/api/admin/print-products`, гра — через `/api/admin/connector/sales`,
/// фото вантажиться через `/api/upload`. Ціна гри і наявного товару тут лише для читання:
/// вона в `CategoryPromoOverride` (category `connector` / `print:<id>`), міняється на
/// /dashboard/admin/courses разом із промокодами. Ціну нового товару задають при створенні.

interface Product {
  id: string;
  slug: string;
  titleUk: string;
  titleEn: string | null;
  titlePl: string | null;
  descriptionUk: string;
  descriptionEn: string | null;
  descriptionPl: string | null;
  /// Чинна ціна (з «Курсів»; без запису там — початкова).
  price: number;
  images: string[];
  active: boolean;
  paused: boolean;
  pausedLabel: string | null;
  pausedNote: string | null;
  pausedLabelEn: string | null;
  pausedNoteEn: string | null;
  pausedLabelPl: string | null;
  pausedNotePl: string | null;
  /// Залишок, шт.; null — не ведеться.
  stock: number | null;
  /// Скільки людей чекає листа «знову в наявності».
  waiting: number;
}

type Draft = Omit<Product, 'id' | 'slug' | 'price' | 'stock' | 'waiting'> & { price: string; stock: string };

const STOCK_MAX = 100000;
const GAME_IMAGE = '/Connector%20game.jpg';
const GAME_ID = 'game';

const EMPTY: Draft = {
  titleUk: '', titleEn: '', titlePl: '',
  descriptionUk: '', descriptionEn: '', descriptionPl: '',
  price: '', stock: '', images: [], active: true, paused: false,
  pausedLabel: '', pausedNote: '', pausedLabelEn: '', pausedNoteEn: '', pausedLabelPl: '', pausedNotePl: '',
};

/// Чернетка без ціни — для PATCH: ціну наявного товару тут не міняють (вона в «Курсах»).
function omitPrice(d: Draft): Partial<Draft> {
  const rest: Partial<Draft> = { ...d };
  delete rest.price;
  return rest;
}

function toDraft(p: Product): Draft {
  return {
    titleUk: p.titleUk, titleEn: p.titleEn ?? '', titlePl: p.titlePl ?? '',
    descriptionUk: p.descriptionUk, descriptionEn: p.descriptionEn ?? '', descriptionPl: p.descriptionPl ?? '',
    price: String(p.price), stock: p.stock === null ? '' : String(p.stock), images: p.images, active: p.active, paused: p.paused,
    pausedLabel: p.pausedLabel ?? '', pausedNote: p.pausedNote ?? '',
    pausedLabelEn: p.pausedLabelEn ?? '', pausedNoteEn: p.pausedNoteEn ?? '',
    pausedLabelPl: p.pausedLabelPl ?? '', pausedNotePl: p.pausedNotePl ?? '',
  };
}

const TRANSLATED = [
  { key: 'En', title: '🇬🇧 English', short: 'EN', label: 'pausedLabelEn', note: 'pausedNoteEn' },
  { key: 'Pl', title: '🇵🇱 Polski', short: 'PL', label: 'pausedLabelPl', note: 'pausedNotePl' },
] as const;

function useStyles(dark: boolean) {
  return {
    inputCls: `w-full px-3 py-2 rounded-lg border text-[13px] outline-none transition-colors ${
      dark
        ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 placeholder:text-slate-600 focus:border-amber-400/40'
        : 'bg-white/80 border-stone-300/60 text-stone-800 placeholder:text-stone-400 focus:border-amber-600/50'
    }`,
    labelCls: `block mb-1 text-[10px] uppercase tracking-[0.18em] font-medium ${dark ? 'text-slate-500' : 'text-stone-500'}`,
    muted: dark ? 'text-slate-500' : 'text-stone-500',
    secondaryBtn: `px-4 py-2 rounded-lg border text-[13px] font-medium transition-colors disabled:opacity-50 ${
      dark ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]' : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100'
    }`,
    primaryBtn:
      'px-4 py-2 rounded-lg border text-[13px] font-semibold bg-amber-600 border-amber-600 text-white hover:bg-amber-700 transition-colors disabled:opacity-50',
  };
}

type GameDraft = Record<ConnectorSalesLocale, { label: string; note: string }>;

/// Власний текст кнопки: стандартний («Очікується поповнення») у поле не підставляємо —
/// він показується як placeholder, а порожнє поле означає «стандартний текст» (його підставляє сайт).
function ownLabel(s: ConnectorSalesState, loc: ConnectorSalesLocale): string {
  const label = s.texts[loc].label;
  return label.trim() === CONNECTOR_PAUSED_LABEL_DEFAULT[loc] ? '' : label;
}

function toGameDraft(s: ConnectorSalesState): GameDraft {
  return {
    uk: { label: ownLabel(s, 'uk'), note: s.texts.uk.note ?? '' },
    en: { label: ownLabel(s, 'en'), note: s.texts.en.note ?? '' },
    pl: { label: ownLabel(s, 'pl'), note: s.texts.pl.note ?? '' },
  };
}

/// Чи є в перекладі щось, чого немає в стандартному тексті (для позначки «заповнено: EN, PL»).
function gameTranslated(s: ConnectorSalesState, loc: 'en' | 'pl'): boolean {
  const t = s.texts[loc];
  return !!t.note || t.label.trim() !== CONNECTOR_PAUSED_LABEL_DEFAULT[loc];
}

/// Тексти паузи гри для `missingTranslations`: стандартні тексти (кнопка за замовчуванням) за переклад не рахуються.
function gameMissing(d: GameDraft): MissingTranslations {
  return missingTranslations({
    pausedLabel: d.uk.label, pausedNote: d.uk.note,
    pausedLabelEn: d.en.label, pausedNoteEn: d.en.note,
    pausedLabelPl: d.pl.label, pausedNotePl: d.pl.note,
  });
}

function MissingPill({ dark, missing }: { dark: boolean; missing: MissingTranslations }) {
  const langs = (['en', 'pl'] as const).filter((l) => missing[l].length > 0);
  if (langs.length === 0) return null;
  return (
    <span
      title={describeMissingTranslations(missing)}
      className={`px-2 py-0.5 rounded-md text-[11px] font-medium border whitespace-nowrap ${
        dark ? 'bg-amber-500/10 text-amber-200 border-amber-400/25' : 'bg-amber-50 text-amber-800 border-amber-200'
      }`}
    >
      без перекладу: {langs.map((l) => l.toUpperCase()).join(', ')}
    </span>
  );
}

type SalesResponse = { sales?: ConnectorSalesState; waiting?: number; backInStockQueued?: number; error?: string };

export default function ProductsTab({
  theme,
  sales,
  onSalesChange,
  gamePrice,
  openGame,
}: {
  theme: Theme;
  sales: ConnectorSalesState;
  onSalesChange: (s: ConnectorSalesState) => void;
  gamePrice: number;
  /// Відкрити редагування гри одразу (кнопка «Змінити» у нагадуванні на вкладці «Замовлення»).
  openGame: boolean;
}) {
  const dark = theme === 'dark';
  const { muted } = useStyles(dark);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /// id товару, який редагується; 'new' — форма нового товару; GAME_ID — гра; null — усе згорнуто.
  const [openId, setOpenId] = useState<string | null>(openGame ? GAME_ID : null);
  /// Повідомлення після збереження (напр. «лист про наявність іде N людям»).
  const [notice, setNotice] = useState<string | null>(null);
  /// Скільки людей чекає листа «знову в наявності» на гру; null — ще не завантажено.
  const [gameWaiting, setGameWaiting] = useState<number | null>(null);

  function handleSaved(list: Product[], backInStockQueued: number) {
    setProducts(list);
    setOpenId(null);
    setNotice(
      backInStockQueued > 0
        ? `Товар знову в наявності — лист надсилається ${backInStockQueued} ${backInStockQueued === 1 ? 'людині' : 'людям'}, які чекали.`
        : null,
    );
  }

  function handleGameSaved(next: ConnectorSalesState, waiting: number | undefined, backInStockQueued: number) {
    onSalesChange(next);
    if (typeof waiting === 'number') setGameWaiting(waiting);
    setOpenId(null);
    setNotice(
      backInStockQueued > 0
        ? `Гра знову в наявності — лист надсилається ${backInStockQueued} ${backInStockQueued === 1 ? 'людині' : 'людям'}, які чекали.`
        : null,
    );
  }

  useEffect(() => {
    fetch('/api/admin/print-products')
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { products?: Product[]; error?: string };
        if (!r.ok || !d.products) throw new Error(d.error ?? `Помилка ${r.status}`);
        setProducts(d.products);
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : 'Не вдалось завантажити товари'));
    fetch('/api/admin/connector/sales')
      .then((r) => r.json())
      .then((d: SalesResponse) => {
        if (typeof d.waiting === 'number') setGameWaiting(d.waiting);
      })
      .catch(() => {});
  }, []);

  if (loadError) {
    return <AdminPanel theme={theme} padding="p-6"><p className={dark ? 'text-rose-300' : 'text-rose-700'}>{loadError}</p></AdminPanel>;
  }
  if (!products) {
    return <AdminPanel theme={theme} padding="p-6"><p className={`text-sm ${muted}`}>Завантаження…</p></AdminPanel>;
  }

  return (
    <div className="space-y-3" data-products-tab>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`text-[12px] ${muted}`}>
          Усе, що продається на сторінці «Поліграфія»: гра й товари. Їдуть однією посилкою.
        </p>
        {openId !== 'new' && (
          <button
            type="button"
            onClick={() => setOpenId('new')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-[13px] font-semibold bg-amber-600 border-amber-600 text-white hover:bg-amber-700 transition-colors"
          >
            <HiOutlinePlus className="text-base" />
            Додати товар
          </button>
        )}
      </div>

      {notice && <p className={`text-[12px] ${dark ? 'text-emerald-300' : 'text-emerald-700'}`}>{notice}</p>}

      {openId === 'new' && (
        <ProductEditor
          theme={theme}
          product={null}
          onCancel={() => setOpenId(null)}
          onSaved={handleSaved}
        />
      )}

      {/* Гра «Конектор» — першим рядком, тим самим виглядом, що й товар */}
      {openId === GAME_ID ? (
        <GameEditor
          theme={theme}
          sales={sales}
          gamePrice={gamePrice}
          waiting={gameWaiting}
          onCancel={() => setOpenId(null)}
          onSaved={handleGameSaved}
        />
      ) : (
        <ItemRow
          theme={theme}
          image={GAME_IMAGE}
          title="Гра «Конектор»"
          price={gamePrice}
          stock={sales.stock}
          waiting={gameWaiting ?? 0}
          pill={sales.paused ? 'paused' : 'open'}
          missing={gameMissing(toGameDraft(sales))}
          onEdit={() => setOpenId(GAME_ID)}
        />
      )}

      {products.map((p) =>
        openId === p.id ? (
          <ProductEditor
            key={p.id}
            theme={theme}
            product={p}
            onCancel={() => setOpenId(null)}
            onSaved={handleSaved}
          />
        ) : (
          <ItemRow
            key={p.id}
            theme={theme}
            image={p.images[0] ?? null}
            title={p.titleUk}
            price={p.price}
            stock={p.stock}
            waiting={p.waiting}
            photos={p.images.length}
            pill={!p.active ? 'hidden' : p.paused ? 'paused' : 'open'}
            missing={missingTranslations(p)}
            onEdit={() => setOpenId(p.id)}
          />
        ),
      )}

      {products.length === 0 && openId !== 'new' && (
        <p className={`text-[12px] text-center py-2 ${muted}`}>Товарів каталогу ще немає — додайте перший кнопкою вище.</p>
      )}

      <p className={`text-[11px] ${muted}`}>
        Поки перекладу нема, на англійській і польській сторінках товар показується українською.
      </p>
    </div>
  );
}

/// Рядок списку: мініатюра, назва, ціна · залишок, статус, «Редагувати». Один вигляд для гри й товару.
function ItemRow({
  theme, image, title, price, stock, waiting, photos, pill, missing, onEdit,
}: {
  theme: Theme;
  image: string | null;
  title: string;
  price: number;
  stock: number | null;
  waiting: number;
  photos?: number;
  pill: 'open' | 'paused' | 'hidden';
  missing: MissingTranslations;
  onEdit: () => void;
}) {
  const dark = theme === 'dark';
  const { muted, secondaryBtn } = useStyles(dark);
  return (
    <AdminPanel theme={theme} padding="px-4 py-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className={`w-14 h-[70px] rounded-lg overflow-hidden shrink-0 ${dark ? 'bg-white/[0.05]' : 'bg-stone-200/70'}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {image && <img src={image} alt="" className="w-full h-full object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className={`text-[14px] font-semibold truncate ${dark ? 'text-slate-100' : 'text-stone-900'}`}>{title}</p>
          <p className={`text-[12px] tabular-nums ${muted}`}>
            {price.toLocaleString('uk-UA')} ₴ ·{' '}
            {photos !== undefined && <>фото: {photos} · </>}
            <StockLabel dark={dark} stock={stock} />
            {waiting > 0 && <span className={dark ? 'text-amber-300' : 'text-amber-700'}> · чекають: {waiting}</span>}
          </p>
        </div>
        <MissingPill dark={dark} missing={missing} />
        <StatusPill dark={dark} state={pill} />
        <button type="button" onClick={onEdit} className={secondaryBtn}>
          Редагувати
        </button>
      </div>
    </AdminPanel>
  );
}

/// Залишок у рядку списку: 0 — виділено червоним (товару немає, сайт не приймає замовлення).
function StockLabel({ dark, stock }: { dark: boolean; stock: number | null }) {
  if (stock === null) return <span>залишок не ведеться</span>;
  if (stock === 0) {
    return (
      <span className={`px-1.5 py-0.5 rounded font-semibold ${dark ? 'bg-rose-500/15 text-rose-200' : 'bg-rose-50 text-rose-700'}`}>
        в наявності: 0
      </span>
    );
  }
  return <span>в наявності: {stock.toLocaleString('uk-UA')}</span>;
}

function StatusPill({ dark, state }: { dark: boolean; state: 'open' | 'paused' | 'hidden' }) {
  const cls = {
    open: dark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200',
    paused: dark ? 'bg-rose-500/15 text-rose-200 border-rose-500/30' : 'bg-rose-50 text-rose-700 border-rose-200',
    hidden: dark ? 'bg-white/[0.05] text-slate-400 border-white/[0.1]' : 'bg-stone-100 text-stone-600 border-stone-300/70',
  }[state];
  const label = { open: 'Продається', paused: 'Продаж зупинено', hidden: 'Приховано з сайту' }[state];
  return <span className={`px-2.5 py-1 rounded-md text-[12px] font-semibold border whitespace-nowrap ${cls}`}>{label}</span>;
}

/// Згорнутий блок «Переклади (EN, PL)»; `filled` — перелік мов із заповненим перекладом.
function Translations({
  dark, filled, missing, hint, children,
}: {
  dark: boolean;
  filled: string[];
  missing: MissingTranslations;
  hint: string;
  children: React.ReactNode;
}) {
  const { muted } = useStyles(dark);
  return (
    <details className={`group mt-4 rounded-lg border ${dark ? 'border-white/[0.08] bg-white/[0.02]' : 'border-stone-300/50 bg-white/40'}`}>
      <summary
        className={`flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] font-medium [&::-webkit-details-marker]:hidden ${
          dark ? 'text-slate-200' : 'text-stone-800'
        }`}
      >
        <HiOutlineChevronRight className="text-sm transition-transform group-open:rotate-90" />
        Переклади (EN, PL)
        {describeMissingTranslations(missing) !== '' && (
          <span
            className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
              dark ? 'bg-amber-500/15 text-amber-200' : 'bg-amber-50 text-amber-800'
            }`}
          >
            бракує: {(['en', 'pl'] as const)
              .filter((l) => missing[l].length > 0)
              .map((l) => `${l.toUpperCase()} — ${missing[l].map((f) => TRANSLATABLE_FIELD_LABEL[f]).join(', ')}`)
              .join('; ')}
          </span>
        )}
        {filled.length > 0 && (
          <span
            className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
              dark ? 'bg-emerald-500/15 text-emerald-200' : 'bg-emerald-50 text-emerald-700'
            }`}
          >
            заповнено: {filled.join(', ')}
          </span>
        )}
      </summary>
      <div className="px-3 pb-3">
        <p className={`mb-3 text-[11px] ${muted}`}>{hint}</p>
        {children}
      </div>
    </details>
  );
}

function GameEditor({
  theme, sales, gamePrice, waiting, onCancel, onSaved,
}: {
  theme: Theme;
  sales: ConnectorSalesState;
  gamePrice: number;
  waiting: number | null;
  onCancel: () => void;
  onSaved: (s: ConnectorSalesState, waiting: number | undefined, backInStockQueued: number) => void;
}) {
  const dark = theme === 'dark';
  const { inputCls, labelCls, muted, primaryBtn, secondaryBtn } = useStyles(dark);
  const [paused, setPaused] = useState(sales.paused);
  const [stock, setStock] = useState(sales.stock === null ? '' : String(sales.stock));
  const [draft, setDraft] = useState<GameDraft>(() => toGameDraft(sales));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setField = (loc: ConnectorSalesLocale, field: 'label' | 'note', value: string) =>
    setDraft((d) => ({ ...d, [loc]: { ...d[loc], [field]: value } }));

  async function save() {
    const t = stock.trim();
    const stockNum = t === '' ? null : Number(t);
    if (stockNum !== null && (!Number.isInteger(stockNum) || stockNum < 0 || stockNum > STOCK_MAX)) {
      setError(`В наявності — ціле число від 0 до ${STOCK_MAX} або порожньо (не вести)`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/connector/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused, texts: draft, stock: stockNum }),
      });
      const data = (await res.json().catch(() => ({}))) as SalesResponse;
      if (!res.ok || !data.sales) {
        setError(data.error ?? `Помилка ${res.status}`);
        return;
      }
      onSaved(data.sales, data.waiting, data.backInStockQueued ?? 0);
    } catch {
      setError('Не вдалось зберегти — перевірте зʼєднання і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  }

  const filled = (['en', 'pl'] as const).filter((loc) => gameTranslated(sales, loc)).map((loc) => loc.toUpperCase());

  return (
    <AdminPanel theme={theme} padding="p-5">
      <p className={`mb-4 text-[14px] font-semibold ${dark ? 'text-slate-100' : 'text-stone-900'}`}>Редагування: Гра «Конектор»</p>

      <div className="flex flex-wrap items-start gap-6">
        <div>
          <span className={labelCls}>Ціна за одиницю, ₴</span>
          <div
            aria-label="Ціна (лише для читання)"
            className={`${inputCls} flex h-[38px] w-40 items-center tabular-nums font-semibold ${dark ? '!bg-white/[0.03] !text-slate-200' : '!bg-stone-100/70 !text-stone-800'}`}
          >
            {gamePrice.toLocaleString('uk-UA')} ₴
          </div>
          <p className={`mt-1 text-[11px] ${muted}`}>
            Змінюється в{' '}
            <Link
              href="/dashboard/admin/courses"
              className={`underline underline-offset-2 ${dark ? 'text-amber-300 hover:text-amber-200' : 'text-amber-800 hover:text-amber-900'}`}
            >
              Курси → «Гра Конектор»
            </Link>
          </p>
        </div>
        <div>
          <label className={labelCls}>В наявності, шт.</label>
          <input
            aria-label="В наявності"
            inputMode="numeric"
            className={`${inputCls} h-[38px] w-40 tabular-nums ${
              stock === '0' ? (dark ? '!border-rose-500/50 !text-rose-200' : '!border-rose-400 !text-rose-700') : ''
            }`}
            value={stock}
            onChange={(e) => setStock(e.target.value.replace(/[^\d]/g, ''))}
            placeholder="порожньо — не вести"
          />
          {waiting !== null && waiting > 0 && (
            <p className={`mt-1 text-[11px] ${dark ? 'text-amber-300' : 'text-amber-700'}`}>
              чекають: {waiting} — отримають лист, щойно гру знову можна буде купити
            </p>
          )}
        </div>
        <label className={`mt-[19px] inline-flex h-[38px] items-center gap-2 text-[13px] cursor-pointer ${dark ? 'text-slate-200' : 'text-stone-800'}`}>
          <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} className="w-4 h-4 accent-rose-600" />
          Продаж зупинено (гру видно, замовити не можна)
        </label>
      </div>

      {paused && (
        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(200px,320px)_1fr]">
          <div>
            <label className={labelCls}>Текст замість кнопки «Замовити»</label>
            <input
              aria-label="Текст кнопки (uk)"
              className={inputCls}
              maxLength={CONNECTOR_PAUSED_LABEL_MAX}
              value={draft.uk.label}
              onChange={(e) => setField('uk', 'label', e.target.value)}
              placeholder={CONNECTOR_PAUSED_LABEL_DEFAULT.uk}
            />
          </div>
          <div>
            <label className={labelCls}>Пояснення під кнопкою (необовʼязково)</label>
            <input
              aria-label="Пояснення (uk)"
              className={inputCls}
              maxLength={CONNECTOR_PAUSED_NOTE_MAX}
              value={draft.uk.note}
              onChange={(e) => setField('uk', 'note', e.target.value)}
              placeholder="Напр.: Нова партія — у грудні. Напишіть нам, і ми повідомимо, коли гра зʼявиться"
            />
          </div>
        </div>
      )}

      <Translations
        dark={dark}
        filled={filled}
        missing={gameMissing(draft)}
        hint="Порожньо — стандартний текст для цієї мови; пояснення без перекладу не показується"
      >
        <div className="grid gap-4 lg:grid-cols-2">
          {TRANSLATED.map((lang) => {
            const loc = lang.key === 'En' ? 'en' : 'pl';
            return (
              <div key={lang.key} className="space-y-2">
                <p className={`text-[12px] font-medium ${dark ? 'text-slate-300' : 'text-stone-700'}`}>{lang.title}</p>
                <div>
                  <label className={labelCls}>Текст замість кнопки «Замовити»</label>
                  <input
                    aria-label={`Текст кнопки (${loc})`}
                    className={inputCls}
                    maxLength={CONNECTOR_PAUSED_LABEL_MAX}
                    value={draft[loc].label}
                    onChange={(e) => setField(loc, 'label', e.target.value)}
                    placeholder={CONNECTOR_PAUSED_LABEL_DEFAULT[loc]}
                  />
                </div>
                <div>
                  <label className={labelCls}>Пояснення під кнопкою (необовʼязково)</label>
                  <input
                    aria-label={`Пояснення (${loc})`}
                    className={inputCls}
                    maxLength={CONNECTOR_PAUSED_NOTE_MAX}
                    value={draft[loc].note}
                    onChange={(e) => setField(loc, 'note', e.target.value)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Translations>

      <p className={`mt-3 text-[11px] ${muted}`}>
        Діє на сторінки /games і /links/connector. Поки продаж зупинено, сайт не приймає нові замовлення гри.
      </p>

      {error && <p className={`mt-3 text-[12px] ${dark ? 'text-rose-300' : 'text-rose-700'}`}>{error}</p>}

      <div className="mt-4 flex items-center gap-2">
        <button type="button" disabled={busy} onClick={save} className={primaryBtn}>
          {busy ? 'Зберігаю…' : 'Зберегти'}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={secondaryBtn}>
          Скасувати
        </button>
      </div>

      {sales.updatedAt && (
        <p className={`mt-3 text-[11px] ${muted}`}>
          Змінено{' '}
          {new Date(sales.updatedAt).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
          {sales.updatedBy ? ` · ${sales.updatedBy}` : ''}
        </p>
      )}
    </AdminPanel>
  );
}

function ProductEditor({
  theme, product, onCancel, onSaved,
}: {
  theme: Theme;
  product: Product | null;
  onCancel: () => void;
  onSaved: (list: Product[], backInStockQueued: number) => void;
}) {
  const dark = theme === 'dark';
  const [d, setD] = useState<Draft>(() => (product ? toDraft(product) : EMPTY));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((prev) => ({ ...prev, [k]: v }));

  const { inputCls, labelCls, muted, primaryBtn, secondaryBtn } = useStyles(dark);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const urls: string[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        const res = await fetch('/api/upload', { method: 'POST', body: fd });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !data.url) throw new Error(data.error ?? `Помилка завантаження ${res.status}`);
        urls.push(data.url);
      }
      setD((prev) => ({ ...prev, images: [...prev.images, ...urls].slice(0, 8) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалось завантажити фото');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function save() {
    const price = Number(d.price);
    if (!d.titleUk.trim()) { setError('Вкажіть назву українською'); return; }
    // Ціна задається лише для нового товару (початкова); далі — в «Курсах».
    if (!product && (!Number.isInteger(price) || price < 1)) { setError('Вкажіть ціну — ціле число гривень'); return; }
    const stockText = d.stock.trim();
    const stock = stockText === '' ? null : Number(stockText);
    if (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > STOCK_MAX)) {
      setError(`В наявності — ціле число від 0 до ${STOCK_MAX} або порожньо (не вести)`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/print-products', {
        method: product ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          product
            ? { id: product.id, ...omitPrice(d), stock }
            : { ...d, price, stock },
        ),
      });
      const data = (await res.json().catch(() => ({}))) as { products?: Product[]; backInStockQueued?: number; error?: string };
      if (!res.ok || !data.products) { setError(data.error ?? `Помилка ${res.status}`); return; }
      onSaved(data.products, data.backInStockQueued ?? 0);
    } catch {
      setError('Не вдалось зберегти — перевірте зʼєднання і спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  }

  const filled = TRANSLATED.filter(
    (l) => (d[`title${l.key}`] ?? '').trim() || (d[`description${l.key}`] ?? '').trim() || (d[l.label] ?? '').trim() || (d[l.note] ?? '').trim(),
  ).map((l) => l.short);

  return (
    <AdminPanel theme={theme} padding="p-5">
      <p className={`mb-4 text-[14px] font-semibold ${dark ? 'text-slate-100' : 'text-stone-900'}`}>
        {product ? `Редагування: ${product.titleUk}` : 'Новий товар'}
      </p>

      <div className="space-y-3">
        <div>
          <label className={labelCls}>Назва</label>
          <input
            aria-label="Назва (Uk)"
            className={inputCls}
            maxLength={120}
            value={d.titleUk}
            onChange={(e) => set('titleUk', e.target.value)}
            placeholder="Напр.: 3D стікери «НЕодин»"
          />
        </div>
        <div>
          <label className={labelCls}>Опис</label>
          <textarea
            aria-label="Опис (Uk)"
            className={`${inputCls} leading-relaxed`}
            rows={5}
            maxLength={2000}
            value={d.descriptionUk}
            onChange={(e) => set('descriptionUk', e.target.value)}
            placeholder="Що це за товар. Порожній рядок розділяє абзаци."
          />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-start gap-6">
        {product ? (
          <div>
            <span className={labelCls}>Ціна за одиницю, ₴</span>
            <div
              aria-label="Ціна (лише для читання)"
              className={`${inputCls} flex h-[38px] w-40 items-center tabular-nums font-semibold ${dark ? '!bg-white/[0.03] !text-slate-200' : '!bg-stone-100/70 !text-stone-800'}`}
            >
              {product.price.toLocaleString('uk-UA')} ₴
            </div>
            <p className={`mt-1 text-[11px] ${muted}`}>
              Змінюється в{' '}
              <Link
                href="/dashboard/admin/courses"
                className={`underline underline-offset-2 ${dark ? 'text-amber-300 hover:text-amber-200' : 'text-amber-800 hover:text-amber-900'}`}
              >
                Курси → «{product.titleUk}»
              </Link>
            </p>
          </div>
        ) : (
          <div>
            <label className={labelCls}>Ціна за одиницю, ₴</label>
            <input
              aria-label="Ціна"
              inputMode="numeric"
              className={`${inputCls} h-[38px] w-32 tabular-nums`}
              value={d.price}
              onChange={(e) => set('price', e.target.value.replace(/[^\d]/g, ''))}
              placeholder="напр. 150"
            />
            <p className={`mt-1 text-[11px] ${muted}`}>Початкова; далі ціна й промокоди — в розділі «Курси»</p>
          </div>
        )}
        <div>
          <label className={labelCls}>В наявності, шт.</label>
          <input
            aria-label="В наявності"
            inputMode="numeric"
            className={`${inputCls} h-[38px] w-40 tabular-nums`}
            value={d.stock}
            onChange={(e) => set('stock', e.target.value.replace(/[^\d]/g, ''))}
            placeholder="порожньо — не вести"
          />
          {product && product.waiting > 0 && (
            <p className={`mt-1 text-[11px] ${dark ? 'text-amber-300' : 'text-amber-700'}`}>
              чекають: {product.waiting} — отримають лист, щойно товар знову можна буде купити
            </p>
          )}
        </div>
        <label className={`mt-[19px] inline-flex h-[38px] items-center gap-2 text-[13px] cursor-pointer ${dark ? 'text-slate-200' : 'text-stone-800'}`}>
          <input type="checkbox" checked={d.active} onChange={(e) => set('active', e.target.checked)} className="w-4 h-4 accent-amber-600" />
          Показувати на сайті
        </label>
        <label className={`mt-[19px] inline-flex h-[38px] items-center gap-2 text-[13px] cursor-pointer ${dark ? 'text-slate-200' : 'text-stone-800'}`}>
          <input type="checkbox" checked={d.paused} onChange={(e) => set('paused', e.target.checked)} className="w-4 h-4 accent-rose-600" />
          Продаж зупинено (товар видно, замовити не можна)
        </label>
      </div>

      {d.paused && (
        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(200px,320px)_1fr]">
          <div>
            <label className={labelCls}>Текст замість кнопки «Замовити»</label>
            <input
              aria-label="Текст кнопки (Uk)"
              className={inputCls}
              maxLength={60}
              value={d.pausedLabel ?? ''}
              onChange={(e) => set('pausedLabel', e.target.value)}
              placeholder="Порожньо — стандартний текст"
            />
          </div>
          <div>
            <label className={labelCls}>Пояснення під кнопкою (необовʼязково)</label>
            <input
              aria-label="Пояснення (Uk)"
              className={inputCls}
              maxLength={200}
              value={d.pausedNote ?? ''}
              onChange={(e) => set('pausedNote', e.target.value)}
              placeholder="Напр.: нова партія — у грудні"
            />
          </div>
        </div>
      )}

      <Translations
        dark={dark}
        filled={filled}
        missing={missingTranslations(d)}
        hint="Порожній переклад — на сайті показується український текст"
      >
        <div className="grid gap-4 lg:grid-cols-2">
          {TRANSLATED.map((lang) => (
            <div key={lang.key} className="space-y-2">
              <p className={`text-[12px] font-medium ${dark ? 'text-slate-300' : 'text-stone-700'}`}>{lang.title}</p>
              <div>
                <label className={labelCls}>Назва</label>
                <input
                  aria-label={`Назва (${lang.key})`}
                  className={inputCls}
                  maxLength={120}
                  value={d[`title${lang.key}`] ?? ''}
                  onChange={(e) => set(`title${lang.key}`, e.target.value)}
                  placeholder="Порожньо — буде показано українську"
                />
              </div>
              <div>
                <label className={labelCls}>Опис</label>
                <textarea
                  aria-label={`Опис (${lang.key})`}
                  className={`${inputCls} leading-relaxed`}
                  rows={4}
                  maxLength={2000}
                  value={d[`description${lang.key}`] ?? ''}
                  onChange={(e) => set(`description${lang.key}`, e.target.value)}
                  placeholder="Порожньо — буде показано український"
                />
              </div>
              {d.paused && (
                <>
                  <div>
                    <label className={labelCls}>Текст замість кнопки «Замовити»</label>
                    <input
                      aria-label={`Текст кнопки (${lang.key})`}
                      className={inputCls}
                      maxLength={60}
                      value={d[lang.label] ?? ''}
                      onChange={(e) => set(lang.label, e.target.value)}
                      placeholder="Порожньо — стандартний текст для цієї мови"
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Пояснення під кнопкою (необовʼязково)</label>
                    <input
                      aria-label={`Пояснення (${lang.key})`}
                      className={inputCls}
                      maxLength={200}
                      value={d[lang.note] ?? ''}
                      onChange={(e) => set(lang.note, e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      </Translations>

      <div className="mt-4">
        <span className={labelCls}>Фото (перше — головне, до 8)</span>
        <div className="flex flex-wrap gap-3">
          {d.images.map((src, i) => (
            <div key={src} className={`relative w-20 h-[100px] rounded-lg overflow-hidden ${dark ? 'bg-white/[0.05]' : 'bg-stone-200/70'}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" className="w-full h-full object-cover" />
              <button
                type="button"
                aria-label={`Прибрати фото ${i + 1}`}
                onClick={() => set('images', d.images.filter((x) => x !== src))}
                className="absolute top-1 right-1 w-5 h-5 inline-flex items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
              >
                <HiOutlineXMark className="text-xs" />
              </button>
              {i > 0 && (
                <button
                  type="button"
                  onClick={() => set('images', [src, ...d.images.filter((x) => x !== src)])}
                  title="Зробити головним"
                  aria-label={`Зробити фото ${i + 1} головним`}
                  className="absolute bottom-1 left-1 w-6 h-6 inline-flex items-center justify-center rounded-full bg-black/60 text-white hover:bg-amber-500"
                >
                  <HiOutlineStar className="text-sm" />
                </button>
              )}
              {i === 0 && (
                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500 text-white">головне</span>
              )}
            </div>
          ))}
          {d.images.length < 8 && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className={`w-20 h-[100px] rounded-lg border border-dashed inline-flex flex-col items-center justify-center gap-1 text-[10px] transition-colors disabled:opacity-50 ${
                dark ? 'border-white/[0.15] text-slate-400 hover:border-amber-400/50' : 'border-stone-400/70 text-stone-600 hover:border-amber-600/60'
              }`}
            >
              <HiOutlinePhoto className="text-xl" />
              {uploading ? 'Вантажу…' : 'Додати фото'}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => upload(e.target.files)}
          />
        </div>
        <p className={`mt-1.5 text-[11px] ${muted}`}>JPEG, PNG або WebP до 10 МБ. Фото з iPhone у форматі HEIC спершу збережіть як JPEG.</p>
      </div>

      {error && <p className={`mt-3 text-[12px] ${dark ? 'text-rose-300' : 'text-rose-700'}`}>{error}</p>}

      <div className="mt-4 flex items-center gap-2">
        <button type="button" disabled={busy || uploading} onClick={save} className={primaryBtn}>
          {busy ? 'Зберігаю…' : 'Зберегти'}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={secondaryBtn}>
          Скасувати
        </button>
      </div>
    </AdminPanel>
  );
}
