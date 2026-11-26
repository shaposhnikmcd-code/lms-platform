import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { checkRateLimit } from '@/lib/ratelimit';
import { buildGiftPdf, giftPdfFilename } from '@/lib/giftCertificates';
import { normalizeGiftCode } from '@/lib/giftCertificateRules';

/// GET /api/gift/<code>/pdf — PDF сертифіката. Доступ за кодом (його знає той, хто
/// купив або отримав сертифікат). Неоплачений і скасований сертифікат PDF не віддає.

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const rl = await checkRateLimit(req, 'certVerify');
  if (!rl.ok) return rl.response!;
  const { code: rawCode } = await params;
  const code = normalizeGiftCode(rawCode);
  const cert = code ? await prisma.giftCertificate.findUnique({ where: { code } }) : null;
  if (!cert || cert.paymentStatus !== 'PAID' || cert.status === 'CANCELLED' || cert.status === 'PENDING') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const pdf = await buildGiftPdf(cert);
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${giftPdfFilename(cert)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
