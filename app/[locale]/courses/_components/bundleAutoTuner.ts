// ⚠️ ЗАМОРОЖЕНО — не змінювати без явного прохання користувача.
// Усі 37 правил нижче затверджені. Цей файл не редагувати навіть якщо логіка здається
// неоптимальною. Зміни лише якщо користувач явно сказав "онови скрипт" / "додай правило".
//
// Скрипт Пакетів курсів — авто-тюнер + валідатор.
// Працює через CSS variables (встановлюються на [data-bundle-root]), щоб React
// не міг переписати значення під час re-render-ів. JSX читає var(--...) з fallback.
//
// Правила:
//  1. Ширина/висота пакета — з таблиці Моделей, не міняються.
//  2. Скрипт не підганяє розмір самого пакета.
//  3. Платні картки в пакеті однакові за розміром.
//  4. Безкоштовні картки однакові за розміром.
//  5. Заголовок (h3) не чіпаємо.
//  6. Текст усередині картки вміщається та підлаштовується під вільне місце.
//  7. Бенефіти (🎓 Навчання тощо) в 1 рядок, максимально великим шрифтом без ellipsis.
//  8. Прайс-смужка в картці (ЦІНА ПАКЕТУ) — не чіпаємо.
//  9. CTA-блок (💎 + "Купити пакет") вписаний у пакет, дизайн/форма/положення не міняються.
// 10. Ефекти/дизайн пакета не чіпаємо.
// 11. [ПЕРЕКРИТО RULE #31]. Була динамічна умова "шрифт опису ≤ шрифт заголовка − 2"
//     коли тюнер керував desc fontSize. Зараз desc статичний 12px (rule #31), title 19px
//     (rule #30) — умова 12 ≤ 17 виконується автоматично, але вона більше НЕ є частиною
//     алгоритму. Залишено для історії.
// 12. Шрифт опису однаковий у межах категорії (всіх платних чи всіх безкоштовних).
// 13. Іконка бенефіту того ж fs, що й текст бенефіту.
// 14. СТА 1 — НИЖНІЙ rectangle CTA-блок (frozen specification, скрипт НЕ торкає — rule 19).
//     У пакеті існує ДВА CTA: СТА 1 (цей — нижній rectangle) і СТА 2 (inline square CTA-картка,
//     rule 24 — використовується коли в останньому ряду рівно 1 курс, тоді СТА 1 прихований).
//     Весь СТА 1 рендериться виключно з JSX у BundleCard.tsx (`[data-bundle-cta]`). Ключові параметри:
//     - Контейнер: minWidth 510 + width max-content, minHeight 104,
//       marginTop/Left/Right auto, marginBottom 0 (центрується по горизонталі,
//       притискається до низу пакета). CTA росте натурально коли pill або інший
//       контент не вміщається в 510px — мін залишається 510 (візуальна консистенція).
//     - Padding АСИМЕТРИЧНИЙ (свідомо, перекриває старий T=B=L=R): full '11px clamp(18px,2.4vw,26px)'
//       (верт 11, гориз 18-26), compact '8px 16px'. Боки ширші за верх/низ — треба для ширини 510
//       з hero-ціною та кнопкою.
//     - borderRadius: full 18 / compact 16.
//     - Background: radial amber glow + linear темно-зелений (#244838→#1C3A2E→#142A20).
//     - Layout: flex, alignItems center, justifyContent space-between, flexWrap nowrap,
//       gap full 'clamp(28px,4vw,48px)' / compact 20.
//     - Ліва частина: label "💎 ЦІНА ПАКЕТУ" (13/11 emoji, 10/9 text uppercase amber muted),
//       hero ціна gradient amber 'clamp(34px,4vw,48px)' / compact 'clamp(26px,3vw,32px)' weight 800,
//       marginLeft 'calc(10px+1.5cm)' / 'calc(6px+1.5cm)'. Currency 16/13 amber muted.
//     - Pill "💰 Економія: X грн": показується якщо savings>0, bg rgba(212,168,67,0.12),
//       border 0.35, radius 999, padding 4×12 / 3×10, font 11/10 weight 700 color rgba(242,199,109,0.9).
//       Amber палітра (НЕ emerald). Логіка: DISCOUNT = sum(paid)−bundle_price;
//       FIXED = sum(freeCourses.price); CHOICE = fully-selected → факт, partially → вилка "MIN–MAX грн".
//     - Права частина (кнопка "Купити пакет"): wrapper flex justifyContent flex-end + marginRight 16
//       (кнопка зсунута на 16px ліворуч від правого краю). Button: text-[17px]/sm:[19px],
//       px-10/sm:[58px], py-[15px]/sm:[19px], gap-2.5/sm:3, whitespace-nowrap, amber gradient
//       (#F2C76D→#D4A843→#B8901F), text #152C22, border rgba(255,255,255,0.18),
//       golden halo shadow '0 12px 32px rgba(212,168,67,0.38), inset 0 1px 0 rgba(255,255,255,0.35)' + hover.
//     Перекриває: старе Rule 14 (T=B=L=R) + старе Rule 21 (окрема "уніфікована" специфікація).
// 15. [ПЕРЕКРИТО RULE #31]. Була cap 13px коли тюнер контролював desc fontSize
//     (через CSS variable `--tuned-{paid,free}-desc-fs`). Зараз desc статичний 12px (rule #31),
//     тюнер desc fs більше не виставляє. Cap 13 залишається як внутрішня константа тюнера
//     (DESC_FS_TARGET), але результат обчислення нікуди не застосовується.
// 16. CTA-блок має ПРІОРИТЕТ у розподілі висоти пакета. Тюнер обчислює cap для карток
//     як (bundleH − padT − padB − header − CTA − gaps) / totalRows — CTA повністю
//     резервує свою висоту ДО того, як картки отримають свій cap.
//     ⚠️ Взаємодія з rule #19 і #31:
//     - rule #19: картки беруть `min(cap, naturalMax)` — якщо natural < cap, cap не розтягує їх.
//     - rule #31: desc статичний 12px, тюнер його не скорочує. Якщо cap < naturalMax карток
//       (контент не вміщається) — НЕ desc-font зменшується, а бачимо clipping опису через
//       -webkit-line-clamp:4 + overflow:hidden (rule #33). Це свідома поведінка: desc — перший
//       кандидат на клiпінг (rule #23 priority).
//     - rule #38: мін 4px gap desc→benefits залишається обов'язковим. Якщо cap затісний
//       для (desc.minHeight + інші блоки + 4px) → це сигнал що unifiedHeight пакета треба
//       підняти (але НЕ в рамках цього тюнера — як окремий дизайн-рішення).
// 17. [ОБ'ЄДНАНО В RULE #14 — СТА 1]. Принцип "fit-content" скасований: СТА 1 має
//     фіксовану ширину 510px (rule #14). Баланс між ціною і кнопкою тримається через
//     flex space-between + gap clamp(28,4vw,48) — "великої порожнечі" не виникає візуально.
// 18. Опис може бути обрізаним (не весь текст), головне — не затирати benefits-strip
//     і price-strip у картці. Tuner міряє простір до benefits, а не всю картку.
// 19. CTA inviolate — скрипт НЕ модифікує жоден параметр CTA-блоку (ні width, ні padding,
//     ні шрифти). CTA рендериться рівно з тих стилів, що задані в JSX (frozen-дизайн).
//     Картки беруть min(cap, naturalMax) — не розтягуються щоб заповнити пустоту;
//     якщо їх natural контент менший за доступне місце, лишається повітря між cards і CTA.
// 20. CHOICE_FREE selected-індикатор — UIMP branded wax seal (frozen-дизайн, не через тюнер).
//     Коли картка безкоштовного курсу вибрана в CHOICE_FREE пакеті:
//     - Кремово-біла печатка 48×48 у правому верхньому куті (top:-12, right:-12) з
//       золотим rim 1.5px, UIMP лого всередині (`/logo-white.png`, 38×38, mixBlendMode:multiply).
//     - Amber ring `#D4A843` навколо картки (через `highlightColor` prop FreeCourseMini).
//     - Entrance animation `bundleSealIn` (scale+rotate).
//     Реалізація: BundleCard.tsx (render seal) + FreeCourseMini `highlightColor` prop.
//     Скрипт НЕ керує seal-ом — виключно JSX/CSS. Правило зафіксоване тут для повноти.
// 21. [ОБ'ЄДНАНО В RULE 14 — СТА 1]. Повна специфікація нижнього rectangle CTA-блоку
//     тепер живе в одному правилі (#14). Номер 21 зберігаємо щоб не ламати посилання
//     з інших правил (#23, #34, #35) і з пам'яті/CLAUDE.md.
// 22. Benefits-strip (🎓 Навчання / 🤝 Підтримка / 📜 Сертифікат) у картці курсу має
//     ВИЩИЙ пріоритет за текст опису. Якщо простору не вистачає — обрізаються рядки
//     опису (clipping через overflow: hidden), а не зменшується benefits. Benefits-strip
//     завжди повністю видимий у всіх станах. Пріоритет: benefits/price strip > опис тексту.
// 23. CTA-блок (розміри, положення) і відступи пакета (бічні, верхні, нижні, між блоками)
//     мають НАЙВИЩИЙ пріоритет. Якщо контенту забагато — жертвуємо описом курсів
//     (клiпаються рядки опису). Ієрархія пріоритетів:
//     1) CTA (510×104, marginRight 16 на кнопці, position/padding)
//     2) Відступи/paddings пакета (всі бічні та міжблокові)
//     3) Benefits-strip + price-strip у картках
//     4) Опис курсу — перший кандидат на обрізання при нестачі місця.
// 24. СТА 2 — INLINE "square" CTA-картка (замість нижнього rectangle CTA — СТА 1). Використовується,
//     коли в ОСТАННЬОМУ ряду пакета рівно 1 курсовий блок. Inline-картка має 🎯 ГОТОВИЙ НАБІР
//     badge, hero gradient ціну, кнопку "Купити пакет" і рендериться ПОРЯД з одним курсом
//     (у grid-cols-2). СТА 1 (нижній rectangle, rule #14) у цьому кейсі ПРИХОВАНИЙ.
//     Поточні кейси: FIXED_FREE з 1 безкоштовним курсом (freeCourses.length === 1) — будь-яка
//     кількість платних (1+1, 2+1, 3+1, ...). Якщо з'явиться DISCOUNT/інший тип з 1-блоком
//     в останньому ряду — те саме правило застосовується.
// 25. Тісні відступи біля риски-розділювача (під h4 заголовком курсу). Застосовується до
//     ВСІХ типів пакетів (paid і free картки). Значення marginBottom для title та divider:
//     - Paid default: 6px / 6px (було 10/10)
//     - Paid isMidPaid: 8px / 8px (було 12/12)
//     - Paid isLargePaid: 10px / 10px (було 14/14)
//     - Free default: 6px / 6px (було 10/10)
//     - Free slim (4 вільних): 5px / 5px (було 8/8)
//     - Free equalPair (isPairLayout): 5px / 5px (було 8/8)
//     Frozen-дизайн, JSX only. Скрипт ці значення не змінює.
// 26. [v3] Заголовок курсу (h4) — natural wrap + CONDITIONAL force-break для візуальної
//     уніформності рядків. 3-крокова логіка в `equalizeH4()`:
//       a) Natural wrap: h4 рендериться без force-break (JSX просто `{course.title}`).
//          Короткі → 1 рядок, довгі → 2+ рядків.
//       b) Conditional force-break: tuner вимірює натуральну кількість рядків у кожного
//          h4 в категорії (paid/free окремо). Якщо MAX lines > 1 (бодай один заголовок
//          wrap-иться), ВСІ однорядкові h4 отримують force-break після першого слова
//          через inline `<br/>` (`{firstWord}<br/>{rest}`). Так ВСІ h4 в категорії
//          мають однакову К-СТЬ рядків, не тільки однакову висоту.
//       c) minHeight equalize: після всіх breaks tuner виставляє `minHeight = max(scrollHeight)`
//          на всіх h4 у категорії — остаточна синхронізація.
//     Оригінальний текст зберігається в `dataset.bundleOriginalTitle` щоб resize-reset
//     міг відновити натуральний стан перед повторним виміром.
//     Атрибути: `data-bundle-paid-h4`, `data-bundle-free-h4`.
//     Реалізація: `equalizeH4()` у `autoTuneBundle()`.
//     Приклад: CHOICE 1+3 з вибором {Основи психіатрії, Основи душеопікунства, Психотерапія
//     біблійних героїв}. "Психотерапія біблійних героїв" wrap-иться натурально на 2 рядки,
//     tuner це бачить (maxLines=2) і force-breakає "Основи психіатрії" → "Основи / психіатрії",
//     те саме з "Основи душеопікунства" → "Основи / душеопікунства". Усі 3 free-картки
//     мають 2-рядковий title → візуально uniform.
// 27. Gift strip (нижня стрічка безкоштовної картки з "У ПОДАРУНОК + ціна") — елегантний
//     мінімалістичний дизайн (без emoji, без serif italic, без градієнту):
//     - bg: solid `#065f46` (глибокий muted emerald)
//     - border-top: `1px rgba(255,255,255,0.08)` (hairline separator)
//     - padding: `9px 16px`
//     - layout: flex center, gap 12
//     - Label "У ПОДАРУНОК": sans, fontSize 9, weight 500, letter-spacing 0.24em,
//       uppercase, color rgba(255,255,255,0.7)
//     - Роздільник: dot 3×3 білий 0.3 opacity (НЕ vertical line, НЕ em-dash)
//     - Ціна "X грн": sans, fontSize 12.5, weight 500, color rgba(255,255,255,0.95),
//       tabular-nums, letter-spacing 0.01em
//     - БЕЗ "0 грн" і БЕЗ line-through (як було раніше) — показуємо лише вартість подарунку
//     Застосовується до ВСІХ безкоштовних курсів (FreeCourseMini).
//     Frozen-дизайн, JSX only.
// 28. Pill "💰 Економія" у CTA — логіка розрахунку:
//     - DISCOUNT: savings = sum(paid) − bundle_price (фіксоване число)
//     - FIXED_FREE: sum(freeCourses.price) — сума всіх подарункових курсів (фіксоване)
//     - CHOICE_FREE:
//       * ВСІ pickN вибрано → фактична сума вибраних (фіксоване число)
//       * Частково / нічого → ВИЛКА "MIN – MAX грн"
//         MIN = sum(top pickN найдешевших з пулу)
//         MAX = sum(top pickN найдорожчих з пулу)
//       * Якщо всі ціни в пулі однакові (MIN===MAX) — показуємо лише одне число
//     Чесно показує діапазон можливої економії до вибору. Frozen JSX only.
// 29. Label free-row у пакеті — Paper Gift Tag (заміщує старий "+ У ПОДАРУНОК" / "🎁 Курс в
//     подарунок на вибір" pill). Застосовується у FIXED_FREE і CHOICE_FREE free-row:
//     - Кремовий paper tag (radial gradient FFFCF3→FAF2DA→EDDBA5) з gradient gold border
//       (linear F2C76D→D4A843→B8901F через padding-box/border-box трюк)
//     - Border-radius 10, padding 8×22×8×36 (додатковий лівий padding для дірочки)
//     - Shadow: 0 8px 20px rgba(164,122,40,0.3) + 0 2px 5px dark + inset highlight
//     - Нахил transform: rotate(-0.8deg) — недбало прив'язаний ярлик
//     - Дірочка зліва (width 11×11, radial темно-зелений, inset shadow, amber rim)
//     - Два рядки тексту:
//       * Малий (8px): "🎁 ВАШ ПОДАРУНОК" uppercase letter-spacing 0.26em opacity 0.55
//       * Великий (13px, weight 800): динамічний текст:
//         - FIXED_FREE: "{N} курс/курси/курсів безкоштовно" (укр. pluralization: 1=курс, 2-4=курси, 5+=курсів)
//         - CHOICE_FREE: "Оберіть один курс" (pickN=1) або "Оберіть {N} курси" (pickN>1)
//     Frozen JSX only.
// 30. Заголовок курсу <h4> в картці — УНІФІКОВАНА величина **19px** у всіх бандлах і
//     обох типах карток (paid і free). Прибрано: clamp-responsive, isLargePaid/isMidPaid/slim
//     варіанти (25-32/18-22/15-19/14-16). Тепер одне число: `fontSize: 19`. Frozen JSX only.
// 31. Опис курсу <p data-bundle-desc> — УНІФІКОВАНА величина **12px** у всіх бандлах і
//     обох типах карток (paid і free). Прибрано: CSS variable `--tuned-{paid,free}-desc-fs`
//     override, isLargePaid/isMidPaid/slim fallback варіанти (17/14/12/11/12). Тюнер
//     desc fontSize більше НЕ контролює (rule #15 "max 13px" фактично не застосовується —
//     desc статичний 12px). Якщо не вміщується — клiпається через overflow: hidden
//     (rule #18, #22, #23). Frozen JSX only.
// 32. Іконка курсу в картці (емоджі-квадрат + tag-надпис над h4) — УНІФІКОВАНІ величини
//     у всіх бандлах і обох типах карток (paid і free):
//     - Квадрат: 33×33, borderRadius 8, bg `rgba(accentRgb, 0.18)`
//     - Емоджі fontSize: 16
//     - Tag fontSize: 9, weight 700, letterSpacing 0.25em, uppercase,
//       color чергується `#D4A843` / `#C4919A` (paid по index), solid tagColor (free)
//     Прибрано: isLargePaid (44/20/10), isMidPaid (36/17/9), slim (28/13), default (32/15/8).
//     Тепер одне значення для всіх. Frozen JSX only.
// 33. Опис курсу <p data-bundle-desc> — обмежений **4 рядками максимум** через
//     `-webkit-line-clamp: 4` (display: -webkit-box, WebkitBoxOrient: vertical,
//     overflow: hidden, textOverflow: ellipsis). Якщо текст довший — браузер
//     автоматично додає символ `…` (horizontal ellipsis) в кінці останнього рядка.
//     Застосовується до ВСІХ бандлів і обох типів карток (paid і free).
//     ⚠️ `flex: 1` на inner-padding-контейнері картки (що містить icon+h4+divider+desc)
//     МАЄ ЗАЛИШАТИСЬ. Спроба прибрати `flex: 1` щоб усунути gap між 4-рядковим описом
//     і benefits-strip — ЛАМАЄ вирівнювання карток у інших бандлах (price-strip повзе
//     вгору, картки різної висоти). Якщо користувач скаржиться на gap — не чіпати flex:1;
//     думати про тюнер / висоту картки окремо. Frozen JSX only.
// 34. Кнопка "Купити пакет" у СТА 2 (inline CTA-картка, rule #24, FIXED_FREE 1-free) має
//     ІДЕНТИЧНИЙ ВІЗУАЛ до кнопки в СТА 1 (нижній rectangle, rule #14): amber gradient
//     `linear-gradient(135deg, #F2C76D 0%, #D4A843 50%, #B8901F 100%)`, dark green text
//     `#152C22`, border `rgba(255,255,255,0.18)`, golden halo shadow
//     `0 12px 32px rgba(212,168,67,0.38), inset 0 1px 0 rgba(255,255,255,0.35)` + hover.
//     Розміри зменшені щоб вмістилось у вузьку (~220px) CTA-картку:
//     - px: 6/sm:8 (замість 10/sm:[58px]) — вужчі бокові відступи
//     - py: [14px]/sm:[16px] (замість [15px]/sm:[19px])
//     - text: [14px]/sm:[15px] (замість [17px]/sm:[19px])
//     - gap: 2/sm:2.5 (замість 2.5/sm:3)
//     - whitespace-nowrap (1 рядок, без wrap в 2 рядки як було раніше 18px в 2 рядки)
//     Прибрано старі overrides `max-w-[90px]`, `whitespace-normal`, `leading-tight`
//     (кнопка тепер не wrap-иться, а це нормально бо nowrap в 1 рядок).
//     Frozen JSX only.
// 35. Pill "💰 Економія" у СТА 2 (inline CTA-картка, rule #24) — з ТОЮ Ж ЛОГІКОЮ rule #28
//     (DISCOUNT: sum(paid)−bundle_price; FIXED: sum(freeCourses.price); CHOICE:
//     fully-selected → фактична сума, partially → вилка "MIN – MAX грн").
//     Рендериться відразу під hero ціною, перед кнопкою "Купити пакет":
//     - bg `rgba(212,168,67,0.12)`, border `1px rgba(212,168,67,0.35)`, borderRadius 999
//     - padding `3px 10px`, alignSelf flex-start, marginTop 8
//     - емоджі 💰 fontSize 10, текст fontSize 10 weight 700 color `rgba(242,199,109,0.9)`
//     - whitespace-nowrap (1 рядок)
//     Показується тільки якщо `displayedSavings > 0`. Рендериться виключно в inline
//     CTA-картці (СТА 2); СТА 1 (rule #14) має власний pill з ТОЮ Ж ЛОГІКОЮ rule #28, але більшого розміру.
//     Frozen JSX only.
// 36. Header → paid row marginBottom = **16px УНІВЕРСАЛЬНО** (не залежить від типу
//     бандла). Прибрана гілка `isUniformSpacing ? 28 : 16` — тепер завжди 16.
//     Причина: gap h3→card top однаковий скрізь = 16px (verified via Playwright:
//     7 бандлів усі показали gap=16px). Раніше 28px для isUniformSpacing (2+2, 2+4)
//     створювало непотрібну порожнечу. ⚠️ Стара uniform-гілка (28px скрізь) в частині
//     header→paid повністю ПЕРЕКРИТА — header→paid = 16 всюди; решта uniform-відступів
//     (paid→free, free→CTA, боки) залишаються 28px. Frozen JSX only.
//     (Раніше тут було хибне посилання на Rule #12 — це правило про шрифт опису, не про spacing.)
// 37. BundleRowSync — h3-sync minHeight **ВІДКЛЮЧЕНО**. Раніше [BundleRowSync.tsx]
//     компонент встановлював `minHeight: maxH3ScrollHeight` на всіх h3 в одному ряду
//     бандлів — щоб заголовки були одної висоти (`gap` до карток синхронізувався).
//     Побічка: у бандлі з коротшим текстом h3 резервувалось місце для зайвих рядків
//     (напр. CHOICE 2+4 отримував minHeight 86px (3 рядки) хоча текст у 2 рядки, через
//     що нижче 2-го рядка залишалось фантомних 28px — користувач бачив це як
//     "порожній 3-й рядок"). ТЕПЕР compute() лише СКИДАЄ будь-який старий minHeight
//     (el.style.minHeight = '') і НЕ встановлює нічого. Кожен h3 натуральної висоти
//     (58/86/...px залежно від тексту). Побічний ефект: paid-row сусідніх бандлів у
//     ряду може починатись на різному Y — це ПРИЙНЯТНО (bundle bottom все одно
//     вирівняний через unifiedHeight, cards всередині уніфіковані). Рядок h3 резервує
//     ПЛОЩУ ТІЛЬКИ ПІД ТЕКСТ — без фантомних порожніх рядків.
// 39. Spacing Adjuster — рівномірний розподіл вільного місця в bundle. Запускається
//     ПІСЛЯ всіх card/h4/desc tuning коли всі розміри фінальні. Логіка:
//       a) Міряє bundle.clientHeight, padding, всі дочірні (h3, paid container, label,
//          free container, CTA), суму їх heights + margin-bottom.
//       b) extraSpace = clientHeight − padding − children.
//       c) Якщо extraSpace > 8px (порог) — розподіляє по (N+1) слотах: top padding,
//          (N−1) inter-block gaps, bottom padding. Кожен слот отримує +floor(extra/(N+1))px.
//       d) CTA marginTop:auto тимчасово знімається щоб не поглинав delta. Після adjuster-а
//          CTA сидить на своєму місці через margin-bottom на попередньому sibling-у.
//     Переопреділяє "bottom padding = side padding" (старе правило неявне) — тепер
//     bottom padding росте щоб bundle виглядав збалансовано. Idempotent: зберігає orig
//     значення в dataset `ajOrigPt/Pb/Mb/Mt` і резетить перед кожним запуском.
//     Реалізація: `adjustBundleSpacing()` викликається в кінці `autoTuneBundle()`.
//     uniform висота desc-area між картками в пакеті. Доповнює (НЕ перекриває) rule #33.
//     Проблема яку вирішує: у пакетах з описом на 4+ рядки остання (4-та) строчка
//     частково обрізана benefits-strip-ом — хвостики літер (g, p, й, ц) кліпаються
//     через тісну висоту desc-контейнера. Приклад: пакет "Основи психології, Основи
//     психіатрії та Психотерапія біблійних героїв" — картка "Основи психології",
//     рядок "зцілення на тьох рівнях: дух..." обрізаний зверху benefits-strip-ом.
//     Нові вимоги:
//     a) Між останнім ВИДИМИМ рядком опису і benefits-strip (або іншим наступним блоком)
//        МАЄ бути повітря МІНІМУМ 4px. Жодна буква / хвостик літери / ellipsis (…) не
//        може частково ховатися під benefits-strip. Це жорстка інваріанта.
//     b) Desc-area резервує висоту на ВСІ 4 рядки (4 × line-height + 4px bottom gap),
//        навіть якщо реальний текст коротший (1-3 рядки). Це гарантує що:
//        - 4-рядковий текст вміщається без клiпінгу
//        - короткий текст не ламає layout — під ним видима порожнеча до benefits-strip
//     c) Для uniform look між картками в ряду допустимо РОЗШИРИТИ desc-area понад 4 рядки
//        (напр. 5 зарезервованих рядків, текст все одно clamp до 4) — якщо це потрібно
//        щоб відступи між блоками (benefits-strip, price-strip, нижня межа картки)
//        збігались у всіх картках ряду. Картки в одному ряду мусять виглядати
//        візуально однаковими за структурою.
//     d) Пріоритети з rule #23 залишаються: CTA > відступи пакета > benefits/price strip >
//        опис. Але тепер "опис" включає не тільки текст, а й 4px gap під останнім рядком —
//        цей gap НЕ можна з'їдати benefits-strip-ом.
//     Implementation (до уточнення): або JSX (`paddingBottom: 4` + `minHeight` на
//     desc-контейнері = 4 * line-height + 4), або тюнер (міряє maxDescHeight у ряду,
//     виставляє uniform minHeight на всі картки + 4px bottom gap).
//     TODO: конкретну реалізацію user затвердить окремим запитом. Зараз — лише правило.
// 41. Cross-bundle row sync — РОЗДІЛЕНО на два scope-и (rule #43 уточнює):
//     a) Card-level sync (NARROW, цей пункт): коли два (або більше) **однотипних** бандли
//        (same type/paid/free) стоять поруч у тому ж ряду, тюнер синхронізує їхню paid-card
//        висоту до max(natural) серед пари. Strict mates тут необхідний — щоб порівнювати
//        висоту картки потрібна ідентична структура (paid/free count, тип). Вирішує кейс:
//        DISCOUNT 2-paid з коротким desc (natural 220) поруч з бандлом з довшим desc (249) →
//        обидва картки стають 249. Не зачіпає CTA (rule #19/14), не зачіпає free-cards.
//     b) Bundle-level minHeight sync — див. rule #43 (BROAD scope).
//     Реалізація: `syncBundleRow()` у кінці `autoTuneBundle()`.
// 42. Адаптивна висота бандлу — картки НІКОЛИ не клiпаються; бандл росте під контент.
//     Перекриває попередню "fixed unifiedHeight з overflow:hidden" модель де при довгому h3 +
//     довгих описах cap стискав картки і desc обрізалось пів-літери benefits-стрипом.
//     a) `computeCardHeightCaps` ДЕПРЕКЕЙТНО — cap скасований. Тюнер не передає cap у
//        `equalizeAndGetMaxHeight` (paidCap=null, freeCap=null) → картки завжди беруть naturalMax.
//     b) JSX root: `height` → `minHeight: unifiedHeight` (BundleCard.tsx:355). Бандл росте якщо
//        sum(content) > unifiedHeight. `overflow:hidden` прибрано з root (картки залишають своє).
//     c) Нова функція `expandBundleIfNeeded(root, cta)` запускається ПІСЛЯ STABILIZE_PASSES і
//        ПЕРЕД adjuster: міряє padT+padB+sum(children offsetH + child.mb) з тимчасово знятим
//        cta.marginTop:auto, виставляє `root.style.minHeight = needed` якщо needed > clientHeight.
//        Idempotent: orig minHeight зберігається в `dataset.tunerOrigMinH`, скидається на
//        кожному запуску. Skip для `forcedHeight` (miniature) — там фіксована висота важлива.
//     d) `syncBundleRow` розширений: окрім paid-card висоти синхронізує також bundle minHeight
//        серед сусідів у ряду (top-Y match) до max(naturals). Scope ШИРОКИЙ — будь-які бандли
//        у тому самому ряду, незалежно від type/paid/free (див. rule #43). Сусідні бандли
//        вирівнюються знизу автоматично; коротші отримують slack → adjuster (rule #39)
//        рівномірно розподіляє по слотах.
//     e) WebkitLineClamp:4 у JSX лишається як safety net (тексти 5+ рядків отримають ellipsis,
//        але висота резервується точно під 4 рядки → клiпається тільки реально надлишковий 5+ рядок).
//     Сумісність: bundles де naturalMax < unifiedHeight (короткі h3+descs) поведінкою не змінюються
//     (cap=null повертає natural; bundle.minHeight = unifiedHeight як раніше).
// 43. Bundle minHeight row-sync (BROAD scope) — Rule #42d з широким фільтром mate-ів.
//     Раніше bundle-height sync ділив фільтр з card-sync (Rule #41 — strict same type/paid/free).
//     Це не давало вирівнятися сусіднім бандлам РІЗНИХ типів у тому самому ряду (напр.
//     CHOICE_FREE 1+3 поруч з DISCOUNT 5-paid: обидва мають unifiedHeight=920 з Models, але
//     якщо контент в одному expand-нувся до 970, інший лишався на 920 → видима різниця
//     висот). Strict-mates filter був архітектурною помилкою для height-sync — на відміну
//     від card-sync, висота **самого пакета** — це просто прямокутник: він не вимагає
//     ідентичної внутрішньої структури сусіда, лише факту що сусід — у тому ж ряду.
//     Новий контракт:
//     - Mates для card-sync (Rule #41): same `data-bundle-type`+`data-bundle-paid`+
//       `data-bundle-free`+top-Y match. NARROW.
//     - Mates для bundle minHeight sync (Rule #43, цей пункт): тільки top-Y match
//       (`Math.abs(top diff) < 10px`). BROAD — будь-який пакет у тому самому ряду.
//     Поведінка: всі бандли в ряду отримують `minHeight = max(clientHeight)` серед сусідів.
//     Коротші — більше повітря (Rule #39 adjuster розподіляє slack по слотах). Вищі —
//     не зменшуються (картки на naturalMax, Rule #42a, ніколи не клiпаються).
//     Skip для miniature (forcedHeight через `style.height`) — там фіксована висота
//     потрібна для preview масштабу.
//     Idempotent: orig minHeight зберігається у `dataset.tunerOrigMinH`. Якщо expand вже
//     встановив його — sync не перезаписує, тільки оновлює style.minHeight.
//     Сходимість на multi-bundle resize: автотюнер запускається кожного бандла окремо
//     через RAF; останній bundle у frame бачить фінальні `clientHeight` усіх mate-ів і
//     виставляє коректний row-max. Резет-фаза в `expandBundleIfNeeded` гарантує що
//     попередні sync-значення не накопичуються між запусками.
//
// 40. CAP calc враховує margin ОСТАННЬОГО grid-контейнера → CTA. У `computeCardHeightCaps`
//     до `gapsTotal` додається `lastContainer.marginBottom` (lastContainer = freeContainer
//     якщо є, інакше paidContainer). Раніше враховувався лише paid→free (коли обидва
//     контейнери існують) — для бандлів без free-row paid-grid.marginBottom "провалювався"
//     і cap був завищений на цю величину. Наслідок: bundle переповнювався overflow-ом АБО
//     картки капалися зі значною порожнечею перед CTA (через grid.mb + CTA auto-margin
//     розв'язки). Фікс: єдине правило для обох кейсів (з і без free-row).

