import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ListStockBalancesQuerySchema,
  type CursorPaginatedBalancesResponseDto,
  type ListStockBalancesQueryDto,
  type StockBalanceResponseDto,
} from '@keyzone/contracts';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  ProblemHttpException,
  RequirePermission,
  ZodValidationPipe,
} from '../../../../shared/http/index.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import type { StockBalanceReadDto } from '../../application/ports/inventory-read-model.port.js';
import { GetStockBalanceHandler } from '../../application/queries/get-stock-balance.handler.js';
import { ListStockBalancesHandler } from '../../application/queries/list-stock-balances.handler.js';
import { mapInventoryDomainErrorToProblem } from './inventory-error.mapper.js';

@ApiTags('Stock Balances')
@ApiBearerAuth('bearer')
@Controller('stock-balances')
export class StockBalancesController {
  constructor(
    private readonly getStockBalanceHandler: GetStockBalanceHandler,
    private readonly listStockBalancesHandler: ListStockBalancesHandler,
  ) {}

  @Get()
  @RequirePermission(InventoryPermissions.STOCK_READ)
  @ApiOperation({
    summary: 'List stock balances with cursor-based pagination',
  })
  @ApiQuery({ name: 'warehouseId', required: false, type: String })
  @ApiQuery({ name: 'productId', required: false, type: String })
  @ApiQuery({ name: 'onlyPositive', required: false, type: Boolean })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Paginated stock balances' })
  public async listBalances(
    @Query(new ZodValidationPipe(ListStockBalancesQuerySchema))
    query: ListStockBalancesQueryDto,
  ): Promise<CursorPaginatedBalancesResponseDto> {
    const result = await this.listStockBalancesHandler.execute({
      warehouseId: query.warehouseId,
      productId: query.productId,
      onlyPositive: query.onlyPositive,
      cursor: query.cursor,
      limit: query.limit,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      items: result.value.items.map((item) => this.toBalanceResponseDto(item)),
      nextCursor: result.value.nextCursor,
      hasMore: result.value.hasMore,
    };
  }

  @Get(':warehouseId/:productId')
  @RequirePermission(InventoryPermissions.STOCK_READ)
  @ApiOperation({
    summary: 'Get current stock balance for a warehouse and product',
  })
  @ApiParam({ name: 'warehouseId', type: String })
  @ApiParam({ name: 'productId', type: String })
  @ApiResponse({ status: 200, description: 'Stock balance details' })
  @ApiResponse({
    status: 404,
    description: 'Stock balance not found',
    content: { [PROBLEM_JSON_CONTENT_TYPE]: {} },
  })
  public async getBalance(
    @Param('warehouseId') warehouseId: string,
    @Param('productId') productId: string,
  ): Promise<StockBalanceResponseDto> {
    const result = await this.getStockBalanceHandler.execute({
      warehouseId,
      productId,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    if (!result.value) {
      throw new ProblemHttpException({
        status: HttpStatus.NOT_FOUND,
        code: 'STOCK_BALANCE_NOT_FOUND',
        title: 'Stock Balance Not Found',
        detail: `No stock balance found for warehouse '${warehouseId}' and product '${productId}'.`,
      });
    }

    return this.toBalanceResponseDto(result.value);
  }

  private toBalanceResponseDto(
    dto: StockBalanceReadDto,
  ): StockBalanceResponseDto {
    return {
      warehouseId: dto.warehouseId,
      warehouseCode: dto.warehouseCode,
      warehouseName: dto.warehouseName,
      productId: dto.productId,
      unit: dto.unit,
      onHand: dto.onHand,
      reserved: dto.reserved,
      available: dto.available,
      updatedAt: dto.updatedAt.toISOString(),
    };
  }
}
