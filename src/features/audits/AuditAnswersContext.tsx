"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { saveResponsesBulkAction } from "./actions";
import { evaluateCounts, parsePercentEntry, parseCount, type CountEvaluation } from "./scoring";

export type CountField = "yes" | "no" | "na";
/** How a question's answer is entered: case totals, or a percentage split. */
export type EntryMode = "counts" | "percent";

/** What the auditor has on screen for one question. The three boxes hold
 *  the raw text so a half-typed or invalid value isn't lost; `mode` says
 *  whether they are case counts or percentages. */
type AnswerState = {
  mode: EntryMode;
  yes: string;
  no: string;
  na: string;
  notes: string;
};

type Parsed = {
  /** null = all three boxes blank. */
  values: { yes: number; no: number; na: number } | null;
  invalid: boolean;
  /** Why it's invalid, for the row. */
  problem: string | null;
};

type AuditAnswersContextValue = {
  auditId: number;
  canEdit: boolean;
  get: (itemId: number) => AnswerState;
  /** Result for what is on screen right now. */
  evaluate: (itemId: number) => CountEvaluation & { invalid: boolean; problem: string | null; entered: boolean };
  setCount: (itemId: number, field: CountField, value: string) => void;
  setMode: (itemId: number, mode: EntryMode) => void;
  setNotes: (itemId: number, notes: string) => void;
  dirtyIds: number[];
  invalidIds: number[];
  answeredCount: number;
  totalCount: number;
  saving: boolean;
  error: string | null;
  savedAt: number | null;
  saveAll: () => Promise<boolean>;
};

const Ctx = createContext<AuditAnswersContextValue | null>(null);

export function useAuditAnswers(): AuditAnswersContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useAuditAnswers must be used inside <AuditAnswersProvider>");
  }
  return ctx;
}

const EMPTY: AnswerState = { mode: "counts", yes: "", no: "", na: "", notes: "" };

/** Blank boxes count as zero once any of the three is filled. */
function parseState(a: AnswerState): Parsed {
  if (a.mode === "percent") {
    const r = parsePercentEntry(a.yes, a.no, a.na);
    return { values: r.values, invalid: r.problem !== null, problem: r.problem };
  }
  const y = parseCount(a.yes);
  const n = parseCount(a.no);
  const x = parseCount(a.na);
  if (y === undefined || n === undefined || x === undefined) {
    return { values: null, invalid: true, problem: "Whole numbers only" };
  }
  if (y === null && n === null && x === null) return { values: null, invalid: false, problem: null };
  return { values: { yes: y ?? 0, no: n ?? 0, na: x ?? 0 }, invalid: false, problem: null };
}

function same(a: AnswerState, b: AnswerState): boolean {
  const pa = parseState(a).values;
  const pb = parseState(b).values;
  if (pa === null || pb === null) return pa === pb && a.notes.trim() === b.notes.trim();
  return (
    a.mode === b.mode &&
    pa.yes === pb.yes &&
    pa.no === pb.no &&
    pa.na === pb.na &&
    a.notes.trim() === b.notes.trim()
  );
}

export type AnswerSeed = {
  itemId: number;
  yesCount: number | null;
  noCount: number | null;
  naCount: number | null;
  /** Percentages when the answer was entered as a split. */
  yesPercent: number | null;
  noPercent: number | null;
  naPercent: number | null;
  notes: string | null;
};

/**
 * Holds every question's answer for one audit in a single place, so the
 * page can offer ONE "Save all" button (and a Submit that flushes first).
 *
 * Each question can be entered either as Yes / No / N/A case totals or as
 * a Yes / No / N/A percentage split (summing to 100). The pass rule is the
 * same for both: Yes ÷ (Yes + No), at or above 90%.
 *
 * The same checklist item can appear under more than one control — the
 * audit stores one response per (audit_id, item_id), so state is keyed by
 * item id and every on-screen copy stays in sync.
 */
