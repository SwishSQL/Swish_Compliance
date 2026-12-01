import { requirePermission } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { queryAll } from "@/lib/db";
import { getUserScope, getScopedIds } from "@/lib/auth/access";
import { createAuditAction } from "@/features/audits/actions";
import NewAuditForm from "@/features/audits/NewAuditForm";
import { loadScopeGraph } from "@/features/audits/scope";

/**
 * New audit — SOP-first.
 *
 * The auditor scopes the audit by picking a Policy and a scope type; the
 * controls, tests, checklists and questions underneath load automatically.
 * The auditor can narrow the selected scope to specific checklists.
 */
export default async function NewAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; framework?: string; template?: string }>;
}) {
  // Only Compliance / IBE create and assign audits (docs/RBAC.md §6).
  const user = await requirePermission("audit.create");
  const sp = await searchParams;
  const frameworkParam = sp.framework && /^\d+$/.test(sp.framework) ? sp.framework : null;
  const initialTemplateId = sp.template && /^\d+$/.test(sp.template) ? Number(sp.template) : undefined;
  const controlsHref = frameworkParam ? `/controls?framework=${frameworkParam}` : "/controls";
  // Access scoping (user spec): whoever creates audits only sees the
  // brands / departments / domains (and their frameworks/controls/tests)
  // they have access to. Full-visibility roles see everything.
  const scope = await getUserScope(user.id, user);
  const scopedIds = await getScopedIds(scope);

  const [allBrands, allDepartments, policies, assignees, reviewerUsers, fullGraph] =
    await Promise.all([
      queryAll<{ id: number; name: string }>(
        `SELECT id, name FROM brands WHERE is_active = 1 ORDER BY name`
      ),
      // Only departments that have a manager set are shown further down,
      // but we need every active department + its manager here so the
      // "has an approved SOP" filter (below) and the auditee default
      // both have what they need.
      queryAll<{
        id: number;
        name: string;
        manager_id: number | null;
        manager_name: string | null;
      }>(
        `SELECT d.id, d.name, d.manager_id, u.display_name AS manager_name
         FROM departments d
         LEFT JOIN users u ON u.id = d.manager_id
         WHERE d.is_active = 1 ORDER BY d.name`
      ),
      // Policies = approved SOPs. An audit is always run against a
      // published policy, never a draft.
      queryAll<{
        id: number;
        code: string | null;
        title: string;
        department_id: number | null;
      }>(
        `SELECT TOP (500) id, code, title, department_id
         FROM sops
         WHERE status = 'approved'
         ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, title`
      ),
      // Assigned Auditor is limited to the roles that actually conduct
      // audits (user spec 2026-08-19) — auditors plus the two reviewer
      // teams who also run them in practice.
      queryAll<{ id: number; display_name: string; role: string }>(
        `SELECT id, display_name, role
         FROM users
         WHERE is_active = 1
           AND role IN ('auditor', 'compliance', 'business_excellence')
         ORDER BY role, display_name`
      ),
      // Reviewer / Approver keeps the full active-user list — unlike the
      // auditor field, this one wasn't part of the role restriction spec.
      queryAll<{ id: number; display_name: string; role: string }>(
        `SELECT id, display_name, role
         FROM users
         WHERE is_active = 1
         ORDER BY role, display_name`
      ),
      loadScopeGraph(),
    ]);

  // Empty brandIds means no restriction (every brand in scope), not "no
  // brands visible" — see the doc comment on UserScope.brandIds.
  const brands =
    scope.full || scope.brandIds.length === 0
      ? allBrands
      : allBrands.filter((b) => scope.brandIds.includes(b.id));

  // Audited Department only lists departments that actually have an
  // approved SOP to audit against — otherwise picking it would just lead
  // to an empty policy dropdown (user spec 2026-08-19).
  const departmentIdsWithSops = new Set(
    policies.map((p) => p.department_id).filter((id): id is number => id != null)
  );
  const scopedDepartments = scope.full
    ? allDepartments
    : allDepartments.filter((d) => scope.departmentIds.includes(d.id));
  const departments = scopedDepartments.filter((d) =>
    departmentIdsWithSops.has(d.id)
  );

  // Narrow the scope graph to what this user may audit. The picker walks
  // SOP → domain → framework → control → test entirely off this graph, so
  // trimming it here is what keeps out-of-scope branches out of the
  // dropdowns AND out of the preview counts.
  const visibleTests = scopedIds
    ? fullGraph.tests.filter((test) => test.control_id != null && scopedIds.controlIds.includes(test.control_id))
    : fullGraph.tests;
  const visibleChecklistIds = new Set(visibleTests.flatMap((test) => test.questions.map((q) => q.template_id)));
  const graph = scopedIds
    ? {
        domains: fullGraph.domains.filter((d) =>
          scopedIds.domainIds.includes(d.id)
        ),
        frameworks: fullGraph.frameworks.filter((f) =>
          scopedIds.frameworkIds.includes(f.id)
        ),
        controls: fullGraph.controls.filter(
          (c) =>
            c.framework_id != null &&
            scopedIds.frameworkIds.includes(c.framework_id)
        ),
        tests: visibleTests,
        sopDepartments: fullGraph.sopDepartments,
        checklists: fullGraph.checklists.filter((checklist) => visibleChecklistIds.has(checklist.id)),
      }
    : fullGraph;

  return (
    <Workspace
      section="Assurance / Audits"
      subtitle="Start a new audit"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <div className="xl:col-span-2 bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
          <h1 className="text-lg font-semibold text-gray-900 mb-5">
            Start a new audit
          </h1>
          {sp.error === "no_tests" && (
            <div
              role="alert"
              className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <p className="font-semibold">The audit wasn&apos;t created: this scope has no tests.</p>
              <p className="mt-1">
                The controls under the scope you picked have no tests linked to them, so there
                would be nothing to audit.
              </p>
              <p className="mt-2 font-medium">How to avoid it:</p>
              <ul className="mt-1 list-disc pl-5 space-y-0.5">
                <li>Pick a different Policy / SOP or scope that already has tests, or</li>
                <li>Link tests to the controls under this scope first, then create the audit again.</li>
              </ul>
              <a
                href={controlsHref}
                className="mt-3 inline-flex items-center rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700"
              >
                Go to controls to link tests →
              </a>
            </div>
          )}
          {(sp.error === "no_questions" || sp.error === "invalid_checklists") && (
            <p role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              {sp.error === "invalid_checklists"
                ? "One or more selected checklists are no longer in this scope. Review your checklist selection."
                : "The audit was not assigned because no active checklist questions were found. Check the test and checklist links for this scope."}
            </p>
          )}
          <NewAuditForm
            action={createAuditAction}
            departments={departments}
            users={assignees}
            reviewerUsers={reviewerUsers}
            brands={brands}
            policies={policies}
            graph={graph}
            initialTemplateId={initialTemplateId}
            today={new Date().toISOString().split("T")[0]}
          />
        </div>

        <aside className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
            <h2 className="text-sm font-semibold text-gray-900 mb-3">
              How audit scoping works
            </h2>
            <ol className="space-y-2">
              {[
                ["SOP", "Policy / SOP"],
                ["Scope Type", "Full SOP / Domain / Framework"],
                ["Domain", "if applicable"],
                ["Framework", "if Framework Audit"],
                ["Controls / Tests", "auto loaded"],
              ].map(([title, sub], i) => (
                <li key={title} className="flex items-start gap-3">
                  <span className="mt-0.5 w-5 h-5 shrink-0 rounded-full bg-gray-100 text-gray-500 text-[10px] font-semibold grid place-items-center">
                    {i + 1}
                  </span>
                  <span className="text-xs">
                    <span className="font-medium text-gray-800">{title}</span>
                    <span className="text-gray-400"> · {sub}</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-3 pt-3 border-t border-gray-100 text-[11px] text-gray-500">
              Based on your selection, everything below it is pulled in
              automatically:{" "}
              <span className="font-medium text-gray-700">
                Controls → Tests → Checklists → Questions
              </span>
              .
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
            <h2 className="text-sm font-semibold text-gray-900 mb-3">
              Scope types
            </h2>
            <dl className="space-y-3 text-xs">
              <div>
                <dt className="font-medium text-gray-800">1. Full SOP Audit</dt>
                <dd className="text-gray-500 mt-0.5">
                  Reviews the whole SOP for the audited department — every
                  domain and framework beneath it.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-gray-800">
                  2. Framework Audit{" "}
                  <span className="text-brand-700 font-normal">· default</span>
                </dt>
                <dd className="text-gray-500 mt-0.5">
                  Reviews one framework inside the SOP.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-gray-800">
                  3. Domain Audit{" "}
                  <span className="text-amber-600 font-normal">· optional</span>
                </dt>
                <dd className="text-gray-500 mt-0.5">
                  Reviews an entire domain. Only for large thematic reviews.
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-amber-50/60 rounded-2xl border border-amber-200 p-5">
            <h2 className="text-sm font-semibold text-gray-900 mb-2">
              Important notes
            </h2>
            <ul className="space-y-1.5 text-[11px] text-gray-600">
              {[
                "Controls and Tests come from the scope. You can narrow the questions to selected Checklists.",
                "Everything is loaded automatically from the scope you select.",
                "Each audit is tied to exactly one department.",
                "If a SOP spans several departments, create a separate audit per department.",
                "Pick several policies to cover them all in one Full SOP Audit instead of one per policy.",
                "Framework/Domain scoping only narrows a single policy at a time.",
              ].map((line) => (
                <li key={line} className="flex gap-2">
                  <span className="text-green-600 shrink-0" aria-hidden="true">
                    ✓
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </Workspace>
  );
}
