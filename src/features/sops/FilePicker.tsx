"use client";

import { useRef, useState } from "react";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const ACCEPT = [
  // Images
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  // PDF
  "application/pdf",
  // Word
  ".doc",
  ".docx",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // Excel
  ".xls",
  ".xlsx",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  // PowerPoint
  ".ppt",
  ".pptx",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Plain text & CSV
  "text/plain",
  "text/csv",
].join(",");

function iconFor(mime: string): string {
  if (mime.startsWith("image/")) return "🖼️";
  if (mime === "application/pdf") return "📄";
  if (mime.includes("word")) return "📝";
  if (mime.includes("excel") || mime.includes("spreadsheet")) return "📊";
  if (mime.includes("powerpoint") || mime.includes("presentation")) return "📑";
  if (mime.startsWith("text/")) return "📃";
  return "📎";
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const MAX_BATCH_BYTES = 25 * 1024 * 1024; // keep in step with MAX_UPLOAD_BATCH_BYTES

type Picked = {
  file: File;
  imagePreview: string | null;
};

function readPreview(file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * File input with drag & drop and a preview. With `multiple`, several
 * files can be picked (and added in more than one go); each can be taken
 * off the list before the form is sent. The real <input type="file"> keeps
 * the chosen files, so the form posts them under `name` as usual.
 */
export default function FilePicker({
  name = "attachment_file",
  multiple = false,
}: {
  name?: string;
  multiple?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [error, setError] = useState<string | null>(null);

  function pick() {
    inputRef.current?.click();
  }

  /** Put `files` into the real input, so they are what the form sends. */
  function syncInput(files: File[]) {
    if (!inputRef.current) return;
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    inputRef.current.files = dt.files;
  }

  async function accept(incoming: File[], keepExisting: boolean) {
    const problems: string[] = [];
    const fresh = incoming.filter((f) => {
      if (f.size > MAX_BYTES) {
        problems.push(`"${f.name}" is too large (${humanSize(f.size)}). Max 10 MB per file.`);
        return false;
      }
      return true;
    });
    let next: File[] = multiple
      ? [...(keepExisting ? picked.map((p) => p.file) : []), ...fresh]
      : fresh.slice(0, 1);
    // Picking the same file twice adds it once.
    next = next.filter(
      (f, i) => next.findIndex((g) => g.name === f.name && g.size === f.size && g.lastModified === f.lastModified) === i
    );
    const total = next.reduce((sum, f) => sum + f.size, 0);
    if (total > MAX_BATCH_BYTES) {
      problems.push(
        `Together these files are ${humanSize(total)}. Up to 25 MB can be sent at once — upload the rest after saving.`
      );
      next = keepExisting ? picked.map((p) => p.file) : [];
    }
    setError(problems.length ? problems.join(" ") : null);
    syncInput(next);
    const previews = await Promise.all(next.map(readPreview));
    setPicked(next.map((file, i) => ({ file, imagePreview: previews[i] })));
  }

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    // The browser replaced the input's files with the new choice; add them
    // to what was already picked.
    void accept(Array.from(e.target.files ?? []), true);
  }

  function removeAt(index: number) {
    const next = picked.filter((_, i) => i !== index);
    syncInput(next.map((p) => p.file));
    setPicked(next);
    setError(null);
  }

  function reset() {
    syncInput([]);
    setPicked([]);
    setError(null);
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;
    void accept(files, true);
  }

  const dropZone = (compact: boolean) => (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
      onClick={pick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick();
        }
      }}
      className={`border-2 border-dashed border-gray-300 rounded-lg text-center cursor-pointer hover:border-brand-500 hover:bg-brand-50/30 transition-colors ${
        compact ? "p-3" : "p-6"
      }`}
    >
      {!compact && <div className="text-3xl mb-2">📎</div>}
      <div className="text-sm font-medium text-gray-700">
        {compact
          ? "+ Add more files"
          : multiple
            ? "Drop files here, or click to pick (several at once is fine)"
            : "Drop a file here, or click to pick"}
      </div>
      {!compact && (
        <div className="text-xs text-gray-500 mt-1">
          PDF · Word · Excel · PowerPoint · Image · CSV · TXT — up to 10 MB each
          {multiple ? ", 25 MB per upload" : ""}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        name={name}
        accept={ACCEPT}
        multiple={multiple}
        onChange={onChange}
        className="hidden"
      />

      {picked.length > 0 && (
        <ul className="space-y-2">
          {picked.map((p, i) => (
            <li
              key={`${p.file.name}-${p.file.size}-${p.file.lastModified}`}
              className="border border-gray-200 rounded-lg p-3 bg-white flex items-center gap-3"
            >
              {p.imagePreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.imagePreview}
                  alt="preview"
                  className="w-12 h-12 object-cover rounded-md border border-gray-200 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-md border border-gray-200 bg-gray-50 flex items-center justify-center text-2xl shrink-0">
                  {iconFor(p.file.type)}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-gray-900 truncate">{p.file.name}</div>
                <div className="text-xs text-gray-500 mt-0.5">
                  {humanSize(p.file.size)} · {p.file.type || "unknown type"}
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                {!multiple && (
                  <button
                    type="button"
                    onClick={pick}
                    className="text-xs px-3 py-1 border border-gray-300 hover:bg-gray-50 rounded-md"
                  >
                    Replace
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => (multiple ? removeAt(i) : reset())}
                  className="text-xs px-3 py-1 border border-red-200 text-red-600 hover:bg-red-50 rounded-md"
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {picked.length === 0 ? dropZone(false) : multiple ? dropZone(true) : null}

      {multiple && picked.length > 1 && (
        <div className="text-xs text-gray-500">
          {picked.length} files selected · {humanSize(picked.reduce((sum, p) => sum + p.file.size, 0))}
        </div>
      )}

      {error && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          {error}
        </div>
      )}
    </div>
  );
}
