'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import GamesHero from './GamesHero';
import GamesAbout from './GamesAbout';
import GamesQuote from './GamesQuote';
import PrintProductsSection from './PrintProductsSection';
import type { PrintProductPublic } from '@/lib/printProducts';
import type { OrderCatalogItem } from '@/components/connector/OrderForm';

// OrderForm — модальне вікно (~1400 рядків клієнтського JS з countries dataset,
// useSession, react-icons, Nova Poshta городи/відділення logic).
// Завантажується тільки коли користувач натискає "Замовити" → значно меншe first-load JS.
// ssr:false — модал ніколи не рендериться у SSR, бо умовно прихований.
const OrderForm = dynamic(() => import('@/components/connector/OrderForm'), {
  ssr: false,
  loading: () => null,
});

const sysFont = '-apple-system, BlinkMacSystemFont, sans-serif';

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
  deliveryBadgeMain?: string;
  deliveryBadgeNote?: string;
  comingSoon: string;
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
  /// Продаж зупинено з адмінки: замість «Замовити» — неактивна кнопка з pausedLabel.
  salesPaused?: boolean;
  pausedLabel?: string;
  pausedNote?: string | null;
  /// Товари каталогу «Поліграфія» (наліпки тощо) — уже для мови сторінки.
  products?: PrintProductPublic[];
}

export default function GamesPageClient({ content, currency, price, oldPrice, gamePrice, salesPaused = false, pausedLabel, pausedNote, products = [] }: Props) {
  /// null — форма закрита; інакше ключ товару, з якого її відкрили ('connector' або id).
  const [orderFrom, setOrderFrom] = useState<string | null>(null);
  const showOrderForm = orderFrom !== null;
  /// Усе, що зараз можна замовити: гра (якщо продаж не зупинено) + товари не на паузі.
  /// Одна форма — одна посилка: клієнт може додати до гри наліпки і навпаки.
  const catalog: OrderCatalogItem[] = [
    ...(salesPaused ? [] : [{ key: 'connector', title: content.form.gameLabel, price: gamePrice ?? Number(price ?? content.price) }]),
    ...products.filter((p) => !p.paused).map((p) => ({ key: p.id, title: p.title, price: p.price })),
  ];
  const displayPrice = price ?? content.price;

  return (
    <div style={{ fontFamily: sysFont, background: '#FAF6F0' }}>
      <GamesHero
        pageTitle={content.pageTitle}
        gameTitle={content.gameTitle}
        gameSubtitle={content.gameSubtitle}
        cards={content.cards}
        price={displayPrice}
        oldPrice={oldPrice ?? null}
        currency={currency}
        btnOrder={content.btnOrder}
        deliveryBadgeMain={content.deliveryBadgeMain}
        deliveryBadgeNote={content.deliveryBadgeNote}
        onOrder={() => setOrderFrom('connector')}
        salesPaused={salesPaused}
        pausedLabel={pausedLabel}
        pausedNote={pausedNote}
      />
      <PrintProductsSection
        products={products}
        currency={currency}
        btnOrder={content.btnOrder}
        deliveryBadgeMain={content.deliveryBadgeMain ?? '📦 Доставка Нова пошта'}
        deliveryBadgeNote={content.deliveryBadgeNote ?? '(оплата при отриманні)'}
        onOrder={(id) => setOrderFrom(id)}
      />
      <GamesAbout desc1={content.desc1} desc2={content.desc2} desc3={content.desc3} />
      <GamesQuote quote={content.quote} quoteAuthor={content.quoteAuthor} comingSoon={content.comingSoon} />
      {/* Умовний рендер: OrderForm JS завантажується лише після першого "Замовити" */}
      {showOrderForm && catalog.length > 0 && (
        <OrderForm
          key={orderFrom}
          isOpen={showOrderForm}
          onClose={() => setOrderFrom(null)}
          labels={content.form}
          gamePrice={gamePrice}
          catalog={catalog}
          initialItems={{ [orderFrom!]: 1 }}
        />
      )}
      <style>{`
        @media (max-width: 768px) {
          .games-hero-grid { grid-template-columns: 1fr !important; gap: 2rem !important; padding: 3rem 1.5rem 2.5rem !important; }
          .games-about-grid { grid-template-columns: 1fr !important; }
          .print-product-card { grid-template-columns: 1fr !important; gap: 1.5rem !important; padding: 1.25rem !important; }
        }
      `}</style>
    </div>
  );
}