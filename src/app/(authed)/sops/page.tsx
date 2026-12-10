import Link from "next/link";
import { requireUser, canCreateSops } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { listSops } from "@/features/sops/repository";
import { canViewSop, type SopStatus } from "@/features/sops/types";
import { documentFont } from "@/features/sops/RegisterParts";
import { AppliesTo, ApprovalTrack, OwnerCell, shortDate } from "@/features/sops/RegisterParts";
import { queryAll, queryOne } from "@/lib/db";
import { getUserScope } from "@/lib/auth/access";
import { importRecruitmentSopAction } from "@/features/admin/seeds/actions";
import { openFeedbackBySop } from "@/features/sops/feedback/repository";
import { SopRegisterTabs } from "@/features/sops/feedback/ui";
import { PrimaryLink, secondaryBtn } from "@/features/shell/library";

/** Status groups for the filter chips — how people talk about where an SOP is. */
const GROUPS: { key: string; label: string; statuses: SopStatus[] }[] = [
  { key: "approved", label: "Approved", statuses: ["approved"] },
  {
    key: "review",
    label: "In review",
    statuses: ["pending_opex", "pending_dept_validation", "pending_compliance", "pending_business_excellence", "pending_ceo"],
  },
  { key: "returned", label: "Returned", statuses: ["returned_to_dm", "returned_to_compliance", "returned_to_be"] },
  { key: "draft", label: "Draft", statuses: ["draft"] },
  { key: "closed", label: "Rejected", statuses: ["rejected"] },
  // Archived SOPs stay on record but are left out of every total; this chip is the only way they show.
  { key: "archived", label: "Archived", statuses: ["archived"] },
];

type Search = { search?: string; group?: string; department?: string; view?: string };

/** Pseudo-departments on the overview: SOPs for everyone, and SOPs with no department set. */
const ALL_DEPTS = "all";
const NO_DEPT = "none";

type Card = {
  key: string;
  name: string;
  total: number;
  approved: number;
  review: number;
  returned: number;
  other: number;
};

