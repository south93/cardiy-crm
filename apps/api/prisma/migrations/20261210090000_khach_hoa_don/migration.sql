-- CreateTable
CREATE TABLE "customer_profiles" (
    "customer_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "facebook" TEXT,
    "invoice_kind" TEXT,
    "invoice_name" TEXT,
    "invoice_address" TEXT,
    "province" TEXT,
    "ward" TEXT,
    "buyer_name" TEXT,
    "budget_code" TEXT,
    "id_number" TEXT,
    "passport_no" TEXT,
    "invoice_email" TEXT,
    "invoice_phone" TEXT,
    "bank_code" TEXT,
    "bank_account" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_profiles_pkey" PRIMARY KEY ("customer_id")
);

-- CreateIndex
CREATE INDEX "customer_profiles_tenant_id_idx" ON "customer_profiles"("tenant_id");

