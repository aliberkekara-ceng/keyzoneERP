import { HttpStatus } from '@nestjs/common';
import { ProblemHttpException } from '../../../../shared/http/index.js';
import {
  AdjustmentReasonRequiredError,
  DomainError,
  FutureMovementDateError,
  InsufficientAvailableStockError,
  InsufficientPermissionError,
  InsufficientStockError,
  InvalidArgumentError,
  InvalidQuantityError,
  InvalidReferenceError,
  InvalidReservationStatusTransitionError,
  InvalidWarehouseCodeError,
  InvalidWarehouseNameError,
  MovementAlreadyReversedError,
  MovementNotFoundError,
  OptimisticLockError,
  ProductNotFoundError,
  ReservationExpiredError,
  ReservationNotFoundError,
  SameWarehouseTransferError,
  StockBalanceMismatchError,
  UnitMismatchError,
  WarehouseAlreadyActiveError,
  WarehouseAlreadyInactiveError,
  WarehouseCodeAlreadyExistsError,
  WarehouseInactiveError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';

/**
 * Domain Hatalarını RFC 7807 HTTP Durumlarına Eşleyen Tek Merkez (AGENTS.md §4, §8)
 *
 * Domain katmanı HTTP durum kodlarını bilmez; çeviri yalnızca presentation katmanında yapılır.
 */
export function mapInventoryDomainErrorToProblem(
  error: DomainError,
): ProblemHttpException {
  if (error instanceof InsufficientPermissionError) {
    return new ProblemHttpException({
      status: HttpStatus.FORBIDDEN,
      code: 'INSUFFICIENT_PERMISSION',
      title: 'Forbidden',
      detail: error.message,
    });
  }

  if (error instanceof WarehouseNotFoundError) {
    return new ProblemHttpException({
      status: HttpStatus.NOT_FOUND,
      code: 'WAREHOUSE_NOT_FOUND',
      title: 'Warehouse Not Found',
      detail: error.message,
    });
  }

  if (error instanceof ProductNotFoundError) {
    return new ProblemHttpException({
      status: HttpStatus.NOT_FOUND,
      code: 'PRODUCT_NOT_FOUND',
      title: 'Product Not Found',
      detail: error.message,
    });
  }

  if (error instanceof MovementNotFoundError) {
    return new ProblemHttpException({
      status: HttpStatus.NOT_FOUND,
      code: 'MOVEMENT_NOT_FOUND',
      title: 'Stock Movement Not Found',
      detail: error.message,
    });
  }

  if (error instanceof ReservationNotFoundError) {
    return new ProblemHttpException({
      status: HttpStatus.NOT_FOUND,
      code: 'RESERVATION_NOT_FOUND',
      title: 'Reservation Not Found',
      detail: error.message,
    });
  }

  if (error instanceof WarehouseCodeAlreadyExistsError) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'WAREHOUSE_CODE_ALREADY_EXISTS',
      title: 'Duplicate Warehouse Code',
      detail: error.message,
    });
  }

  if (error instanceof WarehouseInactiveError) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'WAREHOUSE_INACTIVE',
      title: 'Warehouse Inactive',
      detail: error.message,
    });
  }

  if (
    error instanceof WarehouseAlreadyActiveError ||
    error instanceof WarehouseAlreadyInactiveError
  ) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'INVALID_WAREHOUSE_STATE',
      title: 'Invalid Warehouse State',
      detail: error.message,
    });
  }

  if (error instanceof InsufficientStockError) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'INSUFFICIENT_STOCK',
      title: 'Insufficient Stock',
      detail: error.message,
    });
  }

  if (error instanceof InsufficientAvailableStockError) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'INSUFFICIENT_AVAILABLE_STOCK',
      title: 'Insufficient Available Stock',
      detail: error.message,
    });
  }

  if (error instanceof MovementAlreadyReversedError) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'MOVEMENT_ALREADY_REVERSED',
      title: 'Movement Already Reversed',
      detail: error.message,
    });
  }

  if (error instanceof OptimisticLockError) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'CONCURRENT_MODIFICATION',
      title: 'Concurrent Modification Conflict',
      detail: error.message,
    });
  }

  if (
    error instanceof InvalidReservationStatusTransitionError ||
    error instanceof ReservationExpiredError
  ) {
    return new ProblemHttpException({
      status: HttpStatus.CONFLICT,
      code: 'INVALID_RESERVATION_STATE',
      title: 'Invalid Reservation State',
      detail: error.message,
    });
  }

  if (error instanceof UnitMismatchError) {
    return new ProblemHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      code: 'UNIT_MISMATCH',
      title: 'Unit Mismatch',
      detail: error.message,
    });
  }

  if (error instanceof FutureMovementDateError) {
    return new ProblemHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      code: 'FUTURE_MOVEMENT_DATE',
      title: 'Future Movement Date Not Allowed',
      detail: error.message,
    });
  }

  if (error instanceof SameWarehouseTransferError) {
    return new ProblemHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      code: 'SAME_WAREHOUSE_TRANSFER',
      title: 'Invalid Transfer Warehouses',
      detail: error.message,
    });
  }

  if (error instanceof AdjustmentReasonRequiredError) {
    return new ProblemHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      code: 'ADJUSTMENT_REASON_REQUIRED',
      title: 'Adjustment Reason Required',
      detail: error.message,
    });
  }

  if (
    error instanceof InvalidQuantityError ||
    error instanceof InvalidWarehouseCodeError ||
    error instanceof InvalidWarehouseNameError ||
    error instanceof InvalidReferenceError ||
    error instanceof InvalidArgumentError ||
    error instanceof StockBalanceMismatchError
  ) {
    return new ProblemHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      code: 'DOMAIN_VALIDATION_ERROR',
      title: 'Domain Validation Error',
      detail: error.message,
    });
  }

  return new ProblemHttpException({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    code: 'DOMAIN_RULE_VIOLATION',
    title: 'Domain Rule Violation',
    detail: error.message,
  });
}
