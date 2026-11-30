import "server-only";
import { queryAll } from "@/lib/db";
import { AUDIT_RESPONSE_SHORTFALL_SQL } from "@/features/audits/types";
import { CAPA_STATUS_LABEL, type CapaStatus } from "@/features/capa/types";
import { openCapaSql, doneAuditSql } from "@/features/reports/metrics";
import type { RoadmapItem } from "./items";

/** CAPA statuses where the work is done and a reviewer has to act. */
const CAPA_VERIFICATION_STATUSES = new Set([
  "pending_manager_review",
  "pending_compliance_verification",
  "submitted",
]);

/** Safety cap per source; the page says so if it is ever reached. */
export const ROADMAP_SOURCE_LIMIT = 1000;

type AuditRow = {
  id: number;
  status: "in_progress" | "submitted";
  department_id: number | null;
  department_name: string | null;
  owner_id: number | null;
  owner_name: string | null;
  due: string | null;
  sop_id: number | null;
  sop_title: string | null;
  sop_count: number;
};

type FindingRow = {
  audit_id: number;
  item_id: number;
  question: string;
  is_critical: boolean;
  department_id: number | null;
  department_name: string | null;
};

type CapaRow = {
  id: number;
  code: string | null;
  title: string;
  status: string;
  severity: string | null;
  due: string | null;
  department_id: number | null;
  department_name: string | null;
  assigned_to: number | null;
  assignee_name: string | null;
  source_audit_id: number | null;
};

/**
 * Every open follow-up item, read live from the source records:
 *
 *  - audits in progress (upcoming audit work) and audits submitted but not
 *    yet finalized (awaiting verification);
 *  - findings — answers below the pass threshold in submitted / closed
 *    audits — that have no CAPA yet;
 *  - every open CAPA, using the same "open" as Reports, so the Open and
 *    Overdue CAPA totals here equal the Reports KPIs.
 *
 * Organisation-wide: the page requires `records.view_all`, like Reports.
 */