export function AuditAnswersProvider({
  auditId,
  canEdit,
  initial,
  children,
}: {
  auditId: number;
  canEdit: boolean;
  initial: AnswerSeed[];
  children: ReactNode;
}) {
  const buildMap = (src: AnswerSeed[]) => {
    const m = new Map<number, AnswerState>();
    for (const r of src) {
      if (r.yesCount !== null) {
        m.set(r.itemId, {
          mode: "counts",
          yes: String(r.yesCount),
          no: String(r.noCount ?? 0),
          na: String(r.naCount ?? 0),
          notes: r.notes ?? "",
        });
      } else if (r.yesPercent !== null) {
        m.set(r.itemId, {
          mode: "percent",
          yes: String(r.yesPercent),
          no: String(r.noPercent ?? 0),
          na: String(r.naPercent ?? 0),
          notes: r.notes ?? "",
        });
      } else {
        m.set(r.itemId, { ...EMPTY, notes: r.notes ?? "" });
      }
    }
    return m;
  };

  const [answers, setAnswers] = useState(() => buildMap(initial));
  const [saved, setSaved] = useState(() => buildMap(initial));
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, startSaving] = useTransition();

  const get = useCallback((itemId: number) => answers.get(itemId) ?? EMPTY, [answers]);

  const evaluate = useCallback(
    (itemId: number) => {
      const p = parseState(answers.get(itemId) ?? EMPTY);
      const v = p.values;
      return {
        ...evaluateCounts(v?.yes, v?.no, v?.na),
        invalid: p.invalid,
        problem: p.problem,
        entered: v !== null,
      };
    },
    [answers]
  );

  const update = useCallback((itemId: number, patch: Partial<AnswerState>) => {
    setAnswers((prev) => {
      const next = new Map(prev);
      next.set(itemId, { ...(prev.get(itemId) ?? EMPTY), ...patch });
      return next;
    });
    setError(null);
  }, []);

  const setCount = useCallback(
    (itemId: number, field: CountField, value: string) => update(itemId, { [field]: value }),
    [update]
  );
  // Switching how a question is entered clears its three boxes: a count of
  // 40 means something different from 40%.
  const setMode = useCallback(
    (itemId: number, mode: EntryMode) => update(itemId, { mode, yes: "", no: "", na: "" }),
    [update]
  );
  const setNotes = useCallback((itemId: number, notes: string) => update(itemId, { notes }), [update]);

  const { dirtyIds, invalidIds } = useMemo(() => {
    const dirty: number[] = [];
    const invalid: number[] = [];
    for (const [itemId, cur] of answers) {
      const was = saved.get(itemId) ?? EMPTY;
      const p = parseState(cur);
      if (!p.invalid && same(cur, was)) continue;
      dirty.push(itemId);
      if (p.invalid) invalid.push(itemId);
    }
    return { dirtyIds: dirty, invalidIds: invalid };
  }, [answers, saved]);

  const answeredCount = useMemo(() => {
    let n = 0;
    for (const a of answers.values()) {
      const v = parseState(a).values;
      if (v && v.yes + v.no + v.na > 0) n += 1;
    }
    return n;
  }, [answers]);

  const saveAll = useCallback(async () => {
    if (!canEdit || dirtyIds.length === 0) return true;
    if (invalidIds.length > 0) {
      setError(
        `${invalidIds.length} question${invalidIds.length === 1 ? " needs" : "s need"} fixing ` +
          `before saving: counts must be whole numbers, and percentages must add up to 100.`
      );
      return false;
    }
    const payload = dirtyIds.map((itemId) => {
      const a = answers.get(itemId)!;
      const v = parseState(a).values;
      return {
        itemId,
        mode: a.mode,
        yes: v ? v.yes : null,
        no: v ? v.no : null,
        na: v ? v.na : null,
        notes: a.notes.trim(),
      };
    });

    return new Promise<boolean>((resolve) => {
      startSaving(async () => {
        const result = await saveResponsesBulkAction({ auditId, answers: payload });
        if (!result.ok) {
          setError(result.error);
          resolve(false);
          return;
        }
        setSaved((prev) => {
          const next = new Map(prev);
          for (const p of payload) {
            next.set(p.itemId, {
              mode: p.mode,
              yes: p.yes === null ? "" : String(p.yes),
              no: p.no === null ? "" : String(p.no),
              na: p.na === null ? "" : String(p.na),
              notes: p.notes,
            });
          }
          return next;
        });
        setError(null);
        setSavedAt(Date.now());
        resolve(true);
      });
    });
  }, [auditId, canEdit, dirtyIds, invalidIds, answers]);

  const value: AuditAnswersContextValue = {
    auditId,
    canEdit,
    get,
    evaluate,
    setCount,
    setMode,
    setNotes,
    dirtyIds,
    invalidIds,
    answeredCount,
    totalCount: initial.length,
    saving,
    error,
    savedAt,
    saveAll,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
