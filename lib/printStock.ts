import { after } from "next/server";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { sendEmail, esc, appBaseUrl } from "@/lib/mailer";
import { notifyManagersLowStock } from "@/lib/connectorNotifications";
import { notifyStaff, tgEscape } from "@/lib/staffNotifications";
import { CONNECTOR_SALES_SINGLETON_ID } from "@/lib/connectorSales";
import { CONNECTOR_ITEM_KEY, CONNECTOR_ITEM_TITLE } from "@/lib/printOrderItems";
import {
  PRINT_STOCK_RESERVATION_MINUTES,
  LATE_PAYMENT_STOCK_WARNING,
  backInStockTrigger,
  isStockAvailable,
  sortStockLines,
  stockThresholdCrossing,
  stockLinesForOrder,
  stockReturnPlan,
  stockSubscriptionPendingKey,
  type StockCrossing,
  type StockLine,
  type StockShortage,
} from "@/lib/printStockRules";
import {
  describeMissingTranslations,
  hasMissingTranslations,
  missingTranslations,
  ukTextsChanged,
  translationsGotWorse,
  type TranslatableTexts,
} from "@/lib/printTranslations";

/// Залишки «Поліграфії» і гри «Конектор» — усе, що пише й читає БД.
/// Чисті правила (план повернення, валідація поля адмінки) — `lib/printStockRules.ts`.
///
/// Життєвий цикл одиниці:
///   1. `POST /api/connector` — `reserveStock` в одній транзакції зі створенням замовлення
///      (атомарний `UPDATE … WHERE stock IS NULL OR stock >= q`), позначка `stockReservedAt`.
///   2. Оплата прийшла — нічого не робимо (залишок уже списано).
///   3. Відмова WFP (`releaseOrderStockByReference`) або 30 хв без оплати
///      (`releaseExpiredStockReservations`) — повернення рівно один раз: claim через
///      `stockReleasedAt`.
///   4. Оплата прийшла після повернення — `reReserveAfterLatePayment`: списати знову, а не
///      вдалося — замовлення однаково PAID, у `managerNote` попередження.

export * from "@/lib/printStockRules";

type Tx = Prisma.TransactionClient;

/// Товару не вистачило — кидається всередині транзакції, щоб відкотити списання.
export class OutOfStockError extends Error {
  constructor(readonly shortages: StockShortage[]) {
    super("out_of_stock");
  }
}

/// Списати залишок під рядки замовлення. Викликати лише всередині транзакції: при
/// нестачі повертає перелік `shortages`, і викликач МУСИТЬ відкотити транзакцію (кинути
/// `OutOfStockError`), бо інші рядки вже списані. `tracked` — чи хоч один рядок реально
/// зменшив залишок (у товару, чий залишок ведеться). `crossings` — товари, чий залишок
/// цим списанням перетнув поріг «мало» / «0» (старе й нове значення — з того самого
/// атомарного UPDATE … RETURNING, без окремого читання); сповіщати менеджерів —
/// ПІСЛЯ коміту транзакції (`notifyManagersLowStock`).
export async function reserveStock(
  tx: Tx,
  lines: StockLine[],
): Promise<{ shortages: StockShortage[]; tracked: boolean; crossings: StockCrossing[] }> {
  const shortages: StockShortage[] = [];
  const crossings: StockCrossing[] = [];
  let tracked = false;
  const noteCrossing = (key: string, title: string, row: { before: number | null; after: number | null }) => {
    const kind = stockThresholdCrossing(row.before, row.after);
    if (kind) crossings.push({ key, title, kind, left: row.after ?? 0 });
  };
  for (const line of sortStockLines(lines)) {
    const q = line.quantity;
    if (line.key === CONNECTOR_ITEM_KEY) {
      const rows = await tx.$queryRaw<{ before: number | null; after: number | null }[]>`
        UPDATE "ConnectorSalesSetting" SET "stock" = "stock" - ${q}
        WHERE "id" = ${CONNECTOR_SALES_SINGLETON_ID} AND ("stock" IS NULL OR "stock" >= ${q})
        RETURNING ("stock" + ${q})::int AS "before", "stock" AS "after"`;
      if (rows.length > 0) {
        if (rows[0].after !== null) {
          tracked = true;
          noteCrossing(CONNECTOR_ITEM_KEY, CONNECTOR_ITEM_TITLE, rows[0]);
        }
        continue;
      }
      // Рядка налаштувань нема взагалі — залишок не ведеться (продаж відкритий).
      const cur = await tx.$queryRaw<{ stock: number | null }[]>`
        SELECT "stock" FROM "ConnectorSalesSetting" WHERE "id" = ${CONNECTOR_SALES_SINGLETON_ID}`;
      if (cur.length === 0) continue;
      shortages.push({ productId: line.key, available: cur[0].stock ?? 0 });
    } else {
      const rows = await tx.$queryRaw<{ before: number | null; after: number | null; title: string }[]>`
        UPDATE "PrintProduct" SET "stock" = "stock" - ${q}
        WHERE "id" = ${line.key} AND ("stock" IS NULL OR "stock" >= ${q})
        RETURNING ("stock" + ${q})::int AS "before", "stock" AS "after", "titleUk" AS "title"`;
      if (rows.length > 0) {
        if (rows[0].after !== null) {
          tracked = true;
          noteCrossing(line.key, rows[0].title, rows[0]);
        }
        continue;
      }
      const cur = await tx.$queryRaw<{ stock: number | null }[]>`
        SELECT "stock" FROM "PrintProduct" WHERE "id" = ${line.key}`;
      shortages.push({ productId: line.key, available: cur[0]?.stock ?? 0 });
    }
  }
  return { shortages, tracked, crossings };
}

