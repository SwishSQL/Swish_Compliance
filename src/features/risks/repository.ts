import "server-only";
import { execute, queryAll, queryOne } from "@/lib/db";
import {
  DEFAULT_RISK_CONFIG,
  OPEN_TREATMENT_STATUSES,
  type AssessmentSource,
  type AssessmentStatus,
  type IndicatorDirection,
  type RegisterFilters,
  type RiskActor,
  type RiskConfig,
  type RiskStatus,
  type TreatmentStatus,
  type TreatmentType,
} from "./rules";
import { openCapaSql } from "@/features/reports/metrics";

/* ─── Types ──────────────────────────────────────────────────────── */

export type RiskRow = {
  id: number;
  code: string | null;
  title: string;
  category: string;
  department_id: number | null;
  department_name: string | null;
  owner_id: number | null;
  owner_name: string | null;
  scope: string | null;
  business_process: string | null;
  cause: string | null;
  event_description: string | null;
  consequence: string | null;
  status: RiskStatus;
  inherent_likelihood: number;
  inherent_impact: number;
  target_likelihood: number;
  target_impact: number;
  residual_likelihood: number | null;
  residual_impact: number | null;
  residual_assessment_id: number | null;
  residual_approved_at: string | null;
  next_review_date: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  open_treatments: number;
  open_review_id: number | null;
  open_review_status: AssessmentStatus | null;
};

export type AssessmentRow = {
  id: number;
  risk_id: number;
  kind: "initial" | "reassessment";
  likelihood: number | null;
  impact: number | null;
  rationale: string | null;
  evidence_note: string | null;
  status: AssessmentStatus;
  source: AssessmentSource;
  source_ref: string | null;
  source_href: string | null;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  submitted_by: number | null;
  submitted_by_name: string | null;
  submitted_at: string | null;
  decided_by: number | null;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
};

export type TreatmentRow = {
  id: number;
  risk_id: number;
  risk_code: string | null;
  risk_title: string;
  code: string | null;
  title: string;
  treatment_type: TreatmentType;
  owner_id: number | null;
  owner_name: string | null;
  department_id: number | null;
  department_name: string | null;
  due_date: string | null;
  expected_outcome: string | null;
  evidence_required: string | null;
  plan_detail: string | null;
  transfer_party: string | null;
  status: TreatmentStatus;
  decision_note: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  progress_note: string | null;
  submitted_by: number | null;
  submitted_at: string | null;
  verification_note: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  created_by: number | null;
  proposed_by: number | null;
  created_at: string;
};

export type RiskControlRow = {
  control_id: number;
  code: string | null;
  name: string;
  health_status: string;
  note: string | null;
  sops: { id: number; title: string }[];
  last_audit_id: number | null;
  last_audit_date: string | null;
  last_audit_failed: number | null;
  last_audit_questions: number | null;
  last_audit_files: number | null;
};

export type RiskSopRow = {
  id: number;
  code: string | null;
  title: string;
  status: string;
  direct: boolean;
  via_controls: string | null;
};

export type RiskCapaRow = {
  capa_id: number;
  code: string | null;
  title: string;
  status: string;
  severity: string | null;
  due_date: string | null;
  assignee_name: string | null;
  source_audit_id: number | null;
  treatment_id: number | null;
  treatment_code: string | null;
};

export type IndicatorRow = {
  id: number;
  risk_id: number;
  risk_code: string | null;
  risk_title: string;
  code: string | null;
  indicator_type: "KRI" | "KCI";
  name: string;
  definition: string | null;
  control_id: number | null;
  control_name: string | null;
  owner_id: number | null;
  owner_name: string | null;
  frequency: string;
  unit: string | null;
  direction: IndicatorDirection;
  threshold: number;
  is_active: boolean;
  last_value: number | null;
  last_observed_on: string | null;
  last_breach: boolean | null;
  observations: number;
};

export type ObservationRow = {
  id: number;
  indicator_id: number;
  observed_on: string;
  value: number;
  threshold_at: number;
  is_breach: boolean;
  note: string | null;
  recorded_by_name: string | null;
  created_at: string;
};

export type IncidentRow = {
  id: number;
  code: string | null;
  title: string;
  occurred_on: string;
  department_id: number | null;
  department_name: string | null;
  severity: string;
  impact: string | null;
  description: string | null;
  status: string;
  capa_id: number | null;
  capa_code: string | null;
  capa_status: string | null;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  risks: { id: number; code: string | null; title: string }[];
};

export type HistoryRow = {
  id: number;
  action: string;
  summary: string;
  details: Record<string, unknown> | null;
  user_name: string | null;
  created_at: string;
};

export type RiskFileRow = {
  id: number;
  risk_id: number;
  entity_type: string;
  entity_id: number;
  file_name: string;
  file_mime: string | null;
  file_size: number | null;
  uploaded_by_name: string | null;
  uploaded_at: string;
};

/* ─── Config ─────────────────────────────────────────────────────── */

export async function getRiskConfig(): Promise<RiskConfig> {
  const row = await queryOne<{
    scale: number;
    moderate_min: number;
    high_min: number;
    critical_min: number;
    tolerance_max: number;
    likelihood_labels: string[] | null;
    impact_labels: string[] | null;
    review_months: number;
  }>(
    `SELECT scale, moderate_min, high_min, critical_min, tolerance_max,
            likelihood_labels AS likelihood_labels__json,
            impact_labels AS impact_labels__json, review_months
     FROM risk_config WHERE id = 1`
  );
  if (!row) return DEFAULT_RISK_CONFIG;
  const labels = (xs: string[] | null, fallback: string[]) =>
    Array.from({ length: row.scale }, (_, i) => xs?.[i] ?? fallback[i] ?? String(i + 1));
  return {
    scale: row.scale,
    moderateMin: row.moderate_min,
    highMin: row.high_min,
    criticalMin: row.critical_min,
    toleranceMax: row.tolerance_max,
    likelihoodLabels: labels(row.likelihood_labels, DEFAULT_RISK_CONFIG.likelihoodLabels),
    impactLabels: labels(row.impact_labels, DEFAULT_RISK_CONFIG.impactLabels),
    reviewMonths: row.review_months,
  };
}

export async function saveRiskConfig(c: RiskConfig, userId: number): Promise<void> {
  await execute(
    `UPDATE risk_config SET
       scale = $1, moderate_min = $2, high_min = $3, critical_min = $4,
       tolerance_max = $5, likelihood_labels = $6, impact_labels = $7,
       review_months = $8, updated_by = $9, updated_at = SYSUTCDATETIME()
     WHERE id = 1`,
    [
      c.scale,
      c.moderateMin,
      c.highMin,
      c.criticalMin,
      c.toleranceMax,
      JSON.stringify(c.likelihoodLabels),
      JSON.stringify(c.impactLabels),
      c.reviewMonths,
      userId,
    ]
  );
}

/* ─── Visibility ─────────────────────────────────────────────────── */

