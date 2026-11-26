-- Каталог «Поліграфія»: товари (наліпки тощо) і позиції замовлення з кількістю.
-- Лише нові таблиці — наявні замовлення Конектора не змінюються (без позицій = 1 × Конектор).
CREATE TABLE "PrintProduct" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "titleUk" TEXT NOT NULL,
    "titleEn" TEXT,
    "titlePl" TEXT,
    "descriptionUk" TEXT NOT NULL DEFAULT '',
    "descriptionEn" TEXT,
    "descriptionPl" TEXT,
    "price" INTEGER NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "pausedLabel" TEXT,
    "pausedNote" TEXT,
    "pausedLabelEn" TEXT,
    "pausedNoteEn" TEXT,
    "pausedLabelPl" TEXT,
    "pausedNotePl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "PrintProduct_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PrintProduct_slug_key" ON "PrintProduct"("slug");
CREATE INDEX "PrintProduct_active_sortOrder_idx" ON "PrintProduct"("active", "sortOrder");

CREATE TABLE "ConnectorOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT,
    "title" TEXT NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "ConnectorOrderItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ConnectorOrderItem_orderId_idx" ON "ConnectorOrderItem"("orderId");
CREATE INDEX "ConnectorOrderItem_productId_idx" ON "ConnectorOrderItem"("productId");

ALTER TABLE "ConnectorOrderItem" ADD CONSTRAINT "ConnectorOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ConnectorOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConnectorOrderItem" ADD CONSTRAINT "ConnectorOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "PrintProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Перший товар: 3D стікери «НЕодин» (текст і ціна — від Інституту, 25.11.2026).
INSERT INTO "PrintProduct" ("id", "slug", "titleUk", "titleEn", "titlePl", "descriptionUk", "descriptionEn", "descriptionPl", "price", "images", "sortOrder", "updatedAt")
VALUES (
  'print_neodyn_stickers',
  'neodyn-3d-stickers',
  '3D стікери «НЕодин»',
  '3D stickers “NEodyn” (“Not alone”)',
  'Naklejki 3D „NEodyn” („Nie sam”)',
  E'Маленькі нагадування про те, що об’єднує нас: близькість, підтримку, спільність і цінність бути поруч одне з одним.\n\nОб’ємні тематичні стікери з символами та фразами концепції нашого інституту. Ми створили їх, щоб важливе завжди було перед очима. Додайте їх до святкових подарунків близьким та рідним ❤️',
  E'Little reminders of what brings us together: closeness, support, community and the value of being there for one another.\n\nRaised themed stickers with the symbols and phrases of our institute’s concept. We made them so that what matters is always in sight. Add them to holiday gifts for your loved ones ❤️',
  E'Małe przypomnienia o tym, co nas łączy: bliskość, wsparcie, wspólnota i wartość bycia obok siebie.\n\nWypukłe naklejki tematyczne z symbolami i hasłami koncepcji naszego instytutu. Stworzyliśmy je, aby to, co ważne, było zawsze przed oczami. Dodaj je do świątecznych prezentów dla bliskich ❤️',
  150,
  ARRAY['/polihrafiia/neodyn-1.jpg', '/polihrafiia/neodyn-2.jpg', '/polihrafiia/neodyn-3.jpg', '/polihrafiia/neodyn-4.jpg'],
  10,
  CURRENT_TIMESTAMP
);
