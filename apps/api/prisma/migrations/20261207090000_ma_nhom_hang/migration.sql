-- CreateTable
CREATE TABLE "product_category_codes" (
    "category_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_category_codes_pkey" PRIMARY KEY ("category_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_category_codes_tenant_id_code_key" ON "product_category_codes"("tenant_id", "code");

