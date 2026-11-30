import Link from "next/link";
import { requireUser, canCreateSops } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { listSops } from "@/features/sops/repository";
import { SOP_STATUS_LABEL, SOP_STATUS_TONE, canViewSop, type SopStatus } from "@/features/sops/types";
import { queryAll, queryOne } from "@/lib/db";
import { getUserScope } from "@/lib/auth/access";
import { importRecruitmentSopAction } from "@/features/admin/seeds/actions";
import { openFeedbackBySop } from "@/features/sops/feedback/repository";
import { SopRegisterTabs } from "@/features/sops/feedback/ui";
import {
  EmptyRow,
  PageIntro,
  Pill,
  PrimaryLink,
  Register,
  StatusRibbon,
  TitleCell,
  secondaryBtn,
  type RibbonItem,
} from "@/features/shell/library";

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

      <PageIntro
        title="SOP register"
        purpose="Every standard operating procedure and policy, where it is in approval, and who it applies to."
        actions={
          <>
            {showImportButton && (
              <form action={importRecruitmentSopAction}>
                <button type="submit" className={secondaryBtn} title="Import the Recruitment SOP template workbook as a draft">
                  Import Recruitment SOP
                </button>
              </form>
            )}
            {canCreateSops(user) && <PrimaryLink href="/sops/new">New SOP</PrimaryLink>}
          </>
        }
      />

      <StatusRibbon
        noun="SOPs"
        total={visible.length}
        active={group?.key ?? null}
        allHref={qs({ group: undefined })}
        items={GROUPS.map((g) => ({
          key: g.key,
          label: g.label,
          tone: g.tone,
          n: visible.filter((r) => g.statuses.includes(r.status)).length,
          href: qs({ group: g.key }),
        }))}
      />

      <form method="get" action="/sops" className="flex flex-wrap items-end gap-2 mb-3">
        {group && <input type="hidden" name="group" value={group.key} />}
        <label className="flex-1 min-w-[220px] max-w-md">
          <span className="sr-only">Search SOPs</span>
          <input
            type="search"
            name="search"
            defaultValue={sp.search ?? ""}
            placeholder="Search by title or code"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </label>
        <label>
          <span className="sr-only">Department</span>
          <select
            name="department"
            defaultValue={sp.department ?? ""}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <button type="submit" className={secondaryBtn}>Search</button>
        {filtering && (
          <Link href={qs({ search: undefined, department: undefined })} className="text-sm text-gray-500 hover:text-gray-800 px-2 py-2">
            Clear
          </Link>
        )}
      </form>

      <Register footer={`Showing ${rows.length} of ${visible.length} SOPs`}>
        <thead>
          <tr>
            <th>SOP</th>
            <th>Applies to</th>
            <th>Version</th>
            <th>Status</th>
            <th>Owner</th>
            <th>Open comments</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <EmptyRow cols={7}>
              {filtering || group ? "No SOPs match these filters." : "No SOPs yet. Create the first one to start the register."}
            </EmptyRow>
          )}
          {rows.map((sop) => (
            <tr key={sop.id}>
              <td>
                <TitleCell href={`/sops/${sop.id}`} code={sop.code} title={sop.title} sub={sop.brand_name ?? undefined} />
              </td>
              <td className="text-gray-700 max-w-[260px]">
                {sop.is_all_departments
                  ? "All departments"
                  : sop.department_names.length > 0
                    ? sop.department_names.join(", ")
                    : <span className="text-gray-400">Not set</span>}
              </td>
              <td className="text-gray-700 tabular-nums">v{sop.version}</td>
              <td>
                <Pill tone={SOP_STATUS_TONE[sop.status]}>{SOP_STATUS_LABEL[sop.status]}</Pill>
              </td>
              <td className="text-gray-700">{sop.owner_name ?? <span className="text-gray-400">—</span>}</td>
              <td>
                {openFb[sop.id] ? (
                  <Link href={`/sops/${sop.id}?tab=feedback`} className="text-amber-800 hover:underline">
                    {openFb[sop.id]} open
                  </Link>
                ) : (
                  <span className="text-gray-400">None</span>
                )}
              </td>
              <td className="text-gray-500 tabular-nums whitespace-nowrap">
                {new Date(sop.updated_at).toLocaleDateString()}
              </td>
            </tr>
          ))}
        </tbody>
      </Register>
    </Workspace>
  );
}
