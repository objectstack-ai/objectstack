// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Built-in widget renderers for SchemaForm.
 *
 * These cover the common widget hints declared in spec `*.metadata-form.ts`
 * files (e.g. `widget: 'ref:object'`, `widget: 'master-detail'`).
 *
 * Each widget receives `WidgetProps`:
 *   - schema     — the JSONSchema fragment for THIS field (so widgets
 *                  for nested arrays can read items.properties)
 *   - value      — the current value
 *   - onChange   — write-back callback
 *   - readOnly   — disable
 *   - context    — out-of-band data (object list, ObjectQL fields, …)
 *
 * To register a new widget, add an entry to `WIDGETS` below. To wire
 * extra context (e.g. a fields list), extend `WidgetContext` in
 * SchemaForm.tsx and prefetch it in ResourceEditPage.
 */

import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Input,
  Button,
  Label,
  Switch,
  LazyIcon,
  toKebabIconName,
  Popover,
  PopoverTrigger,
  PopoverContent,
  FilterBuilder,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  ObjectIconTile,
  OBJECT_COLOR_TILE_CLASS,
  objectColorOrDefault,
  cn,
} from '@object-ui/components';
import { OBJECT_COLORS, REFERENCE_VALUE_TYPES, resolveFieldHistory } from '@objectstack/spec/browser-safe';
import { isRelatedListsRemainder, type ObjectColor } from '@objectstack/spec/data';
import type { RegistryComponentMeta } from '@object-ui/core';
import { builderRulesOfSpecFilter } from '@object-ui/core';
import { AlertTriangle, ChevronDown, ChevronsUpDown, ChevronUp, Eye, EyeOff, Plus, Search, Trash2 } from 'lucide-react';
import { iconNames } from 'lucide-react/dynamic.mjs';
import { toast } from 'sonner';
import { useObjectTranslation } from '@object-ui/i18n';
import { useBundledScript } from './BundledScriptNote.js';
import { ChoicePrompt } from './ChoicePrompt.js';
import { useMetadataLocale, t, tFormat, translateEnumOption, translateSortRowColumn } from './i18n.js';
import type { SupportedLocale } from './i18n.js';
import { defaultOnOptions, fieldHistoryChoiceOf, fieldHistoryOptions, fieldHistoryValueOf } from './fieldHistoryChoice.js';
import { isKnownViewType, viewTypeLabel } from './viewTypeLabels.js';
import type { FormFieldSpec, FormViewSpec, VisibilityPredicate } from './form-spec.js';
import { positionsReached, type CapabilityAudience } from '../capabilityAudience.js';
import { usePredicateScope } from '@object-ui/react';
import { buildPredicateCtx, visibleOptions, type PredicateCtx } from './predicate.js';
import { foldFilterGroupToSpecRules, FILTER_FOLD_REFUSAL_KEYS } from '../viewFilterFold.js';
import { ColorVariantPicker } from './color-variant-field.js';
import type { ConditionScope } from './conditionScope.js';
import { ConditionBuilder } from './inspectors/ConditionBuilder.js';
import { expressionSource, writeExpressionSource } from './inspectors/expression-envelope.js';
import { humanizeKey } from './inspectors/json-schema-to-fields.js';
import { datasetSelectOptions } from './inspectors/dataset-picker-options.js';
import type { DatasetCatalogEntry } from './previews/useDatasetCatalog.js';
import { RETRIEVAL_MODES, type KnowledgeStoreRetrieval } from './knowledgeRetrieval.js';
import type { AgentSkillCatalog } from './agentSkillCatalog.js';
import { useMonacoFallback } from './useMonacoFallback.js';
import { DraftChip } from '../studio-design/StudioDraftMark.js';
import { isStudioHiddenSystemField } from '../studio-design/studioHiddenSystemField.js';
import { InspectorComboField } from './inspectors/InspectorComboField.js';
import { ContextPackRelatedEntries, isContextPackEntrySchema } from './ContextPackRelatedEntries.js';
import {
  type LoadState,
  isLoading,
  loadErrorOf,
  loadedData,
  mapLoaded,
  NOT_ASKED,
  offeredOptions,
  usePickerLoad,
} from './loadState.js';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { useMetadataClient } from './useMetadata.js';
import { acceptedFieldTypesOf, fieldTypeAccepted } from './fieldTypeFilter.js';
import { readFields } from './previews/object-fields-io.js';
import { ToolBindingWidget, ToolParametersWidget } from './ToolBindingFields.js';

/* -------------------------------------------------------------------------- */
/* The option catalogs a picker reads off {@link WidgetContext}                */
/* -------------------------------------------------------------------------- */

/** One entry of the bound object's field catalog (`field-ref`, `field-multi`). */
export interface ObjectFieldOption {
  name: string;
  label?: string;
  type?: string;
  /**
   * The field's declared choices, `{ value, label }` (the spec's
   * `SelectOption`). Read by the `filter-builder` widget alone: the runtime
   * `FilterBuilder` draws an option picker for a picklist column only when the
   * column carries them (objectstack#27515). Absent when none are declared.
   */
  options?: Array<{ value: string; label: string }>;
  /**
   * The field's declared `multiple: true` — a `select` / `lookup` / `user`
   * whose stored value is a list. Read by the `filter-builder` widget alone:
   * with the type it decides which operators the runtime `FilterBuilder`
   * offers the column (`operatorsForField`), membership and the empty checks
   * on a list. Absent otherwise.
   */
  multiple?: boolean;
  /**
   * The served definition's `system: true` and `hidden: true` marks, each
   * carried only when set. Read by `field-multi` alone, through
   * `isStudioHiddenSystemField`: a column the platform injects and hides is not
   * offered to add. Absent otherwise.
   */
  system?: boolean;
  hidden?: boolean;
}

/** One entry of the source object's view catalog (`view-ref`). */
export interface ObjectViewOption {
  name: string;
  label?: string;
}

/** One entry of the source object's action catalog (`action-multi`). */
export interface ObjectActionOption {
  name: string;
  label?: string;
  locations?: string[];
}

/**
 * One declared item of a metadata registry, as a `ref-multi:<type>` picker
 * offers it (objectui#12126): the item's machine name, which is what the picker
 * stores, and the author's label for it.
 */
export interface RegistryItemOption {
  name: string;
  label?: string;
}

/**
 * A catalog handed to the pickers, in whichever of the four states its load is
 * actually in (objectui#5228).
 *
 * ## What this replaced, and why the replacement is a type and not a rule
 *
 * Until objectui#5228 this boundary spelled a catalog as a plain array plus two
 * side channels — a `*Loading` flag and a `catalogErrors` record — which meant a
 * FAILED load arrived here as `[]`, byte-identical to a load that completed and
 * found nothing. Nothing in the types said the failure channel existed: the
 * requirement lived in `CatalogErrors`' own doc comment, which had to open with
 * "a picker MUST consult this before it renders its catalog". That is a comment
 * doing a type's job, and it is one line away from being ignored —
 *
 * ```ts
 * const fields = context?.objectFields ?? [];   // type-correct, reads fine,
 * ```
 *
 * — which renders a refusal, a dropped connection or an expired session as the
 * metadata graph's own answer of "this object has no fields", the defect
 * objectui#5170 and objectui#5169 were filed for.
 *
 * As a union that read does not compile: `LoadState<T>` is not an array, so
 * every site that wants the list has to go through {@link offeredOptions},
 * whose parameter type excludes the `error` arm. The failure decision stops
 * being a rule a reviewer has to remember and becomes a precondition the
 * compiler checks, at exactly the sites that must decide what a failure looks
 * like.
 *
 * ## Absent still means something
 *
 * The catalogs stay optional — a host that never fetches views omits
 * `objectViews` — and absence reads as {@link NOT_ASKED}, the `idle` arm. A
 * question never asked is not a failure and must not render as one (ADR-0110
 * D3).
 */
export interface WidgetContext {
  /**
   * Which lint scope the schema-driven condition editor may claim on THIS
   * host's surface — `record`, `flattened`, or `none` for no claim at all
   * (objectui#8167).
   *
   * ## Required, and that is the whole point
   *
   * Every other member here is a catalog a host may or may not have fetched, so
   * absence is a legitimate answer. This one is a VERDICT about the surface the
   * host is editing, and there is no neutral value: the widget serves every
   * metadata type by name convention, so before this member existed every
   * condition field in every generic form fell through to `celAuthoring`'s
   * `hint.scope ?? 'flattened'` default and linted the retired bare shorthand
   * CLEAN — on the action and hook tiers, where the runtime binds the row as
   * the `record` ROOT and the predicate therefore never matches.
   *
   * Making it required puts the answer where the question can be answered: the
   * host knows which metadata type is on screen, the widget never can. A
   * missing verdict is a compile error at the construction site rather than a
   * silent `flattened` in front of an author.
   *
   * ⛔ This is NOT the widget's own knob and ⛔ not a hard-coded value. A host
   * editing one fixed surface states its verdict; a host editing many derives
   * it from the metadata type with `conditionScopeForMetadataType`, whose table
   * carries the per-tier rulings and the reading behind each one.
   */
  conditionScope: ConditionScope;
  /**
   * The context subjects a condition editor at this host may offer
   * (objectui#9953) — `undefined` to declare no narrowing.
   *
   * ## Why this is a SECOND member and not a widening of `conditionScope`
   *
   * `conditionScope` is a claim about how the CEL is LINTED; it is not a claim
   * about what the host BINDS, and the two come apart on exactly the tiers this
   * widget serves. `action`, `hook` and `validation` all rule `'record'`, yet a
   * hook's condition is evaluated by a server host binding `record` and
   * `previous` alone while an action's `visible` is evaluated in the browser,
   * where `user` really is bound. One value could not have carried both
   * answers, which is why `RECORD_CONDITION_SUBJECTS` refuses to derive itself
   * from `scope === 'record'`.
   *
   * ⛔ Not this widget's own knob, for the same reason `conditionScope` is not:
   * a host editing one fixed surface states its verdict, and a host editing
   * many derives it with `conditionSubjectsForMetadataType`.
   *
   * `undefined` changes nothing — `ConditionBuilder` keeps `CONTEXT_SUBJECTS`,
   * so a host that declares no narrowing offers what it always offered. That is
   * why this member is optional where `conditionScope` is required: a missing
   * scope silently claimed `flattened`, a missing vocabulary claims nothing.
   */
  conditionSubjects?: ReadonlyArray<{ value: string; label?: string }>;
  /**
   * The scope roots a condition editor at this host may OFFER (objectui#9856) —
   * `undefined` to declare no narrowing.
   *
   * ## Why a THIRD member, and not a widening of either of the two above
   *
   * `conditionScope` is how the predicate is LINTED and `conditionSubjects` is
   * what the row builder's dropdown may offer. This is what the RAW editor's
   * autocomplete may offer, and it is the only one of the three whose default
   * is already a narrowing: `ConditionBuilder` answers a `scope="record"` mount
   * with `RECORD_CONDITION_ROOTS` — the set every host of a record-scoped
   * condition binds — so the tier that needs a declaration here is the CLIENT
   * one, the mirror of the tier `conditionSubjects` narrows. One member could
   * not have carried both directions.
   *
   * ⛔ Not this widget's own knob, for the reason the two above give: a host
   * editing one fixed surface states its verdict, and a host editing many
   * derives it with `conditionRootsForMetadataType`.
   *
   * `undefined` changes nothing — the builder keeps the default its `scope`
   * implies, which is what every mount here offered before this member existed.
   */
  conditionRoots?: string[];
  /** Names of all object metadata records (for `ref:object`, `object-selector`). */
  objectNames?: LoadState<string[]>;
  /**
   * The authored label of each object in `objectNames`, keyed by name and read
   * off the SAME list response, so the two never come from different reads.
   * `ref:object` draws an option as its label with the name after it in
   * secondary monospace text, the face the Studio `ObjectPicker` draws. A name absent here declares no label
   * and is drawn as itself, once. Display only: the value written is the name.
   */
  objectLabels?: ReadonlyMap<string, string>;
  /**
   * The names in `objectNames` whose served entry carries `isSystem: true`
   * (`ObjectSchema`), read off the SAME list response. `ref:object` lists
   * them after every other object, under a *System objects* heading, so the
   * objects an author builds on are not buried among the platform's own
   * (objectstack#41697). They stay pickable: a reference to a system object
   * is legal wherever the row takes an object. "System" is the served mark,
   * never a name prefix (the rule `ObjectPicker` states). Absent: no object
   * is grouped apart.
   */
  objectSystemNames?: ReadonlySet<string>;
  /**
   * Field catalog of the bound object. Drives the `field-ref` / `field-multi`
   * pickers so View config props that reference a field (kanban.groupByField,
   * calendar.startDateField, chart.xAxisField, …) render as dropdowns of the
   * object's real fields instead of free text.
   */
  objectFields?: LoadState<ObjectFieldOption[]>;
  /**
   * View catalog of the bound/source object. Drives the `view-ref` picker so
   * `interfaceConfig.sourceView` renders as a dropdown of the source object's
   * real views instead of a free-text name the author can typo.
   */
  objectViews?: LoadState<ObjectViewOption[]>;
  /**
   * Action catalog of the bound/source object. Drives the `action-multi`
   * picker so interface-page toolbar `buttons` reference the object's real
   * actions (ActionSchema) instead of free-text — correct-by-construction.
   *
   * Rides the same request as {@link WidgetContext.objectFields} today, and
   * `ResourceEditPage` derives both from that one state (see `mapLoaded`), so
   * the two agree by construction rather than by the reader knowing they share
   * a fetch — which is what the old `catalogErrors.fields` key, consulted by
   * the *action* picker to learn whether *actions* had failed, asked of them.
   */
  objectActions?: LoadState<ObjectActionOption[]>;
  /**
   * Per-value sub-schemas for the `dynamic-config` widget: a map from a parent
   * field's value (e.g. the chosen driver id) to the JSON-Schema describing the
   * config object for that value. Lets a single `config` field render different
   * fields depending on a sibling selection (driver → connection settings).
   */
  dynamicSchemas?: Record<string, { properties?: Record<string, any>; required?: string[] }>;
  /**
   * Component ids placed on the page being edited — extracted from the draft's
   * `regions[].components[]` tree (see {@link collectPageComponentIds}). Drives
   * the `ref:component` picker so a page variable's `source` (the component that
   * writes it) is chosen from the real components on the canvas instead of a
   * free-text id the author can typo.
   */
  componentIds?: Array<{ id: string; type?: string; label?: string }>;
  /**
   * The analytics dataset catalog (objectui#11601). Drives the `ref:dataset`
   * picker, so a spec-form field that declares that hint — a joined report's
   * block `dataset` — is chosen from the real datasets, with the author's
   * label and description beside each name, instead of a free-text name the
   * author can typo. The value the picker writes is the dataset's name.
   *
   * The report inspector feeds the same `useDatasetCatalog` result its own
   * top-level dataset picker reads. A host that never fetches the catalog
   * omits this member; absence is {@link NOT_ASKED}, and the widget then
   * renders a labelled text input, as it does for a completed load that found
   * no datasets.
   */
  datasets?: LoadState<DatasetCatalogEntry[]>;
  /**
   * The permission-set catalog (objectui#12126): every permission set the
   * environment registry serves (metadata type `permission`). Drives the
   * `ref-multi:permission` picker, so a spec-form field that declares that hint
   * (the position form's `permissionSets`, ADR-0131 D4: a reference to a
   * declared item is by machine name, resolved registry-first) is chosen from
   * the declared sets instead of typed as free text. The picker stores the
   * picked sets' names, as a list.
   *
   * `ResourceEditPage` loads it only for a form that declares the hint
   * (`formDeclaresWidget`). A host that never fetches it omits this member;
   * absence is {@link NOT_ASKED}, and the widget then takes typed names, as it
   * does for a completed load that found no permission sets.
   */
  permissionSets?: LoadState<RegistryItemOption[]>;
  /**
   * The capabilities the environment knows, joined with the permission sets
   * granting each and the positions holding them — fuels the
   * `ref-multi:capability` picker of an audience gate (`requiredPermissions`
   * on a list view or a dashboard). Absent reads as {@link NOT_ASKED}, unless
   * {@link WidgetContext.loadCapabilityAudience} is given.
   */
  capabilityAudience?: LoadState<CapabilityAudience>;
  /**
   * Reads {@link WidgetContext.capabilityAudience} when it is not given: the
   * `ref-multi:capability` picker calls it once it is on screen, so a host
   * whose audience row sits in a closed section sends no request. Keep it
   * stable (`useCapabilityAudienceLoader`), or the picker reads again on
   * every render.
   */
  loadCapabilityAudience?: () => Promise<CapabilityAudience>;
  /**
   * objectstack#38692 phase 1a — the store the knowledge source on screen binds
   * to and the retrieval modes it reports, for the `knowledge-retrieval-mode`
   * picker (`knowledgeRetrieval.ts`). `ResourceEditPage` loads it only for a
   * form that declares the hint. Absent reads as {@link NOT_ASKED}: the picker
   * offers the three modes.
   */
  knowledgeRetrieval?: LoadState<KnowledgeStoreRetrieval>;
  /**
   * cloud#5879 — the skills an agent's `skills[]` may name: the names that
   * resolve for the agent's package by the rule the publish door and the run
   * share (`resolveAgentSkillName`, ADR-0150 D3), where each comes from, and
   * why every other listed name is refused (`agentSkillCatalog.ts`). Drives
   * the `ref-multi:skill` picker. `ResourceEditPage` loads it only for a form
   * that declares the hint; absent reads as {@link NOT_ASKED} and the picker
   * takes typed names, which the publish door still judges.
   */
  agentSkills?: LoadState<AgentSkillCatalog>;
}

/* Stable empties for the arms that have no catalog to offer yet — `idle` and
   `loading`. Module-level so {@link offeredOptions} returns the SAME array
   across renders and a memo downstream of it does not churn. Never a failure
   fallback: no failure can reach `offeredOptions` at all. */
const NO_OBJECT_NAMES: string[] = [];
const NO_OBJECT_FIELDS: ObjectFieldOption[] = [];
const NO_OBJECT_VIEWS: ObjectViewOption[] = [];
const NO_OBJECT_ACTIONS: ObjectActionOption[] = [];
const NO_DATASETS: DatasetCatalogEntry[] = [];
const NO_REGISTRY_ITEMS: RegistryItemOption[] = [];

export interface WidgetProps {
  /**
   * The host field id, handed down ONLY to a widget declared
   * `labelling: 'control'` in {@link WIDGET_LABELLING} — the host's
   * `<Label htmlFor>` points at it, so the widget must put it on the LABELABLE
   * element that is the field's primary control (objectui#4871).
   *
   * From `FieldRow` a `'group'` widget receives `undefined` here on purpose:
   * `<label for>` is inert on a container, and taking the id anyway would make
   * the `for` resolve while still naming nobody — the cosmetic half-fix
   * objectui#4010 refused. A grid CELL has no `<label>` that could dangle, so it
   * hands its cell id to EVERY widget as a plain anchor; a `'group'` widget has
   * nowhere to put it and the cell's name arrives by IDREF either way.
   */
  id?: string;
  /**
   * An IDREF naming whatever this widget renders. Every widget answers it on the
   * surface that IS the field, in BOTH declared labellings (objectui#9889) —
   * `'group'` on its `role="group"` / `role="radiogroup"` container, `'control'`
   * on its primary labelable element through {@link controlNaming}.
   *
   * From `FieldRow` this is the host label's own `id` and it reaches a
   * `'group'` widget only: an IDREF is the one channel that works on a
   * non-labelable surface, while a `'control'` widget is already named by the
   * `<label for>` — one label, one channel (objectui#3978). ⚠️ That mutual
   * exclusion is `FieldRow`'s rule about A LABEL, ⛔ not a rule about a widget.
   * A grid/table repeater cell has no `<label>` at all and passes BOTH
   * (objectui#5063); a widget that treats them as alternatives renders unnamed
   * there.
   */
  ariaLabelledBy?: string;
  /**
   * Whether the host shows a required `*` for this field (objectui#10367). That
   * `*` is `aria-hidden` — it sits inside the label that names the control, so
   * it would otherwise be read as part of the name — and this is the channel
   * that announces the requirement instead: a `labelling: 'control'` widget
   * puts it on its primary control as `aria-required`, through
   * {@link controlNaming}, next to the naming props. `filter-builder` is the
   * one `'control'` widget that does not: its face is a plain `button`, and
   * ARIA 1.2 does not support `aria-required` on role `button`. Of the
   * `'group'` widgets only `color-picker` reads it: its surface is a
   * `radiogroup`, which does support the state, so it hands the flag to
   * `ColorVariantPicker`. The rest render `role="group"`, which does not.
   */
  required?: boolean;
  schema: Record<string, any>;
  value: unknown;
  onChange: (v: unknown) => void;
  readOnly?: boolean;
  context?: WidgetContext;
  /**
   * The authored field spec — the SAME declaration the form layout is written
   * against (`./form-spec.js`), not a second description of it. This was an
   * inline copy until objectui#5040, and the copies disagreed: only this one
   * declared `dependsOn`, which {@link FieldSelectorWidget} and
   * {@link DynamicConfigWidget} both read below.
   */
  fieldSpec?: FormFieldSpec;
  /** All form data (for reading dependency values) */
  formData?: Record<string, unknown>;
  /**
   * objectui#12725 — the elements of this value the AI copilot added in the
   * pending draft, by stored value. Read by `field-multi` only, which draws the
   * copilot's draft chip inside each such element's row. Absent (every host but
   * Studio's list-view properties), nothing is marked.
   */
  copilotAdded?: ReadonlySet<string>;
}

