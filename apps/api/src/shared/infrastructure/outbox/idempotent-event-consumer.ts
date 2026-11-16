import { Prisma, type PrismaClient } from '@prisma/client';
import type { OutboxEventHandler, OutboxMessage } from './outbox-event.types.js';

/**
 * IdempotentEventConsumer
 *
 * At-least-once teslimat garantisi altında aynı event'in birden fazla kez
 * işlenmesi durumunda yan etkinin yalnızca 1 kez oluşmasını garanti eder.
 * İşlem başarılı olursa `(event_id, consumer)` kaydı `public.processed_events`
 * tablosunda kalıcı hale gelir; hata olursa transaction geri alınır ve yeniden denenebilir.
 */
export class IdempotentEventConsumer {
  constructor(private readonly prisma: PrismaClient) {}

  public async consume(
    message: OutboxMessage,
    handler: OutboxEventHandler,
  ): Promise<boolean> {
    if (!handler.supports(message.eventName)) {
      return false;
    }

    return this.prisma.$transaction(async (tx) => {
      try {
        await tx.processedEventRecord.create({
          data: {
            eventId: message.id,
            consumer: handler.consumerName,
          },
        });
      } catch (error) {
        // P2002 (Unique Constraint): Bu tüketici bu event'i zaten işlemiştir -> sessizce atla
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          return false;
        }
        throw error;
      }

      await handler.handle(message);
      return true;
    });
  }
}