/**
 * SQL condition: the viewer may see risk `alias` (same rule as
 * canViewRisk). Appends its parameters to `params`.
 */
export function riskVisibleSql(alias: string, viewer: RiskActor, params: unknown[]): string {
  if (viewer.fullScope && viewer.permissions.has("risk.view")) return "1 = 1";
  params.push(viewer.id);
  const u = `$${params.length}`;
  const parts = [
    `${alias}.owner_id = ${u}`,
    `${alias}.created_by = ${u}`,
    `EXISTS (SELECT 1 FROM risk_treatments vt WHERE vt.risk_id = ${alias}.id AND vt.owner_id = ${u})`,
    `EXISTS (SELECT 1 FROM risk_indicators vi WHERE vi.risk_id = ${alias}.id AND vi.owner_id = ${u})`,
  ];
  if (viewer.permissions.has("risk.view") && viewer.departmentIds.length > 0) {
    params.push(JSON.stringify(viewer.departmentIds));
    parts.push(`${alias}.department_id IN (SELECT CAST(value AS INT) FROM OPENJSON($${params.length}))`);
  }
  return `(${parts.join(" OR ")})`;
}

/* ─── Risks ──────────────────────────────────────────────────────── */

const RISK_SELECT = `
  SELECT r.id, r.code, r.title, r.category, r.department_id, d.name AS department_name,
         r.owner_id, o.display_name AS owner_name, r.scope, r.business_process,
         r.cause, r.event_description, r.consequence, r.status,
         r.inherent_likelihood, r.inherent_impact, r.target_likelihood, r.target_impact,
         r.residual_likelihood, r.residual_impact, r.residual_assessment_id,
         r.residual_approved_at,
         CONVERT(NVARCHAR(10), r.next_review_date, 23) AS next_review_date,
         r.created_by, r.created_at, r.updated_at,
         (SELECT COUNT(*) FROM risk_treatments t
          WHERE t.risk_id = r.id AND t.status IN (${OPEN_TREATMENT_STATUSES.map((s) => `'${s}'`).join(",")})) AS open_treatments,
         ob.id AS open_review_id, ob.status AS open_review_status
  FROM risks r
  LEFT JOIN departments d ON d.id = r.department_id
  LEFT JOIN users o ON o.id = r.owner_id
  OUTER APPLY (
    SELECT TOP 1 a.id, a.status FROM risk_assessments a
    WHERE a.risk_id = r.id AND a.status IN ('draft','pending','returned')
    ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'returned' THEN 1 ELSE 2 END, a.id DESC
  ) ob`;

export async function listRisks(viewer: RiskActor, f: Partial<RegisterFilters> = {}): Promise<RiskRow[]> {
  const params: unknown[] = [];
  const where = [riskVisibleSql("r", viewer, params)];
  if (f.department) {
    params.push(f.department);
    where.push(`r.department_id = $${params.length}`);
  }
  if (f.owner) {
    params.push(f.owner);
    where.push(`r.owner_id = $${params.length}`);
  }
  if (f.category) {
    params.push(f.category);
    where.push(`r.category = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`r.status = $${params.length}`);
  }
  if (f.q) {
    params.push(`%${f.q.replace(/[%_[]/g, "[$&]")}%`);
    const p = `$${params.length}`;
    where.push(`(r.title LIKE ${p} OR r.code LIKE ${p} OR r.scope LIKE ${p} OR r.business_process LIKE ${p})`);
  }
  return queryAll<RiskRow>(
    `${RISK_SELECT}
     WHERE ${where.join(" AND ")}
     ORDER BY r.id DESC`,
    params
  );
}

export async function getRisk(id: number): Promise<RiskRow | undefined> {
  return queryOne<RiskRow>(`${RISK_SELECT} WHERE r.id = $1`, [id]);
}

/** The user owns a treatment or an indicator of this risk (and may view it). */
export async function ownsTreatmentOf(riskId: number, userId: number): Promise<boolean> {
  const row = await queryOne<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM risk_treatments WHERE risk_id = $1 AND owner_id = $2)
          + (SELECT COUNT(*) FROM risk_indicators WHERE risk_id = $1 AND owner_id = $2) AS n`,
    [riskId, userId]
  );
  return (row?.n ?? 0) > 0;
}

export async function createRisk(input: {
  title: string;
  category: string;
  department_id: number | null;
  owner_id: number | null;
  scope: string | null;
  business_process: string | null;
  cause: string | null;
  event_description: string | null;
  consequence: string | null;
  inherent_likelihood: number;
  inherent_impact: number;
  target_likelihood: number;
  target_impact: number;
  created_by: number;
}): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO risks
       (title, category, department_id, owner_id, scope, business_process, cause,
        event_description, consequence, status,
        inherent_likelihood, inherent_impact, target_likelihood, target_impact, created_by)
     OUTPUT INSERTED.id
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, N'draft', $10, $11, $12, $13, $14)`,
    [
      input.title,
      input.category,
      input.department_id,
      input.owner_id,
      input.scope,
      input.business_process,
      input.cause,
      input.event_description,
      input.consequence,
      input.inherent_likelihood,
      input.inherent_impact,
      input.target_likelihood,
      input.target_impact,
      input.created_by,
    ]
  );
  const id = row!.id;
  await execute(
    `UPDATE risks SET code = CONCAT(N'RSK-', FORMAT(id, N'000')) WHERE id = $1 AND code IS NULL`,
    [id]
  );
  return id;
}

export async function updateRiskContext(
  id: number,
  input: {
    title: string;
    category: string;
    department_id: number | null;
    owner_id: number | null;
    scope: string | null;
    business_process: string | null;
    cause: string | null;
    event_description: string | null;
    consequence: string | null;
    target_likelihood: number;
    target_impact: number;
    next_review_date: string | null;
  }
): Promise<void> {
  await execute(
    `UPDATE risks SET
       title = $2, category = $3, department_id = $4, owner_id = $5, scope = $6,
       business_process = $7, cause = $8, event_description = $9, consequence = $10,
       target_likelihood = $11, target_impact = $12,
       next_review_date = CAST($13 AS DATE), updated_at = SYSUTCDATETIME()
     WHERE id = $1`,
    [
      id,
      input.title,
      input.category,
      input.department_id,
      input.owner_id,
      input.scope,
      input.business_process,
      input.cause,
      input.event_description,
      input.consequence,
      input.target_likelihood,
      input.target_impact,
      input.next_review_date,
    ]
  );
}

export async function setRiskStatus(id: number, status: RiskStatus): Promise<void> {
  await execute(`UPDATE risks SET status = $2, updated_at = SYSUTCDATETIME() WHERE id = $1`, [id, status]);
}

/* ─── History ────────────────────────────────────────────────────── */

export async function addHistory(
  riskId: number,
  action: string,
  summary: string,
  details: Record<string, unknown> | null,
  user: { id: number; displayName: string } | null
): Promise<void> {
  await execute(
    `INSERT INTO risk_history (risk_id, action, summary, details, user_id, user_name)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      riskId,
      action,
      summary.slice(0, 1000),
      details ? JSON.stringify(details) : null,
      user?.id ?? null,
      user?.displayName ?? "System",
    ]
  );
}

