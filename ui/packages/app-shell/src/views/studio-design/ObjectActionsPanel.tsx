/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Data pillar — Actions view.
 *
 * Actions carry an `objectName` and defineStack() folds them into the object's
 * inline `actions[]` array — so, like validations, they live ON the object
 * draft and are edited via `onPatch({ actions })` + the object's Save draft.
 * This is the object-scoped slice of Salesforce's "Buttons, Links & Actions".
 *
 * Master-detail: a left list of the object's actions, and on the right the
 * REAL `action` metadata form — the registered type-aware ActionDefaultInspector
 * (getMetadataDefaultInspector('action')), the same editor the metadata admin
 * uses — rather than a hand-rolled panel. Selecting an action feeds that one
 * array element to the inspector; its onPatch writes the element back into the
 * array. Global actions (no objectName) are not object-scoped and live elsewhere.
 *
 * ## Starting points (objectui#11861)
 *
 * "New" opens on the presets of `actionPresets.ts` — each an action of a shape
 * the spec already has, labelled by what it does — and the blank action, the
 * starting point every type and operation is reached from, under "Advanced".
 * A preset whose object lacks what it needs is listed disabled, saying what.
 *
 * ## A new action waits for its target
 *
 * A preset that opens a flow, a page or a web address cannot know which one:
 * the spec refuses such an action without a `target`, so it is held HERE, in
 * the panel, until it has one — listed and edited like any action, marked as
 * not saved, with the line the Data pillar uses for an edit it holds
 * (objectui#11786, `engine.studio.held.lineExplicit`) naming the input. The first edit
 * that gives it a target writes it to the draft; from then on it is an ordinary
 * action. Same hold, and same known cost, as a new validation rule waiting for
 * its condition (objectui#11820, `ObjectValidationsPanel.tsx`): leaving the
 * view or the object drops it, once the person has said so (objectstack#46635),
 * and Publish does not wait for it.
 *
 * ## An action name is taken once
 *
 * The name is the key an action runs under on its object, and the spec refuses
 * an object that declares one name twice (the save answers 422). New derives a
 * name no listed action holds; a rename in the editor's Name field to a name
 * another listed action holds is written as the first free `<name>_N` instead,
 * so the draft never carries the pair and its save is never refused for it.
 *
 * ## On a read-only base, an action added in its pair (objectstack#30088)
 *
 * A read-only base's object is never written, so its actions (the vendor's)
 * are listed read-only. With `pair` (ADR-0146 D3: the base has, or can get,
 * its customization package, and the ensure door admits this caller) New
 * offers the same presets and editor, and the action is saved as its own
 * `action` item in the pair, bound to this object by `objectName`
 * (`pairObjectActions.ts`). Each such action is listed after the vendor's
 * with the customization mark, opens editable and has Delete; "only
 * customizations" narrows the list to them. The object draft is not touched.
 *
 * ## A vendor action's switch for this deployment (objectstack#34724)
 *
 * On a read-only APP package, each vendor action opens with the activation
 * ledger's switch in its header: on or off for this deployment, the flow
 * switch's control and words (`FlowLedgerSwitch`, ADR-0146 D4 as amended
 * 2026-11-17), over the action's own doors (`setup/packagedActionLedger.ts`).
 * A refusal is the server's sentence, shown as sent under the switch; a caller
 * the door walls off sees it disabled with the console's reason. A switched-off
 * action says so in the list, so it is found from there. ⛔ A platform
 * package's actions (a kernel package's, on `sys_user` and the like) carry no
 * switch: the hook offers none for a package the list does not serve as an
 * app package. Setup's Packaged Actions page, which held the switch, retired.
 */

import React from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Ban, Zap, Plus, Trash2, ChevronDown, ChevronRight, Loader2, Power } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@object-ui/components';
import { getIcon } from '../../utils/getIcon.js';
import { useRegisteredMetadataDefaultInspector } from '../metadata-admin/default-inspector-registry.js';
import type { FormViewSpec } from '../metadata-admin/form-spec.js';
import type { I18nLabel } from '@objectstack/spec/ui';
import { t, tFormat, useMetadataLocale } from '../metadata-admin/i18n.js';
import { readFields } from '../metadata-admin/previews/object-fields-io.js';
import { navItemLabelText } from '../metadata-admin/previews/navItemLabel.js';
import {
  ACTION_PRESETS,
  heldInputKey,
  type ActionPreset,
  type ActionPresetPlan,
  type ActionPresetFieldOpt,
} from './actionPresets.js';
import { StudioEmptyState, StudioEmptyStateAction } from './StudioEmptyState.js';
import type { PairActionsDoor, PairObjectActions } from './pairObjectActions.js';
import { RailCustomizationFilter, RailCustomizationMark, useRailCustomizationsOnly } from './StudioRailCustomizations.js';
import { ReadOnlyReason } from './ReadOnlyReason.js';
import { useRegisterUnsavedEdits } from '../../chrome/unsavedEdits.js';
import { FlowLedgerSwitch } from './FlowLedgerSwitch.js';
import { StudioAiDraftNotice } from './StudioAiDraftNotice.js';
import { useActionLedger } from '../setup/packagedActionLedger.js';

