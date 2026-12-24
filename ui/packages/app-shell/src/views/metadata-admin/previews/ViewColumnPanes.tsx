// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Compact controls for the View column bar.
 *
 *   • ColumnChip      — a single draggable column "pill": click to
 *     select (→ inspector), drag to reorder, × to remove. Designed to
 *     sit in a one-line toolbar above the live grid preview so the
 *     preview — not the field manager — owns the canvas.
 *
 *   • AddFieldPopover — an Airtable/Notion-style "+ Add field" button
 *     that opens a searchable checklist of the bound Object's fields.
 *     Click a field to append it as a column. Already-used fields are
 *     tagged "Added" but stay clickable (a table may show a field
 *     twice). Removal is explicit via the chip × so column-level config
 *     (label, width, sortable…) is never silently dropped. With `related`,
 *     a lookup's row opens to the fields of the record it points at.
 */

import * as React from 'react';
import { GripVertical, Plus, Search, X } from 'lucide-react';
import {
  Badge,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@object-ui/components';
import { useRelatedFieldGroups, type RelatedFieldGroup } from '@object-ui/plugin-list';
import { resolveFieldTypeMeta, resolveCategoryTone } from './field-types.js';
import type { ObjectFieldInfo } from './useObjectFields.js';
import { useMetadataLocale, t, tFormat } from '../i18n.js';
import { DraftChip } from '../../studio-design/StudioDraftMark.js';

const DND_MIME = 'text/x-objectui-viewcol';

function FieldIcon({ type }: { type: unknown }) {
  const meta = resolveFieldTypeMeta(type);
  const tone = resolveCategoryTone(type);
  const Icon = meta.Icon;
  return <Icon className={`h-3.5 w-3.5 shrink-0 ${tone.icon}`} />;
}

/* ───────────────────────────── Column chip ────────────────────────────── */

export function ColumnChip({
  index,
  label,
  fieldType,
  selected,
  canEdit,
  dragging,
  dropBefore,
  onSelect,
  onRemove,
  onDragStart,
  onDragEnd,
  onDragOverChip,
  onDropChip,
}: {
  index: number;
  label: string;
  fieldType: unknown;
  selected: boolean;
  canEdit: boolean;
  dragging: boolean;
  dropBefore: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOverChip: () => void;
  onDropChip: () => void;
}) {
  return (
    <div className="relative flex items-stretch">
      {dropBefore && (
        <span className="pointer-events-none absolute -left-1 top-0 h-full w-0.5 rounded bg-primary" />
      )}
      <div
        role="button"
        tabIndex={0}
        draggable={canEdit}
        aria-pressed={selected}
        onDragStart={(e) => {
          if (!canEdit) return;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(DND_MIME, String(index));
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onDragOver={(e) => {
          if (!canEdit || !dragging) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          onDragOverChip();
        }}
        onDrop={(e) => {
          if (!canEdit) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.stopPropagation();
          onDropChip();
        }}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={
          'group inline-flex items-center gap-1.5 rounded-md border bg-card py-1 pl-1.5 pr-1 text-xs transition-colors hover:border-primary/40 ' +
          (selected ? 'border-primary ring-1 ring-primary' : 'border-border') +
          (canEdit ? ' cursor-grab active:cursor-grabbing' : '')
        }
      >
        {canEdit && (
          <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 group-hover:text-muted-foreground" />
        )}
        <FieldIcon type={fieldType} />
        <span className="max-w-[12rem] truncate font-medium">{label}</span>
        {canEdit && (
          <span
            role="button"
            tabIndex={0}
            aria-label={`Remove ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onRemove();
              }
            }}
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive"
          >
            <X className="h-3 w-3" />
          </span>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────── Field list row (vertical) ──────────────────── */

/**
 * The default of {@link FieldListRow}'s `nameOnHover` for the rows below it.
 * Studio's list-view panel provides `true` around the list it hosts, so its
 * rows keep the machine name on hover only; nothing else provides it, so the
 * Setup designers' rows are unchanged.
 */
export const FieldListRowNameOnHover = React.createContext(false);

/**
 * FieldListRow — a full-width, vertically-stacked variant of {@link ColumnChip}
 * for the right-panel Fields list. Same HTML5 drag-and-drop contract (click to
 * select, drag the handle to reorder, × to remove) but laid out as a list row
 * (icon · label · machine name · remove) so it reads like a mainstream
 * low-code field manager rather than a horizontal toolbar.
 */
export function FieldListRow({
  index,
  label,
  fieldName,
  fieldType,
  selected,
  canEdit,
  dragging,
  dropBefore,
  onSelect,
  onRemove,
  onDragStart,
  onDragEnd,
  onDragOverRow,
  onDropRow,
  copilotAdded,
  nameOnHover: nameOnHoverProp,
}: {
  index: number;
  label: string;
  fieldName?: string;
  fieldType: unknown;
  selected: boolean;
  canEdit: boolean;
  dragging: boolean;
  dropBefore: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOverRow: () => void;
  onDropRow: () => void;
  /**
   * objectui#12725 — the AI copilot added this column in the pending draft:
   * the row carries the copilot's draft chip. Absent, the row is unchanged.
   */
  copilotAdded?: boolean;
  /**
   * Show the machine name only on hover (the label's title), not as the
   * secondary text beside it. Omitted, {@link FieldListRowNameOnHover} decides.
   */
  nameOnHover?: boolean;
}) {
  const nameOnHoverDefault = React.useContext(FieldListRowNameOnHover);
  const nameOnHover = nameOnHoverProp ?? nameOnHoverDefault;
  // The designer locale, read as this file's `AddFieldPopover` reads it
  // (objectui#10862): both hosts (`FieldsListEditor`, `ReportDefaultInspector`)
  // render the popover beside these rows.
  const locale = useMetadataLocale();
  return (
    <div className="relative">
      {dropBefore && (
        <span className="pointer-events-none absolute -top-0.5 left-0 right-0 h-0.5 rounded bg-primary" />
      )}
      <div
        role="button"
        tabIndex={0}
        draggable={canEdit}
        aria-pressed={selected}
        onDragStart={(e) => {
          if (!canEdit) return;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(DND_MIME, String(index));
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onDragOver={(e) => {
          if (!canEdit || !dragging) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          onDragOverRow();
        }}
        onDrop={(e) => {
          if (!canEdit) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.stopPropagation();
          onDropRow();
        }}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={
          'group flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-xs transition-colors hover:border-primary/40 ' +
          (selected ? 'border-primary ring-1 ring-primary ' : 'border-border ') +
          (canEdit ? 'cursor-grab active:cursor-grabbing' : '')
        }
      >
        {canEdit && (
          <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 group-hover:text-muted-foreground" />
        )}
        <FieldIcon type={fieldType} />
        {/* objectui#12693 — a row that reads a label keeps its field name
            reachable on hover as well as in the secondary text beside it. */}
        <span
          className="min-w-0 flex-1 truncate font-medium"
          title={fieldName && fieldName !== label ? fieldName : undefined}
        >
          {label}
        </span>
        {copilotAdded && (
          <DraftChip locale={locale} testId="studio-draft-element-chip" of={fieldName} />
        )}
        {fieldName && fieldName !== label && !nameOnHover && (
          <code className="max-w-[7rem] shrink-0 truncate text-[10px] text-muted-foreground">
            {fieldName}
          </code>
        )}
        {canEdit && (
          <span
            role="button"
            tabIndex={0}
            aria-label={tFormat('engine.viewColumnPanes.remove', locale, { label })}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onRemove();
              }
            }}
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive"
          >
            <X className="h-3 w-3" />
          </span>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────── Add-field popover ────────────────────────── */

const NO_RELATED_GROUPS: ReadonlyArray<RelatedFieldGroup> = [];

export function AddFieldPopover({
  fields,
  usedNames,
  loading,
  error,
  onAdd,
  nameOnHover = false,
  related,
}: {
  fields: ObjectFieldInfo[];
  usedNames: Set<string>;
  loading: boolean;
  error: string | null;
  onAdd: (field: ObjectFieldInfo) => void;
  /**
   * Keep each option's machine name off the list, reachable on hover only (the
   * option's title) — for the panels that speak business wording.
   */
  nameOnHover?: boolean;
  /**
   * objectstack#43833 — the fields of the records the lookups point at, for a
   * host whose columns can show one. `onOpen`: the picker is open, which is
   * when the host reads them. `onAdd` gets the column (`account.industry`).
   */
  related?: {
    groups: ReadonlyArray<RelatedFieldGroup>;
    onOpen: () => void;
    onAdd: (name: string, label: string) => void;
  };
}) {
  const locale = useMetadataLocale();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  // The builder's own fields first, then the ones the platform injects
  // (`system`), each in served order. The served object puts the injected
  // audit and owner columns ahead of the author's fields, and they are not
  // what a builder adds a column for first.
  const ordered = React.useMemo(
    () => [...fields.filter((f) => f.system !== true), ...fields.filter((f) => f.system === true)],
    [fields],
  );
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter(
      (f) => f.name.toLowerCase().includes(q) || f.label.toLowerCase().includes(q),
    );
  }, [ordered, query]);

  const relatedRows = useRelatedFieldGroups(related?.groups ?? NO_RELATED_GROUPS, query, 'add-field');

  const optionRow = (
    { name, label, type }: Pick<ObjectFieldInfo, 'name' | 'label' | 'type'>,
    add: () => void,
    code: string = name,
  ) => (
    <button
      key={name}
      type="button"
      onClick={add}
      className="flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-accent"
    >
      <FieldIcon type={type} />
      <span
        className="min-w-0 flex-1 truncate font-medium"
        title={(nameOnHover || code !== name) && name !== label ? name : undefined}
      >
        {label}
      </span>
      {code !== label && !nameOnHover && (
        <code className="max-w-[6rem] truncate text-[10px] text-muted-foreground">
          {code}
        </code>
      )}
      {usedNames.has(name) && (
        <Badge variant="secondary" className="px-1 py-0 text-[9px]">
          {t('engine.form.added', locale)}
        </Badge>
      )}
    </button>
  );
  /** One field of a related record: under its open lookup by its own name, in a search by its whole one. */
  const relatedRow = (f: RelatedFieldGroup['fields'][number], label: string, code: string) => (
    <li key={f.value}>
      {optionRow({ name: f.value, label, type: f.type ?? 'text' }, () => related?.onAdd(f.value, f.label), code)}
    </li>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) related?.onOpen();
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground hover:border-primary/40 hover:bg-accent/40 hover:text-foreground"
        >
          <Plus className="h-3.5 w-3.5" /> {t('engine.form.addFieldPlain', locale)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('engine.form.searchFields', locale)}
            className="h-8 w-full rounded border border-input bg-background pl-7 pr-2 text-xs outline-none focus:border-primary"
          />
        </div>
        <div className="max-h-72 overflow-auto p-1">
          {loading ? (
            <Hint>{t('engine.form.loadingFields', locale)}</Hint>
          ) : error ? (
            <Hint tone="warn">{tFormat('engine.form.noObjectFields', locale, { error })}</Hint>
          ) : filtered.length === 0 && relatedRows.matches.length === 0 ? (
            <Hint>
              {relatedRows.searchPending
                ? t('engine.form.loadingFields', locale)
                : query ? t('engine.form.noMatchingFields', locale) : t('engine.form.noFieldsOnObject', locale)}
            </Hint>
          ) : (
            <>
              {filtered.map((f) => {
                const toggle = relatedRows.renderToggle(f.name, f.label, 'h-7');
                const opened = relatedRows.openGroup(f.name);
                if (!toggle) return optionRow(f, () => onAdd(f));
                return (
                  <React.Fragment key={f.name}>
                    <div className="flex items-center">
                      {optionRow(f, () => onAdd(f))}
                      {toggle}
                    </div>
                    {opened && (
                      <div className="ps-5" data-testid={`add-field-related-${f.name}`}>
                        {relatedRows.renderOpen(opened, f.label, (r) =>
                          relatedRow(r, r.shortLabel, r.value.slice(f.name.length + 1)))}
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
              {relatedRows.matches.length > 0 && (
                <div data-testid="add-field-related">
                  <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">
                    {relatedRows.matchesHeading}
                  </div>
                  <ul role="list">{relatedRows.matches.map((r) => relatedRow(r, r.label, r.value))}</ul>
                </div>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Hint({ children, tone }: { children: React.ReactNode; tone?: 'warn' }) {
  return (
    <div
      className={
        'px-2 py-4 text-center text-[11px] ' +
        (tone === 'warn' ? 'text-amber-600 dark:text-amber-300' : 'text-muted-foreground')
      }
    >
      {children}
    </div>
  );
}
