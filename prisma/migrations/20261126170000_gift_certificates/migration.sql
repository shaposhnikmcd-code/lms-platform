-- Подарункові сертифікати (курси / пакет / 3 консультації). Лише нові таблиці й типи.
CREATE TYPE "GiftCertificateKind" AS ENUM ('COURSES', 'BUNDLE', 'CONSULTATIONS');
CREATE TYPE "GiftCertificateStatus" AS ENUM ('PENDING', 'ACTIVE', 'REDEEMED', 'CANCELLED');
CREATE TYPE "GiftDelivery" AS ENUM ('TO_RECIPIENT', 'TO_BUYER');

CREATE TABLE "GiftCertificate" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "orderReference" TEXT NOT NULL,
    "kind" "GiftCertificateKind" NOT NULL,
    "courseSlugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bundleId" TEXT,
    "title" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "basePrice" INTEGER NOT NULL,
    "promoCode" TEXT,
    "promoCodeId" TEXT,
    "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "status" "GiftCertificateStatus" NOT NULL DEFAULT 'PENDING',
    "buyerName" TEXT NOT NULL,
    "buyerEmail" TEXT NOT NULL,
    "buyerPhone" TEXT,
    "delivery" "GiftDelivery" NOT NULL,
    "recipientName" TEXT,
    "recipientEmail" TEXT,
    "message" TEXT,
    "validMonths" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "emailSentAt" TIMESTAMP(3),
    "emailError" TEXT,
    "redeemedAt" TIMESTAMP(3),
    "redeemedEmail" TEXT,
    "redeemedUserId" TEXT,
    "redeemedFreeSlugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "provisionedAt" TIMESTAMP(3),
    "provisionError" TEXT,
    "consultationsUsed" INTEGER NOT NULL DEFAULT 0,
    "adminNote" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'uk',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GiftCertificate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GiftCertificate_code_key" ON "GiftCertificate"("code");
CREATE UNIQUE INDEX "GiftCertificate_orderReference_key" ON "GiftCertificate"("orderReference");
CREATE INDEX "GiftCertificate_status_idx" ON "GiftCertificate"("status");
CREATE INDEX "GiftCertificate_paymentStatus_idx" ON "GiftCertificate"("paymentStatus");
CREATE INDEX "GiftCertificate_buyerEmail_idx" ON "GiftCertificate"("buyerEmail");
CREATE INDEX "GiftCertificate_recipientEmail_idx" ON "GiftCertificate"("recipientEmail");

CREATE TABLE "GiftCertificateEvent" (
    "id" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actor" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftCertificateEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GiftCertificateEvent_certificateId_createdAt_idx" ON "GiftCertificateEvent"("certificateId", "createdAt");

ALTER TABLE "GiftCertificateEvent" ADD CONSTRAINT "GiftCertificateEvent_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "GiftCertificate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