export async function listHistory(riskId: number): Promise<HistoryRow[]> {
  return queryAll<HistoryRow>(
    `SELECT TOP 500 id, action, summary, details AS details__json, user_name, created_at
     FROM risk_history WHERE risk_id = $1 ORDER BY created_at DESC, id DESC`,
    [riskId]
  );
}

/* ─── Assessments ────────────────────────────────────────────────── */

const ASSESSMENT_SELECT = `
  SELECT a.id, a.risk_id, a.kind, a.likelihood, a.impact, a.rationale, a.evidence_note,
         a.status, a.source, a.source_ref, a.source_href,
         a.created_by, uc.display_name AS created_by_name, a.created_at,
         a.submitted_by, us.display_name AS submitted_by_name, a.submitted_at,
         a.decided_by, ud.display_name AS decided_by_name, a.decided_at, a.decision_note
  FROM risk_assessments a
  LEFT JOIN users uc ON uc.id = a.created_by
  LEFT JOIN users us ON us.id = a.submitted_by
  LEFT JOIN users ud ON ud.id = a.decided_by`;

export async function listAssessments(riskId: number): Promise<AssessmentRow[]> {
  return queryAll<AssessmentRow>(`${ASSESSMENT_SELECT} WHERE a.risk_id = $1 ORDER BY a.id DESC`, [riskId]);
}

export async function getAssessment(id: number): Promise<AssessmentRow | undefined> {
  return queryOne<AssessmentRow>(`${ASSESSMENT_SELECT} WHERE a.id = $1`, [id]);
}

/** The one open (draft / returned / pending) assessment of a risk, if any. */
export async function getOpenAssessment(riskId: number): Promise<AssessmentRow | undefined> {
  return queryOne<AssessmentRow>(
    `${ASSESSMENT_SELECT}
     WHERE a.risk_id = $1 AND a.status IN ('draft','returned','pending')
     ORDER BY a.id DESC`,
    [riskId]
  );
}

export async function insertAssessment(input: {
  risk_id: number;
  kind: "initial" | "reassessment";
  likelihood: number | null;
  impact: number | null;
  rationale: string | null;
  evidence_note: string | null;
  status: AssessmentStatus;
  source: AssessmentSource;
  source_ref?: string | null;
  source_href?: string | null;
  created_by: number | null;
}): Promise<number> {
  const submitted = input.status === "pending";
  const row = await queryOne<{ id: number }>(
    `INSERT INTO risk_assessments
       (risk_id, kind, likelihood, impact, rationale, evidence_note, status, source,
        source_ref, source_href, created_by, submitted_by, submitted_at)
     OUTPUT INSERTED.id
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
             CASE WHEN $12 = 1 THEN $11 END,
             CASE WHEN $12 = 1 THEN SYSUTCDATETIME() END)`,
    [
      input.risk_id,
      input.kind,
      input.likelihood,
      input.impact,
      input.rationale,
      input.evidence_note,
      input.status,
      input.source,
      input.source_ref ?? null,
      input.source_href ?? null,
      input.created_by,
      submitted,
    ]
  );
  return row!.id;
}

export async function updateAssessmentProposal(
  id: number,
  input: {
    likelihood: number;
    impact: number;
    rationale: string;
    evidence_note: string | null;
    submit: boolean;
    user_id: number;
  }
): Promise<void> {
  await execute(
    `UPDATE risk_assessments SET
       likelihood = $2, impact = $3, rationale = $4, evidence_note = $5,
       status = CASE WHEN $6 = 1 THEN N'pending' ELSE N'draft' END,
       submitted_by = CASE WHEN $6 = 1 THEN $7 ELSE submitted_by END,
       submitted_at = CASE WHEN $6 = 1 THEN SYSUTCDATETIME() ELSE submitted_at END,
       decided_by = NULL, decided_at = NULL
     WHERE id = $1 AND status IN ('draft','returned')`,
    [id, input.likelihood, input.impact, input.rationale, input.evidence_note, input.submit, input.user_id]
  );
}

/**
 * Approve: the assessment becomes the risk's official residual score.
 * Earlier approved assessments are left exactly as they were.
 */
export async function approveAssessment(input: {
  assessment_id: number;
  risk_id: number;
  likelihood: number;
  impact: number;
  decided_by: number;
  decision_note: string | null;
  next_review_date: string;
}): Promise<void> {
  await execute(
    // One transaction: the assessment and the official score move together.
    `SET XACT_ABORT ON;
     BEGIN TRAN;
     UPDATE risk_assessments SET status = N'approved', decided_by = $2,
       decided_at = SYSUTCDATETIME(), decision_note = $3
     WHERE id = $1 AND status = N'pending';
     IF @@ROWCOUNT <> 1 THROW 51011, N'This assessment is no longer awaiting approval.', 1;
     UPDATE risks SET
       residual_likelihood = $5, residual_impact = $6, residual_assessment_id = $1,
       residual_approved_at = SYSUTCDATETIME(),
       status = CASE WHEN status = N'draft' THEN N'active' ELSE status END,
       next_review_date = CAST($7 AS DATE), updated_at = SYSUTCDATETIME()
     WHERE id = $4;
     COMMIT;`,
    [
      input.assessment_id,
      input.decided_by,
      input.decision_note,
      input.risk_id,
      input.likelihood,
      input.impact,
      input.next_review_date,
    ]
  );
}

export async function returnAssessment(id: number, by: number, note: string): Promise<void> {
  await execute(
    `UPDATE risk_assessments SET status = N'returned', decided_by = $2,
       decided_at = SYSUTCDATETIME(), decision_note = $3
     WHERE id = $1 AND status = N'pending'`,
    [id, by, note]
  );
}

/* ─── Controls & SOPs ────────────────────────────────────────────── */

