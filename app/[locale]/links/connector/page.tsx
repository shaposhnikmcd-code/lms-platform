import { setRequestLocale } from 'next-intl/server';
import type { Metadata } from 'next';
import { getTranslatedContent } from '@/lib/translate';
import { buildPageMetadata } from '@/lib/seo';
import { getCurrency } from '@/lib/currency';
import { connectorContent } from './_content/uk';
import { getConnectorPricing } from '@/lib/connectorPricing';
import { getConnectorSalesState, connectorSalesForLocale } from '@/lib/connectorSales';
import ConnectorClient from './_components/ConnectorClient';

export const revalidate = 0;

const getContent = getTranslatedContent(connectorContent, 'connector-page', {
  en: () => import('./_content/en').then(m => m.default),
  pl: () => import('./_content/pl').then(m => m.default),
});

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const c = await getContent(locale);
  return buildPageMetadata({
    locale,
    path: '/links/connector',
    title: `${c.title} — ${c.subtitle}`,
    description: `${c.totalCards}. ${c.desc1}`,
    image: { url: '/Connector game.jpg', width: 1024, height: 1280, alt: c.title },
  });
}

export default async function ConnectorPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [c, pricing, salesState] = await Promise.all([getContent(locale), getConnectorPricing(), getConnectorSalesState()]);
  const sales = connectorSalesForLocale(salesState, locale);
  const currency = getCurrency(locale);
  return (
    <ConnectorClient
      content={c}
      currency={currency}
      price={String(pricing.price)}
      oldPrice={pricing.oldPrice !== null ? String(pricing.oldPrice) : null}
      gamePrice={pricing.price}
      salesPaused={sales.paused}
      pausedLabel={sales.label}
      pausedNote={sales.note}
      gameStock={sales.stock}
    />
  );
}