const MIN_BEN_FS = 6;
const MAX_BEN_FS = 14;
const REF_MEASURE_FS = 100;

function setVar(root: HTMLElement, name: string, value: string) {
  root.style.setProperty(name, value);
}

// Canvas для точного виміру тексту (без layout reflow).
// Кешуємо ширину на 1px fontSize (виміряну при фіксованому 100px), щоб уникати
// створення сотень проміжних DirectWrite font-face під час бінарного пошуку
// (~220 мс на холодному кеші → < 15 мс, з точністю < 0.01 px).
let measureCanvas: HTMLCanvasElement | null = null;
const ratioCache = new Map<string, number>();
const solvedFsCache = new Map<string, number>();

function getCanvasCtx(): CanvasRenderingContext2D | null {
  if (!measureCanvas) measureCanvas = document.createElement('canvas');
  return measureCanvas.getContext('2d');
}

function getUnitTextWidth(text: string, fontWeight: string, fontFamily: string): number {
  const key = `${fontWeight}|${fontFamily}|${text}`;
  const cached = ratioCache.get(key);
  if (cached !== undefined) return cached;
  const ctx = getCanvasCtx();
  if (!ctx) return 0;
  ctx.font = `${fontWeight} ${REF_MEASURE_FS}px ${fontFamily}`;
  const ratio = ctx.measureText(text).width / REF_MEASURE_FS;
  ratioCache.set(key, ratio);
  return ratio;
}

