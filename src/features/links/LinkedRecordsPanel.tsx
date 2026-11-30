import "server-only";
import { getUserScope } from "@/lib/auth/access";
import { getLinkedRecords, type LinkedKind } from "./linkedRecords";
import LinkedRecordsTrail from "./LinkedRecordsTrail";

/**
 * Server component: resolves the trail for one record under the viewer's
 * own permissions and renders it. Drop it on any record page after the
 * page's own access check.
 */
export default async function LinkedRecordsPanel({
  kind,
  id,
  user,
}: {
  kind: LinkedKind;
  id: number;
  user: { id: number; permissions: ReadonlySet<string> };
}) {
  const scope = await getUserScope(user.id, user);
  const groups = await getLinkedRecords(kind, id, {
    id: user.id,
    permissions: user.permissions,
    fullScope: scope.full,
    departmentIds: scope.departmentIds,
  });
  return (
    <LinkedRecordsTrail
      current={kind}
      groups={groups}
      canOpenLibrary={user.permissions.has("grc.view")}
    />
  );
}
