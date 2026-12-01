import { orderItemsAdminLabel, isPlainConnectorOrder } from '@/lib/printOrderItems';
import prisma from '@/lib/prisma';
import { giftAdminLabel, GIFT_MANUAL_ORDER_PREFIX } from '@/lib/giftCertificateRules';
import PaymentsView, { type Row } from './_components/PaymentsView';
import { pluralModules } from '@/lib/yearlyProgramModules';

/// Ліміт на server-side fetch — щоб не тягнути багатотисячну історію в dashboard.
/// Show 500 latest — покриває ~місяць трафіку. Більше — через окремий search/archive view.
const MAX_ROWS = 500;

/// Стандартні цінники Конектора (для маркування знижкових покупок).
const CONNECTOR_STANDARD_PRICE = 1099;

export default async function AdminPayments() {
  const [payments, connectorOrders, courseOverrides, giftCertificates] = await Promise.all([
    prisma.payment.findMany({
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
      select: {
        id: true,
        createdAt: true,
        amount: true,
        status: true,
        orderReference: true,
        source: true,
        // Стан провіжинінгу — щоб «гроші є, доступу немає» було видно прямо в таблиці.
        enrollmentsCompletedAt: true,
        sendpulseSentAt: true,
        provisionError: true,
        // Платіж Річної за кілька модулів наперед — «Місячна на 3 модулі» у колонці «Вид».
        moduleCount: true,
        user: { select: { name: true, email: true, role: true } },
        course: { select: { id: true, slug: true, title: true, price: true } },
        bundle: { select: { id: true, title: true, price: true } },
        yearlyProgramSubscription: { select: { plan: true, autoRenew: true, telegramUsername: true, phone: true } },
      },
    }),
    prisma.connectorOrder.findMany({
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
      select: {
        id: true,
        createdAt: true,
        fullName: true,
        email: true,
        phone: true,
        amount: true,
        paymentStatus: true,
        orderReference: true,
        source: true,
        paidNotifiedAt: true,
        items: { select: { productId: true, title: true, quantity: true } },
      },
    }),
    prisma.coursePriceOverride.findMany({ select: { slug: true, price: true } }),
    // Подарункові сертифікати: гроші живуть у GiftCertificate (рядка Payment немає).
    // Видані адміном вручну (`gift-manual_…`) — не продаж, у «Платежах» їх нема.
    prisma.giftCertificate.findMany({
      where: { NOT: { orderReference: { startsWith: GIFT_MANUAL_ORDER_PREFIX } } },
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
      select: {
        id: true, createdAt: true, code: true, kind: true, title: true, consultationsCount: true, amount: true, basePrice: true,
        paymentStatus: true, status: true, orderReference: true, buyerName: true, buyerEmail: true,
        buyerPhone: true, provisionedAt: true, provisionError: true, adminNote: true,
      },
    }),
  ]);

  const overrideBySlug = new Map<string, number | null>();
  for (const o of courseOverrides) overrideBySlug.set(o.slug, o.price);

  // Базова ціна для маркування знижкових платежів.
  // Тестові 1-2₴ адміна/менеджера НЕ маркуємо як discount (це не помилка).
  function computeBasePrice(
    p: typeof payments[number],
  ): number | null {
    if (p.user?.role === 'ADMIN' || p.user?.role === 'MANAGER') return null;
    if (p.amount <= 2) return null;
    if (p.bundle) return p.bundle.price;
    if (p.course) {
      const slugKey = p.course.slug ?? p.course.id;
      const overridePrice = overrideBySlug.get(slugKey);
      return overridePrice ?? p.course.price;
    }
    return null;
  }

  /// Стан видачі доступів для course/bundle платежу.
  ///   ok      — enrollment-и створені І SendPulse-подія надіслана;
  ///   error   — є `provisionError` (у т.ч. AMOUNT_MISMATCH — доступ заблоковано свідомо);
  ///   pending — оплачено, але один із двох кроків ще не завершився (recon-cron добере).
  /// Для неоплачених платежів стан не показуємо взагалі — там нічого видавати.
  function computeProvisioning(p: typeof payments[number]): {
    state: Row['provisioning'];
    note: string | null;
  } {
    if (p.status !== 'PAID') return { state: null, note: null };
    if (p.provisionError) {
      return { state: 'error', note: p.provisionError.slice(0, 400) };
    }
    if (p.enrollmentsCompletedAt && p.sendpulseSentAt) {
      return { state: 'ok', note: null };
    }
    const missing = [
      p.enrollmentsCompletedAt ? null : 'доступ у LMS',
      p.sendpulseSentAt ? null : 'подія в SendPulse',
    ].filter(Boolean).join(', ');
    return { state: 'pending', note: `Ще не завершено: ${missing}` };
  }

  const courseRows: Row[] = payments.map((p) => {
    // Пріоритет визначення source: yearly (по yearlyProgramSubscription) > bundle > course.
    if (p.yearlyProgramSubscription) {
      const { plan, autoRenew, telegramUsername, phone } = p.yearlyProgramSubscription;
      const productLabel =
        plan === 'YEARLY'
          ? 'Річна підписка'
          // Оплата кількох модулів наперед — завжди разова (автоплатіж = 1 модуль), тож
          // кількість важливіша за поточний прапорець підписки.
          : p.moduleCount > 1
            ? `Місячна на ${p.moduleCount} ${pluralModules(p.moduleCount)}`
            : autoRenew
              ? 'Місячна Автоплатіж'
              : 'Місячна на 1 міс.';
      return {
        id: `pay_${p.id}`,
        source: 'yearly' as const,
        saleSource: p.source,
        createdAt: p.createdAt.toISOString(),
        clientName: p.user?.name || '—',
        clientEmail: p.user?.email || '',
        clientPhone: phone || null,
        clientTelegram: telegramUsername || null,
        productLabel,
        amount: p.amount,
        basePrice: null,
        status: p.status,
        orderReference: p.orderReference,
        // Річна не йде через provisionPayment (свій флоу відкриття доступу на запуску) —
        // колонку для неї не заповнюємо, щоб не показувати вічний ⏳.
        provisioning: null,
        provisionNote: null,
      };
    }
    const provisioning = computeProvisioning(p);
    return {
      id: `pay_${p.id}`,
      source: p.bundle ? 'bundle' as const : 'course' as const,
      saleSource: p.source,
      createdAt: p.createdAt.toISOString(),
      clientName: p.user?.name || '—',
      clientEmail: p.user?.email || '',
      productLabel: p.bundle?.title || p.course?.title || '—',
      amount: p.amount,
      basePrice: computeBasePrice(p),
      status: p.status,
      orderReference: p.orderReference,
      provisioning: provisioning.state,
      provisionNote: provisioning.note,
    };
  });

  const connectorRows: Row[] = connectorOrders.map((o) => ({
    id: `conn_${o.id}`,
    source: 'connector',
    saleSource: o.source,
    createdAt: o.createdAt.toISOString(),
    clientName: o.fullName,
    clientEmail: o.email,
    clientPhone: o.phone || null,
    productLabel: orderItemsAdminLabel(o.items),
    amount: o.amount,
    // Еталон для позначки «зі знижкою» має сенс лише для звичайного «1 × гра»:
    // у замовленні з кількома позиціями чи з наліпками сума інша не через промокод.
    basePrice: o.amount > 2 && isPlainConnectorOrder(o.items) ? CONNECTOR_STANDARD_PRICE : null,
    status: o.paymentStatus,
    orderReference: o.orderReference,
    // Конектор — фізичний товар, доступів не видає. Замість цього стежимо, чи менеджерам
    // пішла нотифікація про оплату (recon-cron добирає ті, де вона не дійшла).
    provisioning: o.paymentStatus === 'PAID' ? (o.paidNotifiedAt ? 'ok' : 'pending') : null,
    provisionNote:
      o.paymentStatus === 'PAID' && !o.paidNotifiedAt
        ? 'Менеджерам ще не пішла нотифікація про оплату'
        : null,
  }));

  const giftRows: Row[] = giftCertificates.map((g) => {
    // «Доступ» для сертифіката має сенс лише після активації (тоді видаються курси) і коли
    // оплату зафіксовано, а сертифікат затримано через розбіжність суми.
    let provisioning: Row['provisioning'] = null;
    let provisionNote: string | null = null;
    if (g.paymentStatus === 'PAID' && g.status === 'PENDING') {
      provisioning = 'error';
      provisionNote = g.adminNote || 'Оплату зафіксовано, сертифікат не активовано';
    } else if (g.paymentStatus === 'PAID' && g.status === 'REDEEMED' && g.kind !== 'CONSULTATIONS') {
      provisioning = g.provisionedAt ? 'ok' : g.provisionError ? 'error' : 'pending';
      provisionNote = g.provisionedAt ? null : g.provisionError?.slice(0, 400) || 'Доступ за сертифікатом ще видається';
    }
    return {
      id: `gift_${g.id}`,
      source: 'gift' as const,
      saleSource: 'UIMP' as const,
      createdAt: g.createdAt.toISOString(),
      clientName: g.buyerName,
      clientEmail: g.buyerEmail,
      clientPhone: g.buyerPhone || null,
      productLabel: giftAdminLabel(g),
      amount: g.amount,
      // Тестовий 1 ₴ адміна знижкою не позначаємо (як і в курсів).
      basePrice: g.amount > 2 ? g.basePrice : null,
      status: g.paymentStatus,
      orderReference: g.orderReference,
      giftCode: g.code,
      provisioning,
      provisionNote,
    };
  });

  const rows: Row[] = [...courseRows, ...connectorRows, ...giftRows].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  return <PaymentsView rows={rows} />;
}
