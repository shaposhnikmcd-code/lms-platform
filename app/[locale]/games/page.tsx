import { setRequestLocale } from 'next-intl/server';
import type { Metadata } from 'next';
import { getTranslatedContent } from '@/lib/translate';
import { buildPageMetadata } from '@/lib/seo';
import { getCurrency } from '@/lib/currency';
import { gamesContent } from './_content/uk';
import { getConnectorPricing } from '@/lib/connectorPricing';
import { getConnectorSalesState, connectorSalesForLocale } from '@/lib/connectorSales';
import { getPublicPrintProducts } from '@/lib/printProducts';
import { releaseExpiredStockReservations } from '@/lib/printStock';
import GamesPageClient from './_components/GamesPageClient';

// ISR вимкнено: ціна Конектора резолвиться з БД (override з адмінки).
// Перерахунок на кожен запит — допустимо для одного запиту до БД.
export const revalidate = 0;

const getContent = getTranslatedContent(gamesContent, 'games-page', {
  en: () => import('./_content/en').then(m => m.default),
  pl: () => import('./_content/pl').then(m => m.default),
});

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const c = await getContent(locale);
  return buildPageMetadata({
    locale,
    path: '/games',
    title: c.pageTitle,
    description: c.heroLead,
    image: { url: '/Connector game.jpg', width: 1024, height: 1280, alt: c.gameTitle },
  });
}

export default async function GamesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Залишок неоплачених за 30 хв замовлень повертаємо до читання каталогу, щоб сторінка
  // не показувала «немає в наявності» через покинуті оплати. Збій — не валить сторінку.
  await releaseExpiredStockReservations().catch((e) => console.error('[games] stock release failed:', e));
  // `salesState.stock` / `products[].stock`: залишок (null — не ведеться). Сторінка
  // динамічна (revalidate=0), тож число завжди свіже; сервер перевіряє його ще раз при оформленні.
  const [c, pricing, salesState, products] = await Promise.all([
    getContent(locale),
    getConnectorPricing(),
    getConnectorSalesState(),
    getPublicPrintProducts(locale),
  ]);
  const sales = connectorSalesForLocale(salesState, locale);
  const currency = getCurrency(locale);
  return (
    <GamesPageClient
      content={c}
      currency={currency}
      price={String(pricing.price)}
      oldPrice={pricing.oldPrice !== null ? String(pricing.oldPrice) : null}
      gamePrice={pricing.price}
      salesPaused={sales.paused}
      pausedLabel={sales.label}
      pausedNote={sales.note}
      gameStock={sales.stock}
      products={products}
    />
  );
}