import "server-only";
import { getUserScope } from "@/lib/auth/access";
import type { AuthUser } from "@/lib/auth/guard";
import type { RiskActor } from "./rules";

/** The risk-access actor for a signed-in user. */
export async function riskViewer(user: AuthUser): Promise<RiskActor> {
  const scope = await getUserScope(user.id, user);
  return {
    id: user.id,
    permissions: user.permissions,
    fullScope: scope.full,
    departmentIds: scope.departmentIds,
  };
}

/** Read ?ok= / ?error= flash messages (short, plain text). */
export function flashFrom(sp: { ok?: string; error?: string }): { ok?: string; error?: string } {
  const clip = (s?: string) => (s ? s.slice(0, 300) : undefined);
  return { ok: clip(sp.ok), error: clip(sp.error) };
}
