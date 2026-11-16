export interface OutboxMessage {
  id: string;
  tenantId: string | null;
  aggregateType: string;
  aggregateId: string;
  eventName: string;
  eventVersion: number;
  payload: Record<string, unknown>;
  occurredAt: Date;
}

export interface OutboxEventHandler {
  readonly consumerName: string;
  supports(eventName: string): boolean;
  handle(message: OutboxMessage): Promise<void>;
}

