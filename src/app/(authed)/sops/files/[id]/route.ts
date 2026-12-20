import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/guard";
import { getUserScope } from "@/lib/auth/access";
import { getSopAttachment, getSopById } from "@/features/sops/repository";
import { canViewSop } from "@/features/sops/types";

/** Types a browser may show in a tab instead of downloading (?inline=1). */
const INLINE_MIMES = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Download (or, with ?inline=1, open) one file of a SOP. Served only to
 * users who may view that SOP (same rule as the SOP page); 404 otherwise,
 * so the id of a file someone can't see reveals nothing.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new NextResponse("Not found", { status: 404 });
  const file = await getSopAttachment(id);
  if (!file) return new NextResponse("Not found", { status: 404 });
  const sop = await getSopById(file.sop_id);
  if (!sop) return new NextResponse("Not found", { status: 404 });
  const scope = await getUserScope(user.id, user);
  const actor = {
    id: user.id,
    permissions: user.permissions,
    departmentIds: scope.departmentIds,
    fullScope: scope.full,
  };
  if (!canViewSop(actor, sop)) return new NextResponse("Not found", { status: 404 });

  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(file.data_url);
  if (!m) return new NextResponse("Not found", { status: 404 });
  const body = m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]), "utf8");
  const mime = file.file_mime || m[1] || "application/octet-stream";
  const inline = new URL(req.url).searchParams.get("inline") === "1" && INLINE_MIMES.has(mime);
  const safeName = file.file_name.replace(/[\r\n"\\]/g, "_");
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.file_name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
