/**
 * Inventory Module — Public API (AGENTS.md §2.2, MODULE_inventory §3 & §13 Step 15)
 *
 * Diğer modüller (Sales, Purchasing, Accounting) stok modülüyle YALNIZCA
 * bu dosya üzerinden (InventoryFacade, Domain Event tipleri ve DTO'lar) iletişim kurabilir.
 *
 * Dışarıya Katiyen Açılmayanlar:
 * - Domain Entity ve Value Object sınıfları (`Warehouse`, `StockBalance`, `StockMovement`, `Reservation`, `Quantity`...)
 * - İç Command/Query Handler'lar ve Repository Port/Implementasyonları
 * - Prisma modelleri ve iç DI token'ları (`INVENTORY_TOKENS`)
 */

export { InventoryModule } from './inventory.module.js';

// 1. Public Facade & Facade DTO Tipleri
export {
  InventoryFacade,
  type AvailableQuantityDto,
} from './application/inventory.facade.js';
export type {
  ReserveStockCommand,
  ReserveStockReferenceInput,
  ReserveStockResult,
} from './application/commands/reserve-stock.command.js';
export type {
  ReleaseReservationCommand,
  ReleaseReservationResult,
} from './application/commands/release-reservation.handler.js';
export type {
  ConsumeReservationCommand,
  ConsumeReservationResult,
} from './application/commands/consume-reservation.handler.js';

// 2. Domain Event Tipleri (§5)
export {
  WarehouseCreated,
  WarehouseDeactivated,
  StockReceived,
  StockIssued,
  StockTransferred,
  StockAdjusted,
  StockReserved,
  StockReservationReleased,
  StockReservationConsumed,
  type QuantityPayload,
  type MovementReferencePayload,
} from './domain/events/index.js';
