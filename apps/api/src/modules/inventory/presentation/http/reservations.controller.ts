import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ConsumeReservationRequestSchema,
  ReserveStockRequestSchema,
  type ConsumeReservationRequestDto,
  type ConsumeReservationResponseDto,
  type ReleaseReservationResponseDto,
  type ReservationResponseDto,
  type ReserveStockRequestDto,
} from '@keyzone/contracts';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  RequirePermission,
  ZodValidationPipe,
} from '../../../../shared/http/index.js';
import { ConsumeReservationHandler } from '../../application/commands/consume-reservation.handler.js';
import { ReleaseReservationHandler } from '../../application/commands/release-reservation.handler.js';
import { ReserveStockHandler } from '../../application/commands/reserve-stock.handler.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { normalizeIdempotencyKeyHeader } from './idempotency-key.util.js';
import { mapInventoryDomainErrorToProblem } from './inventory-error.mapper.js';

@ApiTags('Reservations')
@ApiBearerAuth('bearer')
@Controller('reservations')
export class ReservationsController {
  constructor(
    private readonly reserveStockHandler: ReserveStockHandler,
    private readonly releaseReservationHandler: ReleaseReservationHandler,
    private readonly consumeReservationHandler: ConsumeReservationHandler,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_RESERVE)
  @ApiOperation({ summary: 'Reserve available stock for a reference document' })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiResponse({ status: 201, description: 'Stock reserved' })
  @ApiResponse({
    status: 409,
    description: 'Insufficient available stock',
    content: { [PROBLEM_JSON_CONTENT_TYPE]: {} },
  })
  public async reserveStock(
    @Body(new ZodValidationPipe(ReserveStockRequestSchema))
    body: ReserveStockRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<ReservationResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.reserveStockHandler.execute({
      warehouseId: body.warehouseId,
      productId: body.productId,
      quantity: body.quantity,
      unit: body.unit,
      reference: body.reference,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : undefined,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      reservationId: result.value.reservationId,
      warehouseId: result.value.warehouseId,
      productId: result.value.productId,
      quantity: result.value.quantity,
      unit: result.value.unit,
      status: result.value.status,
      expiresAt: result.value.expiresAt
        ? result.value.expiresAt.toISOString()
        : null,
      reservedAfter: result.value.reservedAfter,
      availableAfter: result.value.availableAfter,
      idempotentReplay: result.value.idempotentReplay,
    };
  }

  @Post(':reservationId/release')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(InventoryPermissions.STOCK_RESERVE)
  @ApiOperation({ summary: 'Release an active stock reservation' })
  @ApiParam({ name: 'reservationId', type: String })
  @ApiResponse({ status: 200, description: 'Reservation released' })
  public async releaseReservation(
    @Param('reservationId') reservationId: string,
  ): Promise<ReleaseReservationResponseDto> {
    const result = await this.releaseReservationHandler.execute({
      reservationId,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return result.value;
  }

  @Post(':reservationId/consume')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.STOCK_ISSUE)
  @ApiOperation({
    summary: 'Consume an active reservation atomically with an ISSUE movement',
  })
  @ApiParam({ name: 'reservationId', type: String })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiResponse({ status: 201, description: 'Reservation consumed' })
  public async consumeReservation(
    @Param('reservationId') reservationId: string,
    @Body(new ZodValidationPipe(ConsumeReservationRequestSchema))
    body: ConsumeReservationRequestDto,
    @Headers('idempotency-key') rawIdempotencyKey?: string | string[],
  ): Promise<ConsumeReservationResponseDto> {
    const idempotencyKey = normalizeIdempotencyKeyHeader(rawIdempotencyKey);
    const result = await this.consumeReservationHandler.execute({
      reservationId,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      note: body.note,
      idempotencyKey,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      reservationId: result.value.reservationId,
      movementId: result.value.movementId,
      warehouseId: result.value.warehouseId,
      productId: result.value.productId,
      quantity: result.value.quantity,
      unit: result.value.unit,
      onHandAfter: result.value.onHandAfter,
      reservedAfter: result.value.reservedAfter,
      availableAfter: result.value.availableAfter,
      occurredAt: result.value.occurredAt.toISOString(),
      idempotentReplay: result.value.idempotentReplay,
    };
  }
}
