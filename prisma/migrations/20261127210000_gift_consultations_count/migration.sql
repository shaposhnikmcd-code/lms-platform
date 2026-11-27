-- Сертифікати на консультації з кількома варіантами (кількість + ціна задає адмін).
-- Лише додавання: дві nullable-колонки без значення за замовчуванням.
--  * AppSetting.json — налаштування, що не вміщається в одне число
--    (`giftConsultationPackages` = масив `[{ count, price }]`). Наявні рядки лишаються з NULL.
--  * GiftCertificate.consultationsCount — скільки консультацій дає сертифікат, фіксується
--    в момент купівлі. Старі сертифікати лишаються з NULL = 3 (`giftConsultationsCount`).

ALTER TABLE "AppSetting" ADD COLUMN "json" JSONB;

ALTER TABLE "GiftCertificate" ADD COLUMN "consultationsCount" INTEGER;
