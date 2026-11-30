/**
 * Risk Management rules. Pure (no DB, no server imports) — unit-tested.
 *
 * Scoring: score = likelihood × impact on a configurable N × N matrix.
 * Rating bands and the tolerance limit come from risk_config. Inherent,
 * target and the last APPROVED residual score are separate values; the
 * residual only changes when a reassessment is approved.
 *
 * Record-level access follows the rest of the app: organisation-wide users
 * see everything they have the permission for; others see their own
 * departments' risks, plus any risk they own or own a treatment of.
 */

/* ─── Matrix configuration ───────────────────────────────────────── */

export type RiskConfig = {
  scale: number;
  moderateMin: number;
  highMin: number;
  criticalMin: number;
  /** Highest approved residual score that is within tolerance. */
  toleranceMax: number;
  likelihoodLabels: string[];
  impactLabels: string[];
  reviewMonths: number;
};

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  scale: 5,
  moderateMin: 5,
  highMin: 10,
  criticalMin: 17,
  toleranceMax: 9,
  likelihoodLabels: ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"],
  impactLabels: ["Minor", "Moderate", "Major", "Severe", "Critical"],
  reviewMonths: 6,
};

/** Why a config is invalid, or null. Mirrors the CHECKs in sql/009. */
export function configProblem(c: RiskConfig): string | null {
  const max = c.scale * c.scale;
  if (!Number.isInteger(c.scale) || c.scale < 3 || c.scale > 10) return "The matrix must be between 3×3 and 10×10.";
  if (!(c.moderateMin >= 2 && c.highMin > c.moderateMin && c.criticalMin > c.highMin && c.criticalMin <= max)) {
    return `Bands must rise: Moderate from at least 2, then High, then Critical, at most ${max}.`;
  }
  if (c.toleranceMax < 1 || c.toleranceMax > max) return `Tolerance must be between 1 and ${max}.`;
  if (c.reviewMonths < 1 || c.reviewMonths > 36) return "The review cycle must be 1 to 36 months.";
  if (c.likelihoodLabels.length !== c.scale || c.impactLabels.length !== c.scale) {
    return `Give exactly ${c.scale} likelihood and ${c.scale} impact labels.`;
  }
  if ([...c.likelihoodLabels, ...c.impactLabels].some((l) => !l.trim() || l.length > 40)) {
    return "Every label needs 1 to 40 characters.";
  }
  return null;
}

export type RiskBand = "low" | "moderate" | "high" | "critical";

export const BAND_LABEL: Record<RiskBand, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  critical: "Critical",
};

export function riskScore(likelihood: number, impact: number): number {
  return likelihood * impact;
}

export function bandFor(score: number, c: RiskConfig): RiskBand {
  if (score >= c.criticalMin) return "critical";
  if (score >= c.highMin) return "high";
  if (score >= c.moderateMin) return "moderate";
  return "low";
}

export function withinTolerance(score: number, c: RiskConfig): boolean {
  return score <= c.toleranceMax;
}

/** Score range of each band, for legends. */
export function bandRanges(c: RiskConfig): { band: RiskBand; from: number; to: number }[] {
  const max = c.scale * c.scale;
  return [
    { band: "low", from: 1, to: c.moderateMin - 1 },
    { band: "moderate", from: c.moderateMin, to: c.highMin - 1 },
    { band: "high", from: c.highMin, to: c.criticalMin - 1 },
    { band: "critical", from: c.criticalMin, to: max },
  ];
}

export function validRating(n: unknown, c: RiskConfig): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= c.scale;
}

