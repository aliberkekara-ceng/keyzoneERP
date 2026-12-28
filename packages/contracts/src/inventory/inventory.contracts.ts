import { z } from 'zod';

/**
 * Ondalık hassasiyet kaybını önlemek için JSON'da miktar değerleri YALNIZCA string kabul edilir (AGENTS.md §8).
 * En fazla 4 ondalık basamak (`NUMERIC(19,4)`) ve pozitif (`> 0`) değer zorunludur.
 */
export const DecimalQuantityStringSchema = z
  .string({
    required_error: 'Quantity must be provided as a string.',
    invalid_type_error:
      'Quantity must be a decimal string (numbers/floats are not allowed).',
  })
  .trim()
  .regex(
    /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/,
    'Quantity must be a non-negative decimal string with up to 4 fractional digits.',
  )
  .refine((val) => !/^0(?:\.0+)?$/.test(val), {
    message: 'Quantity must be greater than zero.',
  });

/**
 * Yanıt DTO'larında bakiye gösterimi için işaretli ondalık string (negatif stok izinli depolarda eksi olabilir).
 */
export const SignedDecimalStringSchema = z
  .string()
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d{1,4})?$/);

export const UnitCodeSchema = z
  .string()
  .trim()
  .min(1, 'Unit code is required.')
  .max(20, 'Unit code must be at most 20 characters.');

export const IsoDateTimeStringSchema = z
  .string()
  .datetime({ offset: true, message: 'Must be a valid ISO-8601 datetime.' });

export const StockMovementTypeSchema = z.enum([
  'RECEIPT',
  'ISSUE',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
]);

export const MovementDirectionSchema = z.enum(['IN', 'OUT']);

export const MovementReferenceSchema = z.object({
  type: z.string().trim().min(1).max(50),
  id: z.string().trim().min(1).max(100),
});

// ============================================================================
// COMMAND REQUEST SCHEMAS
// ============================================================================

export const CreateWarehouseRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'Warehouse code must be at least 2 characters.')
    .max(20, 'Warehouse code must be at most 20 characters.'),
  name: z
    .string()
    .trim()
    .min(1, 'Warehouse name is required.')
    .max(255, 'Warehouse name must be at most 255 characters.'),
  allowNegativeStock: z.boolean().optional().default(false),
});

export const ReceiveStockRequestSchema = z.object({
  warehouseId: z.string().trim().min(1, 'warehouseId is required.'),
  productId: z.string().trim().min(1, 'productId is required.'),
  quantity: DecimalQuantityStringSchema,
  unit: UnitCodeSchema,
  occurredAt: IsoDateTimeStringSchema.optional(),
  reference: MovementReferenceSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});

export const IssueStockRequestSchema = z.object({
  warehouseId: z.string().trim().min(1, 'warehouseId is required.'),
  productId: z.string().trim().min(1, 'productId is required.'),
  quantity: DecimalQuantityStringSchema,
  unit: UnitCodeSchema,
  occurredAt: IsoDateTimeStringSchema.optional(),
  reference: MovementReferenceSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});

export const TransferStockRequestSchema = z.object({
  fromWarehouseId: z.string().trim().min(1, 'fromWarehouseId is required.'),
  toWarehouseId: z.string().trim().min(1, 'toWarehouseId is required.'),
  productId: z.string().trim().min(1, 'productId is required.'),
  quantity: DecimalQuantityStringSchema,
  unit: UnitCodeSchema,
  occurredAt: IsoDateTimeStringSchema.optional(),
  reference: MovementReferenceSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});

export const AdjustStockRequestSchema = z.object({
  warehouseId: z.string().trim().min(1, 'warehouseId is required.'),
  productId: z.string().trim().min(1, 'productId is required.'),
  direction: MovementDirectionSchema,
  quantity: DecimalQuantityStringSchema,
  unit: UnitCodeSchema,
  reason: z
    .string()
    .trim()
    .min(1, 'Adjustment reason is required.')
    .max(1000, 'Adjustment reason must be at most 1000 characters.'),
  occurredAt: IsoDateTimeStringSchema.optional(),
  reference: MovementReferenceSchema.optional(),
});

export const ReverseMovementRequestSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Reversal reason is required.')
    .max(1000, 'Reversal reason must be at most 1000 characters.'),
  occurredAt: IsoDateTimeStringSchema.optional(),
});

