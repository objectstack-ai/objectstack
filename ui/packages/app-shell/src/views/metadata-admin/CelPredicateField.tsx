/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CEL expression editor — RLS `USING` / `CHECK` clauses (objectui#2413), the
 * field conditional rules `visibleWhen` / `readonlyWhen` / `requiredWhen` via
 * `scope="record"` (objectui#1582), and formula field `expression`s via
 * `role="value"` (objectui#1582 follow-up).
 *
 * Replaces the bare `<textarea>` with the same visual field plus three
 * author-time safeties, all backed by the framework's canonical CEL engine
 * (see {@link file://./celAuthoring.ts}):
 *
 *  - inline LINT — parse faults and, on an RLS clause, a predicate
 *    `@objectstack/lint`'s RLS rule refuses (both blocking), and typo /
 *    wrong-layer advisories, surfaced under the field as you type (debounced);
 *  - as-you-type AUTOCOMPLETE — the target object's fields, the scope roots
 *    (`current_user`, `record`, …) and the stdlib functions, so a mistyped
 *    identifier is caught before it silently never matches;
 *  - for `role="value"` (formulas), the INFERRED RESULT TYPE — the engine
 *    verdict dataset derivation keys measure eligibility off, so the author
 *    learns "this computes a Number" (or can't be proven to) before saving.
 *
 * The test-run affordance lives one level up (per-policy) in
 * {@link file://./CelTestRunDialog.tsx}, so both `USING` and `CHECK` can be
 * dry-run against one sample record.
 *
 * Its words read the `t` its host binds to the designer locale. That includes
 * the advisory the lint words itself (the wrong-layer root): `lintCelPredicate`
 * hands it back as a catalogue key with its values, and the findings list reads
 * it through the same `t` (objectui#10862). An engine refusal the catalogue has
 * rows for in that language is said by them (`celRefusalWords.ts`); every
 * other engine message, and `@objectstack/lint`'s, passes through as written —
 * except the catch-all CEL refusal, which the editor leads with a plain
 * sentence of its own and follows with the engine's fault and source excerpt in monospace, so
 * the excerpt's mark lines up under the spot it points to.
 *
 * With `fieldOptions` the host also offers an "Insert field" picker: the
 * object's fields by label, inserting the CEL reference (`record.<name>` in
 * `record` scope, the bare name otherwise) at the caret.
 */

import * as React from 'react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
  cn,
} from '@object-ui/components';
import { AlertCircle, AlertTriangle, CheckCircle2, ListPlus, Sigma } from 'lucide-react';
import {
  lintCelPredicate,
  introspectCelScope,
  inferCelValueType,
  tokenAt,
  memberTokenAt,
  buildCandidates,
  filterCandidates,
  type CelLintIssue,
  type CelScopeInfo,
  type CelSuggestion,
  type CelSuggestionKind,
  type CelValueType,
} from './celAuthoring.js';
import { celRefusalText } from './celRefusalWords.js';
import { useServerHoldAt, type ServerDiagnosticEntry } from './draftVerdict.js';
// The draft check's own derivation, so the editor and the save judge the same
// fields as lists (`celAuthoring.ts` never imports it: this module loads the spec).
import { multiValueFieldsOf, type CelFieldDef } from './clientValidation.js';

import { LINT_DEBOUNCE_MS } from './celLintDebounce.js';

const KIND_TAG: Record<CelSuggestionKind, { key: string; text: string }> = {
  field: { key: 'perm.cel.kind.field', text: 'field' },
  root: { key: 'perm.cel.kind.root', text: 'scope' },
  function: { key: 'perm.cel.kind.function', text: 'fn' },
};

/** A suggestion's tag: the host's word where its `t` has one, and as written in Studio, which has none. */
function kindTag(kind: CelSuggestionKind, t: (k: string) => string): string {
  const { key, text } = KIND_TAG[kind];
  const row = t(key);
  return row === key ? text : row;
}

/**
 * Roots whose member shape IS the target object's field catalog, so typing
 * `record.` / `previous.` completes to field names. `parent` (a master-detail
 * header of some OTHER object) and `current_user` stay suppressed — suggesting
 * this object's fields there would be wrong.
 */
const FIELD_MEMBER_ROOTS = new Set(['record', 'previous']);

export interface CelPredicateFieldProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Human label for the clause (e.g. "USING (read filter)"). */
  label: string;
  /** The policy's target object api-name — powers field lint + autocomplete. */
  objectName?: string;
  /** Known field names of {@link objectName}. */
  fieldNames?: string[];
  /**
   * The fields the "Insert field" picker offers, each with the label the
   * author knows it by. Omitted: no picker (the autocomplete still offers
   * {@link fieldNames}). Choosing one inserts its CEL reference at the caret —
   * `record.<name>` in `record` scope, the bare name otherwise.
   */
  fieldOptions?: ReadonlyArray<{ name: string; label: string }>;
  /**
   * The object's field definitions — each field's `type` and `multiple`. The
   * editor reads them through `isMultiValueField` (`@objectstack/spec/data`),
   * as the object draft check does, and hands the list-valued ones to the lint
   * as `multiValueFields`, so `record.<list field> == 'a'` is refused
   * (`list-equality`) while the author types, not first on save. Omitted: no
   * field is judged a list, the hint is exactly what it was before this prop.
   */
  fieldDefs?: ReadonlyArray<CelFieldDef>;
  /** Which RLS clause this is (turns on the blocking verdicts of `@objectstack/lint`'s RLS rule). */
  clause?: 'using' | 'check';
  /**
   * Evaluation scope of the authoring site (objectui#1582). `'flattened'`
   * (default — RLS / flow style, fields referenced bare) or `'record'`
   * (field conditional rules / formulas — fields live under the `record`
   * namespace, so bare completion offers roots + functions only and the
   * field catalog surfaces after `record.` / `previous.`).
   */
  scope?: 'record' | 'flattened';
  /** Override the scope roots offered by autocomplete (see CelSchemaHint.roots). */
  roots?: string[];
  /**
   * The authored key this editor writes (`visibleWhen`, `readonlyWhen`,
   * `requiredWhen`) — see `CelSchemaHint.slot`. Naming it lets the wrong-layer
   * advisory take the platform's published per-slot verdict (`e3cb47624`);
   * leaving it unset keeps the local one, which is the right answer for the
   * surfaces whose bound roots are not the field-rule set.
   */
  slot?: string;
  /**
   * Engine field role (see CelSchemaHint.role). `'predicate'` (default) for
   * boolean conditions; `'value'` for formula expressions — which also turns
   * on the inferred-result-type affordance.
   */
  role?: 'predicate' | 'value';
  /**
   * Set by a host that judges this expression against a scope the lint cannot
   * see, when that verdict found a problem — the flow inspector's in-scope
   * references at the node, which name an out-of-scope root (objectui#11789).
   * The host renders that verdict; this editor then withholds its "Valid CEL"
   * affordance, so one expression reads one verdict. The lint itself, its
   * findings and `onLintChange` are unaffected. The permission matrix sets it
   * for the spec's own cross-field verdict on an RLS policy's USING / CHECK pair
   * (objectstack#28664), which it renders under the field. Omitted on every
   * surface that has no such second verdict.
   */
  scopeIssue?: boolean;
  /**
   * objectstack#26858 — the item-relative path this editor writes in the body
   * the page holds (`rowLevelSecurity.0.using`). When the page's served verdict
   * (`DraftVerdictContext`) has an error at exactly that path — what publish
   * will refuse — the editor shows the server's message and withholds "Valid
   * CEL". The lint and its findings are unaffected, as with `scopeIssue`.
   * Omitted: no server verdict is read.
   *
   * objectstack#27482 — and while the text on screen is the text that verdict
   * judged (`DraftVerdictBodyContext`), each of those errors is also reported
   * through `onLintChange` as a blocking error, so the host's Save gate holds
   * on what publish will refuse exactly as on a parse fault. Once the author
   * edits the text away the verdict no longer describes it and holds nothing:
   * the save goes out, and its re-read brings the next verdict.
   *
   * objectstack#27452 — the message is shown on the same terms as the hold:
   * only while the text on screen is the text the verdict judged. A save the
   * lint holds never re-reads, so a verdict on the previous text stays served;
   * it is not this text's, and is not shown under it. A page that provides no
   * judged body shows no server verdict here.
   */
  verdictPath?: string;
  /**
   * Reports the current lint issues up so the editor can gate Save on errors —
   * plus the server's errors at {@link verdictPath} on the judged text.
   */
  onLintChange?: (issues: CelLintIssue[]) => void;
  /**
   * `role="value"` only: reports the inferred result type after each
   * (debounced) lint pass — `null` while empty / engine unavailable. Lets the
   * host stamp the spec's `Field.returnType` from the same verdict it shows.
   */
  onInferredTypeChange?: (type: CelValueType | null) => void;
  t: (k: string) => string;
  id?: string;
}

const EMPTY_FIELDS: string[] = [];

/**
 * A finding's words: the producer's message — said by its catalogue rows where
 * the host's `t` has them (it echoes a key it has no row for), as written
 * otherwise — or, for an advisory the lint words itself, its catalogue row
 * read through the host's `t`, with each `{token}` hole filled from the values
 * the lint returned. The fill is the one `tFormat` does, on a row the host
 * already translated.
 */
function issueText(iss: CelLintIssue, t: (k: string) => string): string {
  if (iss.messageKey === undefined) {
    const lookup = (key: string) => {
      const row = t(key);
      return row === key ? undefined : row;
    };
    return celRefusalText(iss.refusal, lookup) ?? iss.message;
  }
  const vars = iss.messageVars;
  return t(iss.messageKey).replace(/\{(\w+)\}/g, (hole, name: string) => (name in vars ? vars[name] : hole));
}

const EXCERPT_CLASS =
  'mt-1 overflow-x-auto whitespace-pre rounded bg-destructive/5 px-1.5 py-1 font-mono text-[10px] leading-4 text-destructive/90';

/**
 * A blocking finding's words. The engine's own sentence holds a source excerpt
 * of several lines: that part is set in monospace, so its mark lines up. The
 * text is the sentence as written; a catalogue row in its place holds none.
 */
function ErrorText({ issue, t }: { issue: Extract<CelLintIssue, { severity: 'error' }>; t: (k: string) => string }) {
  const text = issueText(issue, t);
  const at = issue.excerpt ? text.indexOf(issue.excerpt) : -1;
  if (!issue.excerpt || at < 0) return <span>{text}</span>;
  return (
    <span className="min-w-0 flex-1">
      {text.slice(0, at)}
      <pre dir="auto" className={cn(EXCERPT_CLASS, 'mb-1')}>{issue.excerpt}</pre>
      {text.slice(at + issue.excerpt.length)}
    </span>
  );
}

export function CelPredicateField({
  value,
  onChange,
  disabled,
  placeholder,
  label,
  objectName,
  fieldNames = EMPTY_FIELDS,
  fieldOptions,
  fieldDefs,
  clause,
  scope,
  roots,
  slot,
  role,
  scopeIssue,
  verdictPath,
  onLintChange,
  onInferredTypeChange,
  t,
  id,
}: CelPredicateFieldProps) {
  /**
   * This component renders BOTH halves of the label association itself — the
   * `Label htmlFor` and the `Textarea id` below — so binding them is its own
   * guarantee, not something every call site has to remember (objectui#4533).
   *
   * While `id` was optional with no fallback, omitting it left both `undefined`:
   * the label read correctly on screen and resolved to nothing, so the editor
   * had no accessible name. The RLS `USING` / `CHECK` clauses — the row-filter
   * authoring surface of a permission set — were mounted that way, and
   * `getByLabelText` refused them outright.
   *
   * An explicit `id` still wins: four inspector call sites and the
   * conditional-formatting editor address their editors by exact id.
   */
  const fallbackId = React.useId();
  const fieldId = id ?? fallbackId;
  const taRef = React.useRef<HTMLTextAreaElement>(null);
  const [issues, setIssues] = React.useState<CelLintIssue[]>([]);
  const [linted, setLinted] = React.useState(false);
  const [inferredType, setInferredType] = React.useState<CelValueType | null>(null);
  const [scopeInfo, setScopeInfo] = React.useState<CelScopeInfo | null>(null);

  const [open, setOpen] = React.useState(false);
  const [suggestions, setSuggestions] = React.useState<CelSuggestion[]>([]);
  const [active, setActive] = React.useState(0);
  const tokenRef = React.useRef<{ start: number; end: number } | null>(null);
  const pendingCaret = React.useRef<number | null>(null);

  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [pickerSearch, setPickerSearch] = React.useState('');
  // The selection to replace, read when the picker opens: focus moves to the
  // picker's search input, and the textarea's own selection is what it was.
  const pickerRange = React.useRef<{ start: number; end: number } | null>(null);
  const findingsRef = React.useRef<HTMLUListElement>(null);

  // Stable deps for the identifier arrays (parent may pass fresh arrays each render).
  const fieldsKey = fieldNames.join(',');
  const multiValueFields = React.useMemo(() => (fieldDefs ? multiValueFieldsOf(fieldDefs) : undefined), [fieldDefs]);
  const multiKey = multiValueFields?.join(',');
  const rootsKey = roots ? roots.join(',') : '';

  // objectstack#27482 — the server's errors at this editor's path while the
  // text on screen is the text they judged; they ride the lint report up.
  const held = useServerHoldAt(verdictPath, value);
  const heldKey = held.map((e) => e.message).join('\n');

  // Keep the reporters out of the lint effect deps (parent may not memoize them).
  const onLintChangeRef = React.useRef(onLintChange);
  const onInferredTypeChangeRef = React.useRef(onInferredTypeChange);
  const heldRef = React.useRef<readonly ServerDiagnosticEntry[]>(held);
  React.useEffect(() => {
    onLintChangeRef.current = onLintChange;
    onInferredTypeChangeRef.current = onInferredTypeChange;
    heldRef.current = held;
  });

  // The last lint result, so a verdict that arrives or lapses between two
  // lint passes is reported against it.
  const lintRef = React.useRef<CelLintIssue[]>([]);
  const report = React.useCallback((lint: CelLintIssue[]) => {
    lintRef.current = lint;
    const server = heldRef.current;
    onLintChangeRef.current?.(
      server.length === 0
        ? lint
        : [...lint, ...server.map((e): CelLintIssue => ({ severity: 'error', message: e.message }))],
    );
  }, []);
  // Keyed on the messages, not on the array (rebuilt every render): report
  // when the hold starts, changes or lapses, never on mount with none.
  const reportedHeldRef = React.useRef('');
  React.useEffect(() => {
    if (heldKey === reportedHeldRef.current) return;
    reportedHeldRef.current = heldKey;
    report(lintRef.current);
  }, [heldKey, report]);

  /* Debounced lint (and, for role="value", result-type inference). */
  React.useEffect(() => {
    let cancelled = false;
    const handle = setTimeout(() => {
      const hint = { objectName, fields: fieldNames, multiValueFields, clause, scope, slot, role };
      lintCelPredicate(value, hint).then((res) => {
        if (cancelled) return;
        setIssues(res);
        setLinted(true);
        report(res);
      });
      if (role === 'value') {
        inferCelValueType(value, hint).then((res) => {
          if (cancelled) return;
          setInferredType(res);
          onInferredTypeChangeRef.current?.(res);
        });
      }
    }, LINT_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, objectName, fieldsKey, multiKey, clause, scope, slot, role]);

  /* Report "clean" upward when the field empties (no debounce needed). */
  React.useEffect(() => {
    if (!value.trim()) {
      setIssues([]);
      setLinted(false);
      setInferredType(null);
      report([]);
      if (role === 'value') onInferredTypeChangeRef.current?.(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  /* Load the autocomplete catalog when the target object / fields change. */
  React.useEffect(() => {
    let cancelled = false;
    introspectCelScope({ objectName, fields: fieldNames, scope, roots }).then((info) => {
      if (!cancelled) setScopeInfo(info);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectName, fieldsKey, scope, rootsKey]);

  // Bare-position catalog. In `record` scope a bare field ref is a lint ERROR
  // (the record is namespaced), so fields are withheld here and offered as
  // member completion after `record.` / `previous.` instead.
  const bareCandidates = React.useMemo(
    () =>
      scopeInfo
        ? buildCandidates(scope === 'record' ? { ...scopeInfo, fields: [] } : scopeInfo)
        : [],
    [scopeInfo, scope],
  );
  const fieldCandidates = React.useMemo<CelSuggestion[]>(
    () => (scopeInfo ? scopeInfo.fields.map((f) => ({ label: f, kind: 'field' as const })) : []),
    [scopeInfo],
  );

  /* Restore the caret after a controlled-value change from accepting a suggestion. */
  React.useEffect(() => {
    if (pendingCaret.current != null && taRef.current) {
      const pos = pendingCaret.current;
      pendingCaret.current = null;
      taRef.current.setSelectionRange(pos, pos);
    }
  }, [value]);

  const closeAc = React.useCallback(() => {
    setOpen(false);
    setSuggestions([]);
    tokenRef.current = null;
  }, []);

  const refreshAc = React.useCallback(() => {
    const ta = taRef.current;
    if (!ta || disabled) return closeAc();
    const text = ta.value;
    const caret = ta.selectionStart ?? text.length;
    let tok: { start: number; end: number } | null = null;
    let matches: CelSuggestion[] = [];
    const bare = tokenAt(text, caret);
    if (bare) {
      tok = bare;
      matches = filterCandidates(bareCandidates, bare.text);
    } else {
      // Member position: `record.` / `previous.` complete to the object's
      // fields — including the empty segment right after the dot.
      const member = memberTokenAt(text, caret);
      if (member && FIELD_MEMBER_ROOTS.has(member.root)) {
        tok = member;
        matches = filterCandidates(fieldCandidates, member.text, true);
      }
    }
    if (!tok || !matches.length) return closeAc();
    tokenRef.current = { start: tok.start, end: tok.end };
    setSuggestions(matches);
    setActive(0);
    setOpen(true);
  }, [bareCandidates, fieldCandidates, disabled, closeAc]);

  const accept = React.useCallback(
    (s: CelSuggestion) => {
      const tok = tokenRef.current;
      const ta = taRef.current;
      if (!tok || !ta) return;
      const text = ta.value;
      const insert = s.kind === 'function' ? `${s.label}(` : s.label;
      const next = text.slice(0, tok.start) + insert + text.slice(tok.end);
      pendingCaret.current = tok.start + insert.length;
      closeAc();
      onChange(next);
    },
    [onChange, closeAc],
  );

  const openPicker = (next: boolean) => {
    if (next) {
      const ta = taRef.current;
      const end = ta ? ta.value.length : value.length;
      pickerRange.current = ta
        ? { start: ta.selectionStart ?? end, end: ta.selectionEnd ?? end }
        : { start: end, end };
      setPickerSearch('');
      closeAc();
    }
    setPickerOpen(next);
  };

  // Back to the editor after an insert, caret after the inserted reference.
  const pickerCaret = React.useRef<number | null>(null);
  const insertField = (name: string) => {
    const ref = scope === 'record' ? `record.${name}` : name;
    const range = pickerRange.current ?? { start: value.length, end: value.length };
    const next = value.slice(0, range.start) + ref + value.slice(range.end);
    pickerCaret.current = range.start + ref.length;
    setPickerOpen(false);
    onChange(next);
  };

  React.useEffect(() => {
    if (pickerOpen || pickerCaret.current == null || !taRef.current) return;
    const pos = pickerCaret.current;
    pickerCaret.current = null;
    taRef.current.focus();
    taRef.current.setSelectionRange(pos, pos);
  }, [pickerOpen, value]);

  const pickerQuery = pickerSearch.trim().toLowerCase();
  const pickerShown = (fieldOptions ?? []).filter(
    (f) => !pickerQuery || f.label.toLowerCase().includes(pickerQuery) || f.name.toLowerCase().includes(pickerQuery),
  );

  // When the async identifier catalog resolves while the author is mid-token,
  // surface the menu without requiring another keystroke.
  const refreshAcRef = React.useRef(refreshAc);
  React.useEffect(() => {
    refreshAcRef.current = refreshAc;
  }, [refreshAc]);
  React.useEffect(() => {
    if (taRef.current && document.activeElement === taRef.current) refreshAcRef.current();
  }, [bareCandidates, fieldCandidates]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      accept(suggestions[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeAc();
    }
  };

  const errors = issues.filter((i): i is Extract<CelLintIssue, { severity: 'error' }> => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  // objectstack#26858 — the server's errors at this editor's path, each one
  // the lint does not already say: matched on the served sentence, whatever
  // language the finding is shown in. objectstack#27452 — the
  // held ones: a verdict on text no longer on screen describes nothing here.
  const serverErrors = held.filter((e) => !issues.some((iss) => (iss.message ?? issueText(iss, t)) === e.message));
  // A finding that appears while the author types is brought into view: in a
  // scrolling inspector the editor often sits at the bottom of the visible
  // area, so the line under it would land past the inspector's footer, out of
  // sight. Only while the editor has focus, so a finding read on mount never
  // scrolls the panel.
  const findingsKey = [...issues.map((iss) => issueText(iss, t)), ...serverErrors.map((e) => e.message)].join('\n');
  React.useEffect(() => {
    if (!findingsKey || !findingsRef.current || document.activeElement !== taRef.current) return;
    findingsRef.current.scrollIntoView?.({ block: 'nearest' });
  }, [findingsKey]);
  // "Valid CEL" only when nothing — the lint, the host's scope verdict
  // (objectui#11789) or the server's verdict at this path — says otherwise.
  const clean = linted && !!value.trim() && issues.length === 0 && !scopeIssue && held.length === 0;
  // Result-type affordance (role="value"): shown once the expression parses,
  // even alongside warnings — the type is what dataset measure eligibility
  // keys off, so the author should see it whenever it is known.
  const showType = role === 'value' && linted && !!value.trim() && errors.length === 0 && inferredType !== null;
  // Derived from the resolved id, so the combobox can name its own popup even
  // when the call site passed no id (objectui#4533 — same association hole).
  const listId = `${fieldId}-ac`;

  return (
    // The label stays a direct child of this box, beside the editor's own box,
    // as every host reads it; the picker sits at the label row's end.
    <div className={cn(fieldOptions && fieldOptions.length > 0 && !disabled && 'relative')}>
      <Label className="text-[10px] uppercase text-muted-foreground" htmlFor={fieldId}>
        {label}
      </Label>
      {fieldOptions && fieldOptions.length > 0 && !disabled && (
        <Popover open={pickerOpen} onOpenChange={openPicker}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={pickerOpen}
              data-testid="cel-insert-field"
              className="absolute -top-1.5 end-0 h-6 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground"
            >
              <ListPlus aria-hidden className="h-3.5 w-3.5" />
              {t('perm.cel.insertField')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-0">
            <Command shouldFilter={false} label={t('perm.cel.insertField')}>
              <CommandInput
                value={pickerSearch}
                onValueChange={setPickerSearch}
                placeholder={t('perm.cel.searchFields')}
              />
              <CommandList className="max-h-64">
                {pickerShown.length === 0 && <CommandEmpty>{t('perm.cel.noMatchingFields')}</CommandEmpty>}
                {pickerShown.map((f) => (
                  <CommandItem
                    key={f.name}
                    value={f.name}
                    onSelect={() => insertField(f.name)}
                    data-field-name={f.name}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="min-w-0 truncate text-xs">{f.label}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{f.name}</span>
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
      <div className="relative">
        <Textarea
          ref={taRef}
          id={fieldId}
          value={value}
          disabled={disabled}
          rows={2}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-invalid={errors.length > 0 || held.length > 0 || undefined}
          onChange={(e) => {
            onChange(e.target.value);
            refreshAc();
          }}
          onKeyDown={onKeyDown}
          onClick={refreshAc}
          onBlur={() => {
            // Delay so an option's onMouseDown can fire first.
            window.setTimeout(() => closeAc(), 120);
          }}
          className={cn(
            'font-mono text-xs',
            (errors.length > 0 || held.length > 0) && 'border-destructive focus-visible:ring-destructive/40',
          )}
        />
        {open && suggestions.length > 0 && (
          <ul
            id={listId}
            role="listbox"
            aria-label={t('perm.cel.suggestions')}
            className="absolute z-50 mt-1 max-h-48 w-72 overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {suggestions.map((s, i) => (
              <li
                key={`${s.kind}:${s.label}`}
                role="option"
                aria-selected={i === active}
                // onMouseDown (not onClick) so it fires before the textarea blur.
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(s);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1 text-xs',
                  i === active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
                )}
              >
                <span className="font-mono">{s.label}</span>
                <span className="text-[10px] uppercase text-muted-foreground">{kindTag(s.kind, t)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Inline lint findings, then the server's at this path (as written). */}
      {(errors.length > 0 || warnings.length > 0 || serverErrors.length > 0) && (
        <ul ref={findingsRef} className="mt-1 space-y-1" aria-live="polite">
          {errors.map((iss, i) => (
            <li key={`e${i}`} className="flex items-start gap-1.5 text-[11px] text-destructive">
              <AlertCircle className="mt-[1px] h-3 w-3 shrink-0" />
              {iss.plain ? (
                <span className="min-w-0 flex-1" data-testid="cel-plain-error">
                  {t(iss.plain.key)}
                  <pre dir="auto" className={EXCERPT_CLASS}>
                    {iss.plain.detail}
                  </pre>
                </span>
              ) : (
                <ErrorText issue={iss} t={t} />
              )}
            </li>
          ))}
          {serverErrors.map((e, i) => (
            <li key={`s${i}`} className="flex items-start gap-1.5 text-[11px] text-destructive" data-testid="cel-server-error">
              <AlertCircle className="mt-[1px] h-3 w-3 shrink-0" />
              <span>{e.message}</span>
            </li>
          ))}
          {warnings.map((iss, i) => (
            <li key={`w${i}`} className="flex items-start gap-1.5 text-[11px] text-amber-600 dark:text-amber-500">
              <AlertTriangle className="mt-[1px] h-3 w-3 shrink-0" />
              <span>{issueText(iss, t)}</span>
            </li>
          ))}
        </ul>
      )}
      {clean && (
        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-500" />
          {t('perm.cel.valid')}
        </p>
      )}
      {showType && (
        <p className="mt-1 flex items-start gap-1.5 text-[11px] text-muted-foreground" aria-live="polite">
          <Sigma className="mt-[1px] h-3 w-3 shrink-0" />
          <span>
            {t('perm.cel.type')}{' '}
            <span
              className={cn(
                'font-medium',
                inferredType !== 'unknown' && 'text-foreground',
              )}
            >
              {t(`perm.cel.type.${inferredType}`)}
            </span>
            {inferredType === 'unknown' && <> — {t('perm.cel.type.unknownHint')}</>}
          </span>
        </p>
      )}
    </div>
  );
}

export default CelPredicateField;
