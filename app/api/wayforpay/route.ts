import { GIFT_ORDER_PREFIX } from '@/lib/giftCertificateRules';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { buildBundleSlugsSnapshot, type BundleSlugsSnapshot } from '@/lib/paymentProvisioning';
import { isYearlyProgramOrderRef, YEARLY_PROGRAM_CONFIG } from '@/lib/yearlyProgramConfig';
import { buildRegularPurchaseFlags, getWayforpayCreds } from '@/lib/wayforpay';
import { applyPromoServerSide, resolveServerPricing } from '@/lib/paymentPricing';
import { claimPromoUse, releasePromoUse } from '@/lib/promoUsage';
import { checkRateLimit } from '@/lib/ratelimit';
import {
  cohortModuleCount,
  cohortModuleStart,
  cohortSlotIndex,
  lastAutopayChargeDate,
  maxAutopayChargeCount,
  maxPrepayModules,
  monthlySchedule,
  paymentModuleCount,
  purchaseAnchorSlot,
  type MonthlySchedule,
} from '@/lib/yearlyProgramAccess';
import { removeSubscriptionAutopay, recordAutopayRemoveOutcome } from '@/lib/yearlyProgramAutopay';
import { resolveSellableCohort } from '@/lib/yearlyProgramCohort';
import { getYearlyProgramSettings } from '@/lib/yearlyProgramSettings';
import { isBlockedByClosedRegistration } from '@/lib/yearlyProgramSalesGate';
import { verifyInvite, type InvitePayload } from '@/lib/yearlyProgramInvite';
import { RENEW_COOKIE_NAME, verifyRenewToken, type RenewPayload } from '@/lib/yearlyProgramRenew';
import { pickPaymentUser } from '@/lib/paymentUserPick';
import { autopayAllowsManualTopUp, resubscribeAllowedAfterRemove } from '@/lib/yearlyProgramRenewState';
import { isValidCountryCode } from '@/lib/countries';
import { parseTelegramUsername } from '@/lib/telegramUsername';
import { recordInviteFailure } from '@/lib/yearlyProgramTelegram';

/// Текст, який пишемо в `YearlyProgramSubscription.telegramInviteError`, коли людина
/// оформила Річну без валідного Telegram username. Константа — щоб при повторній
/// покупці з коректним username можна було впізнати й прибрати саме НАШУ помітку,
/// не затерши справжню помилку Bot API.
const MISSING_TELEGRAM_USERNAME_ERROR = 'Telegram username не вказано або невалідний';

