import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/ratelimit';
import { loadPublicGift, redeemGiftCertificate, courseTitle } from '@/lib/giftCertificates';
import { normalizeGiftCode, GIFT_NAME_MAX } from '@/lib/giftCertificateRules';

/// GET  /api/gift/<code> — перевірка справжності: стан сертифіката і що в ньому.
///      Пошту покупця й отримувача НЕ віддаємо — код може потрапити до сторонньої людини.
/// POST /api/gift/<code> — активація: `{ email, name?, freeSlugs?, confirmOwned? }`.
///      Доступ отримує вказана пошта (Enrollment + подія SendPulse).

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const rl = await checkRateLimit(req, 'certVerify');
  if (!rl.ok) return rl.response!;
  const { code } = await params;
  const gift = await loadPublicGift(code);
  if (!gift) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json({ gift });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const rl = await checkRateLimit(req, 'giftCheck');
    if (!rl.ok) return rl.response!;
    const { code: rawCode } = await params;
    const code = normalizeGiftCode(rawCode);
    if (!code) return NextResponse.json({ error: 'not_found', message: 'Сертифікат із таким кодом не знайдено' }, { status: 404 });

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return NextResponse.json({ error: 'invalid_email', message: 'Вкажіть пошту, на яку відкрити доступ' }, { status: 400 });
    }
    const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, GIFT_NAME_MAX) : '';
    const freeSlugs = Array.isArray(body.freeSlugs) ? body.freeSlugs.filter((s): s is string => typeof s === 'string').slice(0, 20) : [];

    const result = await redeemGiftCertificate({
      code,
      email,
      name: name || null,
      freeSlugs,
      confirmOwned: body.confirmOwned === true,
    });
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : 409;
      return NextResponse.json(
        { error: result.code, message: result.message, owned: (result.owned ?? []).map(courseTitle) },
        { status },
      );
    }
    return NextResponse.json({
      success: true,
      email: result.certificate.redeemedEmail,
      courses: result.slugs.map(courseTitle),
      alreadyOwned: result.alreadyOwned.map(courseTitle),
    });
  } catch (e) {
    console.error('❌ [gift] redeem failed:', e);
    return NextResponse.json({ error: 'server', message: 'Помилка сервера. Спробуйте ще раз або напишіть нам: edu@uimp.com.ua' }, { status: 500 });
  }
}
