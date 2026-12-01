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
import { PrimaryLink, secondaryBtn, type RibbonItem } from "@/features/shell/library";

/** Status groups for the ribbon — how people talk about where an SOP is. */
const GROUPS: { key: string; label: string; tone: RibbonItem["tone"]; statuses: SopStatus[] }[] = [
  { key: "approved", label: "Approved", tone: "green", statuses: ["approved"] },
  {
    key: "review",
    label: "In review",
    tone: "blue",
    statuses: ["pending_opex", "pending_dept_validation", "pending_compliance", "pending_business_excellence", "pending_ceo"],
  },
  { key: "returned", label: "Returned", tone: "amber", statuses: ["returned_to_dm", "returned_to_compliance", "returned_to_be"] },
  { key: "draft", label: "Draft", tone: "grey", statuses: ["draft"] },
  { key: "closed", label: "Rejected or archived", tone: "red", statuses: ["rejected", "archived"] },
];

type Search = { search?: string; group?: string; department?: string };

export default async function SopsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const departmentId = sp.department && /^\d+$/.test(sp.department) ? Number(sp.department) : undefined;
  // The whole register (the old page silently stopped at 50 rows).
  const listed = await listSops({ search: sp.search, departmentId, limit: 5000 });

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

  const group = GROUPS.find((g) => g.key === sp.group) ?? null;
  const rows = group ? visible.filter((r) => group.statuses.includes(r.status)) : visible;
  const openFb = await openFeedbackBySop();
  const visibleOpen = visible.reduce((a, r) => a + (openFb[r.id] ?? 0), 0);
  const departments = await queryAll<{ id: number; name: string }>(
    `SELECT id, name FROM departments WHERE is_active = 1 ORDER BY name`
  );

  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const next = { search: sp.search, department: sp.department, group: sp.group, ...patch };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/sops?${s}` : "/sops";
  };

  // Admin-only: the one-click Recruitment SOP importer, until it has run.
  const isAdmin = user.permissions.has("admin.settings");
  const seededSop = isAdmin ? await queryOne<{ id: number }>(`SELECT TOP (1) id FROM sops WHERE code = 'HRD-REC-01'`) : null;
  const showImportButton = isAdmin && !seededSop;
  const filtering = !!sp.search || !!departmentId;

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
          <h2
            className="text-[32px] leading-[1.1] font-medium tracking-[-0.015em] text-gray-900"
            style={{ fontFamily: documentFont }}
          >
            SOP register
          </h2>
          <p className="text-sm leading-6 text-gray-500 mt-2.5">
            Every standard operating procedure and policy, how far it has come through approval, and who it applies to.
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

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 mb-4">
        <nav aria-label="Filter SOPs by status" className="flex flex-wrap items-center gap-1">
          <FilterChip href={qs({ group: undefined })} current={!group} label="All" n={visible.length} />
          {GROUPS.map((g) => (
            <FilterChip
              key={g.key}
              href={qs({ group: g.key })}
              current={group?.key === g.key}
              label={g.label}
              n={visible.filter((r) => g.statuses.includes(r.status)).length}
            />
          ))}
        </nav>

        <form method="get" action="/sops" className="flex flex-wrap items-center gap-2">
          {group && <input type="hidden" name="group" value={group.key} />}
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
          <label>
            <span className="sr-only">Department</span>
            <select
              name="department"
              defaultValue={sp.department ?? ""}
              className="px-3.5 py-2 border border-gray-200 rounded-full text-sm bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="px-4 py-2 rounded-full text-sm font-medium bg-brand-700 text-white hover:bg-brand-800">
            Search
          </button>
          {filtering && (
            <Link href={qs({ search: undefined, department: undefined })} className="text-sm text-gray-500 hover:text-gray-900 px-1">
              Clear
            </Link>
          )}
        </form>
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
                        <Link href="/sops" className="text-brand-700 hover:underline">Show every SOP</Link>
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
          Showing {rows.length} of {visible.length} SOPs
        </div>
      </section>
    </Workspace>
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
