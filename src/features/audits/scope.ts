import "server-only";
import { queryAll } from "@/lib/db";

/**
 * SOP-first audit scoping.
 *
 * The auditor never hand-picks controls, tests or checklists. They choose
 * a Policy (SOP), a scope type, and — depending on the type — a domain or
 * framework. Everything below that point is loaded automatically:
 *
 *     SOP → Scope Type → (Domain) → (Framework) → Controls → Tests
 *         → Checklists → Questions
 *
 * `resolveScope()` is the single source of truth for that walk. The
 * client-side preview renders an estimate from `loadScopeGraph()`, but the
 * create action always re-resolves here — a tampered form can therefore
 * never widen an audit beyond what its scope genuinely covers.
 */

export type ScopeType = "full_sop" | "framework" | "domain";

export const SCOPE_TYPES: ScopeType[] = ["full_sop", "framework", "domain"];

export function isScopeType(v: unknown): v is ScopeType {
  return typeof v === "string" && (SCOPE_TYPES as string[]).includes(v);
}

export type ScopeGraphDomain = {
  id: number;
  code: string;
  name: string;
  sop_ids: number[];
  department_id: number | null;
};

export type ScopeGraphFramework = {
  id: number;
  code: string;
  name: string;
  domain_id: number | null;
  sop_ids: number[];
  department_id: number | null;
};

export type ScopeGraphControl = {
  id: number;
  code: string | null;
  name: string;
  framework_id: number | null;
};

export type ScopeGraphTest = {
  id: number;
  code: string | null;
  name: string;
  control_id: number | null;
  questions: { id: number; template_id: number }[];
};

export type ScopeGraph = {
  domains: ScopeGraphDomain[];
  frameworks: ScopeGraphFramework[];
  controls: ScopeGraphControl[];
  tests: ScopeGraphTest[];
  checklists: { id: number; name: string; question_count: number }[];
  /** Every department each SOP applies to. A domain/framework that has no
   *  department of its own is auditable under any of its SOP's. */
  sopDepartments: { sop_id: number; department_id: number }[];
};

/**
 * SQL predicate: does a domain/framework belong to department `param`?
 * Its own department decides when it has one; with none, it follows the
 * departments of its SOP — so content linked to a SOP without picking a
 * department still shows up when that SOP's department is audited.
 */
function inDepartmentSql(ownDept: string, sop: string, param: string): string {
  return `(${ownDept} = ${param} OR (${ownDept} IS NULL AND (
            EXISTS (SELECT 1 FROM sop_departments sd
                     WHERE sd.sop_id = ${sop} AND sd.department_id = ${param})
            OR EXISTS (SELECT 1 FROM sops sx
                        WHERE sx.id = ${sop} AND sx.department_id = ${param}))))`;
}

/**
 * The whole compliance graph, small enough (low thousands of rows at the
 * outside) to ship to the client once and filter in memory. That keeps the
 * scope preview instant instead of firing a round-trip on every dropdown
 * change.
 */
