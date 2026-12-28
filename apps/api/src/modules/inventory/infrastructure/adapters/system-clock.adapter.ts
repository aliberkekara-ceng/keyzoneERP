import type { ClockPort } from '../../application/ports/clock.port.js';

/**
 * SystemClockAdapter
 *
 * Domain ve application katmanında doğrudan `new Date()` çağrısı yasak olduğu için
 * üretim ortamında sistem saatini `ClockPort` üzerinden sağlar (AGENTS.md §4).
 */
export class SystemClockAdapter implements ClockPort {
  public now(): Date {
    return new Date();
  }
}
