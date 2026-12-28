import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AdjustStockRequestSchema,
  GetProductMovementHistoryQuerySchema,
  IssueStockRequestSchema,
  ListStockMovementsQuerySchema,
  ReceiveStockRequestSchema,
  ReverseMovementRequestSchema,
  TransferStockRequestSchema,
  type AdjustStockRequestDto,
  type AdjustStockResponseDto,
  type CursorPaginatedMovementsResponseDto,
  type GetProductMovementHistoryQueryDto,
  type IssueStockRequestDto,
  type ListStockMovementsQueryDto,
  type ReceiveStockRequestDto,
  type ReverseMovementRequestDto,
  type ReverseMovementResponseDto,
  type StockMovementCommandResponseDto,
  type StockMovementItemResponseDto,
  type TransferStockRequestDto,
  type TransferStockResponseDto,
} from '@keyzone/contracts';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  RequirePermission,
  ZodValidationPipe,
} from '../../../../shared/http/index.js';
import { AdjustStockHandler } from '../../application/commands/adjust-stock.handler.js';
import { IssueStockHandler } from '../../application/commands/issue-stock.handler.js';
import { ReceiveStockHandler } from '../../application/commands/receive-stock.handler.js';
import { ReverseMovementHandler } from '../../application/commands/reverse-movement.handler.js';
import { TransferStockHandler } from '../../application/commands/transfer-stock.handler.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import type {
  StockMovementReadDto,
  StockMovementTypeDto,
} from '../../application/ports/inventory-read-model.port.js';
import { GetMovementHistoryForProductHandler } from '../../application/queries/get-movement-history-for-product.handler.js';
import { ListStockMovementsHandler } from '../../application/queries/list-stock-movements.handler.js';
import { normalizeIdempotencyKeyHeader } from './idempotency-key.util.js';
import { mapInventoryDomainErrorToProblem } from './inventory-error.mapper.js';

@ApiTags('Stock Movements')
@ApiBearerAuth('bearer')
@Controller('stock-movements')
export class StockMovementsController {
  constructor(
    private readonly receiveStockHandler: ReceiveStockHandler,
    private readonly issueStockHandler: IssueStockHandler,
    private readonly transferStockHandler: TransferStockHandler,
    private readonly adjustStockHandler: AdjustStockHandler,
    private readonly reverseMovementHandler: ReverseMovementHandler,
    private readonly listStockMovementsHandler: ListStockMovementsHandler,
    private readonly getMovementHistoryForProductHandler: GetMovementHistoryForProductHandler,
  ) {}

