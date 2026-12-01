'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import type { PrintProductPublic } from '@/lib/printProducts';
import type { OrderCatalogItem } from '@/components/connector/OrderForm';
import PhotoLightbox from '@/components/connector/PhotoLightbox';
import { PRINT_ORDER_KEY, ORDER_MAX_QTY, itemLimit, readOrder, patchOrder, sanitizeItems } from '@/components/connector/orderPersist';
import StockNotifyForm, { STOCK_FEW_MAX, type StockLabels } from '@/components/connector/StockNotifyForm';

/// Сторінка «Поліграфія» — вітрина розділу, а не сторінка одного товару:
/// перший екран про розділ → рівні картки всіх товарів (що є в наявності — першими) →
/// як доставляємо → смужка «Ваше замовлення» внизу екрана.
/// Гра «Конектор» у каталозі `PrintProduct` не лежить (ціна й зупинка продажу — свої
/// налаштування), тут вона стає такою самою карткою, як і решта товарів.

// OrderForm — модальне вікно (~1400 рядків клієнтського JS з countries dataset,
// useSession, react-icons, Nova Poshta городи/відділення logic).
// Завантажується тільки коли користувач оформлює замовлення → значно меншe first-load JS.
// ssr:false — модал ніколи не рендериться у SSR, бо умовно прихований.
const OrderForm = dynamic(() => import('@/components/connector/OrderForm'), {
  ssr: false,
  loading: () => null,
});

const CONNECTOR_KEY = 'connector';
const CONNECTOR_IMAGE = '/Connector game.jpg';
/// Фото докладного блоку: висота не більша за min(500px, 58vh) при пропорції 4:5.
const PHOTO_W = 'min(100%, calc(min(500px, 58vh) * 0.8))';
/// Фото гри в темній панелі: висота не більша за min(360px, 45vh) — блок гри має влізти в екран.
const GAME_PHOTO_W = 'min(100%, calc(min(360px, 45vh) * 0.8))';
const GREEN = '#1C3A2E';
const DEEP = '#142B22';
const GOLD = '#D4A843';
const GOLD_SOFT = '#F2C76D';
/// Локальний шрифт із globals.css (є лише Regular та Italic — тому вага 400, без «жирного»).
const SERIF = '"CormorantGaramond", Georgia, "Times New Roman", serif';

interface FormLabels {
  title: string;
  subtitle: string;
  emailLabel: string;
  nameLabel: string;
  namePlaceholder: string;
  phoneLabel: string;
  phonePlaceholder: string;
  countryLabel: string;
  callMe: string;
  btnSubmit: string;
  btnLoading: string;
  errorMsg: string;
  agree: string;
  cityLabel: string;
  cityPlaceholder: string;
  cityPlaceholderEu: string;
  branchLabel: string;
  branchLabelEu: string;
  branchPlaceholder: string;
  branchPlaceholderEu: string;
  branchSelectCity: string;
  notFound: string;
  deliveryTitle: string;
  deliveryText: string;
  deliveryContact: string;
  countries: { code: string; name: string }[];
  deliveryType: string;
  deliveryWarehouse: string;
  deliveryCourier: string;
  gameLabel: string;
  total: string;
  calculating: string;
  selectCity: string;
  selectBranch: string;
  novaPoshtaDelivery: string;
  deliveryOnReceipt: string;
  uaPickupNote: string;
  euPickupNote: string;
  currency?: string;
  courierAddressTitle: string;
  streetLabel: string;
  houseLabel: string;
  corpusLabel: string;
  apartmentLabel: string;
  apartmentOrOfficeLabel: string;
  optional: string;
  enterStreet: string;
  firstSelectCity: string;
  firstSelectStreet: string;
  streetsNotFound: string;
  buildingsNotFound: string;
  exampleHouse: string;
  exampleCorpus: string;
  exampleApt: string;
  nameUkrainianError: string;
  nameFullError: string;
  itemsTitle?: string;
  itemsEmpty?: string;
  promoLabel?: string;
  promoPlaceholder?: string;
  promoApply?: string;
  promoReset?: string;
  promoAppliedTo?: string;
  promoNotForChosen?: string;
  promoNotFound?: string;
  promoNotStarted?: string;
  promoExpired?: string;
  promoCheckError?: string;
}

