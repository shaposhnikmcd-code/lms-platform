import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { getGiftConsultationsOnSite } from '@/lib/giftCertificates';

/// Вхід на сторінку подарункових сертифікатів (/gift) — смужка під шапкою сторінок
/// «Курси» та «Консультації» і (поки увімкнено в адмінці сертифікатів) на головній.
/// `variant` обирає текст і те, що буде обрано на /gift.
/// Продаж сертифікатів на консультації вимкнено в адмінці (`giftConsultationsOnSite`) —
/// на /consultations смужки нема, а на головній текст лише про курси. Сторінки з нею
/// кешуються; перемикач в адмінці скидає їхній кеш.
export default async function GiftStrip({ variant }: { variant: 'courses' | 'consultations' | 'home' }) {
  const consultationsOnSite = variant === 'courses' ? false : await getGiftConsultationsOnSite();
  if (variant === 'consultations' && !consultationsOnSite) return null;
  const t = await getTranslations('GiftStrip');
  const href = variant === 'consultations' ? '/gift?kind=consultations' : '/gift';
  const textKey = variant === 'home' && !consultationsOnSite ? 'homeTextCourses' : `${variant}Text`;
  return (
    <div className={`px-4 sm:px-8 md:px-12 ${variant === 'home' ? 'py-8' : 'pt-6'}`} data-gift-strip>
      <Link
        href={href}
        prefetch={false}
        className="group mx-auto flex max-w-[860px] flex-col gap-3 rounded-2xl px-5 py-4 transition-shadow hover:shadow-[0_6px_22px_rgba(28,58,46,0.12)] sm:flex-row sm:items-center sm:justify-between"
        style={{ background: 'linear-gradient(135deg, #12281F 0%, #1C3A2E 100%)', border: '1px solid rgba(212,168,67,0.35)' }}
      >
        <span className="flex items-center gap-3.5">
          <span aria-hidden className="text-2xl leading-none">🎁</span>
          <span>
            <span className="block text-[15px] font-semibold" style={{ color: '#F5EBD6' }}>{t(`${variant}Title`)}</span>
            <span className="mt-0.5 block text-[13px] leading-snug" style={{ color: 'rgba(245,235,214,0.72)' }}>{t(textKey)}</span>
          </span>
        </span>
        <span
          className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-4 py-2 text-sm font-bold transition-transform group-hover:translate-x-0.5"
          style={{ background: '#D4A843', color: '#12281F' }}
        >
          {t('cta')} →
        </span>
      </Link>
    </div>
  );
}
