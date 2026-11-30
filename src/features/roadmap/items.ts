/**
 * Roadmap follow-up items: one shape for every piece of open work, plus the
 * filtering, sorting and counting the page does over them.
 *
 * Pure (no DB, no imports) so it is unit-tested. The rows themselves come
 * from ./repository.ts, read live from the source records — the Roadmap
 * stores nothing of its own, so a status change on an audit or CAPA shows
 * here on the next load and updates happen only on the original record.
 */

/** Which follow-up section an item belongs to. */
export type RoadmapGroup =
  /** Audits assigned and still being worked. */
  | "audit_work"
  /** Findings with no CAPA yet, and CAPAs nobody is assigned to. */
  | "awaiting_assignment"
  /** Open CAPAs that have an owner and are being worked. */
  | "capa"
  /** Work done and waiting on a reviewer: CAPAs in review, audits awaiting finalization. */
  | "verification"
  /** Risk Treatments (Risk Management module). */
  | "risk_treatment";

export type RoadmapItem = {
  /** Unique across kinds, e.g. "capa:12". */
  key: string;
  group: RoadmapGroup;
  /** True for corrective actions — drives the Open / Overdue CAPA totals. */
  isCapa: boolean;
  title: string;
  /** The original record; all updates happen there. */
  href: string;
  /** Where the work came from, e.g. "Audit #14". */
  source: string;
  sourceHref: string | null;
  ownerId: number | null;
  ownerName: string | null;
  departmentId: number | null;
  departmentName: string | null;
  /** YYYY-MM-DD, or null when none is recorded. */
  dueDate: string | null;
  /** Stable key for the status filter, e.g. "capa:in_progress". */
  statusKey: string;
  statusLabel: string;
  severity: string | null;
};

export const GROUP_LABEL: Record<RoadmapGroup, string> = {
  audit_work: "Upcoming audit work",
  awaiting_assignment: "Findings awaiting assignment",
  capa: "CAPAs in progress",
  verification: "Awaiting verification",
  risk_treatment: "Risk treatments",
};

/** The `type` filter: a section, or one of the two CAPA totals that cut
 *  across sections (and match the Reports KPIs of the same name). */
export type RoadmapType = RoadmapGroup | "open_capa" | "overdue_capa";

export const TYPE_LABEL: Record<RoadmapType, string> = {
  ...GROUP_LABEL,
  open_capa: "Open CAPAs",
  overdue_capa: "Overdue CAPAs",
};

export type DueFilter = "overdue" | "7" | "30" | "none";

export type RoadmapFilters = {
  type: RoadmapType | null;
  /** A department id, or "none" for items with no department. */
  department: number | "none" | null;
  /** A user id, or "none" for items with no owner. */
  owner: number | "none" | null;
  status: string | null;
  due: DueFilter | null;
};

const TYPES = Object.keys(TYPE_LABEL) as RoadmapType[];
const DUES: DueFilter[] = ["overdue", "7", "30", "none"];

