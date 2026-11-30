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
import { evaluateCounts, parseCount, type CountEvaluation } from "./scoring";

export type CountField = "yes" | "no" | "na";

/** What the auditor has on screen for one question. The three count boxes
 *  hold the raw text so a half-typed or invalid value isn't lost. */
type AnswerState = {
  yes: string;
  no: string;
  na: string;
  notes: string;
};

/** A stored answer that predates case counts (percentages only). Shown
 *  read-only until the auditor enters totals over it. */
export type LegacyAnswer = {
  yesPercent: number;
  noPercent: number;
  naPercent: number;
};

type Parsed = {
  /** null = all three boxes blank. */
  counts: { yes: number; no: number; na: number } | null;
  invalid: boolean;
};

type AuditAnswersContextValue = {
  auditId: number;
  canEdit: boolean;
  get: (itemId: number) => AnswerState;
  /** Totals + pass/fail for what is on screen right now. */
  evaluate: (itemId: number) => CountEvaluation & { invalid: boolean; entered: boolean };
  legacy: (itemId: number) => LegacyAnswer | null;
  setCount: (itemId: number, field: CountField, value: string) => void;
  setNotes: (itemId: number, notes: string) => void;
  /** Item ids whose answer differs from what's stored on the server. */
  dirtyIds: number[];
  /** Dirty items with a count that isn't a whole number — not savable yet. */
  invalidIds: number[];
  /** Questions with totals (counts, or an older percentage answer). */
  answeredCount: number;
  totalCount: number;
  saving: boolean;
  error: string | null;
  savedAt: number | null;
  /** Persists every dirty answer. Returns true when nothing is left unsaved
   *  — Submit uses that to decide whether it's safe to continue. Refuses
   *  outright (no partial save) when any dirty row is invalid. */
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

const EMPTY: AnswerState = { yes: "", no: "", na: "", notes: "" };

/** Blank boxes count as zero once any of the three is filled, so an
 *  auditor can type Yes and No and leave N/A empty. */
function parseState(a: AnswerState): Parsed {
  const y = parseCount(a.yes);
  const n = parseCount(a.no);
  const x = parseCount(a.na);
  if (y === undefined || n === undefined || x === undefined) {
    return { counts: null, invalid: true };
  }
  if (y === null && n === null && x === null) return { counts: null, invalid: false };
  return { counts: { yes: y ?? 0, no: n ?? 0, na: x ?? 0 }, invalid: false };
}

function sameCounts(a: Parsed["counts"], b: Parsed["counts"]): boolean {
  if (a === null || b === null) return a === b;
  return a.yes === b.yes && a.no === b.no && a.na === b.na;
}

export type AnswerSeed = {
  itemId: number;
  yesCount: number | null;
  noCount: number | null;
  naCount: number | null;
  /** Percentages of an answer recorded before case counts existed. */
  yesPercent: number | null;
  noPercent: number | null;
  naPercent: number | null;
  notes: string | null;
};

/**
 * Holds every question's totals for one audit in a single place, so the
 * page can offer ONE "Save all" button (and a Submit that flushes first)
 * instead of a Save per question.
 *
 * The same checklist item can appear under more than one control or test —
 * the audit stores a single response per (audit_id, item_id), so state is
 * keyed by item id and every on-screen copy of that question stays in sync
 * while the auditor types.
 */
export function AuditAnswersProvider({
  auditId,
  canEdit,
  initial,
  children,
}: {
  auditId: number;
  canEdit: boolean;
  /** One entry per distinct checklist item in the audit's scope. */
  initial: AnswerSeed[];
  children: ReactNode;
}) {
  const buildMap = (src: AnswerSeed[]) => {
    const m = new Map<number, AnswerState>();
    for (const r of src) {
      const has = r.yesCount !== null;
      m.set(r.itemId, {
        yes: has ? String(r.yesCount) : "",
        no: has ? String(r.noCount ?? 0) : "",
        na: has ? String(r.naCount ?? 0) : "",
        notes: r.notes ?? "",
      });
    }
    return m;
  };

  // `saved` mirrors what the server currently holds; `answers` is what the
  // auditor has on screen. Comparing the two is what makes the unsaved
  // count honest rather than "anything ever touched".
  const [answers, setAnswers] = useState(() => buildMap(initial));
  const [saved, setSaved] = useState(() => buildMap(initial));
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, startSaving] = useTransition();

  // Older percentage-only answers, kept until totals are saved over them.
  const [legacyMap, setLegacyMap] = useState(() => {
    const m = new Map<number, LegacyAnswer>();
    for (const r of initial) {
      if (r.yesCount === null && r.yesPercent !== null) {
        m.set(r.itemId, {
          yesPercent: r.yesPercent,
          noPercent: r.noPercent ?? 0,
          naPercent: r.naPercent ?? 0,
        });
      }
    }
    return m;
  });

  const get = useCallback((itemId: number) => answers.get(itemId) ?? EMPTY, [answers]);
  const legacy = useCallback((itemId: number) => legacyMap.get(itemId) ?? null, [legacyMap]);

  const evaluate = useCallback(
    (itemId: number) => {
      const p = parseState(answers.get(itemId) ?? EMPTY);
      const c = p.counts;
      return {
        ...evaluateCounts(c?.yes, c?.no, c?.na),
        invalid: p.invalid,
        entered: c !== null,
      };
    },
    [answers]
  );

  const setCount = useCallback((itemId: number, field: CountField, value: string) => {
    setAnswers((prev) => {
      const next = new Map(prev);
      next.set(itemId, { ...(prev.get(itemId) ?? EMPTY), [field]: value });
      return next;
    });
    setError(null);
  }, []);

  const setNotes = useCallback((itemId: number, notes: string) => {
    setAnswers((prev) => {
      const next = new Map(prev);
      next.set(itemId, { ...(prev.get(itemId) ?? EMPTY), notes });
      return next;
    });
    setError(null);
  }, []);

  const { dirtyIds, invalidIds } = useMemo(() => {
    const dirty: number[] = [];
    const invalid: number[] = [];
    for (const [itemId, cur] of answers) {
      const was = saved.get(itemId) ?? EMPTY;
      const p = parseState(cur);
      const changed =
        p.invalid ||
        !sameCounts(p.counts, parseState(was).counts) ||
        cur.notes.trim() !== was.notes.trim();
      if (!changed) continue;
      dirty.push(itemId);
      if (p.invalid) invalid.push(itemId);
    }
    return { dirtyIds: dirty, invalidIds: invalid };
  }, [answers, saved]);

  const answeredCount = useMemo(() => {
    let n = 0;
    for (const [itemId, a] of answers) {
      const p = parseState(a);
      if (p.counts) {
        if (p.counts.yes + p.counts.no + p.counts.na > 0) n += 1;
      } else if (!p.invalid && legacyMap.has(itemId)) {
        n += 1;
      }
    }
    return n;
  }, [answers, legacyMap]);

  const saveAll = useCallback(async () => {
    if (!canEdit || dirtyIds.length === 0) return true;
    if (invalidIds.length > 0) {
      setError(
        `${invalidIds.length} question${invalidIds.length === 1 ? " has" : "s have"} ` +
          `a total that isn't a whole number — fix the highlighted box before saving.`
      );
      return false;
    }
    // Blank totals save the note only; the server keeps an older
    // percentage answer in place and clears previously saved counts.
    const payload = dirtyIds.map((itemId) => {
      const a = answers.get(itemId)!;
      const c = parseState(a).counts;
      return {
        itemId,
        yes: c ? c.yes : null,
        no: c ? c.no : null,
        na: c ? c.na : null,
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
        // Fold the just-saved values into the server mirror so the unsaved
        // count drops to zero without a refetch.
        setSaved((prev) => {
          const next = new Map(prev);
          for (const p of payload) {
            next.set(p.itemId, {
              yes: p.yes === null ? "" : String(p.yes),
              no: p.no === null ? "" : String(p.no),
              na: p.na === null ? "" : String(p.na),
              notes: p.notes,
            });
          }
          return next;
        });
        setLegacyMap((prev) => {
          const next = new Map(prev);
          for (const p of payload) if (p.yes !== null) next.delete(p.itemId);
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
    legacy,
    setCount,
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
