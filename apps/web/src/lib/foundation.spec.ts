import { describe, expect, it, vi } from 'vitest';
import {
  ApiProblemError,
  InventoryApiClient,
} from './api/inventory-api.client';
import { formatDateTime, formatQuantity } from './format/intl-formatter';
import { MESSAGES } from './i18n/messages';

describe('apps/web Shared Foundation (Intl, i18n, RFC 7807 API Client)', () => {
  describe('formatQuantity (Intl without float conversion)', () => {
    it('formats decimal string according to tr-TR and en-US locales without losing 19-digit NUMERIC(19,4) precision', () => {
      // IEEE-754 Number(123456789012345.1234) normalde hassasiyet kaybeder; BigInt + string kesir korur.
      const hugeDecimal = '123456789012345.1234';

      expect(formatQuantity(hugeDecimal, 'kg', 'tr')).toBe(
        '123.456.789.012.345,1234 KG',
      );
      expect(formatQuantity(hugeDecimal, 'kg', 'en')).toBe(
        '123,456,789,012,345.1234 KG',
      );
    });

    it('strips trailing fractional zeros and handles negative balances cleanly', () => {
      expect(formatQuantity('1250.5000', 'adet', 'tr')).toBe('1.250,5 ADET');
      expect(formatQuantity('-15.25', 'ADET', 'en')).toBe('-15.25 ADET');
      expect(formatQuantity('-0.0000', 'ADET', 'tr')).toBe('0 ADET');
    });
  });

  describe('formatDateTime (UTC -> Europe/Istanbul Intl.DateTimeFormat)', () => {
    it('converts UTC ISO string to Europe/Istanbul (+03:00) display time', () => {
      const formatted = formatDateTime(
        '2026-12-28T10:30:00.000Z',
        'tr',
        'Europe/Istanbul',
      );
      expect(formatted).toContain('28.12.2026');
      expect(formatted).toContain('13:30:00');
    });
  });

  describe('i18n dictionaries (tr / en parity)', () => {
    it('exposes identical movement type keys in both Turkish and English dictionaries', () => {
      expect(Object.keys(MESSAGES.tr)).toEqual(Object.keys(MESSAGES.en));
      expect(Object.keys(MESSAGES.tr.movements.types)).toEqual(
        Object.keys(MESSAGES.en.movements.types),
      );
    });
  });

  describe('InventoryApiClient', () => {
    it('sends Authorization and Idempotency-Key headers and validates DTO response via @keyzone/contracts', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            movementId: 'mov-001',
            warehouseId: 'wh-ist',
            productId: 'PROD-01',
            quantity: '10.25',
            unit: 'KG',
            onHandAfter: '110.25',
            availableAfter: '110.25',
            occurredAt: '2026-12-28T10:00:00.000Z',
            idempotentReplay: false,
          }),
          {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );

      const client = new InventoryApiClient({
        baseUrl: 'http://localhost:3000/api/v1',
        getAccessToken: () => 'jwt-test-token',
        fetchImpl: fetchMock,
      });

      const res = await client.receiveStock(
        {
          warehouseId: 'wh-ist',
          productId: 'PROD-01',
          quantity: '10.25',
          unit: 'KG',
        },
        'idem-key-123',
      );

      expect(res.onHandAfter).toBe('110.25');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, init] = fetchMock.mock.calls[0]!;
      expect(calledUrl).toBe(
        'http://localhost:3000/api/v1/stock-movements/receipts',
      );
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer jwt-test-token');
      expect(headers['Idempotency-Key']).toBe('idem-key-123');
    });

    it('parses RFC 7807 application/problem+json errors into ApiProblemError preserving traceId and code', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            type: 'https://keyzone.local/errors/insufficient-stock',
            title: 'Insufficient Stock',
            status: 409,
            detail: 'Available stock (5) is less than requested quantity (10).',
            code: 'INSUFFICIENT_STOCK',
            traceId: 'trace-abc-999',
          }),
          {
            status: 409,
            headers: { 'Content-Type': 'application/problem+json' },
          },
        ),
      );

      const client = new InventoryApiClient({
        baseUrl: 'http://localhost:3000/api/v1',
        fetchImpl: fetchMock,
      });

      await expect(
        client.issueStock(
          {
            warehouseId: 'wh-ist',
            productId: 'PROD-01',
            quantity: '10',
            unit: 'ADET',
          },
          'idem-issue-1',
        ),
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(ApiProblemError);
        const apiErr = err as ApiProblemError;
        expect(apiErr.problem.code).toBe('INSUFFICIENT_STOCK');
        expect(apiErr.problem.status).toBe(409);
        expect(apiErr.problem.traceId).toBe('trace-abc-999');
        return true;
      });
    });
  });
});
