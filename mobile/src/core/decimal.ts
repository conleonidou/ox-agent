/**
 * Exact decimal mean matching the Kotlin reference: sum of BigDecimal.valueOf(each double), divided
 * by the count with MathContext.DECIMAL128 (34 significant digits, HALF_EVEN), then toDouble().
 * This is what keeps eight 0.80 scores averaging to exactly 0.80 (the PR-009 boundary bug).
 */

function parseDecimal(value: number): { digits: bigint; scale: number } {
  // Number → shortest round-trip decimal string (matches Java's Double.toString for typical scores).
  const text = String(value);
  const [mantissa, exponentText] = text.toLowerCase().split('e');
  const negative = mantissa.startsWith('-');
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole, fraction = ''] = unsigned.split('.');
  let digits = BigInt(whole + fraction);
  let scale = fraction.length - (exponentText ? Number(exponentText) : 0);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { digits: negative ? -digits : digits, scale };
}

export function decimalMean(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('Mean of no values');
  for (const v of values) if (!Number.isFinite(v)) throw new RangeError('Non-finite value');
  const parsed = values.map(parseDecimal);
  const scale = Math.max(...parsed.map((p) => p.scale));
  const sum = parsed.reduce((acc, p) => acc + p.digits * 10n ** BigInt(scale - p.scale), 0n);
  if (sum === 0n) return 0;
  const negative = sum < 0n;
  const magnitude = negative ? -sum : sum;
  const extra = 40;
  const numerator = magnitude * 10n ** BigInt(extra);
  const divisor = BigInt(values.length);
  let quotient = numerator / divisor;
  const remainder = numerator % divisor;
  let resultScale = scale + extra;
  const length = quotient.toString().length;
  if (length > 34) {
    const drop = length - 34;
    const unit = 10n ** BigInt(drop);
    const kept = quotient / unit;
    const rest = quotient % unit;
    const half = unit / 2n;
    const roundUp = rest > half || (rest === half && (remainder > 0n || kept % 2n === 1n));
    quotient = kept + (roundUp ? 1n : 0n);
    resultScale -= drop;
  } else if (remainder !== 0n) {
    throw new Error('Insufficient precision for decimal mean');
  }
  const result = Number(`${quotient}e-${resultScale}`);
  return negative ? -result : result;
}
