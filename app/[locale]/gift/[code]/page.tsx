import { setRequestLocale } from 'next-intl/server';
import type { Metadata } from 'next';
import { loadPublicGift } from '@/lib/giftCertificates';
import { getTranslatedContent } from '@/lib/translate';
import { giftContent } from '../_content/uk';
import GiftActivateClient from './GiftActivateClient';

/// Сторінка сертифіката за кодом (сюди веде QR з PDF і кнопка з листа): показує, що
/// сертифікат справжній і в якому він стані, і дає його активувати.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: giftContent.activateTitle, robots: { index: false, follow: false } };

const getContent = getTranslatedContent(giftContent, 'gift-page', {
  en: () => import('../_content/en').then((m) => m.default),
  pl: () => import('../_content/pl').then((m) => m.default),
});

export default async function GiftCodePage({ params }: { params: Promise<{ locale: string; code: string }> }) {
  const { locale, code } = await params;
  setRequestLocale(locale);
  const t = await getContent(locale);
  const gift = await loadPublicGift(decodeURIComponent(code));

  return (
    <main className="min-h-screen px-5 py-14" style={{ background: '#FAF6F0' }}>
      <div className="max-w-xl mx-auto">
        {!gift ? (
          <div className="bg-white rounded-2xl border border-[rgba(28,58,46,0.08)] shadow-sm p-8 text-center">
            <h1 className="text-2xl font-bold text-[#1C3A2E]">{t.activateNotFoundTitle}</h1>
            <p className="mt-3 text-gray-600">{t.activateNotFoundText}</p>
          </div>
        ) : (
          <GiftActivateClient gift={gift} content={t} locale={locale} />
        )}
      </div>
    </main>
  );
}
