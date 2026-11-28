import Decimal from "decimal.js";

/** Isolated Decimal configuration: 34 significant digits, banker's rounding. */
export const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });
export type Num = number | string | Decimal;

export const toMoney = (x: Num): number => new D(x).toDecimalPlaces(2).toNumber();
export const toRate = (x: Num): number => new D(x).toDecimalPlaces(10).toNumber();

export function assertFinite(name: string, x: number): void {
  if (!Number.isFinite(x)) throw new RangeError(`${name} must be a finite number`);
}
export function assertPositive(name: string, x: number): void {
  assertFinite(name, x);
  if (x <= 0) throw new RangeError(`${name} must be greater than zero`);
}
export function assertNonNegative(name: string, x: number): void {
  assertFinite(name, x);
  if (x < 0) throw new RangeError(`${name} must not be negative`);
}
