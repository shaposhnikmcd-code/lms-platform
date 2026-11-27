'use client';

import { useEffect, useRef, useState } from 'react';
import { HiOutlinePlus, HiOutlinePhoto, HiOutlineXMark } from 'react-icons/hi2';
import type { Theme } from '../../_components/adminTheme';
import { AdminPanel } from '../../_components/AdminShell';

/// Вкладка «Товари» в адмінці Конектора: каталог «Поліграфія» (наліпки тощо), який
/// продається на сторінці /games поруч із грою. Адмін додає товар, міняє назву, опис,
/// ціну й фото, ховає товар із сайту або зупиняє його продаж зі своїм текстом.
/// «В наявності, шт.» — залишок (порожньо — не ведеться); «чекають: N» — скільки людей
/// лишили пошту, щоб дізнатись, коли товар зʼявиться.
/// Пише через `/api/admin/print-products`, фото вантажить через `/api/upload`.

interface Product {
  id: string;
  slug: string;
  titleUk: string;
  titleEn: string | null;
  titlePl: string | null;
  descriptionUk: string;
  descriptionEn: string | null;
  descriptionPl: string | null;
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

const EMPTY: Draft = {
  titleUk: '', titleEn: '', titlePl: '',
  descriptionUk: '', descriptionEn: '', descriptionPl: '',
  price: '', stock: '', images: [], active: true, paused: false,
  pausedLabel: '', pausedNote: '', pausedLabelEn: '', pausedNoteEn: '', pausedLabelPl: '', pausedNotePl: '',
};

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

const LANGS = [
  { key: 'Uk', title: '🇺🇦 Українська', label: 'pausedLabel', note: 'pausedNote' },
  { key: 'En', title: '🇬🇧 English', label: 'pausedLabelEn', note: 'pausedNoteEn' },
  { key: 'Pl', title: '🇵🇱 Polski', label: 'pausedLabelPl', note: 'pausedNotePl' },
] as const;

export default function ProductsTab({ theme }: { theme: Theme }) {
  const dark = theme === 'dark';
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /// id товару, який редагується; 'new' — форма нового товару; null — усе згорнуто.
  const [openId, setOpenId] = useState<string | null>(null);
  /// Повідомлення після збереження (напр. «лист про наявність іде N людям»).
  const [notice, setNotice] = useState<string | null>(null);

  function handleSaved(list: Product[], backInStockQueued: number) {
    setProducts(list);
    setOpenId(null);
    setNotice(
      backInStockQueued > 0
        ? `Товар знову в наявності — лист надсилається ${backInStockQueued} ${backInStockQueued === 1 ? 'людині' : 'людям'}, які чекали.`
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
  }, []);

  const muted = dark ? 'text-slate-500' : 'text-stone-500';

  if (loadError) {
    return <AdminPanel theme={theme} padding="p-6"><p className={dark ? 'text-rose-300' : 'text-rose-700'}>{loadError}</p></AdminPanel>;
  }
  if (!products) {
    return <AdminPanel theme={theme} padding="p-6"><p className={`text-sm ${muted}`}>Завантаження…</p></AdminPanel>;
  }

  return (
    <div className="space-y-4" data-products-tab>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`text-[12px] max-w-2xl ${muted}`}>
          Товари розділу «Поліграфія» на сайті (сторінка /games, під грою). Замовляються тією ж формою, що й «Конектор»,
          і їдуть однією посилкою. Гра «Конектор» сюди не входить — її ціна й зупинка продажу лишаються на вкладці «Замовлення».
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

      {products.length === 0 && openId !== 'new' && (
        <AdminPanel theme={theme} padding="p-10"><p className={`text-sm text-center ${muted}`}>Товарів ще немає</p></AdminPanel>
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
          <AdminPanel key={p.id} theme={theme} padding="px-4 py-3">
            <div className="flex flex-wrap items-center gap-4">
              <div className={`w-14 h-[70px] rounded-lg overflow-hidden shrink-0 ${dark ? 'bg-white/[0.05]' : 'bg-stone-200/70'}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {p.images[0] && <img src={p.images[0]} alt="" className="w-full h-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className={`text-[14px] font-semibold truncate ${dark ? 'text-slate-100' : 'text-stone-900'}`}>{p.titleUk}</p>
                <p className={`text-[12px] tabular-nums ${muted}`}>
                  {p.price.toLocaleString()} ₴ · фото: {p.images.length} ·{' '}
                  <StockLabel dark={dark} stock={p.stock} />
                  {p.waiting > 0 && (
                    <span className={dark ? 'text-amber-300' : 'text-amber-700'}> · чекають: {p.waiting}</span>
                  )}
                </p>
              </div>
              <StatusPill dark={dark} product={p} />
              <button
                type="button"
                onClick={() => setOpenId(p.id)}
                className={`px-3.5 py-2 rounded-lg border text-[13px] font-medium transition-colors ${
                  dark ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]' : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100'
                }`}
              >
                Редагувати
              </button>
            </div>
          </AdminPanel>
        ),
      )}
    </div>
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
  return <span>в наявності: {stock.toLocaleString()}</span>;
}

function StatusPill({ dark, product }: { dark: boolean; product: Product }) {
  const state = !product.active ? 'hidden' : product.paused ? 'paused' : 'open';
  const cls = {
    open: dark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200',
    paused: dark ? 'bg-rose-500/15 text-rose-200 border-rose-500/30' : 'bg-rose-50 text-rose-700 border-rose-200',
    hidden: dark ? 'bg-white/[0.05] text-slate-400 border-white/[0.1]' : 'bg-stone-100 text-stone-600 border-stone-300/70',
  }[state];
  const label = { open: 'Продається', paused: 'Продаж зупинено', hidden: 'Приховано з сайту' }[state];
  return <span className={`px-2.5 py-1 rounded-md text-[12px] font-semibold border whitespace-nowrap ${cls}`}>{label}</span>;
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

  const inputCls = `w-full px-3 py-2 rounded-lg border text-[13px] outline-none transition-colors ${
    dark
      ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 placeholder:text-slate-600 focus:border-amber-400/40'
      : 'bg-white/80 border-stone-300/60 text-stone-800 placeholder:text-stone-400 focus:border-amber-600/50'
  }`;
  const labelCls = `block mb-1 text-[10px] uppercase tracking-[0.18em] font-medium ${dark ? 'text-slate-500' : 'text-stone-500'}`;
  const muted = dark ? 'text-slate-500' : 'text-stone-500';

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
    if (!Number.isInteger(price) || price < 1) { setError('Вкажіть ціну — ціле число гривень'); return; }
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
        body: JSON.stringify({ ...(product ? { id: product.id } : {}), ...d, price, stock }),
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

  return (
    <AdminPanel theme={theme} padding="p-5">
      <p className={`mb-4 text-[14px] font-semibold ${dark ? 'text-slate-100' : 'text-stone-900'}`}>
        {product ? `Редагування: ${product.titleUk}` : 'Новий товар'}
      </p>

      <div className="grid gap-4 lg:grid-cols-3">
        {([['Uk', '🇺🇦 Українська'], ['En', '🇬🇧 English'], ['Pl', '🇵🇱 Polski']] as const).map(([k, title]) => (
          <div key={k} className="space-y-2">
            <div>
              <label className={labelCls}>Назва · {title}</label>
              <input
                aria-label={`Назва (${k})`}
                className={inputCls}
                maxLength={120}
                value={d[`title${k}`] ?? ''}
                onChange={(e) => set(`title${k}`, e.target.value)}
                placeholder={k === 'Uk' ? 'Напр.: 3D стікери «НЕодин»' : 'Порожньо — буде показано українську'}
              />
            </div>
            <div>
              <label className={labelCls}>Опис · {title}</label>
              <textarea
                aria-label={`Опис (${k})`}
                className={`${inputCls} min-h-[150px] leading-relaxed`}
                maxLength={2000}
                value={d[`description${k}`] ?? ''}
                onChange={(e) => set(`description${k}`, e.target.value)}
                placeholder={k === 'Uk' ? 'Що це за товар. Порожній рядок розділяє абзаци.' : 'Порожньо — буде показано український'}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-6">
        <div>
          <label className={labelCls}>Ціна за одиницю, ₴</label>
          <input
            aria-label="Ціна"
            inputMode="numeric"
            className={`${inputCls} w-32 tabular-nums`}
            value={d.price}
            onChange={(e) => set('price', e.target.value.replace(/[^\d]/g, ''))}
            placeholder="150"
          />
        </div>
        <div>
          <label className={labelCls}>В наявності, шт.</label>
          <input
            aria-label="В наявності"
            inputMode="numeric"
            className={`${inputCls} w-40 tabular-nums`}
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
        <label className={`inline-flex items-center gap-2 text-[13px] cursor-pointer ${dark ? 'text-slate-200' : 'text-stone-800'}`}>
          <input type="checkbox" checked={d.active} onChange={(e) => set('active', e.target.checked)} className="w-4 h-4 accent-amber-600" />
          Показувати на сайті
        </label>
        <label className={`inline-flex items-center gap-2 text-[13px] cursor-pointer ${dark ? 'text-slate-200' : 'text-stone-800'}`}>
          <input type="checkbox" checked={d.paused} onChange={(e) => set('paused', e.target.checked)} className="w-4 h-4 accent-rose-600" />
          Продаж зупинено (товар видно, замовити не можна)
        </label>
      </div>

      {d.paused && (
        <div className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[150px_minmax(200px,300px)_1fr] items-center">
          <span className={labelCls}>Мова сторінки</span>
          <span className={labelCls}>Текст замість кнопки «Замовити»</span>
          <span className={labelCls}>Пояснення під кнопкою (необовʼязково)</span>
          {LANGS.map((lang) => (
            <div key={lang.key} className="contents">
              <span className={`text-[12px] font-medium ${dark ? 'text-slate-300' : 'text-stone-700'}`}>{lang.title}</span>
              <input
                aria-label={`Текст кнопки (${lang.key})`}
                className={inputCls}
                maxLength={60}
                value={d[lang.label] ?? ''}
                onChange={(e) => set(lang.label, e.target.value)}
                placeholder="Порожньо — стандартний текст для цієї мови"
              />
              <input
                aria-label={`Пояснення (${lang.key})`}
                className={inputCls}
                maxLength={200}
                value={d[lang.note] ?? ''}
                onChange={(e) => set(lang.note, e.target.value)}
                placeholder="Напр.: нова партія — у грудні"
              />
            </div>
          ))}
        </div>
      )}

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
                  className="absolute bottom-0 inset-x-0 py-0.5 text-[9px] font-medium bg-black/60 text-white hover:bg-black/80"
                >
                  зробити головним
                </button>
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
        <button
          type="button"
          disabled={busy || uploading}
          onClick={save}
          className="px-4 py-2 rounded-lg border text-[13px] font-semibold bg-amber-600 border-amber-600 text-white hover:bg-amber-700 transition-colors disabled:opacity-50"
        >
          {busy ? 'Зберігаю…' : 'Зберегти'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className={`px-4 py-2 rounded-lg border text-[13px] font-medium transition-colors ${
            dark ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]' : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100'
          }`}
        >
          Скасувати
        </button>
      </div>
    </AdminPanel>
  );
}
