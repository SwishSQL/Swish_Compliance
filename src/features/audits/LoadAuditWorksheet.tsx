"use client";

import { useState, useTransition } from "react";
import { loadAuditWorksheetAction, previewAuditWorksheetAction } from "./actions";

type Preview = NonNullable<Awaited<ReturnType<typeof previewAuditWorksheetAction>>["preview"]>;

export default function LoadAuditWorksheet({ auditId }: { auditId: number }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  function inspectScope() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await previewAuditWorksheetAction(auditId);
        if (result.preview?.checklists.length) setPreview(result.preview);
        else setError(result.error ?? "No active checklist questions were found for the saved scope.");
      } catch {
        setError("The worksheet preview could not be loaded.");
      }
    });
  }

  function loadQuestions() {
    if (!preview) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await loadAuditWorksheetAction(auditId, preview.scopeKey);
        if (result.error) {
          setPreview(null);
          setError(result.error);
        }
      } catch {
        setError("The checklist questions could not be loaded.");
      }
    });
  }

  return (
    <div className="space-y-3">
      {!preview ? (
        <button type="button" disabled={busy} onClick={inspectScope}
          className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Checking scope…" : "Preview checklist questions"}
        </button>
      ) : (
        <>
          {preview.tests.length > 0 && (
            <p className="text-sm text-gray-600">Tests: {preview.tests.map((test) => test.name).join(", ")}</p>
          )}
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {preview.checklists.map((checklist) => (
              <li key={checklist.id} className="flex justify-between gap-3 px-3 py-2 text-sm">
                <span>{checklist.name}</span>
                <span className="shrink-0 text-gray-600">{checklist.question_count} questions</span>
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} onClick={loadQuestions}
            className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {busy ? "Loading questions…" : "Load checklist questions"}
          </button>
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
