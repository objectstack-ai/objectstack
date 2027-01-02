// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#28569 (ADR-0146 Consequences, D1, D2) — the All metadata area's
 * simplified form editor for an email template and a translation.
 *
 * Setup edits both on the generic item page. Here the area opens them in this
 * editor instead (`metadataArea.ts#areaItemOpensFormEditor`): the fields the
 * Setup form offers, beside the type's preview. Both are the Setup pieces,
 * mounted, not copied: the form is `SchemaForm` over the schema the server
 * serves for the type, else `default-schemas.ts`'s entry (the generic page's
 * own resolution), and the preview is the one `previews/index.ts` registers
 * for the type (`EmailTemplatePreview`, `TranslationPreview`).
 *
 * ## Where an edit is written
 *
 *  - On a writable package: that package's draft, as the pillars save one
 *    (the shared autosave, the version pin of `useDraftSaveGuard`).
 *  - On a read-only base: nothing until Customize is pressed. The first saved
 *    edit asks the ensure door for the base's pair (`<base>.custom`) and
 *    writes the pair's draft, declaring `overrides: { package, basedOn }`
 *    (`overrideDraftBody`). "Restore package original" deletes the pair's draft and row.
 *    These are N-17's controls (`StudioCustomizeControls.tsx`), reused.
 *
 * A pending draft, on either, is published or discarded here
 * (`StudioItemDraftStrip.tsx`), that one item and member alone.
 *
 * ## One member at a time
 *
 * An email template is one item per `(name, locale)`: the editor opens the
 * member the list's row link names (`?member=`), reads, writes, declares and
 * restores that member alone, and keeps the locale out of the form, so an
 * edit never moves into another member. A translation is one locale bundle
 * whose override replaces the whole bundle (ADR-0146 D2), and the editor says
 * so before the first save.
 *
 * ## A dataset (objectstack#30064)
 *
 * On a read-only base the area opens a dataset here too
 * (`metadataArea.ts#AREA_CUSTOMIZE_EDITOR_TYPES`): the type's registered
 * designer (`DatasetDefaultInspector`) in place of the form, beside its
 * preview, customized as above, the whole dataset copied into the pair. A
 * dataset feeds every dashboard and report built on it, so the editor lists
 * what uses it, from the references read (`client.references`), before
 * anything is published; and a refusal the header's Publish kept for it is
 * shown here, at the item, as on its Pending changes entry.
 *
 * ## A view, dashboard, report or page (objectstack#36502)
 *
 * Their Customize door was the Interfaces pillar's. With that pillar retired,
 * the area opens a read-only base's item of these types here as it opens a
 * dataset: the type's registered designer (`ViewDefaultInspector`,
 * `DashboardDefaultInspector`, `ReportDefaultInspector`,
 * `PageDefaultInspector`) beside its preview, customized as above, with the
 * override mark and its Restore.
 *
 * ## A page's canvas (objectstack#43590)
 *
 * A page's content is its blocks, so its preview is the page designer's
 * canvas, wired as the generic item page wires it: the canvas is handed the
 * selection and the patch, and a selected block swaps the settings for the
 * type's registered inspector. The canvas stands first and wider, with a
 * Design / Preview switch. A page made from source has no blocks: its source
 * is the settings form's field, and the other pane is the live result alone.
 *
 * ## A part selected in the settings (objectstack#44476)
 *
 * The settings hand on a selection too, for every type that registers an
 * inspector of its parts: a click on a view's column opens the column's panel
 * in the settings' place, a dashboard's component its own. Closing the panel
 * comes back to the settings. Before Customize the panel shows the values and
 * takes none; a page's canvas takes no selection then. Beside the settings the
 * preview of these types stays a rendering, no canvas. Settings left broken
 * for a panel hold the save until they are open again and report themselves.
 *
 * ## The names, in the session's language (objectstack#43802)
 *
 * The buffer is the item as stored. For a read-only base's item the settings,
 * the canvas and the preview are handed that document with the names readers
 * of the session's language see (`itemTextBuffer.ts`), and a name typed in
 * another language than the source language is saved as a draft of that
 * language's translation in the pair (`useItemTexts.ts`), never as the stored
 * text every other language reads. The Source tab shows the stored document.
 * A column's label is not one of these names: no translation holds it, so it
 * is stored as typed and read in every language.
 */

import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { authoredPublished, extractDraftBody, formatMetadataError } from '@object-ui/data-objectstack';
import { Eye, Link2, Lock, MousePointer2 } from 'lucide-react';
import { SchemaForm } from '../metadata-admin/SchemaForm.js';
import { resolveResourceConfig } from '../metadata-admin/registry.js';
import { useRegisteredMetadataPreview, type MetadataSelection } from '../metadata-admin/preview-registry.js';
import { useRegisteredMetadataInspector } from '../metadata-admin/inspector-registry.js';
import { issueSliceFingerprint } from '../metadata-admin/issuePath.js';
import { SourcePageEditor } from '../metadata-admin/previews/SourcePageEditor.js';
import { useRegisteredMetadataDefaultInspector } from '../metadata-admin/default-inspector-registry.js';
import { useReferencesScan, type ReferencesState } from '../item-tools/ReferencesPanel.js';
import { useMetadataClient, useMetadataTypes } from '../metadata-admin/useMetadata.js';
import { loadDraftPinSchemas, publishedBasis, readDraftForSave, useDraftSaveGuard } from '../metadata-admin/DraftConflictDialog.js';
import { t, tFormat, translateMetadataType, useMetadataLocale } from '../metadata-admin/i18n.js';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';
import { useMetadataRefreshNonce } from './useMetadataRefreshNonce.js';
import { plainRefusal, type StudioRefusal } from './metadataError.js';
import { StudioRefusalStrip } from './StudioRefusalStrip.js';
import { useDraftAutoSave, type DraftSend } from './useDraftAutoSave.js';
import {
  StudioCustomizeButton,
  StudioOverrideChip,
  StudioRestoreOriginalDialog,
  overrideDraftBody,
  useServedOverride,
  type CustomizeBlock,
} from './StudioCustomizeControls.js';
import type { StudioBaseCustomization } from './StudioDesignSurface.js';
import { removeItemTexts } from '../itemTextTranslation.js';
import { isTextItemType } from '../itemTextSlots.js';
import { loadItemTexts, useItemTexts } from './useItemTexts.js';
import { StudioTranslationTable } from './StudioTranslationTable.js';
import { readAuthoredDraft } from './authoredDraft.js';
import { publishedPinOfLayers } from './studioSaveBar.js';
import { useStudioItemDraft, type ItemDrafts, type ItemSaveOutcome } from './StudioItemDraftStrip.js';
import { ResourceDetailHeader } from '../metadata-admin/ResourceDetailHeader.js';
import { ItemToolTabPanel, ItemToolTabStrip, offeredItemToolTabs, useItemToolTab } from '../item-tools/ItemToolTabs.js';
import { useCanAuthorMetadata, useCanReadAuthoringTrail } from '../../hooks/useCanAuthorMetadata.js';

