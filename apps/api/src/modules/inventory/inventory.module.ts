import { Module } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { PRISMA_CLIENT } from '../../shared/infrastructure/prisma/prisma-database.module.js';
import { AdjustStockHandler } from './application/commands/adjust-stock.handler.js';
import { ConsumeReservationHandler } from './application/commands/consume-reservation.handler.js';
import { CreateWarehouseHandler } from './application/commands/create-warehouse.handler.js';
import { IssueStockHandler } from './application/commands/issue-stock.handler.js';
import { ReceiveStockHandler } from './application/commands/receive-stock.handler.js';
import { ReleaseReservationHandler } from './application/commands/release-reservation.handler.js';
import { ReserveStockHandler } from './application/commands/reserve-stock.handler.js';
import { ReverseMovementHandler } from './application/commands/reverse-movement.handler.js';
import { TransferStockHandler } from './application/commands/transfer-stock.handler.js';
import { InventoryFacade } from './application/inventory.facade.js';
import type { ClockPort } from './application/ports/clock.port.js';
import type { CurrentTenantPort } from './application/ports/current-tenant.port.js';
import type { InventoryReadModelPort } from './application/ports/inventory-read-model.port.js';
import type { ProductLookupPort } from './application/ports/product-lookup.port.js';
import type { ReservationRepositoryPort } from './application/ports/reservation.repository.port.js';
import type { StockRepositoryPort } from './application/ports/stock.repository.port.js';
import type { UnitOfWorkPort } from './application/ports/unit-of-work.port.js';
import type { WarehouseRepositoryPort } from './application/ports/warehouse.repository.port.js';
import { GetMovementHistoryForProductHandler } from './application/queries/get-movement-history-for-product.handler.js';
import { GetStockBalanceHandler } from './application/queries/get-stock-balance.handler.js';
import { ListStockBalancesHandler } from './application/queries/list-stock-balances.handler.js';
import { ListStockMovementsHandler } from './application/queries/list-stock-movements.handler.js';
import { ListWarehousesHandler } from './application/queries/list-warehouses.handler.js';
import { ProductLookupStubAdapter } from './infrastructure/adapters/product-lookup.stub.adapter.js';
import { SystemClockAdapter } from './infrastructure/adapters/system-clock.adapter.js';
import { PrismaReservationRepository } from './infrastructure/persistence/prisma-reservation.repository.js';
import { PrismaStockRepository } from './infrastructure/persistence/prisma-stock.repository.js';
import { PrismaUnitOfWork } from './infrastructure/persistence/prisma-unit-of-work.js';
import { PrismaWarehouseRepository } from './infrastructure/persistence/prisma-warehouse.repository.js';
import { PrismaInventoryReadModel } from './infrastructure/read-models/prisma-inventory.read-model.js';
import { HttpCurrentTenantAdapter } from './presentation/http/http-current-tenant.adapter.js';
import { ReservationsController } from './presentation/http/reservations.controller.js';
import { StockBalancesController } from './presentation/http/stock-balances.controller.js';
import { StockMovementsController } from './presentation/http/stock-movements.controller.js';
import { WarehousesController } from './presentation/http/warehouses.controller.js';

export const INVENTORY_TOKENS = {
  WAREHOUSE_REPO: Symbol('INVENTORY_WAREHOUSE_REPO'),
  STOCK_REPO: Symbol('INVENTORY_STOCK_REPO'),
  RESERVATION_REPO: Symbol('INVENTORY_RESERVATION_REPO'),
  READ_MODEL: Symbol('INVENTORY_READ_MODEL'),
  UNIT_OF_WORK: Symbol('INVENTORY_UNIT_OF_WORK'),
  PRODUCT_LOOKUP: Symbol('INVENTORY_PRODUCT_LOOKUP'),
  CLOCK: Symbol('INVENTORY_CLOCK'),
  CURRENT_TENANT: Symbol('INVENTORY_CURRENT_TENANT'),
} as const;

/**
 * InventoryModule (Modül Composition Root)
 *
 * Domain ve Application sınıfları NestJS decorator'larından (`@Injectable`) tamamen arındırılmıştır.
 * Port → Adapter ve Handler bağımlılık montajı yalnızca burada `useFactory` ile yapılır.
 */
