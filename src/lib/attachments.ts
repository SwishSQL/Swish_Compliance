import "server-only";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  // Images
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  // PDF
  "application/pdf",
  // Word
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // Excel
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.binary.macroEnabled.12", // .xlsb
  "application/vnd.oasis.opendocument.spreadsheet", // .ods
  // PowerPoint
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Plain text & CSV
  "text/plain",
  "text/csv",
]);

/**
 * Spreadsheet extensions accepted when the browser sends no usable type —
 * common for .xlsb / .ods / .csv, which many machines report as "" or
 * application/octet-stream. Only these extensions get the fallback; every
 * other file must still carry an allowed type.
 */
const SPREADSHEET_MIME_BY_EXTENSION: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  xlsb: "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  csv: "text/csv",
};

/** The stored type for an upload, or null when it isn't allowed. */
export function resolveAttachmentMime(name: string, type: string): string | null {
  if (ALLOWED_ATTACHMENT_MIMES.has(type)) return type;
  if (type === "" || type === "application/octet-stream") {
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    return SPREADSHEET_MIME_BY_EXTENSION[ext] ?? null;
  }
  return null;
}

export type ExtractedFile = {
  dataUrl: string;
  name: string;
  mime: string;
} | null;

/**
 * Read a single File from a FormData field, validate it, and produce a
 * base64 data URL plus original name + mime for storage. Returns null when
 * the field is missing or empty. Throws a clear error when the file is too
 * large or of an unsupported type.
 */
export async function extractAttachment(
  formData: FormData,
  fieldName: string
): Promise<ExtractedFile> {
  const entry = formData.get(fieldName);
  if (!(entry instanceof File)) return null;
  if (entry.size === 0) return null;
  if (entry.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `File is too large. Max ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB.`
    );
  }
  const mime = resolveAttachmentMime(entry.name, entry.type);
  if (!mime) {
    throw new Error(
      `Unsupported file type "${entry.type || "unknown"}". ` +
        `Allowed: PDF, Word, Excel, PowerPoint, image, text, CSV.`
    );
  }
  const buffer = Buffer.from(await entry.arrayBuffer());
  return {
    dataUrl: `data:${mime};base64,${buffer.toString("base64")}`,
    name: entry.name || "attachment",
    mime,
  };
}

/**
 * Plural variant — pull every File entry under the same field name and
 * validate each. <input type="file" multiple> posts multiple entries
 * under the same name; formData.getAll() returns the array.
 *
 * Validation is done per-file so a 6-file upload where ONE file is over
 * the limit fails with a clear error and the other 5 are not silently
 * dropped at the storage layer.
 *
 * Includes `size` so the caller (and the audit_attachments table) can
 * record how big each file was.
 */
export type ExtractedMultiFile = {
  dataUrl: string;
  name: string;
  mime: string;
  size: number;
};

export async function extractAttachments(
  formData: FormData,
  fieldName: string
): Promise<ExtractedMultiFile[]> {
  const entries = formData.getAll(fieldName);
  const out: ExtractedMultiFile[] = [];
  for (const entry of entries) {
    if (!(entry instanceof File)) continue;
    if (entry.size === 0) continue;
    if (entry.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `"${entry.name}" is too large. Max ${Math.round(
          MAX_ATTACHMENT_BYTES / 1024 / 1024
        )} MB per file.`
      );
    }
    const mime = resolveAttachmentMime(entry.name, entry.type);
    if (!mime) {
      throw new Error(
        `"${entry.name}" has unsupported type "${entry.type || "unknown"}". ` +
          `Allowed: PDF, Word, Excel (.xlsx, .xls, .xlsb, .ods), PowerPoint, image, text, CSV.`
      );
    }
    const buffer = Buffer.from(await entry.arrayBuffer());
    out.push({
      dataUrl: `data:${mime};base64,${buffer.toString("base64")}`,
      name: entry.name || "attachment",
      mime,
      size: entry.size,
    });
  }
  return out;
}