/// Поточні залишки для ключів (`'connector'` / id товару). `null` — не ведеться.
async function readStocks(tx: Tx, keys: string[]): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  if (keys.includes(CONNECTOR_ITEM_KEY)) {
    const row = await tx.connectorSalesSetting.findUnique({
      where: { id: CONNECTOR_SALES_SINGLETON_ID },
      select: { stock: true },
    });
    out[CONNECTOR_ITEM_KEY] = row?.stock ?? null;
  }
  const ids = keys.filter((k) => k !== CONNECTOR_ITEM_KEY);
  if (ids.length > 0) {
    const rows = await tx.printProduct.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true } });
    for (const r of rows) out[r.id] = r.stock;
  }
  return out;
}

/// Повернути залишок неоплаченого замовлення. Рівно один раз: claim — атомарне
/// встановлення `stockReleasedAt` (лише якщо списання було, повернення ще не було і
/// замовлення не оплачене); claim і повернення — одна транзакція. true — повернуто.
export async function releaseOrderStock(orderId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const claimed = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "ConnectorOrder" SET "stockReleasedAt" = ${now}
      WHERE "id" = ${orderId}
        AND "stockReservedAt" IS NOT NULL
        AND "stockReleasedAt" IS NULL
        AND "paymentStatus" IN ('PENDING', 'FAILED')
      RETURNING "id"`;
    if (claimed.length === 0) return false;

    const items = await tx.connectorOrderItem.findMany({
      where: { orderId },
      select: { productId: true, quantity: true },
    });
    const keys = stockLinesForOrder(items).map((l) => l.key);
    const plan = stockReturnPlan(items, await readStocks(tx, keys));
    for (const line of sortStockLines(plan)) {
      if (line.key === CONNECTOR_ITEM_KEY) {
        await tx.$executeRaw`
          UPDATE "ConnectorSalesSetting" SET "stock" = "stock" + ${line.quantity}
          WHERE "id" = ${CONNECTOR_SALES_SINGLETON_ID} AND "stock" IS NOT NULL`;
      } else {
        await tx.$executeRaw`
          UPDATE "PrintProduct" SET "stock" = "stock" + ${line.quantity}
          WHERE "id" = ${line.key} AND "stock" IS NOT NULL`;
      }
    }
    return true;
  });
}

/// Те саме за номером замовлення (callback WFP з відмовою/простроченням).
export async function releaseOrderStockByReference(orderReference: string): Promise<boolean> {
  const order = await prisma.connectorOrder.findUnique({ where: { orderReference }, select: { id: true } });
  if (!order) return false;
  return releaseOrderStock(order.id);
}

/// Не частіше ніж раз на стільки мс на інстанс — для виклику з публічної сторінки.
const LAZY_RELEASE_THROTTLE_MS = 15_000;
let lastLazyReleaseAt = 0;

/// «Ледаче» звільнення: замовлення PENDING, що тримають залишок довше
/// `PRINT_STOCK_RESERVATION_MINUTES`, повертають його. Частішого cron на нашому плані
/// Vercel немає, тож викликається перед читанням каталогу для /games, перед списанням у
/// `POST /api/connector` і з нічного `reconcile-payments`. Розсилку «знову в наявності»
/// НЕ запускає. `force` — без тротлінгу (списання і cron). Повертає кількість звільнених.
export async function releaseExpiredStockReservations(opts: { force?: boolean; limit?: number } = {}): Promise<number> {
  const nowMs = Date.now();
  if (!opts.force && nowMs - lastLazyReleaseAt < LAZY_RELEASE_THROTTLE_MS) return 0;
  lastLazyReleaseAt = nowMs;
  const cutoff = new Date(nowMs - PRINT_STOCK_RESERVATION_MINUTES * 60_000);
  const expired = await prisma.connectorOrder.findMany({
    where: {
      paymentStatus: "PENDING",
      stockReservedAt: { not: null, lt: cutoff },
      stockReleasedAt: null,
    },
    select: { id: true },
    orderBy: { stockReservedAt: "asc" },
    take: opts.limit ?? 50,
  });
  let released = 0;
  for (const o of expired) {
    try {
      if (await releaseOrderStock(o.id)) released += 1;
    } catch (e) {
      console.error("[printStock] release failed:", o.id, e);
    }
  }
  return released;
}

/// Оплата прийшла після того, як залишок повернули. Пробуємо списати знову (атомарно, як
/// при оформленні). Не вийшло — замовлення лишається PAID (гроші зафіксовано), а в
/// `managerNote` дописується попередження на початок. Повертає текст попередження для
/// нотифікації менеджерам або null. Не кидає.
export async function reReserveAfterLatePayment(
  orderReference: string,
): Promise<{ result: "not_needed" | "reserved" | "short"; warning: string | null }> {
  try {
    const order = await prisma.connectorOrder.findUnique({
      where: { orderReference },
      select: { id: true, stockReleasedAt: true, items: { select: { productId: true, quantity: true, title: true } } },
    });
    if (!order || !order.stockReleasedAt) return { result: "not_needed", warning: null };

    try {
      const crossings = await prisma.$transaction(async (tx) => {
        const claim = await tx.connectorOrder.updateMany({
          where: { id: order.id, stockReleasedAt: { not: null } },
          data: { stockReleasedAt: null, stockReservedAt: new Date() },
        });
        if (claim.count === 0) throw new Error("not_needed");
        const r = await reserveStock(tx, stockLinesForOrder(order.items));
        if (r.shortages.length > 0) throw new OutOfStockError(r.shortages);
        return r.crossings;
      });
      // Повторне списання — теж списання: перетнуло поріг — сигнал менеджерам (не кидає).
      await notifyManagersLowStock(crossings);
      return { result: "reserved", warning: null };
    } catch (e) {
      if (e instanceof Error && e.message === "not_needed") return { result: "not_needed", warning: null };
      if (!(e instanceof OutOfStockError)) throw e;
      const names = e.shortages
        .map((s) => {
          const title =
            s.productId === CONNECTOR_ITEM_KEY
              ? CONNECTOR_ITEM_TITLE
              : order.items.find((i) => i.productId === s.productId)?.title ?? s.productId;
          return `${title} — на складі ${s.available}`;
        })
        .join("; ");
      const warning = `${LATE_PAYMENT_STOCK_WARNING} (${names})`;
      await prisma.$executeRaw`
        UPDATE "ConnectorOrder"
        SET "managerNote" = CASE
          WHEN COALESCE(TRIM("managerNote"), '') = '' THEN ${warning}
          ELSE ${warning} || E'\n\n' || "managerNote" END
        WHERE "id" = ${order.id}`;
      return { result: "short", warning };
    }
  } catch (e) {
    console.error("[printStock] reReserveAfterLatePayment failed:", orderReference, e);
    return { result: "not_needed", warning: null };
  }
}

/// Зовнішній продаж гри (сайт Тетяни): мінус одна гра без відмови, лише коли залишок
/// ведеться і ще не 0 (нижче нуля не опускаємо; при 0 — нічого не міняємо). Повертає перетин
/// порогу для сигналу менеджерам (старе = нове + 1, бо UPDATE спрацьовує лише при stock > 0).
/// Не кидає.
export async function decrementGameStockForExternalSale(): Promise<StockCrossing[]> {
  try {
    const rows = await prisma.$queryRaw<{ before: number; after: number }[]>`
      UPDATE "ConnectorSalesSetting" SET "stock" = "stock" - 1
      WHERE "id" = ${CONNECTOR_SALES_SINGLETON_ID} AND "stock" IS NOT NULL AND "stock" > 0
      RETURNING ("stock" + 1)::int AS "before", "stock" AS "after"`;
    if (rows.length === 0) return [];
    const kind = stockThresholdCrossing(rows[0].before, rows[0].after);
    return kind ? [{ key: CONNECTOR_ITEM_KEY, title: CONNECTOR_ITEM_TITLE, kind, left: rows[0].after }] : [];
  } catch (e) {
    console.error("[printStock] external sale stock decrement failed:", e);
    return [];
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// «Повідомити, коли зʼявиться»
// ─────────────────────────────────────────────────────────────────────────────

const STOCK_LOCALES = ["uk", "en", "pl"] as const;

function productFilter(productKey: string): Prisma.Sql {
  return productKey === CONNECTOR_ITEM_KEY ? Prisma.sql`"productId" IS NULL` : Prisma.sql`"productId" = ${productKey}`;
}

/// Скільки людей чекає на кожен товар: `{ connector: N, <id>: N }`.
export async function waitingCountsByProduct(): Promise<Record<string, number>> {
  const rows = await prisma.printStockSubscription.groupBy({
    by: ["productId"],
    where: { notifiedAt: null },
    _count: { _all: true },
  });
  const out: Record<string, number> = {};
  for (const r of rows) out[r.productId ?? CONNECTOR_ITEM_KEY] = r._count._all;
  return out;
}

export async function waitingCount(productKey: string): Promise<number> {
  return prisma.printStockSubscription.count({
    where: { notifiedAt: null, productId: productKey === CONNECTOR_ITEM_KEY ? null : productKey },
  });
}

/// Стан товару для підписки й розсилки: назва (українською — як усі листи), залишок, пауза.
export async function stockTarget(
  productKey: string,
): Promise<{ title: string; stock: number | null; paused: boolean; active: boolean } | null> {
  if (productKey === CONNECTOR_ITEM_KEY) {
    const row = await prisma.connectorSalesSetting.findUnique({
      where: { id: CONNECTOR_SALES_SINGLETON_ID },
      select: { stock: true, paused: true },
    });
    return { title: CONNECTOR_ITEM_TITLE, stock: row?.stock ?? null, paused: row?.paused ?? false, active: true };
  }
  const p = await prisma.printProduct.findUnique({
    where: { id: productKey },
    select: { titleUk: true, stock: true, paused: true, active: true },
  });
  return p ? { title: p.titleUk, stock: p.stock, paused: p.paused, active: p.active } : null;
}

/// Записати підписку. Повтор тієї ж пошти на той самий товар, поки лист не пішов, —
/// без дубля (унікальний `pendingKey`, ON CONFLICT DO NOTHING).
export async function subscribeStockNotify(args: { productKey: string; email: string; locale: string }): Promise<void> {
  const email = args.email.trim().toLowerCase();
  const locale = (STOCK_LOCALES as readonly string[]).includes(args.locale) ? args.locale : "uk";
  await prisma.printStockSubscription.createMany({
    data: [
      {
        email,
        productId: args.productKey === CONNECTOR_ITEM_KEY ? null : args.productKey,
        locale,
        pendingKey: stockSubscriptionPendingKey(args.productKey, email),
      },
    ],
    skipDuplicates: true,
  });
}

function gamesUrl(locale: string): string {
  const loc = (STOCK_LOCALES as readonly string[]).includes(locale) ? locale : "uk";
  return `${appBaseUrl()}${loc === "uk" ? "" : `/${loc}`}/games`;
}

function backInStockHtml(title: string, url: string): string {
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f6f1e7;padding:24px;color:#1c1917">
    <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e7e0d0;border-radius:12px;overflow:hidden">
      <div style="background:#12281F;color:#F2C76D;padding:22px 28px;font-size:20px;font-weight:600">Знову в наявності</div>
      <div style="padding:24px 28px;font-size:15px;line-height:1.6;color:#292524">
        <p>Вітаємо!</p>
        <p>Ви просили повідомити, коли товар зʼявиться в наявності. Він знову є:</p>
        <p style="margin:8px 0 16px;font-weight:600">${esc(title)}</p>
        <p>Замовити можна на сторінці «Поліграфія» — доставка Новою Поштою.</p>
        <p style="margin:22px 0"><a href="${esc(url)}" style="display:inline-block;background:#D4A843;color:#12281F;padding:12px 26px;text-decoration:none;border-radius:8px;font-weight:700">Перейти до замовлення</a></p>
        <p style="color:#78716c;font-size:13px">Цей лист надіслано один раз на ваше прохання. Більше листів про цей товар не буде.</p>
      </div>
    </div>
    <div style="text-align:center;color:#a8a29e;font-size:11px;margin-top:16px">Український інститут Душеопіки та Психотерапії · edu@uimp.com.ua</div>
  </div>`;
}

