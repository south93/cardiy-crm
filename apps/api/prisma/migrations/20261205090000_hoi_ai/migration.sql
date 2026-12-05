-- CreateTable
CREATE TABLE "ai_provider_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "wire_api" TEXT NOT NULL DEFAULT 'chat_completions',
    "base_url" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "vision_model" TEXT,
    "api_key_enc" TEXT,
    "headers_enc" TEXT,
    "header_names" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "max_output_tokens" INTEGER NOT NULL DEFAULT 2000,
    "daily_limit" INTEGER NOT NULL DEFAULT 300,
    "user_daily_limit" INTEGER NOT NULL DEFAULT 30,
    "role_limits" JSONB NOT NULL DEFAULT '{}',
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_provider_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_chat_threads" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_chat_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_chat_messages" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "tools_used" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "image_count" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "error" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_daily" (
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ai_usage_daily_pkey" PRIMARY KEY ("tenant_id","day","membership_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_configs_tenant_id_key" ON "ai_provider_configs"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_chat_threads_tenant_id_membership_id_updated_at_idx" ON "ai_chat_threads"("tenant_id", "membership_id", "updated_at");

-- CreateIndex
CREATE INDEX "ai_chat_messages_thread_id_created_at_idx" ON "ai_chat_messages"("thread_id", "created_at");

-- AddForeignKey
ALTER TABLE "ai_chat_messages" ADD CONSTRAINT "ai_chat_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "ai_chat_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