export async function loadScopeGraph(): Promise<ScopeGraph> {
  const [domains, frameworks, controls, tests, checklists, sopDepartments] = await Promise.all([
    queryAll<ScopeGraphDomain>(
      `SELECT d.id, d.code, d.name, d.department_id,
              COALESCE((SELECT '[' + STRING_AGG(CAST(sop_id AS NVARCHAR(MAX)), ',') + ']'
                        FROM sop_domains WHERE domain_id = d.id), '[]') AS sop_ids__json
       FROM domains d WHERE d.is_active = 1
       ORDER BY sort_order, name`
    ),
    queryAll<ScopeGraphFramework>(
      `SELECT f.id, f.code, f.name, f.domain_id, COALESCE(f.department_id, d.department_id) AS department_id,
              COALESCE((SELECT '[' + STRING_AGG(CAST(sop_id AS NVARCHAR(MAX)), ',') + ']'
                        FROM sop_audit_frameworks WHERE framework_id = f.id), '[]') AS sop_ids__json
       FROM frameworks f LEFT JOIN domains d ON d.id = f.domain_id
       WHERE f.is_active = 1 AND (d.id IS NULL OR d.is_active = 1)
       ORDER BY f.code, f.name`
    ),
    queryAll<ScopeGraphControl>(
      `SELECT TOP (2000) id, code, name, framework_id
       FROM controls WHERE is_active = 1
       ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, name`
    ),
    queryAll<ScopeGraphTest>(
      `SELECT TOP (3000) ch.id, ch.code, ch.name, ch.control_id,
              COALESCE((SELECT q.checklist_item_id AS id, q.template_id FROM audit_test_questions q
                        WHERE q.check_id = ch.id FOR JSON PATH), N'[]') AS questions__json
       FROM checks ch
       WHERE ch.is_active = 1
       ORDER BY CASE WHEN ch.code IS NULL THEN 1 ELSE 0 END, ch.code, ch.name`
    ),
    queryAll<ScopeGraph["checklists"][number]>(
      `SELECT t.id, t.name, (SELECT COUNT(*) FROM checklist_items i
                             WHERE i.template_id = t.id AND i.is_active = 1) AS question_count
       FROM checklist_templates t WHERE t.is_active = 1 ORDER BY t.name, t.id`
    ),
    queryAll<{ sop_id: number; department_id: number }>(
      `SELECT sop_id, department_id FROM sop_departments
       UNION
       SELECT id, department_id FROM sops WHERE department_id IS NOT NULL`
    ),
  ]);
  return { domains, frameworks, controls, tests, checklists, sopDepartments };
}

export type ResolveScopeInput = {
  /** One SOP for Framework/Domain scoping; several for a Full SOP Audit
   *  that covers all of them at once (migration 055). */
  sopIds: number[];
  departmentId: number;
  scopeType: ScopeType;
  domainId?: number | null;
  frameworkId?: number | null;
  templateIds?: number[];
};

export type ResolvedScope = {
  frameworkIds: number[];
  controls: { id: number; code: string | null; name: string }[];
  tests: { id: number; code: string | null; name: string }[];
  templateIds: number[];
  questionCount: number;
};

/**
 * Resolve a scope selection down to the concrete rows an audit covers.
 *
 * The department filter is the reason this is not a plain "everything under
 * the SOP" walk: one SOP can span several departments (CC-SOP-003 has both
 * a Customer Care and a Complaints Operations branch) and each department
 * is audited separately. A domain/framework qualifies when its OWN
 * department matches, falling back to its parent domain's when the
 * framework doesn't carry one.
 *
 * Framework and Domain audits narrow to exactly one SOP — picking several
 * only makes sense as "audit everything", i.e. a Full SOP Audit run across
 * all of them at once (migration 055), so that's the only mode that
 * accepts more than one sopId.
 */