/// `orderReference` приходить з браузера і стає UNIQUE-ключем `Payment`. Це означає, що
/// ним можна ЗАЙНЯТИ чужий простір імен: створити PENDING-платіж з ref-ом
/// `tetyana:1001` — і коли з сайту Тетяни реально прийде продаж №1001, його
/// `payment.create` впаде на UNIQUE (P2002) назавжди, бо номер замовлення там не
/// перегенеровується. Те саме з ручними платежами адмінки (`manual-…`).
///
/// Тому простори імен, які веде НЕ цей роут, тут заборонені:
///   `<джерело>:…`   — зовнішні продажі (`/api/external-sales`);
///   `manual-`/`manual_` — ручні платежі Річної (адмінка);
///   `yearly-program…` без валідного суфікса — сміття в просторі Річної (валідні форми
///   `yearly-program_…` і `yearly-program-monthly_…` проходять як звичайні продукти).
/// `connector_` не в списку свідомо: цей роут по такому ref-у взагалі не пише Payment,
/// а ціну бере з наявного `ConnectorOrder` (немає замовлення → 400 вище).
function isReservedOrderReference(ref: string): boolean {
  const lower = ref.trim().toLowerCase();
  if (/^[a-z0-9_-]+:/.test(lower)) return true;
  if (lower.startsWith('manual-') || lower.startsWith('manual_')) return true;
  if (lower.startsWith(YEARLY_PROGRAM_CONFIG.yearlyOrderPrefix) && !isYearlyProgramOrderRef(ref)) return true;
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const rl = await checkRateLimit(req, 'payment');
    if (!rl.ok) return rl.response!;

    const { orderReference, clientEmail, clientName, clientPhone, courseId, promoCode: rawPromoCode, selectedFreeSlugs, recurring, invite, country, telegramUsername, modules } = await req.json();

    // Скільки модулів Річної оплачується цим платежем (оплата наперед за персональним
    // посиланням). Браузер присилає ЛИШЕ кількість — суму рахує сервер нижче, а межі
    // («не більше, ніж лишилось у наборі») звіряються з сіткою підписки. Відсутнє поле = 1.
    const modulesRequested = modules === undefined || modules === null ? 1 : modules;
    if (!Number.isInteger(modulesRequested) || modulesRequested < 1 || modulesRequested > YEARLY_PROGRAM_CONFIG.totalMonthlyPayments) {
      return NextResponse.json({ error: 'Некоректна кількість модулів', code: 'invalid_modules' }, { status: 400 });
    }
    // Кілька модулів — лише разовою оплатою: автоплатіж = 1 модуль зараз, решта
    // списується сама в день старту кожного модуля. Разом вони дали б подвійну оплату.
    if (modulesRequested > 1 && recurring !== false) {
      return NextResponse.json({
        error: 'Автоплатіж оплачує один модуль зараз — кілька модулів наперед можна оплатити лише разовим платежем.',
        code: 'modules_with_autopay',
      }, { status: 400 });
    }
    // Промокод на кілька модулів не діє (знижки за кілька модулів немає — рішення
    // продукту): інакше одне використання коду різало б ціну N модулів.
    const promoCode = modulesRequested > 1 ? undefined : rawPromoCode;

    if (typeof orderReference !== 'string' || !orderReference) {
      return NextResponse.json({ error: 'Missing orderReference' }, { status: 400 });
    }
    if (orderReference.length > 200) {
      return NextResponse.json({ error: 'Invalid orderReference' }, { status: 400 });
    }
    if (isReservedOrderReference(orderReference)) {
      console.warn('⛔ Спроба зайняти зарезервований orderReference:', orderReference);
      return NextResponse.json(
        { error: 'Некоректний номер замовлення. Оновіть сторінку і спробуйте ще раз.', code: 'reserved_order_reference' },
        { status: 400 },
      );
    }

    // Manual-add invite: менеджер заздалегідь згенерував signed token із email/plan/cohortId.
    // Якщо token валідний — email, cohortId і (коли задані) план та тип оплати мають
    // збігатися з тим, що прислав браузер: інакше 400. Тобто підписані менеджером умови
    // не підміниш з боку клієнта. Підписка створюється з manuallyAddedAt + прив'язується
    // до cohort-у з token-у замість поточного `isCurrent`.
    let invitePayload: InvitePayload | null = null;
    if (typeof invite === 'string' && invite.length > 0) {
      invitePayload = verifyInvite(invite);
      if (!invitePayload) {
        return NextResponse.json({ error: 'Invite-посилання недійсне або застаріло' }, { status: 400 });
      }
      // Email з body має співпадати з email у token-і — захист від підміни на стороні браузера.
      if (typeof clientEmail === 'string' && clientEmail.trim().toLowerCase() !== invitePayload.email) {
        return NextResponse.json({ error: 'Email не співпадає з invite-посиланням' }, { status: 400 });
      }
      // План визначається префіксом orderReference (yearly-program_ / yearly-program-monthly_),
      // а він приходить з браузера. Без цієї звірки invite на MONTHLY можна було відправити
      // з річним orderReference — інша ціна, інший графік доступу.
      if (invitePayload.plan) {
        const orderKind = isYearlyProgramOrderRef(orderReference);
        const orderPlan = orderKind === 'yearly' ? 'YEARLY' : orderKind === 'monthly' ? 'MONTHLY' : null;
        if (orderPlan !== invitePayload.plan) {
          return NextResponse.json({ error: 'План оплати не співпадає з invite-посиланням' }, { status: 400 });
        }
      }
      // Те саме для «разова / автосписання»: нижче autoRenew рахується саме з `recurring`.
      if (invitePayload.autoRenew !== null && invitePayload.autoRenew !== undefined) {
        if ((recurring === true) !== invitePayload.autoRenew) {
          return NextResponse.json({ error: 'Тип оплати (автосписання) не співпадає з invite-посиланням' }, { status: 400 });
        }
      }
    }

    const creds = getWayforpayCreds();
    const merchantLogin = creds.merchantAccount;
    const secretKey = creds.secretKey;
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    const proto = req.headers.get('x-forwarded-proto') || (host?.includes('localhost') ? 'http' : 'https');
    const domain = host ? `${proto}://${host}` : (process.env.NEXTAUTH_URL || 'http://localhost:3000');
    const merchantDomain = creds.merchantDomainName;

    /// «Замовлення з готовою сумою»: Конектор/«Поліграфія» (`ConnectorOrder`) і подарункові
    /// сертифікати (`GiftCertificate`). Для них цей роут НЕ створює користувача й Payment,
    /// не застосовує промокод і не перебиває суму адмін-тестом — усе це вже зроблено там,
    /// де замовлення створювалось, і зашито в його `amount`.
    const isConnector =
      orderReference.startsWith('connector_') || orderReference.startsWith(GIFT_ORDER_PREFIX);
    const yearlyKind = isYearlyProgramOrderRef(orderReference);

    // Renew-посилання «Оплатити наступний модуль». Токен приходить httpOnly-cookie, яку
    // поставив `/yearly-program/renew/<token>` — не з body: у body його міг би підставити
    // хто завгодно, а в URL сторінки він світився б у GA й ISR-кеші.
    //
    // Повноважень токен не дає ЖОДНИХ. Він лише каже, чию підписку людина продовжує, щоб
    // ми звірили її з тим, що вирішив звичайний флоу реюзу, і записали подію. Усі гварди
    // місячної покупки (`monthly_autopay_active`, `monthly_fully_paid`,
    // `monthly_schedule_debt`, `no_current_cohort`) нижче працюють так само, як без нього.
    //
    // Cookie живе годину і не зникає після оплати, тож наступна покупка з тієї ж вкладки
    // може її захопити. Тому будь-яка невідповідність — інший продукт, інший email,
    // обраний автоплатіж, паралельний invite — просто ІГНОРУЄ cookie і йде звичайним
    // шляхом. Помилку тут повертати не можна: людина нічого не порушила, вона просто
    // купує щось інше.
    let renewPayload: RenewPayload | null = null;
    /// Підписка, яку ця покупка ПРОДОВЖУЄ: названа персональним посиланням або знайдена
    /// за email як чинна помісячна в незавершеному наборі (запасний вхід з лендінгу).
    /// Пиниться у реюзі нижче — інакше гроші пішли б у найсвіжішу підписку того ж email
    /// (абандонований PENDING іншого набору), а не в ту, за яку людина прийшла платити.
    let topUpSubscriptionId: string | null = null;
    /// Cookie виявилась непридатною (підписка змінилась, набір завершився) — гасимо її
    /// у відповіді. Інакше вона живе годину, і людина, яка після невдалого поновлення
    /// просто купує новий набір з тим самим email, тягне мертвий токен у кожну спробу.
    let dropRenewCookie = false;
    /// Гасить мертву cookie на відповіді, яка йде людині далі своїм шляхом (успішний
    /// payload для WFP або відмова через відсутній набір). Решта guard-ів лишає її
    /// доживати годину — безпечно: renew-гілка перевіряє токен наново на кожному запиті
    /// й ігнорує його, тож повторної відмови через посилання вже не буде.
    const withRenewCookieCleanup = (res: NextResponse) => {
      if (dropRenewCookie) res.cookies.delete(RENEW_COOKIE_NAME);
      return res;
    };
    if (yearlyKind === 'monthly' && !invitePayload) {
      const cookieToken = req.cookies.get(RENEW_COOKIE_NAME)?.value;
      const payload = cookieToken ? verifyRenewToken(cookieToken) : null;
      const emailMatches = typeof clientEmail === 'string'
        && clientEmail.trim().toLowerCase() === payload?.email;
      if (payload && emailMatches) {
        // `recurring === false` — не формальність. Регулярні прапори для WFP чіпляються
        // наприкінці роуту за умовою `recurring !== false`, тож на запиті без цього поля
        // підписка лишилась би разовою (`autoRenew=false`), а у WayForPay народилось би
        // живе правило щомісячного списання: гроші йшли б за графіком, якого людина не
        // обирала й не бачила. Здогадуватись за неї тут не можна — вимагаємо явного «ні».
        //
        // `recurring === true` — студент свідомо поставив у панелі поновлення галочку
        // «Підключити автоплатіж»: 1 модуль зараз, далі списання в день старту кожного
        // наступного модуля. Це та сама підписка, тож посилання пінить її так само, як
        // разову доплату. Інакше набір брався б з `resolveSellableCohort`, і після появи
        // набору 2027 студент 2026 отримав би нову підписку замість автоплатежу на своїй.
        if (recurring === false || recurring === true) {
          renewPayload = payload;
        } else {
          return NextResponse.json({
            error: 'Не вказано тип оплати. Оновіть сторінку й натисніть «Оплатити модуль» ще раз.',
            code: 'renew_recurring_unset',
          }, { status: 400 });
        }
      }
    }
    // Кілька модулів продаються ТІЛЬКИ за живим персональним посиланням: лише воно
    // називає конкретну підписку, сітку якої ми звіряємо нижче. Без нього «3 модулі»
    // могли б стати новим продажем на 3 × ціну.
    if (modulesRequested > 1 && !renewPayload) {
      return NextResponse.json({
        error: 'Оплатити кілька модулів можна лише за персональним посиланням. Відкрийте посилання з листа ще раз або напишіть менеджеру: edu@uimp.com.ua',
        code: 'modules_need_renew_link',
      }, { status: 409 });
    }

    // Серверний price lookup — НЕ довіряємо клієнту. Якщо resolveServerPricing повернув null —
    // орder невідомий (неіснуючий bundle/course, не зареєстрований connector order, etc.).
    const resolved = await resolveServerPricing({
      orderReference,
      courseId: typeof courseId === 'string' ? courseId : undefined,
    });
    if (!resolved) {
      return NextResponse.json({ error: 'Unknown product' }, { status: 400 });
    }

    // Промо — теж на сервері. Якщо невалідний — ігноруємо, працюємо з basePrice.
    // courseId для промо — для course/bundle це courseId з body. Для yearly-program —
    // спеціальний slug, проти якого може бути створено PromoCode (наприклад monthlyPromoCode).
    const promoCourseKey = yearlyKind
      ? (yearlyKind === 'monthly' ? YEARLY_PROGRAM_CONFIG.monthlyOrderPrefix : YEARLY_PROGRAM_CONFIG.yearlyOrderPrefix)
      : (typeof courseId === 'string' ? courseId : null);
    // Конектор СВІДОМО без промо на цьому роуті: у гри власна промо-система в
    // `/api/connector` (CategoryPromoOverride category='connector'), яка вже врахована
    // в `ConnectorOrder.amount`. Загальний `PromoCode` з `courseId=null` тут проходив
    // повз усі перевірки і різав суму ще раз — при тому що товар (і сума в замовленні
    // менеджера) лишались повними.
    const { finalPrice: promoFinalPrice, promoId } = await applyPromoServerSide({
      promoCode: !isConnector && typeof promoCode === 'string' ? promoCode : undefined,
      courseId: promoCourseKey,
      basePrice: resolved.basePrice,
      orderReference,
    });

    // Admin/Manager test: дозволяємо символічну ціну 1/2 ₴ для перевірки callback-флоу.
    // Роль перевіряється через session, клієнт не може підробити.
    const session = await getServerSession(authOptions);
    const sessionRole = (session?.user as { role?: string } | undefined)?.role;
    const isAdmin = sessionRole === 'ADMIN' || sessionRole === 'MANAGER';
    const adminTestPrice = yearlyKind === 'yearly' ? 2 : 1;
    /// НЕ const: якщо лічильник промокоду не вдасться зайняти (ліміт вичерпали
    /// паралельні покупці), ціна нижче перераховується без знижки.
    ///
    /// Кілька модулів: ціна одного модуля × N. Для ADMIN/MANAGER тестова ціна масштабується
    /// так само — 1 ₴ × N, щоб callback і адмінка бачили «N модулів» на символічній сумі.
    ///
    /// Конектор/«Поліграфія»: сума вже порахована в `ConnectorOrder.amount` (включно з
    /// адмін-тестом 1 ₴ × кількість у `/api/connector`). Тут її НЕ перебиваємо на 1 ₴:
    /// інакше WFP списав би 1 ₴ за замовлення на 4 одиниці, і callback підняв би
    /// «розбіжність суми».
    let finalAmount = (isAdmin && !isConnector ? adminTestPrice : promoFinalPrice) * modulesRequested;
    /// `PromoCode.id`, використання якого ми реально зайняли під цей платіж. Пишеться
    /// у `Payment.promoCodeId`, щоб Declined/Expired міг повернути його в ліміт.
    let claimedPromoId: string | null = null;

    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 });
    }

    let bundleId: string | null = resolved.bundleId;
    let paymentCourseId: string | null = resolved.paymentCourseId;
    const productName: string = resolved.productName;
    const productCount: number = resolved.productCount;
    /// Поточний cohort Річної програми. Якщо менеджер ще не створив cohort — null
    /// (підписка створюється без cohort, регулярка йде по legacy-логіці = 9 платежів від покупки).
    let currentCohortId: string | null = null;
    /// Дати поточного набору — потрібні і для guard-ів, і для WFP-графіка нижче.
    let currentCohortDates: { startDate: Date; endDate: Date } | null = null;
    /// Скільки місячних платежів підписка вже має (PAID). Реюз існуючої підписки означає,
    /// що майбутніх автосписань має бути менше — інакше upgrade разова→автоплатіж програмує
    /// зайві списання поверх уже сплачених місяців.
    let monthlyPaidCount = 0;
    /// Скільки ВСЬОГО списань (Purchase + регулярні) має бути в цій покупці:
    /// min(лишок за програмою, слотів до кінця набору). null — не рахували (не MONTHLY).
    /// `<= 1` означає «цей платіж останній» → регулярку не створюємо взагалі.
    let autopayTotalPayments: number | null = null;
    /// Стан сітки модулів набору для вже наявної MONTHLY-підписки (null — cohort-у нема
    /// або підписка нова). Рахується один раз і живить і guard-и, і якір WFP.
    let monthlySched: MonthlySchedule | null = null;
    /// Якір графіка — початок МОДУЛЯ, який покриває цей платіж. Спільний для DB-рішення
    /// й WFP-флагів: від нього WFP рахує dateNext = перший день наступного модуля.
    let autopayAnchor: Date | null = null;
    /// Індекс того модуля (0-based) — потрібен для кількості списань і dateEnd.
    let autopayAnchorSlot: number | null = null;

    // Для курсів/пакетів/yearly — створюємо/знаходимо користувача і Payment
    if (!isConnector) {
      if (!clientEmail || typeof clientEmail !== 'string') {
        return NextResponse.json({ error: 'Email is required' }, { status: 400 });
      }
      /// Defense-in-depth: формат email перевіряємо і на сервері.
      /// Клієнт уже валідовано у CoursePurchaseDialog, але `/api/wayforpay`
      /// доступний прямим POST, тому без серверного гарду «римо» проходить у БД.
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail.trim())) {
        return NextResponse.json({ error: 'Невалідний email' }, { status: 400 });
      }
      /// Нормалізація ДО пошуку/створення юзера: без неї "Ihor@..." і "ihor@..."
      /// давали два різні акаунти, і платежі однієї людини розпорошувались.
      const normalizedEmail = clientEmail.trim().toLowerCase();
      /// Phone: ми приймаємо вже нормалізований номер з prefix (`+380...`). Перевіряємо
      /// тільки що містить розумну кількість цифр (E.164 range 7-15) — детальніша перевірка
      /// на стороні клієнта (per country maxDigits) у CoursePurchaseDialog.
      if (typeof clientPhone === 'string' && clientPhone.trim()) {
        const phoneDigits = clientPhone.replace(/\D/g, '');
        if (phoneDigits.length < 7 || phoneDigits.length > 15) {
          return NextResponse.json({ error: 'Невалідний номер телефону' }, { status: 400 });
        }
      }

      // Знайти активного (НЕ soft-deleted) юзера за email, або створити нового з
      // ім'ям з форми WFP. Soft-deleted користувачі свідомо ігноруються — їх дані
      // (name/email) не повинні потрапляти в нові замовлення та аналітику.
      // Якщо email вже зайнятий soft-deleted юзером — звільняємо слот, перейменувавши
      // його email у `deleted_{timestamp}_{original}`, щоб створити свіжий запис.
      const trimmedName = typeof clientName === 'string' ? clientName.trim() : '';

      // Під однією поштою в різному регістрі можуть жити кілька акаунтів (історичні дублі,
      // базу свідомо не мерджимо). `findFirst` без сортування брав будь-який — і доплата за
      // персональним посиланням звірялась із підписками чужого акаунта → 409 renew_link_stale.
      // Тому: за renew-токеном платник — власник названої підписки; інакше детермінований
      // вибір `pickPaymentUser` (жива Річна → не архівна Річна → найновіший).
      const sameEmailUsers = await prisma.user.findMany({
        where: { email: { equals: normalizedEmail, mode: 'insensitive' }, deletedAt: null },
        include: { yearlyProgramSubscriptions: { select: { status: true } } },
      });
      let preferredUserId: string | null = null;
      if (renewPayload && sameEmailUsers.length > 1) {
        const renewOwner = await prisma.yearlyProgramSubscription.findUnique({
          where: { id: renewPayload.subscriptionId },
          select: { userId: true },
        });
        preferredUserId = renewOwner?.userId ?? null;
      }
      const picked = pickPaymentUser(
        sameEmailUsers.map((u) => ({
          ...u,
          yearlyStatuses: u.yearlyProgramSubscriptions.map((s) => s.status as string),
        })),
        preferredUserId,
      );
      let user = picked
        ? await prisma.user.findUniqueOrThrow({ where: { id: picked.id } })
        : null;

      if (user) {
        if (trimmedName && trimmedName !== user.name) {
          user = await prisma.user.update({
            where: { id: user.id },
            data: { name: trimmedName },
          });
        }
      } else {
        const zombie = await prisma.user.findFirst({
          where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
        });
        if (zombie && zombie.deletedAt) {
          await prisma.user.update({
            where: { id: zombie.id },
            data: { email: `deleted_${Date.now()}_${zombie.email}` },
          });
        }
        user = await prisma.user.create({
          data: { email: normalizedEmail, name: trimmedName },
        });
      }

      // Duplicate-purchase guard для індивідуального курсу: якщо юзер уже має Enrollment
      // на цей курс — блокуємо повторну оплату на етапі форми (до WFP-редіректу).
      // Для пакетів і Річної цей блок не застосовується — пакети валідуємо нижче,
      // Річна має власну логіку cross-plan blocks вище.
      if (paymentCourseId && !bundleId && !yearlyKind) {
        const existingEnrollment = await prisma.enrollment.findUnique({
          where: { userId_courseId: { userId: user.id, courseId: paymentCourseId } },
          select: { id: true },
        });
        if (existingEnrollment) {
          return NextResponse.json(
            {
              error: 'У вас уже є цей курс — доступ до нього відкритий на платформі SendPulse. Якщо не можете увійти або потрібна допомога — напишіть на edu@uimp.com.ua',
              code: 'course_already_purchased',
            },
            { status: 409 },
          );
        }
      }

      // Для bundle — валідація вибору безкоштовних (CHOICE_FREE) + обчислення finalFreeSlugs
      let finalFreeSlugs: string[] = [];
      /// Склад пакета, зафіксований ЗАРАЗ. Провіжинінг після callback-у бере курси звідси,
      /// а не з живого bundle — правка складу між оплатою і callback-ом не з'їдає доступ.
      let bundleSnapshot: BundleSlugsSnapshot | null = null;
      if (bundleId) {
        const bundle = await prisma.bundle.findUnique({
          where: { id: bundleId },
          include: { courses: true },
        });
        if (bundle) {
          paymentCourseId = null;
          const fixedFree = bundle.courses.filter((c) => c.isFree).map((c) => c.courseSlug);
          const choicePool = fixedFree;

          if (bundle.type === 'FIXED_FREE') {
            finalFreeSlugs = fixedFree;
          } else if (bundle.type === 'CHOICE_FREE') {
            const incoming: string[] = Array.isArray(selectedFreeSlugs) ? selectedFreeSlugs : [];
            const unique = [...new Set(incoming)];
            if (unique.length !== bundle.freeCount) {
              return NextResponse.json(
                { error: `Оберіть рівно ${bundle.freeCount} безкоштовних курсів` },
                { status: 400 },
              );
            }
            if (unique.some((s) => !choicePool.includes(s))) {
              return NextResponse.json(
                { error: 'Один з обраних курсів не входить до пулу пакету' },
                { status: 400 },
              );
            }
            finalFreeSlugs = unique;
          }
          bundleSnapshot = buildBundleSlugsSnapshot(bundle.courses, finalFreeSlugs);
        }
      }

      // Для річної програми — знаходимо/створюємо підписку і лінкуємо Payment
      let yearlyProgramSubscriptionId: string | null = null;
      // Парсимо нові yearly-only поля з форми. Невалідні значення відкидаємо тихо
      // (форма вже валідовано на клієнті — це другий захист, не reject цілої оплати).
      const parsedCountry = yearlyKind && isValidCountryCode(country) ? country : null;
      const parsedTelegram = yearlyKind ? parseTelegramUsername(telegramUsername) : null;
      const normalizedTelegramUsername = parsedTelegram?.ok ? parsedTelegram.normalized : null;
      /// Без валідного username бот не зможе додати людину в канал — фіксуємо це одразу
      /// в `telegramInviteError`, щоб підписка потрапила у вкладку «Помилки» адмінки, а не
      /// виявилась «тихо без Telegram» аж на запуску.
      const telegramInviteError = yearlyKind && parsedTelegram && !parsedTelegram.ok
        ? MISSING_TELEGRAM_USERNAME_ERROR
        : null;
      const normalizedPhone = yearlyKind && typeof clientPhone === 'string' && clientPhone.trim() ? clientPhone.trim() : null;
      if (yearlyKind) {
        // Invite-flow: cohortId беремо з token-у замість поточного `isCurrent`. Дозволяє
        // менеджеру додати студента в конкретний cohort, навіть якщо він не isCurrent.
        if (invitePayload) {
          // Перевіряємо що cohort з invite ще існує (менеджер не видалив після генерації token-у).
          const inviteCohort = await prisma.yearlyProgramCohort.findUnique({
            where: { id: invitePayload.cohortId },
            select: { id: true },
          });
          if (!inviteCohort) {
            return NextResponse.json({ error: 'Cohort з invite-посилання не існує' }, { status: 400 });
          }
          currentCohortId = inviteCohort.id;
        } else {
          if (renewPayload) {
            // Поновлення йде в набір САМОЇ підписки, а не в той, у якому зараз ідуть продажі.
            // Ці два набори збігаються лише поки набір один: щойно менеджер заводить наступний
            // (навесні під продажі 2027, або просто «блукаючий» без `isCurrent`),
            // `resolveSellableCohort` віддає вже інший — і студент, який доплачує свій модуль,
            // отримував би або відмову, або, гірше, платіж у чужу сітку.
            // Ціна і слоти нижче рахуються з цього ж набору.
            const renewSub = await prisma.yearlyProgramSubscription.findUnique({
              where: { id: renewPayload.subscriptionId },
              select: {
                id: true, plan: true, status: true, autoRenew: true, failedChargeCount: true, cohortId: true,
                user: { select: { email: true } },
                cohort: { select: { id: true, endDate: true } },
              },
            });
            // Умови ті самі, що показала сторінка поновлення (`resolveRenewState`): та сама
            // людина, місячний план, підписка жива, автосписання вимкнене АБО зламане
            // (`autopayAllowsManualTopUp`: списання не пройшло / GRACE), набір не змінився
            // і ще не завершився (`endDate >= now`, як у `resolveSellableCohort`; кінець
            // набору нормалізований до 23:59:59.999 UTC, тож останній день ще продається).
            const renewSubEmail = renewSub?.user?.email?.trim().toLowerCase() ?? '';
            const usable = !!renewSub
              && renewSub.plan === 'MONTHLY'
              && renewSub.status !== 'ARCHIVED'
              && (!renewSub.autoRenew || autopayAllowsManualTopUp(renewSub))
              && renewSub.cohortId === renewPayload.cohortId
              && renewSubEmail === renewPayload.email
              && !!renewSub.cohort
              && renewSub.cohort.endDate.getTime() >= Date.now();
            if (usable) {
              currentCohortId = renewSub!.cohort!.id;
              topUpSubscriptionId = renewSub!.id;
            } else {
              // Відмовляти тут НЕ можна: cookie живе годину і не питає, що людина робить
              // зараз. Той, у кого набір щойно завершився, наступним кроком купує НОВИЙ —
              // і на кожній спробі отримував би 409 про чуже посилання. Тому мертву cookie
              // просто гасимо і йдемо звичайним шляхом покупки, як і при будь-якій іншій
              // невідповідності (див. контракт на початку роуту).
              renewPayload = null;
              dropRenewCookie = true;
              // Кілька модулів без живого посилання не продаємо (див. вище): посилання
              // щойно виявилось непридатним — зупиняємо і багатомодульний чекаут.
              if (modulesRequested > 1) {
                return withRenewCookieCleanup(NextResponse.json({
                  error: 'Посилання на оплату модулів більше не актуальне — підписка змінилась. Напишіть менеджеру: edu@uimp.com.ua',
                  code: 'renew_link_stale',
                }, { status: 409 }));
              }
            }
          }
          // Доплата модуля БЕЗ персонального посилання — запасний вхід з лендінгу («Уже
          // навчаєтесь за місячною оплатою?»). Людина називає лише свій email, і доплату
          // від нового продажу відрізняє те саме, що й у renew: жива місячна разова
          // підписка з оплатами в НЕзавершеному наборі.
          //
          // Без цієї гілки набір брався б з `resolveSellableCohort`, а він відповідає на
          // інше питання — «куди йдуть НОВІ покупці». Щойно менеджер заводить набір 2027
          // під продажі, студент 2026 без листа під рукою отримував би платіж у чужу сітку
          // або 409: його підписку 2026 обнуляв би фільтр реюзу «тільки поточний набір».
          // Тепер набір береться з самої підписки — рівно як у гілці з токеном.
          //
          // Тільки РАЗОВА (`recurring === false`): «автосписання» — це не доплата модуля,
          // а нова розстрочка, і вона свідомо лишається продажем у поточний набір.
          if (!renewPayload && yearlyKind === 'monthly' && recurring === false) {
            const topUp = await prisma.yearlyProgramSubscription.findFirst({
              where: {
                userId: user.id,
                plan: 'MONTHLY',
                // Разова підписка — або автоплатник, у якого списання не пройшло / GRACE
                // (дзеркало `autopayAllowsManualTopUp`: доплата дозволена, Rule 2 нижче теж).
                OR: [
                  { autoRenew: false },
                  { status: 'GRACE' },
                  { failedChargeCount: { gt: 0 } },
                ],
                status: { not: 'ARCHIVED' },
                cohort: { endDate: { gte: new Date() } },
                payments: { some: { status: 'PAID', excludedFromAccess: false } },
              },
              orderBy: { createdAt: 'desc' },
              select: { id: true, cohortId: true },
            });
            if (topUp?.cohortId) {
              currentCohortId = topUp.cohortId;
              topUpSubscriptionId = topUp.id;
            }
          }
          if (!renewPayload && !topUpSubscriptionId) {
            // Той самий резолвер, що й публічна сторінка: «Поточний» або fallback на найближчий
            // незавершений запуск. Має збігатися з page.tsx — інакше кнопка активна, а оплата падає.
            const currentCohort = await resolveSellableCohort(prisma);
            currentCohortId = currentCohort?.id ?? null;
            // Без жодного придатного cohort-у не продаємо доступ — бо немає від чого рахувати дати
            // (cohort.startDate / cohort.endDate). Це жорсткий контракт продукту: реєстрація
            // відкрита тільки коли менеджер створив cohort з фіксованими датами.
            if (!currentCohortId) {
              return withRenewCookieCleanup(NextResponse.json({
                error: 'Реєстрація на Річну програму поки закрита. Очікуйте оголошення наступного запуску — ми повідомимо.',
                code: 'no_current_cohort',
              }, { status: 409 }));
            }
          }
        }
        const plan = yearlyKind === 'yearly' ? 'YEARLY' : 'MONTHLY';

        // Беремо ВСІ активні (не-термінальні) підписки користувача — потрібно для крос-плановий
        // блок-логіки: одна людина = одна активна Річна-програма (з нюансами).
        const activeSubs = await prisma.yearlyProgramSubscription.findMany({
          where: {
            userId: user.id,
            status: { in: ['PENDING', 'ACTIVE', 'GRACE'] },
          },
          orderBy: { createdAt: 'desc' },
        });
        // PENDING без PAID-платежу = абандон (відкрив форму, не оплатив) → не блокуємо retry.
        const subIsPaid = async (s: { id: string; status: string }) => {
          if (s.status === 'ACTIVE' || s.status === 'GRACE') return true;
          const p = await prisma.payment.findFirst({
            where: { yearlyProgramSubscriptionId: s.id, status: 'PAID' },
            select: { id: true },
          });
          return !!p;
        };
        const yearlySub = activeSubs.find((s) => s.plan === 'YEARLY') ?? null;
        const monthlySub = activeSubs.find((s) => s.plan === 'MONTHLY') ?? null;
        const yearlyPaid = yearlySub ? await subIsPaid(yearlySub) : false;
        const monthlyPaid = monthlySub ? await subIsPaid(monthlySub) : false;

        // Rule 1: активна YEARLY → блокує будь-яку нову оплату (YEARLY/MONTHLY/автоплатіж).
        if (yearlyPaid) {
          return NextResponse.json({
            error: 'Ви вже маєте Річну підписку. Якщо потрібна допомога — напишіть на edu@uimp.com.ua',
            code: 'yearly_already_purchased',
          }, { status: 409 });
        }
        // Rule 2: активний MONTHLY автоплатіж → блокує все. Спочатку треба скасувати
        // автосписання, потім зможе купити заново.
        //
        // Виняток — РАЗОВА доплата модуля автоплатником, у якого списання вже не пройшло
        // або підписка в GRACE (`autopayAllowsManualTopUp`). Чекати автосписання там нема
        // чого, а вимкнути його сам студент не може — без винятку він тихо втрачав доступ.
        // Правило регулярки знімає гілка downgrade нижче (existing.autoRenew && !desired),
        // щоб WFP не списав той самий модуль вдруге. Новий АВТОПЛАТІЖ поверх зламаного —
        // лише за персональним посиланням (`renewPayload`): старе правило гілка
        // `resubscribeBrokenAutopay` нижче знімає ДО того, як WFP створить нове.
        const brokenAutopayTopUp = monthlyPaid
          && plan === 'MONTHLY'
          && (recurring === false || (recurring === true && !!renewPayload))
          && autopayAllowsManualTopUp(monthlySub!);
        if (monthlyPaid && monthlySub!.autoRenew && !brokenAutopayTopUp) {
          return NextResponse.json({
            error: 'У вас активна Місячна підписка з автосписанням. Спочатку скасуйте автосписання, потім зможете оформити нову оплату. Допомога: edu@uimp.com.ua',
            code: 'monthly_autopay_active',
          }, { status: 409 });
        }
        // Rule 3: активна MONTHLY разова (autoRenew=false) → блокує лише YEARLY. На місячну
        // (разова чи апгрейд на автоплатіж) — допускаємо через існуючий reuse-флоу нижче.
        if (monthlyPaid && !monthlySub!.autoRenew && plan === 'YEARLY') {
          return NextResponse.json({
            error: 'У вас активна Місячна підписка. Перейти на Річну можна після завершення місячного періоду. Допомога: edu@uimp.com.ua',
            code: 'monthly_blocks_yearly',
          }, { status: 409 });
        }

        // Reuse абандонованої PENDING-спроби або того ж same-plan-у. YEARLY-paid вже відсіяний
        // Rule 1, тут лишається лише YEARLY-PENDING-без-PAID (retry) і MONTHLY same-plan.
        let existing = plan === 'YEARLY' ? yearlySub : monthlySub;
        // Реюз — ТІЛЬКИ в межах поточного набору, симетрично до пошуку «мертвої» нижче.
        // Без цього фільтра жива підписка минулорічного набору реюзалась, `repointCohort`
        // переставляв її `cohortId` на поточний, а старі PAID-платежі лишались на місці:
        // `calculateAccessUntil` зараховувала торішні місяці в новому наборі (8 старих +
        // 1 новий = 9/9 → повний доступ і пост-доступ за одну оплату).
        // Підписка без набору (`cohortId=null`, legacy/абандон) реюзається лише поки на ній
        // немає жодної зарахованої оплати — тоді repoint нічого не переносить.
        if (existing && existing.cohortId !== currentCohortId) {
          const existingPaid = plan === 'YEARLY' ? yearlyPaid : monthlyPaid;
          if (existing.cohortId !== null || existingPaid) existing = null;
        }
        // Поновлення за персональним посиланням: реюз вище бере НАЙСВІЖІШУ місячну підписку,
        // а посилання називає конкретну. Якщо в людини лишилась абандонована PENDING-спроба
        // в іншому наборі, вона свіжіша за робочу підписку і забирає реюз собі — а потім
        // фільтр по набору обнуляє `existing`, і чесна доплата падає у `renew_link_stale`.
        // Тому для renew беремо саме ту підписку, за яку людина прийшла платити; вона все
        // одно має бути живою, місячною і в тому ж наборі. Гварди Rule 1–3 вище рахувались
        // по загальному зрізу підписок і лишаються чинними.
        // `topUpSubscriptionId` — та сама підписка, з якої взято набір: названа токеном
        // або знайдена за email у гілці лендінгового рядка. Обидва входи мають однакову
        // ваду без пінінгу, тому й лікуються разом.
        if (topUpSubscriptionId && plan === 'MONTHLY' && existing?.id !== topUpSubscriptionId) {
          const pinned = activeSubs.find((s) => s.id === topUpSubscriptionId) ?? null;
          if (pinned && pinned.plan === 'MONTHLY' && pinned.cohortId === currentCohortId) {
            existing = pinned;
          }
        }
        // Живої підписки нема → перш ніж заводити нову, шукаємо «мертву» (EXPIRED/CANCELLED)
        // того ж плану В ТОМУ Ж поточному cohort-і й реюзаємо її. Інакше людина, у якої
        // місячна протермінувалась посеред програми, при повторній покупці отримувала б
        // підписку з нуля: сплачені місяці згорають (calculateAccessUntil рахує PAID-платежі
        // саме цієї підписки), а графік доступу стартує заново. Обмеження по cohort-у
        // принципове — підписка минулорічного набору не має воскресати у новому.
        // ВАЖЛИВО: статус мертвої підписки тут НЕ чіпаємо — вона лишається EXPIRED/CANCELLED
        // до реальної оплати. Оживляє її callback (handleYearlyProgramCallback вміє це з
        // 2026-08-04). Передчасний флип у PENDING створював «вічний» неоплачений PENDING зі
        // старими PAID-платежами: він висів у KPI і його підбирав нічний heal — безкоштовний доступ.
        let revivedFromStatus: string | null = null;
        if (!existing) {
          const dead = await prisma.yearlyProgramSubscription.findFirst({
            where: {
              userId: user.id,
              plan,
              status: { in: ['EXPIRED', 'CANCELLED'] },
              cohortId: currentCohortId,
              // Доплата адресує КОНКРЕТНУ підписку, і «найсвіжіша мертва» — не вона: у
              // людини, у якої в цьому ж наборі лишилась пізніша скасована спроба, реюз
              // брав саме її, а звірка нижче відповідала «посилання більше не актуальне»
              // чесному платнику. Тому шукаємо рівно ту, з якої взято набір; не знайшлась
              // — краще відмова, ніж оплата в чужу підписку.
              ...(topUpSubscriptionId ? { id: topUpSubscriptionId } : {}),
            },
            orderBy: { createdAt: 'desc' },
          });
          if (dead) {
            existing = dead;
            revivedFromStatus = dead.status;
          }
        }

        // Звірка renew-посилання з тим, що реально вирішив флоу реюзу вище. Токен нічого
        // не обирає — він лише СТВЕРДЖУЄ, чию підписку студент відкривав у листі. Якщо з
        // моменту видачі посилання підписку перенесли в інший набір, скасували й завели
        // нову або людина встигла оформити ще одну — збігу не буде, і брати гроші наосліп
        // не можна: модуль, який ми «продовжуємо», був би не тим, що показала сторінка.
        if (renewPayload) {
          const matches = plan === 'MONTHLY'
            && !!existing
            && existing.id === renewPayload.subscriptionId
            && currentCohortId === renewPayload.cohortId;
          if (!matches) {
            return NextResponse.json({
              error: 'Посилання на оплату модуля більше не актуальне — підписка змінилась. Напишіть менеджеру: edu@uimp.com.ua',
              code: 'renew_link_stale',
            }, { status: 409 });
          }
        }

        // ── Рубильник «Реєстрація відкрита» вимикає НОВІ продажі — і тільки їх.
        //
        // Досі роут цього прапорця не питав узагалі: закриті продажі трималися виключно
        // на вимкнених кнопках лендінга, тож прямий POST (або стара відкрита вкладка)
        // заводив нову підписку в набір, куди менеджер уже нікого не бере. Перевірка
        // стоїть саме тут — у точці, де вирішується, чи народжується новий студент.
        //
        // Чинного студента прапорець НЕ стосується (рішення власника 09.09.2026): оплата
        // наступного модуля своєї живої підписки — не продаж, а доплата всередині набору,
        // у якому людина вже навчається. Поки прапорець стосувався і її, менеджер, закривши
        // реєстрацію одразу після запуску, лишав кожного студента місячної оплати без
        // легального способу заплатити за наступний модуль — на весь навчальний рік.
        //
        // Ознака «чинний» — не статус, а гроші: у підписки, яку реюзає ця покупка, є хоча б
        // один PAID-платіж. Абандонована PENDING-спроба без оплат — та сама нова покупка,
        // тільки з учорашньої вкладки, і закритий продаж її стосується. Підписка чужого
        // набору сюди не доживає: фільтр реюзу вище вже обнулив `existing`, тож перехід у
        // новий набір — теж новий продаж.
        //
        // Invite менеджера обходить прапорець — рівно як на сторінці (`page.tsx`). Так само
        // його обходять ADMIN і MANAGER: роль береться з серверної сесії (та сама, що дає
        // символічну ціну 1 ₴ вище), і потрібна вона для того ж — прогнати НОВИЙ продаж
        // наскрізь на pre, коли продажі для людей закриті.
        //
        // Саме рішення «продаж чи доплата» — у `isBlockedByClosedRegistration`: спільний
        // предикат зі сторінкою, щоб панель не обіцяла кнопку там, де роут відповість 409.
        if (!invitePayload && !isAdmin) {
          const { registrationOpen } = await getYearlyProgramSettings(prisma);
          // Історію оплат питаємо лише коли продажі закриті: при відкритих відповідь
          // предиката від неї не залежить, а запит на кожній покупці — дарма.
          const paidBefore = registrationOpen || !existing
            ? null
            : await prisma.payment.findFirst({
              where: { yearlyProgramSubscriptionId: existing.id, status: 'PAID' },
              select: { id: true },
            });
          if (isBlockedByClosedRegistration({
            registrationOpen,
            hasInvite: false,
            isStaff: false,
            hasPaidHistory: !!paidBefore,
          })) {
            return withRenewCookieCleanup(NextResponse.json({
              error: 'Реєстрація на Річну програму зараз закрита — набір нових учасників призупинено. '
                + 'Якщо ви вже навчаєтесь у програмі, напишіть на edu@uimp.com.ua.',
              code: 'registration_closed',
            }, { status: 409 }));
          }
        }

        // Дати набору тягнемо один раз — їх використовують guard-и нижче і побудова
        // WFP-графіка наприкінці запиту.
        if (currentCohortId) {
          currentCohortDates = await prisma.yearlyProgramCohort.findUnique({
            where: { id: currentCohortId },
            select: { startDate: true, endDate: true },
          });
        }

        if (plan === 'MONTHLY' && existing) {
          const paidPayments = await prisma.payment.findMany({
            // `excludedFromAccess` — списання, які система свідомо не зарахувала в доступ
            // (orphan по закритій підписці, понад ліміт, розбіжність суми). Вони не є
            // сплаченим місяцем ні для кепу 9/9, ні для guard-а боргу.
            where: { yearlyProgramSubscriptionId: existing.id, status: 'PAID', excludedFromAccess: false },
            select: { amount: true, status: true, paidAt: true, createdAt: true, excludedFromAccess: true, manualMethod: true, moduleCount: true },
          });
          // Модулі, а не рядки: платіж за N модулів наперед — це N сплачених місяців.
          monthlyPaidCount = paidPayments.reduce((acc, p) => acc + paymentModuleCount(p), 0);
          monthlySched = currentCohortDates
            ? monthlySchedule({ cohort: currentCohortDates, payments: paidPayments })
            : null;

          // Cap: усі СВОЇ модулі вже сплачені — продавати наступний нікуди. Сітка у
          // пізнього покупця коротша (купив у жовтні → 8 модулів, а не 9), тож і кеп
          // коротший — інакше з нього взяли б гроші за модуль, якого в його наборі нема.
          // Доступ у такої підписки вже максимальний (cohort.endDate + пост-доступ),
          // новий платіж не дав би нічого, крім списаних грошей.
          const alreadyFullyPaid = monthlySched
            ? monthlySched.isFullyPaid
            : monthlyPaidCount >= YEARLY_PROGRAM_CONFIG.totalMonthlyPayments;
          if (alreadyFullyPaid) {
            return NextResponse.json({
              error: 'Програму вже повністю оплачено. Якщо потрібна допомога — напишіть на edu@uimp.com.ua',
              code: 'monthly_fully_paid',
            }, { status: 409 });
          }
          // Не більше модулів, ніж у цієї підписки лишилось несплаченими в її наборі.
          // Рахується тією самою сіткою, що й доступ: інакше 3 модулі за 2, що лишились,
          // давали б гроші за модуль, якого в наборі немає.
          if (modulesRequested > 1) {
            const maxModules = monthlySched ? maxPrepayModules(monthlySched) : 0;
            if (modulesRequested > maxModules) {
              return NextResponse.json({
                error: maxModules > 0
                  ? `У наборі лишилось несплачених модулів: ${maxModules}. Оновіть сторінку і оберіть кількість ще раз.`
                  : 'Оплатити кілька модулів зараз не можна. Оновіть сторінку або напишіть менеджеру: edu@uimp.com.ua',
                code: 'monthly_modules_exceed',
              }, { status: 409 });
            }
          }

          // Guard боргу (тільки MONTHLY — у YEARLY один платіж, борг неможливий).
          // Сітка модулів набору жорстка: платіж покриває той модуль, у якому зроблений,
          // наступні — перші дні наступних модулів. Якщо людина пропустила модулі, її
          // перший неоплачений слот лежить у минулому — оплата відкрила б доступ, що вже
          // прострочений (callback фіксує такий кейс подією `revived_with_debt`). Грошей
          // наосліп не беремо: рахуємо пропущені модулі ТІЄЮ Ж сіткою, що й доступ
          // (різниця між поточним модулем і першим неоплаченим), і відправляємо до
          // менеджера — пропущені модулі він закриває вручну через ручні платежі.
          if (monthlySched?.hasPayments && currentCohortDates) {
            // `edge: false` — тут питання «який модуль іде ЗАРАЗ», а не «який модуль
            // купують». З правилом краю 31.10 читалось би як листопад, і студент, який
            // платить за жовтень в останній його день, отримував би 409 «пропущено 1
            // місяць», а той, хто платить 30.10, — ні.
            const missed = cohortSlotIndex(currentCohortDates, new Date(), { edge: false })
              - monthlySched.nextSlotIndex;
            if (missed > 0) {
              const monthWord = missed % 10 === 1 && missed % 100 !== 11
                ? 'місяць'
                : ([2, 3, 4].includes(missed % 10) && ![12, 13, 14].includes(missed % 100) ? 'місяці' : 'місяців');
              return NextResponse.json({
                error: `Пропущено ${missed} ${monthWord} оплат за графіком набору — для поновлення звертніться до менеджера`,
                code: 'monthly_schedule_debt',
              }, { status: 409 });
            }
          }

          // Посилання спрацювало і всі гварди пройдені — фіксуємо факт у стрічці підписки.
          // Саме тут, а не в callback-у: подія відповідає на питання менеджера «звідки
          // прийшла ця оплата», і вона однаково цінна, якщо студент так і не доплатив.
          if (renewPayload) {
            const moduleNumber = monthlySched ? monthlySched.nextSlotIndex + 1 : null;
            const totalModules = currentCohortDates ? cohortModuleCount(currentCohortDates) : null;
            const modulesLabel = modulesRequested > 1 && moduleNumber
              ? `модулі ${moduleNumber}–${moduleNumber + modulesRequested - 1} з ${totalModules} (${modulesRequested} шт.)`
              : `модуль ${moduleNumber} з ${totalModules}`;
            await prisma.yearlyProgramSubscriptionEvent.create({
              data: {
                subscriptionId: existing.id,
                type: 'renew_link_used',
                // Формулювання буквальне: подія пишеться на ВІДКРИТТІ чекауту, до того як
                // людина щось заплатила. Успішну оплату фіксує callback окремим платежем.
                message: moduleNumber && totalModules
                  ? `Відкрив оплату за персональним посиланням · ${modulesLabel}${recurring === true ? ' · з автоплатежем' : ''} (${orderReference})`
                  : `Відкрив оплату за персональним посиланням (${orderReference})`,
                metadata: {
                  orderReference,
                  cohortId: currentCohortId,
                  module: moduleNumber,
                  modules: modulesRequested,
                  totalModules,
                  autopay: recurring === true,
                },
              },
            });
          }
        }

        // Якір і кількість списань — на сітці модулів набору. Якір = початок МОДУЛЯ,
        // який покриває цей платіж: поточний модуль (оплата всередині модуля покриває
        // його цілком), а якщо людина сплатила наперед — перший ще не покритий. Від
        // якоря WFP рахує dateNext = перший день наступного модуля, тож дати списань
        // однакові у всіх (число дати старту набору), а не «6-те» чи «15-те» від дня покупки.
        // Списань лишається рівно стільки, скільки модулів набору попереду: upgrade
        // разова→автоплатіж після 2 сплачених модулів не програмує зайвих списань.
        if (plan === 'MONTHLY') {
          const nowTs = new Date();
          if (currentCohortDates) {
            const anchorSlot = purchaseAnchorSlot({ cohort: currentCohortDates, schedule: monthlySched, now: nowTs });
            autopayAnchorSlot = anchorSlot;
            autopayAnchor = cohortModuleStart(currentCohortDates, anchorSlot);
            autopayTotalPayments = maxAutopayChargeCount({ cohort: currentCohortDates, firstSlot: anchorSlot });
          } else {
            // Без cohort (legacy) — стара поведінка: якір «зараз», лишок за програмою.
            autopayAnchor = nowTs;
            autopayTotalPayments = YEARLY_PROGRAM_CONFIG.totalMonthlyPayments - monthlyPaidCount;
          }
        }

        if (existing) {
          yearlyProgramSubscriptionId = existing.id;
          // Cohort re-point: підписка, яка ще не має оплаченого доступу (PENDING або щойно
          // оживлена мертва), завжди прив'язується до АКТУАЛЬНОГО cohort-у. Без цього
          // абандонована спроба лишається на старому наборі, і дати доступу рахуються по
          // минулій програмі — оплачений доступ «народжується» вже простроченим, а callback
          // не бачить оплату як «у launched-cohort» (студент не отримує SendPulse-доступ).
          // ACTIVE/GRACE не чіпаємо — це renewal у своєму cohort-і.
          const isPendingLike = existing.status === 'PENDING' || revivedFromStatus !== null;
          const repointCohort = isPendingLike && existing.cohortId !== currentCohortId;
          // Invite-flow додатково позначає підписку як manually added.
          const markManualAdd = !!invitePayload && isPendingLike;
          // Свою ж помітку про відсутній username прибираємо, якщо цього разу він валідний.
          // Справжні помилки Bot API (бот не адмін, канал видалено) не чіпаємо.
          const clearOwnTelegramError = !!normalizedTelegramUsername
            && existing.telegramInviteError === MISSING_TELEGRAM_USERNAME_ERROR;
          // Позначку ставимо, лише коли валідного username нема ВЗАГАЛІ. Якщо він уже
          // збережений з попередньої покупки, а цього разу поле не заповнили — інвайт
          // усе одно можливий, помилку не вигадуємо.
          const telegramErrorToSet = telegramInviteError && !existing.telegramUsername
            ? telegramInviteError
            : null;
          if (parsedCountry || normalizedTelegramUsername || normalizedPhone || repointCohort || markManualAdd || telegramErrorToSet) {
            await prisma.yearlyProgramSubscription.update({
              where: { id: existing.id },
              data: {
                ...(parsedCountry ? { country: parsedCountry } : {}),
                ...(normalizedTelegramUsername ? { telegramUsername: normalizedTelegramUsername } : {}),
                ...(normalizedPhone ? { phone: normalizedPhone } : {}),
                ...(repointCohort ? { cohortId: currentCohortId } : {}),
                ...(telegramErrorToSet ? { telegramInviteError: telegramErrorToSet } : {}),
                ...(clearOwnTelegramError ? { telegramInviteError: null } : {}),
                ...(markManualAdd && !existing.manuallyAddedAt
                  ? { manuallyAddedAt: new Date(), manuallyAddedBy: invitePayload!.invitedBy }
                  : {}),
              },
            });
            // Помітка «username не вказано» лягла на ІСНУЮЧУ підписку — фіксуємо подією.
            // Вкладка «Помилки» бере час помилки саме з неї: поле `telegramInviteError`
            // часу не зберігає, а fallback (дата створення підписки) тут був би старішим
            // за попереднє заглушення — свіжа проблема так і не спливла б.
            // Через спільний writer: у ньому дедуп на добу по тексту помилки. Людина може
            // тиснути «Оплатити» кілька разів поспіль — кожна спроба інакше писала б нову
            // подію, а кожна нова подія свіжіша за заглушення і повертала б issue назад.
            if (telegramErrorToSet) {
              await recordInviteFailure(existing.id, telegramErrorToSet, `wayforpay:new-order ${orderReference}`);
            }
            if (markManualAdd && repointCohort) {
              await prisma.yearlyProgramSubscriptionEvent.create({
                data: {
                  subscriptionId: existing.id,
                  type: 'admin_action',
                  message: `Manual-add via invite by ${invitePayload!.invitedBy} · re-pointed cohort → ${currentCohortId}`,
                  metadata: {
                    invitedBy: invitePayload!.invitedBy,
                    cohortId: invitePayload!.cohortId,
                    repointedFromCohortId: existing.cohortId,
                  },
                },
              });
            } else if (repointCohort) {
              await prisma.yearlyProgramSubscriptionEvent.create({
                data: {
                  subscriptionId: existing.id,
                  type: 'admin_action',
                  message: existing.cohortId
                    ? `Нова оплата ${orderReference} · набір перепризначено → ${currentCohortId}`
                    : `Нова оплата ${orderReference} · набір призначено → ${currentCohortId}`,
                  metadata: {
                    orderReference,
                    cohortId: currentCohortId,
                    repointedFromCohortId: existing.cohortId,
                  },
                },
              });
            }
          }
          if (revivedFromStatus) {
            await prisma.yearlyProgramSubscriptionEvent.create({
              data: {
                subscriptionId: existing.id,
                type: 'repurchase_initiated',
                message: `Ініційована повторна покупка (${orderReference}) — реюзається підписка у статусі ${revivedFromStatus}, сплачені платежі лишаються в заліку. Статус зміниться після успішної оплати.`,
                metadata: {
                  previousStatus: revivedFromStatus,
                  orderReference,
                  plan,
                  cohortId: currentCohortId,
                },
              },
            });
          }
          // Sync autoRenew з recurring — АСИМЕТРИЧНО, і це навмисно.
          // Якщо програмувати нічого (`autopayTotalPayments <= 1` — цей платіж останній),
          // підписка лишається разовою: WFP-регулярки не буде, тож і прапорець брехати не має.
          const desiredAutoRenew = plan === 'MONTHLY' && recurring === true && (autopayTotalPayments ?? 0) > 1;

          // ── АВТОПЛАТІЖ → РАЗОВА (downgrade): застосовуємо одразу на ініціації.
          // Ідемпотентно і безпечно: знімаємо правила у WFP і гасимо прапорець. Навіть якщо
          // людина не доплатить, стан «немає регулярки + autoRenew=false» коректний.
          //
          // Те саме — коли автоплатник зі зламаним списанням підключає автоплатіж НАНОВО
          // (персональне посилання, галочка «Підключити автоплатіж»). Старе правило у WFP
          // треба зняти ДО того, як WFP створить нове на цьому Purchase: інакше живуть два
          // правила, і кожен модуль може списатись двічі. Прапорець гасимо, як у downgrade:
          // увімкне його callback за фактом нового правила (гілка upgrade нижче).
          const resubscribeBrokenAutopay = existing.autoRenew && desiredAutoRenew && brokenAutopayTopUp;
          if (existing.autoRenew && (!desiredAutoRenew || resubscribeBrokenAutopay)) {
            // Якщо REMOVE впаде — все одно мутимо БД, щоб уникнути неконсистентного стану;
            // помилку логуємо в subscription event для діагностики.
            const autopay = await removeSubscriptionAutopay(existing.id);
            // Провал REMOVE має підняти окрему подію `wfp_remove_failed`, інакше «знято 0 з 3»
            // губиться в тексті події нижче: ретрай-крок крона і вкладка «Помилки» його не
            // бачать, а регулярка у WFP лишається живою і списує гроші з разової підписки.
            await recordAutopayRemoveOutcome({
              subscriptionId: existing.id,
              result: autopay,
              source: `checkout:${orderReference} · ${resubscribeBrokenAutopay ? 'resubscribe_broken_autopay' : 'downgrade_to_one_time'}`,
            });
            // Підключення автоплатежу наново — лише коли старе правило точно знято. Інакше
            // WFP створив би друге правило поруч із живим старим, а нічний ретрай REMOVE
            // autoRenew=true-підписки не бере: старе списувало б той самий модуль вдруге
            // назавжди. Підписку лишаємо як є (autoRenew=true, правило живе) — це чесний
            // стан, а студент може оплатити модуль разово або спробувати пізніше.
            if (resubscribeBrokenAutopay && !resubscribeAllowedAfterRemove(autopay)) {
              await prisma.yearlyProgramSubscriptionEvent.create({
                data: {
                  subscriptionId: existing.id,
                  type: 'autopay_resubscribe_blocked',
                  message: `Підключення автоплатежу наново (${orderReference}) зупинено: старе правило у WFP не вдалося зняти (знято ${autopay.removed}/${autopay.attempted}). Оплату не відкрито, щоб не було двох правил. ${String(autopay.error).slice(0, 200)}`,
                  metadata: {
                    orderReference,
                    wfpRemovedCount: autopay.removed,
                    wfpAttemptedCount: autopay.attempted,
                    wfpRemoveError: autopay.error,
                  },
                },
              });
              return NextResponse.json({
                error: 'Зараз не вдалося підключити автоплатіж: попереднє автосписання ще не знято. Спробуйте пізніше або оплатіть модуль разово (без галочки автоплатежу).',
                code: 'autopay_resubscribe_remove_failed',
              }, { status: 409 });
            }
            await prisma.yearlyProgramSubscription.update({
              where: { id: existing.id },
              data: { autoRenew: false },
            });
            await prisma.yearlyProgramSubscriptionEvent.create({
              data: {
                subscriptionId: existing.id,
                type: 'autorenew_downgraded',
                message: resubscribeBrokenAutopay
                  ? `Автосписання не пройшло — студент підключає автоплатіж наново (${orderReference}). Старе правило знято · WFP REMOVE: ${autopay.removed}/${autopay.attempted}${autopay.error ? ` (errors: ${autopay.error.slice(0, 200)})` : ''}`
                  : brokenAutopayTopUp
                  ? `Автосписання не пройшло — студент оплачує модуль сам (${orderReference}). Автоплатіж вимкнено · WFP REMOVE: ${autopay.removed}/${autopay.attempted}${autopay.error ? ` (errors: ${autopay.error.slice(0, 200)})` : ''}`
                  : `Downgraded to РАЗОВА on new payment · WFP REMOVE: ${autopay.removed}/${autopay.attempted}${autopay.error ? ` (errors: ${autopay.error.slice(0, 200)})` : ''}`,
                metadata: {
                  reason: resubscribeBrokenAutopay
                    ? 'failed_autopay_resubscribe'
                    : brokenAutopayTopUp ? 'failed_autopay_manual_topup' : 'checkout_one_time',
                  wfpRemovedCount: autopay.removed,
                  wfpAttemptedCount: autopay.attempted,
                  wfpRemoveError: autopay.error,
                },
              },
            });
          }
          // ── РАЗОВА → АВТОПЛАТІЖ (upgrade): БД тут НЕ чіпаємо.
          // Regular-флаги в payload для WFP усе одно йдуть (нижче), але прапорець у нас
          // виставить Approved-callback — за фактом живого правила у WFP. Інакше людина,
          // яка перемкнула тумблер і закрила вкладку не заплативши, лишалась би з
          // autoRenew=true без жодної регулярки, і Rule 2 («скасуйте автосписання»)
          // блокував би їй наступну оплату — самоблокування без виходу.
          if ((!existing.autoRenew || resubscribeBrokenAutopay) && desiredAutoRenew) {
            await prisma.yearlyProgramSubscriptionEvent.create({
              data: {
                subscriptionId: existing.id,
                type: 'autorenew_upgrade_requested',
                message: `Обрано АВТОПЛАТІЖ при оплаті ${orderReference}. Прапорець увімкнеться після успішної оплати — за фактом правила регулярки у WFP.`,
                metadata: { orderReference, plan },
              },
            });
          }
        } else {
          const autoRenew = plan === 'MONTHLY' && recurring === true && (autopayTotalPayments ?? 0) > 1;
          const created = await prisma.yearlyProgramSubscription.create({
            data: {
              userId: user.id,
              plan,
              status: 'PENDING',
              autoRenew,
              cohortId: currentCohortId,
              // Мерчант, у кабінеті якого народиться правило регулярки цієї підписки.
              // Нові підписки — завжди основний мерчант.
              wfpMerchantAccount: merchantLogin,
              ...(parsedCountry ? { country: parsedCountry } : {}),
              ...(normalizedTelegramUsername ? { telegramUsername: normalizedTelegramUsername } : {}),
              ...(normalizedPhone ? { phone: normalizedPhone } : {}),
              ...(telegramInviteError ? { telegramInviteError } : {}),
              ...(invitePayload
                ? {
                    manuallyAddedAt: new Date(),
                    manuallyAddedBy: invitePayload.invitedBy,
                  }
                : {}),
            },
          });
          if (invitePayload) {
            await prisma.yearlyProgramSubscriptionEvent.create({
              data: {
                subscriptionId: created.id,
                type: 'admin_action',
                message: `Manual-add via invite by ${invitePayload.invitedBy}`,
                metadata: {
                  invitedBy: invitePayload.invitedBy,
                  cohortId: invitePayload.cohortId,
                  plan,
                  autoRenew,
                },
              },
            });
          }
          yearlyProgramSubscriptionId = created.id;
        }
        paymentCourseId = null;
      }

      // Upsert Payment. Якщо Payment вже PAID — відмовляємо (захист від replay
      // з новим selectedFreeSlugs / promo після callback-у).
      const existingPayment = await prisma.payment.findUnique({
        where: { orderReference },
        select: { status: true, userId: true, promoCodeId: true },
      });
      // REFUNDED нарівні з PAID: по поверненому платежу гроші вже пройшли обидва боки,
      // і його рядок — фінансовий слід. Без цієї гілки повторний POST на той самий
      // orderReference переписував товар/суму на поверненому платежі (upsert.update
      // нижче міняє courseId/bundleId/amount), і в звітності рефанд «повертав» уже
      // інший продукт. Нова оплата має йти новим orderReference.
      if (existingPayment?.status === 'PAID' || existingPayment?.status === 'REFUNDED') {
        return NextResponse.json({ error: 'Payment already finalized' }, { status: 409 });
      }
      // Ownership guard: orderReference приходить з браузера, тож чужий (наприклад
      // підглянутий) ref можна було переприсвоїти собі — Payment лишався б із чужим
      // userId, а доступи після оплати отримав би не той, хто платив. Пере-використання
      // свого ж PENDING-у (звичайний retry оплати) працює як раніше.
      if (existingPayment && existingPayment.userId !== user.id) {
        return NextResponse.json(
          { error: 'Це замовлення належить іншому користувачу. Оновіть сторінку і спробуйте ще раз.', code: 'order_owner_mismatch' },
          { status: 409 },
        );
      }

      // ── Промо-лічильник: CAS ДО того, як знижена ціна стане сумою платежу.
      //
      // Раніше порядок був зворотний: знижку рахували в `applyPromoServerSide` (там ліміт
      // перевіряється звичайним читанням `usedCount < maxUses`), Payment створювався вже
      // з акційною сумою, і лише ПОТІМ ішов атомарний інкремент — результат якого ніхто
      // не дивився. Тобто при `maxUses = 1` п'ять паралельних чекаутів усі читали
      // `usedCount = 0`, усі отримували знижку, а CAS дозволяв інкремент рівно одному:
      // лічильник казав «використано 1», а продано за акцією було п'ять.
      //
      // Тепер: спершу займаємо використання, і тільки якщо зайняли — лишаємо знижку.
      // Не зайняли (ліміт вичерпали інші) — ціна перераховується без промо, людина бачить
      // повну суму у формі WFP.
      //
      // Адмін-тест (1–2 ₴) використання не займає: ціна там і так перевизначена.
      if (promoId && !isAdmin) {
        const alreadyClaimedHere = existingPayment?.promoCodeId === promoId;
        if (alreadyClaimedHere) {
          // Ретрай тієї ж оплати з тим самим кодом — використання вже зайняте цим
          // замовленням, вдруге лічильник не чіпаємо.
          claimedPromoId = promoId;
        } else if (await claimPromoUse(promoId)) {
          claimedPromoId = promoId;
        } else {
          finalAmount = resolved.basePrice;
          console.warn('ℹ️ Промокод вичерпано на етапі CAS — ціна без знижки:', orderReference, promoId);
        }
      }
      // На цьому ж замовленні раніше був ІНШИЙ промокод (людина повернулась і ввела новий,
      // або цього разу без коду) — повертаємо старе використання в ліміт.
      if (existingPayment?.promoCodeId && existingPayment.promoCodeId !== claimedPromoId) {
        await releasePromoUse(existingPayment.promoCodeId);
      }

      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        return NextResponse.json({ error: 'Invalid amount' }, { status: 400 });
      }

      await prisma.payment.upsert({
        where: { orderReference },
        create: {
          userId: user.id,
          courseId: paymentCourseId,
          bundleId,
          orderReference,
          amount: finalAmount,
          status: 'PENDING',
          freeSlugs: finalFreeSlugs,
          bundleSlugsSnapshot: bundleSnapshot ?? Prisma.DbNull,
          yearlyProgramSubscriptionId,
          promoCodeId: claimedPromoId,
          moduleCount: modulesRequested,
          // Мерчант, на якому це замовлення реально піде в оплату — завжди ОСНОВНИЙ
          // (payload нижче підписується його секретом). Старий мерчант обслуговує лише
          // раніше створені платежі й регулярки, нових замовлень на нього не заводимо.
          wfpMerchantAccount: merchantLogin,
        },
        // ВАЖЛИВО: update переписує і ТОВАР, не лише суму. Інакше повторний POST з тим
        // самим orderReference, але іншим courseId/bundleId, змінював суму на дешевшу,
        // а courseId/bundleId лишались від першого (дорогого) створення — оплата 1 курсу
        // видавала пакет. Товар і сума мають походити з ОДНОГО запиту.
        update: {
          userId: user.id,
          courseId: paymentCourseId,
          bundleId,
          amount: finalAmount,
          freeSlugs: finalFreeSlugs,
          // Snapshot переписуємо разом з товаром: інакше повторний POST на той самий
          // orderReference з іншим пакетом лишив би склад від першого.
          bundleSlugsSnapshot: bundleSnapshot ?? Prisma.DbNull,
          yearlyProgramSubscriptionId,
          // Пишемо і в update: за цим полем Declined/Expired-callback повертає
          // використання в ліміт, а повторний POST розуміє, що воно вже зайняте.
          promoCodeId: claimedPromoId,
          // Кількість модулів — частина ТОВАРУ: повторний POST того ж ref-у з іншою
          // кількістю переписує і суму, і кількість разом.
          moduleCount: modulesRequested,
          // Ретрай незавершеної оплати після перемикання мерчанта піде вже на новий —
          // payload підписується поточними основними кредами, тож і поле має оновитись.
          wfpMerchantAccount: merchantLogin,
        },
      });
    }

    const orderDate = Math.floor(Date.now() / 1000);

    // Кілька модулів: у чеку WFP — один товар «модуль» у кількості N за ціною модуля,
    // разом рівно `finalAmount` (він уже = ціна модуля × N, див. вище). Для решти
    // покупок — як було: один товар за повну суму.
    const wfpProductCount = modulesRequested > 1 ? modulesRequested : productCount;
    const wfpProductPrice = modulesRequested > 1 ? finalAmount / modulesRequested : finalAmount;

    const signatureString = [
      merchantLogin,
      merchantDomain,
      orderReference,
      orderDate,
      finalAmount,
      'UAH',
      productName,
      wfpProductCount,
      // Ціна товару = підсумкова сума (в чеку один товар) або ціна модуля при N модулях.
      // Беремо після можливого перерахунку без промо — інакше підпис пішов би зі старою ціною.
      wfpProductPrice,
    ].join(';');

    const merchantSignature = crypto
      .createHmac('md5', secretKey)
      .update(signatureString)
      .digest('hex');

    const paymentData: Record<string, unknown> = {
      merchantAccount: merchantLogin,
      merchantDomainName: merchantDomain,
      orderReference,
      orderDate,
      amount: finalAmount,
      currency: 'UAH',
      orderLifetime: 86400,
      productName: [productName],
      productPrice: [wfpProductPrice],
      productCount: [wfpProductCount],
      clientEmail,
      clientFirstName: typeof clientName === 'string' ? clientName.split(' ')[0] || '' : '',
      clientLastName: typeof clientName === 'string' ? clientName.split(' ').slice(1).join(' ') || '' : '',
      clientPhone: typeof clientPhone === 'string' ? clientPhone : '',
      returnUrl: `${domain}/api/wayforpay/return`,
      serviceUrl: `${domain}/api/wayforpay/callback`,
      merchantSignature,
      language: 'UA',
    };

    // Для MONTHLY плану Річної програми — увімкнути токенізацію й регулярне щомісячне списання.
    // Admin теж отримує regular flags — це свідомий вибір: для перевірки cyclical потоку треба
    // справжню регулярку на стороні WFP. Адмін після тесту викликає Cancel → removeRegularSchedule.
    // `autopayTotalPayments <= 1` — програмувати нічого: цей платіж закриває або останній
    // місяць програми, або останній слот набору. Регулярні флаги не чіпляємо взагалі —
    // покупка йде як разова (підписка вище теж лишилась з autoRenew=false).
    if (yearlyKind === 'monthly' && recurring !== false && (autopayTotalPayments ?? 0) > 1) {
      // Якщо є поточний cohort — обмежуємо регулярку cohort.endDate, щоб остання
      // автосписання не виходила за межі програми. Без cohort — стара поведінка
      // (9 платежів × 30 днів від моменту покупки).
      const totalPayments = autopayTotalPayments!;
      let regularFlags: ReturnType<typeof buildRegularPurchaseFlags>;
      if (currentCohortDates && autopayAnchor && autopayAnchorSlot !== null) {
        // Якір — початок модуля, який покриває цей Purchase, тож dateNext = перший день
        // наступного модуля (anchor + 1 місяць), однаковий для всіх. dateEnd — початок
        // ОСТАННЬОГО модуля набору (+ 10-денний буфер у хелпері), щоб WFP не зрізав
        // останнє списання і не виходив за межі програми.
        regularFlags = buildRegularPurchaseFlags({
          amount: finalAmount,
          anchor: autopayAnchor,
          // dateNext — початок НАСТУПНОГО модуля з самої сітки, а не `anchor + 1 місяць`:
          // на наборах зі стартом 29–31 числа клемп місяця з сітки з'їжджає.
          dateNext: cohortModuleStart(currentCohortDates, autopayAnchorSlot + 1),
          dateEnd: lastAutopayChargeDate({
            cohort: currentCohortDates,
            firstSlot: autopayAnchorSlot,
          }),
          totalPayments,
        });
      } else {
        regularFlags = buildRegularPurchaseFlags({
          amount: finalAmount,
          totalPayments,
        });
      }
      Object.assign(paymentData, regularFlags);
    }

    return withRenewCookieCleanup(NextResponse.json(paymentData));
  } catch (error) {
    console.error('❌ Помилка створення платежу:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
