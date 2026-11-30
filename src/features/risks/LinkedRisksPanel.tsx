import "server-only";
import Link from "next/link";
import type { AuthUser } from "@/lib/auth/guard";
import { getRiskConfig, listRisksForCapa, listRisksForControl, listRisksForSop } from "./repository";
import { riskViewer } from "./viewer";
import { ScoreBadge } from "./ui";

/**
 * "Risks" panel for the compliance side: the risks a control supports, an
 * SOP covers, or a CAPA belongs to — so users can move from Compliance to
 * Risk as easily as the other way. Only risks the viewer may open are
 * listed; the panel is omitted when there are none.
 */
export default async function LinkedRisksPanel({
  kind,
  id,
  user,
}: {
  kind: "control" | "sop" | "capa";
  id: number;
  user: AuthUser;
}) {
  const viewer = await riskViewer(user);
  const [cfg, risks] = await Promise.all([
    getRiskConfig(),
    kind === "control"
      ? listRisksForControl(id, viewer)
      : kind === "sop"
        ? listRisksForSop(id, viewer)
        : listRisksForCapa(id, viewer),
  ]);
  if (risks.length === 0) return null;
  const why =
    kind === "control"
      ? "Risks this control helps to manage"
      : kind === "sop"
        ? "Risks linked to this SOP directly or through its controls"
        : "Risks this corrective action belongs to";
  return (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 mb-4" aria-label="Linked risks">
      <div className="flex flex-wrap items-baseline gap-x-3 mb-2">
        <h3 className="text-sm font-semibold text-gray-800">Risks ({risks.length})</h3>
        <span className="text-xs text-gray-500">{why}. Scores are the approved residual.</span>
      </div>
      <ul className="divide-y divide-gray-100">
        {risks.map((r) => (
          <li key={r.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
            <Link href={`/risks/register/${r.id}?tab=controls`} className="text-brand-700 font-medium hover:underline flex-1 min-w-[200px]">
              {r.code} · {r.title}
            </Link>
            <span className="text-xs text-gray-500">{r.department_name ?? "—"} · {r.owner_name ?? "—"}</span>
            <ScoreBadge likelihood={r.residual_likelihood} impact={r.residual_impact} cfg={cfg} showTolerance />
          </li>
        ))}
      </ul>
    </section>
  );
}
