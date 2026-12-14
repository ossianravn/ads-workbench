import { Decimal } from 'decimal.js';
import { AppError } from '../contracts/errors.ts';

Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

const MICROS_PER_UNIT = new Decimal('1000000');

export function toDecimal(value: string | number | Decimal): Decimal {
  try {
    const d = value instanceof Decimal ? value : new Decimal(value);
    if (!d.isFinite()) {
      throw new Error('Non-finite decimal');
    }
    return d;
  } catch {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Invalid decimal value: ${String(value)}`,
      retryable: false,
      operation: 'decimal.parse',
    });
  }
}

export function canonicalDecimal(value: string | number | Decimal): string {
  const d = toDecimal(value);
  if (d.isZero()) return '0';
  const fixed = d.toFixed();
  if (!fixed.includes('.')) return fixed;
  return fixed.replace(/\.?0+$/, '');
}

export function sumDecimals(values: Array<string | number | Decimal>): string {
  let acc = new Decimal(0);
  for (const v of values) acc = acc.plus(toDecimal(v));
  return canonicalDecimal(acc);
}

export function sumIntegerStrings(values: Array<string | bigint>): string {
  let acc = 0n;
  for (const v of values) {
    if (typeof v === 'bigint') {
      acc += v;
    } else {
      if (!/^-?\d+$/.test(v)) {
        throw new AppError({
          code: 'INVALID_INPUT',
          message: `Invalid integer string: ${v}`,
          retryable: false,
          operation: 'decimal.sumIntegerStrings',
        });
      }
      acc += BigInt(v);
    }
  }
  return acc.toString();
}

export function microsToMajor(micros: string | bigint): string {
  const str = typeof micros === 'bigint' ? micros.toString() : micros;
  return canonicalDecimal(toDecimal(str).div(MICROS_PER_UNIT));
}

export function majorToMicros(major: string, opts: { allowRounding?: boolean } = {}): string {
  const scaled = toDecimal(major).mul(MICROS_PER_UNIT);
  if (!scaled.isInteger() && !opts.allowRounding) {
    throw new AppError({
      code: 'INVALID_INPUT',
      message: `Converting major currency amount '${major}' to micros would lose precision`,
      retryable: false,
      operation: 'decimal.majorToMicros',
    });
  }
  return scaled.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0);
}

export function safeRatio(
  numerator: string | number | Decimal,
  denominator: string | number | Decimal,
  scale = 6
): { value: string | null; reason?: string } {
  const num = toDecimal(numerator);
  const den = toDecimal(denominator);
  if (den.isZero()) {
    return { value: null, reason: 'zero_denominator' };
  }
  return { value: canonicalDecimal(num.div(den).toDecimalPlaces(scale)) };
}

export function beforeAfterDelta(
  before: string | number | Decimal,
  after: string | number | Decimal
): { absolute: string; relative: string | null; relative_reason?: string } {
  const b = toDecimal(before);
  const a = toDecimal(after);
  const abs = canonicalDecimal(a.minus(b));
  if (b.isZero()) {
    return { absolute: abs, relative: null, relative_reason: 'zero_baseline' };
  }
  return {
    absolute: abs,
    relative: canonicalDecimal(a.minus(b).div(b).toDecimalPlaces(6)),
  };
}

export function decimalCompare(a: string, b: string): -1 | 0 | 1 {
  const cmp = toDecimal(a).comparedTo(toDecimal(b));
  if (cmp < 0) return -1;
  if (cmp > 0) return 1;
  return 0;
}

export function decimalSub(a: string, b: string): string {
  return canonicalDecimal(toDecimal(a).minus(toDecimal(b)));
}

export function decimalMul(a: string, b: string, scale?: number): string {
  const res = toDecimal(a).mul(toDecimal(b));
  return canonicalDecimal(scale === undefined ? res : res.toDecimalPlaces(scale));
}

export function decimalAbs(a: string): string {
  return canonicalDecimal(toDecimal(a).abs());
}
