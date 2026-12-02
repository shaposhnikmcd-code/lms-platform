# LMS Platform — rules for Claude

## Питання — тільки текстом

НЕ використовувати `AskUserQuestion` (popup з варіантами вибору). Усі уточнення задавати звичайним текстом у чаті — користувач відповість текстом. Це стосується і "виберіть один з варіантів", і "yes/no" — все текстом.

## Курси — самостійне проходження

Усі курси UIMP — **самостійні**, без стартової дати чи розкладу. Студент проходить у власному темпі після покупки. У будь-яких текстах (лендінги, листи, плейсхолдери, UI, описи) **не вживати** формулювання типу "курс скоро стартує", "запуск", "початок навчання", "розклад", "потік". Доступ відкривається одразу після оплати — **строк доступу в текстах не згадувати взагалі** (рішення Інституту 15.09.2026): ні "безстроковий", ні "довічний"/lifetime, ні конкретні терміни ("180 днів", "6 місяців", "пів року"). Просто не писати про строк доступу.

Виняток — **Річна програма** (`/yearly-program`). Це cohort-based навчання з реальним стартом, запусками, тиждневими потоками. Там слова "запуск" / "cohort" / "початок програми" — доречні.

## Local dev workflow — ЗАВЖДИ

Локальна розробка йде на ізольованій Neon-гілці `dev`. Pre.uimp ізольований у власний Neon-проєкт `uimp-pre` 2026-05-21 — більше не пише в прод.

**Три повністю окремі БД:**
- `next dev` (localhost) → Neon branch **`dev`** на проєкті `lms-platform` (`ep-sparkling-wave-alq11hyy`), креди в `.env.local` (gitignored).
- Гілка `pre-production` → Vercel preview на pre.uimp.com.ua → **окремий Neon-проєкт `uimp-pre`** (`ep-proud-paper-aliphx2d`), env vars у Vercel scope=Preview.
- Гілка `main` → Vercel prod на uimp.com.ua → **прод Neon** проєкт `lms-platform` (`ep-odd-night-alip82dn`), env vars scope=Production.

**Vercel env vars** (Settings → Environment Variables):
- `DATABASE_URL` × 2: Production → прод-pooled; Preview → pre-pooled.
- `DIRECT_URL` × 2: Production → прод-direct; Preview → pre-direct.
- Прод- і pre-credentials повністю окремі.

**Перевірка до якої БД конектиться який deploy:**
- Локально: `node scripts/whoami-db.mjs` (host/dbName/tag/users count).
- Runtime (pre/prod): `GET /api/admin/db-info` (admin-only, повертає host/tag/vercelEnv/vercelGitBranch).

**Зовнішні інтеграції — спільні між pre і prod:**
- **WayForPay** — той самий merchant, callback URL динамічний з host header (pre.uimp callback → пише у pre-БД).
- **Telegram bot** — один токен/webhook зареєстрований на uimp.com.ua → pre-події приходять на прод-сервер і безпечно відхиляються (subscription не знайдеться у прод-БД).
- **SendPulse** — фіксований Events URL, тестові оплати на pre реєструють студентів у проді-SP-кабінеті (свідоме рішення для end-to-end тестування воронки).