@Module({
  controllers: [
    WarehousesController,
    StockBalancesController,
    StockMovementsController,
    ReservationsController,
  ],
  providers: [
    HttpCurrentTenantAdapter,
    {
      provide: INVENTORY_TOKENS.CURRENT_TENANT,
      useExisting: HttpCurrentTenantAdapter,
    },
    {
      provide: INVENTORY_TOKENS.CLOCK,
      useFactory: (): ClockPort => new SystemClockAdapter(),
    },
    {
      provide: INVENTORY_TOKENS.PRODUCT_LOOKUP,
      useFactory: (): ProductLookupPort => new ProductLookupStubAdapter(),
    },
    {
      provide: INVENTORY_TOKENS.WAREHOUSE_REPO,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient): WarehouseRepositoryPort =>
        new PrismaWarehouseRepository(prisma),
    },
    {
      provide: INVENTORY_TOKENS.STOCK_REPO,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient): StockRepositoryPort =>
        new PrismaStockRepository(prisma),
    },
    {
      provide: INVENTORY_TOKENS.RESERVATION_REPO,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient): ReservationRepositoryPort =>
        new PrismaReservationRepository(prisma),
    },
    {
      provide: INVENTORY_TOKENS.READ_MODEL,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient): InventoryReadModelPort =>
        new PrismaInventoryReadModel(prisma),
    },
    {
      provide: INVENTORY_TOKENS.UNIT_OF_WORK,
      inject: [PRISMA_CLIENT, INVENTORY_TOKENS.CURRENT_TENANT],
      useFactory: (
        prisma: PrismaClient,
        currentTenant: CurrentTenantPort,
      ): UnitOfWorkPort => new PrismaUnitOfWork(prisma, currentTenant),
    },
    {
      provide: CreateWarehouseHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) => new CreateWarehouseHandler(warehouseRepo, uow, clock, currentTenant),
    },
    {
      provide: ReceiveStockHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.PRODUCT_LOOKUP,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        productLookup: ProductLookupPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new ReceiveStockHandler(
          warehouseRepo,
          stockRepo,
          productLookup,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: IssueStockHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.PRODUCT_LOOKUP,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        productLookup: ProductLookupPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new IssueStockHandler(
          warehouseRepo,
          stockRepo,
          productLookup,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: TransferStockHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.PRODUCT_LOOKUP,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        productLookup: ProductLookupPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new TransferStockHandler(
          warehouseRepo,
          stockRepo,
          productLookup,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: AdjustStockHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.PRODUCT_LOOKUP,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        productLookup: ProductLookupPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new AdjustStockHandler(
          warehouseRepo,
          stockRepo,
          productLookup,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: ReverseMovementHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new ReverseMovementHandler(
          warehouseRepo,
          stockRepo,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: ListWarehousesHandler,
      inject: [INVENTORY_TOKENS.READ_MODEL, INVENTORY_TOKENS.CURRENT_TENANT],
      useFactory: (
        readModel: InventoryReadModelPort,
        currentTenant: CurrentTenantPort,
      ) => new ListWarehousesHandler(readModel, currentTenant),
    },
    {
      provide: GetStockBalanceHandler,
      inject: [INVENTORY_TOKENS.READ_MODEL, INVENTORY_TOKENS.CURRENT_TENANT],
      useFactory: (
        readModel: InventoryReadModelPort,
        currentTenant: CurrentTenantPort,
      ) => new GetStockBalanceHandler(readModel, currentTenant),
    },
    {
      provide: ListStockBalancesHandler,
      inject: [INVENTORY_TOKENS.READ_MODEL, INVENTORY_TOKENS.CURRENT_TENANT],
      useFactory: (
        readModel: InventoryReadModelPort,
        currentTenant: CurrentTenantPort,
      ) => new ListStockBalancesHandler(readModel, currentTenant),
    },
    {
      provide: ListStockMovementsHandler,
      inject: [INVENTORY_TOKENS.READ_MODEL, INVENTORY_TOKENS.CURRENT_TENANT],
      useFactory: (
        readModel: InventoryReadModelPort,
        currentTenant: CurrentTenantPort,
      ) => new ListStockMovementsHandler(readModel, currentTenant),
    },
    {
      provide: GetMovementHistoryForProductHandler,
      inject: [INVENTORY_TOKENS.READ_MODEL, INVENTORY_TOKENS.CURRENT_TENANT],
      useFactory: (
        readModel: InventoryReadModelPort,
        currentTenant: CurrentTenantPort,
      ) => new GetMovementHistoryForProductHandler(readModel, currentTenant),
    },
    {
      provide: ReserveStockHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.RESERVATION_REPO,
        INVENTORY_TOKENS.PRODUCT_LOOKUP,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        reservationRepo: ReservationRepositoryPort,
        productLookup: ProductLookupPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new ReserveStockHandler(
          warehouseRepo,
          stockRepo,
          reservationRepo,
          productLookup,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: ReleaseReservationHandler,
      inject: [
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.RESERVATION_REPO,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        stockRepo: StockRepositoryPort,
        reservationRepo: ReservationRepositoryPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new ReleaseReservationHandler(
          stockRepo,
          reservationRepo,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: ConsumeReservationHandler,
      inject: [
        INVENTORY_TOKENS.WAREHOUSE_REPO,
        INVENTORY_TOKENS.STOCK_REPO,
        INVENTORY_TOKENS.RESERVATION_REPO,
        INVENTORY_TOKENS.UNIT_OF_WORK,
        INVENTORY_TOKENS.CLOCK,
        INVENTORY_TOKENS.CURRENT_TENANT,
      ],
      useFactory: (
        warehouseRepo: WarehouseRepositoryPort,
        stockRepo: StockRepositoryPort,
        reservationRepo: ReservationRepositoryPort,
        uow: UnitOfWorkPort,
        clock: ClockPort,
        currentTenant: CurrentTenantPort,
      ) =>
        new ConsumeReservationHandler(
          warehouseRepo,
          stockRepo,
          reservationRepo,
          uow,
          clock,
          currentTenant,
        ),
    },
    {
      provide: InventoryFacade,
      inject: [
        GetStockBalanceHandler,
        ReserveStockHandler,
        ReleaseReservationHandler,
        ConsumeReservationHandler,
      ],
      useFactory: (
        getBalance: GetStockBalanceHandler,
        reserve: ReserveStockHandler,
        release: ReleaseReservationHandler,
        consume: ConsumeReservationHandler,
      ) => new InventoryFacade(getBalance, reserve, release, consume),
    },
  ],
  exports: [InventoryFacade],
})
export class InventoryModule {}
