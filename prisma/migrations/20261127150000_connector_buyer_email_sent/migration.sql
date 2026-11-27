-- Позначка «лист покупцеві «Замовлення прийнято» пішов» — щоб нічний reconcile-payments
-- добирав замовлення, де відправка з callback-а впала. Лише додавання: одна nullable-колонка,
-- без значення за замовчуванням. Старі замовлення лишаються з NULL — cron їх не чіпає завдяки
-- нижній межі дати в коді (`PAID_EMAIL_RETRY_SINCE`, lib/connectorBuyerEmails.ts).

ALTER TABLE "ConnectorOrder" ADD COLUMN "buyerEmailSentAt" TIMESTAMP(3);
