import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma, type PrismaClient } from '@prisma/client';
import { IDomainEvent } from '../../../../shared/kernel/domain-event.js';
import { UnitOfWorkPort } from '../../application/ports/unit-of-work.port.js';
import { CurrentTenantPort } from '../../application/ports/current-tenant.port.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';

/**
 * PrismaUnitOfWork
 *
 * Birden fazla repository işlemini tek bir atomik PostgreSQL transaction'ı
 * içinde yürütür.
 * - Transaction başında `app.current_tenant_id` oturum değişkenini ayarlar (RLS).
 * - İş bloğu (`work`) tamamlandıktan sonra, transaction COMMIT edilmeden hemen önce
 *   toplanan domain event'leri aynı `tx` içinde `public.outbox_events` tablosuna yazar.
 */
export class PrismaUnitOfWork implements UnitOfWorkPort {
  private readonly eventStorage = new AsyncLocalStorage<IDomainEvent[]>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly currentTenant?: CurrentTenantPort,
  ) {}

  public async execute<T>(work: () => Promise<T>): Promise<T> {
    // Halihazırda aktif bir transaction varsa yeniden sarmalama (nested tx önleme)
    const existingTx = PrismaTransactionContext.getStore();
    if (existingTx) {
      return work();
    }

    return this.prisma.$transaction(async (tx) => {
      const tenantId = this.currentTenant?.getTenantId();
      if (tenantId) {
        // RLS savunma hattı: is_local = true ile yalnızca bu transaction süresince geçerlidir
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
      }

      const txEvents: IDomainEvent[] = [];

      return this.eventStorage.run(txEvents, () =>
        PrismaTransactionContext.run(tx, async () => {
          const result = await work();

          // İş verisi başarıyla yazıldıktan sonra, COMMIT öncesi aynı tx içinde Outbox'a yazılır
          if (txEvents.length > 0) {
            await tx.outboxEventRecord.createMany({
              data: txEvents.map((event) => this.toOutboxRecord(event, tenantId)),
            });
          }

          return result;
        }),
      );
    }, {
      maxWait: 10_000,
      timeout: 15_000,
    });
  }

  public collectEvents(events: IDomainEvent[]): void {
    const store = this.eventStorage.getStore();
    if (store) {
      store.push(...events);
    }
  }

  private toOutboxRecord(
    event: IDomainEvent,
    fallbackTenantId?: string,
  ): Prisma.OutboxEventRecordCreateManyInput {
    const rawEvent = event as unknown as Record<string, unknown>;
    const eventTenantId =
      typeof rawEvent['tenantId'] === 'string'
        ? rawEvent['tenantId']
        : (fallbackTenantId ?? null);

    return {
      id: crypto.randomUUID(),
      tenantId: eventTenantId,
      aggregateType: this.inferAggregateType(event.eventName),
      aggregateId: event.aggregateId,
      eventName: event.eventName,
      eventVersion: event.eventVersion ?? 1,
      payload: JSON.parse(JSON.stringify(event)) as Prisma.InputJsonValue,
      occurredAt: event.occurredAt,
    };
  }

  private inferAggregateType(eventName: string): string {
    if (eventName.startsWith('Warehouse')) return 'Warehouse';
    if (eventName.startsWith('StockReservation')) return 'Reservation';
    if (eventName.startsWith('Stock')) return 'Stock';
    return 'Inventory';
  }
}

