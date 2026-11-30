/**
 * The question-level pass rule for count-based audit answers. Pure (no DB,
 * no server-only) so the worksheet, the server action and the tests all use
 * the same code. The SQL twin is AUDIT_RESPONSE_*_SQL in ./types.ts.
 *
 *   applicable compliance = Yes / (Yes + No) x 100      (N/A is excluded)
 *   Pass  when it is at or above the threshold, Fail below it.
 *
 * The comparison is done on the exact counts, never on a rounded percentage:
 * 899 of 1000 is 89.9% and fails even though it displays as "90%" at zero
 * decimals.
 */

/** Same value as FINDING_THRESHOLD_PERCENT in ./types.ts (kept separate so
 *  this module stays import-free; a test asserts they match). */
export const QUESTION_PASS_THRESHOLD_PERCENT = 90;

/** Upper bound per count — matches the CHECK in sql/008. */
export const MAX_CASE_COUNT = 1_000_000;

export type QuestionResult =
  /** No totals entered (or all three are zero). */
  | "no_data"
  /** Cases were reviewed but none applied: Yes + No = 0, N/A > 0. */
  | "no_applicable"
  | "pass"
  | "fail";

export type CountEvaluation = {
  total: number;
  applicable: number;
  /** Exact, unrounded. Null when there is nothing applicable. */
  performance: number | null;
  result: QuestionResult;
};

export function evaluateCounts(
  yes: number | null | undefined,
  no: number | null | undefined,
  na: number | null | undefined,
  threshold: number = QUESTION_PASS_THRESHOLD_PERCENT
): CountEvaluation {
  const y = yes ?? 0;
  const n = no ?? 0;
  const x = na ?? 0;
  const total = y + n + x;
  const applicable = y + n;
  if (total === 0) return { total, applicable, performance: null, result: "no_data" };
  if (applicable === 0) {
    return { total, applicable, performance: null, result: "no_applicable" };
  }
  // Integer comparison — no floating-point rounding at the boundary.
  const pass = y * 100 >= threshold * applicable;
  return {
    total,
    applicable,
    performance: (y / applicable) * 100,
    result: pass ? "pass" : "fail",
  };
}

/** What audit_responses.response holds for a count-based answer. */
export function responseForCounts(
  yes: number,
  no: number,
  na: number
): "pass" | "fail" | "na" | null {
  const { result } = evaluateCounts(yes, no, na);
  if (result === "no_data") return null;
  if (result === "no_applicable") return "na";
  return result;
}

/**
 * Whole percentages that sum to exactly 100 (largest-remainder rounding),
 * for the legacy yes/no/na_percent columns. Null when there are no cases.
 * Display only — pass/fail never reads these for a count-based answer.
 */
export function countsToPercents(
  yes: number,
  no: number,
  na: number
): { yes: number; no: number; na: number } | null {
  const total = yes + no + na;
  if (total <= 0) return null;
  const exact = [yes, no, na].map((c) => (c * 100) / total);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = [0, 1, 2].sort(
    (a, b) => exact[b] - floors[b] - (exact[a] - floors[a]) || a - b
  );
  for (const i of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return { yes: floors[0], no: floors[1], na: floors[2] };
}

/** "89.90%" — two decimals, truncated (never rounded up across the
 *  threshold, so a failing 89.996% can't display as 90.00%). */
export function formatPerformance(performance: number | null): string {
  if (performance === null) return "—";
  const truncated = Math.floor(performance * 100 + 1e-9) / 100;
  return `${truncated.toFixed(2)}%`;
}

/**
 * Parse what an auditor types into a count box. Accepts Arabic-Indic and
 * Eastern-Arabic digits and thousands separators. Returns null for blank,
 * undefined for something that isn't a whole number in range.
 */
export function parseCount(raw: string): number | null | undefined {
  const s = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s,٬]/g, "");
  if (s === "") return null;
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n > MAX_CASE_COUNT) return undefined;
  return n;
}

/**
 * Parse a Yes / No / N/A percentage split typed by the auditor. Blank boxes
 * count as 0 once any box is filled; whole numbers 0–100 that add up to 100.
 */
export function parsePercentEntry(
  yes: string,
  no: string,
  na: string
): { values: { yes: number; no: number; na: number } | null; problem: string | null } {
  const y = parseCount(yes);
  const n = parseCount(no);
  const x = parseCount(na);
  if (y === undefined || n === undefined || x === undefined) {
    return { values: null, problem: "Whole numbers only" };
  }
  if (y === null && n === null && x === null) return { values: null, problem: null };
  const v = { yes: y ?? 0, no: n ?? 0, na: x ?? 0 };
  if (v.yes > 100 || v.no > 100 || v.na > 100) return { values: null, problem: "Each % must be 0–100" };
  const sum = v.yes + v.no + v.na;
  if (sum !== 100) return { values: null, problem: `Adds up to ${sum}% — must be 100%` };
  return { values: v, problem: null };
}