export async function listRoadmapItems(): Promise<{
  items: RoadmapItem[];
  capped: boolean;
}> {
  const [audits, findings, capas] = await Promise.all([
    queryAll<AuditRow>(
      `SELECT TOP (${ROADMAP_SOURCE_LIMIT})
         a.id, a.status,
         a.department_id, d.name AS department_name,
         CASE WHEN a.status = 'submitted' THEN a.reviewer_id
              ELSE COALESCE(a.assigned_to, a.auditor_id) END AS owner_id,
         CASE WHEN a.status = 'submitted' THEN rv.display_name
              ELSE COALESCE(asg.display_name, cr.display_name) END AS owner_name,
         CASE WHEN a.status = 'in_progress'
              THEN CONVERT(NVARCHAR(10), CAST(a.end_at AS DATE), 23) END AS due,
         s.id AS sop_id, s.title AS sop_title,
         (SELECT COUNT(*) FROM audit_sops x WHERE x.audit_id = a.id) AS sop_count
       FROM audits a
       LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN users asg ON asg.id = a.assigned_to
       LEFT JOIN users cr  ON cr.id  = a.auditor_id
       LEFT JOIN users rv  ON rv.id  = a.reviewer_id
       LEFT JOIN sops s    ON s.id   = a.policy_id
       WHERE a.status IN ('in_progress','submitted')
       ORDER BY a.id DESC`
    ),
    queryAll<FindingRow>(
      `SELECT TOP (${ROADMAP_SOURCE_LIMIT})
         a.id AS audit_id, i.id AS item_id, i.question, i.is_critical,
         a.department_id, d.name AS department_name
       FROM audit_responses r
       JOIN audits a ON a.id = r.audit_id AND ${doneAuditSql("a")}
       JOIN checklist_items i ON i.id = r.item_id
       LEFT JOIN departments d ON d.id = a.department_id
       WHERE ${AUDIT_RESPONSE_SHORTFALL_SQL}
         AND NOT EXISTS (
           SELECT 1 FROM corrective_actions ca
           WHERE ca.source_audit_id = a.id AND ca.source_item_id = r.item_id)
       ORDER BY a.id DESC, i.sort_order, i.id`
    ),
    queryAll<CapaRow>(
      `SELECT TOP (${ROADMAP_SOURCE_LIMIT})
         ca.id, ca.code, ca.title, ca.status, ca.severity,
         CONVERT(NVARCHAR(10), ca.due_date, 23) AS due,
         ca.department_id, d.name AS department_name,
         ca.assigned_to, u.display_name AS assignee_name,
         ca.source_audit_id
       FROM corrective_actions ca
       LEFT JOIN departments d ON d.id = ca.department_id
       LEFT JOIN users u ON u.id = ca.assigned_to
       WHERE ${openCapaSql("ca")}
       ORDER BY ca.id DESC`
    ),
  ]);

  const items: RoadmapItem[] = [];

  for (const a of audits) {
    const submitted = a.status === "submitted";
    const more = a.sop_count > 1 ? ` + ${a.sop_count - 1} more` : "";
    items.push({
      key: `audit:${a.id}`,
      group: submitted ? "verification" : "audit_work",
      isCapa: false,
      title: `Audit #${a.id}${a.department_name ? ` — ${a.department_name}` : ""}`,
      href: `/audits/${a.id}`,
      source: a.sop_title ? `SOP: ${a.sop_title}${more}` : "Audit plan",
      sourceHref: a.sop_id ? `/sops/${a.sop_id}` : null,
      ownerId: a.owner_id,
      ownerName: a.owner_name,
      departmentId: a.department_id,
      departmentName: a.department_name,
      dueDate: a.due,
      statusKey: `audit:${a.status}`,
      statusLabel: submitted ? "Submitted — awaiting finalization" : "Audit in progress",
      severity: null,
    });
  }

  for (const f of findings) {
    items.push({
      key: `finding:${f.audit_id}:${f.item_id}`,
      group: "awaiting_assignment",
      isCapa: false,
      title: f.question,
      // The findings list for that audit is where a CAPA gets assigned.
      href: `/capa?audit_id=${f.audit_id}`,
      source: `Audit #${f.audit_id} finding`,
      sourceHref: `/audits/${f.audit_id}`,
      ownerId: null,
      ownerName: null,
      departmentId: f.department_id,
      departmentName: f.department_name,
      dueDate: null,
      statusKey: "finding:no_capa",
      statusLabel: "Finding — no CAPA yet",
      severity: f.is_critical ? "critical" : null,
    });
  }

  for (const c of capas) {
    const group = CAPA_VERIFICATION_STATUSES.has(c.status)
      ? "verification"
      : c.assigned_to === null
        ? "awaiting_assignment"
        : "capa";
    items.push({
      key: `capa:${c.id}`,
      group,
      isCapa: true,
      title: `${c.code ? `${c.code} · ` : ""}${c.title}`,
      href: `/capa/${c.id}`,
      source: c.source_audit_id ? `Audit #${c.source_audit_id} finding` : "Raised directly (no audit)",
      sourceHref: c.source_audit_id ? `/audits/${c.source_audit_id}` : null,
      ownerId: c.assigned_to,
      ownerName: c.assignee_name,
      departmentId: c.department_id,
      departmentName: c.department_name,
      dueDate: c.due,
      statusKey: `capa:${c.status}`,
      statusLabel: `CAPA — ${CAPA_STATUS_LABEL[c.status as CapaStatus] ?? c.status.replace(/_/g, " ")}`,
      severity: c.severity,
    });
  }

  return {
    items,
    capped:
      audits.length >= ROADMAP_SOURCE_LIMIT ||
      findings.length >= ROADMAP_SOURCE_LIMIT ||
      capas.length >= ROADMAP_SOURCE_LIMIT,
  };
}
