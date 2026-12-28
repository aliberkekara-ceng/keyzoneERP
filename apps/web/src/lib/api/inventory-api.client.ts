import {
  CreateWarehouseRequestSchema,
  CursorPaginatedBalancesResponseSchema,
  CursorPaginatedMovementsResponseSchema,
  IssueStockRequestSchema,
  ListWarehousesResponseSchema,
  ProblemDetailsSchema,
  ReceiveStockRequestSchema,
  StockBalanceResponseSchema,
  StockMovementCommandResponseSchema,
  TransferStockRequestSchema,
  TransferStockResponseSchema,
  WarehouseResponseSchema,
  type CreateWarehouseRequestDto,
  type CursorPaginatedBalancesResponseDto,
  type CursorPaginatedMovementsResponseDto,
  type IssueStockRequestDto,
  type ListStockBalancesQueryDto,
  type ListStockMovementsQueryDto,
  type ListWarehousesQueryDto,
  type ListWarehousesResponseDto,
  type ProblemDetails,
  type ReceiveStockRequestDto,
  type StockBalanceResponseDto,
  type StockMovementCommandResponseDto,
  type TransferStockRequestDto,
  type TransferStockResponseDto,
  type WarehouseResponseDto,
} from '@keyzone/contracts';
import type { ZodType } from 'zod';

/**
 * Backend'den dönen RFC 7807 `application/problem+json` yanıtını temsil eden tipli hata sınıfı.
 * UI bileşenleri iş kuralı tahmin etmek yerine doğrudan `code`, `detail`, `traceId` ve `errors` alanlarını gösterir.
 */
export class ApiProblemError extends Error {
  public readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super(problem.detail);
    this.name = 'ApiProblemError';
    this.problem = problem;
  }
}

export interface InventoryApiClientOptions {
  readonly baseUrl?: string;
  readonly getAccessToken?: () => string | null;
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000/api/v1';

export class InventoryApiClient {
  private readonly baseUrl: string;
  private readonly getAccessToken: () => string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(options: InventoryApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '');
    this.getAccessToken =
      options.getAccessToken ??
      (() => process.env.NEXT_PUBLIC_DEV_ACCESS_TOKEN ?? null);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public async listWarehouses(
    query: ListWarehousesQueryDto = {},
  ): Promise<ListWarehousesResponseDto> {
    const params = new URLSearchParams();
    if (query.onlyActive !== undefined) {
      params.set('onlyActive', String(query.onlyActive));
    }
    return this.request({
      method: 'GET',
      path: '/warehouses',
      searchParams: params,
      responseSchema: ListWarehousesResponseSchema,
    });
  }

  public async createWarehouse(
    input: CreateWarehouseRequestDto,
  ): Promise<WarehouseResponseDto> {
    const payload = CreateWarehouseRequestSchema.parse(input);
    return this.request({
      method: 'POST',
      path: '/warehouses',
      body: payload,
      responseSchema: WarehouseResponseSchema,
    });
  }

  public async listStockBalances(
    query: ListStockBalancesQueryDto = {},
  ): Promise<CursorPaginatedBalancesResponseDto> {
    const params = new URLSearchParams();
    if (query.warehouseId) params.set('warehouseId', query.warehouseId);
    if (query.productId) params.set('productId', query.productId);
    if (query.onlyPositive !== undefined) {
      params.set('onlyPositive', String(query.onlyPositive));
    }
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit !== undefined) params.set('limit', String(query.limit));

    return this.request({
      method: 'GET',
      path: '/stock-balances',
      searchParams: params,
      responseSchema: CursorPaginatedBalancesResponseSchema,
    });
  }

  public async getStockBalance(
    warehouseId: string,
    productId: string,
  ): Promise<StockBalanceResponseDto> {
    return this.request({
      method: 'GET',
      path: `/stock-balances/${encodeURIComponent(warehouseId)}/${encodeURIComponent(productId)}`,
      responseSchema: StockBalanceResponseSchema,
    });
  }

