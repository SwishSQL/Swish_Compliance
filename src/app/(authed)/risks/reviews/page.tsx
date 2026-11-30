import Link from "next/link";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import EmptyState from "@/features/shell/EmptyState";
import { getRiskConfig, listOpenTreatments, listRisks } from "@/features/risks/repository";
import { queryAll } from "@/lib/db";
import { riskVisibleSql } from "@/features/risks/repository";
import { riskViewer } from "@/features/risks/viewer";
import {
  ASSESSMENT_STATUS_LABEL,
  SOURCE_LABEL,
  TREATMENT_STATUS_LABEL,
  TREATMENT_TYPE_LABEL,
  withinTolerance,
  type AssessmentSource,
  type AssessmentStatus,
} from "@/features/risks/rules";
import { Card, RiskNav, ScoreBadge, fmtDate, fmtDateTime } from "@/features/risks/ui";

export default async function RiskReviewsPage() {
  const user = await requireUser();
  const viewer = await riskViewer(user);
  const params: unknown[] = [];
  const vis = riskVisibleSql("r", viewer, params);
  const [cfg, risks, treatments, open] = await Promise.all([
    getRiskConfig(),
    listRisks(viewer),
    listOpenTreatments(viewer),
    queryAll<{
      id: number;
      risk_id: number;
      risk_code: string | null;
      risk_title: string;
      status: AssessmentStatus;
      source: AssessmentSource;
      source_ref: string | null;
      likelihood: number | null;
      impact: number | null;
      residual_likelihood: number | null;
      residual_impact: number | null;
      submitted_by_name: string | null;
      submitted_by: number | null;
      created_at: string;
      submitted_at: string | null;
    }>(
      `SELECT a.id, a.risk_id, r.code AS risk_code, r.title AS risk_title, a.status, a.source, a.source_ref,
              a.likelihood, a.impact, r.residual_likelihood, r.residual_impact,
              u.display_name AS submitted_by_name, a.submitted_by, a.created_at, a.submitted_at
       FROM risk_assessments a
       JOIN risks r ON r.id = a.risk_id
       LEFT JOIN users u ON u.id = a.submitted_by
       WHERE a.status IN ('draft','returned','pending') AND ${vis}
       ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'returned' THEN 1 ELSE 2 END, a.id`,
      params
    ),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
  const live = risks.filter((r) => r.status !== "closed");
  const pending = open.filter((a) => a.status === "pending");
  const requested = open.filter((a) => a.status !== "pending");
  const scheduled = live
    .filter((r) => r.next_review_date !== null && r.next_review_date <= in30)
    .sort((a, b) => (a.next_review_date! < b.next_review_date! ? -1 : 1));
  const above = live.filter(
    (r) => r.residual_likelihood !== null && r.residual_impact !== null && !withinTolerance(r.residual_likelihood * r.residual_impact, cfg)
  );

  return (
    <Workspace
      section="Risk Management / Reviews"
      subtitle="Approvals, requested and scheduled reviews, risks above tolerance and open treatments"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/reviews" canConfigure={user.permissions.has("risk.configure")} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title={`Pending approvals (${pending.length})`} eyebrow="Submitted reassessments waiting for a decision">
          {pending.length === 0 ? (
            <EmptyState icon="✓" text="Nothing awaiting approval." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {pending.map((a) => (
                <li key={a.id} className="py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/risks/register/${a.risk_id}?tab=assessments`} className="text-brand-700 font-medium hover:underline flex-1 min-w-[200px]">
                      {a.risk_code} · {a.risk_title}
                    </Link>
                    <ScoreBadge likelihood={a.residual_likelihood} impact={a.residual_impact} cfg={cfg} empty="None" />
                    <span className="text-xs text-gray-400">→</span>
                    <ScoreBadge likelihood={a.likelihood} impact={a.impact} cfg={cfg} showTolerance />
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {SOURCE_LABEL[a.source]} · submitted by {a.submitted_by_name ?? "—"} {fmtDateTime(a.submitted_at)}
                    {a.submitted_by === user.id && " · you submitted this, another approver decides"}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Reviews requested (${requested.length})`} eyebrow="Opened by an event, waiting for the owner to reassess">
          {requested.length === 0 ? (
            <EmptyState icon="✓" text="No open review requests." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {requested.map((a) => (
                <li key={a.id} className="py-2.5 text-sm">
                  <Link href={`/risks/register/${a.risk_id}?tab=assessments`} className="text-brand-700 font-medium hover:underline">
                    {a.risk_code} · {a.risk_title}
                  </Link>
                  <div className="text-[11px] text-gray-500">
                    {ASSESSMENT_STATUS_LABEL[a.status]} · {SOURCE_LABEL[a.source]}
                    {a.source_ref ? ` — ${a.source_ref}` : ""} · opened {fmtDate(a.created_at)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Scheduled reviews — overdue or due in 30 days (${scheduled.length})`}>
          {scheduled.length === 0 ? (
            <EmptyState icon="🗓" text="No reviews due in the next 30 days." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {scheduled.map((r) => (
                <li key={r.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
                  <Link href={`/risks/register/${r.id}?tab=assessments`} className="text-brand-700 hover:underline flex-1 min-w-[200px]">
                    {r.code} · {r.title}
                  </Link>
                  <span className={`text-xs tabular-nums ${r.next_review_date! < today ? "text-red-700 font-semibold" : "text-gray-600"}`}>
                    {r.next_review_date}{r.next_review_date! < today ? " · overdue" : ""}
                  </span>
                  <span className="text-xs text-gray-500">{r.owner_name ?? "—"}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Above tolerance (${above.length})`} eyebrow={`Approved residual over ${cfg.toleranceMax}`}>
          {above.length === 0 ? (
            <EmptyState icon="✓" text="Every approved residual score is within tolerance." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {above.map((r) => (
                <li key={r.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
                  <Link href={`/risks/register/${r.id}`} className="text-brand-700 hover:underline flex-1 min-w-[200px]">
                    {r.code} · {r.title}
                  </Link>
                  <ScoreBadge likelihood={r.residual_likelihood} impact={r.residual_impact} cfg={cfg} />
                  <span className="text-xs text-gray-500">{r.open_treatments} open treatment{r.open_treatments === 1 ? "" : "s"}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Open treatments (${treatments.length})`} className="lg:col-span-2">
          <div id="treatments" />
          {treatments.length === 0 ? (
            <EmptyState icon="✓" text="No open treatments." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Treatment</th>
                    <th className="text-left px-3 py-2 font-medium">Risk</th>
                    <th className="text-left px-3 py-2 font-medium">Type</th>
                    <th className="text-left px-3 py-2 font-medium">Owner</th>
                    <th className="text-left px-3 py-2 font-medium">Due</th>
                    <th className="text-left px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {treatments.map((t) => (
                    <tr key={t.id} className="border-t border-gray-100">
                      <td className="px-3 py-2">
                        <Link href={`/risks/treatments/${t.id}`} className="text-brand-700 hover:underline">{t.code} · {t.title}</Link>
                      </td>
                      <td className="px-3 py-2 text-xs">
                        <Link href={`/risks/register/${t.risk_id}`} className="hover:underline">{t.risk_code} · {t.risk_title}</Link>
                      </td>
                      <td className="px-3 py-2 text-xs">{TREATMENT_TYPE_LABEL[t.treatment_type]}</td>
                      <td className="px-3 py-2 text-xs">{t.owner_name ?? "—"}</td>
                      <td className={`px-3 py-2 text-xs tabular-nums ${t.due_date && t.due_date < today ? "text-red-700 font-semibold" : ""}`}>{fmtDate(t.due_date)}</td>
                      <td className="px-3 py-2 text-xs">{TREATMENT_STATUS_LABEL[t.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </Workspace>
  );
}
