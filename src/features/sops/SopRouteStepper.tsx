import type { SopStatus } from "./types";

type Stage = { key: string; label: string; who: string };

const DRAFT: Stage = { key: "draft", label: "Draft", who: "Author" };
const OPEX: Stage = { key: "opex", label: "OPEX review", who: "OPEX" };
const DEPT: Stage = { key: "dept", label: "Department check", who: "Department manager" };
const COMPLIANCE: Stage = { key: "compliance", label: "Compliance review", who: "Compliance" };
const IBE: Stage = { key: "ibe", label: "IBE review", who: "IBE Manager" };
const CEO: Stage = { key: "ceo", label: "CEO approval", who: "CEO" };
const LIVE: Stage = { key: "approved", label: "Approved", who: "Published" };

function stagesFor(route: string | null): Stage[] {
  if (route === "standard") return [DRAFT, OPEX, COMPLIANCE, IBE, CEO, LIVE];
  if (route === "opex_authored") return [DRAFT, DEPT, COMPLIANCE, IBE, CEO, LIVE];
  return [DRAFT, COMPLIANCE, IBE, CEO, LIVE];
}

const AT: Record<SopStatus, { stage: string; returned?: boolean }> = {
  draft: { stage: "draft" },
  returned_to_dm: { stage: "draft", returned: true },
  pending_opex: { stage: "opex" },
  pending_dept_validation: { stage: "dept" },
  pending_compliance: { stage: "compliance" },
  returned_to_compliance: { stage: "compliance", returned: true },
  pending_business_excellence: { stage: "ibe" },
  returned_to_be: { stage: "ibe", returned: true },
  pending_ceo: { stage: "ceo" },
  approved: { stage: "approved" },
  archived: { stage: "approved" },
  rejected: { stage: "draft" },
};

/**
 * Where this SOP is on its approval route, as the sequence it really is:
 * done stages filled, the current one marked (amber when it came back for
 * changes), the rest still ahead. Archived and rejected SOPs say so.
 */
export default function SopRouteStepper({ status, route }: { status: SopStatus; route: string | null }) {
  const stages = stagesFor(route);
  const at = AT[status];
  const current = Math.max(0, stages.findIndex((s) => s.key === at.stage));
  const finished = status === "approved" || status === "archived";
  const note =
    status === "rejected"
      ? "Rejected — the author can reopen it as a new draft."
      : status === "archived"
        ? "Archived — this version is no longer in force."
        : at.returned
          ? `Returned to ${stages[current].who.toLowerCase()} for changes.`
          : finished
            ? "Approved and locked. Changes need a new version."
            : `Waiting on ${stages[current].who}.`;

  return (
    <section aria-label="Approval route" className="bg-white rounded-xl border border-gray-200 px-6 py-4 mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-gray-900">Approval route</h3>
        <p className={`text-xs ${status === "rejected" ? "text-red-700" : at.returned ? "text-amber-800" : "text-gray-600"}`}>
          {note}
        </p>
      </div>
      <ol className="flex items-start">
        {stages.map((s, i) => {
          const done = finished ? true : i < current;
          const isCurrent = !finished && i === current;
          const ring = isCurrent
            ? status === "rejected"
              ? "bg-red-600 border-red-600 text-white"
              : at.returned
                ? "bg-amber-500 border-amber-500 text-white"
                : "bg-white border-brand-700 text-brand-800 ring-4 ring-brand-100"
            : done
              ? "bg-brand-700 border-brand-700 text-white"
              : "bg-white border-gray-300 text-gray-400";
          return (
            <li
              key={s.key}
              aria-current={isCurrent ? "step" : undefined}
              className="flex-1 min-w-0 flex flex-col items-center text-center relative"
            >
              {i > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-3 right-1/2 w-full h-0.5 -z-0 ${done || isCurrent ? "bg-brand-700" : "bg-gray-200"}`}
                />
              )}
              <span className={`relative z-10 w-6 h-6 rounded-full border-2 flex items-center justify-center text-[11px] font-semibold ${ring}`}>
                {done ? "✓" : i + 1}
              </span>
              <span className={`mt-1.5 text-xs leading-4 px-1 ${isCurrent ? "font-semibold text-gray-900" : done ? "text-gray-700" : "text-gray-400"}`}>
                {s.label}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