interface ActionItem {
  name?: string;
  /** `ActionSchema.label`: an `I18nLabel`, a plain string or an inline locale map. */
  label?: I18nLabel;
  icon?: unknown;
  type?: unknown;
  [key: string]: unknown;
}

function readActions(input: unknown): ActionItem[] {
  if (!Array.isArray(input)) return [];
  return input.filter((a): a is ActionItem => !!a && typeof a === 'object');
}

/**
 * `wanted` when no other listed action holds it, else the first `<wanted>_N`
 * (N from 2) that none holds. A rename never writes a name another action of
 * the object already has.
 */
function freeActionName(wanted: string, others: string[]): string {
  const taken = new Set(others);
  if (!taken.has(wanted)) return wanted;
  let i = 2;
  while (taken.has(`${wanted}_${i}`)) i += 1;
  return `${wanted}_${i}`;
}

/** A fresh, unique, snake_case action name scoped to the object. */
function nextActionName(objectName: string, existing: string[]): string {
  const base = (objectName || 'action').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  const taken = new Set(existing);
  let i = existing.length + 1;
  let name = `${base}_action_${i}`;
  while (taken.has(name)) name = `${base}_action_${++i}`;
  return name;
}

/**
 * An action's `label` in the designer `locale`, or `fallback` (the action's
 * name) when it has none. A plain string is shown as authored. A locale map is
 * read through `navItemLabelText`, the helper the Studio's other `I18nLabel`
 * readers share, so the entry chosen is the spec's `resolveI18nLabel` choice
 * for this locale (objectui#11181). ⛔ Never keep a second copy of that key
 * order here, and never render a map raw.
 */
function labelText(label: I18nLabel | undefined, fallback: string, locale: string): string {
  return label == null ? fallback : navItemLabelText(label, locale);
}

/** The pair's actions where there is no pair: nothing listed, nothing offered. */
const NO_PAIR_ACTIONS: PairObjectActions = {
  rows: [],
  pairId: null,
  error: null,
  saving: false,
  dirty: false,
  renamedFrom: () => null,
  create: async () => false,
  patch: () => undefined,
  remove: async () => undefined,
  reportBlocking: () => undefined,
  discardAiDraft: () => undefined,
  discardingAiDraft: null,
  dialog: <></>,
};