export async function listRiskControls(riskId: number): Promise<RiskControlRow[]> {
  return queryAll<RiskControlRow>(
    `SELECT c.id AS control_id, c.code, c.name, c.health_status, rc.note,
            COALESCE('[' + (
              SELECT STRING_AGG(CONCAT('{"id":', s.id, ',"title":"', STRING_ESCAPE(s.title, 'json'), '"}'), ',')
              FROM (SELECT DISTINCT sx.id, sx.title FROM sops sx
                    WHERE sx.id IN (SELECT cl.entity_id FROM control_links cl
                                    WHERE cl.control_id = c.id AND cl.entity_type = 'sop')
                       OR EXISTS (SELECT 1 FROM sop_framework_membership sm WHERE sm.framework_id = f.id AND sm.sop_id = sx.id)) s
            ) + ']', '[]') AS sops__json,
            la.audit_id AS last_audit_id,
            CONVERT(NVARCHAR(10), la.audit_date, 23) AS last_audit_date,
            la.failed AS last_audit_failed, la.questions AS last_audit_questions,
            la.files AS last_audit_files
     FROM risk_controls rc
     JOIN controls c ON c.id = rc.control_id
     LEFT JOIN frameworks f ON f.id = c.framework_id
     LEFT JOIN domains dm ON dm.id = f.domain_id
     OUTER APPLY (
       SELECT TOP 1 a.id AS audit_id, a.audit_date,
              (SELECT COUNT(DISTINCT r.item_id) FROM audit_responses r
               JOIN audit_tests at2 ON at2.audit_id = a.id
               JOIN audit_question_scope cci ON cci.audit_id = at2.audit_id AND cci.check_id = at2.check_id AND cci.checklist_item_id = r.item_id
               JOIN checks ch2 ON ch2.id = at2.check_id AND ch2.control_id = c.id
               WHERE r.audit_id = a.id AND (COALESCE(r.yes_count, r.yes_percent) IS NOT NULL)) AS questions,
              (SELECT COUNT(DISTINCT r.item_id) FROM audit_responses r
               JOIN audit_tests at2 ON at2.audit_id = a.id
               JOIN audit_question_scope cci ON cci.audit_id = at2.audit_id AND cci.check_id = at2.check_id AND cci.checklist_item_id = r.item_id
               JOIN checks ch2 ON ch2.id = at2.check_id AND ch2.control_id = c.id
               WHERE r.audit_id = a.id
                 AND (COALESCE(r.yes_count, r.yes_percent) + COALESCE(r.no_count, r.no_percent)) > 0
                 AND COALESCE(r.yes_count, r.yes_percent) * 100
                     < 90 * (COALESCE(r.yes_count, r.yes_percent) + COALESCE(r.no_count, r.no_percent))) AS failed,
              (SELECT COUNT(*) FROM audit_attachments x WHERE x.audit_id = a.id) AS files
       FROM audits a
       WHERE a.status IN ('submitted','closed')
         AND EXISTS (SELECT 1 FROM audit_tests at JOIN checks ch ON ch.id = at.check_id
                     WHERE at.audit_id = a.id AND ch.control_id = c.id)
       ORDER BY a.submitted_at DESC, a.id DESC
     ) la
     WHERE rc.risk_id = $1
     ORDER BY CASE WHEN c.code IS NULL THEN 1 ELSE 0 END, c.code, c.name`,
    [riskId]
  );
}

/** Direct SOP links, plus SOPs inherited through the linked controls. */
export async function listRiskSops(riskId: number): Promise<RiskSopRow[]> {
  return queryAll<RiskSopRow>(
    `WITH inherited AS (
       SELECT DISTINCT s.id AS sop_id, c.id AS control_id, COALESCE(c.code, c.name) AS control_label
       FROM risk_controls rc
       JOIN controls c ON c.id = rc.control_id
       LEFT JOIN frameworks f ON f.id = c.framework_id
       LEFT JOIN domains dm ON dm.id = f.domain_id
       JOIN sops s ON s.id IN (SELECT cl.entity_id FROM control_links cl
                               WHERE cl.control_id = c.id AND cl.entity_type = 'sop')
                   OR EXISTS (SELECT 1 FROM sop_framework_membership sm WHERE sm.framework_id = f.id AND sm.sop_id = s.id)
       WHERE rc.risk_id = $1
     ),
     ids AS (
       SELECT sop_id FROM risk_sops WHERE risk_id = $1
       UNION SELECT sop_id FROM inherited
     )
     SELECT s.id, s.code, s.title, s.status,
            CAST(CASE WHEN EXISTS (SELECT 1 FROM risk_sops x WHERE x.risk_id = $1 AND x.sop_id = s.id)
                      THEN 1 ELSE 0 END AS BIT) AS direct,
            (SELECT STRING_AGG(i.control_label, ', ') FROM inherited i WHERE i.sop_id = s.id) AS via_controls
     FROM ids JOIN sops s ON s.id = ids.sop_id
     ORDER BY s.code, s.title`,
    [riskId]
  );
}

export async function linkControl(riskId: number, controlId: number, note: string | null, by: number): Promise<boolean> {
  const row = await queryOne<{ n: number }>(
    `IF NOT EXISTS (SELECT 1 FROM risk_controls WHERE risk_id = $1 AND control_id = $2)
     BEGIN
       INSERT INTO risk_controls (risk_id, control_id, note, created_by) VALUES ($1, $2, $3, $4);
       SELECT 1 AS n;
     END
     ELSE SELECT 0 AS n;`,
    [riskId, controlId, note, by]
  );
  return (row?.n ?? 0) === 1;
}

export async function unlinkControl(riskId: number, controlId: number): Promise<void> {
  await execute(`DELETE FROM risk_controls WHERE risk_id = $1 AND control_id = $2`, [riskId, controlId]);
}

export async function linkSop(riskId: number, sopId: number, by: number): Promise<boolean> {
  const row = await queryOne<{ n: number }>(
    `IF NOT EXISTS (SELECT 1 FROM risk_sops WHERE risk_id = $1 AND sop_id = $2)
     BEGIN
       INSERT INTO risk_sops (risk_id, sop_id, created_by) VALUES ($1, $2, $3);
       SELECT 1 AS n;
     END
     ELSE SELECT 0 AS n;`,
    [riskId, sopId, by]
  );
  return (row?.n ?? 0) === 1;
}

export async function unlinkSop(riskId: number, sopId: number): Promise<void> {
  await execute(`DELETE FROM risk_sops WHERE risk_id = $1 AND sop_id = $2`, [riskId, sopId]);
}

/** Risks a control supports — for the control and SOP pages. */
export async function listRisksForControl(controlId: number, viewer: RiskActor): Promise<RiskRow[]> {
  const params: unknown[] = [controlId];
  const vis = riskVisibleSql("r", viewer, params);
  return queryAll<RiskRow>(
    `${RISK_SELECT}
     WHERE r.id IN (SELECT risk_id FROM risk_controls WHERE control_id = $1) AND ${vis}
     ORDER BY r.id DESC`,
    params
  );
}

/** Risks linked to an SOP directly or through its controls. */
export async function listRisksForSop(sopId: number, viewer: RiskActor): Promise<RiskRow[]> {
  const params: unknown[] = [sopId];
  const vis = riskVisibleSql("r", viewer, params);
  return queryAll<RiskRow>(
    `${RISK_SELECT}
     WHERE (r.id IN (SELECT risk_id FROM risk_sops WHERE sop_id = $1)
            OR r.id IN (
              SELECT rc.risk_id FROM risk_controls rc
              JOIN controls c ON c.id = rc.control_id
              LEFT JOIN frameworks f ON f.id = c.framework_id
              LEFT JOIN domains dm ON dm.id = f.domain_id
              WHERE EXISTS (SELECT 1 FROM sop_framework_membership sm WHERE sm.framework_id = f.id AND sm.sop_id = $1)
                 OR EXISTS (SELECT 1 FROM control_links cl
                            WHERE cl.control_id = c.id AND cl.entity_type = 'sop' AND cl.entity_id = $1)))
       AND ${vis}
     ORDER BY r.id DESC`,
    params
  );
}

