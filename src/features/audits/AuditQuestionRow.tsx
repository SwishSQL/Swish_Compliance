"use client";

import { useAuditAnswers, type CountField } from "./AuditAnswersContext";
import { FINDING_THRESHOLD_PERCENT } from "./types";
import { formatPerformance } from "./scoring";

/**
 * One question row of the audit worksheet. The auditor enters the answer
 * either as case totals (Yes / No / N/A counts from the review workbook) or
 * as a percentage split that adds up to 100 — a toggle per question picks
 * which. Either way the result is Yes ÷ (Yes + No), N/A excluded: Pass at
 * the threshold or above, Fail below, compared before rounding.
 *
 * No Save button of its own — the single "Save all" bar writes every
 * answer (Submit flushes it first).
 */
export default function AuditQuestionRow({
  itemId,
  question,
  weight,
  isCritical,
  itemNo,
}: {
  itemId: number;
  question: string;
  weight: number;
  isCritical: boolean;
  itemNo: number;
}) {
  const { get, evaluate, setCount, setMode, setNotes, canEdit, dirtyIds, saving } = useAuditAnswers();

  const state = get(itemId);
  const ev = evaluate(itemId);
  const isDirty = dirtyIds.includes(itemId);
  const pct = state.mode === "percent";

  const fields: [CountField, string][] = [
    ["yes", "Yes"],
    ["no", "No"],
    ["na", "N/A"],
  ];

  return (
    <tr className={`border-t border-gray-100 align-top ${isDirty ? "bg-amber-50/40" : ""}`}>
      <td className="px-3 py-2.5 text-xs text-gray-400 w-10 tabular-nums">{itemNo}</td>
      <td className="px-3 py-2.5 min-w-[240px]">
        <div className="text-sm text-gray-900">
          {question}
          {isCritical && (
            <span className="ml-2 inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium bg-red-100 text-red-700 rounded">
              Critical
            </span>
          )}
          {weight !== 1 && <span className="ml-2 text-[11px] text-gray-400 tabular-nums">×{weight}</span>}
        </div>
        {canEdit ? (
          <div role="radiogroup" aria-label={`How question ${itemNo} is entered`} className="mt-1.5 inline-flex rounded-md border border-gray-200 p-0.5 text-[11px]">
            {(["counts", "percent"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={state.mode === m}
                disabled={saving}
                onClick={() => state.mode !== m && setMode(itemId, m)}
                className={`px-2 py-0.5 rounded ${state.mode === m ? "bg-brand-700 text-white" : "text-gray-600 hover:bg-gray-100"}`}
              >
                {m === "counts" ? "Case counts" : "Percentages"}
              </button>
            ))}
          </div>
        ) : (
          ev.entered && <div className="mt-1 text-[11px] text-gray-400">Entered as {pct ? "percentages" : "case counts"}</div>
        )}
      </td>

      {fields.map(([field, label]) => (
        <td key={field} className="px-1.5 py-2 w-20">
          {canEdit ? (
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-label={`${label} ${pct ? "percent" : "count"} — question ${itemNo}`}
                value={state[field]}
                onChange={(e) => setCount(itemId, field, e.target.value)}
                disabled={saving}
                placeholder="0"
                className={`w-full px-2 py-1 border rounded text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-gray-50 ${
                  pct ? "pr-5" : ""
                } ${ev.invalid ? "border-red-400 bg-red-50" : "border-gray-300"}`}
              />
              {pct && <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-gray-400">%</span>}
            </div>
          ) : (
            <div className="px-2 py-1 text-sm text-right tabular-nums text-gray-800">
              {ev.entered ? `${state[field] || "0"}${pct ? "%" : ""}` : "—"}
            </div>
          )}
        </td>
      ))}

      <td className="px-3 py-2.5 w-28 text-xs text-gray-600 tabular-nums whitespace-nowrap">
        {ev.entered && !ev.invalid ? (
          pct ? (
            <span className="text-gray-500">Split of 100%</span>
          ) : (
            <>
              <div className="text-gray-800">{ev.total.toLocaleString()} reviewed</div>
              <div className="text-gray-400">{ev.applicable.toLocaleString()} applicable</div>
            </>
          )
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>

      <td className="px-3 py-2.5 w-36 whitespace-nowrap">
        <ResultCell problem={ev.invalid ? ev.problem : null} result={ev.result} performance={ev.performance} />
      </td>

      <td className="px-3 py-2 min-w-[180px]">
        {canEdit ? (
          <input
            type="text"
            value={state.notes}
            onChange={(e) => setNotes(itemId, e.target.value)}
            placeholder="Auditor note (optional)"
            aria-label={`Auditor note — question ${itemNo}`}
            disabled={saving}
            maxLength={4000}
            className="w-full px-2 py-1 border border-gray-300 rounded text-xs focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-gray-50"
          />
        ) : (
          <div className="text-xs text-gray-700 whitespace-pre-wrap">
            {state.notes || <span className="text-gray-300">—</span>}
          </div>
        )}
        {isDirty && !ev.invalid && <div className="text-[10px] text-amber-700 mt-0.5">Unsaved</div>}
      </td>
    </tr>
  );
}

function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${tone}`}>
      {children}
    </span>
  );
}

function ResultCell({
  problem,
  result,
  performance,
}: {
  problem: string | null;
  result: "no_data" | "no_applicable" | "pass" | "fail";
  performance: number | null;
}) {
  if (problem) return <span className="text-[11px] text-red-600 font-medium">{problem}</span>;
  if (result === "no_data") return <span className="text-[11px] text-gray-400">Not answered yet</span>;
  if (result === "no_applicable") {
    return (
      <span title="Every case was N/A, so there is nothing to score. The question is left out of the audit score and raises no finding.">
        <Pill tone="bg-gray-100 text-gray-600 border-gray-300">No applicable cases</Pill>
      </span>
    );
  }
  return (
    <div className="flex items-center gap-2" title={`Yes ÷ (Yes + No). Pass at ${FINDING_THRESHOLD_PERCENT}% or above, compared before rounding.`}>
      <span className="text-sm font-semibold tabular-nums text-gray-900">{formatPerformance(performance)}</span>
      <Pill
        tone={
          result === "pass"
            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
            : "bg-red-50 text-red-700 border-red-200"
        }
      >
        {result === "pass" ? "Pass" : "Fail"}
      </Pill>
    </div>
  );
}
