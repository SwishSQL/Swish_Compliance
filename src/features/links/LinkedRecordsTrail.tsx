import Link from "next/link";
import type { LinkedGroup, LinkedKind } from "./linkedRecords";

const STEP: Record<LinkedKind, { title: string; empty: string }> = {
  sop: { title: "SOPs", empty: "No SOP linked" },
  control: { title: "Controls", empty: "No control linked" },
  test: { title: "Tests", empty: "No test linked" },
  checklist: { title: "Checklists", empty: "No checklist linked" },
  audit: { title: "Audit results", empty: "Not audited yet" },
  capa: { title: "CAPAs", empty: "No CAPA raised" },
};

const TONE: Record<"good" | "warn" | "bad" | "neutral", string> = {
  good: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warn: "bg-amber-50 text-amber-800 border-amber-200",
  bad: "bg-red-50 text-red-700 border-red-200",
  neutral: "bg-gray-100 text-gray-600 border-gray-200",
};

/**
 * The SOP → Control → Test → Checklist → Audit result → CAPA trail for the
 * record being viewed. The current step is highlighted; every other
 * record links to its own page, which shows the same trail from there.
 *
 * Controls, tests and checklists live in the Compliance Library: users
 * without `grc.view` see them as plain text (their pages would refuse).
 */
export default function LinkedRecordsTrail({
  current,
  groups,
  canOpenLibrary,
}: {
  current: LinkedKind;
  groups: LinkedGroup[];
  canOpenLibrary: boolean;
}) {
  return (
    <section
      aria-label="Linked records"
      className="bg-white rounded-2xl border border-gray-200 shadow-sm mb-4 overflow-hidden"
    >
      <div className="px-5 py-3 border-b border-gray-100 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-gray-800">Linked records</h3>
        <p className="text-xs text-gray-500">
          Follow this record along the chain: SOP → Control → Test → Checklist → Audit result →
          CAPA. Open any record to see its own links.
        </p>
      </div>
      <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 divide-gray-100">
        {groups.map((g, i) => {
          const step = STEP[g.kind];
          const isCurrent = g.kind === current;
          const library = g.kind === "control" || g.kind === "test" || g.kind === "checklist";
          const linkable = !library || canOpenLibrary;
          return (
            <li
              key={g.kind}
              aria-current={isCurrent ? "step" : undefined}
              className={`p-4 min-w-0 xl:border-l first:xl:border-l-0 border-gray-100 ${
                isCurrent ? "bg-brand-50/70" : ""
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <span
                  className={`w-5 h-5 shrink-0 rounded-full text-[10px] font-bold flex items-center justify-center ${
                    isCurrent ? "bg-brand-700 text-white" : "bg-gray-100 text-gray-500"
                  }`}
                >
                  {i + 1}
                </span>
                <span className="text-[11px] uppercase tracking-wider font-semibold text-gray-600">
                  {step.title}
                </span>
                <span className="ml-auto text-[11px] text-gray-400 tabular-nums">
                  {g.items.length + g.more}
                </span>
              </div>

              {g.items.length === 0 ? (
                <p className="text-xs text-gray-400">
                  {g.hidden > 0 ? "None you have access to" : step.empty}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {g.items.map((it) => (
                    <li key={it.id} className="min-w-0">
                      {/* The record being viewed is not a link to itself. */}
                      {linkable && !(isCurrent && g.items.length === 1) ? (
                        <Link
                          href={it.href}
                          className="block text-xs font-medium text-brand-700 hover:underline truncate"
                          title={it.label}
                        >
                          {it.label}
                        </Link>
                      ) : (
                        <span
                          className={`block text-xs font-medium truncate ${
                            isCurrent ? "text-gray-900" : "text-gray-700"
                          }`}
                          title={it.label}
                        >
                          {it.label}
                        </span>
                      )}
                      <div className="flex flex-wrap items-center gap-1 mt-0.5">
                        {it.status && (
                          <span
                            className={`inline-flex px-1.5 py-px rounded border text-[10px] font-medium ${TONE[it.tone]}`}
                          >
                            {it.status}
                          </span>
                        )}
                        {it.meta && <span className="text-[10px] text-gray-500 truncate">{it.meta}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {(g.more > 0 || (g.hidden > 0 && g.items.length > 0)) && (
                <p className="text-[10px] text-gray-400 mt-2">
                  {g.more > 0 && <>+{g.more} more. </>}
                  {g.hidden > 0 && g.items.length > 0 && <>{g.hidden} more you can’t open.</>}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
