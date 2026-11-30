import { requirePermission } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { saveRiskConfigAction } from "@/features/risks/actions";
import { getRiskConfig } from "@/features/risks/repository";
import { flashFrom } from "@/features/risks/viewer";
import { BAND_LABEL, bandRanges } from "@/features/risks/rules";
import { BAND_TONE, Card, Flash, RiskNav, btnPrimary, inputCls, labelCls } from "@/features/risks/ui";

export default async function RiskSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const user = await requirePermission("risk.configure");
  const cfg = await getRiskConfig();
  return (
    <Workspace
      section="Risk Management / Matrix settings"
      subtitle="Likelihood × impact matrix, rating bands, tolerance and review cycle"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/settings" canConfigure />
      <Flash {...flashFrom(await searchParams)} />
      <form action={saveRiskConfigAction} className="space-y-4 max-w-3xl">
        <Card title="Matrix and bands" eyebrow="Score = likelihood × impact">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <label className={labelCls}>
              Matrix size (3–10)
              <input type="number" name="scale" min={3} max={10} required defaultValue={cfg.scale} className={inputCls} />
            </label>
            <label className={labelCls}>
              Moderate from score
              <input type="number" name="moderate_min" min={2} required defaultValue={cfg.moderateMin} className={inputCls} />
            </label>
            <label className={labelCls}>
              High from score
              <input type="number" name="high_min" min={3} required defaultValue={cfg.highMin} className={inputCls} />
            </label>
            <label className={labelCls}>
              Critical from score
              <input type="number" name="critical_min" min={4} required defaultValue={cfg.criticalMin} className={inputCls} />
            </label>
            <label className={labelCls}>
              Tolerance — highest acceptable residual score
              <input type="number" name="tolerance_max" min={1} required defaultValue={cfg.toleranceMax} className={inputCls} />
            </label>
            <label className={labelCls}>
              Review cycle after approval (months)
              <input type="number" name="review_months" min={1} max={36} required defaultValue={cfg.reviewMonths} className={inputCls} />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3">
            <span className="text-xs text-gray-500 mr-1">Current bands:</span>
            {bandRanges(cfg).map((b) => (
              <span key={b.band} className={`text-[11px] px-2 py-0.5 rounded-full border ${BAND_TONE[b.band]}`}>
                {BAND_LABEL[b.band]} {b.from}–{b.to}
              </span>
            ))}
          </div>
        </Card>
        <Card title="Rating labels" eyebrow="One per line, lowest first — exactly as many as the matrix size">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className={labelCls}>
              Likelihood
              <textarea name="likelihood_labels" rows={cfg.scale + 1} required defaultValue={cfg.likelihoodLabels.join("\n")} className={inputCls} />
            </label>
            <label className={labelCls}>
              Impact
              <textarea name="impact_labels" rows={cfg.scale + 1} required defaultValue={cfg.impactLabels.join("\n")} className={inputCls} />
            </label>
          </div>
        </Card>
        <p className="text-xs text-gray-500">
          Changing bands or tolerance re-colours every risk immediately; approved scores themselves don&apos;t change. The matrix
          can&apos;t be made smaller than a rating already in use.
        </p>
        <button className={btnPrimary}>Save settings</button>
      </form>
    </Workspace>
  );
}
