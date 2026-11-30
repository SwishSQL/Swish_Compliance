"use client";

import { useAuditAnswers, type CountField } from "./AuditAnswersContext";
import { FINDING_THRESHOLD_PERCENT } from "./types";
import { formatPerformance } from "./scoring";

/**
 * One question row of the audit worksheet: the Yes / No / N/A case totals
 * the auditor counted in their review workbook, the resulting applicable
 * compliance — Yes / (Yes + No), N/A excluded — and a note.
 *
 * Pass at or above the threshold, Fail below it, decided on the exact
 * counts (see ./scoring.ts). There is no predefined number of cases and no
 * per-case entry: the workbook attached to the audit holds the detail.
 *
 * Deliberately has no Save button of its own — every answer lives in
 * AuditAnswersProvider and is written by the single "Save all" bar at the
 * end of the worksheet (or by Submit, which flushes first).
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
  const { get, evaluate, legacy, setCount, setNotes, canEdit, dirtyIds, saving } =
    useAuditAnswers();

  const state = get(itemId);
  const ev = evaluate(itemId);
  const old = ev.entered || ev.invalid ? null : legacy(itemId);
  const isDirty = dirtyIds.includes(itemId);

  const fields: [CountField, string][] = [
    ["yes", "Yes"],
    ["no", "No"],
    ["na", "N/A"],
  ];

  return (
    <tr
      className={`border-t border-gray-100 align-top ${isDirty ? "bg-amber-50/40" : ""}`}
    >
      <td className="px-3 py-2.5 text-xs text-gray-400 w-10 tabular-nums">{itemNo}</td>
      <td className="px-3 py-2.5 min-w-[240px]">
        <div className="text-sm text-gray-900">
          {question}
          {isCritical && (
            <span className="ml-2 inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium bg-red-100 text-red-700 rounded">
              CRITICAL
            </span>
          )}
          {weight !== 1 && (
            <span className="ml-2 text-[11px] text-gray-400 tabular-nums">×{weight}</span>
          )}
        </div>
      </td>

      {fields.map(([field, label]) => (
        <td key={field} className="px-1.5 py-2 w-20">
          {canEdit ? (
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              aria-label={`${label} count — question ${itemNo}`}
              value={state[field]}
              onChange={(e) => setCount(itemId, field, e.target.value)}
              disabled={saving}
              placeholder={old ? "—" : "0"}
              className={`w-full px-2 py-1 border rounded text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-gray-50 ${
                ev.invalid ? "border-red-400 bg-red-50" : "border-gray-300"
              }`}
            />
          ) : (
            <div className="px-2 py-1 text-sm text-right tabular-nums text-gray-800">
              {ev.entered
                ? state[field] || "0"
                : old
                ? `${field === "yes" ? old.yesPercent : field === "no" ? old.noPercent : old.naPercent}%`
                : "—"}
            </div>
          )}
        </td>
      ))}

      <td className="px-3 py-2.5 w-28 text-xs text-gray-600 tabular-nums whitespace-nowrap">
        {ev.entered && !ev.invalid ? (
          <>
            <div className="text-gray-800">{ev.total.toLocaleString()} reviewed</div>
            <div className="text-gray-400">{ev.applicable.toLocaleString()} applicable</div>
          </>
        ) : old ? (
          <span className="text-gray-400">Percentages only</span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>

      <td className="px-3 py-2.5 w-36 whitespace-nowrap">
        <ResultCell
          invalid={ev.invalid}
          entered={ev.entered}
          result={ev.result}
          performance={ev.performance}
          old={old}
        />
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
        {isDirty && !ev.invalid && (
          <div className="text-[10px] text-amber-700 mt-0.5">Unsaved</div>
        )}
      </td>
    </tr>
  );
}

function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${tone}`}
    >
      {children}
    </span>
  );
}

function ResultCell({
  invalid,
  entered,
  result,
  performance,
  old,
}: {
  invalid: boolean;
  entered: boolean;
  result: "no_data" | "no_applicable" | "pass" | "fail";
  performance: number | null;
  old: { yesPercent: number; noPercent: number } | null;
}) {
  if (invalid) {
    return <span className="text-[11px] text-red-600 font-medium">Whole numbers only</span>;
  }
  if (!entered && old) {
    // Answer recorded before case counts: judge it the way it always was.
    const applicable = old.yesPercent + old.noPercent;
    if (applicable === 0) {
      return <Pill tone="bg-gray-100 text-gray-600 border-gray-300">No applicable cases</Pill>;
    }
    const perf = (old.yesPercent / applicable) * 100;
    const pass = perf >= FINDING_THRESHOLD_PERCENT;
    return (
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold tabular-nums text-gray-900">
          {formatPerformance(perf)}
        </span>
        <Pill
          tone={
            pass
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-red-50 text-red-700 border-red-200"
          }
        >
          {pass ? "Pass" : "Fail"}
        </Pill>
      </div>
    );
  }
  if (result === "no_data") {
    return <span className="text-[11px] text-gray-400">No totals yet</span>;
  }
  if (result === "no_applicable") {
    return (
      <span title="Every reviewed case was N/A, so there is nothing to score. The question is left out of the audit score and raises no finding.">
        <Pill tone="bg-gray-100 text-gray-600 border-gray-300">No applicable cases</Pill>
      </span>
    );
  }
  return (
    <div
      className="flex items-center gap-2"
      title={`Yes ÷ (Yes + No). Pass at ${FINDING_THRESHOLD_PERCENT}% or above, compared before rounding.`}
    >
      <span className="text-sm font-semibold tabular-nums text-gray-900">
        {formatPerformance(performance)}
      </span>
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
