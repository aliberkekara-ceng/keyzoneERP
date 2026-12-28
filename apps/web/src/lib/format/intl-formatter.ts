import type { Locale } from '../i18n/messages';

const INTL_LOCALE_MAP: Record<Locale, string> = {
  tr: 'tr-TR',
  en: 'en-US',
};

const SIGNED_DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d+))?$/;

function getDecimalSeparator(intlLocale: string): string {
  const parts = new Intl.NumberFormat(intlLocale).formatToParts(1.1);
  return parts.find((p) => p.type === 'decimal')?.value ?? '.';
}

function getMinusSign(intlLocale: string): string {
  const parts = new Intl.NumberFormat(intlLocale).formatToParts(-1);
  return parts.find((p) => p.type === 'minusSign')?.value ?? '-';
}

/**
 * AGENTS.md §5 ve §10 uyarınca ondalık miktar string'ini (`NUMERIC(19,4)`)
 * hiçbir zaman `number`/`parseFloat` tipine çevirmeden `BigInt` + `Intl.NumberFormat`
 * ile tenant yerel ayarında biçimlendirir. Böylece 19 basamaklı değerlerde dahi
 * IEEE-754 kayan nokta hassasiyet kaybı yaşanmaz.
 */
export function formatQuantity(
  decimalString: string,
  unit: string,
  locale: Locale = 'tr',
): string {
  const trimmed = decimalString.trim();
  const match = SIGNED_DECIMAL_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid decimal quantity string: "${decimalString}"`);
  }

  const intlLocale = INTL_LOCALE_MAP[locale];
  const isNegative = Boolean(match[1]);
  const rawInt = match[2] ?? '0';
  const rawFraction = (match[3] ?? '').slice(0, 4).replace(/0+$/, '');

  const intBig = BigInt(rawInt);
  const isZero = intBig === BigInt(0) && rawFraction.length === 0;

  const formattedInt = new Intl.NumberFormat(intlLocale, {
    useGrouping: true,
    maximumFractionDigits: 0,
  }).format(intBig);

  const signPrefix = isNegative && !isZero ? getMinusSign(intlLocale) : '';
  const decimalPart =
    rawFraction.length > 0
      ? `${getDecimalSeparator(intlLocale)}${rawFraction}`
      : '';

  const normalizedUnit = unit.trim().toUpperCase();
  return normalizedUnit.length > 0
    ? `${signPrefix}${formattedInt}${decimalPart} ${normalizedUnit}`
    : `${signPrefix}${formattedInt}${decimalPart}`;
}

/**
 * AGENTS.md §5 ve §10 uyarınca UTC saklanan ISO zaman damgalarını
 * tek `Intl.DateTimeFormat` katmanı üzerinden tenant saat diliminde gösterir.
 */
export function formatDateTime(
  isoDateString: string,
  locale: Locale = 'tr',
  timeZone = 'Europe/Istanbul',
): string {
  const date = new Date(isoDateString);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date string: "${isoDateString}"`);
  }

  const intlLocale = INTL_LOCALE_MAP[locale];
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}