export default async function SopsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  const sp = await searchParams;
  // The whole register (the old page silently stopped at 50 rows).
  const listed = await listSops({ search: sp.search, limit: 5000 });

  // Same record-level rule as the detail page (canViewSop): department
  // members see approved SOPs; drafts only reach their author, the
  // department's manager and organisation-wide reviewers.
  const scope = await getUserScope(user.id, user);
  const actor = { id: user.id, permissions: user.permissions, departmentIds: scope.departmentIds, fullScope: scope.full };
  const visible = scope.full
    ? listed.rows
    : listed.rows.filter((r) =>
        canViewSop(actor, {
          status: r.status,
          created_by: r.created_by ?? null,
          owner_id: r.owner_id ?? null,
          department_ids: r.department_ids,
          is_all_departments: r.is_all_departments,
        })
      );

  const openFb = await openFeedbackBySop();
  const visibleOpen = visible.reduce((a, r) => a + (openFb[r.id] ?? 0), 0);
  const departments = await queryAll<{ id: number; name: string }>(
    `SELECT id, name FROM departments WHERE is_active = 1 ORDER BY name`
  );

  // ── One card per department: the SOPs that apply to it, by approval state ──
  const stateOf = (s: SopStatus): "approved" | "review" | "returned" | "other" =>
    GROUPS[0].statuses.includes(s) ? "approved" : GROUPS[1].statuses.includes(s) ? "review" : GROUPS[2].statuses.includes(s) ? "returned" : "other";
  const cardFor = new Map<string, Card>();
  const touch = (key: string, name: string, s: SopStatus) => {
    const c = cardFor.get(key) ?? { key, name, total: 0, approved: 0, review: 0, returned: 0, other: 0 };
    c.total += 1;
    c[stateOf(s)] += 1;
    cardFor.set(key, c);
  };
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  const counted = visible.filter((r) => r.status !== "archived");
  for (const r of counted) {
    if (r.is_all_departments) touch(ALL_DEPTS, "All departments", r.status);
    else if (r.department_ids.length === 0) touch(NO_DEPT, "No department set", r.status);
    else for (const id of r.department_ids) touch(String(id), deptName.get(id) ?? `Department ${id}`, r.status);
  }
  const cards = [...cardFor.values()].sort((a, b) => {
    const tail = (c: Card) => (c.key === ALL_DEPTS ? 1 : c.key === NO_DEPT ? 2 : 0);
    return tail(a) - tail(b) || b.total - a.total || a.name.localeCompare(b.name);
  });

  const inDepartment = (key: string, r: (typeof visible)[number]) =>
    key === ALL_DEPTS ? r.is_all_departments : key === NO_DEPT ? !r.is_all_departments && r.department_ids.length === 0 : !r.is_all_departments && r.department_ids.includes(Number(key));
  const activeDept = sp.department ? cards.find((c) => c.key === sp.department) ?? null : null;
  // A department with no SOPs has no card; asking for it directly shows an empty list, not everything.
  const deptRows = activeDept ? visible.filter((r) => inDepartment(activeDept.key, r)) : sp.department ? [] : visible;
  const inScope = deptRows.filter((r) => r.status !== "archived");
  const archivedRows = deptRows.filter((r) => r.status === "archived");

  const group = GROUPS.find((g) => g.key === sp.group) ?? null;
  const rows = group ? (group.key === "archived" ? archivedRows : inScope.filter((r) => group.statuses.includes(r.status))) : inScope;

  // Overview first when there is more than one department to choose from;
  // searching, a status filter, "Show every SOP" or a department opens the list.
  const showOverview = !sp.department && !sp.search && !sp.group && sp.view !== "all" && cards.length > 1;

  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const next = { search: sp.search, department: sp.department, group: sp.group, view: sp.view, ...patch };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/sops?${s}` : "/sops";
  };

  // Admin-only: the one-click Recruitment SOP importer, until it has run.
  const isAdmin = user.permissions.has("admin.settings");
  const seededSop = isAdmin ? await queryOne<{ id: number }>(`SELECT TOP (1) id FROM sops WHERE code = 'HRD-REC-01'`) : null;
  const showImportButton = isAdmin && !seededSop;
  const filtering = !!sp.search || (!!sp.department && !activeDept);
  const sum = (k: "approved" | "review" | "returned") => counted.filter((r) => stateOf(r.status) === k).length;

  return (
    <Workspace
      section="Compliance Library / SOPs & Policies"
      subtitle="SOPs & Policies"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <SopRegisterTabs active="register" openFeedback={visibleOpen} />

      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 mt-2 mb-7">
        <div className="max-w-xl">
          {!showOverview && cards.length > 1 && (
            <Link href="/sops" className="inline-block text-sm text-brand-700 hover:underline mb-3">
              ← All departments
            </Link>
          )}
          <h2
            className="text-[32px] leading-[1.1] font-medium tracking-[-0.015em] text-gray-900"
            style={{ fontFamily: documentFont }}
          >
            {activeDept ? activeDept.name : "SOP register"}
          </h2>
          <p className="text-sm leading-6 text-gray-500 mt-2.5">
            {showOverview
              ? "Choose a department to see the SOPs that apply to it, and how far each has come through approval."
              : activeDept
                ? `${activeDept.total} SOP${activeDept.total === 1 ? "" : "s"} for this department, and how far each has come through approval.`
                : "Every standard operating procedure and policy, how far it has come through approval, and who it applies to."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showImportButton && (
            <form action={importRecruitmentSopAction}>
              <button type="submit" className={secondaryBtn} title="Import the Recruitment SOP template workbook as a draft">
                Import Recruitment SOP
              </button>
            </form>
          )}
          {canCreateSops(user) && <PrimaryLink href="/sops/new">New SOP</PrimaryLink>}
        </div>
      </header>

      {showOverview ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 mb-5">
            <p className="text-sm text-gray-500">
              <b className="font-semibold text-gray-900 tabular-nums">{cards.length}</b> departments ·{" "}
              <b className="font-semibold text-gray-900 tabular-nums">{counted.length}</b> SOPs ·{" "}
              <span className="text-emerald-700">{sum("approved")} approved</span> ·{" "}
              <span className="text-sky-700">{sum("review")} in review</span>
              {sum("returned") > 0 && <> · <span className="text-amber-700">{sum("returned")} returned</span></>}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <SearchBox sp={sp} />
              <Link href={qs({ view: "all" })} className="text-sm text-brand-700 hover:underline">
                Show every SOP
              </Link>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => (
              <DepartmentCard key={c.key} card={c} href={qs({ department: c.key, view: undefined })} />
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 mb-4">
            <nav aria-label="Filter SOPs by status" className="flex flex-wrap items-center gap-1">
              <FilterChip href={qs({ group: undefined })} current={!group} label="All" n={inScope.length} />
              {GROUPS.map((g) => (
                <FilterChip
                  key={g.key}
                  href={qs({ group: g.key })}
                  current={group?.key === g.key}
                  label={g.label}
                  n={g.key === "archived" ? archivedRows.length : inScope.filter((r) => g.statuses.includes(r.status)).length}
                />
              ))}
            </nav>

            <div className="flex flex-wrap items-center gap-2">
              <SearchBox sp={sp} withDepartment={!activeDept ? departments : undefined} group={group?.key} />
              {filtering && (
                <Link href={qs({ search: undefined, department: undefined })} className="text-sm text-gray-500 hover:text-gray-900 px-1">
                  Clear
                </Link>
              )}
            </div>
          </div>

          <section className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-medium text-gray-500 border-b border-gray-200">
                    <th className="px-6 py-3.5 font-medium">Document</th>
                    <th className="px-4 py-3.5 font-medium">Applies to</th>
                    <th className="px-4 py-3.5 font-medium">Version</th>
                    <th className="px-4 py-3.5 font-medium">Approval</th>
                    <th className="px-4 py-3.5 font-medium">Owner</th>
                    <th className="px-6 py-3.5 font-medium text-right">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-16 text-center">
                        <p className="text-gray-900 font-medium">
                          {filtering || group ? "No SOPs match these filters" : "No SOPs yet"}
                        </p>
                        <p className="text-sm text-gray-500 mt-1">
                          {filtering || group ? (
                            <Link href="/sops?view=all" className="text-brand-700 hover:underline">Show every SOP</Link>
                          ) : (
                            "Create the first SOP to start the register."
                          )}
                        </p>
                      </td>
                    </tr>
                  )}
                  {rows.map((sop) => (
                    <tr key={sop.id} className="border-b border-gray-100 last:border-b-0 hover:bg-gray-50 transition-colors">
                      <td className="px-6 py-4 align-top min-w-[280px] max-w-[460px]">
                        {sop.code && (
                          <div className="text-[11px] tracking-[0.04em] text-gray-400 tabular-nums mb-0.5">{sop.code}</div>
                        )}
                        <Link
                          href={`/sops/${sop.id}`}
                          className="text-[16px] leading-[1.35] font-medium text-gray-900 hover:text-brand-700"
                          style={{ fontFamily: documentFont }}
                        >
                          {sop.title}
                        </Link>
                        {(sop.brand_name || openFb[sop.id]) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            {sop.brand_name && <span className="text-gray-500">{sop.brand_name}</span>}
                            {openFb[sop.id] ? (
                              <Link
                                href={`/sops/${sop.id}?tab=feedback`}
                                className="inline-flex items-center gap-1.5 text-amber-800 hover:underline"
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                                {openFb[sop.id]} open comment{openFb[sop.id] === 1 ? "" : "s"}
                              </Link>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 align-top max-w-[240px] text-[13px] leading-5">
                        <AppliesTo all={sop.is_all_departments} names={sop.department_names} />
                      </td>
                      <td className="px-4 py-4 align-top text-gray-600 tabular-nums whitespace-nowrap">v{sop.version}</td>
                      <td className="px-4 py-4 align-top">
                        <ApprovalTrack status={sop.status} />
                      </td>
                      <td className="px-4 py-4 align-top text-[13px] whitespace-nowrap">
                        <OwnerCell name={sop.owner_name} />
                      </td>
                      <td className="px-6 py-4 align-top text-right text-[13px] text-gray-500 tabular-nums whitespace-nowrap">
                        {shortDate(sop.updated_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-6 py-3 border-t border-gray-100 text-xs text-gray-500">
              Showing {rows.length} of {group?.key === "archived" ? archivedRows.length : inScope.length} SOPs
            </div>
          </section>
        </>
      )}
    </Workspace>
  );
}

/** One department: its name, how many SOPs apply, and how far they have come. */
function DepartmentCard({ card, href }: { card: Card; href: string }) {
  const pct = (n: number) => (card.total === 0 ? 0 : (n / card.total) * 100);
  const stats: [string, number, string][] = [
    ["Approved", card.approved, card.approved > 0 ? "text-emerald-700" : "text-gray-300"],
    ["In review", card.review, card.review > 0 ? "text-sky-700" : "text-gray-300"],
    ["Returned", card.returned, card.returned > 0 ? "text-amber-700" : "text-gray-300"],
    ["Draft or rejected", card.other, card.other > 0 ? "text-gray-600" : "text-gray-300"],
  ];
  return (
    <Link
      href={href}
      className={`group block rounded-2xl border bg-white p-5 transition hover:border-brand-500 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
        card.returned > 0 ? "border-amber-200" : "border-gray-200"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div
            className="text-[18px] leading-snug font-medium text-gray-900 group-hover:text-brand-700 truncate"
            style={{ fontFamily: documentFont }}
            title={card.name}
          >
            {card.name}
          </div>
          <div className="text-[13px] text-gray-500 mt-0.5">
            {card.total} SOP{card.total === 1 ? "" : "s"}
          </div>
        </div>
        <span className="text-gray-300 text-xl leading-none group-hover:text-brand-700" aria-hidden="true">›</span>
      </div>

      <div
        className="mt-4 flex h-1.5 w-full overflow-hidden rounded-full bg-gray-100"
        title={`${card.approved} approved · ${card.review} in review · ${card.returned} returned · ${card.other} draft or rejected`}
        aria-hidden="true"
      >
        <div className="bg-emerald-600" style={{ width: `${pct(card.approved)}%` }} />
        <div className="bg-sky-600" style={{ width: `${pct(card.review)}%` }} />
        <div className="bg-amber-500" style={{ width: `${pct(card.returned)}%` }} />
      </div>

      <dl className="mt-4 grid grid-cols-4 gap-2">
        {stats.map(([label, n, cls]) => (
          <div key={label}>
            <dd className={`text-lg font-semibold tabular-nums ${cls}`}>{n}</dd>
            <dt className="text-[11px] leading-tight text-gray-400">{label}</dt>
          </div>
        ))}
      </dl>
    </Link>
  );
}