export const ReserveStockRequestSchema = z.object({
  warehouseId: z.string().trim().min(1, 'warehouseId is required.'),
  productId: z.string().trim().min(1, 'productId is required.'),
  quantity: DecimalQuantityStringSchema,
  unit: UnitCodeSchema,
  reference: MovementReferenceSchema,
  expiresAt: IsoDateTimeStringSchema.optional(),
});

export const ConsumeReservationRequestSchema = z.object({
  occurredAt: IsoDateTimeStringSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});

// ============================================================================
// QUERY PARAMETER SCHEMAS (Whitelist filtreleme + Cursor Pagination)
// ============================================================================

export const ListWarehousesQuerySchema = z.object({
  onlyActive: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
});

export const ListStockBalancesQuerySchema = z.object({
  warehouseId: z.string().trim().min(1).optional(),
  productId: z.string().trim().min(1).optional(),
  onlyPositive: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const ListStockMovementsQuerySchema = z.object({
  warehouseId: z.string().trim().min(1).optional(),
  productId: z.string().trim().min(1).optional(),
  type: StockMovementTypeSchema.optional(),
  fromOccurredAt: IsoDateTimeStringSchema.optional(),
  toOccurredAt: IsoDateTimeStringSchema.optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const GetProductMovementHistoryQuerySchema = z.object({
  warehouseId: z.string().trim().min(1).optional(),
  fromOccurredAt: IsoDateTimeStringSchema.optional(),
  toOccurredAt: IsoDateTimeStringSchema.optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

// ============================================================================
// RESPONSE DTO SCHEMAS (Miktar alanları her zaman string, Entity sızıntısı yok)
// ============================================================================

export const WarehouseResponseSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  allowNegativeStock: z.boolean(),
});

export const ListWarehousesResponseSchema = z.object({
  items: z.array(WarehouseResponseSchema),
});

export const StockMovementCommandResponseSchema = z.object({
  movementId: z.string(),
  warehouseId: z.string(),
  productId: z.string(),
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  onHandAfter: SignedDecimalStringSchema,
  availableAfter: SignedDecimalStringSchema,
  occurredAt: IsoDateTimeStringSchema,
  idempotentReplay: z.boolean(),
});

export const TransferStockResponseSchema = z.object({
  transferReference: MovementReferenceSchema,
  outMovementId: z.string(),
  inMovementId: z.string(),
  fromWarehouseId: z.string(),
  toWarehouseId: z.string(),
  productId: z.string(),
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  fromOnHandAfter: SignedDecimalStringSchema,
  toOnHandAfter: SignedDecimalStringSchema,
  occurredAt: IsoDateTimeStringSchema,
  idempotentReplay: z.boolean(),
});

export const AdjustStockResponseSchema = z.object({
  movementId: z.string(),
  warehouseId: z.string(),
  productId: z.string(),
  direction: MovementDirectionSchema,
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  reason: z.string(),
  createdBy: z.string(),
  onHandAfter: SignedDecimalStringSchema,
  availableAfter: SignedDecimalStringSchema,
  occurredAt: IsoDateTimeStringSchema,
  idempotentReplay: z.boolean(),
});

export const ReverseMovementResponseSchema = z.object({
  reversalMovementId: z.string(),
  reversedMovementId: z.string(),
  reversalType: StockMovementTypeSchema,
  direction: MovementDirectionSchema,
  warehouseId: z.string(),
  productId: z.string(),
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  reason: z.string(),
  createdBy: z.string(),
  onHandAfter: SignedDecimalStringSchema,
  availableAfter: SignedDecimalStringSchema,
  occurredAt: IsoDateTimeStringSchema,
  idempotentReplay: z.boolean(),
});

export const StockBalanceResponseSchema = z.object({
  warehouseId: z.string(),
  warehouseCode: z.string().nullable(),
  warehouseName: z.string().nullable(),
  productId: z.string(),
  unit: z.string(),
  onHand: SignedDecimalStringSchema,
  reserved: SignedDecimalStringSchema,
  available: SignedDecimalStringSchema,
  updatedAt: IsoDateTimeStringSchema,
});

export const StockMovementItemResponseSchema = z.object({
  id: z.string(),
  type: StockMovementTypeSchema,
  direction: MovementDirectionSchema,
  warehouseId: z.string(),
  productId: z.string(),
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  occurredAt: IsoDateTimeStringSchema,
  referenceType: z.string().nullable(),
  referenceId: z.string().nullable(),
  reversesMovementId: z.string().nullable(),
  createdBy: z.string(),
  note: z.string().nullable(),
  createdAt: IsoDateTimeStringSchema,
});

export const CursorPaginatedBalancesResponseSchema = z.object({
  items: z.array(StockBalanceResponseSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export const CursorPaginatedMovementsResponseSchema = z.object({
  items: z.array(StockMovementItemResponseSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export const ReservationStatusSchema = z.enum([
  'ACTIVE',
  'RELEASED',
  'CONSUMED',
]);

export const ReservationResponseSchema = z.object({
  reservationId: z.string(),
  warehouseId: z.string(),
  productId: z.string(),
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  status: ReservationStatusSchema,
  expiresAt: IsoDateTimeStringSchema.nullable(),
  reservedAfter: SignedDecimalStringSchema,
  availableAfter: SignedDecimalStringSchema,
  idempotentReplay: z.boolean(),
});

export const ReleaseReservationResponseSchema = z.object({
  reservationId: z.string(),
  warehouseId: z.string(),
  productId: z.string(),
  releasedQuantity: DecimalQuantityStringSchema,
  unit: z.string(),
  reservedAfter: SignedDecimalStringSchema,
  availableAfter: SignedDecimalStringSchema,
});

export const ConsumeReservationResponseSchema = z.object({
  reservationId: z.string(),
  movementId: z.string(),
  warehouseId: z.string(),
  productId: z.string(),
  quantity: DecimalQuantityStringSchema,
  unit: z.string(),
  onHandAfter: SignedDecimalStringSchema,
  reservedAfter: SignedDecimalStringSchema,
  availableAfter: SignedDecimalStringSchema,
  occurredAt: IsoDateTimeStringSchema,
  idempotentReplay: z.boolean(),
});

// ============================================================================
// INFERRED DTO TYPES
// ============================================================================

export type CreateWarehouseRequestDto = z.infer<
  typeof CreateWarehouseRequestSchema
>;
export type ReceiveStockRequestDto = z.infer<typeof ReceiveStockRequestSchema>;
export type IssueStockRequestDto = z.infer<typeof IssueStockRequestSchema>;
export type TransferStockRequestDto = z.infer<
  typeof TransferStockRequestSchema
>;
export type AdjustStockRequestDto = z.infer<typeof AdjustStockRequestSchema>;
export type ReverseMovementRequestDto = z.infer<
  typeof ReverseMovementRequestSchema
>;
export type ReserveStockRequestDto = z.infer<typeof ReserveStockRequestSchema>;
export type ConsumeReservationRequestDto = z.infer<
  typeof ConsumeReservationRequestSchema
>;

export type ListWarehousesQueryDto = z.infer<typeof ListWarehousesQuerySchema>;
export type ListStockBalancesQueryDto = z.infer<
  typeof ListStockBalancesQuerySchema
>;
export type ListStockMovementsQueryDto = z.infer<
  typeof ListStockMovementsQuerySchema
>;
export type GetProductMovementHistoryQueryDto = z.infer<
  typeof GetProductMovementHistoryQuerySchema
>;

export type WarehouseResponseDto = z.infer<typeof WarehouseResponseSchema>;
export type ListWarehousesResponseDto = z.infer<
  typeof ListWarehousesResponseSchema
>;
export type StockMovementCommandResponseDto = z.infer<
  typeof StockMovementCommandResponseSchema
>;
export type TransferStockResponseDto = z.infer<
  typeof TransferStockResponseSchema
>;
export type AdjustStockResponseDto = z.infer<typeof AdjustStockResponseSchema>;
export type ReverseMovementResponseDto = z.infer<
  typeof ReverseMovementResponseSchema
>;
export type StockBalanceResponseDto = z.infer<
  typeof StockBalanceResponseSchema
>;
export type StockMovementItemResponseDto = z.infer<
  typeof StockMovementItemResponseSchema
>;
export type CursorPaginatedBalancesResponseDto = z.infer<
  typeof CursorPaginatedBalancesResponseSchema
>;
export type CursorPaginatedMovementsResponseDto = z.infer<
  typeof CursorPaginatedMovementsResponseSchema
>;
export type ReservationResponseDto = z.infer<typeof ReservationResponseSchema>;
export type ReleaseReservationResponseDto = z.infer<
  typeof ReleaseReservationResponseSchema
>;
export type ConsumeReservationResponseDto = z.infer<
  typeof ConsumeReservationResponseSchema
>;