// Правила 7+13: точне обчислення оптимального шрифту бенефіту без DOM-записів у циклі.
// Початкова оцінка — O(1) через 100px відношення, далі 1–2 кроки уточнення по 0.01px
// (крок квантування Blink) з кешуванням на рівні модуля → 0.000 px похибки проти
// оригінального 16-ітераційного пошуку та 0 мс на повторних проходах.
function solveBenefitFontSize(
  text: string,
  fontWeight: string,
  fontFamily: string,
  baseAvailable: number,
  iconRatio: number,
): number {
  const cacheKey = `${baseAvailable.toFixed(2)}|${iconRatio.toFixed(4)}|${fontWeight}|${fontFamily}|${text}`;
  const cached = solvedFsCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const textRatio = getUnitTextWidth(text, fontWeight, fontFamily);
  const denom = textRatio + iconRatio;
  if (denom <= 0) return MIN_BEN_FS;

  let est = (baseAvailable - 2) / denom;
  if (est <= MIN_BEN_FS) {
    solvedFsCache.set(cacheKey, MIN_BEN_FS);
    return MIN_BEN_FS;
  }
  if (est >= MAX_BEN_FS) {
    solvedFsCache.set(cacheKey, MAX_BEN_FS);
    return MAX_BEN_FS;
  }

  const ctx = getCanvasCtx();
  if (ctx) {
    const fits = (fs: number) => {
      const iconW = iconRatio > 0 ? Math.ceil(iconRatio * fs * 64) / 64 : 0;
      ctx.font = `${fontWeight} ${fs}px ${fontFamily}`;
      return ctx.measureText(text).width + 2 <= baseAvailable - iconW;
    };
    // Blink квантує ctx.font до кроку 0.01px (floor), тому оригінальний 16-ітераційний
    // бінарний пошук завжди сходиться до q + 0.0099... (верхня межа найбільшого 0.01-кроку q,
    // що вміщається). Пошук q за 1–2 кроки від O(1)-оцінки відтворює результат 1-в-1 (0.000px).
    let q = Math.floor(est * 100) / 100;
    if (fits(q)) {
      for (let i = 0; i < 3 && q + 0.01 <= MAX_BEN_FS; i++) {
        const next = Math.round((q + 0.01) * 100) / 100;
        if (fits(next)) q = next;
        else break;
      }
    } else {
      for (let i = 0; i < 3 && q - 0.01 >= MIN_BEN_FS; i++) {
        q = Math.round((q - 0.01) * 100) / 100;
        if (fits(q)) break;
      }
    }
    const exact = q >= MAX_BEN_FS ? MAX_BEN_FS : +(q + 0.0099).toFixed(4);
    est = Math.max(MIN_BEN_FS, Math.min(MAX_BEN_FS, exact));
  }

  solvedFsCache.set(cacheKey, est);
  return est;
}

