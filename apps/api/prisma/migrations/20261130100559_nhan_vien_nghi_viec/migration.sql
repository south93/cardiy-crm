-- CreateTable
CREATE TABLE "staff_departures" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "transferred_to" UUID,
    "transferred" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_departures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_departures_membership_id_key" ON "staff_departures"("membership_id");

-- CreateIndex
CREATE INDEX "staff_departures_tenant_id_idx" ON "staff_departures"("tenant_id");