/**
 * objectstack#30285 — what the form still offers for a translation item: its
 * identity and language. Its translation groups are the table's, below it.
 */
const TRANSLATION_FORM_KEYS = new Set(['label', 'locale', 'description']);

/** The keys the form never offers: the identity, and the declaration Customize writes. */
function hiddenFieldsOf(type: string, schema?: Record<string, unknown>): string[] {
  // An email template's locale is its member: an edit of it would write another member.
  if (type === 'email_template') return ['name', 'locale', 'overrides'];
  if (type === 'translation') {
    const properties = schema?.properties;
    const keys = properties && typeof properties === 'object' ? Object.keys(properties) : [];
    return ['name', 'overrides', ...keys.filter((key) => key !== 'name' && key !== 'overrides' && !TRANSLATION_FORM_KEYS.has(key))];
  }
  return ['name', 'overrides'];
}

/** `doc` without its top-level `_` keys: the read's decorations are not the item's. */
function savedBody(doc: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (!key.startsWith('_')) body[key] = value;
  }
  return body;
}

/**
 * objectstack#43590 — how a page's own document says it is edited: `source`,
 * a page made from source; `config`, a list page drawn from its settings;
 * `blocks`, a page composed of blocks. The order is `PagePreview`'s.
 */
function pageSurfaceOf(draft: Record<string, unknown>): 'blocks' | 'config' | 'source' {
  const config = draft.interfaceConfig as { source?: unknown } | undefined;
  if (config?.source) return 'config';
  return draft.kind === 'html' || draft.kind === 'react' ? 'source' : 'blocks';
}

/** The stored text of the page block or view column a selection names, or `undefined` when the draft has none there. */
function selectedBlockText(draft: Record<string, unknown>, selection: MetadataSelection): string | undefined {
  const slots = draft.slots as Record<string, unknown> | undefined;
  const path = selection.id
    // A slot holds one block or a list of them; its selection always counts.
    .replace(/^slot:([^:]+):(\d+)/, (_all, slot: string, at: string) =>
      Array.isArray(slots?.[slot]) ? `slots.${slot}.${at}` : `slots.${slot}`,
    )
    .replace(/\[(\d+)\]/g, '.$1');
  return issueSliceFingerprint(draft, path);
}

