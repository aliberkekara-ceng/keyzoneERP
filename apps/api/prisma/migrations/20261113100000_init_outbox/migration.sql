-- ============================================================================
-- Migration: 20261113100000_init_outbox
-- Purpose:
--   1. Create `public.outbox_events` table for transactional Outbox Pattern
--      (solves the dual-write problem across modules).
--   2. Create `public.processed_events` table for idempotent event consumers
--      (prevents duplicate side-effects under at-least-once delivery).
-- ============================================================================

CREATE TABLE "public"."outbox_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "aggregate_type" VARCHAR(100) NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_name" VARCHAR(150) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_outbox_events_unpublished"
    ON "public"."outbox_events"("published_at", "created_at");

CREATE INDEX "idx_outbox_events_aggregate"
    ON "public"."outbox_events"("tenant_id", "aggregate_id");

CREATE TABLE "public"."processed_events" (
    "event_id" TEXT NOT NULL,
    "consumer" VARCHAR(150) NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_processed_events" PRIMARY KEY ("event_id", "consumer")
);