type BenefitMeasurement = {
  ben: HTMLElement;
  icon: HTMLElement | null;
  text: string;
  fontWeight: string;
  fontFamily: string;
  baseAvailable: number;
  iconRatio: number;
};

type H4Group = {
  els: HTMLElement[];
  naturalLines: number[];
  maxLines: number;
  maxH: number;
};

type BundleState = {
  root: HTMLElement;
  paidCards: HTMLElement[];
  freeCards: HTMLElement[];
  cta: HTMLElement | null;
  paidH4: H4Group;
  freeH4: H4Group;
  benefits: BenefitMeasurement[];
  paidMax: number;
  freeMax: number;
  origMt: string;
  children: HTMLElement[];
  padT: number;
  padB: number;
  borderTB: number;
  currentH: number;
  effectiveH: number;
  childMbs: number[];
  contentH: number;
  needed: number;
  top: number;
};

function readH4Lines(els: HTMLElement[]): H4Group {
  if (els.length === 0) {
    return { els, naturalLines: [], maxLines: 0, maxH: 0 };
  }
  const lineH = parseFloat(getComputedStyle(els[0]).lineHeight) || 24;
  const naturalLines = els.map((h) => Math.round(h.getBoundingClientRect().height / lineH));
  const maxLines = Math.max(...naturalLines);
  return { els, naturalLines, maxLines, maxH: 0 };
}