  @Get()
  @RequirePermission(InventoryPermissions.STOCK_READ)
  @ApiOperation({
    summary: 'List stock movements with filters and cursor pagination',
  })
  @ApiQuery({ name: 'warehouseId', required: false, type: String })
  @ApiQuery({ name: 'productId', required: false, type: String })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: [
      'RECEIPT',
      'ISSUE',
      'TRANSFER_OUT',
      'TRANSFER_IN',
      'ADJUSTMENT_IN',
      'ADJUSTMENT_OUT',
    ],
  })
  @ApiQuery({ name: 'fromOccurredAt', required: false, type: String })
  @ApiQuery({ name: 'toOccurredAt', required: false, type: String })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Paginated stock movements' })
  public async listMovements(
    @Query(new ZodValidationPipe(ListStockMovementsQuerySchema))
    query: ListStockMovementsQueryDto,
  ): Promise<CursorPaginatedMovementsResponseDto> {
    const result = await this.listStockMovementsHandler.execute({
      warehouseId: query.warehouseId,
      productId: query.productId,
      type: query.type,
      fromOccurredAt: query.fromOccurredAt
        ? new Date(query.fromOccurredAt)
        : undefined,
      toOccurredAt: query.toOccurredAt
        ? new Date(query.toOccurredAt)
        : undefined,
      cursor: query.cursor,
      limit: query.limit,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      items: result.value.items.map((item) => this.toMovementResponseDto(item)),
      nextCursor: result.value.nextCursor,
      hasMore: result.value.hasMore,
    };
  }

  @Get('products/:productId')
  @RequirePermission(InventoryPermissions.STOCK_READ)
  @ApiOperation({
    summary: 'Get movement history for a specific product with cursor pagination',
  })
  @ApiParam({ name: 'productId', type: String })
  @ApiQuery({ name: 'warehouseId', required: false, type: String })
  @ApiQuery({ name: 'fromOccurredAt', required: false, type: String })
  @ApiQuery({ name: 'toOccurredAt', required: false, type: String })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Product movement history' })
  public async getProductMovementHistory(
    @Param('productId') productId: string,
    @Query(new ZodValidationPipe(GetProductMovementHistoryQuerySchema))
    query: GetProductMovementHistoryQueryDto,
  ): Promise<CursorPaginatedMovementsResponseDto> {
    const result = await this.getMovementHistoryForProductHandler.execute({
      productId,
      warehouseId: query.warehouseId,
      fromOccurredAt: query.fromOccurredAt
        ? new Date(query.fromOccurredAt)
        : undefined,
      toOccurredAt: query.toOccurredAt
        ? new Date(query.toOccurredAt)
        : undefined,
      cursor: query.cursor,
      limit: query.limit,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      items: result.value.items.map((item) => this.toMovementResponseDto(item)),
      nextCursor: result.value.nextCursor,
      hasMore: result.value.hasMore,
    };
  }

  @Post('receipts')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_RECEIVE)
  @ApiOperation({ summary: 'Receive stock into an active warehouse' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Unique key to prevent duplicate movement creation on retries',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['warehouseId', 'productId', 'quantity', 'unit'],
      properties: {
        warehouseId: { type: 'string' },
        productId: { type: 'string' },
        quantity: { type: 'string', example: '100.5' },
        unit: { type: 'string', example: 'ADET' },
        occurredAt: { type: 'string', format: 'date-time' },
        note: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Stock received' })
  @ApiResponse({
    status: 422,
    description: 'Validation failed',
    content: { [PROBLEM_JSON_CONTENT_TYPE]: {} },
  })
  public async receiveStock(
    @Body(new ZodValidationPipe(ReceiveStockRequestSchema))
    body: ReceiveStockRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<StockMovementCommandResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.receiveStockHandler.execute({
      warehouseId: body.warehouseId,
      productId: body.productId,
      quantity: body.quantity,
      unit: body.unit,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      reference: body.reference,
      note: body.note,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      movementId: result.value.movementId,
      warehouseId: result.value.warehouseId,
      productId: result.value.productId,
      quantity: result.value.quantity,
      unit: result.value.unit,
      onHandAfter: result.value.onHandAfter,
      availableAfter: result.value.availableAfter,
      occurredAt: result.value.occurredAt.toISOString(),
      idempotentReplay: result.value.idempotentReplay,
    };
  }

  @Post('issues')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_ISSUE)
  @ApiOperation({ summary: 'Issue stock from an active warehouse' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Unique key to prevent duplicate stock deduction on retries',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['warehouseId', 'productId', 'quantity', 'unit'],
      properties: {
        warehouseId: { type: 'string' },
        productId: { type: 'string' },
        quantity: { type: 'string', example: '25' },
        unit: { type: 'string', example: 'ADET' },
        occurredAt: { type: 'string', format: 'date-time' },
        note: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Stock issued' })
  @ApiResponse({
    status: 409,
    description: 'Insufficient stock or inactive warehouse',
    content: { [PROBLEM_JSON_CONTENT_TYPE]: {} },
  })
  public async issueStock(
    @Body(new ZodValidationPipe(IssueStockRequestSchema))
    body: IssueStockRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<StockMovementCommandResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.issueStockHandler.execute({
      warehouseId: body.warehouseId,
      productId: body.productId,
      quantity: body.quantity,
      unit: body.unit,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      reference: body.reference,
      note: body.note,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      movementId: result.value.movementId,
      warehouseId: result.value.warehouseId,
      productId: result.value.productId,
      quantity: result.value.quantity,
      unit: result.value.unit,
      onHandAfter: result.value.onHandAfter,
      availableAfter: result.value.availableAfter,
      occurredAt: result.value.occurredAt.toISOString(),
      idempotentReplay: result.value.idempotentReplay,
    };
  }

  @Post('transfers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_TRANSFER)
  @ApiOperation({
    summary: 'Atomically transfer stock between two active warehouses',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Unique key to prevent duplicate transfers on retries',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['fromWarehouseId', 'toWarehouseId', 'productId', 'quantity', 'unit'],
      properties: {
        fromWarehouseId: { type: 'string' },
        toWarehouseId: { type: 'string' },
        productId: { type: 'string' },
        quantity: { type: 'string', example: '15' },
        unit: { type: 'string', example: 'ADET' },
        occurredAt: { type: 'string', format: 'date-time' },
        note: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Stock transferred' })
  public async transferStock(
    @Body(new ZodValidationPipe(TransferStockRequestSchema))
    body: TransferStockRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<TransferStockResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.transferStockHandler.execute({
      fromWarehouseId: body.fromWarehouseId,
      toWarehouseId: body.toWarehouseId,
      productId: body.productId,
      quantity: body.quantity,
      unit: body.unit,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      reference: body.reference,
      note: body.note,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      transferReference: result.value.transferReference,
      outMovementId: result.value.outMovementId,
      inMovementId: result.value.inMovementId,
      fromWarehouseId: result.value.fromWarehouseId,
      toWarehouseId: result.value.toWarehouseId,
      productId: result.value.productId,
      quantity: result.value.quantity,
      unit: result.value.unit,
      fromOnHandAfter: result.value.fromOnHandAfter,
      toOnHandAfter: result.value.toOnHandAfter,
      occurredAt: result.value.occurredAt.toISOString(),
      idempotentReplay: result.value.idempotentReplay,
    };
  }

  @Post('adjustments')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_ADJUST)
  @ApiOperation({ summary: 'Record an audited stock count adjustment' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Unique key to prevent duplicate adjustments on retries',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['warehouseId', 'productId', 'direction', 'quantity', 'unit', 'reason'],
      properties: {
        warehouseId: { type: 'string' },
        productId: { type: 'string' },
        direction: { type: 'string', enum: ['IN', 'OUT'] },
        quantity: { type: 'string', example: '5' },
        unit: { type: 'string', example: 'ADET' },
        reason: { type: 'string', example: 'Yıl sonu sayım farkı' },
        occurredAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Stock adjusted' })
  public async adjustStock(
    @Body(new ZodValidationPipe(AdjustStockRequestSchema))
    body: AdjustStockRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<AdjustStockResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.adjustStockHandler.execute({
      warehouseId: body.warehouseId,
      productId: body.productId,
      direction: body.direction,
      quantity: body.quantity,
      unit: body.unit,
      reason: body.reason,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      reference: body.reference,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      movementId: result.value.movementId,
      warehouseId: result.value.warehouseId,
      productId: result.value.productId,
      direction: result.value.direction,
      quantity: result.value.quantity,
      unit: result.value.unit,
      reason: result.value.reason,
      createdBy: result.value.createdBy,
      onHandAfter: result.value.onHandAfter,
      availableAfter: result.value.availableAfter,
      occurredAt: result.value.occurredAt.toISOString(),
      idempotentReplay: result.value.idempotentReplay,
    };
  }

  @Post(':movementId/reversals')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_ADJUST)
  @ApiOperation({
    summary: 'Reverse an existing stock movement via an opposite ledger entry',
  })
  @ApiParam({ name: 'movementId', type: String })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Unique key to prevent duplicate reversals on retries',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['reason'],
      properties: {
        reason: { type: 'string', example: 'Hatalı irsaliye girişi iptali' },
        occurredAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Movement reversed' })
  public async reverseMovement(
    @Param('movementId') movementId: string,
    @Body(new ZodValidationPipe(ReverseMovementRequestSchema))
    body: ReverseMovementRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<ReverseMovementResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.reverseMovementHandler.execute({
      movementId,
      reason: body.reason,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      reversalMovementId: result.value.reversalMovementId,
      reversedMovementId: result.value.reversedMovementId,
      reversalType: result.value.reversalType as StockMovementTypeDto,
      direction: result.value.direction,
      warehouseId: result.value.warehouseId,
      productId: result.value.productId,
      quantity: result.value.quantity,
      unit: result.value.unit,
      reason: result.value.reason,
      createdBy: result.value.createdBy,
      onHandAfter: result.value.onHandAfter,
      availableAfter: result.value.availableAfter,
      occurredAt: result.value.occurredAt.toISOString(),
      idempotentReplay: result.value.idempotentReplay,
    };
  }

  private toMovementResponseDto(
    dto: StockMovementReadDto,
  ): StockMovementItemResponseDto {
    return {
      id: dto.id,
      type: dto.type,
      direction: dto.direction,
      warehouseId: dto.warehouseId,
      productId: dto.productId,
      quantity: dto.quantity,
      unit: dto.unit,
      occurredAt: dto.occurredAt.toISOString(),
      referenceType: dto.referenceType,
      referenceId: dto.referenceId,
      reversesMovementId: dto.reversesMovementId,
      createdBy: dto.createdBy,
      note: dto.note,
      createdAt: dto.createdAt.toISOString(),
    };
  }
}