/** Risks whose linked controls a CAPA belongs to, or that link the CAPA. */
export async function listRisksForCapa(capaId: number, viewer: RiskActor): Promise<RiskRow[]> {
  const params: unknown[] = [capaId];
  const vis = riskVisibleSql("r", viewer, params);
  return queryAll<RiskRow>(
    `${RISK_SELECT}
     WHERE r.id IN (SELECT risk_id FROM risk_capas WHERE capa_id = $1) AND ${vis}
     ORDER BY r.id DESC`,
    params
  );
}

/* ─── Treatments ─────────────────────────────────────────────────── */

const TREATMENT_SELECT = `
  SELECT t.id, t.risk_id, r.code AS risk_code, r.title AS risk_title, t.code, t.title,
         t.treatment_type, t.owner_id, o.display_name AS owner_name,
         t.department_id, d.name AS department_name,
         CONVERT(NVARCHAR(10), t.due_date, 23) AS due_date,
         t.expected_outcome, t.evidence_required, t.plan_detail, t.transfer_party, t.status,
         t.decision_note, ud.display_name AS decided_by_name, t.decided_at,
         t.progress_note, t.submitted_by, t.submitted_at,
         t.verification_note, uv.display_name AS verified_by_name, t.verified_at,
         t.created_by, t.proposed_by, t.created_at
  FROM risk_treatments t
  JOIN risks r ON r.id = t.risk_id
  LEFT JOIN users o ON o.id = t.owner_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN users ud ON ud.id = t.decided_by
  LEFT JOIN users uv ON uv.id = t.verified_by`;

export async function listTreatments(riskId: number): Promise<TreatmentRow[]> {
  return queryAll<TreatmentRow>(`${TREATMENT_SELECT} WHERE t.risk_id = $1 ORDER BY t.id DESC`, [riskId]);
}

export async function getTreatment(id: number): Promise<TreatmentRow | undefined> {
  return queryOne<TreatmentRow>(`${TREATMENT_SELECT} WHERE t.id = $1`, [id]);
}

/** Every open treatment the viewer may see (Roadmap, Reviews, My Work). */
export async function listOpenTreatments(viewer: RiskActor, ownerId?: number): Promise<TreatmentRow[]> {
  const params: unknown[] = [];
  const vis = riskVisibleSql("r", viewer, params);
  let mine = "";
  if (ownerId) {
    params.push(ownerId);
    mine = ` AND t.owner_id = $${params.length}`;
  }
  return queryAll<TreatmentRow>(
    `${TREATMENT_SELECT}
     WHERE t.status IN (${OPEN_TREATMENT_STATUSES.map((s) => `'${s}'`).join(",")}) AND ${vis}${mine}
     ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date, t.id`,
    params
  );
}

