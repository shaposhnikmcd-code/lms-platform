import { setRequestLocale } from 'next-intl/server';
import type { Metadata } from 'next';
import prisma from '@/lib/prisma';
import { buildPageMetadata } from '@/lib/seo';
import { getTranslatedContent } from '@/lib/translate';
import { COURSES_CATALOG } from '@/lib/coursesCatalog';
import { getEffectiveCoursePrices } from '@/lib/coursePrice';
import { getGiftValidityMonths, getGiftConsultationPackages, getGiftConsultationsOnSite, courseTitle } from '@/lib/giftCertificates';
import { giftContent } from './_content/uk';
import { giftMaxDeliverDays } from '@/lib/giftCertificateRules';
import GiftPurchaseClient from './_components/GiftPurchaseClient';

const getContent = getTranslatedContent(giftContent, 'gift-page', {
  en: () => import('./_content/en').then((m) => m.default),
  pl: () => import('./_content/pl').then((m) => m.default),
});

// Ціни курсів і пакетів, строк дії, варіанти консультацій і перемикач їх продажу
// читаються з БД на кожен запит — зміна в адмінці діє одразу, без передеплою.
export const revalidate = 0;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const [c, consultationsOnSite] = await Promise.all([getContent(locale), getGiftConsultationsOnSite()]);
  return buildPageMetadata({
    locale,
    path: '/gift',
    title: c.metaTitle,
    description: consultationsOnSite ? c.metaDescription : c.noConsultations.metaDescription,
  });
}

export default async function GiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ course?: string; bundle?: string; kind?: string; count?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const sp = await searchParams;
  const content = await getContent(locale);
  const [prices, bundles, validityMonths, consultationPackages, consultationsOnSite] = await Promise.all([
    getEffectiveCoursePrices(),
    prisma.bundle.findMany({
      where: { published: true, suspendedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { slug: true, title: true, price: true, type: true, freeCount: true, courses: { select: { courseSlug: true, isFree: true } } },
    }),
    getGiftValidityMonths(),
    getGiftConsultationPackages(),
    getGiftConsultationsOnSite(),
  ]);

  const courses = COURSES_CATALOG.map((c) => ({ slug: c.slug, title: c.titleUk, price: prices.get(c.slug) ?? c.price, icon: c.icon }))
    .filter((c) => c.price > 0);
  const bundleOptions = bundles
    .filter((b) => b.price > 0)
    .map((b) => ({
      slug: b.slug,
      title: b.title,
      price: b.price,
      courses: b.courses.filter((c) => !(b.type === 'CHOICE_FREE' && c.isFree)).map((c) => courseTitle(c.courseSlug)),
      choiceCount: b.type === 'CHOICE_FREE' ? b.freeCount : 0,
    }));

  // Продаж консультацій вимкнено — `?kind=consultations` відкриває курси.
  const initialKind = sp.kind === 'consultations' && consultationsOnSite ? 'CONSULTATIONS' : sp.bundle ? 'BUNDLE' : 'COURSES';
  // Обраний варіант консультацій: `?count=N`, якщо такий є; інакше перший (найменший).
  const wantedCount = Number(sp.count);
  const initialConsultations = consultationPackages.find((p) => p.count === wantedCount)?.count ?? consultationPackages[0].count;

  return (
    <GiftPurchaseClient
      content={content}
      locale={locale}
      courses={courses}
      bundles={bundleOptions}
      validityMonths={validityMonths}
      maxDeliverDays={giftMaxDeliverDays(validityMonths)}
      consultationPackages={consultationPackages}
      consultationsOnSite={consultationsOnSite}
      initialConsultations={initialConsultations}
      initialKind={initialKind}
      initialCourse={sp.course && courses.some((c) => c.slug === sp.course) ? sp.course : null}
      initialBundle={sp.bundle && bundleOptions.some((b) => b.slug === sp.bundle) ? sp.bundle : null}
    />
  );
}
