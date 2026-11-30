import Link from "next/link";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import EmptyState from "@/features/shell/EmptyState";
import { getRiskConfig, listIndicators, listOpenTreatments, listRisks } from "@/features/risks/repository";
import { riskViewer } from "@/features/risks/viewer";
import { currentScore, withinTolerance, TREATMENT_STATUS_LABEL } from "@/features/risks/rules";
import { Card, RiskNav, ScoreBadge, Stat, fmtDate } from "@/features/risks/ui";

export default async function RiskOverviewPage() {
  const user = await requireUser();
  const viewer = await riskViewer(user);
  const [cfg, risks, treatments, indicators] = await Promise.all([
    getRiskConfig(),
    listRisks(viewer),
    listOpenTreatments(viewer),
    listIndicators(viewer),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const live = risks.filter((r) => r.status !== "closed");
  const aboveTolerance = live.filter(
    (r) =>
      r.residual_likelihood !== null &&
      r.residual_impact !== null &&
      !withinTolerance(r.residual_likelihood * r.residual_impact, cfg)
  );
  const pendingApproval = live.filter((r) => r.open_review_status === "pending");
  const reviewRequested = live.filter((r) => r.open_review_status === "draft" || r.open_review_status === "returned");
  const overdueReviews = live.filter((r) => r.next_review_date !== null && r.next_review_date < today);
  const overdueTreatments = treatments.filter((t) => t.due_date !== null && t.due_date < today);
  const breaches = indicators.filter((i) => i.is_active && i.last_breach);

  const priority = [...live]
    .sort((a, b) => currentScore(b).score - currentScore(a).score || a.id - b.id)
    .slice(0, 8);

  return (
    <Workspace
      section="Risk Management / Overview"
      subtitle="Risk exposure, reviews and follow-up across the register"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks" canConfigure={user.permissions.has("risk.configure")} />

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
        <Stat label="Risks in register" value={live.length} hint={`${risks.length - live.length} closed`} href="/risks/register" />
        <Stat
          label="Above tolerance"
          value={aboveTolerance.length}
          hint={`Approved residual over ${cfg.toleranceMax}`}
          href="/risks/register?tolerance=above"
          alert={aboveTolerance.length > 0}
        />
        <Stat label="Awaiting approval" value={pendingApproval.length} hint="Submitted assessments" href="/risks/reviews" />
        <Stat
          label="Reviews due"
          value={reviewRequested.length + overdueReviews.length}
          hint={`${reviewRequested.length} requested · ${overdueReviews.length} overdue`}
          href="/risks/reviews"
          alert={overdueReviews.length > 0}
        />
        <Stat
          label="Open treatments"
          value={treatments.length}
          hint={`${overdueTreatments.length} overdue`}
          href="/risks/reviews#treatments"
          alert={overdueTreatments.length > 0}
        />
        <Stat
          label="Indicator breaches"
          value={breaches.length}
          hint="Latest value past threshold"
          href="/risks/indicators"
          alert={breaches.length > 0}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-4">
        <Card
          title="Priority risks"
          eyebrow="Highest current score first"
          right={
            <span className="flex gap-3">
              <Link href="/risks/heatmap" className="text-xs text-brand-700 hover:underline">Heat map →</Link>
              {user.permissions.has("risk.edit") && (
                <Link href="/risks/register/new" className="text-xs text-brand-700 hover:underline">+ New risk</Link>
              )}
            </span>
          }
        >
          {priority.length === 0 ? (
            <EmptyState icon="◇" text="No risks recorded yet." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {priority.map((r) => {
                const cs = currentScore(r);
                return (
                  <li key={r.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={`/risks/register/${r.id}`} className="text-sm font-medium text-brand-700 hover:underline flex-1 min-w-[200px]">
                      {r.code ? `${r.code} · ` : ""}
                      {r.title}
                    </Link>
                    <span className="text-xs text-gray-500">{r.department_name ?? "No department"}</span>
                    <ScoreBadge
                      likelihood={cs.basis === "residual" ? r.residual_likelihood : r.inherent_likelihood}
                      impact={cs.basis === "residual" ? r.residual_impact : r.inherent_impact}
                      cfg={cfg}
                      showTolerance={cs.basis === "residual"}
                    />
                    {cs.basis === "inherent" && (
                      <span className="text-[10px] text-gray-500">inherent — residual not approved yet</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Reviews needing action" eyebrow="Approvals, requests and overdue reviews">
            {pendingApproval.length + reviewRequested.length + overdueReviews.length === 0 ? (
              <EmptyState icon="✓" text="Nothing waiting." />
            ) : (
              <ul className="space-y-2 text-sm">
                {[...pendingApproval, ...reviewRequested, ...overdueReviews.filter((r) => !r.open_review_id)]
                  .slice(0, 8)
                  .map((r) => (
                    <li key={`${r.id}-${r.open_review_status ?? "due"}`} className="flex items-center gap-2">
                      <Link href={`/risks/register/${r.id}?tab=assessments`} className="text-brand-700 hover:underline truncate flex-1">
                        {r.code ? `${r.code} · ` : ""}
                        {r.title}
                      </Link>
                      <span className="text-[11px] text-gray-600 whitespace-nowrap">
                        {r.open_review_status === "pending"
                          ? "Awaiting approval"
                          : r.open_review_status
                            ? "Review requested"
                            : `Review overdue (${fmtDate(r.next_review_date)})`}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </Card>

          <Card title="Open treatments" eyebrow="Nearest deadline first">
            {treatments.length === 0 ? (
              <EmptyState icon="✓" text="No open treatments." />
            ) : (
              <ul className="space-y-2 text-sm">
                {treatments.slice(0, 6).map((t) => (
                  <li key={t.id} className="flex items-center gap-2">
                    <Link href={`/risks/treatments/${t.id}`} className="text-brand-700 hover:underline truncate flex-1">
                      {t.code ? `${t.code} · ` : ""}
                      {t.title}
                    </Link>
                    <span className={`text-[11px] whitespace-nowrap ${t.due_date && t.due_date < today ? "text-red-700 font-semibold" : "text-gray-600"}`}>
                      {TREATMENT_STATUS_LABEL[t.status]} · {t.due_date ? `due ${t.due_date}` : "no deadline"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </Workspace>
  );
}