function applyH4Breaks(group: H4Group): boolean {
  if (group.maxLines <= 1) return false;
  let broken = false;
  group.els.forEach((h, i) => {
    if (group.naturalLines[i] < group.maxLines) {
      const title = h.textContent || '';
      const sp = title.indexOf(' ');
      if (sp > 0) {
        h.dataset.bundleOriginalTitle = title;
        h.innerHTML = `${title.slice(0, sp)}<br/>${title.slice(sp + 1)}`;
        broken = true;
      }
    }
  });
  return broken;
}

function resetRootBeforeTune(
  root: HTMLElement,
  paidH4s: HTMLElement[],
  freeH4s: HTMLElement[],
  cta: HTMLElement | null,
) {
  setVar(root, '--tuned-paid-card-h', 'auto');
  setVar(root, '--tuned-free-card-h', 'auto');

  for (const h of paidH4s) {
    if (h.style.minHeight) h.style.minHeight = '';
    const orig = h.dataset.bundleOriginalTitle;
    if (orig !== undefined) h.textContent = orig;
  }
  for (const h of freeH4s) {
    if (h.style.minHeight) h.style.minHeight = '';
    const orig = h.dataset.bundleOriginalTitle;
    if (orig !== undefined) h.textContent = orig;
  }

  // Reset expandBundleIfNeeded (Rule #42c)
  if (!root.style.height && root.dataset.tunerOrigMinH !== undefined) {
    root.style.minHeight = root.dataset.tunerOrigMinH;
    delete root.dataset.tunerOrigMinH;
  }

  // Reset adjustBundleSpacing (Rule #39)
  if (root.dataset.ajOrigPt !== undefined) {
    root.style.paddingTop = root.dataset.ajOrigPt;
    root.style.paddingBottom = root.dataset.ajOrigPb || '';
    delete root.dataset.ajOrigPt;
    delete root.dataset.ajOrigPb;
  }
  for (let i = 0; i < root.children.length; i++) {
    const c = root.children[i] as HTMLElement;
    if (c.tagName === 'STYLE') continue;
    if (c.dataset.ajOrigMb !== undefined) {
      c.style.marginBottom = c.dataset.ajOrigMb;
      delete c.dataset.ajOrigMb;
    }
  }
  if (cta && cta.dataset.ajOrigMt !== undefined) {
    cta.style.marginTop = cta.dataset.ajOrigMt;
    delete cta.dataset.ajOrigMt;
  }
}

