import type { SopStatus } from "./types";

/*
 * Small pieces of the SOP register. The register's one distinctive element is
 * the approval track: an SOP moves through four review stages before it is
 * approved, so each row shows exactly how far along that road it is.
 */

/** Serif stack for document titles — system fonts only, the app runs offline. */
export const documentFont =
  'ui-serif, "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, Cambria, serif';

type Track = {
  /** Review stages passed (4 = all four passed). */
  done: number;
  /** Stage currently holding the SOP (1-4), or 0 when none. */
  current: 0 | 1 | 2 | 3 | 4;
  tone: "approved" | "review" | "returned" | "draft" | "rejected" | "archived";
  label: string;
  hint: string;
};

const STAGES = ["Validation", "Compliance", "Business excellence", "CEO"];

const TRACKS: Record<SopStatus, Track> = {
  draft: { done: 0, current: 0, tone: "draft", label: "Draft", hint: "Not yet sent for review" },
  pending_opex: { done: 0, current: 1, tone: "review", label: "In review", hint: "With OPEX for validation" },
  pending_dept_validation: { done: 0, current: 1, tone: "review", label: "In review", hint: "With the department for validation" },
  returned_to_dm: { done: 0, current: 1, tone: "returned", label: "Returned", hint: "Returned to the author for changes" },
  pending_compliance: { done: 1, current: 2, tone: "review", label: "In review", hint: "With Compliance" },
  returned_to_compliance: { done: 1, current: 2, tone: "returned", label: "Returned", hint: "Returned to Compliance for changes" },
  pending_business_excellence: { done: 2, current: 3, tone: "review", label: "In review", hint: "With Business excellence" },
  returned_to_be: { done: 2, current: 3, tone: "returned", label: "Returned", hint: "Returned to Business excellence for changes" },
  pending_ceo: { done: 3, current: 4, tone: "review", label: "In review", hint: "Waiting for CEO approval" },
  approved: { done: 4, current: 0, tone: "approved", label: "Approved", hint: "Approved and locked" },
  rejected: { done: 0, current: 0, tone: "rejected", label: "Rejected", hint: "Rejected" },
  archived: { done: 4, current: 0, tone: "archived", label: "Archived", hint: "Archived — kept on record" },
};

const LABEL_TONE: Record<Track["tone"], string> = {
  approved: "text-emerald-800",
  review: "text-sky-800",
  returned: "text-amber-800",
  draft: "text-gray-600",
  rejected: "text-red-700",
  archived: "text-gray-500",
};

const DONE_TONE: Record<Track["tone"], string> = {
  approved: "bg-emerald-600",
  review: "bg-gray-400",
  returned: "bg-gray-400",
  draft: "bg-gray-300",
  rejected: "bg-gray-300",
  archived: "bg-gray-300",
};

const CURRENT_TONE: Record<Track["tone"], string> = {
  approved: "bg-emerald-600",
  review: "bg-sky-600",
  returned: "bg-amber-500",
  draft: "bg-gray-300",
  rejected: "bg-red-600",
  archived: "bg-gray-300",
};

function Lock() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" strokeLinecap="round" />
    </svg>
  );
}

/** Where an SOP stands on the road to approval: four stages, then done. */
export function ApprovalTrack({ status }: { status: SopStatus }) {
  const t = TRACKS[status];
  return (
    <div title={t.hint} className="min-w-[132px]">
      <div className={`flex items-center gap-1.5 text-[13px] font-medium ${LABEL_TONE[t.tone]}`}>
        {t.label}
        {status === "approved" && <Lock />}
      </div>
      <div className="mt-1.5 flex gap-1" aria-hidden="true">
        {STAGES.map((stage, i) => {
          const n = i + 1;
          const tone =
            n === t.current
              ? CURRENT_TONE[t.tone]
              : n <= t.done
                ? DONE_TONE[t.tone]
                : "bg-gray-200";
          return <span key={stage} className={`h-[3px] w-6 rounded-full ${tone}`} />;
        })}
      </div>
    </div>
  );
}

/** Owner as a small monogram and name; empty owners stay quiet. */
export function OwnerCell({ name }: { name: string | null }) {
  if (!name) return <span className="text-gray-300">—</span>;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span className="inline-flex items-center gap-2 text-gray-700">
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-[10px] font-semibold text-gray-600"
      >
        {initials}
      </span>
      <span className="truncate max-w-[150px]">{name}</span>
    </span>
  );
}

/** "12 Nov 2026" — unambiguous across the locales the team works in. */
export function shortDate(iso: string | Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Departments an SOP applies to: first two by name, the rest as a count. */
export function AppliesTo({ all, names }: { all: boolean; names: string[] }) {
  if (all) return <span className="text-gray-700">All departments</span>;
  if (names.length === 0) return <span className="text-gray-400">Not set</span>;
  const shown = names.slice(0, 2).join(", ");
  const rest = names.length - 2;
  return (
    <span className="text-gray-700" title={names.join(", ")}>
      {shown}
      {rest > 0 && <span className="text-gray-400"> +{rest}</span>}
    </span>
  );
}