interface Content {
  pageTitle: string;
  gameTitle: string;
  gameSubtitle: string;
  cards: { count: string; label: string }[];
  desc1: string;
  desc2: string;
  desc3: string;
  quote: string;
  quoteAuthor?: string;
  price: string;
  comingSoon: string;
  heroEyebrow: string;
  heroTitle: string;
  heroLead: string;
  heroCta: string;
  heroDelivery: string;
  catalogTitle: string;
  inStock: string;
  addToOrder: string;
  inOrder: string;
  more: string;
  less: string;
  qtyLess: string;
  qtyMore: string;
  photoOpen: string;
  photoDialog: string;
  photoClose: string;
  photoPrev: string;
  photoNext: string;
  photoZoomIn: string;
  photoZoomOut: string;
  photoGoTo: string;
  stock: StockLabels;
  perks: { title: string; text: string }[];
  cartLabel: string;
  cartCheckout: string;
  form: FormLabels;
}

interface Props {
  content: Content;
  currency: string;
  /// Override ціни з адмінки (рядок для рендеру). Якщо undefined — fallback на content.price.
  price?: string;
  /// Стара ціна (перекреслена) — якщо задана в адмінці.
  oldPrice?: string | null;
  /// Числова ціна для передачі в OrderForm (для замовлення на чекауті).
  gamePrice?: number;
  /// Продаж гри зупинено з адмінки: замість кнопки — напис pausedLabel.
  salesPaused?: boolean;
  pausedLabel?: string;
  pausedNote?: string | null;
  /// Залишок гри: число — скільки є, null / нема — не ведеться.
  gameStock?: number | null;
  /// Товари каталогу «Поліграфія» (наліпки тощо) — уже для мови сторінки.
  products?: PrintProductPublic[];
}

/// Один товар вітрини — гра чи товар каталогу, в одному вигляді.
interface ShelfItem {
  key: string;
  anchor: string;
  title: string;
  short: string;
  price: number;
  oldPrice: string | null;
  images: string[];
  paused: boolean;
  pausedLabel: string;
  pausedNote: string | null;
  /// Залишок (null — не ведеться, 0 — немає в наявності).
  stock: number | null;
  /// Зараз не купити: пауза або залишок 0.
  unavailable: boolean;
}

const PerkIcon = [
  <svg key="box" aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#B8891F" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8l9-5 9 5v8l-9 5-9-5V8Z" /><path d="M3 8l9 5 9-5M12 13v8" /></svg>,
  <svg key="truck" aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#B8891F" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2 7h11v9H2zM13 10h4l4 3v3h-8z" /><circle cx="6.5" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></svg>,
  <svg key="card" aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#B8891F" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18M7 15h4" /></svg>,
];

/// Згортний блок: висота анімується через grid-rows (0fr → 1fr); згорнутий лишається в DOM, але inert.
function DetailPanel({ open, anchor, children }: { open: boolean; anchor: string; children: React.ReactNode }) {
  return (
    <div id={`detail-${anchor}`} aria-hidden={!open} inert={!open}
      className="grid scroll-mt-20 transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
      style={{ gridTemplateRows: open ? '1fr' : '0fr' }}>
      <div className="min-h-0 overflow-hidden">
        <div className="pt-4">{children}</div>
      </div>
    </div>
  );
}

function firstParagraph(text: string): string {
  return text.split(/\n\s*\n/)[0]?.trim() ?? '';
}

