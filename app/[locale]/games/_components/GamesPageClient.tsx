'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import type { PrintProductPublic } from '@/lib/printProducts';
import type { OrderCatalogItem } from '@/components/connector/OrderForm';
import PhotoLightbox from '@/components/connector/PhotoLightbox';
import { PRINT_ORDER_KEY, ORDER_MAX_QTY, itemLimit, readOrder, patchOrder, sanitizeItems } from '@/components/connector/orderPersist';
import StockNotifyForm, { STOCK_FEW_MAX, type StockLabels } from '@/components/connector/StockNotifyForm';

/// Сторінка «Поліграфія» — вітрина розділу, а не сторінка одного товару:
/// перший екран про розділ → рівні картки всіх товарів (що є в наявності — першими) →
/// як доставляємо → докладно про кожен товар → смужка «Ваше замовлення» внизу екрана.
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
  deliveryNote: string;
  btnOrder: string;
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
    price: p.price, oldPrice: null, images: p.images, paused: p.paused, pausedLabel: p.pausedLabel, pausedNote: p.pausedNote,
    stock: p.stock, unavailable: p.paused || p.stock === 0,
  }));
  /// Що можна замовити зараз — першим; товар без продажу чи без залишку не займає головне місце.
  const shelf = [connector, ...productItems].sort((a, b) => Number(a.unavailable) - Number(b.unavailable));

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
  const [titleBefore, titleEm, titleAfter] = c.heroTitle.split(/<em>|<\/em>/);
  const heroPhotos = [connector, ...productItems].filter((it) => it.images.length > 0).slice(0, 2);

  const Price = ({ item, size, dark = false }: { item: ShelfItem; size: number; dark?: boolean }) => (
    <span className="whitespace-nowrap">
      {item.oldPrice && <s className="mr-2 text-base" style={{ color: dark ? '#8FA097' : '#8A8272' }}>{item.oldPrice}</s>}
      <span className="tabular-nums" style={{ fontFamily: SERIF, fontSize: size, lineHeight: 1 }}>{money(item.price)}</span>
      <span className="ml-1.5 text-base font-semibold" style={{ color: dark ? '#B9C6BF' : '#5F6F67' }}>{currency}</span>
      {!item.unavailable && item.stock !== null && item.stock >= 1 && item.stock <= STOCK_FEW_MAX && (
        <span data-stock-few="true" className="ml-3 inline-block rounded-full px-3 py-1 align-middle text-[12.5px] font-bold"
          style={dark ? { background: 'rgba(212,168,67,0.16)', color: GOLD_SOFT } : { background: 'rgba(212,168,67,0.16)', color: '#8A6A1F' }}>
          {c.stock.few.replace('{n}', String(item.stock))}
        </span>
      )}
    </span>
  );

  /// Кількість + «У замовлення»; коли товар уже в замовленні — лише кількість.
  const Buy = ({ item, dark = false }: { item: ShelfItem; dark?: boolean }) => {
    if (item.paused) {
      return (
        <div className="text-right">
          <span className="inline-block rounded-xl px-4 py-3 text-[14.5px] font-semibold" data-sales-paused="true"
            style={dark ? { border: '1px solid rgba(242,199,109,0.5)', color: GOLD_SOFT } : { background: '#F4EEE3', color: GREEN }}>
            {item.pausedLabel}
          </span>
          {item.pausedNote && <p className="mt-2 text-sm" style={{ color: dark ? '#B9C6BF' : '#47594F' }}>{item.pausedNote}</p>}
        </div>
      );
    }
    if (item.stock === 0) {
      return (
        <div className="flex flex-col items-end" data-out-of-stock="true">
          <button type="button" disabled aria-disabled="true"
            className="inline-block cursor-default rounded-xl px-4 py-3 text-[14.5px] font-semibold"
            style={dark ? { border: '1px solid rgba(242,199,109,0.5)', color: GOLD_SOFT } : { background: '#F4EEE3', color: GREEN }}>
            {c.stock.none}
          </button>
          <StockNotifyForm productKey={item.key} labels={c.stock} dark={dark} />
        </div>
      );
    }
    const qty = cart[item.key] ?? 0;
    const atStock = item.stock !== null && qty >= item.stock;
    const canAdd = qty < itemLimit(item.stock) && cartCount < ORDER_MAX_QTY;
    if (qty === 0) {
      return (
        <button type="button" onClick={() => changeQty(item.key, 1)}
          className="min-h-[48px] px-6 rounded-xl text-base font-bold transition-transform hover:-translate-y-0.5"
          style={dark ? { background: GOLD, color: DEEP } : { background: GREEN, color: '#FFFFFF' }}>
          {c.addToOrder}
        </button>
      );
    }
    return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold" style={{ color: dark ? GOLD_SOFT : '#8A6A1F' }}>{c.inOrder.replace('{n}', String(qty))}</span>
          <div className="flex items-center overflow-hidden rounded-xl bg-white" style={{ border: '1px solid #D8CFBF' }}>
            <button type="button" aria-label={c.qtyLess} onClick={() => changeQty(item.key, -1)} className="h-12 w-11 text-xl text-[#1C3A2E] hover:bg-[#F4EEE3]">−</button>
            <span className="w-8 text-center text-base font-bold tabular-nums text-[#1C3A2E]">{qty}</span>
            <button type="button" aria-label={c.qtyMore} title={atStock ? c.stock.noMore : undefined} onClick={() => changeQty(item.key, 1)} disabled={!canAdd} className="h-12 w-11 text-xl text-[#1C3A2E] hover:bg-[#F4EEE3] disabled:opacity-40">+</button>
          </div>
        </div>
        {atStock && <p data-stock-limit="true" className="text-[13px]" style={{ color: dark ? GOLD_SOFT : '#8A6A1F' }}>{c.stock.noMore}</p>}
      </div>
    );
  };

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
      <section id="catalog" className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-10 scroll-mt-24">
        <h2 className="text-[clamp(32px,4vw,50px)] leading-[1.05]" style={{ fontFamily: SERIF }}>{c.catalogTitle}</h2>
        <div className="mt-9 grid gap-7 md:grid-cols-2">
          {shelf.map((it) => (
            <article key={it.key} className="flex flex-col overflow-hidden rounded-[22px] border border-[#E9E2D6] bg-white" data-print-product={it.anchor}>
              <button type="button" disabled={it.images.length === 0} onClick={() => openPhoto(it.images, 0, it.title)}
                className="group relative block w-full cursor-zoom-in disabled:cursor-default" style={{ aspectRatio: '5 / 4', background: '#EFE7DA' }} aria-label={`${it.title} — ${c.photoOpen}`}>
                {it.images[0] && <Image src={it.images[0]} alt="" fill sizes="(max-width: 768px) 100vw, 620px" style={{ objectFit: 'cover' }} quality={85} />}
                {!(it.stock !== null && it.stock >= 1 && it.stock <= STOCK_FEW_MAX && !it.paused) && (
                  <span className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[12.5px] font-bold text-[#1C3A2E]">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: it.unavailable ? '#B8891F' : '#1F7A4D' }} />
                    {it.paused ? it.pausedLabel : it.stock === 0 ? c.stock.none : c.inStock}
                  </span>
                )}
                {it.images.length > 0 && zoomBadge}
              </button>
              <div className="flex flex-1 flex-col gap-3 p-6 sm:p-7">
                <h3 className="text-[34px] leading-[1.05]" style={{ fontFamily: SERIF }}>{it.title}</h3>
                {it.short && <p className="text-[15.5px] leading-relaxed text-[#47594F] line-clamp-3">{it.short}</p>}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-4 pt-5">
                  <Price item={it} size={44} />
                  {Buy({ item: it })}
                </div>
                <a href={`#${it.anchor}`} className="mt-1 text-[14.5px] font-semibold underline underline-offset-4 text-[#1C3A2E] hover:text-[#8A6A1F]">{c.more}</a>
              </div>
            </article>
          ))}
        </div>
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

      {/* Докладно про товари каталогу */}
      {productItems.map((it) => {
        const full = products.find((p) => p.id === it.key)!;
        const active = Math.min(activeImage[it.key] ?? 0, Math.max(0, it.images.length - 1));
        return (
          <section key={it.key} id={it.anchor} className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-16 sm:pt-20 scroll-mt-24 flex flex-wrap items-center gap-x-14 gap-y-10">
            <div className="flex-[1_1_440px] min-w-0">
              <button type="button" disabled={it.images.length === 0} onClick={() => openPhoto(it.images, active, it.title)}
                className="group relative block w-full cursor-zoom-in overflow-hidden rounded-[18px] disabled:cursor-default" style={{ aspectRatio: '4 / 5', background: '#EFE7DA' }} aria-label={`${it.title} — ${c.photoOpen}`}>
                {it.images[active] && <Image src={it.images[active]} alt="" fill sizes="(max-width: 768px) 100vw, 560px" style={{ objectFit: 'cover' }} quality={85} />}
                {it.images.length > 0 && zoomBadge}
              </button>
              {it.images.length > 1 && (
                <div className="mt-3 flex flex-wrap gap-2.5">
                  {it.images.map((src, i) => (
                    <button key={src} type="button" onClick={() => setActiveImage((prev) => ({ ...prev, [it.key]: i }))}
                      aria-label={`${it.title} — ${i + 1}`} aria-pressed={i === active}
                      className="relative h-[88px] w-[70px] overflow-hidden rounded-[10px]"
                      style={{ border: i === active ? '2px solid #B8891F' : '2px solid transparent', opacity: i === active ? 1 : 0.7, background: '#EFE7DA' }}>
                      <Image src={src} alt="" fill sizes="70px" style={{ objectFit: 'cover' }} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex-[1_1_400px] min-w-0">
              <h2 className="text-[clamp(34px,4vw,54px)] leading-[1.03]" style={{ fontFamily: SERIF }}>{it.title}</h2>
              {full.description && <p className="mt-5 whitespace-pre-line text-[17px] leading-[1.65] text-[#47594F]">{full.description}</p>}
              <div className="mt-8 flex flex-wrap items-center gap-5">
                <Price item={it} size={52} />
                {Buy({ item: it })}
              </div>
            </div>
          </section>
        );
      })}

      {/* Докладно про гру */}
      <section id="connector" className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-16 sm:pt-20 scroll-mt-24">
        <div className="flex flex-wrap items-center gap-x-14 gap-y-10 rounded-[28px] p-7 sm:p-12 lg:p-14" style={{ background: DEEP, color: '#FAF6F0' }}>
          <div className="flex-[1_1_440px] min-w-0">
            <h2 className="text-[clamp(40px,5vw,68px)] leading-none" style={{ fontFamily: SERIF }}>{c.gameTitle}</h2>
            <p className="mt-3.5 text-lg" style={{ color: '#D5DDD8' }}>{c.gameSubtitle}</p>
            <ul className="mt-8 flex flex-wrap gap-x-11 gap-y-5">
              {c.cards.map((card) => (
                <li key={card.label}>
                  <span className="block text-[56px] leading-none" style={{ fontFamily: SERIF, color: GOLD_SOFT }}>{card.count}</span>
                  <span className="mt-1.5 block max-w-[140px] text-sm" style={{ color: '#B9C6BF' }}>{card.label}</span>
                </li>
              ))}
            </ul>
            <p className="mt-8 max-w-[560px] text-[16px] leading-relaxed" style={{ color: '#D5DDD8' }}>{c.desc1}</p>
            <div className="mt-9 flex flex-wrap items-center gap-5">
              <Price item={connector} size={52} dark />
              {Buy({ item: connector, dark: true })}
            </div>
          </div>
          <div className="flex-[1_1_360px] min-w-0">
            <button type="button" onClick={() => openPhoto(connector.images, 0, c.gameTitle)}
              className="group relative block w-full cursor-zoom-in overflow-hidden rounded-[20px]" style={{ aspectRatio: '4 / 5' }} aria-label={`${c.gameTitle} — ${c.photoOpen}`}>
              <Image src={CONNECTOR_IMAGE} alt="" fill sizes="(max-width: 768px) 100vw, 480px" style={{ objectFit: 'cover' }} quality={85} />
              {zoomBadge}
            </button>
          </div>
        </div>
        <div className="mt-7 grid gap-7 lg:grid-cols-3">
          {[c.desc2, c.desc3].map((text, i) => (
            <p key={i} className="rounded-[20px] border border-[#E9E2D6] bg-white p-7 text-[15.5px] leading-[1.75] text-[#47594F]">{text}</p>
          ))}
          <blockquote className="rounded-[20px] p-7" style={{ background: GREEN, color: '#E8EDE9' }}>
            <p className="text-[21px] italic leading-[1.45]" style={{ fontFamily: SERIF }}>{'«'}{c.quote}{'»'}</p>
            <footer className="mt-4 text-[12px] uppercase tracking-[0.16em]" style={{ color: '#B9C6BF' }}>{c.quoteAuthor}</footer>
          </blockquote>
        </div>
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
