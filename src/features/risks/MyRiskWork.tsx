import "server-only";
import Link from "next/link";
import type { AuthUser } from "@/lib/auth/guard";
import { queryAll } from "@/lib/db";
import { riskVisibleSql, listOpenTreatments } from "./repository";
import { riskViewer } from "./viewer";
import { TREATMENT_STATUS_LABEL, SOURCE_LABEL, type AssessmentSource, type TreatmentStatus } from "./rules";

/**
 * Risk work assigned to the signed-in user, for My Work:
 *  - treatments they own that are still open;
 *  - reviews requested or returned on risks they own;
 *  - assessments and treatment decisions waiting for them as an approver;
 *  - treatments waiting for them as a verifier;
 *  - indicators they own whose latest value breaches the threshold.
 * Hidden entirely when there is nothing to do.
 */
export default async function MyRiskWork({ user }: { user: AuthUser }) {
  const viewer = await riskViewer(user);
  const today = new Date().toISOString().slice(0, 10);

  const myTreatments = await listOpenTreatments(viewer, user.id);

  const reviews = await queryAll<{ id: number; code: string | null; title: string; status: string; source: AssessmentSource }>(
    `SELECT r.id, r.code, r.title, a.status, a.source
     FROM risks r
     JOIN risk_assessments a ON a.risk_id = r.id AND a.status IN ('draft','returned')
     WHERE r.owner_id = $1 AND r.status <> 'closed'
     ORDER BY a.id`,
    [user.id]
  );

  let approvals: { risk_id: number; code: string | null; title: string; what: string }[] = [];
  if (user.permissions.has("risk.approve")) {
    const params: unknown[] = [user.id];
    const vis = riskVisibleSql("r", viewer, params);
    approvals = await queryAll(
      `SELECT r.id AS risk_id, r.code, r.title, N'Reassessment to approve' AS what
       FROM risk_assessments a JOIN risks r ON r.id = a.risk_id
       WHERE a.status = 'pending' AND (a.submitted_by IS NULL OR a.submitted_by <> $1) AND ${vis}
       UNION ALL
       SELECT r.id, t.code, t.title, N'Treatment decision'
       FROM risk_treatments t JOIN risks r ON r.id = t.risk_id
       WHERE t.status = 'proposed' AND (t.created_by IS NULL OR t.created_by <> $1) AND ${vis}`,
      params
    );
  }

  let verifications: { id: number; code: string | null; title: string }[] = [];
  if (user.permissions.has("risk.verify")) {
    const params: unknown[] = [user.id];
    const vis = riskVisibleSql("r", viewer, params);
    verifications = await queryAll(
      `SELECT t.id, t.code, t.title FROM risk_treatments t JOIN risks r ON r.id = t.risk_id
       WHERE t.status = 'pending_verification'
         AND (t.owner_id IS NULL OR t.owner_id <> $1)
         AND (t.submitted_by IS NULL OR t.submitted_by <> $1) AND ${vis}`,
      params
    );
  }

  const breaches = await queryAll<{ id: number; risk_id: number; code: string | null; name: string }>(
    `SELECT ind.id, ind.risk_id, ind.code, ind.name
     FROM risk_indicators ind
     CROSS APPLY (SELECT TOP 1 is_breach FROM risk_indicator_observations o
                  WHERE o.indicator_id = ind.id ORDER BY o.observed_on DESC, o.id DESC) lo
     WHERE ind.owner_id = $1 AND ind.is_active = 1 AND lo.is_breach = 1`,
    [user.id]
  );

  const total = myTreatments.length + reviews.length + approvals.length + verifications.length + breaches.length;
  if (total === 0) return null;

  return (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 mb-6" aria-label="My risk work">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold">Risk Management</div>
          <h3 className="text-sm font-semibold text-gray-800">My risk work ({total})</h3>
        </div>
        <Link href="/risks/reviews" className="text-xs text-brand-700 hover:underline">All risk reviews →</Link>
      </div>
      <ul className="divide-y divide-gray-100 text-sm">
        {approvals.map((a, i) => (
          <li key={`ap-${i}`} className="py-2 flex flex-wrap gap-2">
            <span className="text-[10px] px-1.5 py-0.5 rounded border bg-purple-50 text-purple-700 border-purple-200">{a.what}</span>
            <Link href={`/risks/register/${a.risk_id}?tab=${a.what.startsWith("Treatment") ? "actions" : "assessments"}`} className="text-brand-700 hover:underline">
              {a.code} · {a.title}
            </Link>
          </li>
        ))}
        {verifications.map((t) => (
          <li key={`v-${t.id}`} className="py-2 flex flex-wrap gap-2">
            <span className="text-[10px] px-1.5 py-0.5 rounded border bg-purple-50 text-purple-700 border-purple-200">Verify treatment</span>
            <Link href={`/risks/treatments/${t.id}`} className="text-brand-700 hover:underline">{t.code} · {t.title}</Link>
          </li>
        ))}
        {reviews.map((r) => (
          <li key={`rv-${r.id}`} className="py-2 flex flex-wrap gap-2">
            <span className="text-[10px] px-1.5 py-0.5 rounded border bg-amber-50 text-amber-800 border-amber-200">
              {r.status === "returned" ? "Assessment returned" : "Review requested"}
            </span>
            <Link href={`/risks/register/${r.id}?tab=assessments`} className="text-brand-700 hover:underline">{r.code} · {r.title}</Link>
            <span className="text-[11px] text-gray-500">{SOURCE_LABEL[r.source]}</span>
          </li>
        ))}
        {myTreatments.map((t) => (
          <li key={`t-${t.id}`} className="py-2 flex flex-wrap gap-2">
            <span className="text-[10px] px-1.5 py-0.5 rounded border bg-sky-50 text-sky-700 border-sky-200">My treatment</span>
            <Link href={`/risks/treatments/${t.id}`} className="text-brand-700 hover:underline">{t.code} · {t.title}</Link>
            <span className={`text-[11px] ${t.due_date && t.due_date < today ? "text-red-700 font-semibold" : "text-gray-500"}`}>
              {TREATMENT_STATUS_LABEL[t.status as TreatmentStatus]} · {t.due_date ? `due ${t.due_date}` : "no deadline"}
            </span>
          </li>
        ))}
        {breaches.map((b) => (
          <li key={`b-${b.id}`} className="py-2 flex flex-wrap gap-2">
            <span className="text-[10px] px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-200">Indicator breach</span>
            <Link href={`/risks/register/${b.risk_id}?tab=signals`} className="text-brand-700 hover:underline">{b.code} · {b.name}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