export async function createTreatment(input: {
  risk_id: number;
  title: string;
  treatment_type: TreatmentType;
  owner_id: number | null;
  department_id: number | null;
  due_date: string | null;
  expected_outcome: string | null;
  evidence_required: string | null;
  plan_detail: string | null;
  transfer_party: string | null;
  created_by: number;
}): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO risk_treatments
       (risk_id, title, treatment_type, owner_id, department_id, due_date, expected_outcome,
        evidence_required, plan_detail, transfer_party, status, created_by, proposed_by)
     OUTPUT INSERTED.id
     VALUES ($1, $2, $3, $4, $5, CAST($6 AS DATE), $7, $8, $9, $10, N'proposed', $11, $11)`,
    [
      input.risk_id,
      input.title,
      input.treatment_type,
      input.owner_id,
      input.department_id,
      input.due_date,
      input.expected_outcome,
      input.evidence_required,
      input.plan_detail,
      input.transfer_party,
      input.created_by,
    ]
  );
  const id = row!.id;
  await execute(
    `UPDATE risk_treatments SET code = CONCAT(N'TRT-', FORMAT(id, N'000')) WHERE id = $1 AND code IS NULL`,
    [id]
  );
  return id;
}

export async function updateTreatmentPlan(
  id: number,
  by: number,
  input: {
    title: string;
    owner_id: number | null;
    due_date: string | null;
    expected_outcome: string | null;
    evidence_required: string | null;
    plan_detail: string | null;
    transfer_party: string | null;
  }
): Promise<void> {
  await execute(
    `UPDATE risk_treatments SET title = $2, owner_id = $3, due_date = CAST($4 AS DATE),
       expected_outcome = $5, evidence_required = $6, plan_detail = $7, transfer_party = $8,
       status = CASE WHEN status = N'returned' THEN N'proposed' ELSE status END,
       proposed_by = $9, updated_at = SYSUTCDATETIME()
     WHERE id = $1`,
    [
      id,
      input.title,
      input.owner_id,
      input.due_date,
      input.expected_outcome,
      input.evidence_required,
      input.plan_detail,
      input.transfer_party,
      by,
    ]
  );
}

export async function setTreatmentStatus(
  id: number,
  from: TreatmentStatus,
  to: TreatmentStatus,
  by: number,
  note: string | null
): Promise<boolean> {
  const row = await queryOne<{ n: number }>(
    `UPDATE risk_treatments SET
       status = $3,
       decision_note = CASE WHEN $3 IN ('approved','accepted','returned') THEN $5 ELSE decision_note END,
       decided_by    = CASE WHEN $3 IN ('approved','accepted','returned') THEN $4 ELSE decided_by END,
       decided_at    = CASE WHEN $3 IN ('approved','accepted','returned') THEN SYSUTCDATETIME() ELSE decided_at END,
       progress_note = CASE WHEN $3 = 'pending_verification' THEN $5 ELSE progress_note END,
       submitted_by  = CASE WHEN $3 = 'pending_verification' THEN $4 ELSE submitted_by END,
       submitted_at  = CASE WHEN $3 = 'pending_verification' THEN SYSUTCDATETIME() ELSE submitted_at END,
       verification_note = CASE WHEN $3 = 'verified' OR ($2 = 'pending_verification' AND $3 = 'in_progress')
                                THEN $5 ELSE verification_note END,
       verified_by   = CASE WHEN $3 = 'verified' THEN $4 ELSE verified_by END,
       verified_at   = CASE WHEN $3 = 'verified' THEN SYSUTCDATETIME() ELSE verified_at END,
       updated_at = SYSUTCDATETIME()
     OUTPUT 1 AS n
     WHERE id = $1 AND status = $2`,
    [id, from, to, by, note]
  );
  return (row?.n ?? 0) === 1;
}

/* ─── CAPAs ──────────────────────────────────────────────────────── */

export async function listRiskCapas(riskId: number): Promise<RiskCapaRow[]> {
  return queryAll<RiskCapaRow>(
    `SELECT ca.id AS capa_id, ca.code, ca.title, ca.status, ca.severity,
            CONVERT(NVARCHAR(10), ca.due_date, 23) AS due_date,
            u.display_name AS assignee_name, ca.source_audit_id,
            rcp.treatment_id, t.code AS treatment_code
     FROM risk_capas rcp
     JOIN corrective_actions ca ON ca.id = rcp.capa_id
     LEFT JOIN users u ON u.id = ca.assigned_to
     LEFT JOIN risk_treatments t ON t.id = rcp.treatment_id
     WHERE rcp.risk_id = $1
     ORDER BY CASE WHEN ${openCapaSql("ca")} THEN 0 ELSE 1 END, ca.due_date, ca.id`,
    [riskId]
  );
}

export async function linkCapa(riskId: number, capaId: number, treatmentId: number | null, by: number): Promise<boolean> {
  const row = await queryOne<{ n: number }>(
    `IF NOT EXISTS (SELECT 1 FROM risk_capas WHERE risk_id = $1 AND capa_id = $2)
     BEGIN
       INSERT INTO risk_capas (risk_id, capa_id, treatment_id, created_by) VALUES ($1, $2, $3, $4);
       SELECT 1 AS n;
     END
     ELSE SELECT 0 AS n;`,
    [riskId, capaId, treatmentId, by]
  );
  return (row?.n ?? 0) === 1;
}

export async function unlinkCapa(riskId: number, capaId: number): Promise<void> {
  await execute(`DELETE FROM risk_capas WHERE risk_id = $1 AND capa_id = $2`, [riskId, capaId]);
}

/** CAPAs that may be linked: open ones on the risk's controls first. */
export async function listLinkableCapas(riskId: number, viewer: RiskActor): Promise<{ id: number; label: string }[]> {
  // Same visibility as the CAPA pages (canViewCapa): organisation-wide,
  // own CAPAs, or capa.monitor within the viewer's departments.
  const params: unknown[] = [riskId];
  let vis = "1 = 1";
  if (!viewer.fullScope) {
    params.push(viewer.id);
    const u = `$${params.length}`;
    const parts = [`ca.assigned_to = ${u}`, `ca.created_by = ${u}`, `ca.reviewer_id = ${u}`];
    if (viewer.permissions.has("capa.monitor") && viewer.departmentIds.length > 0) {
      params.push(JSON.stringify(viewer.departmentIds));
      parts.push(`ca.department_id IN (SELECT CAST(value AS INT) FROM OPENJSON($${params.length}))`);
    }
    vis = `(${parts.join(" OR ")})`;
  }
  return queryAll<{ id: number; label: string }>(
    `SELECT TOP 300 ca.id,
            CONCAT(COALESCE(ca.code + N' · ', N''), ca.title, N' (', ca.status, N')') AS label
     FROM corrective_actions ca
     WHERE NOT EXISTS (SELECT 1 FROM risk_capas x WHERE x.risk_id = $1 AND x.capa_id = ca.id)
       AND ${vis}
     ORDER BY CASE WHEN EXISTS (
                SELECT 1 FROM risk_controls rc
                JOIN control_links cl ON cl.control_id = rc.control_id
                  AND cl.entity_type = 'capa' AND cl.entity_id = ca.id
                WHERE rc.risk_id = $1)
              OR EXISTS (
                SELECT 1 FROM risk_controls rc
                JOIN checks ch ON ch.control_id = rc.control_id
                JOIN audit_tests at ON at.check_id = ch.id AND at.audit_id = ca.source_audit_id
                JOIN audit_question_scope cci ON cci.audit_id = at.audit_id AND cci.check_id = ch.id AND cci.checklist_item_id = ca.source_item_id
                WHERE rc.risk_id = $1) THEN 0 ELSE 1 END,
              CASE WHEN ${openCapaSql("ca")} THEN 0 ELSE 1 END, ca.id DESC`,
    params
  );
}

/**
 * Audit findings on the risk's controls (failed questions), with their CAPA
 * if one exists — so a failed question can be traced to its CAPA from the
 * risk, and a CAPA raised through the normal workflow when there is none.
 */
export async function listRiskFindings(riskId: number): Promise<
  {
    audit_id: number;
    audit_date: string;
    item_id: number;
    question: string;
    control_id: number;
    control_label: string;
    capa_id: number | null;
    capa_code: string | null;
    capa_status: string | null;
  }[]
> {
  return queryAll(
    `SELECT DISTINCT TOP 100 a.id AS audit_id, CONVERT(NVARCHAR(10), a.audit_date, 23) AS audit_date,
            i.id AS item_id, i.question, c.id AS control_id,
            COALESCE(c.code + N' · ', N'') + c.name AS control_label,
            ca.id AS capa_id, ca.code AS capa_code, ca.status AS capa_status
     FROM risk_controls rc
     JOIN controls c ON c.id = rc.control_id
     JOIN checks ch ON ch.control_id = c.id
     JOIN audit_tests at ON at.check_id = ch.id
     JOIN audits a ON a.id = at.audit_id AND a.status IN ('submitted','closed')
     JOIN audit_question_scope cci ON cci.audit_id = at.audit_id AND cci.check_id = ch.id
     JOIN audit_responses r ON r.audit_id = a.id AND r.item_id = cci.checklist_item_id
     JOIN checklist_items i ON i.id = r.item_id
     LEFT JOIN corrective_actions ca ON ca.source_audit_id = a.id AND ca.source_item_id = i.id
     WHERE rc.risk_id = $1
       AND (COALESCE(r.yes_count, r.yes_percent) + COALESCE(r.no_count, r.no_percent)) > 0
       AND COALESCE(r.yes_count, r.yes_percent) * 100
           < 90 * (COALESCE(r.yes_count, r.yes_percent) + COALESCE(r.no_count, r.no_percent))
     ORDER BY audit_date DESC, audit_id DESC`,
    [riskId]
  );
}

/* ─── Indicators ─────────────────────────────────────────────────── */

const INDICATOR_SELECT = `
  SELECT ind.id, ind.risk_id, r.code AS risk_code, r.title AS risk_title, ind.code,
         ind.indicator_type, ind.name, ind.definition, ind.control_id, c.name AS control_name,
         ind.owner_id, o.display_name AS owner_name, ind.frequency, ind.unit, ind.direction,
         CAST(ind.threshold AS FLOAT) AS threshold, ind.is_active,
         CAST(lo.value AS FLOAT) AS last_value,
         CONVERT(NVARCHAR(10), lo.observed_on, 23) AS last_observed_on,
         lo.is_breach AS last_breach,
         (SELECT COUNT(*) FROM risk_indicator_observations x WHERE x.indicator_id = ind.id) AS observations
  FROM risk_indicators ind
  JOIN risks r ON r.id = ind.risk_id
  LEFT JOIN controls c ON c.id = ind.control_id
  LEFT JOIN users o ON o.id = ind.owner_id
  OUTER APPLY (
    SELECT TOP 1 value, observed_on, is_breach FROM risk_indicator_observations x
    WHERE x.indicator_id = ind.id ORDER BY x.observed_on DESC, x.id DESC
  ) lo`;

export async function listIndicators(viewer: RiskActor, riskId?: number): Promise<IndicatorRow[]> {
  const params: unknown[] = [];
  const where = [riskVisibleSql("r", viewer, params)];
  if (riskId) {
    params.push(riskId);
    where.push(`ind.risk_id = $${params.length}`);
  }
  return queryAll<IndicatorRow>(
    `${INDICATOR_SELECT} WHERE ${where.join(" AND ")}
     ORDER BY CASE WHEN lo.is_breach = 1 THEN 0 ELSE 1 END, ind.indicator_type DESC, ind.id`,
    params
  );
}

export async function getIndicator(id: number): Promise<IndicatorRow | undefined> {
  return queryOne<IndicatorRow>(`${INDICATOR_SELECT} WHERE ind.id = $1`, [id]);
}

export async function listObservations(indicatorId: number): Promise<ObservationRow[]> {
  return queryAll<ObservationRow>(
    `SELECT TOP 100 o.id, o.indicator_id, CONVERT(NVARCHAR(10), o.observed_on, 23) AS observed_on,
            CAST(o.value AS FLOAT) AS value, CAST(o.threshold_at AS FLOAT) AS threshold_at,
            o.is_breach, o.note, u.display_name AS recorded_by_name, o.created_at
     FROM risk_indicator_observations o
     LEFT JOIN users u ON u.id = o.recorded_by
     WHERE o.indicator_id = $1
     ORDER BY o.observed_on DESC, o.id DESC`,
    [indicatorId]
  );
}

export async function createIndicator(input: {
  risk_id: number;
  indicator_type: "KRI" | "KCI";
  name: string;
  definition: string | null;
  control_id: number | null;
  owner_id: number | null;
  frequency: string;
  unit: string | null;
  direction: IndicatorDirection;
  threshold: number;
  created_by: number;
}): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO risk_indicators
       (risk_id, indicator_type, name, definition, control_id, owner_id, frequency, unit,
        direction, threshold, created_by)
     OUTPUT INSERTED.id
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CAST($10 AS DECIMAL(18,4)), $11)`,
    [
      input.risk_id,
      input.indicator_type,
      input.name,
      input.definition,
      input.control_id,
      input.owner_id,
      input.frequency,
      input.unit,
      input.direction,
      input.threshold,
      input.created_by,
    ]
  );
  const id = row!.id;
  await execute(
    `UPDATE risk_indicators SET code = CONCAT(indicator_type, N'-', FORMAT(id, N'00'))
     WHERE id = $1 AND code IS NULL`,
    [id]
  );
  return id;
}

