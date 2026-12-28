import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  CreateWarehouseRequestSchema,
  ListWarehousesQuerySchema,
  type CreateWarehouseRequestDto,
  type ListWarehousesQueryDto,
  type ListWarehousesResponseDto,
  type WarehouseResponseDto,
} from '@keyzone/contracts';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  RequirePermission,
  ZodValidationPipe,
} from '../../../../shared/http/index.js';
import { CreateWarehouseHandler } from '../../application/commands/create-warehouse.handler.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { ListWarehousesHandler } from '../../application/queries/list-warehouses.handler.js';
import { mapInventoryDomainErrorToProblem } from './inventory-error.mapper.js';

@ApiTags('Warehouses')
@ApiBearerAuth('bearer')
@Controller('warehouses')
export class WarehousesController {
  constructor(
    private readonly createWarehouseHandler: CreateWarehouseHandler,
    private readonly listWarehousesHandler: ListWarehousesHandler,
  ) {}

  @Get()
  @RequirePermission(InventoryPermissions.WAREHOUSE_READ)
  @ApiOperation({ summary: 'List warehouses for the current tenant' })
  @ApiQuery({ name: 'onlyActive', required: false, type: Boolean })
  @ApiResponse({ status: 200, description: 'Tenant warehouses list' })
  public async listWarehouses(
    @Query(new ZodValidationPipe(ListWarehousesQuerySchema))
    query: ListWarehousesQueryDto,
  ): Promise<ListWarehousesResponseDto> {
    const result = await this.listWarehousesHandler.execute({
      onlyActive: query.onlyActive,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      items: result.value.map((w) => ({
        id: w.id,
        code: w.code,
        name: w.name,
        isActive: w.isActive,
        allowNegativeStock: w.allowNegativeStock,
      })),
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission(InventoryPermissions.WAREHOUSE_MANAGE)
  @ApiOperation({ summary: 'Create a new warehouse for the current tenant' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['code', 'name'],
      properties: {
        code: { type: 'string', example: 'WH-IST-01' },
        name: { type: 'string', example: 'İstanbul Merkez Depo' },
        allowNegativeStock: { type: 'boolean', default: false },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Warehouse created successfully' })
  @ApiResponse({
    status: 409,
    description: 'Duplicate warehouse code within tenant',
    content: { [PROBLEM_JSON_CONTENT_TYPE]: {} },
  })
  @ApiResponse({
    status: 422,
    description: 'Validation failed',
    content: { [PROBLEM_JSON_CONTENT_TYPE]: {} },
  })
  public async createWarehouse(
    @Body(new ZodValidationPipe(CreateWarehouseRequestSchema))
    body: CreateWarehouseRequestDto,
  ): Promise<WarehouseResponseDto> {
    const result = await this.createWarehouseHandler.execute({
      code: body.code,
      name: body.name,
      allowNegativeStock: body.allowNegativeStock,
    });

    if (result.isFailure) {
      throw mapInventoryDomainErrorToProblem(result.error);
    }

    return {
      id: result.value.id,
      code: result.value.code,
      name: result.value.name,
      isActive: result.value.isActive,
      allowNegativeStock: result.value.allowNegativeStock,
    };
  }
}
