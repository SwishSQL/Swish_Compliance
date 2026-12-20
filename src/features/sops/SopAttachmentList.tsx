import { RemoveSopFileButton } from "./SopFileUploadForm";
import type { SopAttachment } from "./repository";

function iconFor(mime: string): string {
  if (mime.startsWith("image/")) return "🖼️";
  if (mime === "application/pdf") return "📄";
  if (mime.includes("word")) return "📝";
  if (mime.includes("excel") || mime.includes("spreadsheet")) return "📊";
  if (mime.includes("powerpoint") || mime.includes("presentation")) return "📑";
  if (mime.startsWith("text/")) return "📃";
  return "📎";
}

function labelFor(mime: string): string {
  if (mime.startsWith("image/")) return "Image";
  if (mime === "application/pdf") return "PDF";
  if (mime.includes("word")) return "Word document";
  if (mime.includes("excel") || mime.includes("spreadsheet")) return "Excel spreadsheet";
  if (mime.includes("powerpoint") || mime.includes("presentation")) return "PowerPoint";
  if (mime === "text/csv") return "CSV";
  if (mime.startsWith("text/")) return "Text";
  return "File";
}

function humanSize(bytes: number | null): string | null {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const OPENABLE = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * The files attached to a SOP, as cards. Clicking a card downloads the file
 * through /sops/files/:id (which applies the SOP's view rule); PDFs and
 * images also get an "Open" link that shows them in a new tab. With
 * `sopId` + `canRemove`, each card has a Remove button.
 */
export default function SopAttachmentList({
  files,
  sopId,
  canRemove = false,
}: {
  files: SopAttachment[];
  sopId: number;
  canRemove?: boolean;
}) {
  if (files.length === 0) return null;
  return (
    <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
      {files.map((f) => {
        const mime = f.file_mime ?? "";
        const size = humanSize(f.file_size);
        return (
          <li
            key={f.id}
            className="flex items-center gap-3 bg-white border border-gray-200 hover:border-brand-500 rounded-lg p-3 transition-colors min-w-0"
          >
            <a href={`/sops/files/${f.id}`} className="flex items-center gap-3 min-w-0 flex-1" title={`Download ${f.file_name}`}>
              <span className="text-3xl shrink-0">{iconFor(mime)}</span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-gray-900 truncate">{f.file_name}</span>
                <span className="block text-xs text-gray-500 truncate">
                  {labelFor(mime)}
                  {size ? ` · ${size}` : ""}
                  {f.uploaded_by_name ? ` · ${f.uploaded_by_name}` : ""}
                  {` · ${new Date(f.uploaded_at).toLocaleDateString()}`}
                </span>
              </span>
            </a>
            <span className="flex items-center gap-2 shrink-0 text-xs">
              {OPENABLE.has(mime) && (
                <a
                  href={`/sops/files/${f.id}?inline=1`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand-700 hover:underline"
                >
                  Open
                </a>
              )}
              <a href={`/sops/files/${f.id}`} className="text-brand-700 hover:underline">
                Download
              </a>
              {canRemove && <RemoveSopFileButton sopId={sopId} attachmentId={f.id} fileName={f.file_name} />}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