**Git flow (обов'язковий):**
1. Зміни → тест локально (`npm run dev`, працює з dev-branch даних).
2. Коли ок → коміт → `git push origin main:pre-production` → фінальний тест на pre.uimp.com.ua **в окремій pre-БД, без впливу на прод**.
3. `git push origin main` → деплой на uimp.com.ua.

### Env loading — три entry point-и

Будь-який код, що читає `DATABASE_URL`, проходить через один із трьох шляхів:

| Entry point | Що читає env | Як сконфігуровано |
|---|---|---|
| `next dev` / runtime | Next.js framework auto-load: `.env.local > .env` | вбудовано, нічого не робити |
| Prisma CLI (`migrate`, `studio`, `db push`) | Тільки `.env` за замовчуванням | обгорнуто в `npm run db:*` через `dotenv-cli` |
| Standalone `.mjs` скрипти в [scripts/](scripts/) | Через [scripts/_db.mjs](scripts/_db.mjs) singleton | всі 10 скриптів імпортують `prisma` звідти |

**Команди для Prisma CLI** (ЗАВЖДИ через `npm run db:*`, не напряму `npx prisma`):
- `npm run db:status` — статус міграцій
- `npm run db:migrate` — `prisma migrate dev` (створює нову міграцію)
- `npm run db:deploy` — `prisma migrate deploy` (застосовує існуючі)
- `npm run db:studio` — Prisma Studio
- `npm run db:push` — `prisma db push`
- `npm run db:seed` — `prisma db seed` (виконує [prisma/seed.ts](prisma/seed.ts) через `tsx`)

**Команди для скриптів:** `node scripts/xxx.mjs` — просто запускай, `_db.mjs` розрулює env автоматично.

### Scripts architecture

Всі `.mjs` скрипти в [scripts/](scripts/) мають імпортувати prisma із shared helper, а НЕ створювати `new PrismaClient()`:

```js
import prisma from './_db.mjs';
// ...
```

**Чому `_db.mjs` робить `config({ override: true })`:** `@prisma/client` має власний `dotenv` auto-load на import-time (читає `.env` → встановлює prod-URL у `process.env`). Оскільки ES-імпорти hoisted, це відбувається **до** того як `_db.mjs` викликає свій `config()`. Без `override: true` dotenv не перезапише prod-URL і скрипти б'ють у прод. НЕ ПРИБИРАЙ `override: true` з `_db.mjs` — це не косметика, а load-order-фікс.

**`lib/prisma.ts`** (для Next.js runtime) `override` НЕ потрібен, бо Next.js вантажить env **до** імпорту Prisma.

### Коли треба проти прода локально (рідко, для діагностики)

Тимчасово закоментувати `DATABASE_URL`/`DIRECT_URL` у `.env.local` (fallback на `.env`). Тільки readonly-перевірки, НЕ мутувати. Після — розкоментувати.

### Reset dev-branch

Neon console → Branches → `dev` → "Reset from parent" (синхронізує з прод-даними). Корисно коли на dev-branch накопичилось тестове сміття.

## Frozen bundle designs — DO NOT modify without explicit request

Ці дизайни пакетів затверджені користувачем. НЕ міняти розміри/пропорції/CSS без явного прохання.

1. **1 пакет з 2 курсами** (full layout) — `BundleCard.tsx`, `courses.length === 2` + 1 пакет.
2. **2 пакети по 2 курси** (compact) — 2-col grid з `courses.length === 2`.
3. **3 пакети по 2 курси** (compact, 3-col grid) — кожен пакет з 2 курсами.
4. **1 пакет DISCOUNT з 3 платними** (full, `grid-cols-3`) — внутрішня сітка заморожена.
5. **1 пакет DISCOUNT з 4 платними** (full, `2×2 grid`) — лейаут заморожений.
6. **Пакет FIXED_FREE з 1 безкоштовним курсом (1 або 2 платних)** — блок 625px, grid-cols-2: FreeMini `equalPair` + CTA-картка з 🎯 ГОТОВИЙ НАБІР badge, hero gradient ціна, кнопка "Купити пакет" `text-[18px] px-4 py-3 max-w-[90px]` в 2 рядки центровано. Стандартний нижній Price+CTA прихований. marginBottom: 0 на free-row.
7. **Пакет FIXED_FREE з 2 безкоштовними** — gift-row 2-col grid + Price+CTA.
8. **Нижній Price+CTA блок** (86% ширини, amber gradient + golden CTA з halo) — заморожений.
9. **Пакет 🎲 Безкоштовний на Вибір з 1 платним + 3 безкоштовних на вибір** — гілка `isLargePaid` (ширина 58%/64%, h4 до 32px, опис 17px, прайс-смужка 9×16 padding + число 21px, hover free-карток з `translateY(-2px) !important` + light shadow). Всі три free-картки однакової висоти через flex-chain. Нижній Price+CTA — стандартний frozen блок (без maxWidth override, ширина за `width: fit-content` з JSX, скрипт CTA не торкає — rule 19).
10. **Пакет 🎲 Безкоштовний на Вибір з пулом = 2** (1 чи 2 платних + 2 на вибір) — `grid-cols-1 sm:grid-cols-2` free-row, toggle-вибір, dim/wax-seal/shimmer ефекти, нижній Price+CTA стандартний. Реюзає hover CSS + `isLargePaid` розміри.
11. **Пакет 🎲 Безкоштовний на Вибір з пулом = 4** (2 платних + 4 на вибір) — обгортка **1250px**, ряд платних 705px (центр), 4 free `sm:grid-cols-2 lg:grid-cols-4` повна ширина. Платні — гілка `isMidPaid` (h4 до 22px, опис 14px, іконка 36). Free — `slim={true}` (паддінг 20×18, h4 до 16px, опис 11px, minHeight 4 рядки). H3 заголовок — `paddingLeft/Right: clamp(60px, 9%, 110px)` (починається з середини відступу між краєм блоку і краєм курсів).
12. **Пакет 2 платних + 1 або 2 безкоштовних — уніфікований isPairLayout** — обгортка 745px, `isPairLayout` + `isEqualPair`. Безкоштовні картки `equalPair={isPairLayout}` (паддінг 22×22×20, minHeight прибрано). Benefits text 8.5px. Price+CTA: стандартний frozen блок з `justifyContent: space-between` + `flexWrap: nowrap`, кнопка `alignSelf: flex-end` `py-4 sm:py-5`. **Скоуп**: CHOICE_FREE 2+1, CHOICE_FREE 2+2, FIXED_FREE 2+2. **FIXED_FREE 2+1** і **FIXED_FREE 1+1** — НЕ цей кейс, перекрито пунктом #6 (inline CTA-card 625px).
13. **Пакет DISCOUNT з 2 платними курсами** — блок 625px, Price+CTA `maxWidth: 480px`, savings pill `💰 Економія` в **amber** (не emerald): bg `rgba(212,168,67,0.12)`, border `0.35`, text `rgba(242,199,109,0.9)`. Кнопка "Купити пакет" `[&>button]:!py-[18px] sm:[&>button]:!py-[22px]` (вища за дефолт). **Benefits-смужка** (isDiscount2Paid, спільна для DISCOUNT 2-paid і 3-paid): іконка 11px, текст 9px (8px якщо length > 16, для "Підтримка кураторів"), gap 2 padding 8×3, nowrap+ellipsis.

## Кольори ЕКОНОМІЯ/SAVINGS

Emerald (`#059669`, `#6ee7b7`) виключено з палітри для "Економія"/"Savings" акцентів. Використовувати **amber** `rgba(212,168,67,...)` / `#D4A843` / `#F2C76D`. Emerald OK для семантики "Безкоштовно/Подарунок" (type pill, У ПОДАРУНОК footer).

## Auto-title BundleForm (CHOICE_FREE)

- `choicePickN >= 2`: `"{paid} та {N} Безкоштовних на вибір {free1, free2, ...}"` (коми між всіма).
- `choicePickN === 1`: `"{paid} та на вибір {free1 або free2 або ...}"` (стара поведінка).
- Реалізація: [BundleForm.tsx:322-340](app/dashboard/admin/bundles/_components/BundleForm.tsx#L322-L340).

## Draft toast

`#bundle-toast-slot` в [new/page.tsx](app/dashboard/admin/bundles/new/page.tsx) і [[id]/page.tsx](app/dashboard/admin/bundles/%5Bid%5D/page.tsx) — `fixed top-36 right-5 z-30` (під floating DashboardBackButton).

Деталі кожного кейсу — в [memory/](C:\Users\Shapo\.claude\projects\c--Users-Shapo-lms-platform\memory\) (`feedback_bundle_*_frozen.md`).

## Bundle title — no clamp

`<h3>` заголовок пакета НЕ обрізати (без `WebkitLineClamp`, `ellipsis`, `maxHeight`).

## CHOICE_FREE selected-індикатор — UIMP branded wax seal

Коли користувач вибирає безкоштовний курс у CHOICE_FREE пакеті (будь-який pool size), картка отримує:
1. **Amber ring** `#D4A843` навколо картки (через `highlightColor` prop FreeCourseMini — замість старого emerald `#059669`)
2. **Branded wax seal** у правому верхньому куті: кремово-білий круг 48×48 з золотим rim (`1.5px rgba(164,122,40,0.65)`) і UIMP лого всередині (`/logo-white.png`, 38×38, `mixBlendMode: multiply` щоб білий фон лого зливався з кремовим фоном медальйону).

Реалізація: [BundleCard.tsx:602-621](app/[locale]/courses/_components/BundleCard.tsx#L602-L621). Entrance animation `bundleSealIn` збережена (scale+rotate -6°). Зелений `checkmark` видалено (користувач вважав його не-преміальним).

## Solo paid card — max 390px

Якщо в пакеті один ряд має ≥3 курсів, а інший ряд рівно **1 курс** — той одиночний курс не може бути ширшим за **390px**. Застосовується до paid `<Link>` через `maxWidth: 390` коли `courses.length === 1 && freeCourses.length >= 3` ([BundleCard.tsx:314](app/[locale]/courses/_components/BundleCard.tsx#L314)).

Скоуп: CHOICE_FREE/FIXED_FREE 1+3 і 1+4. НЕ застосовується до 1+1, 1+2, 2+N, DISCOUNT-only лейаутів.

## Уніфікований CTA-блок (frozen, всі бандли)

CTA-блок ідентичний у всіх бандлах (перекриває попередні frozen-конфіги #11 640px / #12 isPairLayout py-4+flex-end / #13 DISCOUNT-2-paid 480px+py-[22px]):

- **width**: `510px` (фіксована)
- **minHeight**: `104px`
- **padding**: `11px clamp(18px, 2.4vw, 26px)` (full) / `8px 16px` (compact)
- **Центрування**: `marginLeft: auto, marginRight: auto, marginTop: auto` (притискається до низу пакета)
- **Layout**: `display: flex, alignItems: center, justifyContent: space-between, flexWrap: nowrap`
- **gap**: `clamp(28px, 4vw, 48px)` (full) / `20px` (compact)

Кнопка "Купити пакет":
- `text-[17px] sm:text-[19px]`, `px-10 sm:px-[58px]`, `py-[15px] sm:py-[19px]`, `gap-2.5 sm:gap-3`
- `whitespace-nowrap` (гарантовано 1 рядок)
- Button-wrapper має `marginRight: 16` (кнопка зсунута ліворуч від правого краю CTA на 16px)
- Amber gradient BG + golden halo shadow — без змін

Pill **💰 Економія: X грн** — показується на ВСІХ бандлах:
- DISCOUNT: `savings = sum(paid) − bundle_price`
- FIXED/CHOICE: `giftValue = sum(freeCourses.price)` — вартість подарункових курсів

Реалізація: [BundleCard.tsx:670-780](app/[locale]/courses/_components/BundleCard.tsx#L670-L780). Auto-tuner CTA НЕ торкає (rule 19).

**Виняток (Inline square CTA-card)** — коли в ОСТАННЬОМУ ряду пакета рівно 1 курс, замість нижнього rectangle CTA використовується inline квадратна CTA-картка (🎯 ГОТОВИЙ НАБІР badge, hero ціна, кнопка "Купити пакет"), яка стоїть ПОРЯД з цим одним курсом у grid-cols-2. Нижній rectangle CTA прихований. Поточні кейси: FIXED_FREE з 1 безкоштовним (1+1, 2+1, 3+1, ...).

## Bundle auto-tuner заморожено

Файл [app/[locale]/courses/_components/bundleAutoTuner.ts](app/[locale]/courses/_components/bundleAutoTuner.ts) з 37 правилами для пакетів — **не редагувати** без явного прохання. Також не чіпати `data-bundle-*` маркери в [BundleCard.tsx](app/[locale]/courses/_components/BundleCard.tsx) та пов'язані CSS variables.

## Dashboard — uk-only

`/dashboard/*` свідомо не локалізується, тільки укр.

## Admin Платежі / Логи — нейминг колонок Тип/Вид

Симетрична таблиця між `/dashboard/admin/payments` (Тип / Вид) і `/dashboard/admin/payment-logs` (Тип / Вид). Назви мають збігатись у обох views.

| Продукт | Тип | Вид |
|---|---|---|
| Курс | Курс | назва курсу |
| Пакет | Пакет | 📦 назва пакету |
| Yearly (plan=YEARLY) | Річна програма | Річна підписка |
| Monthly РАЗОВА (autoRenew=false) | Річна програма | Місячна на 1 міс. |
| Monthly АВТОПЛАТІЖ (autoRenew=true) | Річна програма | Місячна Автоплатіж |
| Конектор | Гра | 🧩 Конектор |

Спелінг продукту — **"Конектор"** (1 н), не "Коннектор". Виняток: коментарі в [BundlesView.tsx](app/dashboard/admin/bundles/_components/BundlesView.tsx) і [BundleForm.tsx](app/dashboard/admin/bundles/_components/BundleForm.tsx) — там "Коннектор" означає CSS-з'єднувач rail↔form, інше значення.

Реалізація:
- Платежі productLabel: [payments/page.tsx:46-51](app/dashboard/admin/payments/page.tsx#L46-L51) і [page.tsx:86](app/dashboard/admin/payments/page.tsx#L86).
- Логи resolveProductName: [payment-logs/page.tsx:117-133](app/dashboard/admin/payment-logs/page.tsx#L117-L133).
- TypePill labels: [PaymentsView.tsx:329-334](app/dashboard/admin/payments/_components/PaymentsView.tsx#L329-L334) і [PaymentLogsView.tsx:495-500](app/dashboard/admin/payment-logs/_components/PaymentLogsView.tsx#L495-L500).

Filter dropdown в Платежах і таб у Логах для конектора використовують label **"Конектор"** (specific product), а не "Гра" — тому що в БД одна категорія, фільтрація по "Гра" поки що еквівалентна "all-connectors".

## Admin/Manager test price — 1 ₴ (2 ₴ для yearly)

Для ролей `ADMIN` і `MANAGER` оплата через WFP завжди йде за символічною ціною **1 ₴** (для Річної програми `yearly` plan — **2 ₴**, бо WFP відхиляє 1 ₴ на цьому продукті). Логіка: [app/api/wayforpay/route.ts:56-60](app/api/wayforpay/route.ts#L56-L60). Перевіряється через `session.user.role` на сервері — клієнт підробити не може. Призначення: тестування callback-флоу (SendPulse events, enrollment upsert, листи) без реальних списань. Якщо в `Payment.amount = 1` для bundle/course або `= 2` для yearly — це адмін/менеджер-тест, а не реальний продаж.

## Річна програма — підписка + автосписання

Повноцінна підписка з контролем на нашій стороні. Деталі:

- **Модель даних**: `YearlyProgramSubscription` + `YearlyProgramSubscriptionEvent` в [schema.prisma](prisma/schema.prisma); лінк на `Payment.yearlyProgramSubscriptionId`.
- **Плани**: `YEARLY` (15000 грн, доступ 365 днів) і `MONTHLY` (2200 грн, разова або автосписання). Місячний графік — **сітка модулів набору**: 9 модулів по календарному місяцю від `cohort.startDate` (для старту 01.09: вересень = модуль 1 … травень = модуль 9). Оплата всередині модуля покриває САМЕ цей модуль, незалежно від дня; наступні платежі/списання — у перший день наступних модулів. Сітка однакова для разових і автоплатежу; пізній покупець починає з пізнішого модуля і має менше слотів (`totalSlots = 9 − firstSlot`, купив у жовтні → 8 платежів). Правило краю: платіж менш ніж за 24 год до кінця модуля зараховується вже в наступний. Єдине джерело правди — `monthlySchedule` / `cohortSlotIndex` у [lib/yearlyProgramAccess.ts](lib/yearlyProgramAccess.ts); «9 − щось» ніде більше не рахувати, тести — [lib/yearlyProgramAccess.test.ts](lib/yearlyProgramAccess.test.ts) (`npm test`).
- **Статуси**: `PENDING` → `ACTIVE` → `GRACE` → `EXPIRED` / `CANCELLED`. Тривалість grace **конфігурується з адмінки** — ключ `yearlyGraceDays` в `AppSetting` (читається через `getYearlyGraceDays`, межі `YEARLY_GRACE_MIN_DAYS`…`YEARLY_GRACE_MAX_DAYS`); `YEARLY_PROGRAM_CONFIG.graceDays` — лише fallback, коли рядка в БД ще немає. Кількість днів НЕ хардкодити в текстах листів, FAQ і UI — брати з налаштування. Зміна впливає тільки на нові переходи ACTIVE→GRACE: у вже наявних записів межа зафіксована в `gracePeriodEndsAt`. Мінімум — **1 день** (`YEARLY_GRACE_MIN_DAYS`). При 1 дні розклад визначений явно: у день закінчення — лист «сьогодні останній день» і перехід у GRACE, наступного ранку — закриття доступу і лист про закриття; листа «пільговий період почався» при grace < 2 днів разова оплата НЕ отримує (`graceStartDecision` у [lib/yearlyProgramReminderSchedule.ts](lib/yearlyProgramReminderSchedule.ts)), автоплатіж — отримує свій «списання не пройшло».
- **Флоу перший платіж**: [CoursePurchaseModal](components/CoursePurchaseModal.tsx) → `/api/wayforpay` детектить префікс `yearly-program_` / `yearly-program-monthly_` через [yearlyProgramConfig.ts](lib/yearlyProgramConfig.ts) → створює/знаходить підписку (`PENDING`), для MONTHLY додає `regularOn=1, regularMode=monthly, dateNext, dateEnd` у payload (токенізація + автосписання на стороні WFP). `dateNext` = якір + 1 місяць, де **якір = початок модуля**, який покриває цей платіж (`cohortModuleStart(cohort, cohortSlotIndex(cohort, now))`, а якщо сплачено наперед — перший непокритий модуль). Тому дата списання у всіх однакова — день старту набору (набір 05.09 → списання 5-го числа), а не день покупки; `dateEnd` = початок останнього модуля набору + буфер. Поля `dateBegin` у Purchase WFP не існує — не використовувати.
- **Назва товару для WFP**: `productName` у Purchase береться з `YEARLY_PROGRAM_CONFIG.yearlyProductLabel` / `monthlyProductLabel` — це те, що клієнт бачить у віджеті оплати, в листах WayForPay («Опис») і в квитанції. НЕ підставляти туди `yearlyOrderPrefix`/`monthlyOrderPrefix` (їх парсить callback) чи `sendpulseEventSlug` — це технічні рядки.
- **Callback**: `handleYearlyProgramCallback` в [callback/route.ts](app/api/wayforpay/callback/route.ts) — для `Approved` активує підписку, продовжує `expiresAt`, зберігає `recToken`. Для рекурентних callback-ів (orderReference не знайдено) — резолвить підписку по батьківському orderReference (`_WFPREG`), далі по email case-insensitive, і створює новий Payment із лінком на неї.
- **Автоплатник зі зламаним списанням доплачує сам.** Rule 2 у `/api/wayforpay` («спочатку скасуйте автосписання») НЕ діє, коли підписка в `GRACE` або `failedChargeCount > 0` і оплата РАЗОВА — предикат `autopayAllowsManualTopUp` у [lib/yearlyProgramRenewState.ts](lib/yearlyProgramRenewState.ts), спільний для роуту, панелі поновлення і cron-листів. Відкриття такої оплати знімає WFP-правило і ставить `autoRenew=false` (гілка downgrade, подія `autorenew_downgraded` з `reason: failed_autopay_manual_topup`), щоб WFP не списав той самий модуль вдруге. Cyclical-листи (`cyclical-*`) несуть персональну кнопку `{payUrl}`, як і manual. Автоплатник у GRACE отримує cyclical-листи ЗАВЖДИ (не лише при відмові банку); перше речення `{reasonLine}` — правдива причина з `autopayGraceReason` ([lib/yearlyProgramReminderSchedule.ts](lib/yearlyProgramReminderSchedule.ts)): списання не пройшло / правила у WFP немає / графік зсунуто.
- **Персональне посилання (renew): кілька модулів наперед і автоплатіж.** Студент за посиланням обирає N модулів одним платежем (1…залишок своїх слотів, `maxPrepayModules`) АБО ставить галочку «Підключити автоплатіж» — разом не можна (400 `modules_with_autopay`). Платіж зберігає `Payment.moduleCount` = N і займає N слотів сітки (`paidPaymentSlotDates`); сума = N × ціна модуля (адмін/менеджер — 1 ₴ × N), промокод на N>1 не діє, понад залишок — 409 `monthly_modules_exceed`. Будь-яку лічбу «скільки модулів сплачено» робити через `paymentModuleCount`, а не кількістю рядків; сума одного списання автоплатежу = `amount / paymentModuleCount`. Варіанти й дати для панелі рахує `resolveRenewState` (`options`, `autopay`). Автоплатіж за посиланням ставить `regularOn` з тим самим якорем сітки (`purchaseAnchorSlot`); у зламаного автоплатника старе правило WFP знімається і ставиться нове (`resubscribe_broken_autopay`). Посилання діє до кінця набору + grace (`renewTokenExpiresAt`, нижня межа 45 днів); видані раніше 45-денні працюють до свого строку.
- **⚠️ SendPulse-подія з callback-а НЕ шлеться.** Оплата НЕ відкриває доступ до платформи — відкриття відкладене до запуску набору і робиться централізовано: `executeLaunchLoop` (кнопка «🚀 Запустити програму»), `runExtraLaunchForSubscription` (оплата після запуску — «пізній покупець», викликається автоматично з callback-а, і вручну кнопкою «🎯 Екстра Запуск») та крок `heal_unopened` денного cron-а (добирає тих, кому доступ не відкрився). У callback-у на цьому місці стоїть маркер `sendpulse:deferred_until_launch`. До запуску студент отримує лише generic welcome-лист без креденшилів. Якщо десь бачиш «callback шле SendPulse event» — це застарілий опис.
- **Cron**: [/api/cron/yearly-subscriptions](app/api/cron/yearly-subscriptions/route.ts) щодня о 04:00 — `ACTIVE→GRACE` при `expiresAt<now`, `GRACE→EXPIRED` після grace-періоду (закриття в SendPulse подією воронки `closeAccessViaEvent` → `yearly-program-close`, студент лишається на курсі з домашніми; кік з Telegram-каналу — за перемикачем `kickOnExpire`). Для MONTHLY з автоплатежем крок `autopay_precharge_notice` шле власний лист «Скоро черговий платіж» за 3 дні до дати з `wfpNextChargeAt` (шаблон `precharge-notice`); дедуп — поле `autopayNoticeSentFor` (дата списання, про яке вже попередили), тому перенесення графіка у WFP автоматично відкриває нове попередження. Ланцюг нагадувань: за 3 дні до закінчення → за 1 день (`manual_before_expiry_1d`, прапорець `reminderSent1d`, шаблон «За 1 день до дати закінчення») → у день закінчення → grace-start (grace ≥ 2 дні) (наступним добовим проходом) → mid (якщо grace ≥5 днів) → last (≥3 днів) → лист про закриття. Із перших трьох (за 3 дні / за 1 день / останній день) за один прохід іде не більше одного — найпізніший із дозрілих, ранніші позначаються спожитими без листа (`manualStepAction`). Авторизація `Authorization: Bearer ${CRON_SECRET}`.
- **SendPulse Education API**: OAuth2 (`SENDPULSE_API_KEY` + `SENDPULSE_SECRET_KEY` в `.env`), токен кешується на 1 год. `studentId` знаходиться через `POST /students/by-course/{courseId}` пошуком по email.
- **Закриття доступу — подією, не видаленням.** `DELETE /students/{studentId}/{courseId}` (`closeAccessInCourse`) стирає домашні, тому лишився ЛИШЕ на «Видалити» і повному рефанді. Cron GRACE→EXPIRED і «Закрити доступ» шлють `closeAccessViaEvent` (`product_name` = `yearly-program-close`); повторне відкриття («Відкрити знову», запуск, екстра-запуск, `heal_unopened`) через `openYearlyAccessInSendpulse` шле `yearly-program-reopen`, якщо за журналом підписки останнім було закриття подією (`access_closed` з `metadata.spCloseMethod = 'event'`, рішення — [lib/yearlySendpulseAccess.ts](lib/yearlySendpulseAccess.ts)), інакше звичайну реєстрацію `yearly-program`.
- ⚠️ **У кабінеті SP потрібні дві гілки автоворонки «Оплата курсу з сайту»**: `product_name = yearly-program-close` → «Курси → Змінити обмеження часу → Закрити доступ» і `yearly-program-reopen` → «Змінити обмеження часу → Без обмежень». Без них подія нічого не зробить — доступ лишиться відкритим (а повернення не спрацює). Фільтр гілки `yearly-program` має бути «дорівнює», не «містить», інакше нові події реєструватимуть студента вдруге.
- **Env**: `SENDPULSE_YEARLY_COURSE_ID` — числовий ID курсу в SendPulse (треба заповнити з кабінету SendPulse → Автоматизація → Онлайн-курси → URL). Без нього закриття в SendPulse пропускається; локальне `EXPIRED` ставиться все одно. `WAYFORPAY_MERCHANT_PASSWORD` — для `regularApi REMOVE` при скасуванні.
- **Адмінка**: `/dashboard/admin/yearly-program` — таблиця з KPI, фільтрами (план/статус/пошук), expandable row (клік по chevron) з трьома панелями: **Дії** (Продовжити/Скасувати автосписання/Закрити доступ/Відкрити знову/Видалити — POST на `/api/admin/yearly-program/[id]`; «🚫 Скасувати автосписання» (`cancel_autopay`) лише знімає WFP-правило і ставить `autoRenew=false` — статус ACTIVE/GRACE, Telegram і SendPulse без змін, далі йде ланцюг нагадувань разової оплати; повне припинення — «Закрити доступ» або «Деактивувати»), **Платежі** (список orderReference+сума+статус), **Події** (повний лог з `YearlyProgramSubscriptionEvent`). Endpoint `GET /api/admin/yearly-program/[id]/details` тягне все це разом.

### Річна програма — Telegram-канал (інтеграція з Telegram bot API)

Опціональна привʼязка приватного Telegram-каналу/групи до Річної. Бот UIMP має бути доданий у канал як адмін з правом «Запрошувати користувачів» (Invite Users). Налаштовується кнопкою «📡 Telegram-канал» у toolbar `/dashboard/admin/yearly-program`. Зберігається у [YearlyProgramTelegramSetting](prisma/schema.prisma) (singleton row, `id="singleton"`).

**Два toggle-и працюють в парі — за замовчуванням обидва ON:**

1. **`autoAdd` — «Автоматично додавати до Telegram-каналу»** = «дати посилання».
   Після успішної оплати Річної (callback) система викликає Telegram bot API → генерує **одноразове** invite-посилання (`creates_join_request: true` якщо joinRequestMode ON) → зберігає у `YearlyProgramSubscription.telegramInviteLink` → вкладає в welcome-лист як кнопку. Якщо OFF — лист піде без посилання, менеджер додає вручну з панелі підписки.

2. **`joinRequestMode` — «Канал у режимі заявок на вступ»** = «не пустити чужих».
   Захист від «витоку» invite-посилань (студент може форварднути своє). Коли студент клікає на invite-link, замість того щоб одразу зайти в канал, він створює **заявку**. Webhook [/api/telegram/yearly-program-webhook](app/api/telegram/yearly-program-webhook/route.ts) ловить `chat_join_request` → автоматично approve-ить тільки якщо invite_link збігається з `telegramInviteLink` чинної підписки, інакше decline. **Передумова**: у самому Telegram-каналі має бути увімкнено «Заявки на вступ» (Адмін → Запрошення → **Підтвердження адміна**) — без цього налаштування з боку Telegram, наш toggle ефекту не дає.

**Зв'язка**: AutoAdd шле invite студенту, JoinRequestMode фільтрує тих, хто прийде по цьому invite. Зазвичай використовуємо обидва разом для повного автоматичного pipeline-у. Менеджер може тимчасово вимкнути будь-який toggle (наприклад, якщо канал відкритий для всіх або під час технічного обслуговування).

3. **`kickOnExpire` — «Вилучати з каналу при закритті доступу за несплату»** — за замовчуванням **OFF** (рішення Інституту 08.10.2026).
   Живе не в `YearlyProgramTelegramSetting`, а в `AppSetting` `yearlyTelegramKickOnExpire` (1/0, читання — `getYearlyTelegramKickOnExpire` у [lib/yearlyProgramConfig.ts](lib/yearlyProgramConfig.ts)). Керує ЛИШЕ кроком cron-а GRACE→EXPIRED: ON — permanent-кік (ban + revoke invite); OFF — людина лишається в каналі, закривається лише SendPulse, у «Подіях» пишеться `telegram_kick_skipped` (`reason: setting_off`). Ручні дії (`close_access`, `delete`, `tg_kick*`) і повний рефанд кікають незалежно від перемикача.

**Env**: `TELEGRAM_BOT_TOKEN` (бот UIMP), `TELEGRAM_YEARLY_WEBHOOK_SECRET` (для валідації webhook-ів). Налаштовуються через [scripts/setup-yearly-program-telegram-webhook.mjs](scripts/setup-yearly-program-telegram-webhook.mjs).

**Preview (pre.uimp) не чіпає бойовий канал.** pre працює з тим самим ботом і скопійованим `chatId`, що й прод, тому будь-який тестовий кік/invite/revoke бив би по реальних людях. На будь-якому Vercel-середовищі, де `VERCEL_ENV` заданий і ≠ `production`, **мутуючі** виклики Telegram API заглушені — див. `isReadOnlyEnv` у [lib/telegram.ts](lib/telegram.ts) (бот UIMP: `banChatMember`, `unbanChatMember`, `createChatInviteLink`, `revokeChatInviteLink`, `approveChatJoinRequest`, `declineChatJoinRequest`) і [lib/telegramConnector.ts](lib/telegramConnector.ts) (бот @connectorgame_bot: `sendMessage` менеджерам). Виклик логується і повертає правдоподібну заглушку, тож флоу проходить до кінця. Інвайти, згенеровані на pre, мають вигляд `https://t.me/+PREVIEW-STUB-NOT-A-REAL-LINK-…` — вони осідають у pre-БД і потрапляють у листи як звичайна кнопка, тому побачивши такий лінк, знай: це не збій, а заглушка. Read-only методи (`getChat`, `getChatMember`, `getMe`, `getWebhookInfo`) працюють скрізь. **Localhost** (`VERCEL_ENV` не заданий) працює з реальним API — там своя dev-БД і свідомі тести, тож перед локальними експериментами з каналом підміняй токен.

Палітра `Savings`-елементів — amber, не emerald (Правило вже зафіксоване вище для пакетів, стосується і цієї секції).

## Конектор — зупинка продажу з адмінки

Стан продажу гри живе в singleton `ConnectorSalesSetting` ([lib/connectorSales.ts](lib/connectorSales.ts), API `POST /api/admin/connector/sales`, редагування гри — перший рядок вкладки «Товари» в розділі адмінки «Поліграфія» (`/dashboard/admin/connector`, раніше розділ звався «Конектор»); на вкладці «Замовлення» лише тонке нагадування, якщо продаж зупинено або залишок 0). Коли `paused=true`: на `/games` і `/links/connector` замість «Замовити» — неактивна кнопка і необовʼязковий рядок пояснення, **тексти окремі на кожну мову** (uk/en/pl, `connectorSalesForLocale`): порожня кнопка → дефолт для цієї мови (`CONNECTOR_PAUSED_LABEL_DEFAULT`), порожнє пояснення → рядка нема (українське іншим мовам не підставляти); `POST /api/connector` відповідає 409 `sales_paused` для не-адмінів (ADMIN/MANAGER проходять для тестів). Відсутній рядок = продаж відкритий; збій БД = відкритий (fail-open, як і ціна).

## Поліграфія — каталог товарів і замовлення з кількома позиціями

Розділ `/games` у меню називається «Поліграфія» (EN «Printed Goods», PL «Poligrafia»): гра «Конектор» + товари каталогу (наліпки тощо). URL лишився `/games`.

- **Каталог** — таблиця `PrintProduct` (назва/опис uk/en/pl, початкова ціна, фото, `active`, `paused` + тексти паузи на 3 мови). Адмінка: розділ «Поліграфія» (`/dashboard/admin/connector` — URL той самий, раніше розділ звався «Конектор»), вкладка «Товари» ([ProductsTab.tsx](app/dashboard/admin/connector/_components/ProductsTab.tsx), API `/api/admin/print-products`, лише ADMIN). Видалення немає — товар ховають (`active=false`). Порожній переклад назви/опису → показується український; порожнє пояснення паузи → рядка нема (як у Конектора). На `/games` докладний блок товару розгортається по «Докладніше», а не показаний завжди.
- **Лист «товар без перекладу»**: створення товару або збереження, що змінило українські назву/опис/текст кнопки чи пояснення паузи (для гри — `POST /api/admin/connector/sales`), коли бракує EN чи PL перекладу, шле сповіщення «Поліграфія: товар без перекладу — <назва>» (лист: яких полів і мов бракує, українські тексти, кнопка в адмінку; Telegram — назва, чого бракує, посилання) через `notifyStaff('catalog', …)` — менеджерам з увімкненим «🌐 Товари без перекладу» у вкладці «Менеджери» (див. «Службові сповіщення персоналу» нижче), а нікого — запасним шляхом на env `PRINT_NOTIFY_EMAILS` (через кому; без нього — `edu@uimp.com.ua`). Ціна, залишок, фото, самі переклади лист не шлють; збій листа збереження не ламає. «Бракує» = українське непорожнє, переклад порожній — чиста функція `missingTranslations` у [lib/printTranslations.ts](lib/printTranslations.ts) (можна в клієнт; нею ж адмінка позначає товари без перекладу), відправка — `sendMissingTranslationsEmail` у `lib/printStock.ts`.
- **Службові сповіщення персоналу** (поза замовленнями): `notifyStaff(topic, { subject, html, telegramText, attachments?, replyTo? })` у [lib/staffNotifications.ts](lib/staffNotifications.ts), теми `'gifts'` (сертифікати: куплено на консультації, повернення коштів, доступ не видано) і `'catalog'` («товар без перекладу»). Отримувачі — ті самі `KonektorManager`, що й для замовлень: головний вимикач `enabled` + тема (`notifyOnGifts` / `notifyOnCatalog`, типово false) + канали (пошта `sendEmail`, Telegram ботом @connectorgame_bot через `sendConnectorMessage` — на preview заглушений, з вимикачами `emailEnabled` / `telegramEnabled`). Нікого з темою і робочим каналом (або збій БД) — **запасний шлях**: лише лист на env теми (`GIFT_NOTIFY_EMAILS` / `PRINT_NOTIFY_EMAILS`), без env — `edu@uimp.com.ua`. Правило вибору — чиста `planStaffDelivery` у [lib/staffNotificationRules.ts](lib/staffNotificationRules.ts) (спільна для сервера й адмінки, тести — `npm run test:staffnotify`). Не кидає, повертає підсумок. Адмінка «Менеджери» має перемикачі «🎁 Сертифікати» / «🌐 Товари без перекладу» і над списком рядок, куди зараз іде тема без отримувачів (адреси віддає `GET /api/admin/connector-managers` у `staffFallback`; env у клієнт не йде). Нове службове сповіщення — нова тема в `STAFF_TOPICS` + колонка, не окремий env.
- **Конектор у каталозі НЕ лежить**: його ціна — `CategoryPromoOverride` (category `connector`), зупинка продажу — `ConnectorSalesSetting`. У замовленні він — позиція з `productId = null`.
- **Ціни й промокоди — один механізм для гри й товарів**: запис `CategoryPromoOverride` з категорією `connector` (гра) або `print:<id товару>` (ціна, стара/перекреслена ціна, два промокоди з фіксованою ціною і вікном дії). Редагується в адмінці «Курси» (`/dashboard/admin/courses`): рядок «Гра Конектор» і під ним рядок кожного товару (🛍, приховані — з позначкою «приховано»), той самий `CategoryRow` і API `/api/admin/category-promo/[category]` (історія — «Історія змін»). Чинна ціна = ціна із запису, а без неї — запасна: `CONNECTOR_DEFAULT_PRICE` для гри, `PrintProduct.price` для товару (початкова, задається лише при створенні товару; `PATCH /api/admin/print-products` поле `price` ігнорує, у «Товарах» ціна — лише для читання з посиланням у «Курси»). Формула — `resolveItemPricing` у [lib/printPricingRules.ts](lib/printPricingRules.ts) (чисті правила, можна в клієнт; тести — `npm run test:printpricing`), читання з БД — ЄДИНЕ `getPrintItemPricing` у [lib/printProducts.ts](lib/printProducts.ts): з нього беруть `/games` (ціна й перекреслена стара ціна товару), список «Товарів», `/api/promo/validate` і `POST /api/connector`.
- **Замовлення** — той самий `ConnectorOrder` + позиції `ConnectorOrderItem` (знімок назви й ФАКТИЧНОЇ ціни одиниці після промокоду / адмін-тесту, кількість). Замовлення без позицій (старі, зовнішні продажі `/api/external-sales`) = «1 × Конектор». `POST /api/connector` приймає `items: [{ productId: 'connector' | <id товару>, quantity }]`; без `items` — одна гра. Межі: 20 одиниць на позицію, 50 на замовлення. Сума рахується лише на сервері (`priceConnectorOrder` → чиста `priceOrderLines`): Σ ціна одиниці × кількість, де ціна одиниці = промокод ЦІЄЇ позиції діє (код і вікно) → його ціна (мінімум 1 ₴), інакше адмін/менеджер → 1 ₴, інакше чинна ціна. Введений код перевіряється проти промокодів кожної позиції окремо: код гри діє лише на гру, код товару — лише на товар; той самий код у різних позицій — у кожної своя ціна; код, що не підходить жодній, ігнорується (сума без знижки). Лімітів використання в цих промокодів нема (як і в гри). Доставка в `amount` не входить (оплата при отриманні), тож промокод її не чіпає. `gamePrice` — фактична ціна однієї гри або null, якщо гри в замовленні нема. Форма показує нову суму до оплати: `POST /api/promo/validate` з `courseId: 'connector'` і `items` (ключі позицій форми) повертає `prices` — ціну одиниці по позиціях, на які діє код (та сама `matchPromo`), або `reason` (`not_found` / `not_started` / `expired`); поле промокоду є і тоді, коли в замовленні лише товари, тексти — `form.promo*` у `_content/{uk,en,pl}.ts` (`/games` і `/links/connector`).
- **Єдине місце правил складу замовлення** — [lib/printOrderItems.ts](lib/printOrderItems.ts) (чисті функції, можна імпортувати в клієнтські компоненти): `describeOrderItems` (сповіщення менеджерам), `orderItemsAdminLabel` (колонка «Вид» у Платежах і Логах — звичайне «1 × гра» лишається «Конектор»), `orderItemsProductName` (назва у WayForPay), `orderItemsBadge` (позначка 🛍 у таблицях менеджера й адміна; null для «1 × гра»). Нові написи складу не складати вручну — брати звідси. [lib/printProducts.ts](lib/printProducts.ts) — усе, що читає БД (не імпортувати в клієнт, окрім `import type`).
- **Форма замовлення** [OrderForm.tsx](components/connector/OrderForm.tsx) — одна на гру й товари: блок «Ваше замовлення» з кількістю по кожному товару (`catalog`, `initialItems`), усе їде однією посилкою. Товари на паузі у форму не потрапляють. На `/links/connector` каталог не передається — там лише гра (з кількістю).
- **Залишки**: `PrintProduct.stock` і `ConnectorSalesSetting.stock` — `null` = залишок не ведеться (продаж як раніше), число = скільки є, `0` = «Немає в наявності». Списання — при оформленні `POST /api/connector` (атомарно, нестача → 409 `out_of_stock` з `items: [{ productId, available }]`); неоплачене замовлення повертає залишок через 30 хв (`PRINT_STOCK_RESERVATION_MINUTES`) або одразу при відмові WFP — рівно один раз. Усе, що читає й пише БД, — [lib/printStock.ts](lib/printStock.ts), чисті правила (можна в клієнт) — [lib/printStockRules.ts](lib/printStockRules.ts). На `/games` і `/links/connector`: «Лишилось N» при 1–`STOCK_FEW_MAX` (5, `printStockRules`), «+» не перевищує залишок, при 0 — неактивна кнопка + форма «Повідомити» ([StockNotifyForm.tsx](components/connector/StockNotifyForm.tsx)), при 409 форма лишається відкритою, кількості зменшуються до `available`.
- **Сигнал менеджерам «товару мало»**: коли списання (оформлення `POST /api/connector`, зовнішній продаж гри, повторне списання після запізнілої оплати) перетинає поріг залишку — з > `STOCK_FEW_MAX` до ≤ `STOCK_FEW_MAX` («⚠️ Закінчується: <назва> — лишилось N шт.») або з > 0 до 0 («⛔ Закінчився…»; обидва пороги одразу — одне повідомлення), менеджерам Конектора йде Telegram тим самим ботом, що й сповіщення про замовлення (`notifyManagersLowStock` у `lib/connectorNotifications.ts`; на preview заглушено). Без поля в базі: перетин визначає `stockThresholdCrossing` зі старого й нового значення того самого атомарного `UPDATE … RETURNING`. Повернення резерву і ручна зміна залишку адміном сигналу не шлють; збій Telegram замовлення не ламає.
- **Повідомити, коли зʼявиться**: покупець лишає пошту (`POST /api/print-stock/notify`) → рядок `PrintStockSubscription` (одна активна підписка на пошту й товар). Підписка приймається, коли купити НЕ можна — залишок 0 АБО продаж на паузі (товар чи гра); 409 `in_stock` — лише коли купити можна. Єдине правило «можна купити» — `isStockAvailable` у `printStockRules` (видно, не на паузі, залишок null або > 0). Розсилку «знову в наявності» (один лист на підписку, `sendBackInStockEmails`: claim до відправки, пауза між листами, до 80 за раз) запускає лише збереження в адмінці (обидва API — `queueBackInStockAfterSave`), коли стан перейшов із «купити не можна» в «можна»: піднято залишок з 0 або знято паузу при залишку null/>0 (знята пауза при залишку 0 — розсилки нема); якщо товар і так був доступний, а хтось ще чекає після збою пошти чи ліміту — дочищає (`backInStockTrigger`). Повернення резерву через 30 хв розсилку не запускає. «Чекають: N» в адмінці рахується і для товарів на паузі.
- **Листи покупцеві**: [lib/connectorBuyerEmails.ts](lib/connectorBuyerEmails.ts) — «замовлення прийнято» (з callback-а WFP після оплати, лише для замовлень власного сайту; рівно один раз — `ConnectorOrder.buyerEmailSentAt` ставиться claim-ом до відправки й знімається при збої, `sendOrderPaidEmailOnce`; що не пішло — нічний `reconcile-payments` добирає PAID-замовлення сайту, оплачені за останні 7 днів і не раніше 27.11.2026 (`PAID_EMAIL_RETRY_SINCE`), окрім розбіжності суми; пропуск гардом пошти на pre/localhost рахується «надіслано») і «відправлено» (коли менеджер/адмін уперше вписав або змінив номер накладної; відповідь `PATCH /api/connector` несе `buyerEmail: 'sent' | 'not_sent' | 'skipped'`, менеджерська таблиця показує «Лист покупцеві надіслано / не надіслано»). Листи менеджерам — окремо, `lib/connectorNotifications.ts`.

## Подарункові сертифікати

Сторінка купівлі `/gift`, активація `/gift/<код>`, «дякуємо» `/gift/thanks?order=…`, адмінка `/dashboard/admin/gift-certificates` (лише ADMIN). Три види: `COURSES` (один чи кілька курсів), `BUNDLE` (пакет), `CONSULTATIONS` (N консультацій з психологом — варіант обирає покупець). Річну програму подарувати не можна.

- **Гроші живуть у `GiftCertificate`, рядка `Payment` НЕМАЄ — свідомо**: жоден шлях видачі доступів не має відкрити курс ПОКУПЦЕВІ. `orderReference` з префіксом `gift_`; у `/api/wayforpay` це «замовлення з готовою сумою» (та сама умова, що й Конектор — сума з замовлення, не 1 ₴ поверх неї). Будь-який новий товар із готовою сумою додавати до тієї ж умови.
- **Статуси**: `PENDING` → `ACTIVE` → `REDEEMED` / `CANCELLED`. «Строк минув» — не статус, а `ACTIVE` з `expiresAt` у минулому (`giftDisplayStatus`). Прострочений активувати не можна; строк продовжує адмін вручну.
- **Ціна — лише сервер**, тими ж функціями, що й звичайна купівля (`resolveServerPricing` + `applyPromoServerSide`), промокод із лімітом займається через `claimPromoUse`. Адмін/менеджер платить 1 ₴.
- **Консультації — кілька варіантів «кількість + ціна»**, задає адмін у блоці «Сертифікати на консультації» в адмінці сертифікатів: `AppSetting` `giftConsultationPackages`, поле `json` = `[{ count, price }]` (`value` = 0). Правила (count 1…20, price 1…1 000 000, ≤ 6 варіантів, count унікальні, сортування за count) — одна чиста функція `validateConsultationPackages`, спільна для форми й сервера. Порожнє/зіпсоване/відсутнє налаштування → **запасний варіант** `{ count: 3, price: giftConsultationsPrice або 2700 }` (`resolveConsultationPackages`); старий ключ `giftConsultationsPrice` лише читається як запасна ціна — нових записів у нього нема. Покупець на `/gift` обирає варіант (один варіант — без вибору; deep-link `?kind=consultations&count=N`), клієнт шле лише `consultationsCount`, ціну бере сервер; такого варіанта нема → 400 `code: consultations_package_unavailable` («оновіть сторінку»). Промокод на консультації не діє. Кількість фіксується в сертифікаті — `GiftCertificate.consultationsCount` (NULL у куплених до варіантів = 3); читати ЛИШЕ через `giftConsultationsCount(cert)`, трійку ніде не зашивати. Назви з правильною формою слова — `giftConsultationsLabel` / `giftConsultationsTitle` / `giftConsultationsRightLine` (uk), на сторінці — `fillCountText` з формами з `_content/{uk,en,pl}.ts`.
- **Строк дії** — `AppSetting` `giftValidityMonths` (типово **2**, `GIFT_VALIDITY_DEFAULT_MONTHS`; рядка нема — 2), фіксується в сертифікаті в момент купівлі (`validMonths`); зміна діє лише на нові. Число місяців у текстах НЕ хардкодити.
- **Рядок строку на PDF і в листах** (замість старого «Дійсний до …», рішення Інституту 01.12.2026) — одна чиста функція `giftValidityLine(cert)`: курси/пакет — «Активуйте сертифікат до ДД.ММ.РРРР — протягом N місяців після придбання»; консультації — «Усі консультації потрібно використати до ДД.ММ.РРРР — протягом N місяців» (одна консультація — «Консультацію потрібно використати…»). Дата й N — із сертифіката; після «протягом» — родовий відмінок (`monthsGenUk`: 1 місяця, 2/5 місяців).
- **Продаж консультацій на сайті — за перемикачем** `AppSetting` `giftConsultationsOnSite` (1/0, **типово 0** — рядка нема чи збій БД = не продаються; `getGiftConsultationsOnSite`). Перемикач «Продавати сертифікати на консультації на сайті» — у блоці «Сертифікати на консультації» адмінки (`set_consultations_on_site`). Вимкнено: на `/gift` нема ні картки, ні вкладки (uk/en/pl), `?kind=consultations` відкриває курси, hero/«що можна подарувати»/крок 1/meta беруть тексти з `noConsultations` у `_content/{uk,en,pl}.ts`; `GET /api/gift` віддає порожні варіанти; `quoteGift` (і `quote`, і `create`) → 400 `code: consultations_not_on_sale`; смужки на `/consultations` нема, на головній — текст лише про курси (`homeTextCourses`). `/gift` читає перемикач на кожен запит; головну й `/consultations` перемикання скидає `revalidatePath`. Ручна видача від перемикача не залежить.
- **Ручна видача сертифіката на консультації** — кнопка «Створити сертифікат на консультації» в тому ж блоці (`issue_consultations`, `issueGiftConsultationsManually`): кількість 1…20 (типово 3), «Для кого», «Побажання», «Нотатка для себе» → одразу `ACTIVE`, строк = чинний `giftValidityMonths` від сьогодні, і кнопка «Відкрити PDF» (той самий PDF). **Це не продаж і без зміни схеми**: `orderReference` = `gift-manual_…` (`GIFT_MANUAL_ORDER_PREFIX`, свідомо НЕ `gift_` — WayForPay, ціна замовлення й «дякуємо» його не впізнають; перевірка — `isManualGift`), `amount` = `basePrice` = 0, `paidAt` = NULL, покупця нема (`buyerName`/`buyerEmail` = ''), `paymentStatus` = PAID означає лише «оплата не потрібна» (щоб PDF, відмітка консультацій, продовження й скасування працювали як у купленого). У грошах його нема: шапка адмінки сертифікатів («Оплачено … на суму») пропускає `isManualGift` і показує окремо «видано вручну: N», «Платежі» відсіюють префікс у запиті, у «Логах» його нема (WFP-логів нема). У таблиці — «Видано вручну» / «без оплати», у журналі — подія `created_manual` з автором. Листи при створенні нікому не йдуть; «Надіслати покупцеві» для нього нема (сервер відмовляє); нагадування про строк пропускає сертифікат без жодної пошти (позначку ставить, щоб не повертатись щодня).
- **Оплата**: callback `kind: 'gift'` → `markGiftPaid` (атомарно) → `sendGiftEmails` (PDF у вкладенні: покупцеві завжди, отримувачу — якщо обрано «надіслати одразу»). Розбіжність суми — гроші зафіксовано, сертифікат НЕ активовано, розбирає адмін («позначити оплаченим»).
- **Активація** (`redeemGiftCertificate`): людина вводить пошту → знайти/створити `User`, `Enrollment` + подія SendPulse (`sendCourseAccessEvent` — єдине місце тіла цієї події, спільне з `provisionPayment`). Логін не потрібен. Недовидане добирає recon-cron (`retryGiftProvisioning`). ⚠️ Локальна активація шле СПРАВЖНЮ подію в SendPulse — тестувати з порожнім `SENDPULSE_EVENT_URL` (`SENDPULSE_EVENT_URL="" npm run dev`).
- **«Курс уже є»** показується і при купівлі (попередження у формі за поштою отримувача), і при активації: усе вже є → відмова, сертифікат лишається дійсним; частина є → запит підтвердження.
- **День вручення** (`deliverAt`, лише «надіслати отримувачу»): покупець обирає день від завтра до `giftMaxDeliverDays(validMonths)` (не більше 60 днів і так, щоб після вручення лишалось вікно нагадування; місяць рахується як 28 днів: 1 міс. → 14 днів, 2 → 42, 3+ → 60). Покупцеві лист іде одразу, отримувачу — вранці обраного дня кроком `deliverDueGifts` добового recon-cron-а (04:45 UTC); дедуп — `recipientSentAt`. Строк дії однаково рахується від дня оплати. «Надіслати» в адмінці шле отримувачу одразу, не чекаючи дня.
- **Нагадування про строк** — крок `sendGiftExpiryReminders` того ж cron-а: за `GIFT_EXPIRY_REMINDER_DAYS` (14) днів до `expiresAt` невикористаного сертифіката лист іде покупцеві й отримувачу (якщо сертифікат йому вже надіслано); нема жодної пошти (видано вручну) — листа нема. Одне на сертифікат (`expiryReminderSentAt`); продовження строку адміном скидає позначку.
- **Листи після подій**: `onGiftPaid` (callback і «позначити оплаченим») = листи з PDF + для консультацій службове сповіщення «куплено сертифікат на консультації» через `notifyStaff('gifts', …)`. Та сама тема 'gifts' — у сповіщень про повернення коштів і «доступ видано не повністю» (`alertStaffAboutGift`). Кому й куди (пошта / Telegram) — менеджери з увімкненим «🎁 Сертифікати» у вкладці «Менеджери» розділу «Поліграфія»; нікого з темою і робочим каналом — запасний шлях: лист на `GIFT_NOTIFY_EMAILS` (env, через кому; без нього — `edu@uimp.com.ua`). Деталі — «Службові сповіщення персоналу» в розділі «Поліграфія»; після активації покупець отримує «ваш подарунок активовано» (без пошти отримувача; не шлеться, якщо активував сам). ⚠️ На pre і localhost листи реальним адресатам не йдуть (гард у `lib/mailer.ts`): лише на `MAILER_OVERRIDE_TO`, а без нього — тільки в лог. Журнал «Події» і рядок «Вручення» в адмінці кажуть правду по кожному листу (покупцеві / отримувачу): надіслано / «НЕ надіслано — тестовий сайт» / «на тестову скриньку <адреса>» / помилка (`sendEmail` повертає `skipped` чи `redirectedTo`, у metadata — `deliveries`); «Доступ видано» показує пошту, курси, для яких пішла подія в SendPulse, і курси, що вже були (`sent` / `skippedOwned` / `failed`). Текст — чиста `describeGiftEvent` у `lib/giftCertificateRules.ts`; позначки дедупу (`recipientSentAt` тощо) від цього не залежать.
- **Повернення коштів** (`handleGiftRefund`, callback Refunded): повне повернення невикористаного сертифіката скасовує його автоматично (`paymentStatus=REFUNDED`, `status=CANCELLED`); уже активований лишається з доступом, часткове повернення нічого не міняє — в обох випадках рішення за людиною. Службове сповіщення (тема 'gifts') іде щоразу. Так само воно іде, коли сертифікат активовано, а доступ видано не повністю (людина бачить «активовано», а добір — лише нічним cron-ом).
- **Смужка на головній** — `AppSetting` `giftHomeStrip` (1/0, типово 1), перемикач «Показувати сертифікати на головній» в адмінці сертифікатів; головна перечитує налаштування раз на 5 хвилин і одразу після перемикання.
- **Сертифікат на консультації — без великого коду й QR у PDF** (рішення Інституту 26.11.2026): людина пише в підтримку, використані консультації (0…кількість у сертифікаті, `setGiftConsultationsUsed`) відмічає адмін. Унизу PDF лишається тільки малий «№ UIMP-…» — за ним підтримка знаходить сертифікат в адмінці; у листі код не показується.
- **PDF** — [lib/giftCertificatePdf.ts](lib/giftCertificatePdf.ts) (pdf-lib, шрифти з `public/fonts`, A4 альбомний). Довга назва пакета спершу зменшується (27 → 22 → 19 pt), і лише потім обрізається.
- **Ліміти запитів**: ціна — `giftQuote` (120 / 5 хв, сторінка перераховує її на кожну зміну вибору); промокод, «вже має» і активація — `giftCheck` (30 / 5 хв); PDF і перевірка коду — `certVerify`. НЕ садити ціну на `promo` (10 / 5 хв): покупець вичерпає ліміт, просто обираючи курси.
- **Де що лежить**: чисті правила (статуси, код, дати, форми слів, варіанти консультацій, `giftConsultationsCount`, `giftAdminLabel`; тести — `npm run test:gift`) — [lib/giftCertificateRules.ts](lib/giftCertificateRules.ts), можна імпортувати в клієнт; усе з БД — [lib/giftCertificates.ts](lib/giftCertificates.ts) (у клієнт лише `import type`). Тексти сторінок — `app/[locale]/gift/_content/{uk,en,pl}.ts`; сам сертифікат, листи й назви курсів — лише українською (іншомовним про це каже `languageNote`).
- **Адмінка «Платежі» / «Логи»**: Тип = «Сертифікат», Вид = `giftAdminLabel` (🎁 назва; для консультацій «N консультацій з психологом» з числом із сертифіката). Клік по рядку в «Платежах» відкриває сертифікат у його розділі (`?q=<код>`).
- **Після оплати** покупець повертається на `/gift/thanks` тією мовою, якою оформлював (`GiftCertificate.locale`). У підсумку на `/gift` — живий вигляд сертифіката (`data-gift-preview`): ті самі слова, що й у PDF, тому він українською на всіх мовах сайту.
- **Входи на `/gift`**: пункт меню «Подарувати», смужка [GiftStrip](components/GiftStrip.tsx) під шапкою `/courses` і `/consultations` (на `/consultations` — лише коли консультації продаються на сайті), посилання у футері, рядок «Купуєте в подарунок?» у вікні купівлі курсу й пакета (`/gift?course=<slug>` / `?bundle=<slug>`). `BundleCard` не чіпали.

## Сторінки сайту — вимкнути й увімкнути з адмінки

Блок «Сторінки сайту» на головній адмінки (`/dashboard/admin`, під «Швидкими діями», лише ADMIN) ховає сторінки, які ще порожні: «Події та Новини» (`/news`), «Партнери» (`/partners`), «Матеріали» (`/additional-materials`). Вимкнена сторінка зникає з меню, з мапи сайту, а за прямим посиланням показує «Сторінку не знайдено» (для новин — разом з окремими новинами; превʼю адміна `?preview=1` працює).

- Перелік сторінок і ключі — [lib/sitePagesRules.ts](lib/sitePagesRules.ts) (`SITE_PAGES`, чисті правила, можна в клієнт); читання — [lib/sitePages.ts](lib/sitePages.ts) (`getHiddenSitePaths`, `isSitePageHidden`). Нову сторінку додавати в `SITE_PAGES` + гард `isSitePageHidden` на самій сторінці; меню й мапа сайту підхоплять самі.
- Стан — `AppSetting` (`sitePageNews` / `sitePagePartners` / `sitePageMaterials`, 1/0). Рядка нема = сторінку видно; збій БД = видно (fail-open).
- Меню читає стан у `app/[locale]/layout.tsx` через кеш із тегом `site-pages` — НЕ замінювати на пряме читання БД чи `getServerSession`: layout має лишатись статичним (ISR). Перемикання (`POST /api/admin/site-pages`) скидає тег і кеш маршрутів.
