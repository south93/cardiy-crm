-- CreateTable
CREATE TABLE "legacy_imports" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'XEM_TRUOC',
    "file_name" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "issues" JSONB NOT NULL,
    "progress" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "legacy_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legacy_refs" (
    "tenant_id" UUID NOT NULL,
    "sheet" TEXT NOT NULL,
    "legacy_id" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legacy_refs_pkey" PRIMARY KEY ("tenant_id","sheet","legacy_id")
);

-- CreateIndex
CREATE INDEX "legacy_imports_tenant_id_created_at_idx" ON "legacy_imports"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "legacy_refs_entity_id_idx" ON "legacy_refs"("entity_id");
