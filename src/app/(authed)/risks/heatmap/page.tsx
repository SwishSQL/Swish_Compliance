import Link from "next/link";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { getRiskConfig, listRisks } from "@/features/risks/repository";
import { riskViewer } from "@/features/risks/viewer";
import { BAND_LABEL, bandFor, bandRanges, withinTolerance } from "@/features/risks/rules";
import { BAND_CELL, BAND_TONE, Card, RiskNav, ScoreBadge } from "@/features/risks/ui";

type View = "residual" | "inherent" | "target";
const VIEWS: { key: View; label: string; help: string }[] = [
  { key: "residual", label: "Approved residual", help: "Only risks with an approved assessment are plotted." },
  { key: "inherent", label: "Inherent", help: "Before any controls." },
  { key: "target", label: "Target", help: "Where the treatments should bring each risk." },
];

export default async function HeatMapPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; l?: string; i?: string }>;
}) {
  const user = await requireUser();
  const viewer = await riskViewer(user);
  const sp = await searchParams;
  const view: View = sp.view === "inherent" || sp.view === "target" ? sp.view : "residual";
  const [cfg, all] = await Promise.all([getRiskConfig(), listRisks(viewer)]);
  const risks = all.filter((r) => r.status !== "closed");

  const pos = (r: (typeof risks)[number]): [number, number] | null =>
    view === "inherent"
      ? [r.inherent_likelihood, r.inherent_impact]
      : view === "target"
        ? [r.target_likelihood, r.target_impact]
        : r.residual_likelihood !== null && r.residual_impact !== null
          ? [r.residual_likelihood, r.residual_impact]
          : null;
  const plotted = risks.map((r) => ({ r, p: pos(r) })).filter((x): x is { r: (typeof risks)[number]; p: [number, number] } => x.p !== null);
  const unplotted = risks.length - plotted.length;

  const selL = Number(sp.l);
  const selI = Number(sp.i);
  const hasSel = Number.isInteger(selL) && Number.isInteger(selI) && selL >= 1 && selI >= 1 && selL <= cfg.scale && selI <= cfg.scale;
  const listed = hasSel ? plotted.filter((x) => x.p[0] === selL && x.p[1] === selI) : plotted;
  const scale = Array.from({ length: cfg.scale }, (_, k) => k + 1);

  return (
    <Workspace
      section="Risk Management / Heat map"
      subtitle="Where the risks sit on the likelihood × impact matrix, against tolerance"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/heatmap" canConfigure={user.permissions.has("risk.configure")} />

      <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="Score shown">
        {VIEWS.map((v) => (
          <Link
            key={v.key}
            href={`/risks/heatmap?view=${v.key}`}
            aria-current={view === v.key ? "true" : undefined}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${view === v.key ? "bg-brand-700 text-white border-brand-700" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"}`}
          >
            {v.label}
          </Link>
        ))}
        <span className="text-xs text-gray-500 self-center ml-2">{VIEWS.find((v) => v.key === view)!.help}</span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[auto_1fr] gap-4">
        <Card title={`${cfg.scale} × ${cfg.scale} matrix`} eyebrow="Click a cell to list its risks">
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1">
              <tbody>
                {[...scale].reverse().map((impact) => (
                  <tr key={impact}>
                    <th scope="row" className="text-[10px] text-gray-500 font-medium text-right pr-1 w-24">
                      {impact} · {cfg.impactLabels[impact - 1]}
                    </th>
                    {scale.map((l) => {
                      const score = l * impact;
                      const band = bandFor(score, cfg);
                      const n = plotted.filter((x) => x.p[0] === l && x.p[1] === impact).length;
                      const selected = hasSel && selL === l && selI === impact;
                      const over = !withinTolerance(score, cfg);
                      return (
                        <td key={l} className="p-0">
                          <Link
                            href={selected ? `/risks/heatmap?view=${view}` : `/risks/heatmap?view=${view}&l=${l}&i=${impact}`}
                            aria-pressed={selected}
                            aria-label={`Likelihood ${l}, impact ${impact}: score ${score}, ${BAND_LABEL[band]}, ${n} risk${n === 1 ? "" : "s"}${over ? ", above tolerance" : ""}`}
                            className={`flex flex-col items-center justify-center w-16 h-14 rounded-lg text-gray-900 ${BAND_CELL[band]} ${selected ? "ring-2 ring-brand-800 ring-offset-1" : ""} ${over ? "border-2 border-dashed border-red-500/60" : "border border-transparent"}`}
                          >
                            <span className="text-[10px] opacity-70 tabular-nums">{score}</span>
                            <span className="text-base font-bold tabular-nums leading-none">{n || ""}</span>
                          </Link>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr>
                  <td />
                  {scale.map((l) => (
                    <th key={l} scope="col" className="text-[10px] text-gray-500 font-medium pt-1 w-16 align-top">
                      {l} · {cfg.likelihoodLabels[l - 1]}
                    </th>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="text-[10px] text-gray-500 mt-2 flex flex-wrap gap-x-4 gap-y-1">
            <span>↑ Impact · → Likelihood</span>
            {bandRanges(cfg).map((b) => (
              <span key={b.band} className="inline-flex items-center gap-1">
                <span className={`w-3 h-3 rounded ${BAND_CELL[b.band]}`} /> {BAND_LABEL[b.band]} {b.from}–{b.to}
              </span>
            ))}
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded border-2 border-dashed border-red-500/60" /> Above tolerance (&gt; {cfg.toleranceMax})
            </span>
          </div>
        </Card>

        <div className="space-y-4">
          <Card
            title={hasSel ? `Risks at likelihood ${selL} × impact ${selI}` : "Risks on the map"}
            right={hasSel ? <Link href={`/risks/heatmap?view=${view}`} className="text-xs text-brand-700 hover:underline">Clear cell</Link> : undefined}
          >
            {listed.length === 0 ? (
              <p className="text-sm text-gray-400">No risks {hasSel ? "in this cell" : "to plot"}.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {listed
                  .sort((a, b) => b.p[0] * b.p[1] - a.p[0] * a.p[1])
                  .map(({ r, p }) => (
                    <li key={r.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
                      <Link href={`/risks/register/${r.id}`} className="text-brand-700 hover:underline flex-1 min-w-[200px]">
                        {r.code} · {r.title}
                      </Link>
                      <span className="text-xs text-gray-500">{r.department_name ?? "—"}</span>
                      <ScoreBadge likelihood={p[0]} impact={p[1]} cfg={cfg} showTolerance={view === "residual"} />
                    </li>
                  ))}
              </ul>
            )}
            {view === "residual" && unplotted > 0 && (
              <p className="text-xs text-gray-500 mt-3">
                {unplotted} risk{unplotted === 1 ? " has" : "s have"} no approved residual score yet and {unplotted === 1 ? "is" : "are"} not plotted.
              </p>
            )}
          </Card>

          <Card title="Risk appetite and tolerance" eyebrow="From the matrix settings">
            <ul className="text-sm space-y-1.5">
              <li>Tolerance: an <b>approved residual</b> score of <b>{cfg.toleranceMax}</b> or less is within tolerance.</li>
              <li>Above tolerance needs a treatment (mitigate, avoid, transfer) or an approved acceptance decision.</li>
              <li>Score = likelihood × impact, each rated 1–{cfg.scale}.</li>
            </ul>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {bandRanges(cfg).map((b) => (
                <span key={b.band} className={`text-[11px] px-2 py-0.5 rounded-full border ${BAND_TONE[b.band]}`}>
                  {BAND_LABEL[b.band]} {b.from}–{b.to}
                </span>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </Workspace>
  );
}