/**
 * Пакетний авто-тюнер для всіх бандлів за один цикл read → write (4 reflow замість >1200).
 * Зберігає 100% правил (1–43) і попіксельну ідентичність результату.
 *
 * Чому прибрано `tuneDescsUniform`: за правилом #31 опис статичний 12px, CSS-змінні
 * `--tuned-{paid,free}-desc-fs` ніде не читаються, а 16-ітераційний бінарний пошук
 * робив ~480 примусових reflow вхолосту.
 * Чому переписано `tuneBenefit`: раніше 16-ітераційний цикл мутував `icon.style.fontSize`
 * і викликав `icon.getBoundingClientRect()` на кожній ітерації (~720+ reflow). Тепер
 * співвідношення `width / fontSize` іконки міряється один раз на унікальний емоджі у фазі
 * читання, а бінарний пошук виконується чисто в памʼяті через Canvas `measureText`.
 */
export function autoTuneBundlesBatch(inputRoots: HTMLElement[]) {
  const roots = inputRoots.filter((r) => r.isConnected);
  if (roots.length === 0) return;

  // ─── Phase 0 (WRITE): збір вузлів та скидання попереднього стану для всіх бандлів ───
  const states: BundleState[] = roots.map((root) => {
    const paidCards = Array.from(root.querySelectorAll<HTMLElement>('[data-bundle-paid-card]'));
    const freeCards = Array.from(root.querySelectorAll<HTMLElement>('[data-bundle-free-card]'));
    const cta = root.querySelector<HTMLElement>('[data-bundle-cta]');
    const paidH4s = paidCards
      .map((c) => c.querySelector<HTMLElement>('[data-bundle-paid-h4]'))
      .filter((h): h is HTMLElement => !!h);
    const freeH4s = freeCards
      .map((c) => c.querySelector<HTMLElement>('[data-bundle-free-h4]'))
      .filter((h): h is HTMLElement => !!h);

    resetRootBeforeTune(root, paidH4s, freeH4s, cta);

    return {
      root,
      paidCards,
      freeCards,
      cta,
      paidH4: { els: paidH4s, naturalLines: [], maxLines: 0, maxH: 0 },
      freeH4: { els: freeH4s, naturalLines: [], maxLines: 0, maxH: 0 },
      benefits: [],
      paidMax: 0,
      freeMax: 0,
      origMt: '',
      children: [],
      padT: 0,
      padB: 0,
      borderTB: 0,
      currentH: 0,
      effectiveH: 0,
      childMbs: [],
      contentH: 0,
      needed: 0,
      top: 0,
    };
  });

  // ─── Phase 1a (READ — Reflow #1): натуральна кількість рядків h4 + метрики бенефітів ───
  for (const st of states) {
    st.paidH4 = readH4Lines(st.paidH4.els);
    st.freeH4 = readH4Lines(st.freeH4.els);

    const benEls = st.root.querySelectorAll<HTMLElement>('[data-bundle-benefit-title]');
    const benList: BenefitMeasurement[] = [];
    for (let i = 0; i < benEls.length; i++) {
      const ben = benEls[i];
      const parent = ben.parentElement;
      if (!parent) continue;
      const icon = parent.querySelector<HTMLElement>('[data-bundle-benefit-icon]');
      const benCs = getComputedStyle(ben);
      const parentCs = getComputedStyle(parent);
      const gap = parseFloat(parentCs.gap) || 0;
      const padL = parseFloat(parentCs.paddingLeft) || 0;
      const padR = parseFloat(parentCs.paddingRight) || 0;
      const baseAvailable = parent.clientWidth - padL - padR - gap;

      let iconRatio = 0;
      if (icon) {
        const iconCs = getComputedStyle(icon);
        iconRatio = getUnitTextWidth(icon.textContent || '', iconCs.fontWeight, iconCs.fontFamily);
      }

      benList.push({
        ben,
        icon,
        text: ben.textContent || '',
        fontWeight: benCs.fontWeight,
        fontFamily: benCs.fontFamily,
        baseAvailable,
        iconRatio,
      });
    }
    st.benefits = benList;
  }

  // ─── Phase 1b (WRITE): conditional force-break коротких h4 (Rule #26) ───
  let anyH4Broken = false;
  for (const st of states) {
    if (applyH4Breaks(st.paidH4)) anyH4Broken = true;
    if (applyH4Breaks(st.freeH4)) anyH4Broken = true;
  }

  // ─── Phase 1c (READ — Reflow #2, лише якщо були <br/>): max scrollHeight для h4 ───
  // (Якщо жоден h4 не ламався — layout ще чистий після Reflow #1, зайвого reflow не буде.)
  void anyH4Broken;
  for (const st of states) {
    if (st.paidH4.els.length > 0) {
      st.paidH4.maxH = Math.max(...st.paidH4.els.map((h) => h.scrollHeight));
    }
    if (st.freeH4.els.length > 0) {
      st.freeH4.maxH = Math.max(...st.freeH4.els.map((h) => h.scrollHeight));
    }
  }

  // ─── Phase 1d (WRITE): equalize h4 minHeight ───
  for (const st of states) {
    if (st.paidH4.els.length > 0) {
      const mh = `${st.paidH4.maxH}px`;
      for (const h of st.paidH4.els) h.style.minHeight = mh;
    }
    if (st.freeH4.els.length > 0) {
      const mh = `${st.freeH4.maxH}px`;
      for (const h of st.freeH4.els) h.style.minHeight = mh;
    }
  }

  // ─── Phase 2a (READ — Reflow #3): натуральна висота карток (Rule #3, #4, #42a) ───
  // Міряємо ДО зміни шрифтів бенефітів — точно як в оригінальному алгоритмі.
  for (const st of states) {
    if (st.paidCards.length > 0) {
      st.paidMax = Math.max(...st.paidCards.map((c) => c.clientHeight));
    }
    if (st.freeCards.length > 0) {
      st.freeMax = Math.max(...st.freeCards.map((c) => c.clientHeight));
    }
  }

  // ─── Phase 2b (WRITE): фіксуємо висоту карток і тимчасово знімаємо CTA marginTop ───
  // Шрифти бенефітів застосовуються синхронно у Phase 4 ПІСЛЯ Phase 3b, щоб Phase 3a
  // не форсував зайвий reflow із дробовими розмірами шрифту, але до першого paint.
  for (const st of states) {
    if (st.paidCards.length > 0) {
      setVar(st.root, '--tuned-paid-card-h', `${st.paidMax}px`);
      st.root.dataset.bundleNaturalPaidH = String(st.paidMax);
    }
    if (st.freeCards.length > 0) {
      setVar(st.root, '--tuned-free-card-h', `${st.freeMax}px`);
    }

    if (st.cta) {
      st.origMt = st.cta.style.marginTop || '';
      st.cta.style.marginTop = '0';
    }
  }

  // ─── Phase 3a (READ — Reflow #4): заміри для expand (Rule #42), adjuster (#39) і row-sync (#41, #43) ───
  const stateByRoot = new Map<HTMLElement, BundleState>();
  for (const st of states) {
    stateByRoot.set(st.root, st);
    const children = Array.from(st.root.children).filter((c) => {
      if (c.tagName === 'STYLE') return false;
      return getComputedStyle(c as HTMLElement).position !== 'absolute';
    }) as HTMLElement[];
    st.children = children;

    const rootCs = getComputedStyle(st.root);
    st.padT = parseFloat(rootCs.paddingTop) || 0;
    st.padB = parseFloat(rootCs.paddingBottom) || 0;
    const borderT = parseFloat(rootCs.borderTopWidth) || 0;
    const borderB = parseFloat(rootCs.borderBottomWidth) || 0;
    st.borderTB = borderT + borderB;
    st.currentH = st.root.clientHeight;
    st.effectiveH = st.currentH;

    let contentH = 0;
    const childMbs: number[] = [];
    for (let i = 0; i < children.length; i++) {
      contentH += children[i].offsetHeight;
      if (i < children.length - 1) {
        const mb = parseFloat(getComputedStyle(children[i]).marginBottom) || 0;
        childMbs.push(mb);
        contentH += mb;
      } else {
        childMbs.push(0);
      }
    }
    st.childMbs = childMbs;
    st.contentH = contentH;
    st.needed = st.padT + st.padB + contentH;
    st.top = st.root.getBoundingClientRect().top;
  }

  // Якщо викликали для підмножини бандлів, прочитаємо top/clientHeight решти сусідів у документі
  const allDocRoots = Array.from(document.querySelectorAll<HTMLElement>('[data-bundle-root]'));
  const externalInfo = new Map<HTMLElement, { top: number; clientHeight: number }>();
  for (const r of allDocRoots) {
    if (!stateByRoot.has(r)) {
      externalInfo.set(r, {
        top: r.getBoundingClientRect().top,
        clientHeight: r.clientHeight,
      });
    }
  }

  // ─── Phase 3b (COMPUTE + WRITE): expand → row-sync (#41, #43) → spacing adjuster (#39) ───
  // 1) Rule #42: expandBundleIfNeeded
  for (const st of states) {
    if (st.root.style.height) continue; // skip miniature (forcedHeight)
    if (st.children.length === 0) continue;
    if (st.needed > st.currentH + 1) {
      st.root.dataset.tunerOrigMinH = st.root.style.minHeight || '';
      st.root.style.minHeight = `${st.needed}px`;
      st.effectiveH = Math.max(st.currentH, st.needed);
    }
  }

  const getTop = (r: HTMLElement) => stateByRoot.get(r)?.top ?? externalInfo.get(r)?.top ?? 0;
  const getEffH = (r: HTMLElement) =>
    stateByRoot.get(r)?.effectiveH ?? externalInfo.get(r)?.clientHeight ?? 0;

  // 2) Rule #41: card-level sync (NARROW mates: same type/paid/free + top-Y match)
  const cardSyncDone = new Set<HTMLElement>();
  for (const st of states) {
    if (st.paidCards.length === 0 || cardSyncDone.has(st.root)) continue;
    const myType = st.root.getAttribute('data-bundle-type');
    const myPaid = st.root.getAttribute('data-bundle-paid');
    const myFree = st.root.getAttribute('data-bundle-free');
    const cardMates = allDocRoots.filter(
      (r) =>
        Math.abs(getTop(r) - st.top) < 10
        && r.getAttribute('data-bundle-type') === myType
        && r.getAttribute('data-bundle-paid') === myPaid
        && r.getAttribute('data-bundle-free') === myFree,
    );
    for (const r of cardMates) cardSyncDone.add(r);
    if (cardMates.length < 2) continue;

    const naturals = cardMates.map((r) => parseFloat(r.dataset.bundleNaturalPaidH || '0'));
    if (naturals.some((n) => !n || n <= 0)) continue;

    const cardRowMax = Math.max(...naturals);
    for (const r of cardMates) {
      const currentVar = parseFloat(r.style.getPropertyValue('--tuned-paid-card-h')) || 0;
      if (Math.abs(currentVar - cardRowMax) > 1) {
        r.style.setProperty('--tuned-paid-card-h', `${cardRowMax}px`);
      }
    }
  }

  // 3) Rule #43: bundle minHeight sync (BROAD mates: top-Y match, !style.height)
  const heightSyncDone = new Set<HTMLElement>();
  for (const st of states) {
    if (st.root.style.height || heightSyncDone.has(st.root)) continue;
    const heightMates = allDocRoots.filter(
      (r) => !r.style.height && Math.abs(getTop(r) - st.top) < 10,
    );
    for (const r of heightMates) heightSyncDone.add(r);
    if (heightMates.length < 2) continue;

    const rowMaxH = Math.max(...heightMates.map((r) => getEffH(r)));
    for (const r of heightMates) {
      const curH = getEffH(r);
      if (curH + 1 < rowMaxH) {
        if (r.dataset.tunerOrigMinH === undefined) {
          r.dataset.tunerOrigMinH = r.style.minHeight || '';
        }
        r.style.minHeight = `${rowMaxH}px`;
        const mateState = stateByRoot.get(r);
        if (mateState) {
          mateState.effectiveH = Math.max(curH, Math.round(rowMaxH - mateState.borderTB));
        }
      }
    }
  }

  // 4) Rule #39: adjustBundleSpacing — розподіл extraSpace по (N+1) слотах
  for (const st of states) {
    if (st.children.length < 2) {
      if (st.cta) st.cta.style.marginTop = st.origMt;
      continue;
    }
    const extraSpace = st.effectiveH - st.padT - st.padB - st.contentH;
    if (extraSpace <= 8) {
      if (st.cta) st.cta.style.marginTop = st.origMt;
      continue;
    }

    const slots = st.children.length + 1;
    const perSlot = Math.floor(extraSpace / slots);

    st.root.dataset.ajOrigPt = `${st.padT}px`;
    st.root.dataset.ajOrigPb = `${st.padB}px`;
    st.root.style.paddingTop = `${st.padT + perSlot}px`;
    st.root.style.paddingBottom = `${st.padB + perSlot}px`;

    for (let i = 0; i < st.children.length - 1; i++) {
      const c = st.children[i];
      const origMb = st.childMbs[i];
      c.dataset.ajOrigMb = `${origMb}px`;
      c.style.marginBottom = `${origMb + perSlot}px`;
    }

    if (st.cta) {
      // Зберігаємо origMt для idempotent reset при resize; marginTop лишається '0'.
      st.cta.dataset.ajOrigMt = st.origMt;
    }
  }

  // ─── Phase 4 (WRITE — синхронно в тому ж кадрі, після Phase 3b): шрифти бенефітів ───
  // Виконується ПІСЛЯ всіх read-фаз (тож не форсує синхронний reflow у JS), але ДО
  // першого малювання кадру — користувач не бачить жодної зміни розміру тексту бенефітів.
  for (const st of states) {
    for (const b of st.benefits) {
      const best = solveBenefitFontSize(
        b.text,
        b.fontWeight,
        b.fontFamily,
        b.baseAvailable,
        b.iconRatio,
      );
      const fsCss = `${best}px`;
      b.ben.style.fontSize = fsCss;
      if (b.icon) b.icon.style.fontSize = fsCss;
    }
  }
}