export default function GamesPageClient({ content: c, currency, price, oldPrice, gamePrice, salesPaused = false, pausedLabel, pausedNote, gameStock = null, products = [] }: Props) {
  /// Замовлення, яке людина збирає на сторінці: ключ товару → кількість.
  const [cart, setCart] = useState<Record<string, number>>({});
  const [formOpen, setFormOpen] = useState(false);
  /// Яке фото показано в докладному блоці товару.
  const [activeImage, setActiveImage] = useState<Record<string, number>>({});
  /// Фото на весь екран (null — закрито).
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number; alt: string } | null>(null);
  /// Який докладний блок розгорнуто (один за раз); null — усі згорнуто.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openKeyRef = useRef<string | null>(null);
  openKeyRef.current = openKey;
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toggleRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const openPhoto = (images: string[], index: number, alt: string) => setLightbox({ images, index, alt });
  const zoomBadge = (
    <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/80 text-[#1C3A2E] opacity-70 transition-opacity group-hover:opacity-100" style={{ boxShadow: '0 2px 8px rgba(28,58,46,0.18)' }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3M11 8v6M8 11h6" /></svg>
    </span>
  );

  const connectorPrice = gamePrice ?? Number(price ?? c.price);
  const connector: ShelfItem = {
    key: CONNECTOR_KEY, anchor: 'connector', title: c.form.gameLabel, short: c.gameSubtitle,
    price: connectorPrice, oldPrice: oldPrice ?? null, images: [CONNECTOR_IMAGE],
    paused: salesPaused, pausedLabel: pausedLabel ?? '', pausedNote: pausedNote ?? null,
    stock: gameStock, unavailable: salesPaused || gameStock === 0,
  };
  const productItems: ShelfItem[] = products.map((p) => ({
    key: p.id, anchor: `product-${p.slug}`, title: p.title, short: firstParagraph(p.description),
    price: p.price, oldPrice: p.oldPrice !== null ? String(p.oldPrice) : null, images: p.images, paused: p.paused, pausedLabel: p.pausedLabel, pausedNote: p.pausedNote,
    stock: p.stock, unavailable: p.paused || p.stock === 0,
  }));
  /// Порядок стабільний у будь-якому стані: гра перша, далі товари за sortOrder (так їх віддає сервер).
  const shelf = [connector, ...productItems];

  const shelfRef = useRef<ShelfItem[]>([]);
  shelfRef.current = shelf;

  /// Розгортає докладний блок і прокручує так, щоб його верх став під шапкою сайту.
  /// Якщо перед цим був розгорнутий інший блок — чекаємо, поки він згорнеться, бо верх зсувається.
  const expand = useCallback((key: string, updateHash: boolean) => {
    const it = shelfRef.current.find((x) => x.key === key);
    if (!it) return;
    setOpenKey(key);
    if (updateHash) {
      try { window.history.replaceState(null, '', `#${it.anchor}`); } catch { /* ignore */ }
    }
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Чекаємо кінця анімації (300 мс): і згортання попереднього блоку, і росту нового — інакше
    // цільова позиція рахується на неповній висоті сторінки й прокрутка зупиняється зарано.
    scrollTimer.current = setTimeout(() => {
      const el = document.getElementById(`detail-${it.anchor}`);
      if (!el) return;
      const header = document.querySelector('header');
      const headerH = header ? header.getBoundingClientRect().height : 64;
      // Верх панелі має pt-4 (16px) — дивимось на верх її вмісту, щоб «Згорнути» стояло одразу під шапкою.
      const top = el.getBoundingClientRect().top + window.scrollY - (headerH + 8) + 16;
      window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
    }, reduce ? 40 : 340);
  }, []);
  /// Згортає блок. Фокус повертаємо на кнопку картки БЕЗ браузерної прокрутки (вона й смикала
  /// сторінку), а потім самі, плавно, підводимо картку у видиму область — лише коли її не видно.
  const collapse = useCallback((refocusKey?: string) => {
    setOpenKey(null);
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* ignore */ }
    if (!refocusKey) return;
    const btn = toggleRefs.current[refocusKey];
    if (!btn) return;
    btn.focus({ preventScroll: true });
    const r = btn.getBoundingClientRect();
    if (r.top < 88 || r.bottom > window.innerHeight - 16) {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      btn.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    }
  }, []);
  const toggle = (key: string) => (openKeyRef.current === key ? collapse(key) : expand(key, true));

  /// Посилання ззовні: `#connector`, `#product-<slug>` або просто `<slug>` розгортають потрібний блок.
  useEffect(() => {
    const fromHash = () => {
      const h = decodeURIComponent(window.location.hash.replace(/^#/, ''));
      if (!h) return;
      const hit = shelfRef.current.find((x) => x.anchor === h || x.anchor === `product-${h}`);
      if (hit) expand(hit.key, false);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => {
      window.removeEventListener('hashchange', fromHash);
      if (scrollTimer.current) clearTimeout(scrollTimer.current);
    };
  }, [expand]);

  /// Esc згортає розгорнутий блок — крім випадків, коли відкрите фото чи форма замовлення (в них свій Esc).
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = lightbox !== null || formOpen;
  useEffect(() => {
    if (openKey === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || overlayOpenRef.current) return;
      collapse(openKey);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openKey, collapse]);

  /// Усе, що зараз можна замовити. Одна форма — одна посилка.
  const catalog: OrderCatalogItem[] = shelf.filter((it) => !it.unavailable).map((it) => ({ key: it.key, title: it.title, price: it.price, stock: it.stock }));
  const stockByKey: Record<string, number | null> = Object.fromEntries(catalog.map((it) => [it.key, it.stock ?? null]));
  const cartLines = catalog.filter((it) => (cart[it.key] ?? 0) > 0).map((it) => ({ ...it, qty: cart[it.key] }));
  const cartTotal = cartLines.reduce((s, l) => s + l.price * l.qty, 0);

  /// Замовлення переживає F5: читаємо після монтування (не в useState — інакше розсинхрон
  /// гідратації), звіряємо з поточним каталогом і лише тоді починаємо писати.
  const catalogKeysRef = useRef<string[]>([]);
  catalogKeysRef.current = catalog.map((it) => it.key);
  const stockRef = useRef<Record<string, number | null>>({});
  stockRef.current = stockByKey;
  const [cartLoaded, setCartLoaded] = useState(false);
  useEffect(() => {
    const items = sanitizeItems(readOrder(PRINT_ORDER_KEY)?.items, catalogKeysRef.current, stockRef.current);
    if (Object.keys(items).length > 0) setCart(items);
    setCartLoaded(true);
  }, []);
  useEffect(() => {
    if (!cartLoaded) return;
    const items: Record<string, number> = {};
    for (const [k, q] of Object.entries(cart)) if (q > 0) items[k] = q;
    patchOrder(PRINT_ORDER_KEY, { items });
  }, [cartLoaded, cart]);

  /// «+» не дає перевищити залишок, 20 на позицію і 50 на замовлення; «−» завжди можна.
  const changeQty = (key: string, delta: number) =>
    setCart((prev) => {
      const cur = prev[key] ?? 0;
      if (delta > 0) {
        const total = catalog.reduce((s, it) => s + (prev[it.key] ?? 0), 0);
        if (cur >= itemLimit(stockByKey[key]) || total >= ORDER_MAX_QTY) return prev;
      }
      const next = { ...prev, [key]: Math.max(0, cur + delta) };
      if (next[key] === 0) delete next[key];
      return next;
    });
  const cartCount = catalog.reduce((s, it) => s + (cart[it.key] ?? 0), 0);
  const money = (n: number | string) => (typeof n === 'number' ? n.toLocaleString('uk-UA') : n);
  /// Бейдж наявності на фото — однаковий для гри й товарів: пауза — без бейджа (текст адміна біля ціни);
  /// 0 — «Немає в наявності»; 1–5 — «Лишилось N» (amber); решта — «Є в наявності».
  const stockBadge = (it: ShelfItem) => {
    if (it.paused) return null;
    const few = it.stock !== null && it.stock >= 1 && it.stock <= STOCK_FEW_MAX;
    const text = it.stock === 0 ? c.stock.none : few ? c.stock.few.replace('{n}', String(it.stock)) : c.inStock;
    const dot = it.stock === 0 || few ? '#B8891F' : '#1F7A4D';
    return (
      <span data-stock-few={few ? 'true' : undefined} className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-white px-3 py-1 text-[12px] font-bold"
        style={few ? { color: '#8A6A1F', background: '#FBF1D6' } : { color: '#1C3A2E' }}>
        <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} />
        {text}
      </span>
    );
  };
  const [titleBefore, titleEm, titleAfter] = c.heroTitle.split(/<em>|<\/em>/);
  const heroPhotos = [connector, ...productItems].filter((it) => it.images.length > 0).slice(0, 2);

  const Price = ({ item, size, dark = false }: { item: ShelfItem; size: number; dark?: boolean }) => (
    <span className="whitespace-nowrap">
      {item.oldPrice && <s className="mr-2 text-base" style={{ color: dark ? '#8FA097' : '#8A8272' }}>{item.oldPrice}</s>}
      <span className="tabular-nums" style={{ fontFamily: SERIF, fontSize: size, lineHeight: 1 }}>{money(item.price)}</span>
      <span className="ml-1.5 text-base font-semibold" style={{ color: dark ? '#B9C6BF' : '#5F6F67' }}>{currency}</span>
    </span>
  );

  /// Кількість + «У замовлення»; коли товар уже в замовленні — лише кількість.
  const Buy = ({ item, dark = false, compact = false }: { item: ShelfItem; dark?: boolean; compact?: boolean }) => {
    /// Немає в наявності: напис уже на бейджі фото — біля ціни нічого (нижче форма «Повідомити»).
    if (item.stock === 0 && !item.paused) return null;
    if (item.paused) {
      return (
        <span className="inline-block rounded-full px-3.5 py-1.5 text-[13px] font-semibold" data-sales-paused="true"
          style={dark ? { border: '1px solid rgba(242,199,109,0.38)', color: '#E3D3A4' } : { background: '#F1ECE2', color: '#6B6455' }}>
          {item.pausedLabel}
        </span>
      );
    }
    const qty = cart[item.key] ?? 0;
    const atStock = item.stock !== null && qty >= item.stock;
    const canAdd = qty < itemLimit(item.stock) && cartCount < ORDER_MAX_QTY;
    if (qty === 0) {
      return (
        <button type="button" onClick={() => changeQty(item.key, 1)}
          className={`${compact ? 'min-h-[44px] px-5 text-[15px]' : 'min-h-[48px] px-6 text-base'} rounded-xl font-bold transition-transform hover:-translate-y-0.5`}
          style={dark ? { background: GOLD, color: DEEP } : { background: GREEN, color: '#FFFFFF' }}>
          {c.addToOrder}
        </button>
      );
    }
    return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-3">
          <span className={compact ? 'sr-only' : 'text-sm font-semibold'} style={{ color: dark ? GOLD_SOFT : '#8A6A1F' }}>{c.inOrder.replace('{n}', String(qty))}</span>
          <div className="flex items-center overflow-hidden rounded-xl bg-white" style={{ border: '1px solid #D8CFBF' }}>
            <button type="button" aria-label={c.qtyLess} onClick={() => changeQty(item.key, -1)} className="h-11 w-10 text-xl text-[#1C3A2E] hover:bg-[#F4EEE3]">−</button>
            <span className="w-8 text-center text-base font-bold tabular-nums text-[#1C3A2E]">{qty}</span>
            <button type="button" aria-label={c.qtyMore} title={atStock ? c.stock.noMore : undefined} onClick={() => changeQty(item.key, 1)} disabled={!canAdd} className="h-11 w-10 text-xl text-[#1C3A2E] hover:bg-[#F4EEE3] disabled:opacity-40">+</button>
          </div>
        </div>
        {atStock && <p data-stock-limit="true" className="text-[13px]" style={{ color: dark ? GOLD_SOFT : '#8A6A1F' }}>{c.stock.noMore}</p>}
      </div>
    );
  };

  /// Другий рядок блоку покупки: (пауза) пояснення адміна + форма «Повідомити, коли зʼявиться»
  /// — і на паузі, і при залишку 0.
  const hasExtra = (item: ShelfItem) => item.paused || item.stock === 0;
  const Extra = ({ item, dark = false }: { item: ShelfItem; dark?: boolean }) => (
    <>
      {item.paused && item.pausedNote && <p className="mt-3 text-sm leading-snug" style={{ color: dark ? '#B9C6BF' : '#47594F' }}>{item.pausedNote}</p>}
      <StockNotifyForm productKey={item.key} labels={c.stock} dark={dark} />
    </>
  );
  /// Блок покупки — однаковий у картці й у докладному блоці: ряд 1 «ціна · кнопка / статус»,
  /// ряд 2 на всю ширину (форма «Повідомити» чи пояснення).
  const BuyBlock = ({ item, size, dark = false, compact = false }: { item: ShelfItem; size: number; dark?: boolean; compact?: boolean }) => (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        {Price({ item, size, dark })}
        {Buy({ item, dark, compact })}
      </div>
      {hasExtra(item) && <div>{Extra({ item, dark })}</div>}
    </div>
  );
  const gridClass = shelf.length >= 3 ? 'md:grid-cols-2 lg:grid-cols-3' : shelf.length === 2 ? 'md:grid-cols-2' : 'max-w-[560px]';

  return (
    <div style={{ background: '#FAF6F0', color: GREEN, paddingBottom: cartLines.length > 0 ? 110 : 0 }}>
      {/* Перший екран — про розділ */}
      <section className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-14 sm:pt-20 pb-10 flex flex-wrap items-center gap-x-14 gap-y-12">
        <div className="flex-[1_1_480px] min-w-0">
          <p className="flex items-center gap-3 text-[12px] tracking-[0.28em] uppercase font-semibold" style={{ color: '#8A6A1F' }}>
            <span className="inline-block h-px w-9" style={{ background: '#B8891F' }} />{c.heroEyebrow}
          </p>
          <h1 className="mt-6 text-[clamp(42px,6vw,82px)] leading-[0.98]" style={{ fontFamily: SERIF }}>
            {titleBefore}<em className="italic" style={{ color: '#B8891F' }}>{titleEm}</em>{titleAfter}
          </h1>
          <p className="mt-6 text-[18px] sm:text-[19px] leading-relaxed text-[#47594F] max-w-[520px]">{c.heroLead}</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
            <a href="#catalog" className="inline-flex min-h-[56px] items-center px-8 rounded-xl text-[17px] font-bold text-white transition-transform hover:-translate-y-0.5" style={{ background: GREEN }}>{c.heroCta}</a>
            <span className="flex items-center gap-2.5 text-[14.5px] text-[#47594F]">
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#B8891F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8l9-5 9 5v8l-9 5-9-5V8Z" /><path d="M3 8l9 5 9-5M12 13v8" /></svg>
              {c.heroDelivery}
            </span>
          </div>
        </div>
        {heroPhotos.length > 0 && (
          <div className="flex-[1_1_420px] min-w-0 flex justify-center" aria-hidden="true">
            <div className="relative w-full max-w-[540px]" style={{ aspectRatio: '1 / 0.98' }}>
              {heroPhotos.map((it, i) => (
                <div key={it.key} className="absolute bg-white p-2.5 pb-3.5 rounded-[14px]"
                  style={i === 0
                    ? { left: 0, top: '8%', width: '58%', transform: 'rotate(-5deg)', boxShadow: '0 30px 60px rgba(28,58,46,0.22)' }
                    : { right: 0, top: 0, width: '54%', transform: 'rotate(4deg)', boxShadow: '0 30px 60px rgba(28,58,46,0.26)' }}>
                  <div className="relative w-full overflow-hidden rounded-lg" style={{ aspectRatio: '4 / 5' }}>
                    <Image src={it.images[0]} alt="" fill sizes="(max-width: 768px) 55vw, 320px" style={{ objectFit: 'cover' }} priority quality={85} />
                  </div>
                  <p className="mt-2.5 truncate text-[13px] font-semibold">{it.title}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Вітрина */}
      <section id="catalog" className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-8 scroll-mt-24">
        <h2 className="text-[clamp(28px,3vw,40px)] leading-[1.05]" style={{ fontFamily: SERIF }}>{c.catalogTitle}</h2>
        <div className={`mt-6 grid gap-6 ${gridClass}`}>
          {shelf.map((it) => (
            <article key={it.key} className="flex flex-col overflow-hidden rounded-[20px] border border-[#E9E2D6] bg-white" data-print-product={it.anchor}>
              <button type="button" disabled={it.images.length === 0} onClick={() => openPhoto(it.images, 0, it.title)}
                className="group relative block w-full cursor-pointer disabled:cursor-default" style={{ height: 280, background: '#EFE7DA' }} aria-label={`${it.title} — ${c.photoOpen}`}>
                {it.images[0] && <Image src={it.images[0]} alt="" fill sizes="(max-width: 768px) 100vw, 600px" style={{ objectFit: 'cover' }} quality={85} />}
                {stockBadge(it)}
                {it.images.length > 0 && zoomBadge}
              </button>
              <div className="flex flex-1 flex-col gap-2.5 p-5">
                <h3 className="text-[25px] leading-[1.1]" style={{ fontFamily: SERIF }}>{it.title}</h3>
                {it.short && <p className="text-[14.5px] leading-snug text-[#47594F] line-clamp-2">{it.short}</p>}
                <div className="mt-auto flex flex-col gap-2.5 pt-2">
                  {BuyBlock({ item: it, size: 34, compact: true })}
                  <button type="button" ref={(el) => { toggleRefs.current[it.key] = el; }} onClick={() => toggle(it.key)}
                    aria-expanded={openKey === it.key} aria-controls={`detail-${it.anchor}`}
                    className="self-start text-[14px] font-semibold underline underline-offset-4 text-[#1C3A2E] hover:text-[#8A6A1F]">{openKey === it.key ? c.less : c.more}</button>
                </div>
              </div>
            </article>
          ))}
        </div>

        {/* Докладні блоки: у DOM завжди (текст для пошуковиків), згорнуті — inert і висота 0 */}
        {productItems.map((it) => {
          const full = products.find((p) => p.id === it.key)!;
          const active = Math.min(activeImage[it.key] ?? 0, Math.max(0, it.images.length - 1));
          return (
            <DetailPanel key={it.key} open={openKey === it.key} anchor={it.anchor}>
              <div className="mb-3 flex justify-end">
            <button type="button" onClick={() => collapse(it.key)} aria-label={c.less}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[#D8CFBF] bg-white px-4 text-[13px] font-semibold text-[#1C3A2E] hover:border-[#B8891F]">
              {c.less}<span aria-hidden="true" className="text-lg leading-none">{'×'}</span>
            </button>
          </div>
              <div className="flex flex-wrap items-center justify-start gap-x-14 gap-y-8">
              <div className="min-w-0 max-w-full" style={{ flex: '0 0 auto', width: PHOTO_W }}>
              <button type="button" disabled={it.images.length === 0} onClick={() => openPhoto(it.images, active, it.title)}
                className="group relative block cursor-pointer overflow-hidden rounded-[18px] disabled:cursor-default" style={{ aspectRatio: '4 / 5', width: '100%', background: '#EFE7DA' }} aria-label={`${it.title} — ${c.photoOpen}`}>
                {it.images[active] && <Image src={it.images[active]} alt="" fill sizes="(max-width: 768px) 100vw, 560px" style={{ objectFit: 'cover' }} quality={85} />}
                {stockBadge(it)}
                {it.images.length > 0 && zoomBadge}
              </button>
              {it.images.length > 1 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {it.images.map((src, i) => (
                    <button key={src} type="button" onClick={() => setActiveImage((prev) => ({ ...prev, [it.key]: i }))}
                      aria-label={`${it.title} — ${i + 1}`} aria-pressed={i === active}
                      className="relative h-[60px] w-[48px] overflow-hidden rounded-[8px]"
                      style={{ border: i === active ? '2px solid #B8891F' : '2px solid transparent', opacity: i === active ? 1 : 0.7, background: '#EFE7DA' }}>
                      <Image src={src} alt="" fill sizes="48px" style={{ objectFit: 'cover' }} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="min-w-0 max-w-[560px] flex-[1_1_320px]">
              <h2 className="text-[clamp(28px,3vw,40px)] leading-[1.05]" style={{ fontFamily: SERIF }}>{it.title}</h2>
              {full.description && <p className="mt-3 whitespace-pre-line text-[15.5px] leading-[1.55] text-[#47594F]">{full.description}</p>}
              <div className="mt-5 max-w-[520px]">
                {BuyBlock({ item: it, size: 40 })}
              </div>
            </div>
              </div>
            </DetailPanel>
          );
        })}
        <DetailPanel open={openKey === CONNECTOR_KEY} anchor="connector">
          <div className="mb-2 flex justify-end">
            <button type="button" onClick={() => collapse(CONNECTOR_KEY)} aria-label={c.less}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[#D8CFBF] bg-white px-4 text-[13px] font-semibold text-[#1C3A2E] hover:border-[#B8891F]">
              {c.less}<span aria-hidden="true" className="text-lg leading-none">{'×'}</span>
            </button>
          </div>
        <div className="flex flex-wrap items-center gap-x-10 gap-y-6 rounded-[26px] p-5 sm:p-6" style={{ background: DEEP, color: '#FAF6F0' }}>
          <div className="flex-[1_1_440px] min-w-0">
            <h2 className="text-[clamp(30px,3vw,42px)] leading-none" style={{ fontFamily: SERIF }}>{c.gameTitle}</h2>
            <p className="mt-2 text-base" style={{ color: '#D5DDD8' }}>{c.gameSubtitle}</p>
            <ul className="mt-4 flex flex-wrap gap-x-9 gap-y-2">
              {c.cards.map((card) => (
                <li key={card.label}>
                  <span className="block text-[34px] leading-none" style={{ fontFamily: SERIF, color: GOLD_SOFT }}>{card.count}</span>
                  <span className="mt-1 block max-w-[140px] text-[13px]" style={{ color: '#B9C6BF' }}>{card.label}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 max-w-[600px] text-[14.5px] leading-[1.5]" style={{ color: '#D5DDD8' }}>{c.desc1}</p>
            <div className="mt-4 max-w-[520px]">
              {BuyBlock({ item: connector, size: 36, dark: true })}
            </div>
          </div>
          <div className="min-w-0 max-w-full" style={{ flex: '0 0 auto', width: GAME_PHOTO_W }}>
            <button type="button" onClick={() => openPhoto(connector.images, 0, c.gameTitle)}
              className="group relative mx-auto block cursor-pointer overflow-hidden rounded-[18px]" style={{ aspectRatio: '4 / 5', width: '100%' }} aria-label={`${c.gameTitle} — ${c.photoOpen}`}>
              <Image src={CONNECTOR_IMAGE} alt="" fill sizes="(max-width: 768px) 100vw, 480px" style={{ objectFit: 'cover' }} quality={85} />
              {stockBadge(connector)}
              {zoomBadge}
            </button>
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr_1.6fr]">
          {[c.desc2, c.desc3].map((text, i) => (
            <p key={i} className="rounded-[20px] border border-[#E9E2D6] bg-white p-5 text-[14.5px] leading-[1.55] text-[#47594F]">{text}</p>
          ))}
          <blockquote className="rounded-[20px] p-5" style={{ background: GREEN, color: '#E8EDE9' }}>
            <p className="text-[19px] italic leading-[1.4]" style={{ fontFamily: SERIF }}>{'«'}{c.quote}{'»'}</p>
            <footer className="mt-3 text-[12px] uppercase tracking-[0.16em]" style={{ color: '#B9C6BF' }}>{c.quoteAuthor}</footer>
          </blockquote>
        </div>
        </DetailPanel>
      </section>

      {/* Як доставляємо */}
      <section className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-8">
        <ul className="grid gap-7 rounded-[22px] border border-[#E9E2D6] bg-white px-7 py-7 sm:px-9 md:grid-cols-3">
          {c.perks.map((p, i) => (
            <li key={p.title} className="flex items-start gap-4">
              <span className="shrink-0">{PerkIcon[i % PerkIcon.length]}</span>
              <span>
                <span className="block text-base font-bold">{p.title}</span>
                <span className="mt-1 block text-[14.5px] leading-relaxed text-[#47594F]">{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="px-5 pb-16 pt-14 text-center text-[12px] uppercase tracking-[0.28em] text-[#5F6F67]">{c.comingSoon}</p>

      {/* Замовлення — завжди під рукою, щойно в ньому є хоч один товар */}
      {cartLines.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-6 sm:pb-5" data-print-cart>
          <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-[20px] border border-[#D8CFBF] bg-white px-5 py-4 sm:px-7" style={{ boxShadow: '0 18px 40px rgba(28,58,46,0.22)' }}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
              <span className="text-[12px] font-semibold uppercase tracking-[0.22em]" style={{ color: '#8A6A1F' }}>{c.cartLabel}</span>
              <span className="text-[15px] font-semibold">{cartLines.map((l) => `${l.title} × ${l.qty}`).join(' · ')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <span className="whitespace-nowrap">
                <span className="tabular-nums" style={{ fontFamily: SERIF, fontSize: 36, lineHeight: 1 }}>{money(cartTotal)}</span>
                <span className="ml-1.5 text-[15px] font-semibold text-[#5F6F67]">{currency}</span>
              </span>
              <button type="button" onClick={() => setFormOpen(true)} className="min-h-[52px] rounded-xl px-7 text-[17px] font-bold" style={{ background: GOLD, color: DEEP }}>{c.cartCheckout}</button>
            </div>
          </div>
        </div>
      )}

      {/* Умовний рендер: OrderForm JS завантажується лише після «Оформити замовлення» */}
      {formOpen && catalog.length > 0 && (
        <OrderForm
          isOpen={formOpen}
          onClose={() => setFormOpen(false)}
          labels={c.form}
          gamePrice={gamePrice}
          catalog={catalog}
          stockLabels={c.stock}
          initialItems={cart}
          onQuantitiesChange={setCart}
        />
      )}

      {lightbox && (
        <PhotoLightbox
          images={lightbox.images}
          startIndex={lightbox.index}
          alt={lightbox.alt}
          labels={{ dialog: c.photoDialog, close: c.photoClose, prev: c.photoPrev, next: c.photoNext, zoomIn: c.photoZoomIn, zoomOut: c.photoZoomOut, goTo: c.photoGoTo }}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