export async function resolveScope(
  input: ResolveScopeInput
): Promise<ResolvedScope> {
  const { sopIds, departmentId, scopeType, templateIds = [] } = input;

  if (sopIds.length === 0) {
    throw new Error("Pick at least one Policy / SOP.");
  }
  if (scopeType !== "full_sop" && sopIds.length > 1) {
    throw new Error(
      "Framework and Domain audits can only scope to a single Policy / SOP — " +
        "pick Full SOP Audit to cover several at once."
    );
  }

  const activeSops = await queryAll<{ id: number }>(
    `SELECT id FROM sops WHERE id = ANY($1::int[]) AND status = 'approved'`,
    [sopIds]
  );
  if (activeSops.length !== new Set(sopIds).size) {
    throw new Error("Choose approved SOPs for the audit.");
  }

  let frameworkRows: { id: number }[] = [];

  if (scopeType === "framework") {
    if (!input.frameworkId) {
      throw new Error("Pick a framework for a Framework Audit.");
    }
    // Verify the framework really sits under this SOP + department before
    // trusting the id that came off the form.
    frameworkRows = await queryAll<{ id: number }>(
      `SELECT f.id
       FROM frameworks f
       LEFT JOIN domains d ON d.id = f.domain_id
       WHERE f.id = $1
         AND f.is_active = 1
         AND (d.id IS NULL OR d.is_active = 1)
         AND EXISTS (SELECT 1 FROM sop_audit_frameworks l
                     WHERE l.framework_id = f.id AND l.sop_id = $2
                       AND ${inDepartmentSql("COALESCE(f.department_id, d.department_id)", "l.sop_id", "$3")})`,
      [input.frameworkId, sopIds[0], departmentId]
    );
    if (frameworkRows.length === 0) {
      throw new Error(
        "That framework doesn't belong to the selected policy and department."
      );
    }
  } else if (scopeType === "domain") {
    if (!input.domainId) {
      throw new Error("Pick a domain for a Domain Audit.");
    }
    frameworkRows = await queryAll<{ id: number }>(
      `SELECT f.id
       FROM frameworks f
       JOIN domains d ON d.id = f.domain_id
       WHERE d.id = $1
         AND f.is_active = 1
         AND d.is_active = 1
         AND EXISTS (SELECT 1 FROM sop_domains l
                     WHERE l.domain_id = d.id AND l.sop_id = $2
                       AND ${inDepartmentSql("d.department_id", "l.sop_id", "$3")})`,
      [input.domainId, sopIds[0], departmentId]
    );
  } else {
    // full_sop — every framework under every domain of ANY of the chosen
    // SOPs that belongs to the audited department. One SOP or several,
    // the same union query covers both.
    frameworkRows = await queryAll<{ id: number }>(
      `SELECT DISTINCT f.id
       FROM frameworks f
       LEFT JOIN domains d ON d.id = f.domain_id
       WHERE f.is_active = 1
         AND (d.id IS NULL OR d.is_active = 1)
         AND EXISTS (SELECT 1 FROM sop_audit_frameworks l
                     WHERE l.framework_id = f.id AND l.sop_id = ANY($1::int[])
                       AND ${inDepartmentSql("COALESCE(f.department_id, d.department_id)", "l.sop_id", "$2")})`,
      [sopIds, departmentId]
    );
  }

  const frameworkIds = frameworkRows.map((r) => r.id);
  if (frameworkIds.length === 0) {
    return {
      frameworkIds: [],
      controls: [],
      tests: [],
      templateIds: [],
      questionCount: 0,
    };
  }

  const controls = await queryAll<{
    id: number;
    code: string | null;
    name: string;
  }>(
    `SELECT id, code, name FROM controls
     WHERE is_active = 1 AND framework_id = ANY($1::int[])
     ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, name`,
    [frameworkIds]
  );
  if (controls.length === 0) {
    return { frameworkIds, controls: [], tests: [], templateIds: [], questionCount: 0 };
  }

  const controlIds = controls.map((c) => c.id);
  const tests = await queryAll<{
    id: number;
    code: string | null;
    name: string;
    control_id: number;
  }>(
    `SELECT ch.id, ch.code, ch.name, ch.control_id FROM checks ch
     WHERE ch.is_active = 1 AND ch.control_id = ANY($1::int[])
       AND ($3 = 0 OR EXISTS (
         SELECT 1 FROM audit_test_questions q
         WHERE q.check_id = ch.id AND q.template_id = ANY($2::int[])
       ))
     ORDER BY CASE WHEN ch.code IS NULL THEN 1 ELSE 0 END, ch.code, ch.name`,
    [controlIds, templateIds, templateIds.length]
  );
  if (tests.length === 0) {
    return { frameworkIds, controls, tests: [], templateIds: [], questionCount: 0 };
  }

  const testIds = tests.map((t) => t.id);
  const items = await queryAll<{ template_id: number; question_count: number }>(
    `SELECT q.template_id, COUNT(DISTINCT q.checklist_item_id) AS question_count
     FROM audit_test_questions q
     WHERE q.check_id = ANY($1::int[])
     GROUP BY q.template_id`,
    [testIds]
  );

  const chosen = templateIds.length
    ? await queryAll<{ template_id: number; question_count: number }>(
        `SELECT i.template_id, COUNT(*) AS question_count FROM checklist_items i
         JOIN checklist_templates t ON t.id = i.template_id AND t.is_active = 1
         WHERE i.template_id = ANY($1::int[]) AND i.is_active = 1 GROUP BY i.template_id`, [templateIds]
      )
    : null;
  return {
    frameworkIds,
    controls: templateIds.length
      ? controls.filter((control) => tests.some((test) => test.control_id === control.id))
      : controls,
    tests,
    templateIds: items.map((i) => i.template_id).filter((id) => !templateIds.length || templateIds.includes(id)),
    questionCount: (chosen ?? items).reduce((sum, i) => sum + i.question_count, 0),
  };
}
