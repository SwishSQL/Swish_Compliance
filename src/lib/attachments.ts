import "server-only";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Most bytes of files one form may send together. Server Actions accept a
 * 30 MB body (next.config.ts) and IIS refuses requests over ~28.6 MB by
 * default (requestLimits maxAllowedContentLength = 30,000,000), so a batch
 * stays below both; bigger sets are uploaded in several goes.
 */
export const MAX_UPLOAD_BATCH_BYTES = 25 * 1024 * 1024; // 25 MB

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

/**
 * Files that could run code when opened from the app (web pages, scripts,
 * programs). Everything else is accepted as evidence: PDFs, Office files,
 * images, archives, audio / video, text and so on.
 */
const BLOCKED_EXTENSIONS = new Set([
  "exe", "msi", "msp", "bat", "cmd", "com", "scr", "pif", "cpl", "dll", "sys",
  "ps1", "psm1", "vbs", "vbe", "js", "mjs", "cjs", "jse", "wsf", "wsh", "hta",
  "jar", "sh", "bash", "php", "asp", "aspx", "jsp", "cgi", "lnk", "reg", "inf",
  "html", "htm", "xhtml", "shtml", "svg", "svgz", "xml", "xsl", "mht", "mhtml",
]);
const BLOCKED_MIMES = new Set([
  "text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml",
  "application/javascript", "text/javascript", "application/x-msdownload",
  "application/x-msdos-program", "application/x-sh", "application/java-archive",
]);

export const BLOCKED_FILE_MESSAGE =
  "Web pages, scripts and programs can't be attached. Any other file up to 10 MB can.";

/** The stored type for an upload, or null when it isn't allowed. */
export function resolveAttachmentMime(name: string, type: string): string | null {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (BLOCKED_EXTENSIONS.has(ext) || BLOCKED_MIMES.has(type.toLowerCase())) return null;
  if (ALLOWED_ATTACHMENT_MIMES.has(type)) return type;
  if (type === "" || type === "application/octet-stream") {
    return SPREADSHEET_MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
  }
  // Any other ordinary type (zip, mp4, heic, msg, ...) is fine as evidence.
  return /^[a-z]+\/[a-z0-9.+-]+$/i.test(type) ? type : "application/octet-stream";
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
    throw new Error(`"${entry.name}": ${BLOCKED_FILE_MESSAGE}`);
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
      throw new Error(`"${entry.name}": ${BLOCKED_FILE_MESSAGE}`);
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