/** The Design / Preview switch over a page's canvas, the generic item page's. */
function PageCanvasModeSwitch({
  previewOnly,
  onChange,
  locale,
}: {
  previewOnly: boolean;
  onChange: (previewOnly: boolean) => void;
  locale: string;
}): React.ReactElement {
  const modes = [
    { preview: false, label: t('engine.edit.designMode', locale), Icon: MousePointer2 },
    { preview: true, label: t('engine.edit.previewMode', locale), Icon: Eye },
  ];
  return (
    <div className="flex shrink-0 border-b bg-background px-3 py-1.5">
      <div
        role="tablist"
        aria-label={t('engine.edit.designer', locale)}
        data-testid="studio-bundle-editor-canvas-mode"
        className="inline-flex items-center rounded-md border bg-muted/40 p-0.5"
      >
        {modes.map(({ preview, label, Icon }) => (
          <button
            key={String(preview)}
            type="button"
            role="tab"
            aria-selected={previewOnly === preview}
            onClick={() => onChange(preview)}
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors',
              previewOnly === preview ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The referring items of a references read, one per item: a dashboard binding
 * it twice is one dashboard. A translation names the item and shows nothing of
 * its own, so it is none of them (objectstack#43802).
 */
function referringItems(state: ReferencesState): Array<{ type: string; name: string; label: string }> {
  if (state.status !== 'loaded') return [];
  const seen = new Set<string>();
  const out: Array<{ type: string; name: string; label: string }> = [];
  for (const ref of state.items) {
    if (ref.fromType === 'translation') continue;
    const key = `${ref.fromType}/${ref.fromName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: ref.fromType, name: ref.fromName, label: ref.fromLabel || ref.fromName });
  }
  return out;
}

/**
 * objectstack#30064 — what uses this item, read once by the references read
 * (`client.references`, the item tools' 引用关系): a dataset's dashboards and
 * reports, each opening in the area. A failed read says it failed and offers
 * the read again; it never reads as "nothing uses it".
 */
function StudioBundleUsedBy({
  type,
  name,
  packageId,
  basePath,
  locale,
}: {
  type: string;
  name: string;
  packageId: string;
  basePath: string;
  locale: string;
}): React.ReactElement {
  const navigate = useNavigate();
  const client = useMetadataClient();
  const { state, load } = useReferencesScan(client, type, name);
  const loadRef = React.useRef(load);
  React.useLayoutEffect(() => {
    loadRef.current = load;
  });
  React.useEffect(() => {
    void loadRef.current();
  }, []);
  const items = referringItems(state);
  return (
    <section
      data-testid="studio-bundle-editor-used-by"
      data-state={state.status}
      aria-label={t('engine.edit.references', locale)}
      className="border-b bg-amber-500/5 px-4 py-2 text-xs text-foreground"
    >
      {state.status === 'error' ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="min-w-0 flex-1">
            {t('engine.studio.area.formEditor.usedByError', locale)}
          </p>
          <button
            type="button"
            data-testid="studio-bundle-editor-used-by-retry"
            onClick={() => void load()}
            className="inline-flex h-6 shrink-0 items-center rounded-md border bg-background px-2 text-[11px] font-medium hover:bg-muted"
          >
            {t('engine.edit.refsRetry', locale)}
          </button>
        </div>
      ) : state.status !== 'loaded' ? (
        <p role="status" className="text-muted-foreground">
          {t('engine.edit.refsScanning', locale)}
        </p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">{t('engine.studio.area.formEditor.usedByNone', locale)}</p>
      ) : (
        <>
          <p className="flex items-center gap-1.5 font-medium">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            {tFormat(
              items.length === 1 ? 'engine.studio.area.formEditor.usedByOne' : 'engine.studio.area.formEditor.usedByOther',
              locale,
              { count: items.length },
            )}
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {items.map((item) => (
              <li key={`${item.type}/${item.name}`}>
                <button
                  type="button"
                  data-testid="studio-bundle-editor-used-by-item"
                  data-type={item.type}
                  data-name={item.name}
                  title={item.name}
                  onClick={() =>
                    navigate(
                      `${basePath}/${encodeURIComponent(item.type)}/${encodeURIComponent(item.name)}?${new URLSearchParams({ package: packageId })}`,
                    )
                  }
                  className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-md border bg-background px-2 hover:bg-muted"
                >
                  <span className="truncate">{item.label}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{translateMetadataType(item.type, locale)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export interface StudioBundleItemEditorProps {
  /** The package the area is open on. */
  packageId: string;
  /** `email_template` or `translation` (`AREA_FORM_EDITOR_TYPES`), or a read-only package's `dataset`, `view`, `dashboard`, `report` or `page` (`AREA_CUSTOMIZE_EDITOR_TYPES`). */
  type: string;
  name: string;
  /** The bundle member the URL names (`?member=`); absent for the canonical one and for a translation. */
  member?: string;
  /** The package is not writable (the area's gate). */
  readOnly: boolean;
  /** On a read-only base, what the Studio surface customizes it with; `null` otherwise. */
  customization?: StudioBaseCustomization | null;
  /** Bumped by the header's Publish: the buffer re-reads what is served. */
  publishNonce?: number;
  /** Told when a draft save lands, so the header's pending count follows it. */
  onDraftSaved?: (saved?: { type: string; name: string }) => void;
  /** The area's root (`MetadataAreaHost.basePath`), for the links to what uses the item. */
  basePath: string;
  /** objectstack#30064 — what the header's last Publish refused for this item, kept until it is resolved. */
  publishRefusal?: StudioRefusal | null;
}

export function StudioBundleItemEditor({
  packageId,
  type,
  name,
  member,
  readOnly,
  customization = null,
  publishNonce = 0,
  onDraftSaved,
  basePath,
  publishRefusal = null,
}: StudioBundleItemEditorProps): React.ReactElement {
  const locale = useMetadataLocale();
  const navigate = useNavigate();
  const client = useMetadataClient();
  const { entries } = useMetadataTypes(client);
  const entry = entries.find((e) => e.type === type);
  // objectstack#36901 (decision 8) — the item page's tabs, the generic page's
  // shared strip: the form beside its preview is Details (the preview here is
  // the form's live rendering, not an editing canvas, so it is no tab of its
  // own); References, History (with the audit log) and Source (with the
  // layered comparison) are the tools.
  const canReadTrail = useCanReadAuthoringTrail();
  const canAuthor = useCanAuthorMetadata();
  const offeredTabs = React.useMemo(() => offeredItemToolTabs({ trail: canReadTrail }), [canReadTrail]);
  const itemTab = useItemToolTab(offeredTabs);
  const config = resolveResourceConfig(type, entry);
  // The generic page's resolution: the served schema first, the fallback second.
  const schema =
    (entry?.schema as Record<string, unknown> | undefined) ??
    (config.defaultSchema as Record<string, unknown> | undefined);
  // objectstack#30285 — a translation's table shows its source text and gaps itself.
  const isTranslation = type === 'translation';
  const RegisteredPreview = useRegisteredMetadataPreview(type);
  const Preview = isTranslation ? null : RegisteredPreview;
  // objectstack#30064 — a type with a designer of its own (a dataset) is edited in it, not in the form.
  const Designer = useRegisteredMetadataDefaultInspector(type);
  // What the designer reports as blocking (a dimension with no field): held, never sent.
  const [blocking, setBlocking] = React.useState(0);
  const memberScope = React.useMemo(() => (member ? { member } : {}), [member]);
  const target = JSON.stringify([packageId, type, name, member ?? '']);
  // The part selected, for the item it was selected on: a block on a page's
  // canvas (objectstack#43590), a column or a component in the settings (objectstack#44476).
  const PartInspector = useRegisteredMetadataInspector(type);
  const [picked, setPicked] = React.useState<{ target: string; selection: MetadataSelection } | null>(null);
  const [previewOnly, setPreviewOnly] = React.useState(false);
  // A block left while its inspector reported it broken holds the save for as
  // long as the draft carries that same block text, wherever it is moved to.
  const [heldBlocks, setHeldBlocks] = React.useState<Array<{ selection: MetadataSelection; text: string }>>([]);
  // The settings were left broken for the part now open: only they can report themselves whole again.
  const [settingsLeftBroken, setSettingsLeftBroken] = React.useState(false);

  // The customization as last handed down, read by the load and the saves, so
  // the pair the ensure door answers mid-edit never reloads the buffer.
  const customizationRef = React.useRef(customization);
  React.useLayoutEffect(() => {
    customizationRef.current = customization;
  });
  const customizationKnown = customization !== null;

  const [draft, setDraft] = React.useState<Record<string, unknown>>({});
  const [loadedFor, setLoadedFor] = React.useState('');
  const [hasDraft, setHasDraft] = React.useState(false);
  const [neverPublished, setNeverPublished] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [error, setError] = React.useState<StudioRefusal | null>(null);
  const [loadError, setLoadError] = React.useState<StudioRefusal | null>(null);
  // The server's refusal of this item's draft read (`403`): a pending draft is
  // there that this author may not read, so no buffer is installed over it.
  // Held as thrown and worded at render, so a language switch rewords it
  // without a reload. `error: null`: a draft was served whose stored copy the
  // layered read did not serve (objectstack#30859), so none is installed either.
  const [draftRefused, setDraftRefused] = React.useState<{ error: unknown } | null>(null);
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const reload = React.useCallback(() => setReloadNonce((n) => n + 1), []);
  // What is published past this tab (`os push`) is read on the live-metadata
  // pulse (objectstack#48074), once no edit is waiting and no draft is pending:
  // a draft's publish stays pinned to the published version read before it.
  const metadataRefresh = useMetadataRefreshNonce(dirty || saving || hasDraft);
  const readAtRef = React.useRef({ target: '', metadataRefresh });
  const dirtyRef = React.useRef(dirty);
  React.useLayoutEffect(() => {
    dirtyRef.current = dirty;
  });
  const guard = useDraftSaveGuard(client, reload);
  // Stable for the editor's life: the guard's own members.
  const { recordRead, recordPublished, forget } = guard;
  const texts = useItemTexts({ type, stored: draft, guard, locale });
  const { install: installTexts, patch: patchShown, replace: replaceStored, save: saveTexts } = texts;
  // The language the texts are read in follows the session's once no edit is waiting to be saved.
  const { language: sessionLanguage } = useObjectTranslation();
  const [textLanguage, setTextLanguage] = React.useState(sessionLanguage);
  React.useEffect(() => {
    if (!dirty && !saving) setTextLanguage(sessionLanguage);
  }, [sessionLanguage, dirty, saving]);
  // What the last load opened, one object per load: a save started on it writes
  // here and not on the item opened next. `packageId`: where the buffer's draft
  // read was asked, the address its pin describes. `stored`: the document as
  // last read or saved, which a save of names alone leaves as it is.
  const openedRef = React.useRef<ItemDrafts & { stored: string }>({ packageId: null, item: false, beside: null, stored: '' });

  React.useEffect(() => {
    let cancelled = false;
    // On the pulse the item on screen stays until the read lands, and for good
    // when that fails; an edit made meanwhile is not replaced.
    const onPulse = readAtRef.current.target === target && readAtRef.current.metadataRefresh !== metadataRefresh;
    readAtRef.current = { target, metadataRefresh };
    const superseded = () => cancelled || (onPulse && dirtyRef.current);
    if (!onPulse) {
      setLoadError(null);
      setDraftRefused(null);
    }
    (async () => {
      const custom = readOnly ? customizationRef.current : null;
      // A read-only base's draft lives in its pair, when one is listed.
      const readAt = readOnly ? (custom?.pairId ?? null) : packageId;
      const draftRead = readAt
        ? await readDraftForSave<Record<string, unknown>>(client, type, name, readAt, member)
        : { answer: null, pin: null };
      if (superseded()) return;
      // objectstack#29148 — a pending draft the server refused to read is no
      // absence: a buffer seeded from the published layer would be saved over
      // it, dropping its keys and its audience gate. Nothing is installed, so
      // nothing is shown to edit and the autosave has nothing to send.
      if ('refused' in draftRead) {
        setDraft({});
        installTexts(null);
        setLoadedFor('');
        setHasDraft(true);
        setDirty(false);
        forget();
        setDraftRefused({ error: draftRead.refused });
        return;
      }
      // objectstack#30859 — a pending draft is edited as stored, read at the
      // draft read's address: the served body of a translated type (a
      // dataset's measure labels) is translated for this locale.
      const served = extractDraftBody(draftRead.answer);
      const authored =
        served && readAt ? (await readAuthoredDraft(client, type, name, served, { packageId: readAt, member })).buffer : null;
      if (superseded()) return;
      if (authored?.kind === 'unserved') {
        setDraft({});
        installTexts(null);
        setLoadedFor('');
        setHasDraft(true);
        setDirty(false);
        forget();
        setDraftRefused({ error: null });
        return;
      }
      const body = authored ? authored.body : null;
      // The served document only when there is no pending draft: a spread
      // over it would bring back every key the draft deleted.
      const readLayers = () => client.layered<Record<string, unknown>>(type, name, { packageId, ...memberScope });
      const lay = body ? null : await readLayers();
      if (superseded()) return;
      // The published version at the address the item's own publish writes:
      // what a Publish of this buffer is pinned to. A read that fails pins nothing.
      const layAtDraft =
        lay && readAt === packageId
          ? lay
          : readAt
            ? await client.layered(type, name, { packageId: readAt, ...memberScope }).catch(() => undefined)
            : undefined;
      const publishedPin = layAtDraft ? publishedPinOfLayers(await loadDraftPinSchemas(), layAtDraft) : null;
      if (superseded()) return;
      const baseline = authoredPublished(type, lay);
      // objectstack#43802 — a base's names, as this language reads them. The
      // published document beside a pending draft is what was translated.
      let names: Awaited<ReturnType<typeof loadItemTexts>> = null;
      if (custom && textLanguage && isTextItemType(type)) {
        const published = body
          ? await client.layered<Record<string, unknown>>(type, name, { packageId }).catch(() => null)
          : lay;
        names = await loadItemTexts(client, {
          type,
          name,
          packageId,
          pair: custom.pairId,
          language: textLanguage,
          stored: body ?? baseline,
          published: (published?.effective ?? published?.code ?? null) as Record<string, unknown> | null,
        });
        if (superseded()) return;
      }
      setLoadError(null);
      setDraftRefused(null);
      setDraft(body ?? baseline);
      setLoadedFor(target);
      setHasDraft(!!body || !!names?.drafted);
      setDirty(false);
      // A read-only base's own version stays behind its pair's draft.
      setNeverPublished(
        !readOnly && !!layAtDraft && layAtDraft.code == null && layAtDraft.overlay == null && layAtDraft.effective == null,
      );
      if (readAt) {
        recordRead(type, name, readAt, draftRead.pin);
        recordPublished(
          type,
          name,
          readAt,
          publishedPin,
          // ADR-0171 D5 — what goes live (`os push`) before the first draft is saved is kept in that draft.
          lay && !readOnly
            ? { ...publishedBasis(lay, (layers) => savedBody(authoredPublished(type, layers)), readLayers), savesDrafts: true }
            : undefined,
        );
      } else forget();
      installTexts(names);
      openedRef.current = {
        packageId: readAt,
        item: !!body,
        beside: names?.drafted ? { type: 'translation', name: names.item.name } : null,
        stored: JSON.stringify(body ?? baseline),
      };
    })().catch((e: unknown) => {
      if (!cancelled && !onPulse) setLoadError(plainRefusal(e));
    });
    return () => {
      cancelled = true;
    };
  }, [
    client,
    type,
    name,
    member,
    memberScope,
    packageId,
    readOnly,
    target,
    customizationKnown,
    publishNonce,
    reloadNonce,
    metadataRefresh,
    recordRead,
    recordPublished,
    forget,
    installTexts,
    textLanguage,
  ]);

  // Customize (N-17): the served declaration, the button's block and its press.
  const [servedNonce, setServedNonce] = React.useState(0);
  const base = customization?.base ?? null;
  const served = useServedOverride(
    client,
    customization ? { type, name, ...memberScope } : null,
    base,
    customization?.pairId ?? null,
    `${publishNonce}:${servedNonce}`,
  );
  const inPair = served.declaration !== null;
  const inPairRef = React.useRef(inPair);
  React.useLayoutEffect(() => {
    inPairRef.current = inPair;
  });
  const [asked, setAsked] = React.useState(false);
  const block: CustomizeBlock = customization?.walled
    ? 'walled'
    : customization && !inPair && customization.basedOn === null
      ? 'noVersion'
      : null;
  const unlocked = !!customization && !customization.walled && (inPair || (block === null && asked));
  const editable = loadedFor === target && !loadError && !draftRefused && (readOnly ? unlocked : true);

  // The ensure door, asked once for this item's first saved edit, and again only after a refusal.
  const pairRef = React.useRef<Promise<string> | null>(null);
  const pairFor = React.useCallback((custom: StudioBaseCustomization): Promise<string> => {
    if (pairRef.current) return pairRef.current;
    const asking = custom.ensure();
    pairRef.current = asking;
    asking.catch(() => {
      if (pairRef.current === asking) pairRef.current = null;
    });
    return asking;
  }, []);

  const doSave = React.useCallback(
    async (sent: DraftSend): Promise<ItemSaveOutcome> => {
      const opened = openedRef.current;
      setSaving(true);
      setError(null);
      try {
        let at = packageId;
        let body = savedBody(draft);
        let entering = false;
        if (readOnly) {
          const custom = customizationRef.current;
          if (!custom) return 'stopped';
          let pair: string;
          try {
            pair = await pairFor(custom);
          } catch (e) {
            setError(plainRefusal(e));
            return 'stopped';
          }
          const declared = await overrideDraftBody(draft, custom.base, custom.basedOn);
          if (declared === null) {
            setError({ message: tFormat('engine.studio.customize.noVersion', locale, { package: custom.baseLabel }) });
            return 'stopped';
          }
          // Read at another package (the base, before its pair was listed):
          // the pair is taken to hold no draft of this member, so one there is
          // a conflict the author is asked about, never overwritten.
          if (opened.packageId !== pair) {
            recordRead(type, name, pair, { ifNoneMatch: '*' });
            recordPublished(type, name, pair, { ifNoneMatch: '*' });
            opened.packageId = pair;
          }
          entering = !inPairRef.current;
          at = pair;
          body = declared;
          // objectstack#43802 — first the names typed in this language, so a
          // refused save never leaves the document ahead of them. A save of
          // names alone still writes an item not customized yet: its
          // declaration is what marks it, and Restore hangs on the mark.
          const named = await saveTexts(pair);
          if (named === 'reloaded') return 'stopped';
          if (named) {
            opened.beside = { type: 'translation', name: named.name };
            if (openedRef.current === opened) setHasDraft(true);
            onDraftSaved?.({ type: 'translation', name: named.name });
          }
          if (!entering && JSON.stringify(draft) === opened.stored) {
            const unmoved = sent.unmoved();
            if (unmoved) setDirty(false);
            return unmoved ? 'clean' : 'moved';
          }
        }
        const outcome = await guard.save(type, name, body, { mode: 'draft', packageId: at, surface: 'studio' });
        if (outcome === 'reloaded') return 'stopped';
        opened.stored = JSON.stringify(draft);
        opened.item = true;
        // The badge reads the declaration the server now serves.
        if (entering) setServedNonce((n) => n + 1);
        if (openedRef.current === opened) setHasDraft(true);
        const unmoved = sent.unmoved();
        if (unmoved) setDirty(false);
        onDraftSaved?.({ type, name });
        return unmoved ? 'clean' : 'moved';
      } catch (e) {
        setError(plainRefusal(e));
        return 'stopped';
      } finally {
        setSaving(false);
      }
    },
    [draft, guard, locale, name, onDraftSaved, packageId, pairFor, readOnly, recordPublished, recordRead, saveTexts, type],
  );
  const pickedPart = PartInspector && picked?.target === target ? picked.selection : null;
  const partShown =
    pickedPart !== null &&
    (type === 'page' ? editable : pickedPart.kind !== 'column' || selectedBlockText(draft, pickedPart) !== undefined);
  const selection = partShown ? pickedPart : null;
  const draftText = heldBlocks.length > 0 ? JSON.stringify(draft) : '';
  const heldBlock = heldBlocks.find((held) => draftText.includes(held.text)) ?? null;
  const heldSettings = settingsLeftBroken && selection !== null;
  const onSelectionChange = (next: MetadataSelection | null) => {
    if (next?.kind === selection?.kind && next?.id === selection?.id) return;
    if (!selection) setSettingsLeftBroken(blocking > 0);
    const text = selection && blocking > 0 ? selectedBlockText(draft, selection) : undefined;
    if (selection && text !== undefined) {
      setHeldBlocks((prev) => [...prev.filter((held) => held.text !== text), { selection, text }]);
    }
    // The next inspector reports its own count; the one that closed cannot.
    setBlocking(0);
    setPicked(next ? { target, selection: next } : null);
  };
  const label = (typeof texts.shown.label === 'string' && texts.shown.label) || name;
  const held = blocking > 0 || heldBlock !== null || heldSettings;
  /** The page's own marks (a selection, a held block) belong to the version left behind. */
  const leaveVersion = () => {
    setAsked(false);
    setDirty(false);
    if (PartInspector) {
      setPicked(null);
      setPreviewOnly(false);
      setHeldBlocks([]);
      setBlocking(0);
    }
    setServedNonce((n) => n + 1);
    reload();
  };
  const snapshot = texts.unsaved.length > 0 ? { draft, names: texts.unsaved } : draft;
  const itemDraft = useStudioItemDraft({
    client,
    guard,
    target,
    type,
    name,
    member,
    label,
    locale,
    neverPublished,
    drafts: () => openedRef.current,
    bodyOf: () => savedBody(draft),
    saveNow: async () => {
      if (!dirty) return 'clean';
      const claim = autosave.sending(snapshot);
      return claim ? doSave(claim) : 'stopped';
    },
    onPublished: () => {
      setHasDraft(false);
      setNeverPublished(false);
      setServedNonce((n) => n + 1);
    },
    onDiscarded: () => {
      // Never published, the discard deleted the item: back to its list.
      if (neverPublished) navigate(`${basePath}/${encodeURIComponent(type)}?${new URLSearchParams({ package: packageId })}`);
      else leaveVersion();
    },
  });
  const autosave = useDraftAutoSave({
    target,
    loadedFor,
    dirty,
    blocked: !editable || restoring || held || itemDraft.acting,
    snapshot,
    save: async (sent) => {
      await itemDraft.track(doSave(sent));
    },
  });

  const [restoreOpen, setRestoreOpen] = React.useState(false);
  const restoreOriginal = async (): Promise<void> => {
    const custom = customizationRef.current;
    if (!custom) return;
    const held = pairRef.current ? await pairRef.current.catch(() => null) : null;
    const pair = held ?? custom.pairId;
    if (!pair) return;
    setRestoring(true);
    setError(null);
    try {
      // objectstack#43802 — the names typed for it in other languages go too.
      await removeItemTexts(client, { type, name }, pair);
      await client.reset(type, name, { state: 'draft', packageId: pair, ...memberScope });
      await client.reset(type, name, { packageId: pair, ...memberScope });
      pairRef.current = null;
      leaveVersion();
      emitMetadataRefresh();
      toast.success(tFormat('engine.studio.customize.restoreDone', locale, { item: label, package: custom.baseLabel }));
    } catch (e) {
      setError(plainRefusal(e));
    } finally {
      setRestoring(false);
    }
  };

  const onChange = React.useCallback(
    (next: Record<string, unknown>) => {
      setDraft(replaceStored(next));
      setDirty(true);
    },
    [replaceStored],
  );
  // The designer's shallow patch over the document it is shown.
  const onPatch = React.useCallback(
    (patch: Record<string, unknown>) => {
      setDraft(patchShown(patch));
      setDirty(true);
    },
    [patchShown],
  );

  const baseLabel = customization?.baseLabel ?? packageId;
  // The member the URL names, else the one the canonical read served.
  const shownLocale = member ?? (typeof draft.locale === 'string' ? draft.locale : '');
  const customizing = readOnly && customization !== null;
  // objectstack#29148 — a refused draft read is the load's answer: the
  // draftUnreadable sentence, with the server's own behind Details.
  const shownError: StudioRefusal | null = draftRefused
    ? {
        message: t('engine.studio.refusal.draftUnreadable', locale),
        // `null`: a draft whose stored copy was not served, with no server sentence to show.
        detail: draftRefused.error === null ? undefined : formatMetadataError(draftRefused.error),
      }
    : (loadError ?? error);
  const pageSurface = type === 'page' && Preview ? pageSurfaceOf(draft) : null;
  const blocksCanvas = pageSurface === 'blocks' && editable;
  const draftStrip = itemDraft.strip({
    hasDraft: hasDraft && !draftRefused && loadedFor === target,
    canAct: canAuthor && !customization?.walled,
    publishDisabled: dirty && held,
  });
  const status = saving
    ? t('engine.studio.autoSaving', locale)
    : hasDraft
      ? t('engine.studio.unpublishedDraft', locale)
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="studio-bundle-editor" data-type={type}>
      <ResourceDetailHeader
        testId="studio-bundle-editor-header"
        type={type}
        name={name}
        tabAddress={itemTab.address}
        locale={locale}
        label={label}
        apiName={name}
        typeLabel={translateMetadataType(type, locale, entry?.label ?? type)}
        packageLabel={baseLabel}
        meta={
          type === 'email_template' && shownLocale ? (
            <span
              data-testid="studio-bundle-editor-locale"
              className="inline-flex h-[22px] shrink-0 items-center rounded-[5px] bg-muted px-2 font-mono text-[11px] text-muted-foreground"
            >
              {tFormat('engine.studio.area.formEditor.locale', locale, { locale: shownLocale })}
            </span>
          ) : undefined
        }
        primaryAction={
          <div className="flex shrink-0 items-center gap-2">
            {customizing && served.declaration && (
              <StudioOverrideChip
                baseLabel={baseLabel}
                basedOn={served.declaration.basedOn}
                locale={locale}
                // objectstack#29692 — Restore lives on the mark that names the customization.
                onRestore={inPair ? () => setRestoreOpen(true) : undefined}
                restoreDisabled={restoring || saving || (customization?.pairId == null && pairRef.current === null)}
              />
            )}
            {status && (
              <span data-testid="studio-bundle-editor-status" className="shrink-0 text-xs text-muted-foreground">
                {status}
              </span>
            )}
            {customizing && !unlocked && (
              <StudioCustomizeButton block={block} baseLabel={baseLabel} locale={locale} onCustomize={() => setAsked(true)} />
            )}
            {readOnly && !customizing && (
              <span
                data-testid="studio-bundle-editor-readonly"
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-amber-400/15 px-2.5 text-xs font-medium text-amber-700 dark:text-amber-300"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                {t('engine.studio.pkg.readonly', locale)}
              </span>
            )}
          </div>
        }
        tabs={
          <ItemToolTabStrip
            tabs={offeredTabs}
            active={itemTab.location.tab}
            onSelect={(tab) => itemTab.select(tab)}
            locale={locale}
          />
        }
      />

      {customizing && !inPair && type === 'translation' && (
        <p role="note" data-testid="studio-bundle-editor-whole-bundle" className="border-b bg-sky-500/5 px-4 py-2 text-xs text-foreground">
          {tFormat('engine.studio.area.formEditor.translationWhole', locale, {
            package: baseLabel,
            locale: shownLocale || name,
          })}
        </p>
      )}
      {customizing && !inPair && type === 'email_template' && (
        <p role="note" data-testid="studio-bundle-editor-one-locale" className="border-b bg-sky-500/5 px-4 py-2 text-xs text-foreground">
          {tFormat('engine.studio.area.formEditor.oneLocale', locale, {
            package: baseLabel,
            locale: shownLocale,
          })}
        </p>
      )}
      {customizing && !inPair && type === 'dataset' && (
        <p role="note" data-testid="studio-bundle-editor-whole-dataset" className="border-b bg-sky-500/5 px-4 py-2 text-xs text-foreground">
          {tFormat('engine.studio.area.formEditor.datasetWhole', locale, { package: baseLabel })}
        </p>
      )}
      {customizing && type === 'dataset' && (
        <StudioBundleUsedBy type={type} name={name} packageId={packageId} basePath={basePath} locale={locale} />
      )}
      {customizing && unlocked && !draftStrip && (
        <p className="border-b px-4 py-1.5 text-[11px] text-muted-foreground">{t('engine.studio.customize.draftFooter', locale)}</p>
      )}
      {draftStrip}
      {publishRefusal && (
        <div data-testid="studio-bundle-editor-publish-refusal" className="border-b px-4 py-2">
          <StudioRefusalStrip refusal={publishRefusal} locale={locale} className="px-2 py-1.5 text-xs" />
        </div>
      )}
      {shownError && (
        <div data-testid="studio-bundle-editor-error" className="border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
          <p role="alert" className="whitespace-pre-line">
            {shownError.message}
          </p>
          {shownError.detail && (
            <details data-testid="studio-bundle-editor-error-detail" className="mt-1">
              <summary className="cursor-pointer select-none opacity-80">{t('engine.studio.refusal.details', locale)}</summary>
              <pre dir="auto" className="mt-1 whitespace-pre-wrap break-words font-mono opacity-90">{shownError.detail}</pre>
            </details>
          )}
        </div>
      )}

      {(heldBlock || heldSettings) && dirty && (
        <div
          role="status"
          data-testid="studio-bundle-editor-held"
          className="flex items-start gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground"
        >
          <p className="min-w-0 flex-1">
            {tFormat('engine.studio.held.line', locale, {
              clause: tFormat('engine.studio.held.inspectorInvalid', locale, {
                item: heldBlock ? (heldBlock.selection.label ?? heldBlock.selection.id) : label,
              }),
            })}
          </p>
          <button
            type="button"
            onClick={() => {
              itemTab.select('details');
              setPreviewOnly(false);
              onSelectionChange(heldBlock?.selection ?? null);
            }}
            className="shrink-0 rounded border px-1.5 py-0.5 font-medium text-foreground hover:bg-muted"
          >
            {t('engine.studio.refusal.show', locale)}
          </button>
        </div>
      )}

      {itemTab.location.tab !== 'details' ? (
        !draftRefused && (
          <div className="min-h-0 flex-1 overflow-auto">
            <ItemToolTabPanel
              tab={itemTab.location.tab === 'history' ? 'history' : itemTab.location.tab === 'source' ? 'source' : 'references'}
              view={itemTab.location.view}
              onViewChange={(view) => itemTab.select(itemTab.location.tab, view)}
              type={type}
              name={name}
              packageId={packageId}
              // Source is this editor's buffer, saved by its autosave like a form edit.
              source={loadedFor === target ? { value: draft, onChange: editable ? onChange : undefined } : undefined}
              // A rollback writes the package's own row: not on a read-only base.
              onRolledBack={!readOnly && canAuthor ? reload : undefined}
              locale={locale}
            />
          </div>
        )
      ) : draftRefused ? null : loadedFor !== target && !loadError ? (
        <div role="status" className="p-6 text-sm text-muted-foreground">
          {t('engine.studio.loading', locale)}
        </div>
      ) : (
        <div
          className={cn(
            'grid min-h-0 flex-1 overflow-auto',
            Preview && !pageSurface && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:overflow-hidden',
            // A page: the canvas first and wider, both panes in sight at every width.
            pageSurface && 'grid-rows-[minmax(0,1fr)_minmax(0,1fr)] overflow-hidden lg:grid-rows-1',
            pageSurface === 'source'
              ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
              : pageSurface && 'lg:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]',
          )}
        >
          <div
            className={cn(
              'min-w-0 p-4 lg:overflow-auto',
              pageSurface && 'order-last min-h-0 overflow-auto border-t lg:border-s lg:border-t-0',
            )}
            data-testid="studio-bundle-editor-form"
          >
            {/* A column's label is stored as typed, for every language: the note is not about it. */}
            {editable && texts.note && selection?.kind !== 'column' && (
              <p className="mb-3 text-xs text-muted-foreground" data-testid="studio-bundle-editor-language-note">
                {texts.note}
              </p>
            )}
            {selection && PartInspector ? (
              // eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataInspector returns a registered component (stable), not one created during render
              <PartInspector
                type={type}
                name={name}
                draft={texts.shown}
                selection={selection}
                onPatch={onPatch}
                onClearSelection={() => onSelectionChange(null)}
                onSelectionChange={onSelectionChange}
                onBlockingIssuesChange={setBlocking}
                readOnly={!editable}
                locale={locale}
              />
            ) : Designer ? (
              // eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataDefaultInspector returns a registered component (stable), not one created during render
              <Designer
                type={type}
                name={name}
                draft={texts.shown}
                onPatch={onPatch}
                onSelectionChange={PartInspector ? onSelectionChange : undefined}
                onBlockingIssuesChange={setBlocking}
                readOnly={!editable}
                locale={locale}
                serverSchema={entry?.schema as Record<string, unknown> | undefined}
              />
            ) : (
              <SchemaForm
                schema={schema}
                form={entry?.form}
                value={draft}
                onChange={onChange}
                hiddenFields={hiddenFieldsOf(type, schema)}
                fieldOrder={config.fieldOrder}
                readOnly={!editable}
              />
            )}
            {isTranslation && (
              <div className="mt-4">
                <StudioTranslationTable
                  packageId={packageId}
                  draft={draft}
                  onChange={onChange}
                  readOnly={!editable}
                  locale={locale}
                />
              </div>
            )}
          </div>
          {Preview && pageSurface ? (
            <div className="flex min-h-0 min-w-0 flex-col" data-testid="studio-bundle-editor-preview">
              {blocksCanvas && (
                <PageCanvasModeSwitch previewOnly={previewOnly} onChange={setPreviewOnly} locale={locale} />
              )}
              <div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-4">
                {pageSurface === 'source' ? (
                  <SourcePageEditor draft={texts.shown} mode="preview" readOnly locale={locale} />
                ) : (
                  // eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataPreview returns a registered component (stable), not one created during render
                  <Preview
                    type={type}
                    name={name}
                    packageId={packageId}
                    draft={texts.shown}
                    locale={locale}
                    editing={editable && !(blocksCanvas && previewOnly)}
                    selection={blocksCanvas && previewOnly ? null : selection}
                    onSelectionChange={onSelectionChange}
                    // No `onPatch` before Customize: the canvas is then read-only.
                    onPatch={editable ? onPatch : undefined}
                  />
                )}
              </div>
            </div>
          ) : Preview && (
            <div className="min-w-0 border-t lg:overflow-auto lg:border-s lg:border-t-0" data-testid="studio-bundle-editor-preview">
              {/* eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataPreview returns a registered component (stable), not one created during render */}
              <Preview type={type} name={name} draft={texts.shown} locale={locale} editing={editable} />
            </div>
          )}
        </div>
      )}

      {guard.dialog}
      {customizing && (
        <StudioRestoreOriginalDialog
          open={restoreOpen}
          onOpenChange={setRestoreOpen}
          label={label}
          baseLabel={baseLabel}
          hasDraft={hasDraft}
          locale={locale}
          onConfirm={() => void restoreOriginal()}
        />
      )}
    </div>
  );
}