export type WidgetRenderer = (props: WidgetProps) => React.ReactElement;

/**
 * The naming props a `labelling: 'control'` widget puts on the ONE labelable
 * element that is the field's primary control — BOTH channels together, never
 * one or the other (objectui#9889).
 *
 * `labelling` answers exactly one question: can the host's `<label for>` reach a
 * labelable element? `'control'` says yes, which is why the host hands such a
 * widget an `id`. It has never answered a SECOND question — which naming
 * channel the widget consumes — and reading it as though it did is the defect
 * this helper closes. `FieldRow`'s "exactly one of `id` / `ariaLabelledBy`" is a
 * rule about A HOST THAT HAS A LABEL, ⛔ not a rule about a widget: a grid/table
 * repeater CELL has no `<label>` at all (objectui#5063). It writes the column
 * name once in the `<th>`, names every cell from it by IDREF, keeps the cell id
 * on the control as a plain anchor — and so hands down BOTH. A widget that reads
 * only `id` is therefore an UNNAMED edit box in every grid row.
 *
 * The two channels cannot both be live, so emitting both is safe rather than a
 * second association beside a working one (the objectui#3978 hazard):
 * `aria-labelledby` wins the accessible-name computation over a native
 * `<label>`, and a host that has a label sends `id` alone while a grid cell that
 * sends both has no label to compete with.
 *
 * ⛔ NOT for the auxiliary affordances beside that control — a chip's remove
 * button, a reveal toggle, the hex mirror beside a colour swatch. Those carry
 * their OWN names and are not what the field's label names (the `'control'`
 * contract in {@link WIDGET_LABELLING}); spreading this over them would rename
 * every button in a cell after the column and bury the one name that identifies
 * the control.
 *
 * Historical reading, ⛔ not re-derived here: at baseline `fc12bc8c6`, on real
 * `SchemaForm` renders, every `'group'` widget in {@link WIDGET_LABELLING}
 * consumed the IDREF and ⛔ no `'control'` widget did. The instrument that
 * re-derives it is `SchemaForm.controlWidgetGridNaming-9889.test.tsx`, which
 * drives each registered widget into a grid cell and reads the accessible name.
 *
 * File-local on purpose: every widget in this registry lives in this module,
 * and the package barrel re-exports named symbols one by one — so exporting
 * this would enlarge a published surface that nothing outside can use.
 */
function controlNaming({
  id,
  ariaLabelledBy,
  required,
}: Pick<WidgetProps, 'id' | 'ariaLabelledBy' | 'required'>): {
  id?: string;
  'aria-labelledby'?: string;
  'aria-required'?: true;
} {
  // `aria-required` rides with the naming props because it belongs on the same
  // element: the one the host's label names, whose `*` is now `aria-hidden`
  // (objectui#10367). Omitted, never "false", when the field is optional.
  return { id, 'aria-labelledby': ariaLabelledBy, 'aria-required': required ? true : undefined };
}

/* -------------------------------------------------------------------------- */
/* Shared failure state for every option picker (objectui#5170)               */
/* -------------------------------------------------------------------------- */

/**
 * The one thing every picker renders when its option catalog failed to load.
 *
 * Before this existed there was no failure state anywhere in this file: the
 * loaders in `ResourceEditPage` caught a fault by writing the empty array, and
 * each picker then rendered its EMPTY copy — which is not neutral wording. It
 * names a cause, and on a failed load the cause it names is false:
 *
 *   • `ref:object`      → "object_name (no objects detected)"  — a measurement
 *   • `field-ref`       → "No object bound"   — but an object IS bound
 *   • `view-ref`        → "No object bound"   — likewise
 *   • `filter-mode`     → "Bind a source object to pick filter fields."
 *   • `action-multi`    → "Bind a source object to pick actions"
 *
 * So an operator authoring a view, a permission row or an action was told, in
 * so many words, that the thing they are looking for does not exist — and an
 * author who concludes "this object has no fields" tends to go and create one.
 *
 * One component, used by every picker, so the answer is the same wherever the
 * question is asked. The copy states that the list could not be loaded and
 * makes NO claim in either direction about whether options exist — the honest
 * answer when the question was never answered — and shows the cause. Every
 * picker keeps whatever control lets the author see and edit the value already
 * stored, because a failed catalog must not also block authoring.
 *
 * ⛔ The empty-state copy above is deliberately untouched: it is correct for a
 * load that COMPLETED and found nothing, and this card is additive. Rendering
 * it is now reachable only from a completed load.
 */
function PickerLoadFailure({
  message,
  testId,
}: {
  message: string;
  testId: string;
}) {
  const locale = useMetadataLocale();
  return (
    <div
      data-testid={testId}
      role="status"
      className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
    >
      <div className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        {t('engine.form.optionsLoadFailedTitle', locale)}
      </div>
      <p className="mt-1 text-amber-800">
        {t('engine.form.optionsLoadFailedDesc', locale)}
      </p>
      {message ? (
        <p
          data-testid={`${testId}-cause`}
          className="mt-1 max-w-full break-words font-mono text-[10px] text-amber-700"
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* ref:object — pick an object by name                                        */
/* -------------------------------------------------------------------------- */

function RefObjectWidget({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
  context,
}: WidgetProps) {
  const locale = useMetadataLocale();
  const objectsState = context?.objectNames ?? NOT_ASKED;
  const v = value == null ? '' : String(value);
  const fallbackId = React.useId();
  // The object list FAILED to load — not the same fact as "there are no
  // objects", which is what the empty branch below says out loud (objectui#5170).
  // The freeform input is kept, and enabled, so a failed catalog does not also
  // block authoring.
  //
  // objectui#5228: this arm is now checked because the compiler makes it be —
  // `offeredOptions` below refuses a state that still carries the `error` arm,
  // so the list cannot be read until this decision is written down.
  if (objectsState.status === 'error') {
    return (
      <div className="space-y-1.5">
        <PickerLoadFailure message={objectsState.message} testId="ref-object-load-failed" />
        <Input
          {...controlNaming({ id, ariaLabelledBy, required })}
          value={v}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      </div>
    );
  }
  if (isLoading(objectsState)) {
    return (
      <Input
        {...controlNaming({ id, ariaLabelledBy, required })}
        value={v}
        disabled
        placeholder={t('engine.form.loadingObjects', locale)}
      />
    );
  }
  const names = offeredOptions(objectsState, NO_OBJECT_NAMES);
  // If list is empty (e.g. no objects defined yet), fall back to a
  // freeform text input so the user can still type a value.
  if (names.length === 0) {
    return (
      <Input
        {...controlNaming({ id, ariaLabelledBy, required })}
        value={v}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value || undefined)}
        placeholder={t('engine.form.noObjects', locale)}
      />
    );
  }
  // The platform's own objects (served `isSystem`) come last, under their own
  // heading; every other object keeps the name order above them.
  const systemNames = context?.objectSystemNames;
  const systemGroup = t('engine.inspector.objectPicker.groupSystem', locale);
  const isSystem = (n: string) => systemNames?.has(n) === true;
  const { id: triggerId = fallbackId, ...triggerAria } = controlNaming({ id, ariaLabelledBy, required });
  return (
    <InspectorComboField
      id={triggerId}
      triggerAria={triggerAria}
      value={v}
      onCommit={(next) => onChange(next || undefined)}
      options={[...names.filter((n) => !isSystem(n)), ...names.filter(isSystem)].map((n) => ({
        value: n,
        label: context?.objectLabels?.get(n) ?? n,
        ...(isSystem(n) ? { group: systemGroup } : {}),
      }))}
      keepGroupOrder
      valueOnTrigger
      allowCustom={false}
      // The way back to no object, offered once there is one to clear.
      emptyLabel={v && !required ? t('engine.form.none', locale) : undefined}
      disabled={readOnly}
      mono
      className="h-10 px-3"
      placeholder={t('engine.form.selectObject', locale)}
      searchPlaceholder={t('engine.studio.data.searchObjects', locale)}
      emptyText={t('engine.inspector.objectPicker.noMatchObjectsOnly', locale)}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* ref:component — pick a component id from the page's canvas tree             */
/* -------------------------------------------------------------------------- */

/**
 * Walk a page draft's `regions[].components[]` tree and collect every component
 * that carries an `id`, returning `{ id, type, label }` in document order (and
 * de-duplicated on id, first-wins). Traverses nested containers via any array-
 * valued `components` / `children` under a node or its `properties`, so ids
 * inside `page:tabs` / `page:section` style containers are surfaced too.
 *
 * Used to fuel the `ref:component` picker (a page variable's `source` names the
 * component that writes it). Exported for unit testing.
 */
export function collectPageComponentIds(
  draft: unknown,
): Array<{ id: string; type?: string; label?: string }> {
  const out: Array<{ id: string; type?: string; label?: string }> = [];
  const seen = new Set<string>();
  const visitNode = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const rec = node as Record<string, unknown>;
    const id = rec.id;
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      out.push({
        id,
        type: typeof rec.type === 'string' ? rec.type : undefined,
        label: typeof rec.label === 'string' ? rec.label : undefined,
      });
    }
    // Recurse into nested component collections — directly on the node and
    // under `properties` (some container components nest children there).
    visitList(rec.components);
    visitList(rec.children);
    const props = rec.properties;
    if (props && typeof props === 'object') {
      visitList((props as Record<string, unknown>).components);
      visitList((props as Record<string, unknown>).children);
    }
  };
  const visitList = (list: unknown): void => {
    if (Array.isArray(list)) for (const n of list) visitNode(n);
  };
  if (draft && typeof draft === 'object') {
    const regions = (draft as Record<string, unknown>).regions;
    if (Array.isArray(regions)) {
      for (const region of regions) {
        if (region && typeof region === 'object') {
          visitList((region as Record<string, unknown>).components);
        }
      }
    }
  }
  return out;
}

/**
 * Single component-id picker for a page variable's `source` — the component
 * whose selection writes the variable (e.g. an `element:record_picker` with
 * `id="project_picker"`). Component ids come from `context.componentIds`
 * (extracted from the page draft's region/component tree). A stored value not
 * present in the tree is still shown so a stale/renamed id survives; when the
 * page has no components yet, degrades to a free-text input so the field stays
 * editable. Mirrors {@link RefObjectWidget} / {@link ViewRefWidget}.
 */
function RefComponentWidget({ id, ariaLabelledBy, required, value, onChange, readOnly, context }: WidgetProps) {
  const locale = useMetadataLocale();
  const components = context?.componentIds ?? [];
  const current = value == null ? '' : String(value);
  // No components placed yet → free-text fallback so the field is still usable.
  if (components.length === 0) {
    return (
      <Input
        {...controlNaming({ id, ariaLabelledBy, required })}
        value={current}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value || undefined)}
        placeholder={t('engine.form.noComponents', locale)}
      />
    );
  }
  const inTree = !current || components.some((c) => c.id === current);
  return (
    <Select
      value={current || NO_FIELD}
      onValueChange={(v) => onChange(v === NO_FIELD ? undefined : v)}
      disabled={readOnly}
    >
      <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })}>
        <SelectValue placeholder={t('engine.form.selectComponent', locale)} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_FIELD}>
          <span className="text-muted-foreground">{t('engine.form.none', locale)}</span>
        </SelectItem>
        {!inTree && current && (
          <SelectItem value={current}>
            <span className="flex items-center gap-2">
              <span className="font-mono">{current}</span>
              <span className="text-xs text-muted-foreground">{t('engine.form.notInObject', locale)}</span>
            </span>
          </SelectItem>
        )}
        {components.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            <span className="flex items-center gap-2">
              <span className="font-mono">{c.id}</span>
              {(c.label || c.type) && (
                <span className="text-xs text-muted-foreground">{c.label || c.type}</span>
              )}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* -------------------------------------------------------------------------- */
/* ref:dataset — pick an analytics dataset by name                            */
/* -------------------------------------------------------------------------- */

/**
 * Single dataset picker for a field that declares `widget: 'ref:dataset'`
 * (objectui#11601) — a report's `dataset`, and a joined report's block
 * `dataset` once its row declares the hint. The datasets come from
 * `context.datasets`; each option reads the author's label beside the name and
 * the description after it (`datasetSelectOptions`, objectui#11161), and the
 * value written is the dataset's NAME.
 *
 * The four arms of the catalog, as {@link RefObjectWidget} reads them:
 *
 *  - FAILED — the shared failure notice beside a freeform box that stays
 *    enabled, so a failed catalog does not also block authoring (objectui#5170);
 *  - LOADING — the stored name in a disabled box;
 *  - `idle` (no host feeds a catalog) or a completed load with no datasets — a
 *    labelled text input that writes the typed name. ⛔ Never the raw-JSON
 *    face an unregistered hint falls back to;
 *  - LOADED — the picker. A stored name the catalog does not offer is kept as
 *    its own option, flagged `(not found)`, so it neither blanks the trigger
 *    nor reads like an offered dataset (objectui#8488).
 */
function RefDatasetWidget({ id, ariaLabelledBy, required, value, onChange, readOnly, context }: WidgetProps) {
  const locale = useMetadataLocale();
  const datasetsState = context?.datasets ?? NOT_ASKED;
  const current = value == null ? '' : String(value);
  const freeform = (
    <Input
      {...controlNaming({ id, ariaLabelledBy, required })}
      value={current}
      disabled={readOnly}
      onChange={(e) => onChange(e.target.value || undefined)}
    />
  );
  if (datasetsState.status === 'error') {
    return (
      <div className="space-y-1.5">
        <PickerLoadFailure message={datasetsState.message} testId="ref-dataset-load-failed" />
        {freeform}
      </div>
    );
  }
  if (isLoading(datasetsState)) {
    return (
      <Input
        {...controlNaming({ id, ariaLabelledBy, required })}
        value={current}
        disabled
        placeholder={t('engine.form.loadingOptions', locale)}
      />
    );
  }
  const options = datasetSelectOptions(offeredOptions(datasetsState, NO_DATASETS));
  if (options.length === 0) return freeform;
  const offered = !current || options.some((o) => o.value === current);
  return (
    <Select value={current} onValueChange={(next) => onChange(next || undefined)} disabled={readOnly}>
      <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })}>
        <SelectValue placeholder={<ChoicePrompt locale={locale} />} />
      </SelectTrigger>
      <SelectContent>
        {!offered && (
          <SelectItem value={current}>
            {tFormat('engine.form.flaggedValue', locale, {
              value: current,
              flag: t('engine.form.notFound', locale),
            })}
          </SelectItem>
        )}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* -------------------------------------------------------------------------- */
/* knowledge-retrieval-mode — a knowledge source's `source.retrieval.mode`     */
/* -------------------------------------------------------------------------- */

/** The Select's value for "no mode": Radix refuses an empty-string item. */
const STORE_DEFAULT = '__store_default__';

/**
 * The retrieval-mode picker of a knowledge source (objectstack#38692 phase
 * 1a). It offers the modes the source's store runs, read from
 * `context.knowledgeRetrieval`, and a blank choice that names the store's
 * default ("Store default (hybrid)"); the value written is the mode, or
 * `undefined` for the default.
 *
 *  - LOADED, the store reports modes — those, in the order it reports them;
 *  - LOADED, the store reports none (memory) — the default alone, and the
 *    sentence that the store declares no modes; a mode already written is kept
 *    as its own option, flagged, so the author sees what the save will refuse;
 *  - LOADED, the store is not mounted, or the read was refused or failed, or
 *    no host feeds it — the three modes, and the save judges the choice;
 *  - LOADING — the stored mode in a disabled control.
 */