/// Між листами — пауза, щоб не впертися в ліміт запитів поштового сервісу.
const SEND_SPACING_MS = 600;
/// Скільки листів за один виклик (решта лишиться чекати наступного збереження адміном).
const SEND_MAX_PER_RUN = 80;

/// Розіслати «знову в наявності» тим, хто чекає на цей товар, — лише якщо його справді
/// можна купити (видно, не на паузі, залишок не 0). Кожна підписка claim-иться окремо
/// (`notifiedAt` + `pendingKey=NULL`) ДО відправки, тож подвійний клік адміна дублів не
/// дасть. Лист не пішов — claim знімається, підписка чекає далі. Не кидає.
export async function sendBackInStockEmails(productKey: string): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  try {
    const target = await stockTarget(productKey);
    if (!target || !isStockAvailable(target)) return { sent, failed };
    for (let n = 0; n < SEND_MAX_PER_RUN; n++) {
      const now = new Date();
      const rows = await prisma.$queryRaw<{ id: string; email: string; locale: string }[]>`
        UPDATE "PrintStockSubscription" SET "notifiedAt" = ${now}, "pendingKey" = NULL
        WHERE "id" = (
          SELECT "id" FROM "PrintStockSubscription"
          WHERE ${productFilter(productKey)} AND "notifiedAt" IS NULL
          ORDER BY "createdAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING "id", "email", "locale"`;
      if (rows.length === 0) break;
      const sub = rows[0];
      const r = await sendEmail({
        to: sub.email,
        subject: `Знову в наявності: ${target.title}`,
        html: backInStockHtml(target.title, gamesUrl(sub.locale)),
      });
      if (r.ok) {
        sent += 1;
      } else {
        failed += 1;
        console.error("[printStock] back-in-stock email failed:", sub.email, r.error);
        try {
          await prisma.printStockSubscription.update({
            where: { id: sub.id },
            data: { notifiedAt: null, pendingKey: stockSubscriptionPendingKey(productKey, sub.email) },
          });
        } catch {
          // Ця ж пошта вже підписалась знову — нова підписка й так чекає.
        }
        break; // поштовий сервіс відмовив — не мучимо решту, вони дочекаються наступного разу
      }
      await new Promise((res) => setTimeout(res, SEND_SPACING_MS));
    }
  } catch (e) {
    console.error("[printStock] sendBackInStockEmails failed:", productKey, e);
  }
  return { sent, failed };
}