export async function insertObservation(input: {
  indicator_id: number;
  observed_on: string;
  value: number;
  threshold_at: number;
  is_breach: boolean;
  note: string | null;
  recorded_by: number;
}): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO risk_indicator_observations
       (indicator_id, observed_on, value, threshold_at, is_breach, note, recorded_by)
     OUTPUT INSERTED.id
     VALUES ($1, CAST($2 AS DATE), CAST($3 AS DECIMAL(18,4)), CAST($4 AS DECIMAL(18,4)), $5, $6, $7)`,
    [
      input.indicator_id,
      input.observed_on,
      input.value,
      input.threshold_at,
      input.is_breach,
      input.note,
      input.recorded_by,
    ]
  );
  return row!.id;
}

/* ─── Incidents ──────────────────────────────────────────────────── */

const INCIDENT_SELECT = `
  SELECT i.id, i.code, i.title, CONVERT(NVARCHAR(10), i.occurred_on, 23) AS occurred_on,
         i.department_id, d.name AS department_name, i.severity, i.impact, i.description,
         i.status, i.capa_id, ca.code AS capa_code, ca.status AS capa_status,
         i.created_by, u.display_name AS created_by_name, i.created_at,
         COALESCE('[' + (
           SELECT STRING_AGG(CONCAT('{"id":', r2.id, ',"code":"', STRING_ESCAPE(COALESCE(r2.code, ''), 'json'),
                                    '","title":"', STRING_ESCAPE(r2.title, 'json'), '"}'), ',')
           FROM risk_incident_risks ir2 JOIN risks r2 ON r2.id = ir2.risk_id
           WHERE ir2.incident_id = i.id) + ']', '[]') AS risks__json
  FROM risk_incidents i
  LEFT JOIN departments d ON d.id = i.department_id
  LEFT JOIN corrective_actions ca ON ca.id = i.capa_id
  LEFT JOIN users u ON u.id = i.created_by`;

/** Incidents linked to at least one risk the viewer may see (or logged by them). */
export async function listIncidents(viewer: RiskActor, riskId?: number): Promise<IncidentRow[]> {
  const params: unknown[] = [];
  const vis = riskVisibleSql("r", viewer, params);
  params.push(viewer.id);
  const me = `$${params.length}`;
  let only = "";
  if (riskId) {
    params.push(riskId);
    only = ` AND EXISTS (SELECT 1 FROM risk_incident_risks x WHERE x.incident_id = i.id AND x.risk_id = $${params.length})`;
  }
  const rows = await queryAll<IncidentRow>(
    `${INCIDENT_SELECT}
     WHERE (i.created_by = ${me} OR EXISTS (
              SELECT 1 FROM risk_incident_risks ir JOIN risks r ON r.id = ir.risk_id
              WHERE ir.incident_id = i.id AND ${vis}))${only}
     ORDER BY i.occurred_on DESC, i.id DESC`,
    params
  );
  // Name only the linked risks the viewer may see.
  const vParams: unknown[] = [];
  const visible = new Set(
    (await queryAll<{ id: number }>(`SELECT r.id FROM risks r WHERE ${riskVisibleSql("r", viewer, vParams)}`, vParams)).map(
      (r) => r.id
    )
  );
  return rows.map((i) => ({ ...i, risks: i.risks.filter((r) => visible.has(r.id)) }));
}

export async function getIncident(id: number): Promise<IncidentRow | undefined> {
  return queryOne<IncidentRow>(`${INCIDENT_SELECT} WHERE i.id = $1`, [id]);
}

export async function createIncident(input: {
  title: string;
  occurred_on: string;
  department_id: number | null;
  severity: string;
  impact: string | null;
  description: string | null;
  risk_ids: number[];
  created_by: number;
}): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO risk_incidents (title, occurred_on, department_id, severity, impact, description, created_by)
     OUTPUT INSERTED.id
     VALUES ($1, CAST($2 AS DATE), $3, $4, $5, $6, $7)`,
    [
      input.title,
      input.occurred_on,
      input.department_id,
      input.severity,
      input.impact,
      input.description,
      input.created_by,
    ]
  );
  const id = row!.id;
  await execute(
    `UPDATE risk_incidents SET code = CONCAT(N'INC-', FORMAT(id, N'000')) WHERE id = $1 AND code IS NULL;
     INSERT INTO risk_incident_risks (incident_id, risk_id)
     SELECT DISTINCT $1, CAST(value AS INT) FROM OPENJSON($2);`,
    [id, JSON.stringify(input.risk_ids)]
  );
  return id;
}

