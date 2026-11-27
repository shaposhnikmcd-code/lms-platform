-- Залишки товарів «Поліграфії» і гри «Конектор» + підписка «Повідомити, коли зʼявиться».
-- Лише додавання: нові nullable-колонки, нова таблиця, CHECK. NULL у `stock` = залишок
-- не ведеться, продаж без обмежень (як до цієї міграції) — після викату нічого не зникає.

ALTER TABLE "PrintProduct" ADD COLUMN "stock" INTEGER;
ALTER TABLE "PrintProduct" ADD CONSTRAINT "PrintProduct_stock_nonnegative" CHECK ("stock" IS NULL OR "stock" >= 0);

ALTER TABLE "ConnectorSalesSetting" ADD COLUMN "stock" INTEGER;
ALTER TABLE "ConnectorSalesSetting" ADD CONSTRAINT "ConnectorSalesSetting_stock_nonnegative" CHECK ("stock" IS NULL OR "stock" >= 0);

-- Позначки «залишок під замовлення списано» / «повернуто» (повернення — рівно один раз).
ALTER TABLE "ConnectorOrder" ADD COLUMN "stockReservedAt" TIMESTAMP(3),
ADD COLUMN "stockReleasedAt" TIMESTAMP(3);

CREATE TABLE "PrintStockSubscription" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "productId" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'uk',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),
    "pendingKey" TEXT,

    CONSTRAINT "PrintStockSubscription_pkey" PRIMARY KEY ("id")
);

-- `pendingKey` = «<товар>|<пошта>» лише поки підписка чекає (NULL після листа) — так
-- унікальність (пошта, товар) діє серед ще не сповіщених.
CREATE UNIQUE INDEX "PrintStockSubscription_pendingKey_key" ON "PrintStockSubscription"("pendingKey");
CREATE INDEX "PrintStockSubscription_productId_notifiedAt_idx" ON "PrintStockSubscription"("productId", "notifiedAt");
