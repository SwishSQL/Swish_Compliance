import "server-only";
import { notify } from "@/features/notifications/service";
import { getRisk, requestReviews, riskIdsForCapa, riskIdsForFailedAudit } from "./repository";

type Who = { id: number; displayName: string; role: string };

/**
 * Events in the compliance workflow that are evidence for a risk review.
 * They open a review request on each affected risk (the approved score
 * changes only through an approved reassessment) and tell the risk owner.
 *
 * Never throws: a problem here must not undo or block the CAPA closure or
 * audit finalization that triggered it.
 */
async function trigger(
  riskIds: number[],
  t: Parameters<typeof requestReviews>[1],
  who: Who,
  what: string
): Promise<void> {
  if (riskIds.length === 0) return;
  const opened = await requestReviews(riskIds, t, { id: who.id, displayName: who.displayName });
  for (const id of opened) {
    const risk = await getRisk(id);
    if (!risk?.owner_id) continue;
    await notify({
      audience: { userIds: [risk.owner_id] },
      actor: { id: who.id, name: who.displayName, role: who.role },
      kind: "risk:review_requested",
      title: `Risk review requested: "${risk.title}"`,
      body: `${what}. Reassess the residual score.`,
      severity: "warning",
      entity: { type: "risk", id, href: `/risks/register/${id}?tab=assessments` },
    });
  }
}

export async function onCapaClosed(capaId: number, capaLabel: string, who: Who): Promise<void> {
  try {
    await trigger(
      await riskIdsForCapa(capaId),
      { source: "capa_closed", ref: `CAPA ${capaLabel} closed`, href: `/capa/${capaId}` },
      who,
      `CAPA ${capaLabel} was verified and closed`
    );
  } catch (e) {
    console.error("[risks] review trigger after CAPA closure failed", e);
  }
}

export async function onAuditFinalized(auditId: number, who: Who): Promise<void> {
  try {
    await trigger(
      await riskIdsForFailedAudit(auditId),
      { source: "audit_failed", ref: `Audit #${auditId} failed questions on a linked control`, href: `/audits/${auditId}` },
      who,
      `Audit #${auditId} has failed questions on one of the risk's controls`
    );
  } catch (e) {
    console.error("[risks] review trigger after audit finalization failed", e);
  }
}