export async function setIncidentStatus(id: number, status: string): Promise<void> {
  await execute(`UPDATE risk_incidents SET status = $2 WHERE id = $1`, [id, status]);
}

export async function setIncidentCapa(id: number, capaId: number | null): Promise<void> {
  await execute(`UPDATE risk_incidents SET capa_id = $2 WHERE id = $1`, [id, capaId]);
}

/* ─── Evidence files ─────────────────────────────────────────────── */

export async function addRiskFile(input: {
  risk_id: number;
  entity_type: "assessment" | "treatment" | "observation" | "incident";
  entity_id: number;
  file_url: string;
  file_name: string;
  file_mime: string;
  file_size: number;
  uploaded_by: number;
}): Promise<void> {
  await execute(
    `INSERT INTO risk_files (risk_id, entity_type, entity_id, file_url, file_name, file_mime, file_size, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.risk_id,
      input.entity_type,
      input.entity_id,
      input.file_url,
      input.file_name,
      input.file_mime,
      input.file_size,
      input.uploaded_by,
    ]
  );
}

export async function listRiskFiles(riskId: number): Promise<RiskFileRow[]> {
  return queryAll<RiskFileRow>(
    `SELECT f.id, f.risk_id, f.entity_type, f.entity_id, f.file_name, f.file_mime, f.file_size,
            u.display_name AS uploaded_by_name, f.uploaded_at
     FROM risk_files f LEFT JOIN users u ON u.id = f.uploaded_by
     WHERE f.risk_id = $1 ORDER BY f.uploaded_at DESC, f.id DESC`,
    [riskId]
  );
}

export async function getRiskFile(id: number): Promise<
  (RiskFileRow & { file_url: string }) | undefined
> {
  return queryOne(
    `SELECT f.id, f.risk_id, f.entity_type, f.entity_id, f.file_url, f.file_name, f.file_mime,
            f.file_size, NULL AS uploaded_by_name, f.uploaded_at
     FROM risk_files f WHERE f.id = $1`,
    [id]
  );
}

/* ─── Review requests (triggers) ─────────────────────────────────── */

/**
 * Ask for a review of these risks because something happened (a verified
 * treatment, a closed CAPA, an adverse audit result, a threshold breach,
 * an incident). The approved score does NOT change here — it changes only
 * when the owner submits a reassessment and it is approved.
 *
 * Opens one "review requested" draft per risk, unless an open assessment
 * already exists; either way the evidence is written to the risk's history.
 */
export async function requestReviews(
  riskIds: number[],
  trigger: { source: AssessmentSource; ref: string; href: string | null },
  user: { id: number; displayName: string } | null
): Promise<number[]> {
  const opened: number[] = [];
  for (const riskId of [...new Set(riskIds)]) {
    const open = await getOpenAssessment(riskId);
    if (!open) {
      await insertAssessment({
        risk_id: riskId,
        kind: "reassessment",
        likelihood: null,
        impact: null,
        rationale: null,
        evidence_note: null,
        status: "draft",
        source: trigger.source,
        source_ref: trigger.ref,
        source_href: trigger.href,
        created_by: user?.id ?? null,
      });
      opened.push(riskId);
    }
    await addHistory(
      riskId,
      "review:requested",
      open
        ? `Evidence for the open review: ${trigger.ref}`
        : `Review requested — ${trigger.ref}`,
      { source: trigger.source, href: trigger.href },
      user
    );
  }
  return opened;
}

/** Risks linked to a CAPA (directly or through its treatment). */
export async function riskIdsForCapa(capaId: number): Promise<number[]> {
  const rows = await queryAll<{ id: number }>(
    `SELECT rc.risk_id AS id FROM risk_capas rc
     JOIN risks rk ON rk.id = rc.risk_id AND rk.status <> 'closed'
     WHERE rc.capa_id = $1
     UNION SELECT ir.risk_id FROM risk_incidents i
     JOIN risk_incident_risks ir ON ir.incident_id = i.id
     JOIN risks rk ON rk.id = ir.risk_id AND rk.status <> 'closed'
     WHERE i.capa_id = $1`,
    [capaId]
  );
  return rows.map((r) => r.id);
}

/** Risks whose linked controls had a failed question in this audit. */
export async function riskIdsForFailedAudit(auditId: number): Promise<number[]> {
  const rows = await queryAll<{ id: number }>(
    `SELECT DISTINCT rc.risk_id AS id
     FROM audit_responses r
     JOIN audit_tests at ON at.audit_id = r.audit_id
     JOIN audit_question_scope cci ON cci.audit_id = at.audit_id AND cci.check_id = at.check_id AND cci.checklist_item_id = r.item_id
     JOIN checks ch ON ch.id = at.check_id
     JOIN risk_controls rc ON rc.control_id = ch.control_id
     JOIN risks rk ON rk.id = rc.risk_id AND rk.status <> 'closed'
     WHERE r.audit_id = $1
       AND (COALESCE(r.yes_count, r.yes_percent) + COALESCE(r.no_count, r.no_percent)) > 0
       AND COALESCE(r.yes_count, r.yes_percent) * 100
           < 90 * (COALESCE(r.yes_count, r.yes_percent) + COALESCE(r.no_count, r.no_percent))`,
    [auditId]
  );
  return rows.map((r) => r.id);
}

/* ─── Option lists ───────────────────────────────────────────────── */

export async function listUserOptions(): Promise<{ id: number; label: string; department_ids: number[] }[]> {
  return queryAll(
    `SELECT u.id, u.display_name AS label,
            COALESCE('[' + (SELECT STRING_AGG(CAST(x.department_id AS NVARCHAR(MAX)), ',')
                            FROM (SELECT department_id FROM user_departments WHERE user_id = u.id
                                  UNION SELECT u.department_id WHERE u.department_id IS NOT NULL) x) + ']', '[]')
              AS department_ids__json
     FROM users u WHERE u.is_active = 1 ORDER BY u.display_name`
  );
}

export async function listDepartmentOptions(): Promise<{ id: number; label: string }[]> {
  return queryAll(`SELECT id, name AS label FROM departments WHERE is_active = 1 ORDER BY name`);
}

export async function listControlOptions(): Promise<{ id: number; label: string }[]> {
  return queryAll(
    `SELECT id, CONCAT(COALESCE(code + N' · ', N''), name) AS label
     FROM controls WHERE is_active = 1
     ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, name`
  );
}

export async function listSopOptions(): Promise<{ id: number; label: string }[]> {
  return queryAll(
    `SELECT id, CONCAT(COALESCE(code + N' · ', N''), title, N' (v', version, N')') AS label
     FROM sops WHERE status <> 'archived' ORDER BY code, title`
  );
}
