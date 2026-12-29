// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ObjectPicker — the one object-name input the Studio inspectors share
 * (objectui#11783): a Lookup's *Related object*, a summary's child object, and
 * every flow reference whose kind is `object` (the trigger's *Object*, a CRUD
 * node's object, a screen's object form, …).
 *
 * ## Why it exists
 *
 * Both object-name inputs it replaces were a native `<input list>` that
 * committed the draft on every keystroke. The committed name is what the
 * inspectors downstream resolve (`useObjectFields` keys on the Lookup's
 * `reference`; `useFlowScope` and the entry-condition builder key on the
 * trigger's `objectName`), so typing one name sent one
 * `GET /meta/object/PREFIX` per keystroke, each a 404. And the datalist listed
 * every served object by bare name, the platform's own plumbing first.
 *
 * ## What it does instead
 *
 * - **Typing is local.** The text the author types lives here until it is
 *   COMMITTED: an option is chosen, Enter is pressed, or the input loses focus.
 *   Only then does `onCommit` run, so the draft — and everything that resolves
 *   the name — sees one value, once.
 * - **The value is still free text.** Enter and blur commit exactly what was
 *   typed, matched or not: a flow reference may hold an expression, and the
 *   server judges an unknown name as it always did. Escape abandons the typing.
 * - **Unless the door takes objects only (`objectsOnly`).** Where no
 *   expression is legal — the new-automation dialog's trigger object, a
 *   Lookup's *Related object*, a summary's child object — what
 *   was typed is never committed as itself: Enter and blur commit the object
 *   it names exactly, else the only pickable match left, else no object at
 *   all: the picker says no object is chosen and the value already stored
 *   stays (a typo never erases a chosen target; clearing the input on
 *   purpose still does). A typed prefix with one match shown is that match,
 *   the way a search box reads it. While the catalog is unread or its read
 *   failed nothing can be resolved, and the typed text is committed as is.
 * - **The options are the names already held,** from one list read made when
 *   the picker mounts ({@link useObjectCatalog}), shown with their labels and
 *   in three groups: this package's objects, then the other objects, then the
 *   platform's own objects in a *System* group that starts collapsed. A search
 *   reaches System objects without opening it, because a Lookup to `sys_user`
 *   is a real author need.
 *
 * "System" is the platform's own mark — the served object's `isSystem`
 * (`ObjectSchema` in `@objectstack/spec`) — never a name prefix and never a
 * list kept here.
 *
 * - **Only the package's closure is pickable (objectstack#28240).** Editing a
 *   package, an object outside its closure — not its own, not a declared
 *   dependency's, not the platform's — is one the publish gate refuses after
 *   the author has built on it. Such objects are listed last, disabled, in a
 *   group that starts collapsed, under the reason and, for each package they
 *   come from, a *Declare a dependency* door to the edited package's dialog
 *   with that package and a range on its installed version filled in
 *   (objectstack#44767); a declaration made there re-reads the closure and
 *   the object becomes pickable. The closure is the gate's own
 *   (`objectPickerClosure.ts`); where it cannot be read nothing is disabled.
 *   A package whose manifest the platform keeps fixed can declare nothing, so
 *   it draws no such door, and the target of a field there (`fieldTarget`) is
 *   not narrowed (objectstack#46631).
 *
 * - **At rest it reads as the label (objectui#12303).** While the input does
 *   not have focus, a committed name the catalog knows shows as that object's
 *   label, with the name beneath it as secondary text — smaller, monospace and
 *   muted, and the input's description — the way each option already reads
 *   and the Studio object header shows an object. Focus puts the name back in
 *   the input to edit, and a value the catalog does not know (an expression,
 *   a name not served) shows as itself, in monospace, as before. Display only:
 *   what is committed is always the name.
 *
 * Module-private: imported by its sibling inspectors and the flow header,
 * exported from no barrel.
 */

import * as React from 'react';
import { useParams } from 'react-router-dom';
import { cn, Input, Label } from '@object-ui/components';
import { useObjectLabel } from '@object-ui/i18n';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMetadataClient } from '../useMetadata.js';
import { usePickerLoad } from '../loadState.js';
import { t, tFormat, useMetadataLocale, type SupportedLocale } from '../i18n.js';
import { PackageFormDialog } from '../PackageFormDialog.js';
import { installedVersionRange } from '../packageDependencyRange.js';
import { FieldTargetPackageContext, usePackageObjectClosure } from './objectPickerClosure.js';

/** One object the picker can offer, read off one served list entry. */
export interface ObjectCatalogEntry {
  name: string;
  /** The authored label; absent when the object declares none. */
  label?: string;
  /** The served `isSystem` mark. */
  isSystem: boolean;
  /** The owning package (`_packageId`), when the entry names one. */
  packageId?: string;
  /** Served from its pending draft (`_draft`), not from the published version. */
  draft: boolean;
}

/**
 * Read one entry of `GET /meta/object?preview=draft`.
 *
 * `isSystem` is `true` only when the entry says so. A runtime-authored body —
 * published or draft — is served as stored and carries no `isSystem` key, and
 * the spec declares the key's default as `false`, so an absent key is the
 * declared default, not a guess.
 */
function readCatalogEntry(raw: unknown): ObjectCatalogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== 'string' || !r.name) return null;
  const label = typeof r.label === 'string' && r.label.trim() ? r.label : undefined;
  const packageId = typeof r._packageId === 'string' && r._packageId ? r._packageId : undefined;
  return {
    name: r.name,
    ...(label ? { label } : {}),
    isSystem: r.isSystem === true,
    ...(packageId ? { packageId } : {}),
    draft: r._draft === true,
  };
}

/**
 * The object catalog every picker offers: ONE read, made when the picker
 * mounts and never again while the author types.
 *
 * It reads the draft-overlaid list (`?preview=draft`) rather than the published
 * one plus the draft headers, because that one answer carries what the picker
 * shows for a draft-only object of this package — its own label from its
 * draft, its package and its `_draft` mark — where the draft headers carry the
 * name alone. A caller the server does not admit to pending drafts is answered
 * the published list, which is the list it could pick from anyway.
 *
 * The flow header's Trigger pill names its object through this same read
 * (objectui#13056), so the header and the Start node's picker draw one label.
 */
export function useObjectCatalog() {
  const client = useMetadataClient();
  // The read is asked ONCE per mount. The client is reached through a ref so
  // that a fresh client object (a discarded memo, a test double minted per
  // call) neither re-asks it nor keys anything on its identity (AGENTS.md #10).
  const clientRef = React.useRef(client);
  React.useEffect(() => {
    clientRef.current = client;
  });
  const load = React.useCallback(
    () =>
      clientRef.current
        .withPreviewDrafts(true)
        .list<unknown>('object')
        .then((items) => {
          const byName = new Map<string, ObjectCatalogEntry>();
          for (const raw of items) {
            const entry = readCatalogEntry(raw);
            if (entry && !byName.has(entry.name)) byName.set(entry.name, entry);
          }
          return [...byName.values()];
        }),
    [],
  );
  return usePickerLoad(load);
}

interface ObjectLabels {
  labels: ReadonlyMap<string, string>;
  /** A sentence below names an object: read the catalog (once). */
  want: () => void;
}

const ObjectLabelsContext = React.createContext<ObjectLabels | null>(null);
const NO_LABELS: ReadonlyMap<string, string> = new Map();

/** Reads the catalog and hands its labels up; mounted only once a label is wanted. */
function ObjectLabelsReader({ onLabels }: { onLabels: (labels: ReadonlyMap<string, string>) => void }) {
  const catalog = useObjectCatalog();
  const data = catalog.status === 'loaded' ? catalog.data : undefined;
  React.useEffect(() => {
    if (!data) return;
    const out = new Map<string, string>();
    for (const e of data) if (e.label) out.set(e.name, e.label);
    onLabels(out);
  }, [data, onLabels]);
  return null;
}

/**
 * Lends object labels to {@link useObjectDisplayName} for the panel below it.
 * The catalog is read once for the whole panel, and only after a sentence
 * that names an object mounts, so the sentences of one panel (the flow node
 * panel's "Fields of …") cost one read between them and a panel that names
 * no object reads nothing.
 */
export function ObjectLabelsProvider({ children }: { children?: React.ReactNode }) {
  const [wanted, setWanted] = React.useState(false);
  const [labels, setLabels] = React.useState<ReadonlyMap<string, string>>(NO_LABELS);
  const want = React.useCallback(() => setWanted(true), []);
  const value = React.useMemo(() => ({ labels, want }), [labels, want]);
  return (
    <ObjectLabelsContext.Provider value={value}>
      {wanted && <ObjectLabelsReader onLabels={setLabels} />}
      {children}
    </ObjectLabelsContext.Provider>
  );
}

/**
 * An object's label from the nearest {@link ObjectLabelsProvider}, else the
 * name itself — for sentences that name an object, which read as the author's
 * label and keep the machine name out of the text. A name the catalog does not
 * know (an expression, a name not served), or a sentence with no provider
 * above it, reads the name as it is.
 */
export function useObjectDisplayName(name: string | undefined): string {
  const ctx = React.useContext(ObjectLabelsContext);
  const want = ctx?.want;
  React.useEffect(() => {
    if (name && want) want();
  }, [name, want]);
  if (!name) return '';
  return ctx?.labels.get(name) ?? name;
}

/**
 * The package the author is editing in: Studio's `/studio/:packageId/...`
 * route, else the `?package=` an editor URL carries (ADR-0048), where `all` is
 * the list's "every package" scope and names none.
 */
function useEditingPackageId(): string | undefined {
  const { packageId } = useParams<{ packageId?: string }>();
  if (packageId) return packageId;
  try {
    const p = new URLSearchParams(window.location.search).get('package');
    return p && p !== 'all' ? p : undefined;
  } catch {
    return undefined;
  }
}

type GroupKey = 'package' | 'other' | 'system' | 'outside';

/** The catalog before it answered: one stable empty list, not a fresh one per render. */
const NO_ENTRIES: ObjectCatalogEntry[] = [];

type Row =
  | { kind: 'option'; id: string; entry: ObjectCatalogEntry; disabled?: boolean }
  | { kind: 'system-toggle'; id: string }
  | { kind: 'outside-toggle'; id: string }
  /** Why the outside group is disabled. */
  | { kind: 'reason'; id: string }
  /** One package outside objects come from, with the door to declare a dependency on it. */
  | { kind: 'declare'; id: string; packageId: string };

interface Section {
  key: GroupKey;
  /** The group's accessible name. */
  name: string;
  /** Whether the name is also drawn as a visible heading. */
  headed: boolean;
  rows: Row[];
}

function displayName(e: ObjectCatalogEntry): string {
  return e.label ?? e.name;
}

function byDisplayName(a: ObjectCatalogEntry, b: ObjectCatalogEntry): number {
  return displayName(a).localeCompare(displayName(b)) || a.name.localeCompare(b.name);
}

export interface ObjectPickerProps {
  /**
   * The visible label this picker renders and associates with its input. Omit
   * it when the caller draws its own label, and pass `ariaLabel` instead.
   */
  label?: string;
  /** The input's accessible name when the picker draws no label of its own. */
  ariaLabel?: string;
  /** The committed name. */
  value: string;
  /** Runs once per commit — a choice, Enter, or blur — never per keystroke. */
  onCommit: (name: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** The designer locale; defaults to the one the designer context carries. */
  locale?: SupportedLocale;
  /**
   * Commit only a name the catalog offers, never typed text as itself. For a
   * door where no expression is legal; off by default, so every flow
   * reference keeps its free text. While the catalog is not read, nothing can
   * be resolved and the typed text is committed as before.
   */
  objectsOnly?: boolean;
  /**
   * Keep the machine name off the panel: at rest the label alone shows, and
   * the name rides on the input's hover title instead of the secondary line
   * beneath it. Off by default; the flow node panel turns it on.
   */
  nameOnHover?: boolean;
  /**
   * The name is the target of a field: a Lookup's related object, a roll-up's
   * child object. Off for every other reference.
   */
  fieldTarget?: boolean;
}

export function ObjectPicker({
  label,
  ariaLabel,
  value,
  onCommit,
  disabled,
  placeholder,
  locale: localeProp,
  objectsOnly = false,
  nameOnHover = false,
  fieldTarget = false,
}: ObjectPickerProps) {
  const contextLocale = useMetadataLocale();
  const locale = localeProp ?? contextLocale;
  const catalog = useObjectCatalog();
  const editingPackageId = useEditingPackageId();
  const fieldPackageId = React.useContext(FieldTargetPackageContext);
  const closure = usePackageObjectClosure((fieldTarget && fieldPackageId) || editingPackageId);

  const inputId = React.useId();
  const listId = React.useId();
  const optionIdBase = React.useId();
  const nameLineId = React.useId();

  const [focused, setFocused] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  // What the author is typing. Shown instead of `value` only while the input
  // has focus; nothing outside this component sees it until a commit.
  const [text, setText] = React.useState(value);
  // Whether the author typed since the input took focus: the list filters on
  // the text only then, so focusing a filled input still offers every object.
  const [typed, setTyped] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const [systemOpen, setSystemOpen] = React.useState(false);
  const [outsideOpen, setOutsideOpen] = React.useState(false);
  // The outside package a dependency is being declared on, while the dialog is open.
  const [declaring, setDeclaring] = React.useState<string | null>(null);
  // The dialog has no trigger of its own to give the focus back to: this input
  // takes it when the dialog closes, and its list opens again with it.
  const inputRef = React.useRef<HTMLInputElement>(null);
  const declared = React.useRef(false);
  React.useEffect(() => {
    if (declaring !== null) declared.current = true;
    else if (declared.current) {
      declared.current = false;
      inputRef.current?.focus();
    }
  }, [declaring]);
  // objectsOnly — the text last refused, so the picker can say it is no object:
  // either no object is chosen, or the stored one is kept.
  const [refused, setRefused] = React.useState<string | null>(null);

  const entries = catalog.status === 'loaded' ? catalog.data : NO_ENTRIES;
  const query = typed ? text.trim().toLowerCase() : '';
  // objectstack#28240 — the names the edited package's closure admits; `null`
  // narrows nothing.
  const admitted = React.useMemo(() => (closure ? closure.admittedNames(entries, fieldTarget) : null), [closure, entries, fieldTarget]);
  // Whether a dependency can be declared on the edited package at all.
  const canDeclare = closure?.pkg.writable === true && !closure.fixed;

  // A package as Installed apps names it: in the reader's language, else its own name, else its id.
  const { packageName: localizedName } = useObjectLabel();
  const packageName = React.useCallback(
    (id: string) => localizedName({ id, name: closure?.listed.get(id)?.name }),
    [closure, localizedName],
  );

  const sections = React.useMemo<Section[]>(() => {
    const matches = (e: ObjectCatalogEntry) =>
      !query || e.name.toLowerCase().includes(query) || (e.label?.toLowerCase().includes(query) ?? false);
    const groupOf = (e: ObjectCatalogEntry): GroupKey =>
      admitted && !admitted.has(e.name)
        ? 'outside'
        : e.isSystem
          ? 'system'
          : editingPackageId && e.packageId === editingPackageId
            ? 'package'
            : 'other';
    const pick = (g: GroupKey) => entries.filter((e) => groupOf(e) === g).sort(byDisplayName);

    const optionRow = (entry: ObjectCatalogEntry): Row => ({ kind: 'option', id: '', entry });
    const own = pick('package').filter(matches).map(optionRow);
    const other = pick('other').filter(matches).map(optionRow);
    const systemAll = pick('system');
    const outsideAll = pick('outside');
    // The reason once, then each package's objects under that package's door.
    // A package no dependency can be declared on draws no door.
    const outsideRows = (outside: ObjectCatalogEntry[]): Row[] => {
      const byPackage = new Map<string, ObjectCatalogEntry[]>();
      for (const e of outside) {
        const from = e.packageId ?? '';
        byPackage.set(from, [...(byPackage.get(from) ?? []), e]);
      }
      return [
        { kind: 'reason', id: '' },
        ...[...byPackage]
          .sort(([a], [b]) => packageName(a).localeCompare(packageName(b)) || a.localeCompare(b))
          .flatMap(([from, members]): Row[] => [
            ...(from && canDeclare ? [{ kind: 'declare' as const, id: '', packageId: from }] : []),
            ...members.map((entry): Row => ({ kind: 'option', id: '', entry, disabled: true })),
          ]),
      ];
    };
    const ownName = t('engine.inspector.objectPicker.groupPackage', locale);
    const otherName = t('engine.inspector.objectPicker.groupOther', locale);
    const systemName = t('engine.inspector.objectPicker.groupSystem', locale);
    const out: Section[] = [];
    if (own.length) out.push({ key: 'package', name: ownName, headed: true, rows: own });
    // With no package group above it, the other objects are simply the list,
    // and draw no heading.
    if (other.length) out.push({ key: 'other', name: otherName, headed: own.length > 0, rows: other });
    if (query) {
      const found = systemAll.filter(matches).map(optionRow);
      if (found.length) out.push({ key: 'system', name: systemName, headed: true, rows: found });
    } else if (systemAll.length) {
      out.push({
        key: 'system',
        name: systemName,
        headed: false,
        rows: [{ kind: 'system-toggle', id: '' }, ...(systemOpen ? systemAll.map(optionRow) : [])],
      });
    }
    // Last, disabled: what this package may not reference (objectstack#28240).
    const outsideName = t('engine.inspector.objectPicker.groupOutside', locale);
    if (query) {
      const found = outsideAll.filter(matches);
      if (found.length) out.push({ key: 'outside', name: outsideName, headed: true, rows: outsideRows(found) });
    } else if (outsideAll.length) {
      out.push({
        key: 'outside',
        name: outsideName,
        headed: false,
        rows: [{ kind: 'outside-toggle', id: '' }, ...(outsideOpen ? outsideRows(outsideAll) : [])],
      });
    }
    let i = 0;
    for (const s of out) for (const r of s.rows) r.id = `${optionIdBase}-${i++}`;
    return out;
  }, [entries, query, editingPackageId, admitted, canDeclare, packageName, systemOpen, outsideOpen, locale, optionIdBase]);

  const rows = React.useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const systemCount = React.useMemo(
    () => entries.filter((e) => e.isSystem && (!admitted || admitted.has(e.name))).length,
    [entries, admitted],
  );
  const outsideCount = React.useMemo(
    () => (admitted ? entries.filter((e) => !admitted.has(e.name)).length : 0),
    [entries, admitted],
  );
  const activeRow = active >= 0 ? rows[active] : undefined;

  const activeId = activeRow?.id;
  React.useEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const close = () => {
    setOpen(false);
    setActive(-1);
    setTyped(false);
  };

  /** The one door to `onCommit`; an unchanged value is not a commit. */
  const commit = (next: string) => {
    setText(next);
    close();
    if (next !== value) onCommit(next);
  };

  /**
   * Commit what the author typed. Free text by default; with `objectsOnly`,
   * the object it names: the pickable option named exactly so, else the only
   * pickable option left. Text that names none is refused: the stored value
   * stays, the input shows it again, nothing is committed and the refusal is
   * shown. An input cleared on purpose still commits no object (`''`).
   */
  const commitTyped = () => {
    if (!objectsOnly || catalog.status !== 'loaded') {
      commit(text);
      return;
    }
    const wanted = text.trim();
    if (!wanted) {
      setRefused(null);
      commit('');
      return;
    }
    const pickable = rows.flatMap((r) => (r.kind === 'option' && !r.disabled ? [r.entry.name] : []));
    const name = pickable.includes(wanted) ? wanted : pickable.length === 1 ? pickable[0] : null;
    if (name === null) {
      // A typo must not erase the target already chosen: keep `value`.
      setRefused(wanted);
      setText(value);
      close();
      return;
    }
    setRefused(null);
    commit(name);
  };

  const choose = (row: Row) => {
    if (row.kind === 'system-toggle') {
      setSystemOpen((o) => !o);
      return;
    }
    if (row.kind === 'outside-toggle') {
      setOutsideOpen((o) => !o);
      return;
    }
    if (row.kind === 'declare') {
      close();
      setDeclaring(row.packageId);
      return;
    }
    // Outside the closure: listed so the author learns why, never committed.
    if (row.kind === 'reason' || row.disabled) return;
    setRefused(null);
    commit(row.entry.name);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((a) => Math.min(a + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && activeRow) choose(activeRow);
      else if (typed) commitTyped();
      else close();
    } else if (e.key === 'Escape' && open) {
      // Handled here, so the inspector does not read it as "clear selection".
      e.preventDefault();
      e.stopPropagation();
      setText(value);
      close();
    }
  };

  // At rest, a name the catalog knows reads as its label; the name is the
  // secondary line under the input (objectui#12303).
  const restingLabel = focused ? undefined : entries.find((e) => e.name === value)?.label;
  const shown = focused ? text : (restingLabel ?? value);
  const listLabel = label ?? ariaLabel;

  return (
    <div className="space-y-1">
      {label && (
        <Label htmlFor={inputId} className="text-xs text-muted-foreground">
          {label}
        </Label>
      )}
      <div className="relative">
        <Input
          ref={inputRef}
          id={inputId}
          role="combobox"
          aria-label={label ? undefined : ariaLabel}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && activeRow ? activeRow.id : undefined}
          aria-describedby={restingLabel && !nameOnHover ? nameLineId : undefined}
          title={restingLabel && nameOnHover ? value : undefined}
          autoComplete="off"
          spellCheck={false}
          value={shown}
          disabled={disabled}
          placeholder={placeholder}
          // A machine name is typed or shown in mono; the placeholder and a
          // label are prose. The chevron's room is reserved at the end.
          className={cn('h-8 pe-7 text-sm', !restingLabel && shown && 'font-mono')}
          onFocus={() => {
            setFocused(true);
            setText(value);
            setTyped(false);
            setActive(-1);
            setOpen(true);
          }}
          onChange={(e) => {
            setText(e.target.value);
            setTyped(true);
            setRefused(null);
            setActive(-1);
            setOpen(true);
          }}
          onBlur={() => {
            setFocused(false);
            // Only what the author typed is committed: a focus that typed
            // nothing must not write back a value that moved underneath it.
            if (typed) commitTyped();
            else close();
          }}
          onKeyDown={onKeyDown}
        />
        {/* Says the input opens a list; focusing it is what opens it. */}
        <ChevronDown
          aria-hidden
          data-testid="object-picker-chevron"
          className="pointer-events-none absolute end-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
        />
        {open && catalog.status !== 'error' && (
          <div
            id={listId}
            role="listbox"
            aria-label={listLabel}
            // Keep focus in the input, so choosing an option is not first a blur.
            onMouseDown={(e) => e.preventDefault()}
            className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {catalog.status === 'loading' && (
              <p className="px-2 py-1.5 text-[11px] text-muted-foreground">{t('engine.form.loadingOptions', locale)}</p>
            )}
            {catalog.status === 'loaded' && rows.length === 0 && (
              <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
                {t(objectsOnly ? 'engine.inspector.objectPicker.noMatchObjectsOnly' : 'engine.inspector.objectPicker.noMatch', locale)}
              </p>
            )}
            {sections.map((s) => (
              <div key={s.key} role="group" aria-label={s.name}>
                {s.headed && (
                  <div aria-hidden className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">
                    {s.name}
                  </div>
                )}
                {s.rows.map((row) => {
                  const isActive = activeRow?.id === row.id;
                  if (row.kind === 'system-toggle') {
                    const Chevron = systemOpen ? ChevronDown : ChevronRight;
                    return (
                      <div
                        key={row.id}
                        id={row.id}
                        role="option"
                        aria-selected={isActive}
                        data-system-toggle=""
                        onClick={() => choose(row)}
                        className={cn(
                          'flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-[11px] font-medium text-muted-foreground',
                          isActive && 'bg-accent text-accent-foreground',
                        )}
                      >
                        <Chevron className="h-3 w-3 shrink-0" />
                        {systemOpen
                          ? t('engine.inspector.objectPicker.hideSystem', locale)
                          : tFormat('engine.inspector.objectPicker.showSystem', locale, { count: systemCount })}
                      </div>
                    );
                  }
                  if (row.kind === 'outside-toggle') {
                    const Chevron = outsideOpen ? ChevronDown : ChevronRight;
                    return (
                      <div
                        key={row.id}
                        id={row.id}
                        role="option"
                        aria-selected={isActive}
                        data-outside-toggle=""
                        onClick={() => choose(row)}
                        className={cn(
                          'flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-[11px] font-medium text-muted-foreground',
                          isActive && 'bg-accent text-accent-foreground',
                        )}
                      >
                        <Chevron className="h-3 w-3 shrink-0" />
                        {outsideOpen
                          ? t('engine.inspector.objectPicker.hideOutside', locale)
                          : tFormat('engine.inspector.objectPicker.showOutside', locale, { count: outsideCount })}
                      </div>
                    );
                  }
                  if (row.kind === 'reason') {
                    return (
                      <div
                        key={row.id}
                        id={row.id}
                        role="option"
                        aria-selected={isActive}
                        aria-disabled
                        className={cn('rounded-sm px-2 py-1', isActive && 'bg-accent text-accent-foreground')}
                      >
                        <span data-outside-reason="" className="block text-2xs leading-snug text-muted-foreground">
                          {tFormat(
                            closure?.fixed
                              ? 'engine.inspector.objectPicker.outsideReasonFixed'
                              : 'engine.inspector.objectPicker.outsideReason',
                            locale,
                            { package: packageName(closure?.pkg.id ?? editingPackageId ?? '') },
                          )}
                        </span>
                      </div>
                    );
                  }
                  if (row.kind === 'declare') {
                    return (
                      <div
                        key={row.id}
                        id={row.id}
                        role="option"
                        aria-selected={isActive}
                        data-outside-declare={row.packageId}
                        title={row.packageId}
                        onClick={() => choose(row)}
                        className={cn(
                          'flex cursor-pointer items-baseline gap-2 rounded-sm px-2 pb-1 pt-1.5 text-2xs font-medium',
                          isActive && 'bg-accent text-accent-foreground',
                        )}
                      >
                        <span className="min-w-0 truncate">{packageName(row.packageId)}</span>{' '}
                        <span className="ms-auto shrink-0 text-primary underline-offset-2 hover:underline">
                          {t('engine.inspector.objectPicker.declareDependency', locale)}
                        </span>
                      </div>
                    );
                  }
                  const { entry } = row;
                  return (
                    <div
                      key={row.id}
                      id={row.id}
                      role="option"
                      aria-selected={isActive}
                      aria-disabled={row.disabled ? true : undefined}
                      data-object-name={entry.name}
                      onClick={() => choose(row)}
                      className={cn(
                        'flex flex-col rounded-sm px-2 py-1',
                        row.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                        isActive && 'bg-accent text-accent-foreground',
                        entry.name === value && 'font-medium',
                      )}
                    >
                      {/* Two lines, so neither the label nor the name is cut
                          short in a narrow inspector. Explicit spaces between
                          the parts: each is its own element, so without them
                          the option's accessible name reads as one run-on word. */}
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="min-w-0 truncate text-sm">{displayName(entry)}</span>
                        {entry.draft && (
                          <>
                            {' '}
                            <span data-draft-marker="" className="ms-auto shrink-0 text-[10px] text-muted-foreground">
                              {t('engine.inspector.draftSuffix', locale)}
                            </span>
                          </>
                        )}
                      </span>
                      {entry.label && (
                        <>
                          {' '}
                          <span className="truncate font-mono text-[11px] text-muted-foreground">{entry.name}</span>
                        </>
                      )}
                      {/* A package no dependency can be declared on draws no heading over its outside objects. */}
                      {row.disabled && entry.packageId && !canDeclare && (
                        <>
                          {' '}
                          <span data-outside-from="" className="truncate text-[10px] text-muted-foreground">
                            {tFormat('engine.inspector.objectPicker.outsideFrom', locale, { package: packageName(entry.packageId) })}
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>
      {restingLabel && !nameOnHover && (
        <p id={nameLineId} data-object-name-line="" className="truncate font-mono text-[10px] leading-tight text-muted-foreground">
          {value}
        </p>
      )}
      {refused !== null && (
        <p role="alert" data-object-refused="" className="text-[11px] leading-snug text-amber-600 dark:text-amber-300">
          {tFormat(
            // A stored target is kept (`commitTyped` restores it), so the line
            // must not say none is chosen; only an empty field has none.
            value
              ? 'engine.inspector.objectPicker.notAnObjectKept'
              : 'engine.inspector.objectPicker.notChosen',
            locale,
            { text: refused },
          )}
        </p>
      )}
      {declaring && closure && (
        <PackageFormDialog
          mode="edit"
          open
          onOpenChange={(next) => {
            if (!next) setDeclaring(null);
          }}
          manifest={closure.pkg.manifest}
          dependency={{
            id: declaring,
            range: installedVersionRange(closure.listed.get(declaring)?.manifest.version),
          }}
          installed={closure.listed}
          onSaved={() => setDeclaring(null)}
        />
      )}
      {catalog.status === 'error' && (
        <p role="status" className="text-[11px] leading-snug text-amber-600 dark:text-amber-300">
          {t('engine.form.optionsLoadFailedTitle', locale)}
          {catalog.message ? (
            <>
              {' '}
              <span className="break-words font-mono text-[10px] opacity-80">{catalog.message}</span>
            </>
          ) : null}
        </p>
      )}
    </div>
  );
}
