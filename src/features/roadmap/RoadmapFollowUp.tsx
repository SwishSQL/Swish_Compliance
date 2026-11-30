import Link from "next/link";
import {
  GROUP_LABEL,
  TYPE_LABEL,
  isOverdue,
  roadmapQuery,
  type Option,
  type RoadmapFilters,
  type RoadmapItem,
  type RoadmapSummary,
  type RoadmapType,
} from "./items";

const GROUP_TONE: Record<RoadmapItem["group"], string> = {
  audit_work: "bg-indigo-50 text-indigo-700 border-indigo-200",
  awaiting_assignment: "bg-amber-50 text-amber-800 border-amber-200",
  capa: "bg-sky-50 text-sky-700 border-sky-200",
  verification: "bg-purple-50 text-purple-700 border-purple-200",
  risk_treatment: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

const GROUP_SHORT: Record<RoadmapItem["group"], string> = {
  audit_work: "Audit",
  awaiting_assignment: "Needs owner",
  capa: "CAPA",
  verification: "Verification",
  risk_treatment: "Risk treatment",
};

/**
 * The operational follow-up list: summary cards (each one a filter), the
 * department / owner / status / due-date filters, and one row per open
 * item linking to its original record.
 */
export default function RoadmapFollowUp({
  items,
  total,
  summary,
  filters,
  options,
  today,
  capped,
}: {
  /** Already filtered and sorted. */
  items: RoadmapItem[];
  /** Count before filtering. */
  total: number;
  summary: RoadmapSummary;
  filters: RoadmapFilters;
  options: { departments: Option[]; owners: Option[]; statuses: Option[] };
  today: string;
  capped: boolean;
}) {
  const cards: { type: RoadmapType; hint: string; alert?: boolean }[] = [
    { type: "audit_work", hint: "Audits in progress" },
    { type: "awaiting_assignment", hint: "Findings with no CAPA, CAPAs with no owner" },
    { type: "open_capa", hint: "Same total as Reports" },
    { type: "overdue_capa", hint: "Open and past due date", alert: true },
    { type: "verification", hint: "CAPAs in review, audits to finalize" },
  ];
  const filtering =
    filters.type !== null ||
    filters.department !== null ||
    filters.owner !== null ||
    filters.status !== null ||
    filters.due !== null;

  return (
    <section className="mb-8">
      {/* Summary cards — click to filter by that kind of work */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
        {cards.map((c) => {
          const active = filters.type === c.type;
          const n = summary[c.type];
          return (
            <Link
              key={c.type}
              href={roadmapQuery({ ...filters, type: active ? null : c.type })}
              aria-current={active ? "true" : undefined}
              className={`block rounded-xl border p-3.5 transition-all hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                active
                  ? "border-brand-600 bg-brand-50 ring-1 ring-brand-600"
                  : c.alert && n > 0
                    ? "border-red-200 bg-red-50"
                    : "border-gray-200 bg-white"
              }`}
            >
              <div
                className={`text-2xl font-bold tabular-nums leading-tight ${
                  c.alert && n > 0 ? "text-red-700" : "text-gray-900"
                }`}
              >
                {n}
              </div>
              <div className="text-[11px] font-semibold text-gray-800 mt-1">{TYPE_LABEL[c.type]}</div>
              <div className="text-[10px] text-gray-500 mt-0.5">{c.hint}</div>
            </Link>
          );
        })}
        <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50/60 p-3.5">
          <div className="text-2xl font-bold text-gray-300 leading-tight">—</div>
          <div className="text-[11px] font-semibold text-gray-600 mt-1">{GROUP_LABEL.risk_treatment}</div>
          <div className="text-[10px] text-gray-500 mt-0.5">Listed here once Risk Management is live</div>
        </div>
      </div>

      {/* Filters */}
      <form
        action="/roadmap"
        method="get"
        className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3 mb-3 flex flex-wrap items-end gap-3"
      >
        <FilterSelect
          name="type"
          label="Work type"
          value={filters.type ?? ""}
          options={(Object.keys(TYPE_LABEL) as RoadmapType[])
            .filter((t) => t !== "risk_treatment")
            .map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
        />
        <FilterSelect
          name="department"
          label="Department"
          value={filters.department === null ? "" : String(filters.department)}
          options={options.departments}
        />
        <FilterSelect
          name="owner"
          label="Owner"
          value={filters.owner === null ? "" : String(filters.owner)}
          options={options.owners}
        />
        <FilterSelect name="status" label="Status" value={filters.status ?? ""} options={options.statuses} />
        <FilterSelect
          name="due"
          label="Due date"
          value={filters.due ?? ""}
          options={[
            { value: "overdue", label: "Overdue" },
            { value: "7", label: "Due in the next 7 days" },
            { value: "30", label: "Due in the next 30 days" },
            { value: "none", label: "No due date" },
          ]}
        />
        <button
          type="submit"
          className="bg-brand-700 hover:bg-brand-800 text-white px-4 py-1.5 rounded-lg text-xs font-medium"
        >
          Apply
        </button>
        {filtering && (
          <Link href="/roadmap" className="text-xs text-brand-700 hover:underline py-1.5">
            Clear filters
          </Link>
        )}
        <span className="ml-auto text-xs text-gray-500 py-1.5">
          Showing <b className="text-gray-800 tabular-nums">{items.length}</b> of{" "}
          <span className="tabular-nums">{total}</span> open items
        </span>
      </form>

      {capped && (
        <p className="text-xs text-amber-700 mb-2 px-1">
          One of the lists reached its display limit, so the oldest items are not shown. Narrow
          the list from the source page if you need them.
        </p>
      )}

      {/* Items */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Item</th>
                <th className="text-left px-3 py-2.5 font-medium">Source</th>
                <th className="text-left px-3 py-2.5 font-medium">Owner</th>
                <th className="text-left px-3 py-2.5 font-medium">Department</th>
                <th className="text-left px-3 py-2.5 font-medium">Due date</th>
                <th className="text-left px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-gray-400">
                    {total === 0
                      ? "Nothing needs follow-up right now."
                      : "No open items match these filters."}
                  </td>
                </tr>
              )}
              {items.map((it) => {
                const overdue = isOverdue(it, today);
                return (
                  <tr key={it.key} className="border-t border-gray-100 hover:bg-gray-50 align-top">
                    <td className="px-4 py-2.5 max-w-[420px]">
                      <div className="flex items-start gap-2">
                        <span
                          className={`shrink-0 mt-0.5 inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold border ${GROUP_TONE[it.group]}`}
                        >
                          {GROUP_SHORT[it.group]}
                        </span>
                        <Link href={it.href} className="text-brand-700 font-medium hover:underline">
                          {it.title}
                        </Link>
                        {it.severity === "critical" && (
                          <span className="shrink-0 mt-0.5 inline-flex px-1.5 py-0.5 text-[10px] font-medium bg-red-100 text-red-700 rounded">
                            CRITICAL
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-600">
                      {it.sourceHref ? (
                        <Link href={it.sourceHref} className="hover:underline hover:text-brand-700">
                          {it.source}
                        </Link>
                      ) : (
                        it.source
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-700 whitespace-nowrap">
                      {it.ownerName ?? <span className="text-amber-700">No owner yet</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-700">
                      {it.departmentName ?? <span className="text-gray-400">—</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums">
                      {it.dueDate === null ? (
                        <span className="text-gray-400">Not set</span>
                      ) : overdue ? (
                        <span className="text-red-700 font-semibold">{it.dueDate} · overdue</span>
                      ) : (
                        <span className="text-gray-700">{it.dueDate}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-700">{it.statusLabel}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-gray-400 mt-2 px-1">
        This list is read live from the audits and corrective actions themselves. Open an item
        to update it — changes show here straight away.
      </p>
    </section>
  );
}

function FilterSelect({
  name,
  label,
  value,
  options,
}: {
  name: string;
  label: string;
  value: string;
  options: Option[];
}) {
  return (
    <label className="text-[10px] uppercase tracking-wider text-gray-500">
      {label}
      <select
        name={name}
        defaultValue={value}
        className="block mt-0.5 min-w-[150px] max-w-[220px] px-2 py-1.5 border border-gray-300 rounded-lg text-xs text-gray-800 bg-white normal-case tracking-normal"
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
