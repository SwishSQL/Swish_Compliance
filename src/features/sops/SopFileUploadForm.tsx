"use client";

import { useState, useTransition } from "react";
import FilePicker from "./FilePicker";
import { addSopAttachmentsAction, removeSopAttachmentAction } from "./actions";

type Notice = { ok: boolean; message: string } | null;

/**
 * Show the SOP's files section again, freshly loaded, with a message. A
 * full page load on purpose: an in-app refresh (router.refresh or an
 * action redirect back to the same page) fetched the new data but left the
 * old list on screen.
 */
function reloadFilesSection(sopId: number, saved: string) {
  const target = `/sops/${sopId}?tab=overview&saved=${saved}`;
  if (window.location.pathname + window.location.search === target) {
    window.location.reload();
  } else {
    window.location.assign(`${target}#files`);
  }
}

function NoticeBox({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <div
      role="status"
      className={`rounded-lg border px-3 py-2 text-sm ${
        notice.ok
          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
          : "border-red-200 bg-red-50 text-red-800"
      }`}
    >
      {notice.message}
    </div>
  );
}

/**
 * Upload one or more files to a SOP. On success the page is loaded again
 * with the new files; on failure the reason is shown under the form and the
 * picked files stay so the user can fix the choice.
 */
export default function SopFileUploadForm({ sopId }: { sopId: number }) {
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const picked = formData.getAll("attachment_file").filter((f) => f instanceof File && f.size > 0);
    if (picked.length === 0) {
      setNotice({ ok: false, message: "Pick at least one file to upload." });
      return;
    }
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await addSopAttachmentsAction(formData);
        if (result.ok) reloadFilesSection(sopId, "files");
        else setNotice(result);
      } catch {
        setNotice({ ok: false, message: "The upload failed. Check the file sizes and try again." });
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="id" value={sopId} />
      <FilePicker name="attachment_file" multiple />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="bg-brand-700 hover:bg-brand-800 disabled:opacity-60 text-white px-4 py-2 rounded-lg text-sm font-medium"
        >
          {pending ? "Uploading…" : "Upload files"}
        </button>
      </div>
      <NoticeBox notice={notice} />
    </form>
  );
}

/** Remove one file from a SOP, after a confirmation. */
export function RemoveSopFileButton({
  sopId,
  attachmentId,
  fileName,
}: {
  sopId: number;
  attachmentId: number;
  fileName: string;
}) {
  const [pending, startTransition] = useTransition();

  function onClick() {
    if (!window.confirm(`Remove "${fileName}" from this SOP? The removal is recorded in the history.`)) return;
    const formData = new FormData();
    formData.set("id", String(sopId));
    formData.set("attachment_id", String(attachmentId));
    startTransition(async () => {
      try {
        const result = await removeSopAttachmentAction(formData);
        if (result.ok) reloadFilesSection(sopId, "file_removed");
        else window.alert(result.message);
      } catch {
        window.alert("The file could not be removed. Try again.");
      }
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="text-red-600 hover:text-red-800 hover:underline disabled:opacity-60"
    >
      {pending ? "Removing…" : "Remove"}
    </button>
  );
}
