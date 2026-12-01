-- Службові сповіщення в адмінці «Поліграфія» → «Менеджери»: дві нові теми підписки
-- менеджера — сертифікати (куплено на консультації, повернення коштів, доступ не видано)
-- і «товар без перекладу». Лише додавання: дві колонки зі значенням за замовчуванням false,
-- тож наявні менеджери нічого нового не отримують, а сповіщення йдуть запасним шляхом
-- (env GIFT_NOTIFY_EMAILS / PRINT_NOTIFY_EMAILS, без нього — edu@), як і до цієї зміни.

ALTER TABLE "KonektorManager" ADD COLUMN "notifyOnGifts" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "KonektorManager" ADD COLUMN "notifyOnCatalog" BOOLEAN NOT NULL DEFAULT false;