export function ObjectActionsPanel({
  draft,
  onPatch,
  disabled,
  actionSchema,
  actionForm,
  onBlockingIssuesChange,
  onCelVerdictsChange,
  focus,
  pair = null,
  pairActions = null,
}: {
  draft: Record<string, unknown>;
  onPatch: (patch: Record<string, unknown>) => void;
  disabled?: boolean;
  /**
   * objectstack#26736 — the action the Data pillar's "Show me" asks for, on a
   * refused save or a held edit. Each new object selects it once; the author's
   * own picks are free after that.
   */
  focus?: { name: string } | null;
  /**
   * Report how many BLOCKING author-time issues the selected action's editor is
   * showing — `visible` / `disabled` predicates whose CEL does not parse
   * (objectui#4527). This panel owns no Save; the object draft's "Save draft"
   * writes the actions, so the Data pillar holds this count and refuses.
   */
  onBlockingIssuesChange?: (count: number) => void;
  /**
   * objectstack#27629 — the same verdicts per action NAME (only actions in the
   * draft, `0` included), so the Data pillar can keep each one with the draft
   * once this panel unmounts and name the action it holds.
   */
  onCelVerdictsChange?: (verdicts: Readonly<Record<string, number>>) => void;
  /**
   * The live server JSONSchema for the `action` type (`/meta/types`). Handed to
   * ActionDefaultInspector as `serverSchema` so its "More fields" section can
   * edit any spec property not curated above — keeping this a faithful,
   * forward-compatible config panel for the action metadata.
   */
  actionSchema?: Record<string, unknown>;
  /**
   * The served FormView layout for the `action` type (`/meta/types`), handed
   * to ActionDefaultInspector as `serverForm` so the rows it draws from the
   * served form (the refusal catalogue and declared texts) take their served
   * face, not the raw JSON editor (objectstack#35650).
   */
  actionForm?: FormViewSpec;
  /**
   * objectstack#30088 — on a read-only base's object, its pair: New saves the
   * action as an `action` item there (see the header). Absent, every action is
   * the object draft's.
   */
  pair?: PairActionsDoor | null;
  /** objectstack#36511 — the pair's actions on this object, the Data pillar's buffer (`usePairObjectActions`). */
  pairActions?: PairObjectActions | null;
}) {
  const locale = useMetadataLocale();
  // The last-saved time reads the DISPLAY locale (objectui#10232).
  const objectName = typeof draft.name === 'string' ? draft.name : '';
  // objectui#4527 — each action's blocking CEL verdict, by name (see below).
  const [celErrors, setCelErrors] = React.useState<Record<string, number>>({});
  // objectstack#30088 — the pair's actions on this object, and the vendor's:
  // the object's served actions less any the pair holds (a published one is
  // served folded into the object too).
  // objectstack#36511 — read and buffered by the Data pillar, so an unsaved
  // edit outlives this view.
  const added = pairActions ?? NO_PAIR_ACTIONS;
  const reportPairBlockingRef = React.useRef(added.reportBlocking);
  React.useLayoutEffect(() => {
    reportPairBlockingRef.current = added.reportBlocking;
  });
  const addedNames = React.useMemo(() => new Set(added.rows.map((r) => r.name)), [added.rows]);
  const actions = React.useMemo(
    () =>
      readActions(draft.actions).filter(
        (a) => !addedNames.has(String(a.name ?? '')) && (added.pairId === null || a._packageId !== added.pairId),
      ),
    [draft.actions, addedNames, added.pairId],
  );
  // New is offered where an action can be saved: the object draft, or the pair.
  const canAdd = pair ? !pair.walled : !disabled;
  const [onlyAdded, toggleOnlyAdded] = useRailCustomizationsOnly();
  // objectstack#34724 — the ledger switch of a read-only package's vendor
  // actions. The package is the route's: on a read-only package's object the
  // vendor actions are that package's own. A writable package's actions are
  // the draft's: the console draws no ledger switch there (the card's item 1
  // offers it on a read-only app's vendor actions only), so nothing is read.
  const routePackage = useParams<{ packageId?: string }>().packageId ?? null;
  const ledgerPackage = disabled && routePackage ? routePackage : null;
  const ledger = useActionLedger(ledgerPackage);
  const vendorNames = React.useMemo(() => new Set(actions.map((a) => String(a.name ?? ''))), [actions]);
  // A listed action the switch is for: one of the vendor's, once the ledger answered.
  const switchable = (name: string | null | undefined): boolean =>
    ledger.offered && !!name && vendorNames.has(String(name));
  const toggleLedger = async (name: string, label: string) => {
    const now = await ledger.toggle(objectName, name, {
      http: (status) => tFormat('engine.studio.auto.ledger.toggleFailedHttp', locale, { status }),
      network: t('engine.studio.auto.ledger.toggleFailed', locale),
    });
    if (now === null) return;
    toast.success(
      tFormat(now ? 'engine.studio.auto.ledger.switchedOn' : 'engine.studio.auto.ledger.switchedOff', locale, { label }),
    );
  };
  // objectui#11861 — new actions still waiting for their target: listed and
  // edited here, and NOT in the draft (see "A new action waits for its target"
  // above). Each is kept with the object it was started on (`on`, not the
  // action's own `objectName`, which the editor can change), so it never shows
  // on another object's list.
  const [held, setHeld] = React.useState<Array<{ on: string; action: ActionItem }>>([]);
  const heldHere = React.useMemo(
    () => held.filter((h) => h.on === objectName).map((h) => h.action),
    [held, objectName],
  );
  // objectstack#46635 — it lives in this panel alone, so the menu, another tab,
  // the close button and a reload ask before it is dropped.
  useRegisterUnsavedEdits(heldHere.length > 0, t('engine.edit.unsavedLeaveConfirm', locale), true);
  const addedListed = React.useMemo(() => added.rows.map((r) => ({ ...r.body, name: r.name }) as ActionItem), [added.rows]);
  const allListed = React.useMemo(
    // A held action is listed once: from the moment its write lands, as the pair's.
    () => [...actions, ...addedListed, ...heldHere.filter((h) => !addedNames.has(String(h.name ?? '')))],
    [actions, addedListed, heldHere, addedNames],
  );
  // The pair's actions that carry the mark: what "only customizations" counts and keeps.
  const markOf = (name: string) =>
    pair?.marks && added.pairId ? pair.marks.markOf({ type: 'action', name, addedIn: added.pairId }) : null;
  const markedNames = new Set(added.rows.map((r) => r.name).filter((n) => markOf(n) !== null));
  const listed = onlyAdded && pair ? allListed.filter((a) => markedNames.has(String(a.name ?? ''))) : allListed;
  // What each held action still needs, by name: the catalogue key of the input.
  const heldNeeds = React.useMemo(
    () => new Map(heldHere.map((a) => [String(a.name ?? ''), heldInputKey(a)])),
    [heldHere],
  );
  // A row this panel may edit: the object draft's on a writable package; on a
  // read-only base, the pair's own and a held new one.
  const editable = (name: string | null | undefined): boolean => {
    if (pair) return !pair.walled && (addedNames.has(String(name ?? '')) || heldNeeds.has(String(name ?? '')));
    return !disabled;
  };
  // Every name the object's list holds, whatever the filter shows: a new or
  // renamed action takes none of them.
  const takenNames = React.useMemo(() => allListed.map((a) => String(a.name ?? '')), [allListed]);
  // objectstack#30088 — held actions whose write into the pair is in flight.
  const creatingRef = React.useRef(new Set<string>());
  // A "Show me" from another view mounts this panel already focused.
  const [selected, setSelected] = React.useState<string | null>(() => focus?.name ?? null);
  // Adjusted while rendering, React's own pattern for state that follows a prop.
  const [focusSeen, setFocusSeen] = React.useState(focus);
  if (focus !== focusSeen) {
    setFocusSeen(focus);
    if (focus) setSelected(focus.name);
  }
  // Default-select the first action so the detail pane isn't a dead end when
  // actions exist; fall back when the selection no longer matches.
  const effectiveSelected = listed.some((a) => a.name === selected) ? selected : (listed[0]?.name ?? null);
  const sel = listed.find((a) => a.name === effectiveSelected) ?? null;
  const selHeldInput = heldNeeds.get(String(effectiveSelected ?? '')) ?? null;

  // Observed (objectui#11939): an action inspector registered after this panel
  // mounted replaces the "no editor" pane below without a remount.
  const Inspector = useRegisteredMetadataDefaultInspector('action');

  // Apply a shallow patch to the SELECTED action within the object's inline
  // actions array, then hand the whole array back up so the object draft (and
  // its Save draft) owns persistence — exactly like ObjectValidationsPanel.
  // A held action (objectui#11861) is patched here instead, and written to the
  // draft by the first patch that leaves it needing no input.
  const patchSelected = React.useCallback(
    (requested: Record<string, unknown>) => {
      if (!sel) return;
      // objectstack#30088 — a pair action's buffer; a rename is held there
      // (an item keeps the name it is stored under), not rewritten.
      if (pair && addedNames.has(String(sel.name ?? ''))) {
        added.patch(String(sel.name), requested);
        return;
      }
      // A rename to a name another listed action holds takes the first free
      // `<name>_N` instead (see "An action name is taken once" above).
      const patch =
        typeof requested.name === 'string' && requested.name !== sel.name
          ? {
              ...requested,
              name: freeActionName(
                requested.name,
                allListed.filter((a) => a !== sel).map((a) => String(a.name ?? '')),
              ),
            }
          : requested;
      if (heldNeeds.has(String(sel.name ?? ''))) {
        const next = { ...sel, ...patch };
        const mine = (h: { on: string; action: ActionItem }) => h.on === objectName && h.action.name === sel.name;
        if (heldInputKey(next) === null) {
          if (pair) {
            // Written into the pair once it needs no input; held until it
            // lands, and written once while its write is in flight.
            const key = String(sel.name ?? '');
            if (!creatingRef.current.has(key)) {
              creatingRef.current.add(key);
              void added.create(next).then((ok) => {
                creatingRef.current.delete(key);
                if (ok) setHeld((prev) => prev.filter((h) => !mine(h)));
              });
            }
            setHeld((prev) => prev.map((h) => (mine(h) ? { on: h.on, action: next } : h)));
          } else {
            onPatch({ actions: [...actions, next] });
            setHeld((prev) => prev.filter((h) => !mine(h)));
          }
        } else {
          setHeld((prev) => prev.map((h) => (mine(h) ? { on: h.on, action: next } : h)));
        }
      } else if (!pair) {
        onPatch({ actions: actions.map((a) => (a.name === sel.name ? { ...a, ...patch } : a)) });
      }
      if (typeof patch.name === 'string' && patch.name !== sel.name) setSelected(patch.name);
    },
    [actions, added, addedNames, allListed, heldNeeds, objectName, pair, sel, onPatch],
  );

  /* ─── Blocking CEL verdicts → the Data pillar's Save gate (objectui#4527) ──
   *
   * Master-detail: only the SELECTED action's inspector is mounted, so the map
   * is keyed by action NAME and a verdict deliberately survives deselection —
   * an action whose predicate does not parse is still in the document and
   * saving would still publish it, and it stays reachable by selecting it
   * again. A DELETED action's inspector can never report `0`, so the total is
   * DERIVED against the live action-name set rather than repaired by an effect.
   */
  const reportCel = React.useCallback((actionName: string, count: number) => {
    reportPairBlockingRef.current(actionName, count);
    setCelErrors((prev) => (prev[actionName] === count ? prev : { ...prev, [actionName]: count }));
  }, []);
  const liveActionNames = React.useMemo(
    () => new Set(actions.map((a) => String(a.name ?? ''))),
    [actions],
  );
  const liveCelErrors = React.useMemo(() => {
    const live: Record<string, number> = {};
    for (const [name, count] of Object.entries(celErrors)) {
      if (liveActionNames.has(name)) live[name] = count; // else pruned: the action is gone
    }
    return live;
  }, [celErrors, liveActionNames]);
  const blockingIssues = Object.values(liveCelErrors).reduce((total, count) => total + count, 0);
  const onBlockingIssuesChangeRef = React.useRef(onBlockingIssuesChange);
  const onCelVerdictsChangeRef = React.useRef(onCelVerdictsChange);
  React.useEffect(() => {
    onBlockingIssuesChangeRef.current = onBlockingIssuesChange;
    onCelVerdictsChangeRef.current = onCelVerdictsChange;
  });
  React.useEffect(() => {
    onBlockingIssuesChangeRef.current?.(blockingIssues);
  }, [blockingIssues]);
  // Keyed on the verdicts' text, not on the memo's identity (ui/AGENTS.md #10).
  const celVerdictsKey = JSON.stringify(liveCelErrors);
  React.useEffect(() => {
    onCelVerdictsChangeRef.current?.(JSON.parse(celVerdictsKey) as Record<string, number>);
  }, [celVerdictsKey]);

  // objectui#11861 — the blank action, under New's "Advanced": what New wrote
  // before the presets, unchanged. Its name is unique among the held actions
  // too.
  const addAction = React.useCallback(() => {
    const name = nextActionName(objectName, takenNames);
    // Minimal *valid* skeleton, and a DECLARATIVE one (objectui#11820): an
    // "Update fields on this record" action — `operation: 'update'` with an
    // empty `patch` — bound to this object. It used to start as a script with a
    // sandboxed-JS body, so the first thing every new action offered was code.
    //
    // Why this declarative shape and no other: it is the only one the spec
    // accepts with nothing filled in. `update_field` is not an `ActionType`;
    // the field write is `operation: 'update'` beside the default `script`
    // route (spec #14092), and every other declarative type (`url`, `flow`,
    // `modal`, `api`, `form`) is refused without a `target`, so its skeleton
    // would 422 the object draft on the first autosave. An empty `patch` is
    // accepted at authoring; the author adds field values in the "What it
    // does" editor (until then the spec's executor contract answers a click
    // with a refusal for an empty write, not a success — the `patch` row of
    // `@objectstack/spec`'s action liveness ledger). `type` is left off, as the
    // spec asks of an update action: it defaults to `script`, the route the
    // write is performed on. `newActionPin` parses this skeleton through the
    // spec's `ActionSchema` and `ObjectSchema`.
    //
    // `locations` is seeded for the same reason as before (objectui#3142): an
    // action that declares no location renders in no located surface, so an
    // unseeded skeleton would save clean and then be invisible everywhere — the
    // author would have no button to click and nothing to tell them why.
    // Placement stays fully editable in the Placement checkboxes;
    // `record_page` is just the starting point (an update action may not sit
    // in `list`, which has no current record).
    const fresh: ActionItem = {
      name,
      label: t('engine.studio.actions.newLabel', locale),
      objectName,
      locations: ['record_page'],
      operation: 'update',
      patch: {},
    };
    if (pair) void added.create(fresh);
    else onPatch({ actions: [...actions, fresh] });
    setSelected(name);
  }, [actions, added, takenNames, objectName, onPatch, locale, pair]);

  // objectui#11861 — what each preset would do on THIS object, read before the
  // author picks one so its menu row can say which field it asks about, or
  // what the object lacks.
  const presetFields = React.useMemo<ActionPresetFieldOpt[]>(
    () =>
      readFields(draft.fields).entries.map((e) => ({
        name: e.name,
        label: typeof e.def.label === 'string' ? (e.def.label as string) : undefined,
        type: typeof e.def.type === 'string' ? (e.def.type as string) : undefined,
        hidden: e.def.hidden === true,
        system: e.def.system === true,
        readonly: e.def.readonly === true,
      })),
    [draft.fields],
  );
  const presetPlans = React.useMemo(
    () => ACTION_PRESETS.map((preset: ActionPreset) => ({ preset, plan: preset.plan(presetFields, locale) })),
    [presetFields, locale],
  );
  const [addOpen, setAddOpen] = React.useState(false);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const presetIds = React.useId();
  // objectui#12514 — the header's "New": where the menu hands focus back once
  // the empty block that opened it has given way to the list.
  const headerNewRef = React.useRef<HTMLButtonElement>(null);

  /**
   * objectui#11861 — the seed the blank action starts from (name, label,
   * object, placement), then the keys the preset fills. Its target decides the
   * rest: none needed ⇒ written now; one the spec needs ⇒ held until given.
   */
  const addPreset = (plan: Extract<ActionPresetPlan, { ready: true }>) => {
    const name = nextActionName(objectName, takenNames);
    const fresh: ActionItem = {
      name,
      label: t('engine.studio.actions.newLabel', locale),
      objectName,
      locations: ['record_page'],
      ...plan.keys,
    };
    if (heldInputKey(fresh) === null) {
      if (pair) void added.create(fresh);
      else onPatch({ actions: [...actions, fresh] });
    } else setHeld((prev) => [...prev, { on: objectName, action: fresh }]);
    setSelected(name);
  };

  const removeAction = React.useCallback(
    (name: string) => {
      if (heldNeeds.has(name)) {
        setHeld((prev) => prev.filter((h) => !(h.on === objectName && h.action.name === name)));
      } else if (pair) {
        if (addedNames.has(name)) void added.remove(name);
      } else {
        onPatch({ actions: actions.filter((a) => a.name !== name) });
      }
      setSelected(null);
    },
    [actions, added, addedNames, heldNeeds, objectName, onPatch, pair],
  );

  const headerTrigger = (
    <button
      ref={headerNewRef}
      type="button"
      className="ms-auto inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:bg-muted"
    >
      <Plus className="h-3 w-3" /> {t('engine.studio.new', locale)}
      <ChevronDown className="h-3 w-3 text-muted-foreground" />
    </button>
  );
  // objectui#12514 — the one "New" menu. While the object holds no action it
  // opens from the empty block's button, and once the first one lists it hands
  // focus to the header's "New", the trigger that is then on the page.
  const menuFromEmpty = allListed.length === 0;
  const addMenu = (
    <Popover
      open={addOpen}
      onOpenChange={(open) => {
        setAddOpen(open);
        // Every opening starts on the presets, Advanced folded.
        if (open) setAdvancedOpen(false);
      }}
    >
      <PopoverTrigger asChild>
        {menuFromEmpty ? (
          <StudioEmptyStateAction data-testid="actions-empty-new" label={t('engine.studio.actions.newButton', locale)} />
        ) : (
          headerTrigger
        )}
      </PopoverTrigger>
      <PopoverContent
        align={menuFromEmpty ? 'center' : 'end'}
        sideOffset={4}
        className="w-64 p-1"
        onCloseAutoFocus={(e) => {
          if (menuFromEmpty && headerNewRef.current) {
            e.preventDefault();
            headerNewRef.current.focus();
          }
        }}
      >
        <p className="px-2 pb-1 pt-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {t('engine.studio.actions.presets', locale)}
        </p>
        {presetPlans.map(({ preset, plan }) => (
          <button
            key={preset.id}
            type="button"
            data-testid={`action-preset-${preset.id}`}
            disabled={!plan.ready}
            aria-labelledby={`${presetIds}-${preset.id}-label`}
            aria-describedby={plan.hint ? `${presetIds}-${preset.id}-hint` : undefined}
            onClick={() => {
              if (!plan.ready) return;
              addPreset(plan);
              setAddOpen(false);
            }}
            className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-start hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <span id={`${presetIds}-${preset.id}-label`} className="text-[12px]">
              {t(preset.labelKey, locale)}
            </span>
            {plan.hint && (
              <span id={`${presetIds}-${preset.id}-hint`} className="text-[11px] text-muted-foreground">
                {plan.hint}
              </span>
            )}
          </button>
        ))}
        <div className="my-1 border-t" />
        <button
          type="button"
          aria-expanded={advancedOpen}
          // Names the list only while it is on the page.
          aria-controls={advancedOpen ? `${presetIds}-advanced` : undefined}
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-start text-[12px] text-muted-foreground hover:bg-muted"
        >
          {advancedOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          {/* The Validations menu's own word for the same fold. */}
          {t('engine.studio.rules.advanced', locale)}
        </button>
        {/* The blank action, unchanged and named as before, folded under Advanced. */}
        {advancedOpen && (
          <div id={`${presetIds}-advanced`}>
            <button
              type="button"
              onClick={() => {
                addAction();
                setAddOpen(false);
              }}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-start text-[12px] hover:bg-muted"
            >
              {t('engine.studio.actions.newLabel', locale)}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );

  // objectstack#30088 — what a read or write of the pair answered, as sent.
  const pairError = added.error ? (
    <div
      data-testid="actions-pair-error"
      role="alert"
      className="m-2 shrink-0 whitespace-pre-line rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-[11px] text-destructive"
    >
      {added.error}
    </div>
  ) : null;

  if (allListed.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {pairError}
        <StudioEmptyState
          testId="actions-empty"
          icon={Zap}
          sentence={t('engine.studio.actions.none', locale)}
          action={canAdd ? addMenu : undefined}
        />
      </div>
    );
  }

  const selAdded = sel !== null && pair !== null && addedNames.has(String(sel.name ?? ''));
  const selRow = selAdded ? added.rows.find((r) => r.name === sel.name) : undefined;
  const selRenamedFrom = selAdded ? added.renamedFrom(String(sel.name)) : null;

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      {/* action list */}
      <div data-testid="actions-list" className="flex w-72 shrink-0 flex-col rounded-lg border">
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <Zap className="h-3.5 w-3.5" />
          <span className="text-[13px] font-medium">{t('engine.studio.data.tab.actions', locale)}</span>
          <span className="text-[11px] text-muted-foreground">({listed.length})</span>
          {canAdd && addMenu}
        </header>
        {pair && (
          <div className="pt-2">
            <RailCustomizationFilter
              marks={pair.marks}
              marked={markedNames.size}
              on={onlyAdded}
              onToggle={toggleOnlyAdded}
              locale={locale}
              testId="actions-customizations-only"
            />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-auto">
          {listed.map((a) => {
            const Icon = getIcon(typeof a.icon === 'string' ? a.icon : undefined);
            const type = typeof a.type === 'string' ? a.type : '';
            const needs = heldNeeds.get(String(a.name ?? '')) ?? null;
            return (
              <button
                key={String(a.name)}
                type="button"
                onClick={() => setSelected(a.name ?? null)}
                className={
                  'flex w-full items-center gap-2 border-b px-3 py-2 text-start text-[12px] ' +
                  (effectiveSelected === a.name ? 'bg-muted' : 'hover:bg-muted/50')
                }
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{labelText(a.label, String(a.name ?? ''), locale)}</span>
                  {needs && (
                    <span data-testid="action-not-saved" className="block truncate text-[11px] italic text-muted-foreground">
                      {tFormat('engine.studio.actions.notSaved', locale, { input: t(needs, locale) })}
                    </span>
                  )}
                </span>
                {/* objectstack#34724 — a vendor action switched off for this
                    deployment says so in the list, where it is found. */}
                {switchable(a.name) && !ledger.enabledOf(String(a.name)) && (
                  <span
                    data-testid="action-ledger-off-mark"
                    title={t('engine.studio.auto.ledger.off', locale)}
                    className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground"
                  >
                    <Power className="h-3 w-3" aria-hidden="true" />
                    {t('engine.studio.actions.ledger.offMark', locale)}
                  </span>
                )}
                {type && (
                  <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                    {type}
                  </span>
                )}
                {pair && added.pairId && addedNames.has(String(a.name ?? '')) && (
                  <RailCustomizationMark
                    row={{ type: 'action', name: String(a.name), addedIn: added.pairId }}
                    marks={pair.marks}
                    locale={locale}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* properties — the real Action metadata form */}
      <div className="flex min-w-0 flex-1 flex-col overflow-auto rounded-lg border">
        {/* objectui#11861 — the line the Data pillar shows for an edit it
            holds (objectui#11786), for a new action this panel holds. */}
        {sel && selHeldInput && (
          <p
            data-testid="action-held"
            role="status"
            className="m-2 shrink-0 rounded-md border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground"
          >
            {tFormat('engine.studio.held.lineExplicit', locale, {
              clause: tFormat('engine.studio.actions.heldNeeds', locale, {
                action: labelText(sel.label, String(sel.name ?? ''), locale),
                input: t(selHeldInput, locale),
              }),
            })}
          </p>
        )}
        {/* The list always selects an action, so this pane is never blank for
            want of a pick (objectui#12514 retired that sentence). */}
        {pairError}
        {/* objectstack#34724 — a vendor action's switch for this
            deployment, and what the server answered a flip, verbatim. */}
        {sel && !editable(sel.name) && switchable(sel.name) && (
          <div data-testid="action-ledger-bar" className="flex shrink-0 flex-col gap-1 border-b px-2 py-1">
            <div className="flex items-center justify-end gap-2">
              <FlowLedgerSwitch
                checked={ledger.enabledOf(String(sel.name))}
                reading={ledger.enabledOf(String(sel.name)) ? 'on' : 'off'}
                busy={ledger.busyKey === `${objectName}:${String(sel.name)}`}
                walledReason={ledger.walled ? t('engine.studio.actions.ledger.walled', locale) : undefined}
                hint={t('engine.studio.actions.ledger.hint', locale)}
                testId="action-ledger-switch"
                locale={locale}
                onToggle={() =>
                  void toggleLedger(String(sel.name), labelText(sel.label, String(sel.name ?? ''), locale))
                }
              />
            </div>
            {ledger.refusalOf(objectName, String(sel.name)) && (
              <p
                role="alert"
                data-testid="action-ledger-refusal"
                className="whitespace-pre-line text-[11px] text-destructive"
              >
                {ledger.refusalOf(objectName, String(sel.name))}
              </p>
            )}
          </div>
        )}
        {sel && !editable(sel.name) && ledger.loadError && vendorNames.has(String(sel.name ?? '')) && (
          <p
            role="alert"
            data-testid="action-ledger-load-error"
            className="shrink-0 border-b px-3 py-1.5 text-[11px] text-muted-foreground"
          >
            {tFormat('engine.studio.actions.ledger.loadFailed', locale, { message: ledger.loadError })}
          </p>
        )}
        {!sel ? null : Inspector ? (
          <>
            {editable(sel.name) && (
              <div className="flex shrink-0 items-center justify-end gap-2 border-b px-2 py-1">
                {/* objectstack#36511 — a pair action is sent by the top bar's Save. */}
                {selAdded && added.saving ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="actions-pair-saving">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {t('engine.studio.autoSaving', locale)}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => removeAction(sel.name!)}
                  className="inline-flex items-center gap-1 rounded border border-destructive/40 px-2 py-0.5 text-[11px] text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3 w-3" /> {t('engine.studio.actions.delete', locale)}
                </button>
              </div>
            )}
            {selRenamedFrom !== null && (
              <p
                role="status"
                data-testid="actions-rename-held"
                className="border-b bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground"
              >
                {tFormat('engine.studio.actions.renameHeld', locale, { name: selRenamedFrom })}
              </p>
            )}
            {/* objectstack#36660 — the AI assistant's draft of this pair action is
                what the row holds: Save makes it live too, and its discard
                drops that one action's draft at the pair, the designers' line. */}
            {selRow?.aiDraft && (
              <StudioAiDraftNotice
                locale={locale}
                published={selRow.published}
                onDiscard={editable(sel.name) ? () => added.discardAiDraft(selRow.name) : undefined}
                busy={added.discardingAiDraft !== null || added.saving}
                className="m-2 mb-0"
              />
            )}
            {/* objectstack#46635 — an action this panel may not edit: every control below is disabled for one reason. */}
            <ReadOnlyReason
              reason={editable(sel.name) ? null : t('engine.studio.pkg.readonlyHint', locale)}
              label={labelText(sel.label, String(sel.name ?? ''), locale)}
            >
              {/* eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataDefaultInspector returns a registered component (stable), not one created during render */}
              <Inspector
                type="action"
                name={String(sel.name ?? '')}
                draft={(selRow ? selRow.body : sel) as Record<string, unknown>}
                onPatch={patchSelected}
                readOnly={!editable(sel.name)}
                locale={locale}
                serverSchema={actionSchema}
                serverForm={actionForm}
                onBlockingIssuesChange={(count) => reportCel(String(sel.name ?? ''), count)}
              />
            </ReadOnlyReason>
          </>
        ) : (
          /* objectui#6795 part C — this branch used to render the action's own
           * label and nothing else, which reads as "this action has no
           * properties": the pane looked like a finished answer rather than a
           * missing editor. Keep the label (it says WHICH action is selected)
           * and add the reason there is no form under it.
           *
           * ⛔ Not "loading…" / "try again". The read above is observed since
           * objectui#11939, so a registration that lands later does replace
           * this pane with the editor; but nothing here knows that one is on
           * its way, so the note says what is true now and promises nothing. */
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-[12px] text-muted-foreground">
            <Ban className="h-5 w-5" />
            <span className="font-medium text-foreground">
              {labelText(sel.label, String(sel.name ?? ''), locale)}
            </span>
            <span>{t('engine.studio.actions.editorMissing', locale)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