function KnowledgeRetrievalModeWidget({ id, ariaLabelledBy, required, value, onChange, readOnly, context }: WidgetProps) {
  const locale = useMetadataLocale();
  const state = context?.knowledgeRetrieval ?? NOT_ASKED;
  const current = typeof value === 'string' && value ? value : '';
  if (isLoading(state)) {
    return (
      <Input
        {...controlNaming({ id, ariaLabelledBy, required })}
        value={current}
        disabled
        placeholder={t('engine.form.loadingOptions', locale)}
      />
    );
  }
  const store = state.status === 'loaded' && state.data.mounted ? state.data : undefined;
  const undeclared = store !== undefined && store.modes === undefined;
  const offered: readonly string[] = undeclared ? [] : (store?.modes ?? RETRIEVAL_MODES);
  const modeLabel = (mode: string) => t(`engine.form.retrievalMode.${mode}`, locale);
  const defaultLabel =
    store?.default !== undefined
      ? tFormat('engine.form.retrievalMode.defaultIs', locale, { mode: modeLabel(store.default) })
      : t('engine.form.retrievalMode.default', locale);
  const kept = current !== '' && !offered.includes(current);
  return (
    <div className="space-y-1.5">
      <Select
        value={current || STORE_DEFAULT}
        onValueChange={(next) => onChange(next === STORE_DEFAULT ? undefined : next)}
        disabled={readOnly}
      >
        <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })} data-testid="knowledge-retrieval-mode">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={STORE_DEFAULT}>{defaultLabel}</SelectItem>
          {kept && (
            <SelectItem value={current}>
              {tFormat('engine.form.flaggedValue', locale, {
                value: modeLabel(current),
                flag: t('engine.form.retrievalMode.notRun', locale),
              })}
            </SelectItem>
          )}
          {offered.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {modeLabel(mode)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {undeclared && (
        <p data-testid="knowledge-retrieval-mode-undeclared" className="text-xs text-muted-foreground">
          {tFormat('engine.form.retrievalMode.undeclared', locale, { store: store?.adapter ?? '' })}
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* ref-multi:<type> — pick declared registry items by name, as a list         */
/* -------------------------------------------------------------------------- */

/**
 * What one `ref-multi:<type>` registration binds (objectui#12126): the catalog
 * it reads off {@link WidgetContext} and the copy that names its add control.
 * The key's grammar is the list form of the `ref:` pickers: arity in the
 * prefix, the exact registry type after the colon.
 */
interface RefMultiRegistry {
  /** The registry type after `ref-multi:`. Names the widget's test ids. */
  type: string;
  catalog: (context: WidgetContext | undefined) => LoadState<RegistryItemOption[]> | undefined;
  /** The add control's accessible name. */
  addLabelKey: string;
  /** The add picker's placeholder while declared items remain unpicked. */
  addPlaceholderKey: string;
  /** The add picker's placeholder once every declared item is picked. */
  allAddedKey: string;
  /** What the picked names mean, drawn under the list (the capability picker's position preview). */
  footer?: (selected: readonly string[], context: WidgetContext | undefined, locale: SupportedLocale) => React.ReactNode;
  /** A second line under an offered item (the capability picker: the permission sets granting it). */
  detail?: (name: string, context: WidgetContext | undefined, locale: SupportedLocale) => string | undefined;
  /**
   * Why a stored name the LOADED catalog does not offer is not offered, in
   * place of the generic `(not found)` flag (the skill picker: switched off,
   * outside the declared dependencies, held twice). `undefined` keeps the
   * generic flag.
   */
  flag?: (name: string, context: WidgetContext | undefined, locale: SupportedLocale) => string | undefined;
  /** The label of a flagged name the catalog does not offer, drawn before its machine name (the skill picker). */
  flaggedLabel?: (name: string, context: WidgetContext | undefined) => string | undefined;
  /**
   * A CLOSED list (objectstack#34908): no typed-name box on any arm. A catalog
   * nobody fed says `unreadKey`, a completed read that found nothing says
   * `noneKey`, a failed read shows only the failure notice — so a name that
   * matches nothing can never be added. Names already stored stay listed and
   * removable on every arm.
   */
  closed?: { unreadKey: string; noneKey: string };
}

/**
 * Multi picker for a field that declares `widget: 'ref-multi:<type>'`
 * (objectui#12126). The value is a LIST of the picked items' machine names,
 * in the order they were added; picking appends a name, removing drops it.
 *
 * The catalog's four arms, as {@link RefDatasetWidget} reads them, with the
 * names already stored listed in every arm, each removable while editable:
 *
 *  - FAILED — the shared failure notice beside a text box that stays enabled,
 *    so a failed catalog does not also block authoring (objectui#5170);
 *  - LOADING — the add box disabled, saying the options are loading;
 *  - `idle` (no host feeds a catalog) or a completed load that found nothing —
 *    a text box that adds the typed names. ⛔ Never the raw-JSON face an
 *    unregistered hint falls back to;
 *  - LOADED — an add picker offering the declared items not yet picked.
 *
 * A registry declared `closed` (the capability picker, objectstack#34908)
 * offers no text box on any arm: FAILED shows only its notice, `idle` and an
 * empty load each say why nothing can be added, LOADING shows a disabled
 * picker.
 *
 * A stored name the LOADED catalog does not declare stays in the list, flagged
 * `(not found)`, so it is neither dropped nor read as a declared item
 * (objectui#8488). The flag is a claim about the registry's answer, so it is
 * made only once the catalog has answered.
 *
 * Labelled `'group'`, as `field-multi` / `action-multi` are (objectui#4871):
 * the add control is gated behind `!readOnly`, so no one labelable element
 * carries the field in both states, and the host's label names the list.
 */
function RefMultiWidget({
  registry,
  value,
  onChange,
  readOnly,
  context,
  ariaLabelledBy,
}: WidgetProps & { registry: RefMultiRegistry }) {
  const locale = useMetadataLocale();
  const catalogState = registry.catalog(context) ?? NOT_ASKED;
  const testId = `ref-multi-${registry.type}`;
  const selected = Array.isArray(value)
    ? (value as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  const loadError = loadErrorOf(catalogState);
  const loading = isLoading(catalogState);
  // The flag needs an answered question: only a LOADED catalog can say that a
  // name is not declared.
  const declared =
    catalogState.status === 'loaded' ? offeredOptions(catalogState, NO_REGISTRY_ITEMS) : null;
  const [draft, setDraft] = React.useState('');

  const add = (names: string[]) => {
    const next = [...selected];
    for (const name of names) if (!next.includes(name)) next.push(name);
    if (next.length !== selected.length) onChange(next);
  };
  const commitDraft = () => {
    const names = draft.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    setDraft('');
    if (names.length) add(names);
  };
  const removeAt = (i: number) => {
    const next = selected.slice();
    next.splice(i, 1);
    onChange(next);
  };

  const addLabel = t(registry.addLabelKey, locale);
  const remaining = (declared ?? NO_REGISTRY_ITEMS).filter((o) => !selected.includes(o.name));
  const freeform = (
    <Input
      data-testid={`${testId}-freeform`}
      aria-label={addLabel}
      value={draft}
      disabled={loading}
      placeholder={loading ? t('engine.form.loadingOptions', locale) : t('engine.form.tagsPlaceholder', locale)}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ',') {
          e.preventDefault();
          commitDraft();
        }
      }}
      onBlur={commitDraft}
    />
  );

  return (
    <div className="space-y-2" data-testid={testId} role="group" aria-labelledby={ariaLabelledBy}>
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((name, i) => {
            const entry = declared?.find((o) => o.name === name);
            const notFound = declared !== null && !entry;
            return (
              <li
                key={name}
                data-not-found={notFound || undefined}
                className={
                  'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs ' +
                  (notFound ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-input bg-muted')
                }
              >
                {entry?.label && entry.label !== name && <span>{entry.label}</span>}
                {notFound && (() => {
                  const label = registry.flaggedLabel?.(name, context);
                  return label ? <span>{label}</span> : null;
                })()}
                <code className="font-mono">{name}</code>
                {notFound && (
                  <span className="text-amber-700" data-testid={`${testId}-flag`}>
                    {registry.flag?.(name, context, locale) ?? t('engine.form.notFound', locale)}
                  </span>
                )}
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={tFormat('engine.form.removeNamed', locale, { name })}
                    onClick={() => removeAt(i)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    ×
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {loadError && <PickerLoadFailure message={loadError} testId={`${testId}-load-failed`} />}
      {!readOnly &&
        (declared && declared.length > 0 ? (
          <Select value="" onValueChange={(name) => add([name])} disabled={remaining.length === 0}>
            {/* No host id: the group above is the named surface, as on
                {@link FieldRefMultiWidget}'s add trigger. */}
            <SelectTrigger data-testid={`${testId}-add`} aria-label={addLabel}>
              <SelectValue
                placeholder={t(remaining.length ? registry.addPlaceholderKey : registry.allAddedKey, locale)}
              />
            </SelectTrigger>
            <SelectContent>
              {remaining.map((o) => (
                <SelectItem key={o.name} value={o.name}>
                  <span className="flex flex-col">
                    <span className="flex items-center gap-2">
                      {o.label && o.label !== o.name && <span>{o.label}</span>}
                      <code className="text-xs text-muted-foreground">{o.name}</code>
                    </span>
                    {registry.detail?.(o.name, context, locale) && (
                      <span className="text-[11px] text-muted-foreground" data-testid={`${testId}-detail`}>
                        {registry.detail(o.name, context, locale)}
                      </span>
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : registry.closed ? (
          // A closed list offers no typed-name box: say why nothing can be
          // added (a failed read already shows its notice above).
          loadError ? null : loading ? (
            <Select value="" disabled>
              <SelectTrigger data-testid={`${testId}-add`} aria-label={addLabel}>
                <SelectValue placeholder={t('engine.form.loadingOptions', locale)} />
              </SelectTrigger>
            </Select>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid={`${testId}-closed`}>
              {t(declared ? registry.closed.noneKey : registry.closed.unreadKey, locale)}
            </p>
          )
        ) : (
          freeform
        ))}
      {registry.footer?.(selected, context, locale)}
    </div>
  );
}

/** The `ref-multi:permission` registration: the permission-set registry (objectui#12126). */
const PERMISSION_REGISTRY: RefMultiRegistry = {
  type: 'permission',
  catalog: (context) => context?.permissionSets,
  addLabelKey: 'engine.form.addPermissionSetPlain',
  addPlaceholderKey: 'engine.form.addPermissionSet',
  allAddedKey: 'engine.form.allPermissionSetsAdded',
};

function RefMultiPermissionWidget(props: WidgetProps) {
  return <RefMultiWidget {...props} registry={PERMISSION_REGISTRY} />;
}

/**
 * The `ref-multi:skill` registration (cloud#5879): an agent's skills, offered
 * only where they resolve for the agent's package by the rule the publish door
 * and the hosted run share. Each offer says where the skill comes from; a
 * stored name that does not resolve stays listed, flagged with the reason the
 * door will refuse it. Not `closed`: with no catalog (or a failed read) a
 * typed name is still taken, and the publish door judges it.
 */
const SKILL_REGISTRY: RefMultiRegistry = {
  type: 'skill',
  catalog: (context) =>
    context?.agentSkills ? mapLoaded(context.agentSkills, (c) => c.options) : undefined,
  addLabelKey: 'engine.form.addSkillPlain',
  addPlaceholderKey: 'engine.form.addSkill',
  allAddedKey: 'engine.form.allSkillsAdded',
  detail: (name, context, locale) => {
    const state = context?.agentSkills;
    if (state?.status !== 'loaded') return undefined;
    const source = state.data.sources.get(name);
    switch (source?.kind) {
      case 'own':
        return t('engine.form.skillFromOwnPackage', locale);
      case 'package':
        return tFormat('engine.form.skillFromPackage', locale, { package: source.packageName ?? source.packageId });
      case 'platform':
        return t('engine.form.skillBuiltIn', locale);
      case 'environment':
        return t('engine.form.skillFromEnvironment', locale);
      default:
        return undefined;
    }
  },
  flag: (name, context, locale) => {
    const state = context?.agentSkills;
    if (state?.status !== 'loaded') return undefined;
    const reason = state.data.refused.get(name);
    return reason ? t(`engine.form.skillRefused.${reason}`, locale) : undefined;
  },
  flaggedLabel: (name, context) => {
    const state = context?.agentSkills;
    return state?.status === 'loaded' ? state.data.labels.get(name) : undefined;
  },
  // Each flagged pick, in plain words, with the one thing the author can do about it.
  footer: (selected, context, locale) => {
    const state = context?.agentSkills;
    if (state?.status !== 'loaded') return null;
    const flagged = selected.flatMap((name) => {
      const reason = state.data.refused.get(name)
        ?? (state.data.options.some((o) => o.name === name) ? undefined : 'not-found');
      return reason ? [{ name, reason }] : [];
    });
    if (flagged.length === 0) return null;
    return (
      <ul className="space-y-1 text-xs text-warning-subtle-foreground" data-testid="ref-multi-skill-hints">
        {flagged.map(({ name, reason }) => (
          <li key={name}>
            {tFormat('engine.form.skillFlagged', locale, {
              skill: state.data.labels.get(name) ?? name,
              hint: t(`engine.form.skillRefusedHint.${reason}`, locale),
            })}
          </li>
        ))}
      </ul>
    );
  },
};

function RefMultiSkillWidget(props: WidgetProps) {
  return <RefMultiWidget {...props} registry={SKILL_REGISTRY} />;
}

/**
 * Who an audience gate lets in through a position: the positions whose
 * permission sets grant every picked capability, read off the same catalog
 * the picker offers. Advisory — the server's read gate is the authority.
 */
function CapabilityAudienceFooter({
  selected,
  context,
  locale,
}: {
  selected: readonly string[];
  context: WidgetContext | undefined;
  locale: SupportedLocale;
}) {
  const state = context?.capabilityAudience ?? NOT_ASKED;
  if (state.status !== 'loaded') return null;
  const positions = state.data.positions;
  let text: string;
  if (selected.length === 0) text = t('engine.form.audienceEveryone', locale);
  else if (positions === null) text = t('engine.form.audiencePositionsUnread', locale);
  else {
    const reached = positionsReached(selected, positions) ?? [];
    text = reached.length === 0
      ? t('engine.form.audienceNoPosition', locale)
      : tFormat('engine.form.audiencePositions', locale, { positions: reached.map((p) => p.label ?? p.name).join(', ') });
  }
  return (
    <p className="text-xs text-muted-foreground" data-testid="ref-multi-capability-audience">
      {text}
    </p>
  );
}

/**
 * The `ref-multi:capability` registration: the capabilities the environment
 * knows (declared, or granted by a permission set), each offered with the
 * permission sets granting it, and the positions the picked set reaches. The
 * list is CLOSED: no arm offers a typed-name box, so a gate cannot name a
 * capability nothing declares or grants (objectstack#34908).
 */
const CAPABILITY_REGISTRY: RefMultiRegistry = {
  type: 'capability',
  closed: { unreadKey: 'engine.form.capabilitiesUnread', noneKey: 'engine.form.capabilitiesNone' },
  detail: (name, context, locale) => {
    const state = context?.capabilityAudience;
    if (state?.status !== 'loaded') return undefined;
    const sets = state.data.capabilities.find((c) => c.name === name)?.grantedBy ?? [];
    return sets.length > 0 ? tFormat('engine.form.capabilityGrantedBy', locale, { sets: sets.join(', ') }) : undefined;
  },
  catalog: (context) =>
    context?.capabilityAudience
      ? mapLoaded(context.capabilityAudience, (audience) =>
          audience.capabilities.map((c) => ({ name: c.name, label: c.label })),
        )
      : undefined,
  addLabelKey: 'engine.form.addCapabilityPlain',
  addPlaceholderKey: 'engine.form.addCapability',
  allAddedKey: 'engine.form.allCapabilitiesAdded',
  footer: (selected, context, locale) => (
    <CapabilityAudienceFooter selected={selected} context={context} locale={locale} />
  ),
};

function RefMultiCapabilityWidget(props: WidgetProps) {
  const { context } = props;
  // The host hands down a loader, not a catalog: read it here, once the row is
  // on screen. A catalog the host already holds wins.
  const read = usePickerLoad<CapabilityAudience>(
    context?.capabilityAudience ? null : context?.loadCapabilityAudience ?? null,
  );
  const effective = React.useMemo<WidgetContext | undefined>(
    () =>
      context?.capabilityAudience || !context?.loadCapabilityAudience
        ? context
        : { ...context, capabilityAudience: read },
    [context, read],
  );
  return <RefMultiWidget {...props} context={effective} registry={CAPABILITY_REGISTRY} />;
}

/* -------------------------------------------------------------------------- */
/* object-selector — multi-select object picker                               */
/* -------------------------------------------------------------------------- */

function ObjectSelectorWidget({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
  context,
  fieldSpec,
}: WidgetProps) {
  const locale = useMetadataLocale();
  const objectsState = context?.objectNames ?? NOT_ASKED;
  const multiple = fieldSpec?.multiple ?? false;
  
  // Parse value: string[], string (comma-separated), or empty
  const selectedValues = React.useMemo(() => {
    if (!value) return [];
    if (Array.isArray(value)) return value.map(String);
    return String(value).split(',').map(s => s.trim()).filter(Boolean);
  }, [value]);

  const handleToggle = (objName: string) => {
    if (readOnly) return;
    
    if (!multiple) {
      onChange(objName);
      return;
    }

    const newSelection = selectedValues.includes(objName)
      ? selectedValues.filter(v => v !== objName)
      : [...selectedValues, objName];
    
    onChange(newSelection);
  };

  const handleRemove = (objName: string) => {
    if (readOnly) return;
    const newSelection = selectedValues.filter(v => v !== objName);
    onChange(multiple ? newSelection : '');
  };

  /* The freeform entry the FAILURE arm below renders in place of the picker
     (objectui#9931). Declared with the other hooks so it is unconditional —
     the arms below return early. It writes the SAME value shape the picker
     writes (an array when `multiple`, a bare name otherwise), so a name typed
     while the catalog is unknown round-trips exactly like a picked one. */
  const [draft, setDraft] = React.useState('');
  const commitDraft = (raw: string) => {
    const name = raw.trim();
    setDraft('');
    if (readOnly || !name) return;
    if (!multiple) {
      onChange(name);
      return;
    }
    if (!selectedValues.includes(name)) onChange([...selectedValues, name]);
  };

  if (isLoading(objectsState)) {
    return <Input {...controlNaming({ id, ariaLabelledBy, required })} value={t('engine.form.loadingObjects', locale)} readOnly disabled />;
  }

  // The object list FAILED to load (objectui#5170). The picker below would
  // otherwise render as a completed, empty dropdown — indistinguishable from an
  // install that genuinely has no objects. Already-selected values stay visible
  // and removable; only the "add" picker is replaced.
  /* Whatever is already selected, kept visible and removable in EVERY arm —
     the shape objectui#5227 landed for `field-selector`: a failed catalog must
     not also block authoring. */
  const selectedChips = selectedValues.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {selectedValues.map(obj => (
        <div
          key={obj}
          className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-1 text-sm"
        >
          <span>{obj}</span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => handleRemove(obj)}
              className="text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );

  // objectui#9931 — until this card the arm rendered chips plus the banner and
  // NOTHING labelable, so the host's `<label for>` dangled and the field had no
  // accessible name (in the card layout too, where the visible label is right
  // there). The chips answer "see and remove"; the freeform box is the arm's
  // primary control — the only way left to ADD a value — and it carries the
  // host naming. The in-file shape is `string-tags`: chips beside one entry box
  // that takes {@link controlNaming}. ⛔ Never the picker itself, disabled: see
  // the comment above.
  if (objectsState.status === 'error') {
    return (
      <div className="space-y-2">
        {selectedChips}
        <PickerLoadFailure message={objectsState.message} testId="object-selector-load-failed" />
        <Input
          {...controlNaming({ id, ariaLabelledBy, required })}
          data-testid="object-selector-freeform"
          value={draft}
          disabled={readOnly}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitDraft(draft);
            }
          }}
          onBlur={() => commitDraft(draft)}
        />
      </div>
    );
  }

  const names = offeredOptions(objectsState, NO_OBJECT_NAMES);

  return (
    <div className="space-y-2">
      {/* Selected items */}
      {selectedChips}

      {/* Object picker */}
      <Select
        value=""
        onValueChange={handleToggle}
        disabled={readOnly || names.length === 0}
      >
        <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })}>
          <SelectValue placeholder={multiple ? t('engine.form.addObjects', locale) : t('engine.form.selectObject', locale)} />
        </SelectTrigger>
        <SelectContent>
          {names.map(name => (
            <SelectItem key={name} value={name} disabled={!multiple && selectedValues.includes(name)}>
              {name}
              {selectedValues.includes(name) && ' ✓'}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* field-selector — smart field picker (depends on selected object)          */
/* -------------------------------------------------------------------------- */

/** One entry of the `field-selector` catalog, read off the served object document. */
interface FieldSelectorOption {
  name: string;
  label: string;
  type: string;
}

/** Stable identity for the non-`loaded` arms, so no consumer re-renders on a fresh `[]`. */
const EMPTY_FIELD_SELECTOR_OPTIONS: FieldSelectorOption[] = [];

/**
 * Fetch the bound object's field catalog for {@link FieldSelectorWidget}.
 *
 * The catalog is read off the object document the server mounts at
 * `GET /api/v1/meta/object/:name`, through the console's {@link MetadataClient}
 * (`useMetadataClient`) and {@link readFields} — the read `useObjectFields`
 * makes for the other field pickers in this directory. One route serves an object's fields; this
 * widget asks it rather than a path of its own that no server mounts.
 *
 * It reads the draft-overlaid object (`?preview=draft`) for the reason
 * `useObjectFields` does: every host of this widget is an authoring surface,
 * and an object's fields are picked before its first publish.
 *
 * Three answers, kept apart:
 *  - a refused or failed read THROWS (the client's own error, carrying the
 *    server's message), which {@link usePickerLoad} turns into the `error` arm;
 *  - no object of that name (the client's `null` on 404) answers `null`, which
 *    the widget renders as a failure naming the missing object — never as a
 *    list with no fields;
 *  - a served object answers its fields, possibly none.
 *
 * The console client's transport carries the stored bearer token beside the
 * session cookie (`metadataClientFactory.ts`), so a session held by its token
 * alone is read as itself.
 */
async function fetchFieldSelectorOptions(
  client: MetadataClient,
  objectName: string,
): Promise<FieldSelectorOption[] | null> {
  const obj = await client.withPreviewDrafts(true).get<Record<string, unknown>>('object', objectName);
  if (!obj) return null;
  return readFields(obj.fields).entries.map((e) => ({
    name: e.name,
    label: typeof e.def.label === 'string' && e.def.label ? e.def.label : e.name,
    type: typeof e.def.type === 'string' ? e.def.type : 'text',
  }));
}

function FieldSelectorWidget({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
  fieldSpec,
  formData,
}: WidgetProps) {
  const locale = useMetadataLocale();

  // Resolve dependency: fieldSpec.dependsOn or fieldSpec.reference or 'objectName'
  const dependsOnRaw = fieldSpec?.dependsOn || fieldSpec?.reference || 'objectName';
  const dependsOnField = Array.isArray(dependsOnRaw) ? dependsOnRaw[0] : dependsOnRaw;
  const objectName = formData?.[dependsOnField] as string | undefined;

  // Four structurally distinct arms, one per `LoadState` — the shape this
  // directory landed for the other pickers (objectui#5170) and for the
  // References panel before them (objectui#5110). `null` while no object is
  // bound is the `idle` arm: a question never asked is not a failure.
  //
  // The load keys on the object name alone: the client is read through a ref
  // when the load runs, because a re-minted client is the same transport, not
  // a new question (ui/AGENTS.md #10 — no correctness rests on its identity).
  const client = useMetadataClient();
  const clientRef = React.useRef(client);
  React.useLayoutEffect(() => {
    clientRef.current = client;
  }, [client]);
  const loadFields = React.useMemo(
    () => (objectName ? () => fetchFieldSelectorOptions(clientRef.current, objectName) : null),
    [objectName],
  );
  const fieldsState = usePickerLoad<FieldSelectorOption[] | null>(loadFields);
  const fields = loadedData(fieldsState, EMPTY_FIELD_SELECTOR_OPTIONS) ?? EMPTY_FIELD_SELECTOR_OPTIONS;
  // A completed read that found no such object is a failure to show, in the
  // designer's language, not an empty catalog.
  const objectMissing = fieldsState.status === 'loaded' && fieldsState.data === null;
  const loadError = objectMissing ? t('engine.form.objectNotFound', locale) : loadErrorOf(fieldsState);

  const multiple = fieldSpec?.multiple ?? false;

  // Parse value
  const selectedValues = React.useMemo(() => {
    if (!value) return [];
    if (Array.isArray(value)) return value.map(String);
    return String(value).split(',').map(s => s.trim()).filter(Boolean);
  }, [value]);

  const handleToggle = (fieldName: string) => {
    if (readOnly) return;

    if (!multiple) {
      onChange(fieldName);
      return;
    }

    const newSelection = selectedValues.includes(fieldName)
      ? selectedValues.filter(v => v !== fieldName)
      : [...selectedValues, fieldName];

    onChange(newSelection);
  };

  const handleRemove = (fieldName: string) => {
    if (readOnly) return;
    const newSelection = selectedValues.filter(v => v !== fieldName);
    onChange(multiple ? newSelection : '');
  };

  /* The freeform entry the FAILURE arm below renders in place of the picker
     (objectui#9931), in the same shape {@link ObjectSelectorWidget} uses.
     Declared with the other hooks so it is unconditional — the arms below
     return early. */
  const [draft, setDraft] = React.useState('');
  const commitDraft = (raw: string) => {
    const name = raw.trim();
    setDraft('');
    if (readOnly || !name) return;
    if (!multiple) {
      onChange(name);
      return;
    }
    if (!selectedValues.includes(name)) onChange([...selectedValues, name]);
  };

  if (!objectName) {
    return <Input {...controlNaming({ id, ariaLabelledBy, required })} value={t('engine.form.selectObjectFirst', locale)} readOnly disabled />;
  }

  if (isLoading(fieldsState)) {
    return <Input {...controlNaming({ id, ariaLabelledBy, required })} value={t('engine.form.loadingFields', locale)} readOnly disabled />;
  }

  /* Whatever is already stored, kept visible and removable in EVERY completed
     arm — a failed catalog must not also block authoring. */
  const selectedChips = selectedValues.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {selectedValues.map(field => {
        const fieldMeta = fields.find(f => f.name === field);
        return (
          <div
            key={field}
            className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-1 text-sm"
          >
            <span>{fieldMeta?.label || field}</span>
            <code className="text-xs text-muted-foreground">{fieldMeta?.type}</code>
            {!readOnly && (
              <button
                type="button"
                onClick={() => handleRemove(field)}
                className="text-muted-foreground hover:text-foreground"
              >
                ×
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  // The catalog FAILED to load — not the same fact as "this object has no
  // fields". The picker below is REPLACED rather than decorated (the shape
  // `field-ref` uses): with no options it could only render as a dead,
  // disabled dropdown next to a banner saying the options are unknown, which
  // is the very conflation this arm exists to end.
  //
  // objectui#9931 — replacing the picker left this arm with no labelable
  // element at all, so the host's `<label for>` dangled and the field lost its
  // accessible name. The replacement stands; what is added is the one control
  // the `'control'` declaration requires in EVERY branch — a freeform entry
  // that carries {@link controlNaming} and is the arm's only way to add a
  // field name while the catalog is unknown. ⛔ Still not the dropdown: the
  // paragraph above is why.
  if (loadError) {
    return (
      <div className="space-y-2">
        {selectedChips}
        <PickerLoadFailure message={loadError} testId="field-selector-load-failed" />
        <Input
          {...controlNaming({ id, ariaLabelledBy, required })}
          data-testid="field-selector-freeform"
          value={draft}
          disabled={readOnly}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitDraft(draft);
            }
          }}
          onBlur={() => commitDraft(draft)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Selected fields */}
      {selectedChips}

      {/* Field picker. `fields.length === 0` here means a load that COMPLETED
          and found nothing — the disabled trigger is that measurement, and it
          is now reachable only from the `loaded` arm. */}
      <Select
        value=""
        onValueChange={handleToggle}
        disabled={readOnly || fields.length === 0}
      >
        <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })}>
          <SelectValue placeholder={multiple ? t('engine.form.addFields', locale) : t('engine.form.selectField', locale)} />
        </SelectTrigger>
        <SelectContent>
          {fields.map(f => (
            <SelectItem key={f.name} value={f.name} disabled={!multiple && selectedValues.includes(f.name)}>
              <div className="flex items-center gap-2">
                <span>{f.label || f.name}</span>
                <code className="text-xs text-muted-foreground">{f.type}</code>
                {selectedValues.includes(f.name) && ' ✓'}
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* master-detail — inline row editor for array-of-object fields               */
/* -------------------------------------------------------------------------- */

function MasterDetailWidget({
  schema,
  value,
  onChange,
  readOnly,
  context,
  ariaLabelledBy,
}: WidgetProps) {
  const locale = useMetadataLocale();
  // Unwrap anyOf/oneOf: pick the first array-of-object branch.
  let resolved = schema as Record<string, any> | undefined;
  if (resolved?.anyOf || resolved?.oneOf) {
    const branches = (resolved.anyOf ?? resolved.oneOf) as any[];
    const objBranch = branches.find(
      (b) => b?.type === 'array' && b?.items?.type === 'object',
    );
    if (objBranch) resolved = { ...resolved, ...objBranch };
  }
  const items = (resolved?.items ?? {}) as Record<string, any>;
  const itemProps = (items.properties ?? {}) as Record<string, any>;
  const required = new Set<string>(
    Array.isArray(items.required) ? items.required : [],
  );
  const rows = Array.isArray(value) ? (value as any[]) : [];
  const cols = Object.keys(itemProps);

  if (cols.length === 0) {
    // Falls back to JSON if the array items aren't a typed object.
    return (
      <div
        role="group"
        aria-labelledby={ariaLabelledBy}
        className="rounded border border-dashed border-amber-500/40 bg-amber-500/5 p-2 text-xs text-amber-700 dark:text-amber-300"
      >
        {t('engine.form.masterDetailSchemaError', locale)}
      </div>
    );
  }

  function updateRow(idx: number, patch: Record<string, unknown>) {
    const next = rows.slice();
    next[idx] = { ...(next[idx] ?? {}), ...patch };
    onChange(next);
  }
  function addRow() {
    onChange([...rows, {}]);
  }
  function removeRow(idx: number) {
    const next = rows.slice();
    next.splice(idx, 1);
    onChange(next);
  }

  return (
    // A table of per-cell inputs plus row actions — a composite, so the host's
    // visible label names this container by IDREF (objectui#4871). Same shape
    // and same reason as `grid`'s `labelling: 'group'` in packages/fields
    // (objectui#4857): no `<label for>` can reach a table.
    <div className="space-y-2" role="group" aria-labelledby={ariaLabelledBy}>
      <div className="overflow-x-auto rounded border border-border/40">
        <table className="w-full text-sm">
          <thead className="bg-muted/40">
            <tr>
              {cols.map((c) => (
                <th
                  key={c}
                  className="px-2 py-1.5 text-start text-xs font-medium text-muted-foreground"
                >
                  {/* objectui#8218 — a bare `?? c` printed the raw JSON Schema
                      key ("actionUrl", "actionType") as if it were a column
                      name, in every locale: the item property schemas the spec
                      derives carry `description` but no `title`, so this arm is
                      the one that always runs for `dashboard.header.actions[]`.
                      Humanising it is the same convention this tree already
                      applies everywhere else a title is absent
                      (`json-schema-to-fields.ts`: `prop.title || humanizeKey`;
                      `SchemaForm`'s `prettify` for section labels), NOT a
                      lenient contract fallback — `title` is an OPTIONAL
                      annotation, so its absence is not off-spec metadata and
                      the renderer has to choose something. The real fix for the
                      LOCALIZED column name is upstream and tracked there; see
                      the PR body. */}
                  {translateSortRowColumn(c, itemProps.direction?.enum, locale)
                    ?? (itemProps[c]?.title as string) ?? humanizeKey(c)}
                  {required.has(c) && (
                    <span className="text-destructive ms-0.5">*</span>
                  )}
                </th>
              ))}
              {!readOnly && <th className="w-8" />}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={cols.length + (readOnly ? 0 : 1)}
                  className="px-2 py-3 text-center text-xs text-muted-foreground"
                >
                  {t('engine.form.noRows', locale)}
                </td>
              </tr>
            )}
            {rows.map((row, idx) => (
              <tr key={idx} className="border-t border-border/30">
                {cols.map((c) => (
                  <td key={c} className="p-1">
                    <RowCell
                      column={c}
                      schema={itemProps[c]}
                      value={(row ?? {})[c]}
                      readOnly={readOnly}
                      context={context}
                      onChange={(v) => updateRow(idx, { [c]: v })}
                    />
                  </td>
                ))}
                {!readOnly && (
                  <td className="p-1 text-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeRow(idx)}
                      className="h-7 w-7 p-0"
                      aria-label={t('engine.form.removeRow', locale)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* objectstack#40208 — a read-only table offers no row write: the rows
          stay readable, and no control promises an add or a removal the save
          would never send (a package-owned list, a read-only package). */}
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={addRow}>
          <Plus className="h-3.5 w-3.5 me-1" /> {t('engine.form.addRow', locale)}
        </Button>
      )}
    </div>
  );
}

function RowCell({
  column,
  schema,
  value,
  readOnly,
  context,
  onChange,
}: {
  /** The row's key this cell writes, by which an enum value finds its name. */
  column: string;
  schema: Record<string, any>;
  value: unknown;
  readOnly?: boolean;
  context?: WidgetContext;
  onChange: (v: unknown) => void;
}) {
  const locale = useMetadataLocale();
  // ref:object hint inside a row cell
  if (schema?.widget === 'ref:object') {
    return (
      <RefObjectWidget
        schema={schema}
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        context={context}
      />
    );
  }
  // ref:component hint inside a row cell (page variable `source` picker)
  if (schema?.widget === 'ref:component') {
    return (
      <RefComponentWidget
        schema={schema}
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        context={context}
      />
    );
  }
  // enum → dropdown
  const enumVals = schema?.enum as unknown[] | undefined;
  if (Array.isArray(enumVals) && enumVals.length > 0) {
    return (
      <Select
        value={value == null ? '' : String(value)}
        onValueChange={(v) => onChange(v || undefined)}
        disabled={readOnly}
      >
        {/* One line: Chinese breaks between any two characters, and the table
            would squeeze the column to the first one. */}
        <SelectTrigger className="h-8 text-xs [&>span]:whitespace-nowrap">
          <SelectValue placeholder="—" />
        </SelectTrigger>
        <SelectContent>
          {enumVals.map((o) => (
            <SelectItem key={String(o)} value={String(o)}>
              {translateEnumOption(column, String(o), locale, enumVals)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  // boolean → checkbox-ish
  if (schema?.type === 'boolean') {
    return (
      <input
        type="checkbox"
        checked={!!value}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4"
      />
    );
  }
  // number — same treatment as `SchemaForm`'s own numeric face (objectui#8218):
  // the schema's `default` greys in as a placeholder so an empty box reads
  // "using the default" rather than "unknown", and `minimum`/`maximum`/
  // `multipleOf` reach the control instead of being dropped on the floor. Kept
  // in step with that branch deliberately — these are the two numeric inputs
  // the property panel renders, and a bound honoured in one and ignored in the
  // other is worse than neither.
  if (schema?.type === 'number' || schema?.type === 'integer') {
    const num = (key: string): number | undefined => {
      const raw = (schema as Record<string, unknown> | undefined)?.[key];
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
    };
    const defaultValue = num('default');
    return (
      <Input
        type="number"
        value={value == null ? '' : String(value)}
        placeholder={defaultValue == null ? undefined : String(defaultValue)}
        min={num('minimum')}
        max={num('maximum')}
        step={num('multipleOf')}
        disabled={readOnly}
        onChange={(e) => {
          const n = e.target.valueAsNumber;
          onChange(Number.isFinite(n) ? n : undefined);
        }}
        className="h-8 text-xs"
      />
    );
  }
  // default: text
  return (
    <Input
      value={value == null ? '' : String(value)}
      disabled={readOnly}
      onChange={(e) => onChange(e.target.value || undefined)}
      className="h-8 text-xs"
    />
  );
}

/* -------------------------------------------------------------------------- */
/* string-tags — chip input for string[] (e.g. searchableFields)              */
/* -------------------------------------------------------------------------- */

function StringTagsWidget({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
  schema,
}: WidgetProps) {
  const locale = useMetadataLocale();
  const tags = Array.isArray(value) ? (value as unknown[]) : [];
  const [draft, setDraft] = React.useState('');
  // A list of numbers (a connector's retried status codes) takes numbers; text
  // that is no number is written as typed, so the refusal can name it.
  const numeric = ['number', 'integer'].includes((schema as { items?: { type?: string } } | undefined)?.items?.type ?? '');
  const entry = (raw: string): unknown => (numeric && Number.isFinite(Number(raw)) ? Number(raw) : raw);

  function add(raw: string) {
    const parts = raw
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const next = [...tags];
    for (const p of parts.map(entry)) if (!next.includes(p)) next.push(p);
    onChange(next);
    setDraft('');
  }
  function remove(idx: number) {
    const next = tags.slice();
    next.splice(idx, 1);
    onChange(next);
  }

  return (
    <div className="rounded border border-input bg-background p-1.5">
      <div className="flex flex-wrap items-center gap-1">
        {tags.map((t, i) => (
          <span
            key={i}
            className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs"
          >
            <span className="font-mono">{String(t)}</span>
            {!readOnly && (
              <button
                type="button"
                aria-label={tFormat('engine.form.removeNamed', locale, { name: String(t) })}
                onClick={() => remove(i)}
                className="text-muted-foreground hover:text-destructive"
              >
                ×
              </button>
            )}
          </span>
        ))}
        <input
          {...controlNaming({ id, ariaLabelledBy, required })}
          type="text"
          value={draft}
          disabled={readOnly}
          placeholder={tags.length === 0 ? t('engine.form.tagsPlaceholder', locale) : ''}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && tags.length > 0) {
              remove(tags.length - 1);
            }
          }}
          onBlur={() => draft && add(draft)}
          className="min-w-[8rem] flex-1 bg-transparent text-sm outline-none"
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* related-list-entries — chip input for an object's `relatedLists`           */
/* -------------------------------------------------------------------------- */

/**
 * The name an object's `relatedLists` entry places: the bare string, or the
 * object form's `list` (objectstack#35897 / #35899). The spec's own reader is
 * `relatedListEntryName`; this one also answers a half-typed draft value.
 */
function relatedListEntryChipName(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && typeof (entry as { list?: unknown }).list === 'string') {
    return (entry as { list: string }).list;
  }
  return undefined;
}

/**
 * `relatedLists` on the generic object form (objectstack#35923 review M1):
 * the `string-tags` face, over a list whose entries are a bare name OR the
 * object form `{ list, label?, columns? }`. `string-tags` casts its value to
 * `string[]` and renders each element as a React child, so an object entry
 * (which Studio's record-page tabs editor writes as soon as a title or
 * columns are set) broke the form. Here every entry keeps its stored form:
 * add appends a bare name, remove drops one entry, and an object entry's
 * chip shows its title and columns beside the name. Those are edited in
 * Studio's object settings (Record page tabs), which reads the relationships.
 */
function RelatedListEntriesWidget(props: WidgetProps) {
  // objectstack#37143 — the same block edits a context pack's `related`
  // (`{ object, field?, fields? }` entries, ADR-0160 D1). Told apart by the
  // entry schema it is handed, never by the type's name; the pack's root is
  // the row its `dependsOn` names (`object`).
  const { schema, fieldSpec, formData } = props;
  if (isContextPackEntrySchema(schema)) {
    const dep = (Array.isArray(fieldSpec?.dependsOn) ? fieldSpec!.dependsOn![0] : fieldSpec?.dependsOn) || 'object';
    const rootValue = formData?.[dep];
    return (
      <ContextPackRelatedEntries
        naming={controlNaming(props)}
        schema={schema}
        root={typeof rootValue === 'string' && rootValue ? rootValue : undefined}
        value={props.value}
        onChange={props.onChange}
        readOnly={props.readOnly}
      />
    );
  }
  return <RelatedListNameEntries {...props} />;
}

/**
 * The object form's `relatedLists` face: names and `{ list, … }` entries as chips.
 * The bare `'*'` entry (objectstack#41411, the remaining lists) is named in
 * words beside its `*` (objectstack#41620), from the shared locale packs so
 * every shipped locale reads it, as Studio's Record page tabs row does.
 */
function RelatedListNameEntries({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
}: WidgetProps) {
  const locale = useMetadataLocale();
  const { t: tr } = useObjectTranslation();
  const entries = Array.isArray(value) ? (value as unknown[]) : [];
  const [draft, setDraft] = React.useState('');
  const names = entries.map(relatedListEntryChipName);
  const remainderWords = tr('designer.relatedListsRemainder');

  function add(raw: string) {
    const parts = raw
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const next = [...entries];
    for (const p of parts) if (!names.includes(p) && !next.includes(p)) next.push(p);
    onChange(next);
    setDraft('');
  }
  function remove(idx: number) {
    const next = entries.slice();
    next.splice(idx, 1);
    onChange(next.length > 0 ? next : undefined);
  }

  return (
    <div className="rounded border border-input bg-background p-1.5">
      <div className="flex flex-wrap items-center gap-1">
        {entries.map((entry, i) => {
          const name = names[i] ?? '?';
          const details = entry && typeof entry === 'object' ? (entry as { label?: unknown; columns?: unknown }) : undefined;
          const label = typeof details?.label === 'string' ? details.label : undefined;
          const columns = Array.isArray(details?.columns) ? details.columns.filter((c): c is string => typeof c === 'string') : [];
          const remainder = isRelatedListsRemainder(entry);
          return (
            <span
              key={i}
              data-testid={`related-list-entry-${name}`}
              className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs"
            >
              {remainder && <span>{remainderWords}</span>}
              <span className={remainder ? 'font-mono text-muted-foreground' : 'font-mono'}>{name}</span>
              {label && <span>{label}</span>}
              {columns.length > 0 && <span className="font-mono text-[10px] text-muted-foreground">[{columns.join(', ')}]</span>}
              {!readOnly && (
                <button
                  type="button"
                  aria-label={tFormat('engine.form.removeNamed', locale, { name: remainder ? remainderWords : name })}
                  onClick={() => remove(i)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  ×
                </button>
              )}
            </span>
          );
        })}
        <input
          {...controlNaming({ id, ariaLabelledBy, required })}
          type="text"
          value={draft}
          disabled={readOnly}
          placeholder={entries.length === 0 ? t('engine.form.tagsPlaceholder', locale) : ''}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && entries.length > 0) {
              remove(entries.length - 1);
            }
          }}
          onBlur={() => draft && add(draft)}
          className="min-w-[8rem] flex-1 bg-transparent text-sm outline-none"
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* multiselect — pick from a fixed option set (array of enum)                 */
/* -------------------------------------------------------------------------- */

/** "grid" → "Grid", "start_date" → "Start Date". */
function humanizeOption(v: string): string {
  return v
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * The chip name of one value of a bare `array<enum>` (no `fieldSpec.options`).
 *
 * An enum made only of view types (`appearance.allowedVisualizations`) reads
 * the view-type select's own words (objectstack#30358), so a zh-CN console
 * shows 表格 / 列表, 看板, … in both controls. en-US keeps the humanised names
 * the chips have always had (Grid, not the select's "Table / List"): the card
 * asked for en to stay as it was. Any other enum is humanised in every locale.
 */
function enumOptionLabel(value: string, values: readonly string[], locale: string): string {
  if (locale !== 'en-US' && values.every(isKnownViewType)) return viewTypeLabel(value, locale);
  return humanizeOption(value);
}

/**
 * Toggleable option set for `array<enum>` fields (e.g.
 * `appearance.allowedVisualizations`). Options come from the JSON Schema's
 * `items.enum` (or `fieldSpec.options`); the value is the selected subset
 * as a `string[]`, preserving the enum's declared order. Replaces the
 * free-text tag input the generic array renderer fell back to — the author
 * picks from the real allowed values instead of typing (and mistyping) them.
 */
function MultiSelectWidget({ value, onChange, readOnly, schema, fieldSpec, formData, ariaLabelledBy }: WidgetProps) {
  const hostScope = usePredicateScope();
  const locale = useMetadataLocale();
  // Prefer explicit form options; else the JSON Schema enum on the items.
  //
  // ⚠️ RAW — every per-option `visibleWhen` is carried through untouched
  // (objectui#6247). This list answers the two questions that must NOT depend
  // on a predicate: whether this widget renders at all (the degradation branch
  // below) and what ORDER a selection is stored in (`toggle`). Only
  // `renderedOptions` is filtered.
  const options: Array<{ label: string; value: string; visibleWhen?: VisibilityPredicate }> =
    React.useMemo(() => {
      if (Array.isArray(fieldSpec?.options) && fieldSpec!.options!.length) {
        return fieldSpec!.options!.map((o) => ({ label: o.label, value: o.value, visibleWhen: o.visibleWhen }));
      }
      const enumVals: unknown =
        schema?.items?.enum ?? schema?.enum ?? [];
      const values = (Array.isArray(enumVals) ? enumVals : [])
        .filter((v): v is string => typeof v === 'string');
      return values.map((v) => ({ label: enumOptionLabel(v, values, locale), value: v }));
    }, [fieldSpec, schema, locale]);

  // The CONTENT half: what the author is offered right now.
  const renderedOptions = React.useMemo(
    () => visibleOptions(options, buildPredicateCtx(formData, hostScope)),
    [options, formData, hostScope],
  );

  const selected = React.useMemo(
    () => (Array.isArray(value) ? (value as unknown[]).filter((v): v is string => typeof v === 'string') : []),
    [value],
  );

  function toggle(opt: string) {
    if (readOnly) return;
    // Keep selection ordered by the option list so behaviour is stable
    // (e.g. allowedVisualizations[0] = the default/initial visualization).
    const set = new Set(selected);
    if (set.has(opt)) set.delete(opt);
    else set.add(opt);
    // ⚠️ RAW list, not the rendered one (objectui#6247, Fork C → C1: no
    // pruning). Ordering against the filtered list would DROP any already-
    // selected value whose option is currently hidden — pruning authored
    // metadata through the back door, on the next unrelated click, with no
    // author action that says "remove this". A hidden-but-selected value
    // survives; it is simply not offered again.
    const next = options.map((o) => o.value).filter((v) => set.has(v));
    onChange(next.length ? next : undefined);
  }

  // ⚠️ RAW length (objectui#6247, Fork B → B1). Testing the FILTERED length
  // here would make "withdraw every option" degrade to the free-text tag
  // editor — the opposite of the narrowing the author wrote, and a change of
  // naming channel that objectui#4871 removed from this file. A field whose
  // options are all withdrawn stays this widget and renders an empty group.
  if (options.length === 0) {
    // No known option set — degrade to the comma-tag editor so the field
    // is still editable rather than rendering an empty box.
    //
    // The degradation stays INSIDE this widget's named group rather than
    // handing the tag editor the host id: the declaration
    // (`multiselect: 'group'`) is read by the host BEFORE the option list is
    // known, so a fallback that changed naming channel would be exactly the
    // runtime self-selection objectui#4871 removed from `color-picker`. The
    // group is named; the tag input inside it is a sub-control.
    return (
      <div role="group" aria-labelledby={ariaLabelledBy}>
        <StringTagsWidget value={value} onChange={onChange} readOnly={readOnly} schema={schema} fieldSpec={fieldSpec} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={ariaLabelledBy}>
      {renderedOptions.map((o) => {
        const on = selected.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            role="checkbox"
            aria-checked={on}
            disabled={readOnly}
            onClick={() => toggle(o.value)}
            className={
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ' +
              (on
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-input bg-background text-muted-foreground hover:text-foreground hover:bg-muted') +
              (readOnly ? ' opacity-60 cursor-not-allowed' : '')
            }
          >
            <span
              aria-hidden
              className={
                'flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-[9px] leading-none ' +
                (on ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40')
              }
            >
              {on ? '✓' : ''}
            </span>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}


/* -------------------------------------------------------------------------- */
/* field-ref / field-multi — pick object field(s) from the bound object       */
/* -------------------------------------------------------------------------- */

const NO_FIELD = '__none__';

/**
 * Single object-field picker. Used for View config props that reference one
 * field by name (titleField, groupByField, startDateField, colorField,
 * xAxisField, …). Field list comes from `context.objectFields`; a value not
 * present in the catalog is still shown so stale/custom values survive.
 */
function FieldRefWidget({ id, ariaLabelledBy, required, value, onChange, readOnly, context, fieldSpec }: WidgetProps) {
  const locale = useMetadataLocale();
  const fieldsState = context?.objectFields ?? NOT_ASKED;
  const current = value == null ? '' : String(value);
  // Four structurally distinct arms, one per `LoadState` (objectui#5170), so a
  // fault can never be read as a measurement. Note what the empty placeholder
  // below claims: "No object bound" — on a failed load an object IS bound, so
  // that sentence names a cause that is not the real one, which is why the
  // failure arm replaces the picker rather than decorating it (the shape #5110
  // landed for the References panel).
  //
  // objectui#9931 — the failure arm is a branch this widget can render, so the
  // `'control'` declaration in {@link WIDGET_LABELLING} governs it like every
  // other: the host's `<label for>` must land on a labelable element here too.
  // `PickerLoadFailure` is a `div[role="status"]`, which no `for` can address,
  // so the banner is rendered BESIDE a freeform box that carries the naming and
  // keeps the stored field name visible and editable. That is the shape
  // `ref:object` already uses on this same arm, and the one
  // {@link PickerLoadFailure}'s own contract states for every picker — "keeps
  // whatever control lets the author see and edit the value already stored,
  // because a failed catalog must not also block authoring". ⛔ NOT the picker
  // itself: rendering a dead, option-less dropdown is the conflation this arm
  // exists to end.
  if (fieldsState.status === 'error') {
    return (
      <div className="space-y-1.5">
        <PickerLoadFailure message={fieldsState.message} testId="field-ref-load-failed" />
        <Input
          {...controlNaming({ id, ariaLabelledBy, required })}
          value={current}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }
  // Same in-file precedent as `ref:object` / `object-selector`: an unanswered
  // question renders as "asking", never as an answer of none.
  if (isLoading(fieldsState)) {
    return <Input {...controlNaming({ id, ariaLabelledBy, required })} value={t('engine.form.loadingOptions', locale)} readOnly disabled />;
  }
  const catalog = offeredOptions(fieldsState, NO_OBJECT_FIELDS);
  // objectstack#41517 — a row that declares `acceptedFieldTypes` offers only
  // the fields of those types. The stored value is never filtered away: one of
  // another type stays shown, marked, like one the object lacks. A column the
  // platform injects and hides (`__search`) is not offered either, by the same
  // predicate `field-multi` applies to its add picker.
  const accepted = acceptedFieldTypesOf(fieldSpec);
  const fields = catalog.filter(
    (f) => fieldTypeAccepted(accepted, f) && !isStudioHiddenSystemField({ system: f.system, hidden: f.hidden }),
  );
  const stored = current ? catalog.find((f) => f.name === current) : undefined;
  const inCatalog = !current || !!stored;
  // A stored field the catalog has but the picker does not offer (another
  // type, or a hidden platform column) keeps an item of its own, so the
  // trigger names it instead of rendering blank.
  const storedNotOffered = !!stored && !fields.some((f) => f.name === stored.name);
  const storedRefused = !!stored && !fieldTypeAccepted(accepted, stored);
  return (
    <Select
      value={current || NO_FIELD}
      onValueChange={(v) => onChange(v === NO_FIELD ? '' : v)}
      disabled={readOnly}
    >
      <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })}>
        <SelectValue
          placeholder={
            fields.length
              ? t('engine.form.selectField', locale)
              : catalog.length
                ? t('engine.form.noAcceptedField', locale)
                : t('engine.form.noObjectBound', locale)
          }
        />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_FIELD}>
          <span className="text-muted-foreground">{t('engine.form.none', locale)}</span>
        </SelectItem>
        {!inCatalog && current && (
          <SelectItem value={current}>
            <span className="font-mono">{current}</span>
            <span className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{t('engine.form.notInObject', locale)}</span>
          </SelectItem>
        )}
        {storedNotOffered && stored && (
          <SelectItem value={current} data-testid={storedRefused ? 'field-ref-type-not-accepted' : 'field-ref-stored-not-offered'}>
            <span className="flex items-center gap-2">
              <span>{stored.label || stored.name}</span>
              <code className="text-xs text-muted-foreground">{stored.name}</code>
              {storedRefused && (
                <span className="text-xs text-muted-foreground">{t('engine.form.fieldTypeNotAccepted', locale)}</span>
              )}
            </span>
          </SelectItem>
        )}
        {fields.map((f) => (
          <SelectItem key={f.name} value={f.name}>
            <span className="flex items-center gap-2">
              <span>{f.label || f.name}</span>
              <code className="text-xs text-muted-foreground">{f.name}</code>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Resolve a stored `sourceView` value against a source object's view catalog,
 * mirroring the runtime resolver (InterfaceListPage.resolveSourceView): a value
 * resolves if it's an exact view name, a bare name matching a view's
 * `<object>.<name>` suffix, or the special `default`/`list` (→ object default
 * view). `showStored` is true when the stored value needs a synthesized option
 * (i.e. it isn't already an exact catalog entry). Exported for unit tests.
 */
export function resolveStoredViewRef(
  views: Array<{ name: string; label?: string }>,
  current: string,
): { exact?: { name: string; label?: string }; suffixMatch?: { name: string; label?: string }; isSpecial: boolean; resolves: boolean; showStored: boolean } {
  const exact = current ? views.find((v) => v.name === current) : undefined;
  const suffixMatch = current && !exact ? views.find((v) => v.name.endsWith(`.${current}`)) : undefined;
  const isSpecial = current === 'default' || current === 'list';
  return { exact, suffixMatch, isSpecial, resolves: !!exact || !!suffixMatch || isSpecial, showStored: !!current && !exact };
}

/**
 * Single view picker for `interfaceConfig.sourceView`. Views come from
 * `context.objectViews` (the source object's views, loaded from the object
 * named by the sibling `source` field). A value not present in the catalog is
 * still shown so stale/custom names survive; clearing to "None" omits the
 * field, which the protocol treats as the object's default view. Replaces the
 * free-text input where an author could type a non-existent view name.
 */
function ViewRefWidget({ id, ariaLabelledBy, required, value, onChange, readOnly, context }: WidgetProps) {
  const locale = useMetadataLocale();
  const viewsState = context?.objectViews ?? NOT_ASKED;
  const current = value == null ? '' : String(value);
  // objectui#5170 — same four arms as {@link FieldRefWidget}. The empty
  // placeholder says "No object bound", which is false when the object IS bound
  // and only its view catalog could not be fetched.
  //
  // objectui#9931 — same reading as {@link FieldRefWidget}'s failure arm: a
  // branch this widget can render is a branch the `'control'` declaration
  // covers, so the freeform box beside the banner carries the host naming and
  // keeps the stored view name editable while the catalog is unknown.
  if (viewsState.status === 'error') {
    return (
      <div className="space-y-1.5">
        <PickerLoadFailure message={viewsState.message} testId="view-ref-load-failed" />
        <Input
          {...controlNaming({ id, ariaLabelledBy, required })}
          value={current}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      </div>
    );
  }
  if (isLoading(viewsState)) {
    return <Input {...controlNaming({ id, ariaLabelledBy, required })} value={t('engine.form.loadingOptions', locale)} readOnly disabled />;
  }
  const views = offeredOptions(viewsState, NO_OBJECT_VIEWS);
  // Mirror the runtime resolver (InterfaceListPage.resolveSourceView): a stored
  // value resolves if it's an exact view name, OR a bare name matching a view's
  // `<object>.<name>` suffix, OR the special `default`/`list` (→ object default
  // view). Only a value that resolves to NOTHING gets the "(not in object)" tag —
  // so a working bare value like `default` is no longer mislabelled.
  const { suffixMatch, resolves, showStored } = resolveStoredViewRef(views, current);
  return (
    <Select
      value={current || NO_FIELD}
      onValueChange={(v) => onChange(v === NO_FIELD ? undefined : v)}
      disabled={readOnly}
    >
      <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })}>
        <SelectValue
          placeholder={views.length ? <ChoicePrompt locale={locale} /> : t('engine.form.noObjectBound', locale)}
        />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_FIELD}>
          <span className="text-muted-foreground">{t('engine.form.none', locale)}</span>
        </SelectItem>
        {showStored && (
          <SelectItem value={current}>
            <span className="flex items-center gap-2">
              <span>{suffixMatch?.label || current}</span>
              <code className="text-xs text-muted-foreground">{suffixMatch ? `\u2192 ${suffixMatch.name}` : current}</code>
              {!resolves && (
                <span className="ms-1 text-xs text-muted-foreground">{t('engine.form.notInObject', locale)}</span>
              )}
            </span>
          </SelectItem>
        )}
        {views.map((v) => (
          <SelectItem key={v.name} value={v.name}>
            <span className="flex items-center gap-2">
              <span>{v.label || v.name}</span>
              <code className="text-xs text-muted-foreground">{v.name}</code>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** True when the array's JSON Schema refuses an empty array (`minItems` of 1 or more). */
export function emptyArrayRefused(schema: unknown): boolean {
  const min = (schema as { minItems?: unknown } | undefined)?.minItems;
  return typeof min === 'number' && min >= 1;
}

/**
 * Ordered multi object-field picker. Used for props that reference a list of
 * fields (kanban card `columns`, gallery `visibleFields`, chart
 * `yAxisFields`, `searchableFields`, …). Preserves order; supports reorder
 * and removal; values outside the catalog are retained.
 */
function FieldRefMultiWidget({ value, onChange, readOnly, context, ariaLabelledBy, copilotAdded, schema, fieldSpec }: WidgetProps) {
  const locale = useMetadataLocale();
  const fieldsState = context?.objectFields ?? NOT_ASKED;
  // objectui#5228 — the failure is decided here, before the catalog is read:
  // `offeredOptions` below does not accept a state that still carries the
  // `error` arm, so the add picker cannot be fed a list without this line.
  const loadError = loadErrorOf(fieldsState);
  const fields = fieldsState.status === 'error'
    ? NO_OBJECT_FIELDS
    : offeredOptions(fieldsState, NO_OBJECT_FIELDS);
  const selected: string[] = Array.isArray(value)
    ? value.map(String)
    : typeof value === 'string' && value
      ? value.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
  const labelFor = (name: string) => fields.find((f) => f.name === name)?.label || name;
  // A column the platform injects and hides (`organization_id`, the `__search`
  // companion, `owning_company_id`) is not offered to add, by the Data
  // rail's own predicate; one already stored stays a chip above, by its label.
  // objectstack#41517 — a declared `acceptedFieldTypes` narrows what is
  // offered to add; a stored field of another type stays a chip, marked.
  const accepted = acceptedFieldTypesOf(fieldSpec);
  const typeRefused = (name: string) => {
    const f = fields.find((x) => x.name === name);
    return !!f && !fieldTypeAccepted(accepted, f);
  };
  const remaining = fields.filter(
    (f) =>
      !selected.includes(f.name)
      && !isStudioHiddenSystemField({ system: f.system, hidden: f.hidden })
      && fieldTypeAccepted(accepted, f),
  );

  const add = (name: string) => {
    if (!selected.includes(name)) onChange([...selected, name]);
  };
  const removeAt = (i: number) => {
    const next = selected.slice();
    next.splice(i, 1);
    // objectstack#37143 — an array its schema bounds below (`minItems: 1`, a
    // context pack's `fields`) has no empty value: removing the last chip
    // removes the key, never writes `[]` the save door refuses.
    onChange(next.length === 0 && emptyArrayRefused(schema) ? undefined : next);
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= selected.length) return;
    const next = selected.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    // An ORDERED SET, not a single control: reorder/remove buttons per chip plus
    // an auxiliary "add" picker. Measured for objectui#4871's ledger — the add
    // picker (the only element that ever carried the host id) is gated behind
    // `!readOnly`, so a `control` declaration was true in the editable state and
    // DANGLING in the read-only one. A declaration that is conditionally true is
    // the shape the #4871 ruling removed, so the whole set is the named surface.
    <div className="space-y-2" role="group" aria-labelledby={ariaLabelledBy}>
      {selected.length > 0 && (
        <div className="space-y-1">
          {selected.map((name, i) => (
            <div
              key={name}
              className="flex items-center gap-1 rounded border border-input bg-background px-2 py-1 text-sm"
            >
              <span className="flex-1 truncate">
                {labelFor(name)}
                <code className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{name}</code>
                {typeRefused(name) && (
                  <span className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{t('engine.form.fieldTypeNotAccepted', locale)}</span>
                )}
              </span>
              {copilotAdded?.has(name) && (
                <DraftChip locale={locale} testId="studio-draft-element-chip" of={name} />
              )}
              {!readOnly && (
                <>
                  <button
                    type="button"
                    aria-label={t('engine.form.moveUp', locale)}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={t('engine.form.moveDown', locale)}
                    disabled={i === selected.length - 1}
                    onClick={() => move(i, 1)}
                    className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={tFormat('engine.form.removeNamed', locale, { name })}
                    onClick={() => removeAt(i)}
                    className="px-1 text-muted-foreground hover:text-destructive"
                  >
                    ×
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {/* objectui#5170 — the field catalog failed to load, so the add picker
          below is empty for a reason that has nothing to do with the object.
          Selected chips above stay editable. */}
      {loadError && (
        <PickerLoadFailure message={loadError} testId="field-multi-load-failed" />
      )}
      {!readOnly && (
        // The Studio's searchable field combo: opening it puts the caret in its
        // own search box, so what the author types filters the fields by label
        // or name and reaches no other input. No typed name is offered: a field
        // is added from the catalog only.
        //
        // No host id here (`ariaLabel`, never `id`): the group above is the
        // named surface, and an id on this auxiliary trigger would make the
        // host's `for` resolve to "add a field" — a label click would open the
        // picker rather than name the set (objectui#4871, the #4857 `grid`
        // reading).
        <InspectorComboField
          ariaLabel={t('engine.form.addField', locale)}
          value=""
          onCommit={add}
          options={remaining.map((f) => ({ value: f.name, label: f.label || f.name }))}
          allowCustom={false}
          disabled={remaining.length === 0}
          className="h-10"
          searchPlaceholder={t('engine.form.searchFields', locale)}
          emptyText={t('engine.form.noMatchingFields', locale)}
          placeholder={
            loadError
              ? t('engine.form.optionsLoadFailedTitle', locale)
              : fields.length
                ? remaining.length
                  ? t('engine.form.addField', locale)
                  : t('engine.form.allFieldsAdded', locale)
                : t('engine.form.noObjectBound', locale)
          }
        />
      )}
    </div>
  );
}


/* -------------------------------------------------------------------------- */
/* icon — searchable Lucide icon picker                                       */
/* -------------------------------------------------------------------------- */

// Lucide ships ~1500+ kebab-case icon names; freeze once for O(1) reuse.
const LUCIDE_ICON_NAMES: readonly string[] = iconNames as string[];
const LUCIDE_ICON_SET: Set<string> = new Set(LUCIDE_ICON_NAMES);
// Cap the rendered grid — each cell mounts a lazily-loaded icon, so showing all
// ~1500 at once would fire a flood of chunk requests. The search box narrows it.
const ICON_RESULT_LIMIT = 120;

/**
 * Searchable icon picker for `widget: 'icon'` string fields (page/app/object
 * `icon`). Replaces the raw text input where an author had to know and type a
 * Lucide name. The trigger shows a live preview of the current icon; opening it
 * reveals a search box + a grid of matching icons (preview + name). Selecting
 * writes the kebab-case name string.
 *
 * Out-of-catalog values survive: a name that isn't a Lucide icon (e.g. one from
 * another library, or a typo to be fixed later) is still shown on the trigger as
 * plain text (LazyIcon degrades to a fallback glyph) and is offered as the first
 * "keep" option so re-opening the picker never silently drops it.
 *
 * Such a name is also WARNED about, inline under the trigger and on every mount
 * of this widget (objectui#12531): the resolvers that draw a stored icon name
 * degrade an unknown one to their fallback glyph without a word, so this
 * warning is the one place an author learns the name draws nothing of its own.
 * The trigger points at it through `aria-describedby`.
 *
 * Built inline (no Radix portal) so the search + grid render eagerly — the same
 * jsdom-friendly choice the other pickers' tests rely on.
 */
/**
 * The object-colour half of the picker (objectstack#35985). A host that edits
 * an OBJECT's icon passes both: the dialog then shows the nine palette
 * swatches, and the trigger and every grid cell draw the icon as the tile it
 * will be, in the chosen colour. Without them (a page, app or navigation icon)
 * the picker stays the line-icon picker it was: only objects carry a colour.
 */
export interface IconPickerTileColor {
  tileColor?: string;
  onTileColorChange?: (color: ObjectColor) => void;
}

export function IconPickerWidget({ id, ariaLabelledBy, required, value, onChange, readOnly, tileColor, onTileColorChange }: WidgetProps & IconPickerTileColor) {
  const tiles = typeof onTileColorChange === 'function';
  const color = objectColorOrDefault(tileColor);
  const locale = useMetadataLocale();
  const current = value == null ? '' : String(value);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const warningId = React.useId();

  const currentKebab = current ? toKebabIconName(current) : '';
  const inCatalog = !current || LUCIDE_ICON_SET.has(currentKebab);

  const q = toKebabIconName(query.trim());
  const allMatches = React.useMemo(
    () => (q ? LUCIDE_ICON_NAMES.filter((n) => n.includes(q)) : LUCIDE_ICON_NAMES),
    [q],
  );
  const results = allMatches.slice(0, ICON_RESULT_LIMIT);
  const truncated = allMatches.length > results.length;

  const select = (name: string | undefined) => {
    onChange(name || undefined);
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <button
        {...controlNaming({ id, ariaLabelledBy, required })}
        type="button"
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={inCatalog ? undefined : warningId}
        disabled={readOnly}
        onClick={() => !readOnly && setOpen(true)}
        className="flex w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm text-start disabled:cursor-not-allowed disabled:opacity-60"
      >
        {tiles ? (
          <ObjectIconTile icon={inCatalog ? current : undefined} color={color} size="sm" />
        ) : (
          <LazyIcon name={inCatalog ? current : undefined} className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className={'flex-1 truncate ' + (current ? 'font-mono' : 'text-muted-foreground')}>
          {current || <ChoicePrompt locale={locale} />}
        </span>
        <ChevronsUpDown aria-hidden className="h-3.5 w-3.5 shrink-0 opacity-50" />
      </button>
      {!inCatalog && (
        <p
          id={warningId}
          data-testid="icon-picker-unknown-name"
          className="mt-1 flex items-start gap-1 text-[11px] leading-snug text-amber-700 dark:text-amber-400"
        >
          <AlertTriangle aria-hidden className="mt-px h-3 w-3 shrink-0" />
          <span>{tFormat('engine.form.unknownIcon', locale, { name: current })}</span>
        </p>
      )}

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery(''); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('engine.form.chooseIcon', locale)}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="flex flex-1 items-center gap-2 rounded-md border border-input bg-background px-3 py-2">
            <Search aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              autoFocus
              value={query}
              aria-label={t('engine.form.searchIcons', locale)}
              placeholder={t('engine.form.searchIcons', locale)}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-transparent text-sm outline-none"
            />
          </div>
          {tiles && (
            <div
              role="radiogroup"
              aria-label={t('engine.form.iconColor', locale)}
              data-testid="icon-picker-colors"
              className="grid shrink-0 grid-cols-9 gap-1 sm:grid-cols-3"
            >
              {OBJECT_COLORS.map((c) => {
                const label = t(`engine.form.objectColor.${c}`, locale);
                const checked = c === color;
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-label={label}
                    title={label}
                    data-color={c}
                    onClick={() => onTileColorChange?.(c)}
                    className={cn(
                      'h-6 w-6 rounded-md ring-offset-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      OBJECT_COLOR_TILE_CLASS[c],
                      checked && 'ring-2 ring-foreground',
                    )}
                  />
                );
              })}
            </div>
          )}
          </div>

          <div
            id={id ? `${id}-listbox` : undefined}
            role="listbox"
            className="grid max-h-[52vh] grid-cols-6 gap-1.5 overflow-y-auto pe-1 sm:grid-cols-8"
          >
            {current && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                title={t('engine.form.none', locale)}
                onClick={() => select(undefined)}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded border border-dashed border-border p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              >
                <Trash2 className="h-4 w-4" />
                <span className="w-full truncate text-center text-[9px] leading-tight">{t('engine.form.noneShort', locale)}</span>
              </button>
            )}
            {!inCatalog && current && (
              <button
                type="button"
                role="option"
                aria-selected
                title={current}
                onClick={() => select(current)}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded bg-accent p-1 text-accent-foreground ring-1 ring-primary"
              >
                <LazyIcon name={undefined} className="h-4 w-4" />
                <span className="w-full truncate text-center text-[9px] leading-tight">{current}</span>
              </button>
            )}
            {results.map((name) => {
              const selected = name === currentKebab;
              return (
                <button
                  key={name}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  title={name}
                  onClick={() => select(name)}
                  className={
                    'flex aspect-square flex-col items-center justify-center gap-1 rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground ' +
                    (selected ? 'bg-accent text-accent-foreground ring-1 ring-primary' : '')
                  }
                >
                  {tiles ? <ObjectIconTile icon={name} color={color} size="md" /> : <LazyIcon name={name} className="h-5 w-5" />}
                  <span className="w-full truncate text-center text-[9px] leading-tight">{name}</span>
                </button>
              );
            })}
            {results.length === 0 && (
              <p className="col-span-full px-2 py-6 text-center text-sm text-muted-foreground">
                {t('engine.form.noMatchingIcons', locale)}
              </p>
            )}
          </div>

          {truncated && (
            <p className="text-center text-xs text-muted-foreground">
              {tFormat('engine.form.iconsTruncated', locale, { shown: results.length, total: allMatches.length })}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* registry                                                                   */
/* -------------------------------------------------------------------------- */

// NOTE: The "airtable" / "object-fields-table" widgets used to live here.
// Removed in the Plan C refactor (see ADR-0014 §"Why not Airtable mode"):
// editing fields-as-columns can only honestly expose a tiny subset of the
// Field protocol. Record-typed metadata fields (including object.fields)
// now use the built-in `RecordField` engine in SchemaForm, which renders
// inline cards with the full per-entry sub-form derived from the protocol.

/* -------------------------------------------------------------------------- */
/* FilterModeWidget — ADR-0047 end-user filter element selector.              */
/*                                                                            */
/* Airtable-parity authoring control for `interfaceConfig.userFilters`. The   */
/* protocol stores "no filter bar" as ABSENCE of the field (omit-is-none),    */
/* not a literal `element: 'none'` — so this widget exposes None as a         */
/* first-class, selectable UI state that maps to `onChange(undefined)`,       */
/* keeping the metadata clean while giving authors the explicit tri/quad-     */
/* state selector they expect. Dropdown/Toggle modes edit the exposed fields  */
/* inline (matching Airtable's "Dropdowns: <fields>").                        */
/* -------------------------------------------------------------------------- */

// `toggle` remains a valid (deprecated) element in the protocol for
// back-compat, but is intentionally NOT offered as an authoring mode here:
// it overlaps tabs (presets) + dropdown (per-field values) without adding
// expressive power, needs per-field defaultValues to be useful, and the
// matching tool (Airtable) converged on None/Tabs/Dropdown. See ADR-0047 §3.4a.
type UFElement = 'dropdown' | 'tabs' | 'toggle';
type UFMode = 'dropdown' | 'tabs';
interface UFField { field: string; showCount?: boolean; label?: string; [k: string]: unknown }
interface UFRule { field: string; operator: string; value?: unknown }
interface UFTab { name: string; label: string; icon?: string; filter?: UFRule[]; isDefault?: boolean; [k: string]: unknown }
interface UFValue { element?: UFElement; fields?: UFField[]; tabs?: unknown[]; showAllRecords?: boolean; [k: string]: unknown }

// objectui#8218 — a module-level table cannot resolve a locale, so it carries
// the translation KEY and the render site resolves it. Hard-coding the English
// here is what put "None / Tabs / Dropdown" inside an otherwise-Chinese panel.
const FILTER_MODES: Array<{ key: 'none' | UFMode; labelKey: string }> = [
  { key: 'none', labelKey: 'engine.form.filterModeNone' },
  { key: 'tabs', labelKey: 'engine.form.filterModeTabs' },
  { key: 'dropdown', labelKey: 'engine.form.filterModeDropdown' },
];

const slugifyTabName = (s: string): string =>
  (s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'tab';

function FilterModeWidget({ value, onChange, readOnly, context, ariaLabelledBy }: WidgetProps) {
  const locale = useMetadataLocale();
  const uf = (value && typeof value === 'object' ? value : undefined) as UFValue | undefined;
  const mode: 'none' | UFElement = uf?.element ?? (uf ? 'dropdown' : 'none');
  const fieldsState = context?.objectFields ?? NOT_ASKED;
  // objectui#5170 — every "Bind a source object…" line below is a CAUSE claim.
  // On a failed catalog load a source object IS bound, so each of them names
  // the wrong reason; the failure state replaces them. objectui#5228: reading
  // the catalog at all now requires having written this decision first.
  const loadError = loadErrorOf(fieldsState);
  const objectFields = fieldsState.status === 'error'
    ? NO_OBJECT_FIELDS
    : offeredOptions(fieldsState, NO_OBJECT_FIELDS);

  const setMode = (next: 'none' | UFMode) => {
    if (readOnly) return;
    if (next === 'none') { onChange(undefined); return; }       // omit-is-none
    onChange({ ...(uf ?? {}), element: next });
  };

  const fields: UFField[] = Array.isArray(uf?.fields) ? (uf!.fields as UFField[]) : [];
  const patchFields = (nextFields: UFField[]) =>
    onChange({ ...(uf ?? {}), element: mode === 'none' ? 'dropdown' : mode, fields: nextFields });

  const selected = new Set(fields.map((f) => f.field));
  const remaining = objectFields.filter((f) => !selected.has(f.name));
  const labelFor = (name: string) => objectFields.find((f) => f.name === name)?.label || name;

  // A deprecated `element: 'toggle'` config still lands here — render its
  // field picker too so it stays editable, even though Toggle isn't offered
  // as a new authoring choice.
  const isFieldMode = mode === 'dropdown' || mode === 'toggle';

  // ── Tabs preset editing (ADR-0053) ──────────────────────────────────────
  // Read any shape (canonical {name,filter} or legacy {id,filters}) into the
  // canonical editing model; writes always emit the canonical form so authoring
  // converges on one schema.
  const readTabs = (): UFTab[] => {
    const raw = Array.isArray(uf?.tabs) ? (uf!.tabs as any[]) : [];
    return raw.map((t) => ({
      ...t,
      name: t?.name ?? t?.id ?? '',
      label: typeof t?.label === 'string' ? t.label : (t?.name ?? t?.id ?? ''),
      filter: Array.isArray(t?.filter)
        ? t.filter
        : Array.isArray(t?.filters)
          ? t.filters
              .filter((r: any) => Array.isArray(r) && r.length >= 2)
              .map((r: any) => ({ field: String(r[0]), operator: String(r[1]), value: r[2] }))
          : [],
      isDefault: t?.isDefault ?? t?.default,
    }));
  };
  const tabs = readTabs();

  const canonicalTab = (t: UFTab): UFTab => {
    const out: UFTab = { name: slugifyTabName(t.label || t.name), label: t.label || t.name || 'Tab' };
    if (t.icon) out.icon = t.icon;
    out.filter = Array.isArray(t.filter) ? t.filter : [];
    if (t.isDefault) out.isDefault = true;
    return out;
  };
  const writeTabs = (next: UFTab[]) => {
    const seen: Record<string, true> = {};
    const canon = next.map(canonicalTab).map((o) => {
      let n = o.name;
      if (seen[n]) { let k = 2; while (seen[`${o.name}_${k}`]) k++; n = `${o.name}_${k}`; }
      seen[n] = true;
      return { ...o, name: n };
    });
    onChange({ ...(uf ?? {}), element: 'tabs', tabs: canon });
  };
  const addTab = () => writeTabs([...tabs, { name: '', label: `Tab ${tabs.length + 1}`, filter: [] }]);
  const removeTab = (ti: number) => writeTabs(tabs.filter((_, i) => i !== ti));
  const moveTab = (ti: number, dir: -1 | 1) => {
    const next = [...tabs];
    const j = ti + dir;
    if (j < 0 || j >= next.length) return;
    [next[ti], next[j]] = [next[j], next[ti]];
    writeTabs(next);
  };
  const patchTab = (ti: number, patch: Partial<UFTab>) =>
    writeTabs(tabs.map((t, i) => (i === ti ? { ...t, ...patch } : t)));
  const setShowAllRecords = (c: boolean) => onChange({ ...(uf ?? {}), element: 'tabs', showAllRecords: c });

  return (
    // The host's visible label names this whole editor (mode choice + the field
    // / tab pickers that follow), by IDREF — objectui#4871. The inner
    // radiogroup keeps its OWN name: it is a sub-choice ("which element"), not
    // the field, and the two names are about different things.
    <div className="space-y-3" role="group" aria-labelledby={ariaLabelledBy}>
      {/* Segmented mode selector */}
      <div className="inline-flex rounded-md border border-input bg-background p-0.5" role="radiogroup" aria-label={t('engine.form.filterElement', locale)}>
        {FILTER_MODES.map((m) => {
          const active = mode === m.key;
          return (
            <button
              key={m.key}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`filter-mode-${m.key}`}
              disabled={readOnly}
              onClick={() => setMode(m.key)}
              className={
                'px-3 py-1 text-xs font-medium rounded transition-colors ' +
                (active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted')
              }
            >
              {t(m.labelKey, locale)}
            </button>
          );
        })}
      </div>

      {/* Field picker for dropdown / toggle modes */}
      {isFieldMode && (
        <div className="space-y-2" data-testid="filter-mode-fields">
          {fields.length > 0 && (
            <div className="space-y-1">
              {fields.map((f, i) => (
                <div key={f.field} className="flex items-center gap-2 rounded border border-input bg-background px-2 py-1 text-sm">
                  <span className="flex-1 truncate">
                    {labelFor(f.field)}
                    <code className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{f.field}</code>
                  </span>
                  <label className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Switch
                      checked={!!f.showCount}
                      disabled={readOnly}
                      onCheckedChange={(c) => patchFields(fields.map((x, j) => (j === i ? { ...x, showCount: c } : x)))}
                    />
                    {t('engine.form.showCount', locale)}
                  </label>
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label={t('engine.form.removeField', locale)}
                      onClick={() => patchFields(fields.filter((_, j) => j !== i))}
                      className="px-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {!readOnly && remaining.length > 0 && (
            <Select onValueChange={(name) => patchFields([...fields, { field: name }])}>
              <SelectTrigger className="h-8 text-xs" data-testid="filter-mode-add-field">
                <SelectValue placeholder={t('engine.form.addFilterField', locale)} />
              </SelectTrigger>
              <SelectContent>
                {remaining.map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    {f.label || f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {loadError ? (
            <PickerLoadFailure message={loadError} testId="filter-mode-fields-load-failed" />
          ) : objectFields.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('engine.form.bindObjectForFilterFields', locale)}</p>
          ) : null}
        </div>
      )}

      {/* Visual tab-preset editor for tabs mode (ADR-0053). Each tab is a pure
          filter preset { name, label, icon?, filter:[{field,operator,value}] };
          it never switches the view form (that is the Visualizations axis). */}
      {mode === 'tabs' && (
        <div className="space-y-2" data-testid="filter-mode-tabs-editor">
          {tabs.map((tab, ti) => (
            <div key={ti} className="rounded-md border border-input bg-background p-2 space-y-2" data-testid={`tab-preset-${ti}`}>
              <div className="flex items-center gap-1.5">
                <Input
                  value={tab.label}
                  placeholder={t('engine.form.tabLabel', locale)}
                  disabled={readOnly}
                  className="h-8 text-sm flex-1"
                  data-testid={`tab-label-${ti}`}
                  onChange={(e) => patchTab(ti, { label: e.target.value })}
                />
                <code className="text-[10px] text-muted-foreground shrink-0 max-w-[6rem] truncate" title={tab.name}>{tab.name}</code>
                {!readOnly && (
                  <>
                    <button type="button" aria-label={t('engine.form.moveTabUp', locale)} disabled={ti === 0}
                      onClick={() => moveTab(ti, -1)}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30">
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" aria-label={t('engine.form.moveTabDown', locale)} disabled={ti === tabs.length - 1}
                      onClick={() => moveTab(ti, 1)}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30">
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" aria-label={t('engine.form.removeTab', locale)}
                      onClick={() => removeTab(ti)}
                      className="px-1 text-muted-foreground hover:text-destructive">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>

              {/* Per-tab filter — unified runtime FilterBuilder (popover). */}
              <div className="ps-1" data-testid={`tab-${ti}-filter`}>
                <FilterBuilderField
                  value={tab.filter as FilterElementLite[] | undefined}
                  onChange={(f) => patchTab(ti, { filter: f as any })}
                  fields={objectFields}
                  loadError={loadError}
                  readOnly={readOnly}
                />
              </div>
            </div>
          ))}

          {!readOnly && (
            <button type="button" data-testid="filter-mode-add-tab" onClick={addTab}
              className="inline-flex items-center text-xs font-medium text-primary hover:underline">
              <Plus className="h-3.5 w-3.5 me-1" /> {t('engine.form.addTab', locale)}
            </button>
          )}

          <label className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
            <Switch
              checked={uf?.showAllRecords !== false}
              disabled={readOnly}
              data-testid="filter-mode-show-all"
              onCheckedChange={setShowAllRecords}
            />
            {t('engine.form.showAllRecordsTab', locale)}
          </label>

          {loadError ? (
            <PickerLoadFailure message={loadError} testId="filter-mode-tabs-load-failed" />
          ) : objectFields.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('engine.form.bindObjectForTabRules', locale)}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* action-multi — pick toolbar buttons from the source object's actions       */
/*                                                                            */
/* Interface-page `buttons` are object Actions (ActionSchema), not free text. */
/* This makes "buttons = object actions" correct-by-construction (the picker  */
/* only offers actions the object actually defines).                          */
/* -------------------------------------------------------------------------- */
function ActionMultiWidget({ value, onChange, readOnly, context, ariaLabelledBy }: WidgetProps) {
  const locale = useMetadataLocale();
  const actionsState = context?.objectActions ?? NOT_ASKED;
  // objectui#5228 — this picker used to read `catalogErrors.fields` to learn
  // whether the ACTION catalog had failed, because the two ride the same
  // `client.get('object', …)` request. That is still true, but it is now the
  // producer's job to say so (`ResourceEditPage` derives both catalogs from the
  // one `LoadState`), and this picker simply reads its own.
  const loadError = loadErrorOf(actionsState);
  const actions = actionsState.status === 'error'
    ? NO_OBJECT_ACTIONS
    : offeredOptions(actionsState, NO_OBJECT_ACTIONS);
  const selected: string[] = Array.isArray(value)
    ? value.map(String)
    : typeof value === 'string' && value
      ? value.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
  const labelFor = (name: string) => actions.find((a) => a.name === name)?.label || name;
  const remaining = actions.filter((a) => !selected.includes(a.name));

  const add = (name: string) => { if (!selected.includes(name)) onChange([...selected, name]); };
  const removeAt = (i: number) => { const next = selected.slice(); next.splice(i, 1); onChange(next); };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= selected.length) return;
    const next = selected.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    // Same ordered-set shape as {@link FieldRefMultiWidget}, and the same
    // measured reason for `labelling: 'group'` (objectui#4871): the add trigger
    // that used to carry the host id disappears in the read-only state.
    <div className="space-y-2" data-testid="action-multi" role="group" aria-labelledby={ariaLabelledBy}>
      {loadError && (
        <PickerLoadFailure message={loadError} testId="action-multi-load-failed" />
      )}
      {selected.length > 0 && (
        <div className="space-y-1">
          {selected.map((name, i) => (
            <div key={name} className="flex items-center gap-1 rounded border border-input bg-background px-2 py-1 text-sm">
              <span className="flex-1 truncate">
                {labelFor(name)}
                <code className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">{name}</code>
              </span>
              {!readOnly && (
                <>
                  <button type="button" aria-label={t('engine.form.moveUp', locale)} disabled={i === 0} onClick={() => move(i, -1)} className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30">↑</button>
                  <button type="button" aria-label={t('engine.form.moveDown', locale)} disabled={i === selected.length - 1} onClick={() => move(i, 1)} className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30">↓</button>
                  <button type="button" aria-label={tFormat('engine.form.removeNamed', locale, { name })} onClick={() => removeAt(i)} className="px-1 text-muted-foreground hover:text-destructive">×</button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {!readOnly && (
        <Select value="" onValueChange={add} disabled={remaining.length === 0}>
          {/* No host id — see {@link FieldRefMultiWidget}'s add trigger. */}
          <SelectTrigger data-testid="action-multi-add" aria-label={t('engine.form.addActionButtonPlain', locale)}>
            <SelectValue placeholder={loadError ? t('engine.form.optionsLoadFailedTitle', locale) : actions.length ? (remaining.length ? t('engine.form.addActionButton', locale) : t('engine.form.allActionsAdded', locale)) : t('engine.form.bindObjectForActions', locale)} />
          </SelectTrigger>
          <SelectContent>
            {remaining.map((a) => (
              <SelectItem key={a.name} value={a.name}>
                <span className="flex items-center gap-2">
                  <span>{a.label || a.name}</span>
                  <code className="text-xs text-muted-foreground">{a.name}</code>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* filter-builder — the SAME runtime FilterBuilder used by the list toolbar,   */
/* reused in Studio for view/tab filters and the page base filter (unified UX).*/
/* Stored format stays spec ViewFilterRule[] ({field,operator,value}). Writes  */
/* use the CANONICAL @objectstack/spec operator vocabulary (the enum enforced  */
/* by ViewFilterRuleSchema); reads also accept legacy shorthand/camelCase      */
/* spellings still present in already-stored view metadata (gt / eq / isNull). */
/* -------------------------------------------------------------------------- */
/* The WRITE direction (builder group → spec `ViewFilterRule[]`) now lives in  */
/* `../viewFilterFold`, shared with the runtime list toolbar — this file used  */
/* to hold the only copy, which is why the toolbar had none and PUT its raw    */
/* FilterGroup (objectstack#5159). Its local `FB_TO_SPEC` table went with it:  */
/* the shared fold normalizes through the spec's own                           */
/* `normalizeFilterOperator`, which covers the four builder operators this     */
/* table had drifted behind (startsWith / endsWith / isNull / isNotNull).      */
/*                                                                             */
/* The READ direction's local `SPEC_TO_FB` table (spec spelling → builder      */
/* camelCase) is gone too (objectui#9306). The builder's ids ARE the spec's    */
/* canonical spellings now, and the builder folds every other spelling a       */
/* stored rule may carry — the spec's legacy aliases (`gt`, `nin`, …) and the  */
/* deprecated camelCase ids (`greaterOrEqual`, …) — through the spec's own     */
/* `normalizeFilterOperator` at its read boundary. A stored rule is therefore  */
/* handed over as authored; a hand-kept copy of that fold here is exactly how  */
/* this file drifted before.                                                   */

interface FilterRuleLite { field: string; operator: string; value?: unknown }

/**
 * One element of a stored view filter list: a flat rule, or an any-of group
 * `{ or: [rule, ...] }` (`ViewFilterOrGroupSchema`), which is what the fold
 * writes for an OR group.
 */
type FilterElementLite = FilterRuleLite | { or: FilterRuleLite[] };

/** Every flat rule of a stored list, a group's members included, for the summary. */
function rulesOfStoredElements(elements: FilterElementLite[]): FilterRuleLite[] {
  return elements.flatMap((element) => {
    const members = (element as { or?: unknown }).or;
    return Array.isArray(members) ? (members as FilterRuleLite[]) : [element as FilterRuleLite];
  });
}

/**
 * The builder's row group for a stored list the builder can show
 * (`builderRulesOfSpecFilter`): its ONE logic over its flat rules, so an OR
 * group the fold wrote reads back as the OR group it was.
 */
function groupOfStoredRules(shown: { logic: 'and' | 'or'; rules: unknown[] } | null) {
  const rules = (shown?.rules ?? []) as FilterRuleLite[];
  return {
    id: 'g',
    logic: shown?.logic ?? ('and' as const),
    conditions: rules.map((r, i) => ({
      id: `c${i}`,
      // Handed over as stored: the builder reads it through the spec's fold
      // (objectui#9306), and a spelling nothing folds is kept verbatim so it
      // round-trips on save instead of being rewritten.
      operator: r.operator ?? 'equals',
      field: r.field,
      value: (r.value as any) ?? '',
    })),
  };
}

export function FilterBuilderField({ value, onChange, fields, readOnly, id, ariaLabelledBy, loadError }: {
  value?: FilterElementLite[];
  onChange: (rules: FilterElementLite[]) => void;
  fields: Array<{ name: string; label?: string; type?: string; options?: Array<{ value: string; label: string }>; multiple?: boolean }>;
  readOnly?: boolean;
  /**
   * Why `fields` is empty, when the reason is that the catalog failed to load
   * rather than that no object is bound (objectui#5170). Absent on a completed
   * load, empty or not.
   */
  loadError?: string;
  /**
   * Host field id, forwarded onto the trigger BUTTON — a labelable element, so
   * the host's `<label for>` reaches it (objectui#4871). Only the standalone
   * `filter-builder` widget passes one; the in-widget call site inside
   * {@link FilterModeWidget}'s tab editor is a sub-control of a group and
   * carries its own name instead.
   */
  id?: string;
  /**
   * An IDREF naming the trigger button, for a host with no `<label>` to point
   * at it — a grid/table repeater cell (objectui#5063/#9889). Passed by the
   * standalone widget only, for the same reason as `id`.
   */
  ariaLabelledBy?: string;
}) {
  const locale = useMetadataLocale();
  // The metadata-admin `t` above is a static engine-string table; refusal
  // copy lives in the shared console locale packs, so it resolves through the
  // platform translator (same one ObjectView's toolbar toasts use).
  const { t: tr } = useObjectTranslation();
  const rules = Array.isArray(value) ? value : [];
  // The stored list as the builder's one logic over flat rows, or `null` when
  // it holds an any-of group beside other elements: the builder edits one
  // logic, so loading that list would drop part of it on the next save. Such a
  // list is shown, never edited, here.
  const shown = builderRulesOfSpecFilter(rules);
  const notEditable = shown === null;
  // The stored rules by CONTENT, so a re-render handing over an equal array is
  // not a change (ui/AGENTS.md #10: never key on an identity).
  const rulesKey = JSON.stringify(rules);
  // The builder's rows are HELD here rather than re-derived from `value` on
  // every render. The fold below drops a row that is not complete yet — the
  // blank row "Add filter" inserts, a row with a column but no value — and
  // must keep dropping it (what is not applied is not persisted). Re-deriving
  // the rows from the stored rules therefore erased the new row on the next
  // render, so no filter could be authored here at all. The held group keeps
  // such a row on screen until it is complete; only the fold's rules leave.
  const [draft, setDraft] = React.useState(() => groupOfStoredRules(shown));
  const [seededFrom, setSeededFrom] = React.useState(rulesKey);
  if (seededFrom !== rulesKey) {
    // The stored rules moved. When they are the echo of this builder's own
    // write, the held rows already fold to them; anything else (another
    // editor, a reload, an undo) re-seeds the rows from what is stored.
    setSeededFrom(rulesKey);
    const held = foldFilterGroupToSpecRules(draft);
    if (!held.ok || JSON.stringify(held.rules) !== rulesKey) setDraft(groupOfStoredRules(shown));
  }
  // `options` travel with the column (objectstack#27515): the builder draws a
  // picklist column's value as a picker over them and stores the option's
  // `value` — the runtime list filter's control, not a second editor. Without
  // them a picklist column got a free-text box, and the label an author typed
  // there matched no record. `multiple` travels too: with the type it decides
  // the operators the builder offers (`operatorsForField`), so a list-valued
  // column is offered membership and the empty checks, never `equals` / `in`,
  // which the data door refuses on a list.
  const fbFields = fields.map((f) => ({
    value: f.name,
    label: f.label || f.name,
    type: f.type,
    ...(f.options ? { options: f.options } : {}),
    ...(f.multiple === true ? { multiple: true } : {}),
  }));
  const storedRules = rulesOfStoredElements(rules);
  const summary = storedRules.length
    ? storedRules.map((r) => `${fields.find((f) => f.name === r.field)?.label || r.field}`).filter(Boolean).join(', ')
    : '';
  const handle = (g: any) => {
    // Shared with the runtime list toolbar (objectstack#5159). An OR group
    // folds to one any-of element (`{ or: rules }`); a group that cannot fold
    // losslessly — a nested group — is refused rather than silently written as
    // something else, which is what this callback used to do by dropping
    // `g.logic` on the floor.
    const folded = foldFilterGroupToSpecRules(g);
    if (!folded.ok) {
      toast.error(tr(FILTER_FOLD_REFUSAL_KEYS[folded.reason]));
      return;
    }
    setDraft(g);
    // A row added or edited without completing it folds to the rules already
    // stored: the view has not changed, so nothing is written.
    if (JSON.stringify(folded.rules) === rulesKey) return;
    onChange(folded.rules as FilterElementLite[]);
  };
  return (
    <Popover>
      {/* No `required` on the trigger, deliberately (objectui#10367): this face
          is a plain `button`, and ARIA 1.2 does not support `aria-required` on
          role `button` — axe-core reports it as `aria-allowed-attr`. The other
          ten `'control'` widgets carry it through `controlNaming`. */}
      <PopoverTrigger asChild>
        <Button {...controlNaming({ id, ariaLabelledBy })} variant="outline" size="sm" disabled={readOnly || notEditable}
          title={notEditable ? tr('console.objectView.filterOrGroupNotEditable') : undefined}
          className="h-8 w-full justify-between text-xs font-normal" data-testid="filter-builder-trigger">
          <span className="truncate text-start">{summary || <span className="text-muted-foreground">{t('engine.inspector.dataset.addFilter', locale)}</span>}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60 shrink-0" />
        </Button>
      </PopoverTrigger>
      {/* Wide enough that "Greater than or equal" reads in full, as the
          branch condition's box is (objectstack#45340). */}
      <PopoverContent align="start" className="w-[680px] max-w-[90vw] p-3">
        {loadError ? (
          <PickerLoadFailure message={loadError} testId="filter-builder-load-failed" />
        ) : fields.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('engine.form.bindObjectForConditions', locale)}</p>
        ) : (
          <FilterBuilder fields={fbFields} value={draft as any} onChange={handle} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function FilterBuilderWidget({ id, ariaLabelledBy, value, onChange, readOnly, context }: WidgetProps) {
  const fieldsState = context?.objectFields ?? NOT_ASKED;
  const loadError = loadErrorOf(fieldsState);
  const fields = fieldsState.status === 'error'
    ? NO_OBJECT_FIELDS
    : offeredOptions(fieldsState, NO_OBJECT_FIELDS);
  return (
    // The whole face is ONE labelable element — a popover trigger `<button>` —
    // so this stays on the plain `<label for>` channel and simply stops dropping
    // the id the host hands down (objectui#4871: measured DANGLING before).
    <FilterBuilderField
      id={id}
      ariaLabelledBy={ariaLabelledBy}
      value={value as FilterElementLite[] | undefined}
      onChange={(rules) => onChange(rules.length ? rules : undefined)}
      fields={fields}
      loadError={loadError}
      readOnly={readOnly}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* color-picker / color-input — TWO registrations, picked by the HOST         */
/* -------------------------------------------------------------------------- */

/**
 * The semantic palette a colour field declares, or an EMPTY array when it
 * declares none (objectui#4871).
 *
 * This is the split point of what used to be one `color-picker` widget with a
 * runtime `if`. Both the host — which must know, BEFORE it writes the label,
 * whether this field renders a `radiogroup` or a labelable input — and the
 * widgets themselves read the palette through this one function, so producer
 * and consumer cannot disagree about which surface will render. (Same discipline
 * `packages/components`' `resolveFieldLabelling` follows against
 * `renderFieldComponent`.)
 */
export function colorPaletteOptions(
  schema: Record<string, unknown> | undefined,
  fieldSpec: WidgetProps['fieldSpec'],
): Array<{ value: string; label?: string }> {
  if (Array.isArray(fieldSpec?.options) && fieldSpec!.options!.length) {
    return fieldSpec!.options!.map((o) => ({ value: o.value, label: o.label }));
  }
  if (Array.isArray(schema?.enum)) {
    return (schema!.enum as unknown[])
      .filter((v): v is string => typeof v === 'string')
      .map((v) => ({ value: v }));
  }
  return [];
}

/**
 * Which of the two colour registrations a field resolves to — `'color-picker'`
 * (a declared palette ⇒ swatch `radiogroup`) or `'color-input'` (free colour ⇒
 * native picker).
 *
 * The maintainer ruling of 2026-08-17 (objectui#4871, point 4) split the single
 * conditional registration precisely so this choice happens in the HOST, from
 * the schema, ahead of the label — passing both naming channels down for the
 * widget to pick at runtime would have re-introduced the inference the ruling
 * removes.
 */
export function resolveColorWidgetKey(
  schema: Record<string, unknown> | undefined,
  fieldSpec: WidgetProps['fieldSpec'],
): 'color-picker' | 'color-input' {
  // ⚠️ Reads {@link colorPaletteOptions}, the RAW palette, and it must keep
  // doing so (objectui#6247, Fork B → B1). This function decides which of the
  // two colour REGISTRATIONS the host mounts, and objectui#4871 point 4 put
  // that decision in the host, from the schema, BEFORE the label is written.
  // Filtering here would make the labelling channel itself predicate-dependent:
  // withdrawing the last swatch would silently re-register the field as
  // `color-input` and move its accessible name onto a different element.
  return colorPaletteOptions(schema, fieldSpec).length > 0 ? 'color-picker' : 'color-input';
}

/**
 * The palette a colour field OFFERS right now — {@link colorPaletteOptions}
 * with each option's `visibleWhen` applied (objectui#6247).
 *
 * The CONTENT half of the B1 split: the source list is still chosen on the RAW
 * `fieldSpec.options` (identically to {@link colorPaletteOptions}, so producer
 * and consumer cannot disagree about which list is in play, and a fully
 * withdrawn palette can never fall through to the schema `enum` and resurrect
 * the very swatches the predicate withdrew), and only its ELEMENTS are
 * filtered. An emptied palette renders an empty `radiogroup` — still
 * `color-picker`, per {@link resolveColorWidgetKey}.
 *
 * The `enum` arm is returned unfiltered because a JSON-Schema enum member has
 * no per-option predicate to read; there is nothing there to withhold.
 */
export function visibleColorPaletteOptions(
  schema: Record<string, unknown> | undefined,
  fieldSpec: WidgetProps['fieldSpec'],
  ctx: PredicateCtx,
): Array<{ value: string; label?: string }> {
  if (Array.isArray(fieldSpec?.options) && fieldSpec!.options!.length) {
    return visibleOptions(fieldSpec!.options!, ctx).map((o) => ({ value: o.value, label: o.label }));
  }
  return colorPaletteOptions(schema, fieldSpec);
}

/**
 * `color-picker` — a declared palette, rendered as a swatch `radiogroup`.
 * `labelling: 'group'`: `role="radiogroup"` is a container, so the host's label
 * publishes an id and this surface answers it by IDREF (objectui#4010 named the
 * group; objectui#4871 is what finally removed the host's dangling `for`).
 */
function ColorSwatchGroupWidget({ value, onChange, readOnly, schema, fieldSpec, formData, ariaLabelledBy, required }: WidgetProps) {
  const locale = useMetadataLocale();
  const hostScope = usePredicateScope();
  // Exactly one naming channel, chosen by which one the caller can supply
  // (`ColorVariantPickerNaming` makes that a type-level XOR, objectui#4010):
  // `SchemaForm` publishes a label id and takes the IDREF arm; a caller that
  // renders this widget standalone — with no visible label in a position to
  // publish an id — falls to the self-owned name, kept equal to the visible
  // text wherever there is one (WCAG 2.5.3).
  const naming = ariaLabelledBy
    ? ({ ariaLabelledBy } as const)
    : ({
        ariaLabel:
          fieldSpec?.label ??
          (typeof schema?.title === 'string' ? schema.title : undefined) ??
          t('engine.form.color', locale),
      } as const);
  return (
    <ColorVariantPicker
      {...naming}
      // The one `'group'` widget whose surface ARIA 1.2 gives a required state:
      // `aria-required` on its `radiogroup` (objectui#10367).
      required={required}
      value={value == null ? undefined : String(value)}
      onChange={(v) => onChange(v)}
      disabled={readOnly}
      options={visibleColorPaletteOptions(schema, fieldSpec, buildPredicateCtx(formData, hostScope))}
    />
  );
}

/**
 * `color-input` — free colour, rendered as the native picker plus a hex mirror.
 * `labelling: 'control'`: `input[type="color"]` IS a labelable element and is
 * the field's primary control, so it takes the host id and the plain
 * `<label for>` names it. The hex box beside it edits the same value and carries
 * its own name — before objectui#4871 it had none at all.
 */
function ColorInputWidget({ id, ariaLabelledBy, required, value, onChange, readOnly }: WidgetProps) {
  const locale = useMetadataLocale();
  const v = value == null ? '' : String(value);
  return (
    <div className="flex items-center gap-2">
      <input
        {...controlNaming({ id, ariaLabelledBy, required })}
        type="color"
        value={/^#([0-9a-f]{6})$/i.test(v) ? v : '#000000'}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-10 shrink-0 rounded border border-input bg-background p-0.5 disabled:opacity-60"
        // No `aria-label` beside the host's `<label for>`: an `aria-label` WINS
        // the accessible-name computation, so keeping the old constant here
        // would have overridden the field's visible label with "Color" — one
        // label, two channels, the broken one louder (objectui#3978).
        aria-label={id || ariaLabelledBy ? undefined : t('engine.form.color', locale)}
      />
      <Input
        value={v}
        placeholder={t('engine.form.colorHexPlaceholder', locale)}
        disabled={readOnly}
        aria-label={t('engine.form.colorHex', locale)}
        onChange={(e) => onChange(e.target.value || undefined)}
        className="h-8 text-sm font-mono"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* condition — no-code CEL predicate builder (visible / hidden / disabled / …) */
/* -------------------------------------------------------------------------- */

/**
 * `SchemaForm` routes every predicate-named field here (`visible` / `hidden` /
 * `disabled` / `condition` / `predicate` / `*When`), and most of those are
 * `ExpressionInputSchema` in the spec — so the value arriving is usually the
 * ADR-0089 envelope, not a string. `String(value)` put a literal
 * `[object Object]` in the editor and the commit wrote a bare string back over
 * the envelope; both go through the shared read/write pair now (#3218). The
 * pair is shape-preserving, so the plain-`string` predicate fields this widget
 * also serves keep round-tripping as strings.
 */
function ConditionWidget({ value, onChange, readOnly, context, ariaLabelledBy }: WidgetProps) {
  // objectui#5228 — `ConditionBuilder` renders a field dropdown and has no
  // failure state of its own, so a failed catalog reaches it as "no fields to
  // pick from". Passing `undefined` rather than an empty array is what it
  // already treats as "no catalog wired": the two arms it cannot tell apart are
  // collapsed onto the one that does NOT assert the object has no fields.
  const fieldsState = context?.objectFields ?? NOT_ASKED;
  const conditionFields =
    fieldsState.status === 'loaded' ? fieldsState.data : undefined;
  // objectui#8167 — the host's verdict about its own surface, never this
  // widget's guess. `undefined` is the one case this widget decides, and it
  // decides it by changing NOTHING: a host that hands down no `WidgetContext`
  // at all has made no claim, so the builder keeps forwarding no scope and
  // `celAuthoring`'s `hint.scope ?? 'flattened'` answers exactly what it
  // answered before this member existed. ⛔ Not `'none'`: that is a decision,
  // and swapping the editor under a host that never asked for it would be this
  // change reaching mounts nobody ruled on.
  const conditionScope = context?.conditionScope;
  // objectui#9953 — the OTHER half of the host's verdict, and a separate one:
  // the scope above says how this predicate is linted, this says which subjects
  // its evaluator actually binds. `undefined` is the unchanged case by
  // construction — an omitted `subjects` leaves `ConditionBuilder` on
  // `CONTEXT_SUBJECTS`, exactly what every mount here offered before.
  const conditionSubjects = context?.conditionSubjects;
  // objectui#9856 — the THIRD half, and the one that widens rather than
  // narrows: the builder already answers `scope="record"` with the roots every
  // host of a record-scoped condition binds, so a client-evaluated tier is the
  // one that has to say it binds more. `undefined` is the unchanged case by
  // construction — it leaves that default exactly where objectui#9645 put it.
  const conditionRoots = context?.conditionRoots;
  return (
    // `ConditionBuilder` is a multi-control composite (field / operator / value
    // rows plus add-condition buttons) shared with the curated inspectors, so
    // the naming wrapper lives HERE — the widget owns the host contract, the
    // shared builder stays host-agnostic (objectui#4871). The wrapper stays put
    // on both arms: `WIDGET_LABELLING` declares this key `'group'`, so the host
    // sends a label id and no control id, and that contract cannot vary with
    // the scope.
    <div role="group" aria-labelledby={ariaLabelledBy}>
      {conditionScope === 'none' ? (
        // No lint claim is honest on this surface, so the field gets the plain
        // string editor every non-predicate field gets — no builder, no scope,
        // no verdict. The read/write pair still runs, so an ADR-0089 envelope
        // round-trips here exactly as it does through the builder.
        <Input
          aria-labelledby={ariaLabelledBy}
          value={expressionSource(value)}
          onChange={(e) => onChange(writeExpressionSource(value, e.target.value))}
          disabled={readOnly}
        />
      ) : (
        <ConditionBuilder
          value={expressionSource(value)}
          onCommit={(cel) => onChange(writeExpressionSource(value, cel))}
          fields={conditionFields}
          disabled={readOnly}
          scope={conditionScope}
          subjects={conditionSubjects ? { context: conditionSubjects } : undefined}
          roots={conditionRoots}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* secret — write-only / masked credential input (encrypt-on-write fields)     */
/* -------------------------------------------------------------------------- */

/**
 * The ADR-0100 credential read mask: a stored secret reads back as this, never
 * plaintext.
 *
 * Renamed off the bare `SECRET_MASK` (objectui#4650). This is the SAME constant
 * `@objectstack/spec/data` exports under that name from 17.0.0 \u2014 the protocol
 * moved it to `spec` (objectstack#7572) precisely so the engine's field-read
 * path and the settings REST boundary stop each declaring a byte-identical
 * literal bound by nothing but convention. objectui should therefore IMPORT it
 * rather than declare it, which is what the #4043 doctrine asks for; that
 * import cannot be written yet because this repo is still pinned to
 * `^17.0.0-rc.6`, which does not export the name.
 *
 * So the copy stays for now, under a name that cannot be read as the spec's own
 * definition, and the whole burn-down is this one line: when #4636 / PR #4639
 * raises the pin, replace the literal with
 * `export { SECRET_MASK as OBJECTUI_SECRET_MASK } from '@objectstack/spec/data'`
 * (or re-export it plainly and drop this alias). Nothing outside this package
 * reads it \u2014 `@object-ui/app-shell`'s barrel does not re-export it \u2014 so that
 * swap is internal.
 *
 * The eight U+2022 BULLET characters are spelled out rather than computed, on
 * the spec's own reasoning: a plain grep for the mask a client actually received
 * has to find this declaration. Tripwire: `__tests__/spec-symbol-parity.test.ts`.
 */
export const OBJECTUI_SECRET_MASK = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022';

/**
 * `secret` widget — a write-only credential input for `secret` field types (and
 * `format: 'password'` / `writeOnly` props). A stored secret reads back masked,
 * so the box starts empty with a "leave blank to keep" hint; typing replaces it,
 * a reveal toggle shows what you type, and Clear removes it. Emits the typed
 * value (new secret), `OBJECTUI_SECRET_MASK` (blank + existing = keep, a no-op on write),
 * `null` (Clear), or `undefined` (blank + none).
 */
function SecretWidget({ value, onChange, readOnly, schema, id, ariaLabelledBy, required }: WidgetProps) {
  const locale = useMetadataLocale();
  const stored = value === OBJECTUI_SECRET_MASK;
  const [reveal, setReveal] = React.useState(false);
  const [draft, setDraft] = React.useState<string>(stored || value == null ? '' : String(value));
  const update = (v: string) => {
    setDraft(v);
    if (v === '') onChange(stored ? OBJECTUI_SECRET_MASK : undefined); // blank: keep if stored, else unset
    else onChange(v);
  };
  return (
    <div className="flex items-center gap-2">
      <Input
        {...controlNaming({ id, ariaLabelledBy, required })}
        type={reveal ? 'text' : 'password'}
        value={draft}
        disabled={readOnly}
        autoComplete="off"
        placeholder={stored ? (schema?.description ? t('engine.form.secretSetTypeToReplace', locale) : t('engine.form.secretSetLeaveBlank', locale)) : (typeof schema?.description === 'string' ? '' : t('engine.form.enterAValue', locale))}
        onChange={(e) => update(e.target.value)}
        className="h-8 text-sm font-mono"
        // Same single-channel rule as `color-input`'s picker (objectui#4871):
        // this widget declares `labelling: 'control'`, so when the host hands
        // down an `id` its `<label for>` is the naming channel — and an
        // `aria-label` here WINS the accessible-name computation, which had the
        // visible field label ("API Key", "Client Secret") replaced by the
        // constant "Secret value" on every SchemaForm render. Kept only for a
        // caller that renders this widget with no host label at all.
        aria-label={id || ariaLabelledBy ? undefined : t('engine.form.secretValue', locale)}
      />
      <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={readOnly} aria-label={reveal ? t('engine.form.hideValue', locale) : t('engine.form.revealValue', locale)} onClick={() => setReveal((r) => !r)}>
        {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
      {stored && (
        <Button type="button" variant="ghost" size="sm" className="h-8 shrink-0 text-destructive hover:text-destructive" disabled={readOnly} onClick={() => { setDraft(''); onChange(null); }}>
          {t('engine.form.clear', locale)}
        </Button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* dynamic-config — sub-form whose schema is chosen by a sibling field value   */
/* -------------------------------------------------------------------------- */

/**
 * `dynamic-config` widget — renders an object field whose shape depends on a
 * SIBLING field\'s value. `fieldSpec.dependsOn` names the parent field (e.g.
 * `driver`); `context.dynamicSchemas[<parentValue>]` supplies the JSON-Schema
 * for the config object. The canonical case is a datasource\'s `config` field
 * that changes fields per driver, but it is generic: any "pick X → these
 * settings" pattern can reuse it by populating `dynamicSchemas`.
 */
function DynamicConfigWidget({ value, onChange, readOnly, fieldSpec, formData, context, ariaLabelledBy }: WidgetProps) {
  // Hoisted above this component's early returns so the hook order is stable.
  const locale = useMetadataLocale();
  const dep = Array.isArray(fieldSpec?.dependsOn) ? fieldSpec!.dependsOn![0] : fieldSpec?.dependsOn;
  const depVal = dep ? (formData?.[dep] as string | undefined) : undefined;
  const sub = depVal != null ? context?.dynamicSchemas?.[String(depVal)] : undefined;
  const props = (sub?.properties ?? {}) as Record<string, any>;
  const required = new Set<string>(sub?.required ?? []);
  const cfg = (value && typeof value === 'object' ? (value as Record<string, unknown>) : {}) as Record<string, unknown>;
  const setKey = (k: string, v: unknown) => {
    const next = { ...cfg };
    if (v === undefined || v === '') delete next[k]; else next[k] = v;
    onChange(next);
  };

  if (!depVal) {
    // Every branch answers the host's IDREF, so the field's visible label owns
    // this surface in each of its three states (objectui#4871) — a group named
    // in one state and anonymous in another is the conditional shape the #4871
    // ruling removed.
    return (
      <div role="group" aria-labelledby={ariaLabelledBy} className="text-xs text-muted-foreground">
        {tFormat('engine.form.selectDepToConfigure', locale, {
          dep: dep ?? t('engine.form.anOption', locale),
        })}
      </div>
    );
  }
  if (!sub || Object.keys(props).length === 0) {
    return (
      <div role="group" aria-labelledby={ariaLabelledBy} className="text-xs text-muted-foreground">
        {tFormat('engine.form.noConfigNeeded', locale, { value: String(depVal) })}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-md border border-border/60 p-3" role="group" aria-labelledby={ariaLabelledBy}>
      {Object.entries(props).map(([key, p]) => {
        const label = (p as any)?.title || key;
        const cur = cfg[key];
        const isReq = required.has(key);
        if ((p as any)?.type === 'boolean') {
          return (
            <div key={key} className="flex items-center justify-between gap-2">
              <Label className="text-xs">{label}</Label>
              {/* Sub-controls of a `labelling: 'group'` widget carry their OWN
                  names (objectui#4857's composite rule) — this one was the last
                  anonymous control inside the group. */}
              <Switch aria-label={label} checked={Boolean(cur)} disabled={readOnly} onCheckedChange={(c) => setKey(key, c)} />
            </div>
          );
        }
        if (Array.isArray((p as any)?.enum)) {
          return (
            <div key={key} className="space-y-1">
              <Label className="text-xs">{label}{isReq ? ' *' : ''}</Label>
              <Select value={cur != null ? String(cur) : ''} onValueChange={(v) => setKey(key, v)} disabled={readOnly}>
                <SelectTrigger className="h-8" aria-label={label}><SelectValue placeholder={<ChoicePrompt locale={locale} />} /></SelectTrigger>
                <SelectContent>
                  {((p as any).enum as unknown[]).map((o) => <SelectItem key={String(o)} value={String(o)}>{String(o)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          );
        }
        const isSecret = (p as any)?.format === 'password' || (p as any)?.writeOnly === true;
        const isNum = (p as any)?.type === 'number' || (p as any)?.type === 'integer';
        return (
          <div key={key} className="space-y-1">
            <Label className="text-xs">{label}{isReq ? ' *' : ''}</Label>
            {isSecret ? (
              // Credential sub-field → reuse the masked/keep/reveal secret input
              // so a config password (e.g. postgres) behaves like any secret field.
              <SecretWidget value={cur} onChange={(v) => setKey(key, v)} readOnly={readOnly} schema={p as Record<string, any>} />
            ) : (
              <Input
                type={isNum ? 'number' : 'text'}
                value={cur != null ? String(cur) : ''}
                disabled={readOnly}
                aria-label={label}
                onChange={(e) => setKey(key, isNum ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value)}
                className="h-8 text-sm"
              />
            )}
            {(p as any)?.description && <p className="text-[11px] text-muted-foreground">{(p as any).description}</p>}
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* field-history — follow the default / on / off for `fieldHistory` (#36482)  */
/* -------------------------------------------------------------------------- */

/**
 * The three-way control for a `fieldHistory` key — the object's
 * `enable.fieldHistory` and a field's own (#36290). The key has no default on
 * purpose: unset follows the platform, and only an author who chose writes
 * `true` or `false`. A switch drew unset as off and had no way back to it
 * once toggled; this control makes unset a state of its own.
 *
 *  - Default — removes the key (`onChange(undefined)`), and names what it
 *    resolves to for the row in front of it. A field row (one carrying a
 *    `type`) asks `resolveFieldHistory` from `@objectstack/spec/data`, the
 *    same predicate the activity writer keeps or drops values with, so the
 *    label cannot drift from the writer: off for a media or JSON type unless
 *    `trackHistory: true`, and off for a credential type whatever its flags
 *    say. The object's `enable` block resolves to on. The row cannot see the object's own `enable.fieldHistory` (a field
 *    form, a repeater row); the help text says the object's off wins.
 *  - On / Off — write `true` / `false`.
 *
 * A stored value that is not a boolean reads as Default, as the writer reads
 * it (only a literal `false` turns values off). The choices, what each writes
 * and their wording are `fieldHistoryChoice.ts`'s, shared with the object
 * field inspector's Field History row (#36290).
 */
function FieldHistoryWidget({ value, onChange, readOnly, formData, id, ariaLabelledBy, required }: WidgetProps) {
  const locale = useMetadataLocale();
  const row = formData ?? {};
  const defaultOn = typeof row.type === 'string'
    ? resolveFieldHistory({ type: row.type, trackHistory: row.trackHistory }, undefined)
    : true;
  return (
    <Select
      value={fieldHistoryChoiceOf(value)}
      onValueChange={(next) => onChange(fieldHistoryValueOf(next))}
      disabled={readOnly}
    >
      <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })} data-testid="field-history-choice" className="h-8 text-sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {fieldHistoryOptions(defaultOn, locale).map((o) => (
          <SelectItem
            key={o.value}
            value={o.value}
            data-default-on={o.value === 'default' ? (defaultOn ? 'true' : 'false') : undefined}
          >
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * `caller-check`: an action param's `checkAsCaller` (#42877), a boolean whose
 * absence means on. Default removes the key, Off writes `false`; the choices
 * are `fieldHistoryChoice.ts`'s, shared with the action inspector.
 *
 * A param not typed as a reference can only have the setting removed: the list
 * holds Default alone, and the face still says what is stored.
 */
function CallerCheckWidget({ value, onChange, readOnly, formData, id, ariaLabelledBy, required }: WidgetProps) {
  const locale = useMetadataLocale();
  const type = formData?.type;
  const removeOnly = !(typeof type === 'string' && REFERENCE_VALUE_TYPES.has(type));
  const choice = fieldHistoryChoiceOf(value);
  const options = defaultOnOptions(value, locale);
  return (
    <Select
      value={choice}
      onValueChange={(next) => onChange(fieldHistoryValueOf(next))}
      disabled={readOnly}
    >
      <SelectTrigger {...controlNaming({ id, ariaLabelledBy, required })} data-testid="caller-check-choice" className="h-8 text-sm">
        <SelectValue>{options.find((o) => o.value === choice)?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.filter((o) => !removeOnly || o.value === 'default').map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// `satisfies` (not a `Record<string, …>` annotation) so the KEY SET survives as
// a literal union — that union is what makes `WIDGET_LABELLING` below exhaustive
// BY CONSTRUCTION: adding a widget here without deciding how the host's label
// reaches it is a compile error, not a silent fall-through to the dangling-`for`
// path (objectui#4871, the registry gate ruled jointly with objectui#4857).
export const WIDGETS = {
  'ref:object': RefObjectWidget,
  'ref:component': RefComponentWidget,
  'ref:dataset': RefDatasetWidget,
  'ref-multi:permission': RefMultiPermissionWidget,
  'ref-multi:capability': RefMultiCapabilityWidget,
  'ref-multi:skill': RefMultiSkillWidget,
  'filter-mode': FilterModeWidget,
  'object-selector': ObjectSelectorWidget,
  'field-selector': FieldSelectorWidget,
  'field-ref': FieldRefWidget,
  'field-multi': FieldRefMultiWidget,
  'action-multi': ActionMultiWidget,
  'filter-builder': FilterBuilderWidget,
  'view-ref': ViewRefWidget,
  'icon': IconPickerWidget,
  'color-picker': ColorSwatchGroupWidget,
  'color-input': ColorInputWidget,
  'condition': ConditionWidget,
  'master-detail': MasterDetailWidget,
  'string-tags': StringTagsWidget,
  'related-list-entries': RelatedListEntriesWidget,
  'multiselect': MultiSelectWidget,
  'code': CodeWidget,
  'secret': SecretWidget,
  'dynamic-config': DynamicConfigWidget,
  'field-history': FieldHistoryWidget,
  'caller-check': CallerCheckWidget,
  'knowledge-retrieval-mode': KnowledgeRetrievalModeWidget,
  'tool-binding': ToolBindingWidget,
  'tool-parameters': ToolParametersWidget,
} satisfies Record<string, WidgetRenderer>;

/** Every key of {@link WIDGETS}, as a literal union. */
export type RegisteredWidgetKey = keyof typeof WIDGETS;

/**
 * The labelling vocabulary this host implements, DERIVED from the repo-wide
 * declaration type rather than restated (`RegistryComponentMeta['labelling']`,
 * objectui#3961 → #4857 → #4871's joint ruling: no host may keep a local
 * variant of it).
 *
 * `'display'` is excluded on a MEASURED basis, not an editorial one: every one
 * of this registry's widgets is an editable control or an editable composite —
 * none is the "pure display in every state" case `'display'` names, so this host
 * has no display CHANNEL to route one to. Excluding it here means adding such a
 * widget is a compile error at the declaration, pointing at the host that must
 * grow the `#4788` wrapper first — instead of a `'display'` declaration silently
 * degrading to the group channel and naming nothing (a widget declared
 * `'display'` spreads no props, so an `aria-labelledby` handed to it lands
 * nowhere). Deriving by `Exclude` keeps the vocabulary single-sourced: rename or
 * re-spell a member in `packages/core` and this stops compiling.
 */
export type WidgetLabelling = Exclude<NonNullable<RegistryComponentMeta['labelling']>, 'display'>;

/**
 * How the HOST's visible label reaches each registered widget — the reviewed
 * table that replaced twenty scattered per-widget judgements (objectui#4871,
 * maintainer ruling of 2026-08-17, point 1: ledger first, then declare).
 * (Nineteen before the `color-picker` split; objectui#4871's own body says
 * "17", which the ledger corrected — see the PR.)
 *
 * Measured on real `SchemaForm` renders at `167ec42e7`, both states, three
 * columns per widget: does the host `for` RESOLVE and to a LABELABLE element /
 * is the rendered face labelable at all / does the group have an accessible
 * name. The ledger is in the PR body; the three readings that decided a
 * classification are called out on the widgets themselves.
 *
 * ## `'control'` — the host's `<label for>` reaches a real labelable element
 *
 * The widget puts `id` on the ONE labelable element that is the field's primary
 * control, in EVERY branch it can render (loading, FAILED-catalog,
 * empty-catalog, read-only) —
 * and, on that SAME element, any `ariaLabelledBy` the host hands down
 * ({@link controlNaming}, objectui#9889). The id is the `<label for>` channel
 * and the IDREF is the channel a host with NO label uses; a grid/table cell is
 * that host, so declaring `'control'` has never meant "reads no IDREF".
 * ⛔ Auxiliary affordances beside that control — a chip's remove button, a
 * reveal toggle, the hex mirror beside a colour input — are EXEMPT and keep
 * their own names; they are not what the field's label names, and re-naming
 * them after the column would leave a grid row full of controls that all
 * announce the same thing. "In every
 * branch" is the load-bearing half: `field-multi` and `action-multi` look like
 * this in the editable state and were measured DANGLING in the read-only one,
 * which is why they are NOT here.
 *
 * ⭐ The parenthetical is EXAMPLES, and the quantifier before it is the rule —
 * settled on the record by objectui#9931, which read the two apart because the
 * catalog-FAILURE arm was not in the list. Read as exhaustive, the list would
 * make this table's own declaration false about widgets it names, and it would
 * contradict the membership test the paragraph above applies: `field-multi` and
 * `action-multi` are excluded for dangling in ONE arm — whichever arm that
 * happens to be, not one of three enumerated ones. The failure branch is named
 * in the list now so no later reader has to re-derive that; the rule it glosses
 * is unchanged, and no widget's declaration moved. ⛔ The list is still not the
 * scope — the instrument that re-derives which branches every `'control'`
 * widget actually names is
 * `SchemaForm.controlWidgetFailureArmNaming-9931.test.tsx`, which takes its
 * population from this table rather than from any list in prose.
 *
 * ## `'group'` — no `<label for>` can reach it; the WIDGET answers by IDREF
 *
 * Two shapes, one declaration, exactly as `packages/fields`' own table splits
 * them (objectui#4857):
 *
 *  - real composites — `filter-mode` (mode radiogroup + field/tab pickers),
 *    `master-detail` (a table of per-cell inputs), `condition` (predicate rows),
 *    `dynamic-config` (a driver-shaped sub-form), `field-multi` / `action-multi`
 *    (an ordered set with reorder/remove buttons plus an auxiliary add picker),
 *    `ref-multi:permission` (a list of names with remove buttons plus an
 *    auxiliary add control, objectui#12126);
 *  - single non-labelable surfaces — `color-picker`'s `div[role="radiogroup"]`,
 *    `multiselect`'s `div[role="group"]` of checkbox buttons, and `code`, whose
 *    only focusable is Monaco's internal textarea that this widget never renders.
 *
 * The host publishes its label's `id`, drops the `for` (inert on a container,
 * and a second broken channel beside a working one — objectui#3978/#4010), and
 * hands the id down as `ariaLabelledBy`; the widget puts it on the surface that
 * IS the field.
 */
export const WIDGET_LABELLING: Record<RegisteredWidgetKey, WidgetLabelling> = {
  'ref:object': 'control',
  'ref:component': 'control',
  'ref:dataset': 'control',
  'ref-multi:permission': 'group',
  'ref-multi:capability': 'group',
  'ref-multi:skill': 'group',
  'filter-mode': 'group',
  'object-selector': 'control',
  'field-selector': 'control',
  'field-ref': 'control',
  'field-multi': 'group',
  'action-multi': 'group',
  'filter-builder': 'control',
  'view-ref': 'control',
  'icon': 'control',
  'color-picker': 'group',
  'color-input': 'control',
  'condition': 'group',
  'master-detail': 'group',
  'string-tags': 'control',
  'related-list-entries': 'control',
  'multiselect': 'group',
  'code': 'group',
  'secret': 'control',
  'dynamic-config': 'group',
  'field-history': 'control',
  'caller-check': 'control',
  'knowledge-retrieval-mode': 'control',
  // objectstack#40519 — both are composites (pickers, mapping rows, add
  // controls), named by IDREF on their `role="group"` container.
  'tool-binding': 'group',
  'tool-parameters': 'group',
};

/**
 * The declared labelling of a widget key, for the host's channel decision.
 * An UNREGISTERED key (a passthrough hint, a third-party name) resolves to
 * `'control'` — byte for byte what `FieldRow` emitted before the
 * declaration existed.
 */
export function widgetLabelling(widget: string | undefined): WidgetLabelling {
  if (!widget) return 'control';
  return WIDGET_LABELLING[widget as RegisteredWidgetKey] ?? 'control';
}

/**
 * Does a form layout declare `widget` on any of its fields — in a section, in a
 * legacy `groups` entry, or on a sub-field of a composite or repeater row
 * (objectui#12126)?
 *
 * A host asks this before it loads a catalog only that widget reads, so the
 * request is sent for the forms that use the catalog and for no other. Typed on
 * {@link RegisteredWidgetKey}: a host asks about a widget this registry renders.
 */
export function formDeclaresWidget(form: FormViewSpec | undefined, widget: RegisteredWidgetKey): boolean {
  const declares = (fields: Array<string | FormFieldSpec> | undefined): boolean =>
    (fields ?? []).some((f) => typeof f !== 'string' && (f.widget === widget || declares(f.fields)));
  return [...(form?.sections ?? []), ...(form?.groups ?? [])].some((s) => declares(s.fields));
}

/* -------------------------------------------------------------------------- */
/* CodeWidget — Monaco editor (textarea fallback) for `type: 'code'` fields   */
/* -------------------------------------------------------------------------- */

/**
 * Infer language from fieldSpec.language → schema.format → field name.
 */
function inferCodeLanguage(fieldSpec?: WidgetProps['fieldSpec'], schema?: Record<string, any>): string {
  if (fieldSpec?.language) return fieldSpec.language;
  if (typeof schema?.format === 'string') {
    const f = schema.format.toLowerCase();
    if (f === 'sql' || f === 'javascript' || f === 'typescript' || f === 'json' || f === 'yaml' || f === 'html' || f === 'css' || f === 'python') return f;
  }
  // Common hook/action field name heuristics
  const name = fieldSpec?.field?.toLowerCase() ?? '';
  if (name.includes('sql') || name === 'query') return 'sql';
  if (name === 'source' || name === 'body' || name === 'script' || name === 'handler') return 'javascript';
  if (name === 'expression' || name === 'predicate' || name === 'formula' || name === 'condition') return 'javascript';
  return 'javascript';
}

const LazyCodeEditor = React.lazy(() =>
  import('@object-ui/plugin-editor').then((m) => ({ default: m.CodeEditorRenderer })),
);

/**
 * The one language whose slot is an ADR-0089 expression (objectui#10963). A form
 * row declares it (`type: 'code'`, `language: 'expression'`) over a spec slot
 * that persists as the `{ dialect, source, … }` envelope, so the editor text is
 * the envelope's `source` and an edit goes back through the shared read/write
 * pair, exactly as `ConditionWidget` does (objectui#3218).
 *
 * Keyed on the DECLARED language and nothing else. Every other language keeps
 * the plain string path, and a stored value's shape is never sniffed: a row
 * that holds an expression but declares another language is a producer defect
 * to fix in its form, not a guess to make here.
 */
const EXPRESSION_LANGUAGE = 'expression';

export function CodeWidget({
  schema,
  value,
  onChange,
  readOnly: readOnlyField,
  fieldSpec,
  ariaLabelledBy,
}: WidgetProps) {
  const locale = useMetadataLocale();
  const bundled = useBundledScript(value, { readOnly: readOnlyField, locale });
  const readOnly = readOnlyField || bundled.locked;
  const language = inferCodeLanguage(fieldSpec, schema);
  const isExpression = language === EXPRESSION_LANGUAGE;
  // Expression slot: `expressionSource` never stringifies an envelope into
  // `[object Object]`, and `writeExpressionSource` keeps its `dialect` / `meta`
  // (a cleared editor writes `undefined`, as `ConditionWidget` does).
  const editorText = isExpression
    ? expressionSource(value)
    : typeof value === 'string' ? value : (value == null ? '' : String(value));
  const commit = (next: string | undefined): void =>
    onChange(isExpression ? writeExpressionSource(value, next ?? '') : (next ?? ''));
  // Monaco's core is a lazy chunk of the host's own build. Where it cannot be
  // fetched the editor never paints, so this widget reads the page's one
  // loader probe that the source editors read (objectui#11800) and renders a
  // plain textarea instead (objectui#11858). The editor is mounted
  // only once the probe has resolved: mounted earlier, its own `loader.init()`
  // on a failing install logs a second report and leaks an uncaught rejection.
  const [monacoStatus, containerRef] = useMonacoFallback();
  const loadingEditor = (
    <div className="h-[280px] flex items-center justify-center text-xs text-muted-foreground">
      {t('engine.form.loadingEditor', locale)}
    </div>
  );
  return (
    // The editor's own focusable is Monaco's internal textarea — this widget
    // never renders it and cannot put the host id on it, so a `<label for>` can
    // never reach the editing surface. Named by IDREF instead (objectui#4871).
    <div className="rounded-md border border-border/50 overflow-hidden" role="group" aria-labelledby={ariaLabelledBy}>
      <div className="flex items-center justify-between px-2 py-1 bg-muted/40 border-b border-border/30 text-[10px] font-mono text-muted-foreground">
        <span>{language}</span>
        {readOnly && <span>{t('engine.form.readOnly', locale)}</span>}
      </div>
      {bundled.note}
      <div ref={containerRef}>
        {monacoStatus === 'unavailable' ? (
          // The fallback is this widget's own element, so it takes the same
          // IDREF as the group. It edits the same text and writes through the
          // same `commit` as the editor: a string, or the expression envelope.
          <textarea
            value={editorText}
            onChange={(e) => commit(e.target.value)}
            readOnly={readOnly}
            spellCheck={false}
            aria-labelledby={ariaLabelledBy}
            className="block h-[280px] w-full resize-y bg-background p-3 font-mono text-xs leading-relaxed outline-none"
          />
        ) : monacoStatus === 'loading' ? (
          loadingEditor
        ) : (
          <React.Suspense fallback={loadingEditor}>
            <LazyCodeEditor
              schema={{
                type: 'code',
                language,
                theme: 'vs-dark',
                height: '280px',
                readOnly,
              }}
              value={editorText}
              onChange={commit}
            />
          </React.Suspense>
        )}
      </div>
    </div>
  );
}