/** YYYY-MM-DD `months` after `from`, clamped to the month's last day. */
export function addMonths(from: string, months: number): string {
  const [y, m, d] = from.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/* ─── Categories, statuses, labels ───────────────────────────────── */

export const RISK_CATEGORIES = [
  "Operational",
  "Financial",
  "Food Safety",
  "Health & Safety",
  "Compliance & Regulatory",
  "Information Technology",
  "Business Continuity",
  "Reputation",
  "Strategic",
  "People",
] as const;

export type RiskStatus = "draft" | "active" | "closed";
export const RISK_STATUS_LABEL: Record<RiskStatus, string> = {
  draft: "Draft — not yet approved",
  active: "Active",
  closed: "Closed",
};

export type AssessmentStatus = "draft" | "pending" | "approved" | "returned";
export const ASSESSMENT_STATUS_LABEL: Record<AssessmentStatus, string> = {
  draft: "Review requested",
  pending: "Awaiting approval",
  approved: "Approved",
  returned: "Returned",
};

export type AssessmentSource =
  | "manual"
  | "treatment_verified"
  | "capa_closed"
  | "audit_failed"
  | "indicator_breach"
  | "incident"
  | "scheduled";
export const SOURCE_LABEL: Record<AssessmentSource, string> = {
  manual: "Owner reassessment",
  treatment_verified: "Treatment verified",
  capa_closed: "CAPA closed",
  audit_failed: "Adverse audit result",
  indicator_breach: "Indicator threshold breached",
  incident: "Incident recorded",
  scheduled: "Scheduled review",
};

export type TreatmentType = "mitigate" | "accept" | "avoid" | "transfer";
export const TREATMENT_TYPE_LABEL: Record<TreatmentType, string> = {
  mitigate: "Mitigate",
  accept: "Accept",
  avoid: "Avoid",
  transfer: "Transfer",
};
export const TREATMENT_TYPE_HELP: Record<TreatmentType, string> = {
  mitigate: "Reduce likelihood or impact with new or stronger controls.",
  accept: "Keep the risk as it is. Needs an approved acceptance decision; no work follows.",
  avoid: "Stop or change the activity that creates the risk.",
  transfer: "Move the risk to another party (insurance, contract, supplier).",
};

export type TreatmentStatus =
  | "proposed"
  | "returned"
  | "approved"
  | "in_progress"
  | "pending_verification"
  | "verified"
  | "accepted"
  | "cancelled";
export const TREATMENT_STATUS_LABEL: Record<TreatmentStatus, string> = {
  proposed: "Awaiting decision",
  returned: "Returned for changes",
  approved: "Approved — not started",
  in_progress: "In progress",
  pending_verification: "Awaiting verification",
  verified: "Verified",
  accepted: "Accepted (decision approved)",
  cancelled: "Cancelled",
};
export const OPEN_TREATMENT_STATUSES: TreatmentStatus[] = [
  "proposed",
  "returned",
  "approved",
  "in_progress",
  "pending_verification",
];
export function isTreatmentOpen(s: TreatmentStatus): boolean {
  return OPEN_TREATMENT_STATUSES.includes(s);
}

/* ─── Access ─────────────────────────────────────────────────────── */

export type RiskActor = {
  id: number;
  permissions: ReadonlySet<string>;
  /** Organisation-wide scope (records.view_all). */
  fullScope: boolean;
  departmentIds: readonly number[];
};

export type RiskRef = {
  department_id: number | null;
  owner_id: number | null;
  created_by: number | null;
};

function inScope(actor: RiskActor, risk: RiskRef): boolean {
  return actor.fullScope || (risk.department_id !== null && actor.departmentIds.includes(risk.department_id));
}

export function canViewRisk(
  actor: RiskActor,
  risk: RiskRef,
  /** ownsTreatment: the viewer owns a treatment or an indicator of the risk. */
  opts: { ownsTreatment?: boolean } = {}
): boolean {
  if (risk.owner_id === actor.id || risk.created_by === actor.id || opts.ownsTreatment) return true;
  return actor.permissions.has("risk.view") && inScope(actor, risk);
}

/** Edit context and links, propose assessments and treatments. The risk
 *  owner always may; otherwise risk.edit within scope. */
export function canEditRisk(actor: RiskActor, risk: RiskRef): boolean {
  if (risk.owner_id === actor.id) return true;
  return actor.permissions.has("risk.edit") && inScope(actor, risk);
}

/** May create a risk for this department (null = no department). */
export function canCreateRiskFor(actor: RiskActor, departmentId: number | null): boolean {
  if (!actor.permissions.has("risk.edit")) return false;
  if (actor.fullScope) return true;
  return departmentId !== null && actor.departmentIds.includes(departmentId);
}

export type AssessmentRef = {
  status: AssessmentStatus;
  submitted_by: number | null;
  created_by: number | null;
};

/** Approve or return a submitted assessment — never one's own, and only
 *  for a risk in the approver's scope. */
export function canDecideAssessment(actor: RiskActor, a: AssessmentRef, risk: RiskRef): boolean {
  return (
    a.status === "pending" &&
    actor.permissions.has("risk.approve") &&
    a.submitted_by !== actor.id &&
    inScopeForDecision(actor, risk)
  );
}

export type TreatmentRef = {
  status: TreatmentStatus;
  treatment_type: TreatmentType;
  owner_id: number | null;
  created_by: number | null;
  /** Wrote the version awaiting a decision (creator or resubmitter). */
  proposed_by?: number | null;
  submitted_by: number | null;
};

export type TreatmentAction =
  | "approve"
  | "return"
  | "start"
  | "submit"
  | "verify"
  | "reject_verification"
  | "cancel";

/** Status a treatment moves to, or null when the action doesn't apply. */
export function nextTreatmentStatus(t: TreatmentRef, action: TreatmentAction): TreatmentStatus | null {
  switch (action) {
    case "approve":
      return t.status === "proposed" ? (t.treatment_type === "accept" ? "accepted" : "approved") : null;
    case "return":
      return t.status === "proposed" ? "returned" : null;
    case "start":
      return t.status === "approved" ? "in_progress" : null;
    case "submit":
      return t.status === "in_progress" ? "pending_verification" : null;
    case "verify":
      return t.status === "pending_verification" ? "verified" : null;
    case "reject_verification":
      return t.status === "pending_verification" ? "in_progress" : null;
    case "cancel":
      return isTreatmentOpen(t.status) ? "cancelled" : null;
  }
}

/**
 * Who may take a treatment action. Segregation of duties: nobody approves
 * a decision they proposed, and nobody verifies work they own or submitted.
 */
export function canTakeTreatmentAction(
  actor: RiskActor,
  risk: RiskRef,
  t: TreatmentRef,
  action: TreatmentAction
): boolean {
  if (nextTreatmentStatus(t, action) === null) return false;
  const isOwner = t.owner_id === actor.id;
  switch (action) {
    case "approve":
    case "return":
      return (
        actor.permissions.has("risk.approve") &&
        t.created_by !== actor.id &&
        (t.proposed_by ?? null) !== actor.id &&
        inScopeForDecision(actor, risk)
      );
    case "start":
    case "submit":
      return isOwner || canEditRisk(actor, risk);
    case "verify":
    case "reject_verification":
      return (
        actor.permissions.has("risk.verify") &&
        !isOwner &&
        t.submitted_by !== actor.id &&
        inScopeForDecision(actor, risk)
      );
    case "cancel":
      return canEditRisk(actor, risk);
  }
}

function inScopeForDecision(actor: RiskActor, risk: RiskRef): boolean {
  return actor.fullScope || (risk.department_id !== null && actor.departmentIds.includes(risk.department_id));
}

/** A resubmitted (returned) treatment goes back to "proposed". */
export function canResubmitTreatment(actor: RiskActor, risk: RiskRef, t: TreatmentRef): boolean {
  return t.status === "returned" && (t.owner_id === actor.id || t.created_by === actor.id || canEditRisk(actor, risk));
}

/* ─── Indicators ─────────────────────────────────────────────────── */

export type IndicatorDirection = "above" | "below";

/** A breach is strictly past the threshold: equal is still within. */
export function isBreach(value: number, threshold: number, direction: IndicatorDirection): boolean {
  return direction === "above" ? value > threshold : value < threshold;
}

export const INDICATOR_FREQUENCIES = ["Daily", "Weekly", "Monthly", "Quarterly", "Annually"] as const;

/* ─── Register filters ───────────────────────────────────────────── */

export type RegisterFilters = {
  department: number | null;
  owner: number | null;
  category: string | null;
  status: RiskStatus | null;
  level: RiskBand | null;
  tolerance: "above" | "within" | null;
  q: string | null;
};

const id = (s: string | undefined) => (s && /^\d{1,9}$/.test(s) && Number(s) > 0 ? Number(s) : null);

export function parseRegisterFilters(sp: Record<string, string | undefined>): RegisterFilters {
  const status = sp.status as RiskStatus | undefined;
  const level = sp.level as RiskBand | undefined;
  return {
    department: id(sp.department),
    owner: id(sp.owner),
    category: sp.category && (RISK_CATEGORIES as readonly string[]).includes(sp.category) ? sp.category : null,
    status: status && status in RISK_STATUS_LABEL ? status : null,
    level: level && level in BAND_LABEL ? level : null,
    tolerance: sp.tolerance === "above" || sp.tolerance === "within" ? sp.tolerance : null,
    q: sp.q && sp.q.trim() ? sp.q.trim().slice(0, 100) : null,
  };
}

/** The score a risk's level is judged on: the approved residual when there
 *  is one, otherwise the inherent score. */
export function currentScore(r: {
  inherent_likelihood: number;
  inherent_impact: number;
  residual_likelihood: number | null;
  residual_impact: number | null;
}): { score: number; basis: "residual" | "inherent" } {
  if (r.residual_likelihood !== null && r.residual_impact !== null) {
    return { score: r.residual_likelihood * r.residual_impact, basis: "residual" };
  }
  return { score: r.inherent_likelihood * r.inherent_impact, basis: "inherent" };
}