export function autoTuneBundle(root: HTMLElement) {
  autoTuneBundlesBatch([root]);
}

// ─── Спільний координатор для всіх BundleCard на сторінці ───
// Замість N незалежних rAF + resize + fonts.ready слухачів кожна картка реєструє свій root
// у useLayoutEffect; queueMicrotask збирає всі змонтовані пакети в один пакет і тюнить їх
// ДО першого paint (без стрибків розмірів і без зміни тексту бенефітів після появи).
const registeredRoots = new Set<HTMLElement>();
let batchRaf = 0;
let microtaskScheduled = false;
let listenersAttached = false;
let lastWindowWidth = 0;

function flushBatch() {
  batchRaf = 0;
  microtaskScheduled = false;
  if (registeredRoots.size === 0) return;
  autoTuneBundlesBatch(Array.from(registeredRoots));
}

function scheduleBatchTune() {
  if (batchRaf) return;
  batchRaf = requestAnimationFrame(flushBatch);
}

function scheduleMountTune() {
  if (microtaskScheduled) return;
  microtaskScheduled = true;
  queueMicrotask(() => {
    if (!microtaskScheduled) return;
    flushBatch();
  });
}

function onWindowResize() {
  const w = window.innerWidth;
  if (w === lastWindowWidth) return;
  lastWindowWidth = w;
  scheduleBatchTune();
}

function onWindowLoad() {
  scheduleBatchTune();
}

function attachGlobalListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  lastWindowWidth = window.innerWidth;
  window.addEventListener('resize', onWindowResize, { passive: true });
  if (typeof document !== 'undefined' && document.readyState !== 'complete') {
    window.addEventListener('load', onWindowLoad, { once: true });
  }
  if (typeof document !== 'undefined' && document.fonts?.ready && document.fonts.status !== 'loaded') {
    document.fonts.ready.then(() => {
      if (registeredRoots.size > 0) scheduleBatchTune();
    }).catch(() => {});
  }
}

function detachGlobalListeners() {
  if (!listenersAttached || typeof window === 'undefined') return;
  listenersAttached = false;
  microtaskScheduled = false;
  if (batchRaf) {
    cancelAnimationFrame(batchRaf);
    batchRaf = 0;
  }
  window.removeEventListener('resize', onWindowResize);
  window.removeEventListener('load', onWindowLoad);
}

export function observeBundleRoot(root: HTMLElement): () => void {
  registeredRoots.add(root);
  attachGlobalListeners();
  scheduleMountTune();
  return () => {
    registeredRoots.delete(root);
    if (registeredRoots.size === 0) {
      detachGlobalListeners();
    }
  };
}
