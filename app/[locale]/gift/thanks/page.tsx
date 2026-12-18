import { setRequestLocale } from 'next-intl/server';
import type { Metadata } from 'next';
import prisma from '@/lib/prisma';
import { GIFT_ORDER_PREFIX, formatGiftDate } from '@/lib/giftCertificateRules';
import { Link } from '@/i18n/navigation';
import { getTranslatedContent } from '@/lib/translate';
import { giftContent } from '../_content/uk';
import AutoRefresh from './AutoRefresh';

/// Сторінка після оплати сертифіката. Сюди веде `/api/wayforpay/return` з номером
/// замовлення — його знає лише покупець, тому тут можна показати код і PDF.
/// Підтвердження оплати приходить окремим запитом від WayForPay і може на кілька секунд
/// запізнитись — тоді сторінка сама оновлюється.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: giftContent.thanksTitle, robots: { index: false, follow: false } };

const getContent = getTranslatedContent(giftContent, 'gift-page', {
  en: () => import('../_content/en').then((m) => m.default),
  pl: () => import('../_content/pl').then((m) => m.default),
});

export default async function GiftThanksPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ order?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getContent(locale);
  const { order } = await searchParams;
  const cert =
    order && order.startsWith(GIFT_ORDER_PREFIX) && order.length < 80
      ? await prisma.giftCertificate.findUnique({ where: { orderReference: order } })
      : null;

  const ready = !!cert && cert.paymentStatus === 'PAID' && cert.status !== 'PENDING' && cert.status !== 'CANCELLED';
  const failed = !!cert && cert.paymentStatus === 'FAILED';
  const pending = !!cert && !ready && !failed;

  return (
    <main className="min-h-screen px-5 py-16" style={{ background: '#FAF6F0' }}>
      <div className="max-w-xl mx-auto bg-white rounded-2xl border border-[rgba(28,58,46,0.08)] shadow-sm p-8 text-center">
        {!cert && <p className="text-gray-600">{t.thanksNotFound}</p>}

        {pending && (
          <>
            <AutoRefresh />
            <h1 className="text-2xl font-bold text-[#1C3A2E]">{t.thanksPendingTitle}</h1>
            <p className="mt-3 text-gray-600">{t.thanksPendingText}</p>
          </>
        )}

        {failed && (
          <>
            <h1 className="text-2xl font-bold text-[#1C3A2E]">{t.thanksFailedTitle}</h1>
            <p className="mt-3 text-gray-600">{t.thanksFailedText}</p>
            <Link href="/gift" className="inline-block mt-6 px-6 py-3 rounded-xl font-bold text-white" style={{ background: '#D4A017' }}>{t.thanksBack}</Link>
          </>
        )}

        {ready && cert && (
          <>
            <p className="text-4xl">🎁</p>
            <h1 className="mt-2 text-2xl font-bold text-[#1C3A2E]">{t.thanksTitle}</h1>
            <p className="mt-3 text-gray-600">
              {cert.delivery === 'TO_RECIPIENT' && cert.recipientEmail && cert.deliverAt && !cert.recipientSentAt
                ? t.thanksScheduled.replace('{recipient}', cert.recipientEmail).replace('{date}', formatGiftDate(cert.deliverAt)).replace('{email}', cert.buyerEmail)
                : cert.delivery === 'TO_RECIPIENT' && cert.recipientEmail
                ? t.thanksSentRecipient.replace('{recipient}', cert.recipientEmail).replace('{email}', cert.buyerEmail)
                : t.thanksSentBuyer.replace('{email}', cert.buyerEmail)}
            </p>
            <p className="mt-4 font-semibold text-[#1C3A2E]">{cert.title}</p>

            {cert.kind !== 'CONSULTATIONS' ? (
              <div className="mt-5 rounded-xl border border-[#D4A017]/50 bg-[#FBF5E6] px-5 py-4">
                <p className="text-[11px] uppercase tracking-[0.2em] text-gray-500">{t.thanksCode}</p>
                <p className="mt-1 text-2xl font-bold tracking-wider text-[#1C3A2E]" data-gift-code>{cert.code}</p>
              </div>
            ) : (
              <p className="mt-4 text-sm text-gray-600">{t.thanksConsultations}</p>
            )}

            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <a href={`/api/gift/${cert.code}/pdf`} target="_blank" rel="noreferrer" className="px-6 py-3 rounded-xl font-bold text-white" style={{ background: '#D4A017' }}>
                {t.thanksPdf}
              </a>
              {cert.kind !== 'CONSULTATIONS' && (
                <Link href={`/gift/${cert.code}`} className="px-6 py-3 rounded-xl font-bold border border-[#1C3A2E] text-[#1C3A2E]">
                  {t.thanksActivate}
                </Link>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
