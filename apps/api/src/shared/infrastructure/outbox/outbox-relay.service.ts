import type { PrismaClient } from '@prisma/client';
import type { OutboxEventHandler, OutboxMessage } from './outbox-event.types.js';
import { IdempotentEventConsumer } from './idempotent-event-consumer.js';

export interface OutboxRelayResult {
  polledCount: number;
  publishedCount: number;
  failedCount: number;
}

/**
 * OutboxRelayService
 *
 * `public.outbox_events` tablosunda bekleyen (`published_at IS NULL`) event'leri
 * sırayla okur, ilgili tüketicilere `IdempotentEventConsumer` üzerinden iletir
 * ve başarıyla işlenenleri `published_at` ile işaretler.
 */
export class OutboxRelayService {
  private readonly consumer: IdempotentEventConsumer;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly handlers: OutboxEventHandler[],
  ) {
    this.consumer = new IdempotentEventConsumer(prisma);
  }

  public async publishPendingEvents(batchSize = 50): Promise<OutboxRelayResult> {
    const pending = await this.prisma.outboxEventRecord.findMany({
      where: { publishedAt: null },
      orderBy: { createdAt: 'asc' },
      take: batchSize,
    });

    let publishedCount = 0;
    let failedCount = 0;

    for (const record of pending) {
      const message: OutboxMessage = {
        id: record.id,
        tenantId: record.tenantId,
        aggregateType: record.aggregateType,
        aggregateId: record.aggregateId,
        eventName: record.eventName,
        eventVersion: record.eventVersion,
        payload: (record.payload ?? {}) as Record<string, unknown>,
        occurredAt: record.occurredAt,
      };

      try {
        for (const handler of this.handlers) {
          await this.consumer.consume(message, handler);
        }

        await this.prisma.outboxEventRecord.update({
          where: { id: record.id },
          data: { publishedAt: new Date() },
        });

        publishedCount++;
      } catch (error) {
        failedCount++;
        const errorMessage =
          error instanceof Error ? error.message : String(error);

        await this.prisma.outboxEventRecord.update({
          where: { id: record.id },
          data: {
            retryCount: { increment: 1 },
            lastError: errorMessage.slice(0, 1000),
          },
        });
      }
    }

    return {
      polledCount: pending.length,
      publishedCount,
      failedCount,
    };
  }
}