  public async listStockMovements(
    query: ListStockMovementsQueryDto = {},
  ): Promise<CursorPaginatedMovementsResponseDto> {
    const params = new URLSearchParams();
    if (query.warehouseId) params.set('warehouseId', query.warehouseId);
    if (query.productId) params.set('productId', query.productId);
    if (query.type) params.set('type', query.type);
    if (query.fromOccurredAt) {
      params.set('fromOccurredAt', query.fromOccurredAt);
    }
    if (query.toOccurredAt) params.set('toOccurredAt', query.toOccurredAt);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit !== undefined) params.set('limit', String(query.limit));

    return this.request({
      method: 'GET',
      path: '/stock-movements',
      searchParams: params,
      responseSchema: CursorPaginatedMovementsResponseSchema,
    });
  }

  public async receiveStock(
    input: ReceiveStockRequestDto,
    idempotencyKey: string,
  ): Promise<StockMovementCommandResponseDto> {
    const payload = ReceiveStockRequestSchema.parse(input);
    return this.request({
      method: 'POST',
      path: '/stock-movements/receipts',
      body: payload,
      idempotencyKey,
      responseSchema: StockMovementCommandResponseSchema,
    });
  }

  public async issueStock(
    input: IssueStockRequestDto,
    idempotencyKey: string,
  ): Promise<StockMovementCommandResponseDto> {
    const payload = IssueStockRequestSchema.parse(input);
    return this.request({
      method: 'POST',
      path: '/stock-movements/issues',
      body: payload,
      idempotencyKey,
      responseSchema: StockMovementCommandResponseSchema,
    });
  }

  public async transferStock(
    input: TransferStockRequestDto,
    idempotencyKey: string,
  ): Promise<TransferStockResponseDto> {
    const payload = TransferStockRequestSchema.parse(input);
    return this.request({
      method: 'POST',
      path: '/stock-movements/transfers',
      body: payload,
      idempotencyKey,
      responseSchema: TransferStockResponseSchema,
    });
  }

  private async request<TResponse>(params: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly searchParams?: URLSearchParams;
    readonly body?: unknown;
    readonly idempotencyKey?: string;
    readonly responseSchema: ZodType<TResponse>;
  }): Promise<TResponse> {
    const queryString =
      params.searchParams && params.searchParams.size > 0
        ? `?${params.searchParams.toString()}`
        : '';
    const url = `${this.baseUrl}${params.path}${queryString}`;

    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
    };

    const token = this.getAccessToken();
    if (token && token.trim().length > 0) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    if (params.idempotencyKey && params.idempotencyKey.trim().length > 0) {
      headers['Idempotency-Key'] = params.idempotencyKey.trim();
    }

    if (params.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await this.fetchImpl(url, {
      method: params.method,
      headers,
      body:
        params.body !== undefined ? JSON.stringify(params.body) : undefined,
    });

    const rawText = await response.text();
    const parsedJson: unknown =
      rawText.trim().length > 0 ? this.safeJsonParse(rawText, response.status) : null;

    if (!response.ok) {
      const problemResult = ProblemDetailsSchema.safeParse(parsedJson);
      if (problemResult.success) {
        throw new ApiProblemError(problemResult.data);
      }

      throw new ApiProblemError({
        type: 'https://keyzone.local/errors/unexpected-http-error',
        title: response.statusText || 'HTTP Error',
        status: response.status >= 400 && response.status <= 599 ? response.status : 500,
        detail:
          rawText.trim().length > 0
            ? rawText.slice(0, 300)
            : `HTTP ${response.status} error returned from server.`,
        code: 'UNEXPECTED_HTTP_ERROR',
        traceId: response.headers.get('x-trace-id') ?? 'unknown-trace-id',
      });
    }

    return params.responseSchema.parse(parsedJson);
  }

  private safeJsonParse(rawText: string, status: number): unknown {
    try {
      return JSON.parse(rawText) as unknown;
    } catch {
      throw new ApiProblemError({
        type: 'https://keyzone.local/errors/invalid-json-response',
        title: 'Invalid JSON Response',
        status: status >= 400 && status <= 599 ? status : 502,
        detail: 'Server returned a non-JSON payload.',
        code: 'INVALID_JSON_RESPONSE',
        traceId: 'unknown-trace-id',
      });
    }
  }
}
