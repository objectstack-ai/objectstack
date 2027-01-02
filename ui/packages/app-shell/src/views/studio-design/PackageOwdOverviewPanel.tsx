// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PackageOwdOverviewPanel — the package-scoped Record Sharing Baseline (OWD)
 * overview (objectui#2505).
 *
 * A sibling surface in the Studio Access pillar, next to the permission-set
 * rail. Where the per-object Settings tab (`ObjectSettingsPanel`) edits one
 * object's `sharingModel` at a time, this table
 * surveys — and batch-edits — the OWD baseline of EVERY object the package
 * owns (published ∪ pending drafts, the same merge the pillars do).
 *
 * Ownership boundary (ADR-0090 / permission-model.md): every row here has the
 * same owner — the package author. This is an aggregation of N per-object
 * editing entry points within one ownership boundary, NOT a merge of OWD into
 * the per-principal permission-set matrix (which was considered and rejected).
 * It has no principal dimension.
 *
 *   • Save = the Studio top bar's one Save (objectstack#36511): each changed
 *     object's draft under the package scope — byte-for-byte what the
 *     per-object Settings tab writes — then that object's own publish, so the
 *     change is live at once. Cancel puts every dial back. A refused object
 *     keeps its edit on the page, and the reason is shown.
 *   • Each row's publish is pinned to the published row the load read
 *     (objectstack#36962, as objectstack#36726 pins the Studio editors): a
 *     publish over a row another writer published since is refused and the
 *     author is asked (reload, overwrite, keep editing), never replaced.
 *   • Each row's draft save goes through the same guard, pinned to the draft
 *     read of the load the edit was made on (objectstack#37515): a draft
 *     written since, or one that appeared after the page loaded, is refused
 *     and asked about, never overwritten or published unseen.
 *   • A row whose object holds the AI assistant's pending draft (copilot or
 *     MCP) says so (objectstack#36660): its Save publishes that whole draft,
 *     not only the sharing model, and its discard drops that object's draft
 *     at the package, asking first only over the row's own unsaved edit.
 *   • `controlled_by_parent` rows show the master link (read-only) under the
 *     row's dial.
 *   • There is no external column: `externalSharingModel` is retired by
 *     `@objectstack/spec` (objectstack#23268), so Studio neither reads,
 *     renders nor writes it (objectui#12353).
 *   • Read-only packages render badges only (the pillar's courtesy gate).
 */

import * as React from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { MetadataClient, MetadataLayered } from '@object-ui/data-objectstack';
// The ONE draft-envelope reader (objectui#8181): unwrap AND strip the
// framework's read decorations in one place. This file used to carry its own
// copy that did the unwrap and skipped the strip.
// …and `formatMetadataError`, the one metadata-save error reader (objectui#11302).
// …and `dropServedPicklistOptions`, the served -> authored conversion of a
// picklist-bound field (objectui#10202, objectui#11692).
import { dropServedPicklistOptions, extractDraftBody, formatMetadataError, readDraftChanges } from '@object-ui/data-objectstack';
import { StudioAiDraftNotice } from './StudioAiDraftNotice.js';
import { isAgentDraftSurface } from './StudioDraftMark.js';
import { emitMetadataRefresh, subscribeMetadataRefresh } from '../../assistant/assistantBus.js';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import { errorCodeIs } from '@object-ui/types';
import { useMetadata } from '@object-ui/react';
import type { I18nLabel } from '@objectstack/spec/ui';
import { findByName } from '../../hooks/useNavTargetLabel.js';
import { readObjectsByName } from '../../hooks/useObjectPresence.js';
import { withAdvisoriesHeldPerItem } from '../../providers/saveAdvisoryToast.js';
import { navItemLabelText } from '../metadata-admin/previews/navItemLabel.js';
import { readFields } from '../metadata-admin/previews/object-fields-io.js';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { isCompanySharingModel } from '@objectstack/spec/data';
import { audiencesFor, type VisibilityAudience } from '../defaultVisibilityChoices.js';
import {
  cbpMasterDetailDefaultsRequired,
  deriveMasterObject,
  owdEditOptions,
  owdSeeOptions,
  requireCbpMasterDetails,
  type OwdOption,
} from './owd-sharing.js';
import { toast } from 'sonner';
import {
  type DraftPin,
  type DraftReadForSave,
  type PublishedBasis,
  publishedBasis,
  readDraftForSave,
  useDraftSaveGuard,
  loadDraftPinSchemas,
  type DraftPinSchemas,
} from '../metadata-admin/DraftConflictDialog.js';
import {
  STUDIO_SAVE_TOAST_ID,
  publishSavedItem,
  publishedPinOfLayers,
  useStudioSaveEntry,
  type StudioSaveResult,
} from './studioSaveBar.js';


/**
 * A single object's loaded OWD values — read from its pending draft as-is when
 * one exists, else from its layered baseline (objectui#10765).
 */
interface OwdRow {
  name: string;
  label: string;
  /** Authored `sharingModel`; '' when unset (defaults to private, ADR-0090 D1). */
  internal: string;
  /** Who the object can be opened to: "own company" only where its records name one. */
  audiences: readonly VisibilityAudience[];
  /**
   * The master (parent) object the row derives under `controlled_by_parent`:
   * the reference of its one master `master_detail`, required or optional
   * (objectui#12326, objectstack#30905 ruling A). For a row loaded as
   * `controlled_by_parent` it is read from the body as stored, which is what
   * the runtime derives. For any other row it is the master the row would
   * derive once switched and saved here, since that save sets `required: true`
   * on each `master_detail` that writes no `required`. Undefined = no master:
   * zero `master_detail` fields, or two or more with no one master, an
   * authoring error the save door refuses.
   */
  master?: string;
  /** True when this object already has an unpublished draft. */
  hasDraft: boolean;
  /**
   * objectstack#36660 — that draft was written by the AI assistant (a
   * `copilot` or `mcp` entry in its read's `draftChanges`). The row's Save
   * publishes the whole draft, so the row says so and offers its discard.
   */
  aiDraft: boolean;
  /** True when the package's published list held this object at load (objectui#11799). */
  saved: boolean;
  /** What this load read, for an edit made on this row ({@link RowBasis}). */
  basis: RowBasis;
}

/**
 * objectstack#37515 — what a row's edit was made against: the reads of the
 * load the author saw. A Save writes the edit over THIS, never over a read
 * taken at Save time, so a draft another writer saved since, or one that
 * appeared after the page loaded, is refused at the draft door and asked
 * about, never overwritten and never published under the author's Save.
 */
interface RowBasis {
  /**
   * objectstack#36962 — the published row this row was loaded at, the pin its
   * Save's publish sends (`publishedPinOfLayers` of the row's layers read). A
   * row the published list does not hold has no published row: `If-None-Match:
   * *`, unless its layers were read and say otherwise. A layers read that
   * failed pins nothing.
   */
  published: DraftPin | null;
  /** [ADR-0171 D5] The published object this row was loaded from, for what went live since; absent, it has none. */
  source?: PublishedBasis;
  /**
   * The pin its draft save sends (`readDraftForSave` at the package the save
   * writes): `If-Match` the draft read, `If-None-Match: *` when the load read
   * none. A draft read that failed pins nothing.
   */
  draft: DraftPin | null;
  /** The pending draft the load read, as-is; `null` when it read none. */
  draftBody: Record<string, unknown> | null;
  /**
   * True when a draft was pending before this edit's first Save: a refused
   * publish then takes back nothing (`publishSavedItem`'s `hadDraft`).
   */
  hadDraft: boolean;
  /** True when the draft read neither served a draft nor said there is none: a failure. */
  draftUnread: boolean;
  /** The server's refusal, when the draft read was refused `403` (`readDraftForSave`). */
  draftRefused?: unknown;
}

/** One draft read, as the basis of an edit made over it. */
function draftBasisOf(read: DraftReadForSave<Record<string, unknown>>): Omit<RowBasis, 'published' | 'source'> {
  const draftBody = extractDraftBody(read.answer) ?? null;
  return {
    draft: read.pin,
    draftBody,
    hadDraft: !!draftBody,
    // `pin` is `If-None-Match: *` for an answer of "no draft"; a read that
    // failed answers nothing and pins nothing.
    draftUnread: !draftBody && read.pin === null && !('refused' in read),
    ...('refused' in read ? { draftRefused: read.refused } : {}),
  };
}

/** The key a row's {@link RowBasis} is held under: the package and the object, never the name alone. */
function basisKey(packageId: string, name: string): string {
  return JSON.stringify([packageId, name]);
}

/** An object's layers at the package this table lists and saves; a read that fails answers `null`. */
function readLayeredAt(
  client: MetadataClient,
  packageId: string,
  name: string,
): Promise<MetadataLayered<Record<string, unknown>> | null> {
  // ADR-0048 — the layers at the package this table lists and saves, the
  // object's owner here: a layered read naming no package is refused for a
  // name two packages hold.
  return client.layered<Record<string, unknown>>('object', name, { packageId }).catch(() => null);
}

/** The published baseline a layers read serves, `{}` for none. */
function baselineOf(layered: unknown): Record<string, unknown> {
  const lay = (layered ?? {}) as { effective?: Record<string, unknown>; code?: Record<string, unknown> };
  return (lay.effective ?? lay.code ?? {}) as Record<string, unknown>;
}

/**
 * One object's two reads for this table: its layered baseline and its pending
 * draft. The baseline is used only when there is no draft (objectui#10765).
 *
 * objectui#11799 — an object the package's published list does not hold has
 * never been saved, so it has no layer, and `GET …/layers` answers 404 for it.
 * Such an object is not asked while its draft is in hand. Should no draft come
 * back (a failed read, or the object was published or discarded since the
 * list was read), its baseline is read as before. A saved object is read
 * exactly as before: both reads together.
 */
async function readObjectBodies(
  client: MetadataClient,
  packageId: string,
  name: string,
  saved: boolean,
): Promise<[MetadataLayered<Record<string, unknown>> | null, DraftReadForSave<Record<string, unknown>>]> {
  const readLayered = () => readLayeredAt(client, packageId, name);
  // objectstack#37515 — the draft is read at the address the row's draft save
  // writes (`?package=`), so the version it serves pins that save.
  const readDraft = () => readDraftForSave<Record<string, unknown>>(client, 'object', name, packageId);
  if (saved) return Promise.all([readLayered(), readDraft()]);
  const draftRead = await readDraft();
  if (extractDraftBody(draftRead.answer)) return [null, draftRead];
  return [await readLayered(), draftRead];
}

/**
 * objectstack#36962 — the pin a row's Save publishes with, from the load's
 * reads ({@link RowBasis.published}): the layers it read, else, for a row the
 * published list does not hold (its layers not asked while its draft is in
 * hand), no published row. A saved row whose layers read failed pins nothing.
 */
function publishedPinOfRow(schemas: DraftPinSchemas, layered: unknown, saved: boolean): DraftPin | null {
  if (layered) return publishedPinOfLayers(schemas, layered);
  return saved ? null : { ifNoneMatch: '*' };
}

/** The user's working value for one row ('' = unset). */
interface OwdEdit {
  internal: string;
}

/** What a dial shows for `value`: its row, or the stored value itself where no row holds it. */
function dialLabel(options: readonly OwdOption[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

/**
 * objectstack#27458 — the prerequisite a `controlled_by_parent` save brings
 * with it: each `master_detail` field it makes required, as `field → master`.
 * Empty when the save makes none required.
 */
function cbpPrerequisite(fields: unknown): string[] {
  return readFields(fields)
    .entries.filter((e) => cbpMasterDetailDefaultsRequired(e.def))
    .map((e) => `${e.name} → ${typeof e.def.reference === 'string' ? e.def.reference : '?'}`);
}

/** The confirm a refused prerequisite opens: what becomes required, and what the server said. */
interface CbpPrereq {
  object: string;
  relations: string[];
  issues: string[];
}

/** The item a stored value none of a dial's options carries is shown by. */
const OUTSIDE_OPTIONS = 'outside';

/**
 * objectui#11865 — one row's sharing-model dial, drawn with the shared
 * `Select`, the control the object settings panel's dials (`SettingsPicker`)
 * pick with. They used to be browser-native `<select>`s. What a pick writes is
 * unchanged: `onPick` receives the picked option's own `value`, the string the
 * native control's `change` carried, and the row's working value takes it as
 * before. Re-picking the current option changes nothing, as it did there.
 *
 * - Items carry their option's INDEX, not its value: the dial opens on an
 *   option whose value is `''` ("not set"), which `SelectItem` refuses.
 * - A stored value none of the options carries gets an item of its own,
 *   labelled with the value, so the trigger shows what the object holds. The
 *   native control showed "not set" there, which is not what the object says.
 *   Picking that item changes nothing.
 * - Read-only draws no dial at all, as before: the row shows the value's label.
 * - The native controls had no label, so the triggers have no name either.
 */
function OwdPicker({
  value,
  options,
  onPick,
  className,
  testId,
  disabled,
}: {
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onPick: (value: string) => void;
  className: string;
  testId: string;
  disabled?: boolean;
}) {
  const at = options.findIndex((o) => o.value === value);
  return (
    <Select
      value={at !== -1 ? String(at) : OUTSIDE_OPTIONS}
      onValueChange={(token) => {
        // `undefined` for the outside item: it is the stored value, so there is nothing to change.
        const picked = options[Number(token)];
        if (picked) onPick(picked.value);
      }}
      disabled={disabled}
    >
      <SelectTrigger data-testid={testId} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {at === -1 && <SelectItem value={OUTSIDE_OPTIONS}>{value}</SelectItem>}
        {options.map((o, i) => (
          <SelectItem key={`${i}:${o.value}`} value={String(i)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The conflict guard's reload, left to the Save that met the conflict (see the guard's use below). */
function keepPageOnReload(): void {}

/** The classes a dial takes, at the size the native control had. */
const DIAL = 'h-7 min-w-[13rem] px-2 py-1 text-[12px]';

export interface PackageOwdOverviewPanelProps {
  client: MetadataClient;
  packageId: string;
  /** Bumped on package publish → re-read the freshly published baseline. */
  publishNonce?: number;
  /**
   * Courtesy gate: read-only packages render badges only (the framework's
   * ADR-0124 D1 — server enforces, client is courtesy).
   */
  readOnly?: boolean;
  locale: SupportedLocale;
  /** Object to scroll to / highlight (deep-link from the permission matrix badge). */
  highlightObject?: string | null;
  /** objectui#2600 — mirrors the unsaved-row state up to the host pillar, whose
   * rail/header navigation unmounts this panel (SPA nav, so no beforeunload).
   * Reports `false` on unmount so a confirmed discard clears the host's guard —
   * same contract as PermissionMatrixEditPage's own onDirtyChange. */
  onDirtyChange?: (dirty: boolean) => void;
}

export function PackageOwdOverviewPanel({
  client,
  packageId,
  publishNonce = 0,
  readOnly = false,
  locale,
  highlightObject,
  onDirtyChange,
}: PackageOwdOverviewPanelProps): React.ReactElement {
  const [rows, setRows] = React.useState<OwdRow[]>([]);
  const [edits, setEdits] = React.useState<Record<string, OwdEdit>>({});
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  // Some row differs from what was loaded; read by a load that is under way.
  const isDirtyRef = React.useRef(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [prereq, setPrereq] = React.useState<CbpPrereq | null>(null);
  // objectstack#36962 — each row's publish is pinned to the published row its
  // load read (`recordPublished`), so a Save over a row another writer
  // published since opens the conflict dialog instead of replacing it.
  // objectstack#37515 — and each row's draft save to the draft its load read
  // (`recordRead`, `save`), so a draft another writer saved since, or one that
  // appeared after the load, opens the same dialog. The guard's own reload is
  // not used: the Save that met the conflict re-reads the table itself once
  // its pass ends (`reloadKeeping`), keeping the edits of the rows it did not
  // save, which a reload of the whole table would drop.
  const {
    save: saveDraftGuarded,
    recordRead,
    recordPublished,
    publish: publishPinned,
    heldDraftVersion,
    dialog: conflictDialog,
  } = useDraftSaveGuard(client, keepPageOnReload);
  // What each row's edit was made against ({@link RowBasis}), keyed by package
  // and name: a load that keeps a row's edit keeps the basis the edit was made
  // on, never the fresh read. It is the panel's own record, sent to the guard
  // again before each row's save: a conflict's reload clears every pin the
  // guard holds, for every row, while this pass goes on with the rows after
  // it. Each installed load rebuilds it from its own rows, and a row's entry
  // goes once its publish lands: the guard then holds the receipt's pin.
  const editPinsRef = React.useRef(new Map<string, RowBasis>());
  // Loads are sequenced: only the last one started installs its rows and pins,
  // so an earlier load finishing late never re-pins a kept edit to its read.
  const loadSeqRef = React.useRef(0);
  // What the last load showed is behind the live-metadata pulse (see the pulse's effect).
  const staleRef = React.useRef(false);
  // The master a `controlled_by_parent` row derives under is named by its
  // label (`ux-conventions.labels-over-machine-names`): this package's own
  // object as this table reads it (its pending draft included), else the
  // served object's label, else its machine name. A master outside this
  // package is read by name (`readObjectsByName`), so the panel asks for the
  // few masters it names, never the whole object registry.
  const shellMetadata = useMetadata();
  const servedMasters = readObjectsByName(
    shellMetadata,
    rows.flatMap((r) => (r.master && !rows.some((o) => o.name === r.master) ? [r.master] : [])),
  );
  const masterLabelOf = (master: string): string =>
    rows.find((r) => r.name === master)?.label ||
    navItemLabelText(findByName(servedMasters, master)?.label as I18nLabel | undefined, locale).trim() ||
    master;

  // `keep` names the rows whose edits the caller puts back over this load.
  // `quiet` keeps the table on screen until the read lands, and for good when
  // it fails or a row was edited meanwhile.
  // Resolves `false` when a later load superseded this one: it installed nothing.
  const load = React.useCallback(async (keep?: ReadonlySet<string>, quiet = false): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const current = () => seq === loadSeqRef.current;
    staleRef.current = false;
    if (!quiet) {
      setLoaded(false);
      setLoadError(null);
    }
    try {
      // Objects this package owns: published records ∪ pending draft headers
      // (the same union the Data / Access rails build). `list()` sees published
      // metadata only, so a draft-only object appears via `listDrafts()`.
      const [list, draftHeaders] = await Promise.all([
        client.list<Record<string, unknown>>('object', { packageId }),
        client.listDrafts({ packageId, type: 'object' }).catch(() => [] as Array<{ name?: string }>),
      ]);
      const publishedLabel = new Map<string, string>();
      const names: string[] = [];
      const seen = new Set<string>();
      for (const raw of list || []) {
        const item = ((raw as { item?: unknown }).item ?? raw) as Record<string, unknown>;
        const name = String(item.name ?? '');
        if (!name || seen.has(name)) continue;
        seen.add(name);
        names.push(name);
        publishedLabel.set(name, String(item.label ?? name));
      }
      for (const d of draftHeaders || []) {
        const name = String(d?.name ?? '');
        if (!name || seen.has(name)) continue;
        seen.add(name);
        names.push(name);
      }

      // The list row carries `sharingModel` but not reliably `fields` (needed
      // for the master link), and never the pending-draft value — so read each
      // object's body (its pending draft as-is, else its layered baseline),
      // exactly as the per-object Settings tab does, and derive every column
      // from that one source.
      const pinSchemas = await loadDraftPinSchemas();
      const built = await Promise.all(
        names.map(async (name): Promise<OwdRow> => {
          // objectui#11799 — saved = held by the published list read above.
          const saved = publishedLabel.has(name);
          const [layRaw, draftRead] = await readObjectBodies(client, packageId, name, saved);
          const baseline = baselineOf(layRaw);
          const draftBasis = draftBasisOf(draftRead);
          const draftBody = draftBasis.draftBody;
          // The pending draft is the whole document: read it as-is, and the
          // published baseline only when no draft exists (objectui#10765). A
          // spread over `effective` showed a model the draft had cleared as
          // still set, from the published layer.
          const body = draftBody ?? baseline;
          const internal = typeof body.sharingModel === 'string' ? body.sharingModel : '';
          return {
            name,
            label: String(body.label ?? publishedLabel.get(name) ?? name),
            internal,
            audiences: audiencesFor(body, internal),
            master: deriveMasterObject(
              internal === 'controlled_by_parent' ? body.fields : requireCbpMasterDetails(body.fields),
            ),
            hasDraft: !!draftBody,
            aiDraft: !!draftBody && (readDraftChanges(draftRead.answer) ?? []).some((change) => isAgentDraftSurface(change.by)),
            saved,
            basis: {
              ...draftBasis,
              published: publishedPinOfRow(pinSchemas, layRaw, saved),
              ...(layRaw
                ? {
                    source: publishedBasis(
                      layRaw,
                      (layers) => dropServedPicklistOptions(baselineOf(layers)),
                      () => client.layered<Record<string, unknown>>('object', name, { packageId }),
                    ),
                  }
                : {}),
            },
          };
        }),
      );
      if (!current()) return false;
      if (quiet && isDirtyRef.current) {
        // Read again once that edit is cancelled.
        staleRef.current = true;
        return false;
      }
      built.sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
      // objectstack#36962, objectstack#37515 — each row's save is pinned to
      // what this load read; a kept edit stays pinned to the reads it was made on.
      const bases = new Map<string, RowBasis>();
      for (const r of built) {
        const key = basisKey(packageId, r.name);
        const prior = keep?.has(r.name) ? editPinsRef.current.get(key) : undefined;
        const basis = prior ?? r.basis;
        bases.set(key, basis);
        recordRead('object', r.name, packageId, basis.draft);
        recordPublished('object', r.name, packageId, basis.published, basis.source);
      }
      editPinsRef.current = bases;
      setLoadError(null);
      setRows(built);
      // Reset working edits to the freshly loaded baseline.
      setEdits(Object.fromEntries(built.map((r) => [r.name, { internal: r.internal }])));
      return true;
    } catch (e) {
      if (current() && !quiet) setLoadError(formatMetadataError(e));
      return current();
    } finally {
      if (current()) setLoaded(true);
    }
  }, [client, packageId, recordPublished, recordRead]);

  React.useEffect(() => {
    void load();
  }, [load, publishNonce]);

  // Deep-link highlight — scroll the linked object's row into view.
  const rowRefs = React.useRef<Record<string, HTMLTableRowElement | null>>({});
  React.useEffect(() => {
    if (!highlightObject || !loaded) return;
    const el = rowRefs.current[highlightObject];
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlightObject, loaded]);

  const setEdit = React.useCallback((name: string, patch: Partial<OwdEdit>) => {
    setEdits((prev) => ({ ...prev, [name]: { ...prev[name], ...patch } }));
  }, []);

  // A row is dirty when its working value differs from the loaded baseline.
  const rowState = React.useMemo(() => {
    return rows.map((r) => {
      const e = edits[r.name] ?? { internal: r.internal };
      const dirty = e.internal !== r.internal;
      return { row: r, edit: e, dirty };
    });
  }, [rows, edits]);

  const dirtyCount = rowState.filter((s) => s.dirty).length;

  // Report dirty transitions to the host (see onDirtyChange). Ref-stabilized
  // so a non-memoized callback prop doesn't refire the effect; the unmount
  // cleanup reports `false` so a deliberately-discarded panel clears the
  // host's guard state.
  const isDirty = dirtyCount > 0;
  React.useLayoutEffect(() => {
    isDirtyRef.current = isDirty;
  });
  // What is published past this tab (`os push`) is read on the live-metadata
  // pulse (objectstack#48074), once no row is edited. The pulse of this page's
  // own Save comes before the read that ends it, and asks for no other.
  const [pulse, setPulse] = React.useState(0);
  React.useEffect(
    () =>
      subscribeMetadataRefresh(() => {
        staleRef.current = true;
        setPulse((n) => n + 1);
      }),
    [],
  );
  React.useEffect(() => {
    if (staleRef.current && loaded && !isDirty) void load(undefined, true);
  }, [pulse, loaded, isDirty, load]);
  const onDirtyChangeRef = React.useRef(onDirtyChange);
  React.useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  });
  React.useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);
  React.useEffect(
    () => () => {
      onDirtyChangeRef.current?.(false);
    },
    [],
  );
  // objectstack#26846 — a refusal answers the edits it was sent. Once every
  // row is back at its loaded value ("No changes") there is nothing left for
  // it to judge, so it goes; an edit that stays dirty keeps it.
  React.useEffect(() => {
    if (!isDirty) setSaveError(null);
  }, [isDirty]);

  // objectstack#36511 — the top bar's Save: each changed row's draft, then that
  // object's own publish, one row after another. A row refused keeps its edit
  // on the page and is named in the refusal; the rows saved are live.
  const doSave = React.useCallback(async (force = false): Promise<StudioSaveResult> => {
    const changed = rowState.filter((s) => s.dirty);
    if (changed.length === 0) return { kind: 'declined' };
    setSaving(true);
    setSaveError(null);
    setPrereq(null);
    const refused: Array<{ name: string; label: string; reason: string; edit: OwdEdit }> = [];
    let saved = 0;
    const savedNames = new Set<string>();
    // objectstack#36962 — rows whose publish met a newer published row and
    // whose author chose to reload it: the row is read back, not kept as edited.
    const reloadedNames = new Set<string>();
    const unsavedOf = (rowsChanged: typeof changed) =>
      rowsChanged.filter((c) => !savedNames.has(c.row.name) && !reloadedNames.has(c.row.name));
    // Read the rows back from the server, then put back the edits of the rows
    // this pass did not save.
    const reloadKeeping = async (unsaved: ReadonlyArray<{ row: { name: string }; edit: OwdEdit }>) => {
      // A later load (the package was published meanwhile) superseded this
      // one: it reset every row, as a plain load does, so no edit is put back.
      if (!(await load(new Set(unsaved.map((u) => u.row.name))))) return;
      if (unsaved.length > 0) {
        setEdits((prev) => ({ ...prev, ...Object.fromEntries(unsaved.map((u) => [u.row.name, u.edit])) }));
      }
    };
    try {
      // Each changed row lands as that object's package-scoped DRAFT: the edit
      // applied to just `sharingModel` (unset → drop the key) of the body the
      // edit was made over (below), saved through the guard, then that one
      // object published. Identical to the per-object Settings write, N times.
      for (const s of changed) {
        const key = basisKey(packageId, s.row.name);
        const held = editPinsRef.current.get(key);
        let basis: Omit<RowBasis, 'published' | 'source'>;
        let baseline: Record<string, unknown> = {};
        if (held && !held.draftUnread) {
          // objectstack#37515 — the draft the load read is the body the edit
          // was made over, and its version pins the save: a draft another
          // writer saved since, or one that appeared after the load (`If-None-
          // Match: *`), is refused at the door and asked about. With no draft,
          // it is the published document the load read, held by its version;
          // one served without a version is read again now.
          basis = held;
          if (!held.draftBody) baseline = held.published && held.source ? held.source.body : baselineOf(await readLayeredAt(client, packageId, s.row.name));
        } else {
          // No load read says what the draft is: the load's draft read failed,
          // or this row went live earlier and has not been read back since.
          // The body is read now, at the address the save writes, and that
          // read pins the save. objectui#11799 — the row's saved state from the
          // load decides whether the baseline is asked before the draft is in hand.
          const [layRaw, draftRead] = await readObjectBodies(client, packageId, s.row.name, s.row.saved);
          basis = draftBasisOf(draftRead);
          baseline = baselineOf(layRaw);
        }
        // objectstack#29148 — a draft the server refused to read is no absence:
        // a body seeded from the published layer would be saved over it.
        if (basis.draftRefused !== undefined) {
          refused.push({
            name: s.row.name,
            label: s.row.label,
            reason: t('engine.studio.refusal.draftUnreadable', locale),
            edit: s.edit,
          });
          continue;
        }
        // The pending draft is the whole document — the edit lands on it as-is,
        // and on the published baseline only when no draft exists
        // (objectui#10765): a spread over `effective` would put back every key
        // the draft had deleted and save them again as this object's draft.
        const next: Record<string, unknown> = { ...(basis.draftBody ?? baseline) };
        if (s.edit.internal) next.sharingModel = s.edit.internal;
        else delete next.sharingModel;
        // objectui#12326 — switching to `controlled_by_parent` sets
        // `required: true` on each `master_detail` field that writes no
        // `required`, as the per-object Settings tab does: the save door would
        // read the omission as an optional master. An explicit
        // `required: false` is an optional master and is kept.
        let relations: string[] = [];
        if (s.edit.internal === 'controlled_by_parent' && next.fields !== undefined) {
          relations = cbpPrerequisite(next.fields);
          next.fields = requireCbpMasterDetails(next.fields);
        }
        // objectui#11692 — `next` is seeded from a SERVED object read, where a
        // picklist-bound field carries `picklist` beside the options the
        // runtime resolved from the list; the authoring door refuses the two
        // together, for the whole object. So the resolved `options` stay out of
        // the body, on every bound field and on nothing else.
        const body = dropServedPicklistOptions(next);
        // Sent to the guard again before each row's save: an earlier row's
        // reload in this pass cleared the guard's pins.
        recordRead('object', s.row.name, packageId, basis.draft);
        // objectstack#36962 — and so its publish stays pinned to the published
        // row this row was loaded at, or to the one this save puts its edit
        // together with (ADR-0171 D5). A row with no entry went live earlier in
        // this session: the guard holds that publish's receipt, and nothing is
        // re-sent.
        if (held) recordPublished('object', s.row.name, packageId, held.published, held.source);
        try {
          const wrote = await saveDraftGuarded('object', s.row.name, body, {
            mode: 'draft',
            packageId,
            surface: 'studio',
            // objectstack#27458 — forced only after the author confirmed the
            // prerequisite below, and only on the rows that carry one.
            ...(force && relations.length > 0 ? { force: true } : {}),
          });
          // The draft moved and the author chose to reload: nothing was
          // written, and the row is read back once the pass ends.
          if (wrote === 'reloaded') {
            reloadedNames.add(s.row.name);
            continue;
          }
        } catch (e) {
          // objectstack#27458 — making the relationship required is a change
          // the server's destructive-change guard asks to confirm (409). Name
          // the prerequisite and offer it, instead of a dead-end banner. The
          // guard stands: nothing is forced until the author confirms, and the
          // Save stops here with every edit still on the page.
          if (!force && relations.length > 0 && (e as { status?: number })?.status === 409 && errorCodeIs(e, 'DESTRUCTIVE_CHANGE')) {
            const issues = (e as { issues?: unknown }).issues;
            // Rows this pass already published are live: the page reads them
            // back before it asks, so it never shows a live row as unsaved, and
            // Cancel never puts back a value the server no longer holds. Every
            // row not yet saved keeps its edit for the confirm's second pass.
            if (saved > 0 || reloadedNames.size > 0) await reloadKeeping(unsavedOf(changed));
            setPrereq({
              object: s.row.label,
              relations,
              issues: (Array.isArray(issues) ? issues : [])
                .map((i) => String((i as { message?: unknown })?.message ?? ''))
                .filter(Boolean),
            });
            return { kind: 'declined' };
          }
          refused.push({ name: s.row.name, label: s.row.label, reason: formatMetadataError(e), edit: s.edit });
          continue;
        }
        // The draft now holds this save: the next save of the row's edit is
        // pinned to the version it left (the guard's receipt), over this body.
        const token = heldDraftVersion('object', s.row.name, packageId);
        const written: RowBasis = {
          ...basis,
          published: held?.published ?? null,
          ...(held?.source ? { source: held.source } : {}),
          draft: token ? { ifMatch: token } : null,
          draftBody: body,
          draftUnread: false,
        };
        if (held) editPinsRef.current.set(key, written);
        // A draft that was pending when the edit was made over it is published
        // with it, the author having seen it; a refused publish takes back only
        // the draft this save wrote.
        const live = await publishSavedItem(
          client,
          // objectstack#37440 — and to the draft this save wrote (`token`, its
          // receipt): a draft another writer changed in between is not published.
          { type: 'object', name: s.row.name, packageId, ...(token ? { draftVersion: token } : {}) },
          basis.hadDraft,
          publishPinned,
        );
        // The draft this save wrote was taken back: the row holds no draft again.
        if (!live.ok && live.draftDiscarded && held) {
          editPinsRef.current.set(key, { ...written, draft: { ifNoneMatch: '*' }, draftBody: null });
        }
        // The published row moved and the author chose to reload it: the row
        // is read back once the pass ends, and the pass goes on with the other
        // rows, each still pinned to its own load. The draft this Save wrote is
        // taken back first, unless a draft was pending before the Save: that
        // draft is kept, now carrying the edit, and its next publish stays
        // pinned to the version the conflict was raised on (the guard's rule 9).
        if (!live.ok && 'reloaded' in live) {
          reloadedNames.add(s.row.name);
          continue;
        }
        if (!live.ok) {
          refused.push({ name: s.row.name, label: s.row.label, reason: formatMetadataError(live.error), edit: s.edit });
          continue;
        }
        saved += 1;
        savedNames.add(s.row.name);
        // Live: no draft is left, and the guard holds the publish's receipt.
        editPinsRef.current.delete(key);
      }
      // A Save leaves no draft: the publish told the ledger behind Changes.
      // The reload puts every dial back at what the server holds: a refused
      // row's edit stays on the page, unsaved.
      if (saved > 0 || reloadedNames.size > 0) await reloadKeeping(unsavedOf(changed));
      // A row the author reloaded was not saved: the Save did not go through as asked.
      if (refused.length === 0) return { kind: reloadedNames.size > 0 ? 'declined' : 'saved' };
      const reason = refused
        .map((r) => tFormat('engine.studio.save.refusedLine', locale, { item: r.label, reason: r.reason }))
        .join('\n');
      setSaveError(reason);
      return { kind: 'refused', reason };
    } finally {
      setSaving(false);
    }
  }, [rowState, client, packageId, load, locale, publishPinned, recordPublished, recordRead, saveDraftGuarded, heldDraftVersion]);

  // objectstack#36660 (epic objectstack#36510 decision 1) — 放弃 AI 的改动 on a
  // row: that object's whole pending draft is dropped at this package
  // (`DELETE /meta/object/NAME?state=draft&package=`), never the package's
  // batch. The table is read back; the other rows keep their unsaved edits,
  // and this row's own unsaved edit, which goes with the draft, is asked about first.
  const [discardingAiDraft, setDiscardingAiDraft] = React.useState<string | null>(null);
  const discardAiDraft = React.useCallback(
    async (name: string) => {
      const own = rowState.find((s) => s.row.name === name);
      if (!own?.row.aiDraft) return;
      // objectstack#38302 — an object the published list did not hold is
      // deleted by the discard; the other rows keep their edits either way.
      const ask = t(
        own.row.saved
          ? 'engine.studio.owd.aiDraftDiscardConfirmUnsaved'
          : 'engine.studio.owd.aiDraftDiscardConfirmUnsavedUnpublished',
        locale,
      );
      if (own.dirty && !window.confirm(ask)) return;
      const others = rowState.filter((s) => s.dirty && s.row.name !== name);
      setDiscardingAiDraft(name);
      setSaveError(null);
      try {
        await client.reset('object', name, { state: 'draft', packageId });
        // The ledger behind Changes re-reads, one item fewer.
        emitMetadataRefresh();
        if (await load(new Set(others.map((o) => o.row.name)))) {
          if (others.length > 0) {
            setEdits((prev) => ({ ...prev, ...Object.fromEntries(others.map((o) => [o.row.name, o.edit])) }));
          }
        }
      } catch (e) {
        setSaveError(tFormat('engine.studio.aiDraft.discardFailed', locale, { reason: formatMetadataError(e) }));
      } finally {
        setDiscardingAiDraft(null);
      }
    },
    [rowState, client, packageId, load, locale],
  );

  // Cancel: every dial back at what the server holds, nothing sent.
  const doCancel = React.useCallback(() => {
    setEdits(Object.fromEntries(rows.map((r) => [r.name, { internal: r.internal }])));
    setSaveError(null);
    setPrereq(null);
  }, [rows]);

  useStudioSaveEntry(
    !readOnly && loaded && !loadError
      ? {
          label: t('engine.studio.owd.title', locale),
          order: 0,
          dirty: isDirty,
          held: null,
          save: () => doSave(),
          cancel: doCancel,
        }
      : null,
  );

  // The prerequisite's confirm saves again, forced on the rows that carry one;
  // it is the author's answer to the top bar's Save, so it reports as Save does.
  const confirmPrereq = React.useCallback(async () => {
    const result = await withAdvisoriesHeldPerItem(() => doSave(true));
    if (result.kind === 'saved') {
      toast.success(tFormat('engine.studio.save.done', locale, { items: t('engine.studio.owd.title', locale) }), {
        id: STUDIO_SAVE_TOAST_ID,
      });
    }
  }, [doSave, locale]);

  const say = (key: string) => t(key, locale);
  // The line for a customer with one company, where a row offers "own company" or, read-only, shows it.
  const saysOwnCompany =
    loaded &&
    !loadError &&
    rowState.some(({ row, edit }) =>
      readOnly
        ? isCompanySharingModel(edit.internal)
        : edit.internal !== 'controlled_by_parent' && row.audiences.includes('company'),
    );
  return (
    <div className="flex h-full flex-col" data-testid="owd-overview">
      {/* objectui#12456 — the overview's title and subtitle are the item
          header above this panel, so its own header is the toolbar row: what
          the dials decide. objectstack#36511 — its Save is the top bar's.
          objectstack#36905 — a read-only package's one mark is that header's
          (objectui#12453), so this row draws none. */}
      <div className="flex items-center gap-3 border-b px-6 py-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t('engine.studio.owd.description', locale)}</p>
      </div>

      {conflictDialog}

      <Dialog open={!!prereq} onOpenChange={(open) => !open && setPrereq(null)}>
        <DialogContent data-testid="owd-cbp-prereq">
          <DialogHeader>
            <DialogTitle>{t('engine.studio.owd.cbpPrereqTitle', locale)}</DialogTitle>
            <DialogDescription>
              {tFormat('engine.studio.owd.cbpPrereqDesc', locale, { object: prereq?.object ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            {prereq?.relations.map((r) => (
              <li key={r} className="font-mono text-xs">{r}</li>
            ))}
          </ul>
          {prereq && prereq.issues.length > 0 && (
            <ul className="max-h-48 space-y-1 overflow-auto text-xs text-muted-foreground">
              {prereq.issues.map((m, i) => (
                <li key={i} className="border-s-2 border-amber-500 ps-2">{m}</li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPrereq(null)}>{t('engine.cancel', locale)}</Button>
            <Button data-testid="owd-cbp-prereq-confirm" onClick={() => void confirmPrereq()} disabled={saving}>
              {t('engine.studio.owd.cbpPrereqConfirm', locale)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {saveError && (
        <p className="border-b bg-destructive/10 px-4 py-2 text-[11px] text-destructive">{saveError}</p>
      )}

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!loaded ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t('engine.studio.loading', locale)}</p>
        ) : loadError ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t('engine.studio.owd.loadFailed', locale)}</p>
        ) : rows.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t('engine.studio.owd.none', locale)}</p>
        ) : (
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="px-2 py-1.5 text-start font-medium">{t('engine.studio.owd.colObject', locale)}</th>
                <th className="px-2 py-1.5 text-start font-medium">{t('engine.studio.owd.colInternal', locale)}</th>
                <th className="px-2 py-1.5 text-start font-medium">{t('engine.studio.owd.colEdit', locale)}</th>
              </tr>
            </thead>
            <tbody>
              {rowState.map(({ row, edit, dirty }) => {
                const isParent = edit.internal === 'controlled_by_parent';
                const audiences = row.audiences;
                const seeOptions = owdSeeOptions(edit.internal, audiences, say, { unset: true, parent: true });
                const editOptions = owdEditOptions(edit.internal, audiences, say);
                return (
                  <tr
                    key={row.name}
                    ref={(el) => {
                      rowRefs.current[row.name] = el;
                    }}
                    data-testid={`owd-row-${row.name}`}
                    className={
                      'border-b align-top ' +
                      (highlightObject === row.name ? 'bg-primary/5' : '')
                    }
                  >
                    <td className="px-2 py-2">
                      <span className="flex flex-col gap-0.5">
                        <span className="flex items-center gap-1.5">
                          {/* The object's label alone; its machine name is the
                              tooltip (objectstack#34795). */}
                          <span
                            className="font-medium text-foreground"
                            title={row.label !== row.name ? row.name : undefined}
                            data-testid={`owd-object-name-${row.name}`}
                          >
                            {row.label}
                          </span>
                          {dirty && (
                            <span
                              data-testid={`owd-dirty-${row.name}`}
                              className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-300"
                            >
                              {t('engine.studio.owd.unsaved', locale)}
                            </span>
                          )}
                          {row.hasDraft && !row.aiDraft && !dirty && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              {t('engine.studio.unpublishedDraft', locale)}
                            </span>
                          )}
                        </span>
                        {/* objectstack#36660 — the object's pending draft is the
                            AI assistant's: this row's Save publishes all of it. */}
                        {row.aiDraft && (
                          <StudioAiDraftNotice
                            locale={locale}
                            text={t('engine.studio.owd.aiDraftNotice', locale)}
                            published={row.saved}
                            onDiscard={readOnly ? undefined : () => void discardAiDraft(row.name)}
                            busy={discardingAiDraft !== null || saving}
                            className="mt-1"
                          />
                        )}
                      </span>
                    </td>

                    {/* Sharing model (sharingModel) — plus the master link for
                        controlled_by_parent rows. */}
                    <td className="px-2 py-2">
                      {readOnly ? (
                        <span className="text-muted-foreground">{dialLabel(seeOptions, edit.internal)}</span>
                      ) : (
                        <OwdPicker
                          value={edit.internal}
                          testId={`owd-internal-${row.name}`}
                          onPick={(v) => setEdit(row.name, { internal: v })}
                          className={DIAL}
                          options={seeOptions}
                        />
                      )}
                      {isParent && (
                        <span
                          data-testid={`owd-master-${row.name}`}
                          title={t('engine.studio.owd.masterTip', locale)}
                          className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          {row.master
                            ? tFormat('engine.studio.owd.byParent', locale, { master: masterLabelOf(row.master) })
                            : t('engine.studio.owd.byParentNoMaster', locale)}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      {editOptions.length === 0 ? null : readOnly ? (
                        <span className="text-muted-foreground">{dialLabel(editOptions, edit.internal)}</span>
                      ) : (
                        <OwdPicker
                          value={edit.internal}
                          testId={`owd-edit-${row.name}`}
                          onPick={(v) => setEdit(row.name, { internal: v })}
                          className={DIAL}
                          options={editOptions}
                          disabled={editOptions.length === 1}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {saysOwnCompany && (
          <p data-testid="owd-company-note" className="mt-3 px-2 text-2xs text-muted-foreground">
            {t('engine.studio.settings.whoCompanyNote', locale)}
          </p>
        )}
      </div>
    </div>
  );
}

export default PackageOwdOverviewPanel;
