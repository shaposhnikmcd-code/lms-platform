-- Подарункові сертифікати: відкладене вручення і нагадування про строк дії.
-- Лише нові необов'язкові колонки.
ALTER TABLE "GiftCertificate"
  ADD COLUMN "deliverAt" TIMESTAMP(3),
  ADD COLUMN "recipientSentAt" TIMESTAMP(3),
  ADD COLUMN "expiryReminderSentAt" TIMESTAMP(3);
