import GiftCertificatesView from './_components/GiftCertificatesView';

export const dynamic = 'force-dynamic';

export default async function AdminGiftCertificatesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  // `?q=<код>` — перехід із рядка сертифіката в «Платежах»: одразу показує цей сертифікат.
  const { q } = await searchParams;
  return <GiftCertificatesView initialSearch={typeof q === 'string' ? q.slice(0, 80) : ''} />;
}
