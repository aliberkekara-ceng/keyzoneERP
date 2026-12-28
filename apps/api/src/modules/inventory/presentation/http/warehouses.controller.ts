import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  CreateWarehouseRequestSchema,
  type CreateWarehouseRequestDto,
  type WarehouseResponseDto,
} from '@keyzone/contracts';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  RequirePermission,
  ZodValidationPipe,
} from '../../../../shared/http/index.js';
import { CreateWarehouseHandler } from '../../application/commands/create-warehouse.handler.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { mapInventoryDomainErrorToProblem } from './inventory-error.mapper.js';

@ApiTags('Warehouses')
@ApiBearerAuth('bearer')
@Controller('warehouses')
export class WarehousesController {
  constructor(
    private readonly createWarehouseHandler: CreateWarehouseHandler,
  ) {}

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
