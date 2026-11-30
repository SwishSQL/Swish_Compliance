import { requirePermission } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { createRiskAction } from "@/features/risks/actions";
import { getRiskConfig, listDepartmentOptions, listUserOptions } from "@/features/risks/repository";
import { flashFrom, riskViewer } from "@/features/risks/viewer";
import RiskContextFields from "@/features/risks/RiskContextFields";
import { Card, FileInput, Flash, RatingSelect, RiskNav, btnPrimary, inputCls, labelCls } from "@/features/risks/ui";

export default async function NewRiskPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const user = await requirePermission("risk.edit");
  const viewer = await riskViewer(user);
  const [cfg, allDepartments, users] = await Promise.all([
    getRiskConfig(),
    listDepartmentOptions(),
    listUserOptions(),
  ]);
  const departments = viewer.fullScope
    ? allDepartments
    : allDepartments.filter((d) => viewer.departmentIds.includes(d.id));

  return (
    <Workspace
      section="Risk Management / Register"
      subtitle="New risk"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/register" canConfigure={user.permissions.has("risk.configure")} />
      <Flash {...flashFrom(await searchParams)} />
      <form action={createRiskAction} encType="multipart/form-data" className="space-y-4 max-w-4xl">
        <Card title="Risk context">
          <RiskContextFields cfg={cfg} departments={departments} users={users} />
        </Card>

        <Card title="Initial assessment" eyebrow="Inherent risk is before controls; residual is with today's controls">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <RatingSelect name="inherent_likelihood" label="Inherent likelihood" labels={cfg.likelihoodLabels} />
            <RatingSelect name="inherent_impact" label="Inherent impact" labels={cfg.impactLabels} />
            <RatingSelect name="residual_likelihood" label="Residual likelihood" labels={cfg.likelihoodLabels} />
            <RatingSelect name="residual_impact" label="Residual impact" labels={cfg.impactLabels} />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className={labelCls}>
              Rationale for the residual score
              <textarea name="rationale" required rows={3} className={inputCls} placeholder="Which controls are in place and how well they work" />
            </label>
            <label className={labelCls}>
              Supporting evidence
              <textarea name="evidence_note" rows={3} className={inputCls} placeholder="Audit results, data, references" />
            </label>
            <FileInput />
          </div>
          <p className="text-xs text-gray-500 mt-3">
            The residual score is submitted for approval. Until it is approved the risk stays in Draft and
            the heat map shows no approved residual. Tolerance: residual of {cfg.toleranceMax} or less.
          </p>
        </Card>

        <button className={btnPrimary}>Create risk and submit assessment</button>
      </form>
    </Workspace>
  );
}