function idOrNone(raw: string | undefined): number | "none" | null {
  if (raw === "none") return "none";
  if (!raw || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

/** Read filters from the query string; anything unrecognised is ignored. */
export function parseRoadmapFilters(sp: {
  type?: string;
  department?: string;
  owner?: string;
  status?: string;
  due?: string;
}): RoadmapFilters {
  return {
    type: TYPES.includes(sp.type as RoadmapType) ? (sp.type as RoadmapType) : null,
    department: idOrNone(sp.department),
    owner: idOrNone(sp.owner),
    status: sp.status && /^[a-z_]+:[a-z_]+$/.test(sp.status) ? sp.status : null,
    due: DUES.includes(sp.due as DueFilter) ? (sp.due as DueFilter) : null,
  };
}

/** Query string for a set of filters (empty ones left out). */
export function roadmapQuery(f: Partial<RoadmapFilters>): string {
  const p = new URLSearchParams();
  if (f.type) p.set("type", f.type);
  if (f.department != null) p.set("department", String(f.department));
  if (f.owner != null) p.set("owner", String(f.owner));
  if (f.status) p.set("status", f.status);
  if (f.due) p.set("due", f.due);
  const s = p.toString();
  return s ? `/roadmap?${s}` : "/roadmap";
}

export function isOverdue(item: RoadmapItem, today: string): boolean {
  return item.dueDate !== null && item.dueDate < today;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function matchesType(item: RoadmapItem, type: RoadmapType, today: string): boolean {
  if (type === "open_capa") return item.isCapa;
  if (type === "overdue_capa") return item.isCapa && isOverdue(item, today);
  return item.group === type;
}

export function filterRoadmapItems(
  items: RoadmapItem[],
  f: RoadmapFilters,
  today: string
): RoadmapItem[] {
  return items.filter((it) => {
    if (f.type && !matchesType(it, f.type, today)) return false;
    if (f.department === "none" ? it.departmentId !== null : f.department !== null && it.departmentId !== f.department) return false;
    if (f.owner === "none" ? it.ownerId !== null : f.owner !== null && it.ownerId !== f.owner) return false;
    if (f.status && it.statusKey !== f.status) return false;
    if (f.due === "none" && it.dueDate !== null) return false;
    if (f.due === "overdue" && !isOverdue(it, today)) return false;
    if (f.due === "7" || f.due === "30") {
      // Due from today up to N days ahead (overdue items are their own filter).
      if (it.dueDate === null || it.dueDate < today || it.dueDate > addDays(today, Number(f.due))) {
        return false;
      }
    }
    return true;
  });
}

/** Overdue first, then nearest due date, undated last; stable by key. */
export function sortRoadmapItems(items: RoadmapItem[], today: string): RoadmapItem[] {
  return [...items].sort((a, b) => {
    const ao = isOverdue(a, today) ? 0 : 1;
    const bo = isOverdue(b, today) ? 0 : 1;
    if (ao !== bo) return ao - bo;
    if (a.dueDate !== b.dueDate) {
      if (a.dueDate === null) return 1;
      if (b.dueDate === null) return -1;
      return a.dueDate < b.dueDate ? -1 : 1;
    }
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });
}

export type RoadmapSummary = Record<RoadmapType, number>;

/** Totals for the summary cards — always over ALL items, not the filtered
 *  list, so the cards keep their meaning while a filter is on. */
export function summarizeRoadmap(items: RoadmapItem[], today: string): RoadmapSummary {
  const s: RoadmapSummary = {
    audit_work: 0,
    awaiting_assignment: 0,
    capa: 0,
    verification: 0,
    risk_treatment: 0,
    open_capa: 0,
    overdue_capa: 0,
  };
  for (const it of items) {
    s[it.group] += 1;
    if (it.isCapa) {
      s.open_capa += 1;
      if (isOverdue(it, today)) s.overdue_capa += 1;
    }
  }
  return s;
}

export type Option = { value: string; label: string };

/** Filter choices that actually occur in the items, sorted by label. */
export function roadmapOptions(items: RoadmapItem[]): {
  departments: Option[];
  owners: Option[];
  statuses: Option[];
} {
  const dept = new Map<string, string>();
  const own = new Map<string, string>();
  const stat = new Map<string, string>();
  let noDept = false;
  let noOwner = false;
  for (const it of items) {
    if (it.departmentId === null) noDept = true;
    else dept.set(String(it.departmentId), it.departmentName ?? `Department ${it.departmentId}`);
    if (it.ownerId === null) noOwner = true;
    else own.set(String(it.ownerId), it.ownerName ?? `User ${it.ownerId}`);
    stat.set(it.statusKey, it.statusLabel);
  }
  const sorted = (m: Map<string, string>) =>
    [...m].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return {
    departments: [...sorted(dept), ...(noDept ? [{ value: "none", label: "No department" }] : [])],
    owners: [...sorted(own), ...(noOwner ? [{ value: "none", label: "No owner yet" }] : [])],
    statuses: sorted(stat),
  };
}