/// Після збереження товару чи гри в адмінці: якщо стан перейшов у «можна купити» (або
/// товар і був доступний, а хтось ще чекає після збою/ліміту), — розсилка тим, хто чекає,
/// ПІСЛЯ відповіді адміну (`after`). Те саме правило для обох API адмінки.
/// `before` — стан до збереження (null — невідомо, рахується як «купити не можна»).
/// Повертає, скільки листів поставлено в чергу (0 — розсилки нема). Викликати лише з
/// обробника запиту (через `after`). Не кидає.
export async function queueBackInStockAfterSave(
  productKey: string,
  before: { stock: number | null; paused: boolean; active?: boolean } | null,
): Promise<number> {
  try {
    const target = await stockTarget(productKey);
    if (!target) return 0;
    const waiting = await waitingCount(productKey);
    const trigger = backInStockTrigger(before, target, waiting);
    if (!trigger) return 0;
    console.log(`[printStock] back-in-stock ${productKey}: ${trigger}, waiting=${waiting}`);
    after(() => sendBackInStockEmails(productKey).then(() => undefined));
    return waiting;
  } catch (e) {
    console.error("[printStock] queueBackInStockAfterSave failed:", productKey, e);
    return 0;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Лист «товар без перекладу»
// ─────────────────────────────────────────────────────────────────────────────

function missingTranslationsHtml(args: {
  title: string;
  missingLine: string;
  uk: TranslatableTexts;
  adminUrl: string;
}): string {
  const row = (label: string, value: string | null | undefined) =>
    value && value.trim()
      ? `<p style="margin:14px 0 4px;color:#78716c;font-size:13px">${esc(label)}</p>
         <div style="white-space:pre-wrap;background:#faf7f0;border:1px solid #eee4cf;border-radius:8px;padding:10px 12px">${esc(value)}</div>`
      : "";
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f6f1e7;padding:24px;color:#1c1917">
    <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e7e0d0;border-radius:12px;overflow:hidden">
      <div style="background:#12281F;color:#F2C76D;padding:22px 28px;font-size:20px;font-weight:600">Товар без перекладу</div>
      <div style="padding:24px 28px;font-size:15px;line-height:1.6;color:#292524">
        <p style="margin:0 0 8px;font-weight:600">${esc(args.title)}</p>
        <p style="margin:0 0 8px">Бракує перекладу: <strong>${esc(args.missingLine)}</strong></p>
        <p style="margin:0 0 8px;color:#57534e">Англо- і польськомовні відвідувачі бачать на місці цих полів українське або нічого. Українські тексти для перекладу:</p>
        ${row("Назва (UK)", args.uk.titleUk)}
        ${row("Опис (UK)", args.uk.descriptionUk)}
        ${row("Текст кнопки паузи (UK)", args.uk.pausedLabel)}
        ${row("Пояснення паузи (UK)", args.uk.pausedNote)}
        <p style="margin:22px 0 6px"><a href="${esc(args.adminUrl)}" style="display:inline-block;background:#D4A843;color:#12281F;padding:12px 26px;text-decoration:none;border-radius:8px;font-weight:700">Відкрити адмінку «Поліграфія»</a></p>
        <p style="color:#78716c;font-size:13px">Переклади вносяться у вкладці «Товари».</p>
      </div>
    </div>
    <div style="text-align:center;color:#a8a29e;font-size:11px;margin-top:16px">UIMP · автоматичне службове повідомлення</div>
  </div>`;
}

/// Сповіщення «товар без перекладу» (лист + Telegram) через `notifyStaff`, тема 'catalog':
/// менеджерам з увімкненим «Товари без перекладу» (вкладка «Менеджери»), а нікого — запасним
/// шляхом на `PRINT_NOTIFY_EMAILS` (без env — edu@). Лише коли збереження змінило українські
/// тексти (або товар щойно створено, `before = null`) або погіршило повноту перекладів
/// (стерли переклад), і бракує англійського чи польського перекладу. Не кидає — збій
/// сповіщення не ламає збереження. Повертає, чи все дійшло без помилок (пропуск гардом
/// середовища — теж «дійшло»).
export async function sendMissingTranslationsEmail(args: {
  title: string;
  before: TranslatableTexts | null;
  after: TranslatableTexts;
}): Promise<boolean> {
  try {
    if (!ukTextsChanged(args.before, args.after) && !translationsGotWorse(args.before, args.after)) return false;
    const missing = missingTranslations(args.after);
    if (!hasMissingTranslations(missing)) return false;
    const missingLine = describeMissingTranslations(missing);
    const adminUrl = `${appBaseUrl()}/dashboard/admin/connector`;
    const html = missingTranslationsHtml({ title: args.title, missingLine, uk: args.after, adminUrl });
    const r = await notifyStaff("catalog", {
      subject: `Поліграфія: товар без перекладу — ${args.title}`,
      html,
      telegramText: [
        `🌐 <b>Товар без перекладу</b> — ${tgEscape(args.title)}`,
        `Бракує: ${tgEscape(missingLine)}`,
        `<a href="${tgEscape(adminUrl)}">Відкрити «Поліграфію» →</a>`,
      ].join("\n"),
    });
    return r.emailsFailed === 0 && r.telegramFailed === 0;
  } catch (e) {
    console.error("[printStock] sendMissingTranslationsEmail failed:", args.title, e);
    return false;
  }
}