function SearchBox({
  sp,
  withDepartment,
  group,
}: {
  sp: Search;
  withDepartment?: { id: number; name: string }[];
  group?: string;
}) {
  return (
    <form method="get" action="/sops" className="flex flex-wrap items-center gap-2">
      {group && <input type="hidden" name="group" value={group} />}
      {sp.department && !withDepartment && <input type="hidden" name="department" value={sp.department} />}
      <label className="relative">
        <span className="sr-only">Search SOPs</span>
        <svg
          viewBox="0 0 16 16"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
          aria-hidden="true"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="m10.5 10.5 3 3" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          name="search"
          defaultValue={sp.search ?? ""}
          placeholder="Search by title or code"
          className="w-64 max-w-full pl-9 pr-3 py-2 border border-gray-200 rounded-full text-sm bg-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
        />
      </label>
      {withDepartment && (
        <label>
          <span className="sr-only">Department</span>
          <select
            name="department"
            defaultValue={sp.department ?? ""}
            className="px-3.5 py-2 border border-gray-200 rounded-full text-sm bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
          >
            <option value="">All departments</option>
            {withDepartment.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
      )}
      <button type="submit" className="px-4 py-2 rounded-full text-sm font-medium bg-brand-700 text-white hover:bg-brand-800">
        Search
      </button>
    </form>
  );
}

function FilterChip({ href, current, label, n }: { href: string; current: boolean; label: string; n: number }) {
  return (
    <Link
      href={href}
      aria-current={current ? "true" : undefined}
      className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm transition-colors ${
        current ? "bg-brand-700 text-white font-medium" : "text-gray-600 hover:bg-gray-100"
      }`}
    >
      {label}
      <span className={`tabular-nums text-xs ${current ? "text-white/80" : n === 0 ? "text-gray-300" : "text-gray-400"}`}>{n}</span>
    </Link>
  );
}
