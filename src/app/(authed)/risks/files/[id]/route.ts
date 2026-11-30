import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/guard";
import { getRisk, getRiskFile, ownsTreatmentOf } from "@/features/risks/repository";
import { riskViewer } from "@/features/risks/viewer";
import { canViewRisk } from "@/features/risks/rules";

/**
 * Download one piece of risk evidence. Served only to users who may view
 * the risk it belongs to (same rule as the risk page); 404 otherwise, so
 * the id of a file someone can't see reveals nothing.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new NextResponse("Not found", { status: 404 });
  const file = await getRiskFile(id);
  if (!file) return new NextResponse("Not found", { status: 404 });
  const risk = await getRisk(file.risk_id);
  if (!risk) return new NextResponse("Not found", { status: 404 });
  const viewer = await riskViewer(user);
  if (!canViewRisk(viewer, risk, { ownsTreatment: await ownsTreatmentOf(risk.id, user.id) })) {
    return new NextResponse("Not found", { status: 404 });
  }
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(file.file_url);
  if (!m) return new NextResponse("Not found", { status: 404 });
  const body = m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]), "utf8");
  const safeName = file.file_name.replace(/[\r\n"\\]/g, "_");
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": file.file_mime || m[1] || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.file_name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
