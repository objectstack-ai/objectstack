/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Input,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  cn,
  EmptyValue,
  hasDeclaredVisibilityGate,
  resolveIcon,
  Skeleton,
  useIsMobile,
  RelatedCountStore,
  ObjectIconTile,
  RecordHeaderBarContext,
  toast,
  GridLongTextProvider,
} from '@object-ui/components';
import { SchemaRenderer, ActionCtxReact, useCapabilityGate, useCondition, toPredicateInput, useSettledSchema, useFilterScope, useResolvedFilter, usePredicateScope, classifyLoadError, answeredLoadFailure, saveOutcomeMessage, apiMethodRefusalMessage, declaredUserMessage, extractWriteErrorMessage, isExternalWriteRefusal, serverFaultMessage, type LoadErrorKind, type RelatedRowActionDef } from '@object-ui/react';
import {
  Plus,
  ExternalLink,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ChevronDown,
  Inbox,
  AlertTriangle,
  ShieldAlert,
  RotateCw,
  Maximize2,
  Link2,
  Upload,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DataSource, FieldMetadata } from '@object-ui/types';
import type { LookupFilterEntry, RelatedListRecordLink } from '@objectstack/spec/data';
import type { ViewFilterElement } from '@objectstack/spec/ui';
import { RICH_TEXT_FIELD_TYPES, getCellRenderer, resolveCellRendererType, RecordPickerDialog, lookupFiltersToRecord, deriveLookupColumns, MaskedCellRenderer, RecordHoverCard, ReferenceReadsContext, coerceToSafeValue, formatCurrency } from '@object-ui/fields';
import {
  fieldStaticallyReadOnlyByHand,
  buildExpandFields,
  columnRequestField,
  collectPredicateFieldRefs,
  columnIdentity,
  columnHeader,
  compareByOptionOrder,
  compareSortValues,
  declaredNameField,
  deriveTitleField,
  getRecordDisplayName,
  getSortValue,
  isEmptyValue,
  isExpandableFieldType,
  isPlatformSortableField,
  isUnmaterializedFieldType,
  listViewPredicates,
  optionRanksOf,
  parentRelationshipFieldDef,
  parseRelatedColumn,
  relatedCreateVisible,
  type FieldContainerLike,
  PLATFORM_RECORD_COLUMNS,
  shownQuantityUnitReads,
  withObjectUnitCode,
  recordDisplayValueAt,
  singleChoiceOptions,
  resolveNameField,
  composeParentScopeFilter,
  isMultiValueRelationship,
  leadWithNameField,
  mergeFilterNodes,
  readObjectSortability,
  filterRefusalSubject,
  toFilterNodeSafely,
  userActionPredicates,
  resolveAffordance,
  deletesOwnRowsOnly,
  ownRowDeleteField,
  ownRowDeleteOf,
  isDeadlineSettled,
  isActionSwitchedOff,
  nullLabelOf,
  ActionRunner,
  type ActionContext,
  type ActionDef,
  type ActionResult,
  type FilterNode,
  withHeaderSortPick,
  bulkDeleteRefusalLines,
  refusalToast,
  formatDate,
  toDisplayDate,
  withoutOfferedCompany,
} from '@object-ui/core';
import { useSafeFieldLabel, useRecordContext, useRecordPagePreferences, type RelatedListPreference } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { useObjectLabel, useDisplayLocale, useLocalization, resolveFieldCurrency, recordCurrencyField, recordCurrencyPath, recordCurrencyReadField, withFollowedParent } from '@object-ui/i18n';
import { useDetailTranslation } from './useDetailTranslation';
import { isComputedFieldType, isMaskedDetailFieldType } from './fieldEnrichment';
import {
  COMPACT_RELATED_ROWS,
  RELATED_CARD_DROP_LINE,
  RELATED_TAB_WINDOW,
  RecordBodyTablesContext,
  RelatedCardChromeContext,
  RelatedCardCountContext,
  RelatedEnlargeContext,
  RelatedListCompactContext,
  RelatedListConditionsSlotContext,
  RelatedListEnlargedContext,
  RelatedListTotalReportContext,
  useSeenOnce,
} from './relatedListCompact';
import { relatedCardId } from './synth/relatedArrangement';
import { relatedTabConditionsChanged, useRelatedTabConditions } from './relatedTabConditions';
import { RelatedCardMenu, RelatedPanelHandle } from './RelatedCardMenu';
import { RelatedImportButton } from './RelatedImportButton';
import { RelatedPhoneActions } from './RelatedPhoneActions';
import { RelatedTabMenu, type RelatedHeadEntry } from './RelatedTabMenu';
import { LINES_FRAME, LINES_TABLE, relatedListFace, type RelatedListVariant } from './relatedListFace';
import { drawsFigures } from './relatedColumnAlign';
import { normalizeSortSpec } from './relatedListSort';
import { dependsOnFromParent } from './relatedParentScope';
import { sameRelatedRows, useRelatedReader } from '@object-ui/react';
import { useRelatedCardTitleField } from './relatedCardTitle';
import { useRelatedDeleteCopy } from './relatedDeleteCopy';
import { RelatedRowLinkCell, drawsOwnLink, rowLinkFieldOf, useRelatedRowLink } from './relatedRowLink';
import { bareReferences, readReferenceNames, referenceReadsOf, withSettlement, type ReferenceAnswers } from './referenceNameRead';
import { detectStatusField } from '@object-ui/types';

export interface RelatedListProps {
  title: string;
  type: 'list' | 'grid' | 'table';
  api?: string;
  data?: any[];
  schema?: any;
  columns?: any[];
  className?: string;
  /** The list's own surface: a card, or none ({@link relatedListFace}). Default `card`. */
  variant?: RelatedListVariant;
  dataSource?: DataSource;
  /** Object name for i18n field label resolution */
  objectName?: string;
  /** Callback when "New" button is clicked */
  onNew?: () => void;
  /**
   * [#4646] Render "New" GREYED rather than clickable. Supplied by the host
   * alongside `onNew` when the create affordance exists for this list but its
   * `userActions.create.disabledWhen` predicate answers true for the record in
   * scope (the parent record, on a record page's related list).
   *
   * Deliberately distinct from omitting `onNew` — which HIDES the button. Same
   * hidden-vs-disabled split the row Edit/Delete predicates have had since
   * objectui#2614.
   */
  newDisabled?: boolean;
  /**
   * Callback when "Import" is clicked (objectstack#42538): the host opens the
   * import wizard with this list's relationship already filled in. Drawn
   * beside New on every face of the list; absent, there is no Import.
   */
  onImport?: () => void;
  /** Render "Import" greyed, as {@link newDisabled} does "New". */
  importDisabled?: boolean;
  /** Callback when "View All" button is clicked */
  onViewAll?: () => void;
  /** Callback when a row Edit action is clicked */
  onRowEdit?: (row: any) => void;
  /** Callback when a row Delete action is clicked */
  onRowDelete?: (row: any) => void;
  /**
   * The server refuses this reader any row put under the parent record
   * (objectstack#46763), so the list derives no picker for it either. An
   * authored `add` is its host's to leave out.
   */
  addWithheld?: boolean;
  /** …and refuses them every edit of the rows, so no cell opens for editing. */
  rowEditWithheld?: boolean;
  /**
   * Add-existing-via-picker config (generic m2m/junction assignment). When set,
   * the toolbar shows an "Add" button that opens a record picker on
   * `picker.object`; selecting records creates link rows in this list's `api`
   * object as `{[referenceField]: parentId, [linkField]: <pickedId>}` (junction
   * case), or — when `linkField` is omitted — re-parents the picked child by
   * setting its `referenceField` to `parentId` (1:m case). Server-side rules on
   * insert (e.g. the AI-seat cap) surface as an inline error.
   *
   * `picker.filter` restricts which records the dialog offers, and is typed as
   * the spec's own `ViewFilterElement[]` rather than `any` (#3831): it goes to
   * `RecordPickerDialog`'s `baseFilter` VERBATIM, so the authored vocabulary is
   * the one enforced — a looser type here is where a wrong shape would hide.
   * The element is a flat rule or an any-of group `{ or: [rule, ...] }`
   * (objectstack#28020, #28462); the dialog lowers both through
   * `toFilterNodeSafely`.
   */
  add?: {
    picker: {
      object: string;
      valueField?: string;
      labelField?: string;
      filter?: ViewFilterElement[];
    };
    linkField?: string;
    label?: string;
  };
  /**
   * Callback when a row is clicked (opens record detail).
   *
   * TWO parameters since objectui#9357, and the second is not decoration: this
   * prop reaches `useNavigationOverlay` as its `onRowClick`, and `handleClick`
   * invokes it as `onRowClick(record, event)` — the modifier payload a host
   * needs to implement Cmd/Ctrl/middle-click for itself. Declaring one
   * parameter hid the second on the ONE line a host reads. Spelled `any` and
   * not `HandleClickModifiers` for the reason objectui#9341 measured on
   * `ObjectKanbanSchema.onCardClick`: that interface lives in
   * `@object-ui/react`, the published twins in `@object-ui/types` may not name
   * it, and a host that discovered the payload from the implementation
   * annotated it `React.MouseEvent` — which a narrower declaration refuses
   * contravariantly. `BaseSchema`'s own `onClick` / `onChange` / `onSubmit`
   * already use this spelling for exactly this situation.
   *
   * The THIRD parameter (objectstack#26679) is the rows the list shows at the
   * moment of the click, in its order — the clicked row's siblings, which a
   * host that opens the row in a drawer steps through with ↑ ↓.
   */
  onRowClick?: (row: any, event?: any, rows?: readonly any[]) => void;
  /**
   * The lookup whose record a row leads to, in place of its own
   * (objectstack#46178, `./relatedRowLink`): from the first column, from a
   * press on the row and from a phone's whole card. A row whose lookup is
   * empty, or names a record the reader may not open, leads to itself. Every
   * row's menu then offers Open, the row's own record ({@link onRowClick}).
   */
  recordLink?: RelatedListRecordLink;
  /**
   * Child-object row actions (`locations` `record_row`, or `record_related`
   * inside a parent record — objectui#11270), already localized by the host.
   * Rendered in each row's overflow menu alongside Edit/Delete.
   */
  rowActions?: RelatedRowActionDef[];
  /** Execute one of {@link rowActions} against the clicked row. */
  onRowAction?: (action: RelatedRowActionDef, row: any) => void | Promise<void>;
  /**
   * Child-object list actions (`locations: ['list']`), already
   * localized by the host. Rendered as header buttons next to Add/New —
   * e.g. `invite_user` on an organization's Invitations list.
   */
  toolbarActions?: RelatedRowActionDef[];
  /** Execute one of {@link toolbarActions} (no row context). */
  onToolbarAction?: (action: RelatedRowActionDef) => void | Promise<void>;
  /**
   * Field names this list must never show, whatever decided its columns
   * (objectui#9053).
   *
   * The block-level authoring preference `record:related_list` reads as
   * `redactFields`, pushed down to the component that actually decides
   * columns. It used to be applied only where the block could apply it — over
   * the AUTHORED `columns` array — and this component has two more paths that
   * decide columns on their own (`highlightFields` prominence and the
   * heuristic field walk), which that list never reached. Redacting EVERY
   * authored column therefore emptied the array, the empty array read as "no
   * columns were authored", and the derived set brought the redacted field
   * straight back: applying the control maximally switched it off.
   *
   * ⚠️ This is an AUTHORING preference, not the permission boundary. Field
   * security is enforced independently and unconditionally through
   * `perms.checkField(..., 'read')` on every path below; a field that must be
   * unreachable belongs in FLS, not here.
   */
  redactFields?: string[];
  /** Maximum number of columns to auto-generate. Default 6. */
  maxColumns?: number;
  /** Page size for pagination (enables pagination when set) */
  pageSize?: number;
  /**
   * Initial sort applied while the user hasn't clicked a column sort — the
   * spec `RecordRelatedListProps.sort` shape (`'field'` / `'-field'` string or
   * `[{field, order}]`). On the auto-fetch path this becomes the server
   * `$orderby`, keeping page windows deterministic.
   */
  defaultSort?: string | Array<{ field: string; order: 'asc' | 'desc' }>;
  /**
   * Render the standalone row of sort buttons above the list.
   *
   * Only meaningful for a `list` (`data-list`) related list, which has no
   * column headers to click. A `grid`/`table` one sorts through its table
   * headers, which are live regardless of this flag — they always were, and
   * since objectui#3106 they sort the collection rather than the page, so the
   * button row above them would be a second control over the same order.
   *
   * A masked column (a `password` / `secret` field, or any column while the
   * object's field types are still unknown) gets no button (objectui#10728).
   *
   * @default false
   */
  sortable?: boolean;
  /**
   * The list's OWN scope filter — spec `RecordRelatedListProps.filter`
   * ("Additional filter criteria for related records"), which had no read site
   * on this component at all until objectstack#7118: the query was built from
   * `{ [referenceField]: parentId }` alone, so an authored `filter` (and the
   * FILTER half of a `dataSource` binding's saved view) was accepted by every
   * gate and silently dropped — the list answered wider than the metadata asked.
   *
   * ANDed with the parent-relationship condition, never substituted for it:
   * "additional" means it may only narrow this parent's children. That is also
   * why it is not routed through `data-table`'s `lookupFilters` — those render
   * as filter-bar rows the user can edit, which demotes the author's constraint
   * to a suggestion (#3831 argued this for `add.picker.filter`; it holds harder
   * for the list's own scope).
   *
   * Two shapes arrive, both produced by our own layers: the spec vocabulary
   * (`ViewFilterElement[]`: flat rules and any-of `{ or }` groups,
   * objectstack#28462) as authored, and an ObjectQL AST node as composed by
   * `ElementDataSourceGate` (which ANDs component/view/binding filters through
   * `mergeFilterNodes` before this component ever sees them). Both are lowered
   * here through that same single sink — the repo's one filter→wire exit — so no
   * second conversion dialect appears.
   */
  filter?: ViewFilterElement[] | FilterNode;
  /**
   * Enable text filtering. The box keeps a row when a column the list shows
   * contains the term; a masked column (a `password` / `secret` field, or any
   * column while the object's field types are still unknown) and a field no
   * column shows are not searched (objectui#10728).
   */
  filterable?: boolean;
  /** Whether the card is collapsible */
  collapsible?: boolean;
  /** Whether the card starts collapsed (requires collapsible=true) */
  defaultCollapsed?: boolean;
  /**
   * Foreign-key field name on child records pointing back to the parent.
   * The renderer hides this column from the table and from the schema-derived
   * column list, since the parent record is already implicit context.
   * Used in combination with `parentId` to scope the auto-fetch query — its
   * ARITY on the child object decides how that condition is compiled, see
   * `parentId` below.
   */
  referenceField?: string;
  /**
   * Primary-key value of the parent record. When both `parentId` and
   * `referenceField` are set, the auto-fetch query is scoped to this parent's
   * children so only true children are returned. Without this scope the list
   * would dump the entire target object table.
   *
   * The condition is compiled to match the relationship field's ARITY on the
   * child object (objectui#7299), because the two arities are two different
   * questions about the stored value:
   *
   *   - single-valued → `$filter: { [referenceField]: parentId }` — equality,
   *     byte for byte what this component has always sent;
   *   - `multiple: true` → `$filter: { [referenceField]: { $contains: parentId } }`
   *     — MEMBERSHIP, because the stored value is an ARRAY of ids and equality
   *     asks whether the whole array IS one id.
   *
   * The verdict is `@objectstack/spec/data`'s own `isMultiValueField`, not a
   * local rule, and it is reached through `@object-ui/core`'s
   * {@link composeParentScopeFilter} — the ONE compiler of this condition,
   * shared with the tab-badge count probe that used to carry a second one
   * (objectui#8882).
   */
  parentId?: string | number;
  /** Lucide icon name (kebab-case) to render next to the section title. */
  icon?: string;
  /**
   * Told whether this list is EMPTY once its read has answered: `true` for no
   * records, `false` for records (or a refused filter, which draws its own
   * state), `null` while a read is in flight. `record:related_list` reads it
   * to fold the empty lists of a stack into one line (#25895); the list
   * itself draws exactly the same either way.
   */
  onEmptyChange?: (empty: boolean | null) => void;
}

/**
 * Resolve an authored Lucide icon name to the React component, falling back to
 * `Inbox` when the name is missing or unknown.
 *
 * objectui#5935: the NORMALISATION moved to the one seam (`resolveIcon` from
 * `@object-ui/components`). This file used to carry its own tokeniser and NO
 * rename map, so `home` missed here and resolved on four other surfaces; it now
 * resolves everywhere. Widening only — no record key contains `_`, whitespace
 * or `-`, so the old resolving set is a strict subset of the new one.
 *
 * ⛔ The `Inbox` fallback stays HERE, at the call site, and is not a parameter
 * of the seam (maintainer ruling 2026-09-03, objectui#5935, option C): the seam
 * answers `name -> component | null`, and what a surface draws for `null` is
 * that surface's own business. Both readers of this function render a glyph
 * unconditionally, so it keeps returning a component rather than `null`.
 */
function resolveIconComponent(name: string | undefined): LucideIcon {
  return resolveIcon(name) ?? Inbox;
}

// The sort normalizer lives in its own module so the side-effect-free
// `/core` subpath can export it without this component.
export { normalizeSortSpec };

/** The permission context this component reads field-level security from. */
type FieldReadPolicy = ReturnType<typeof usePermissions>;

/**
 * The field the mobile card gallery draws as each card's cover. It is handed
 * to the `object-gallery` node explicitly as `gallery.coverField`, and the
 * `$select` projection asks for it from this same constant (objectui#10186),
 * so the field the card reads and the field the request carries cannot drift
 * apart. The value is `ObjectGallery`'s own default, so the cover is unchanged.
 */
/**
 * The action context a component reading `useAction()` gets when no
 * `ActionProvider` is above it: a local runner, in the shape `useAction()`'s
 * own fallback returns. The enlarged grid's routed context
 * (`enlargedGridActions`) hands every dispatch that is not this list's row
 * action to it, so the grid behaves under the routed context exactly as it
 * would have without one.
 */
function localActionContext(runner: ActionRunner): React.ContextType<typeof ActionCtxReact> & object {
  return {
    execute: (action, callContext) => runner.execute(action, callContext),
    executeChain: (actions, mode) => runner.executeChain(actions, mode),
    loading: false,
    error: null,
    result: null,
    runner,
    updateContext: (ctx) => runner.updateContext(ctx),
  };
}

const MOBILE_GALLERY_COVER_FIELD = 'image';

/**
 * The cell a WITHHELD column draws (objectui#10657): the mask, never the
 * value. See `tableColumns` for when a column is withheld. Module-level, so
 * the column keeps one `cell` identity across renders.
 */
function withheldCell(value: unknown): React.ReactElement {
  return React.createElement(MaskedCellRenderer, { value });
}

/**
 * The key this component DRAWS a column through: the table library's
 * `accessorKey` first, then the shared metadata reader. Every column gate below
 * resolves identity this way, because a column refused under one reading and
 * drawn under another is the defect objectui#9053 recorded.
 */
function drawnColumnKey(c: unknown): string | undefined {
  const key = (c as { accessorKey?: unknown } | null | undefined)?.accessorKey || columnIdentity(c);
  return key ? String(key) : undefined;
}

/**
 * The field of the related object a drawn column reads, which is what the gates
 * below judge. A column's own key, except for a column showing a field of a
 * further record (`<lookup>.<field>`): that one stands and falls with its
 * lookup.
 */
function readColumnKey(c: unknown, fields: FieldContainerLike): string | undefined {
  const key = drawnColumnKey(c);
  return columnRequestField(key, fields) ?? key;
}

/** The column keys a content key from `unmaskedColumnKeysKey` lists (objectui#10728). */
function readColumnKeys(contentKey: string): string[] {
  return JSON.parse(contentKey) as string[];
}

/**
 * The three column gates of the AUTHORED path, as plain functions so that the
 * columns `effectiveColumns` draws and the `$select` the auto-fetch sends
 * (objectui#10186) are judged by ONE spelling of each gate, not two that can
 * drift apart. Each fails OPEN on a column it cannot name, as it always has.
 *
 * FLS: drop the columns the principal cannot read on the related object. An
 * unanswered policy (`isLoaded` false) filters nothing.
 */
function keepReadableColumns<T>(
  cols: T[], perms: FieldReadPolicy, objectName: string, fields: FieldContainerLike,
): T[] {
  if (!perms?.isLoaded || !objectName) return cols;
  return cols.filter((c) => {
    const key = readColumnKey(c, fields);
    if (!key) return true;
    return perms.checkField(objectName, key, 'read');
  });
}

/**
 * Drop the parent foreign key: the parent record is already the context. A
 * column showing a field of the parent THROUGH that key goes with it: it could
 * only repeat, on every row, a value of the record the page is about.
 */
function dropParentKeyColumn<T>(cols: T[], referenceField: string | undefined, fields: FieldContainerLike): T[] {
  return referenceField ? cols.filter((c) => readColumnKey(c, fields) !== referenceField) : cols;
}

/** What a row must carry for the currency of the amount `key` names (ADR-0144 D2), in either container shape. */
function currencyReadOf(fields: FieldContainerLike, key: string): ReturnType<typeof recordCurrencyReadField> {
  return recordCurrencyReadField(parentRelationshipFieldDef(fields, key) as Parameters<typeof recordCurrencyReadField>[0]);
}

/** Drop the columns the block redacts (objectui#9053) — an authoring preference. */
function dropRedactedColumns<T>(cols: T[], redacted: ReadonlySet<string>, fields: FieldContainerLike): T[] {
  if (redacted.size === 0) return cols;
  return cols.filter((c) => {
    const key = readColumnKey(c, fields);
    return !(key && redacted.has(key));
  });
}

/**
 * Whether one `list` action of a related-list header (e.g. "Invite
 * User" on an organization's Invitations list) is shown: its `visible` CEL
 * predicate, evaluated with a hook (`useCondition`). Asked by one component per
 * action, so that no hook runs inside a `.map()`.
 *
 * The SAME bridge (`RelatedRecordActionsBridge.deriveActions`) feeds both a
 * child object's row actions (`record_row`) and these header toolbar actions
 * (`list`), spreading each action's `visible` predicate through
 * untouched. The row path already honors `visible` (via the data-table's
 * `DataTableRowActionItem`); this brings the toolbar path to parity so e.g.
 * `invite_user` (`visible: "features.organization != false"`) hides when its
 * predicate is false. `features`/`user` resolve from the ambient
 * ExpressionProvider scope.
 *
 * The verdict fails CLOSED on a predicate that FAULTS (`throwOnError`), as
 * every action `visible` leg does (objectui#11212, Rider 1 of objectui#4421):
 * a precondition that cannot be evaluated — `current_user.can(…)` before the
 * permissions payload has loaded, an unbound root — hides the button and is
 * reported once, instead of showing an action whose guard is broken. This leg
 * used to fail SOFT to `true`.
 *
 * Whether a gate is DECLARED at all is asked with `hasDeclaredVisibilityGate`,
 * as every other member of the action family asks it (objectui#3812,
 * objectui#11244), never by truthiness: `visible: false` is a declared gate and
 * hides the button, while a blank predicate (`''`, whitespace) is no gate.
 */
function useToolbarActionShown(action: RelatedRowActionDef): boolean {
  const visiblePred = action.visible;
  // A toolbar action is list-level: there is no row to bind, so the context is
  // the ambient predicate scope alone.
  const isVisible = useCondition(toPredicateInput(visiblePred), undefined, {
    throwOnError: true,
    label: `related-list toolbar action "${action.name}" (visible)`,
  });
  return !hasDeclaredVisibilityGate(visiblePred) || isVisible;
}

/**
 * The toolbar actions that are shown, handed to `children` together: a phone's
 * head must know how many there are before it draws one. One component per
 * action, for the verdict is a hook.
 */
const ShownToolbarActions: React.FC<{
  actions: readonly RelatedRowActionDef[];
  shown?: readonly RelatedRowActionDef[];
  children: (shown: readonly RelatedRowActionDef[]) => React.ReactNode;
}> = ({ actions, shown = [], children }) =>
  actions.length === 0 ? <>{children(shown)}</> : (
    <ShownToolbarAction key={actions[0].name} action={actions[0]}>
      {(isShown) => (
        <ShownToolbarActions actions={actions.slice(1)} shown={isShown ? [...shown, actions[0]] : shown}>
          {children}
        </ShownToolbarActions>
      )}
    </ShownToolbarAction>
  );

const ShownToolbarAction: React.FC<{
  action: RelatedRowActionDef;
  children: (shown: boolean) => React.ReactNode;
}> = ({ action, children }) => <>{children(useToolbarActionShown(action))}</>;

/** One `list` action as a button; {@link useToolbarActionShown} says whether it is drawn. */
export const RelatedToolbarButton: React.FC<{
  action: RelatedRowActionDef;
  onToolbarAction: (action: RelatedRowActionDef) => void | Promise<void>;
}> = ({ action, onToolbarAction }) => {
  if (!useToolbarActionShown(action)) return null;
  const ActionIcon = action.icon ? resolveIconComponent(action.icon) : null;
  return (
    <Button
      variant={action.variant === 'primary' ? 'default' : 'outline'}
      size="sm"
      onClick={(e) => { e.stopPropagation(); void onToolbarAction(action); }}
      className="gap-1 h-11 sm:h-7 text-xs shadow-none"
      data-testid={`related-toolbar-action-${action.name}`}
    >
      {/* Dynamic icon resolution from Lucide, not component creation during render */}
      {/* eslint-disable-next-line react-hooks/static-components */}
      {ActionIcon && <ActionIcon className="h-3.5 w-3.5" />}
      {action.label || action.name}
    </Button>
  );
};

/**
 * The error a raw-URL read throws for a non-2xx answer (objectstack#26415).
 *
 * `fetch` RESOLVES on every HTTP status, so the legacy path used to parse the
 * error body as a result, find no rows in it and draw "no related records".
 * The thrown error carries what `@objectstack/client` decorates its own errors
 * with — the numeric `httpStatus`, the semantic `code`, the server's sentence
 * as `message`, the producer-marked `userMessage` — read from the same two
 * envelope spots (top level, and wrapped under `error`), so `classifyLoadError`
 * and `declaredUserMessage` judge it exactly as they judge an adapter failure.
 * No sentence in the body leaves `message` empty: the status alone is no
 * sentence, and the line then says the generic one.
 */
type ErrorEnvelope = { error?: unknown; code?: unknown; message?: unknown; userMessage?: unknown };
async function rawUrlReadFailure(res: Response): Promise<Error> {
  let body: ErrorEnvelope | null = null;
  try {
    body = (await res.json()) as ErrorEnvelope | null;
  } catch {
    // Not JSON: the status is all the server said.
  }
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
  const wrapped = body && typeof body.error === 'object' && body.error !== null ? (body.error as ErrorEnvelope) : null;
  return Object.assign(new Error(text(wrapped?.message) ?? text(body?.error) ?? text(body?.message) ?? ''), {
    httpStatus: res.status,
    code: text(body?.code) ?? text(wrapped?.code),
    userMessage: text(body?.userMessage) ?? text(wrapped?.userMessage),
  });
}

/** The rows of a `find` answer, bare or enveloped. */
function rowsOf(result: unknown): any[] {
  if (Array.isArray(result)) return result;
  const data = (result as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(data) ? data : [];
}

/**
 * What a failed related-list read says, per `classifyLoadError` kind. A list of
 * records says it in the list view's words: the `list.*` keys ListView's
 * load-failed panel renders, already in all ten packs. `message: null` means
 * the server's own sentence goes there when it answered with one.
 */
const LOAD_FAILED_COPY: Record<LoadErrorKind, { title: [string, string]; message: [string, string] | null }> = {
  forbidden: {
    title: ['list.loadErrorForbiddenTitle', 'You don’t have access'],
    message: ['list.loadErrorForbiddenMessage', 'You don’t have permission to view these records. Contact your administrator if you think you should have access.'],
  },
  unauthorized: {
    title: ['list.loadErrorUnauthorizedTitle', 'Sign in required'],
    message: ['list.loadErrorUnauthorizedMessage', 'Your session has expired or you are signed out. Sign in again to view these records.'],
  },
  'api-disabled': {
    title: ['list.loadErrorApiDisabledTitle', 'This object isn’t available through the API'],
    message: ['list.loadErrorApiDisabledMessage', 'This page can’t load its records because the object is not exposed through the API. That is a setting on the object itself, not a permission — an administrator has to enable API access for it before this page can work.'],
  },
  rejected: { title: ['list.loadErrorTitle', 'Couldn’t load records'], message: null },
  network: { title: ['list.loadErrorTitle', 'Couldn’t load records'], message: null },
};

/**
 * The one line a related list draws when its read FAILED (objectstack#26415),
 * in place of the "no related records" it used to draw. The refusal kinds say
 * the shared fixed sentence and never the server's text (a refused read does
 * not name what it cannot see), unless the producer marked a `userMessage` for
 * the reader; every other failure says the server's sentence when it gave one.
 * Retry for every kind but `api-disabled` and `forbidden`, whose verdicts a
 * retry cannot change — the ListView precedent.
 *
 * A `forbidden` read is not a failure of anything the reader did: it is drawn
 * as a quiet neutral line (`role="status"`, no destructive styling) and always
 * says the list's no-access sentence. A producer's `userMessage` on a 403 is
 * the generic action refusal ("...perform this action"), which reads as a
 * rebuke to someone who only opened the record to read it.
 *
 * `framed` is the list's own card: the line then keeps its tint and drops its
 * outline, so a failed list is one box too (objectstack#46172).
 */
const RelatedListLoadFailed: React.FC<{ error: unknown; onRetry: () => void; framed?: boolean }> = ({ error, onRetry, framed = false }) => {
  const { t } = useDetailTranslation();
  const kind = classifyLoadError(error);
  const copy = LOAD_FAILED_COPY[kind];
  const refused = kind === 'forbidden';
  // The server's own words when it answered — the rule the list page and the
  // record page share (`answeredLoadFailure`, objectstack#29704).
  const answer = copy.message ? null : answeredLoadFailure(error);
  const message =
    (refused ? null : declaredUserMessage(error))
    ?? (copy.message
      ? t(copy.message[0], { defaultValue: copy.message[1] })
      : answer?.message
        ?? t('list.loadErrorMessage', { defaultValue: 'Something went wrong while loading this data. Check your connection and try again.' }));
  const Icon = kind === 'network' || kind === 'rejected' ? AlertTriangle : ShieldAlert;
  return (
    <div
      role={refused ? 'status' : 'alert'}
      data-testid="related-list-load-failed"
      data-error-kind={kind}
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-3 py-2 text-sm',
        refused ? 'bg-muted/40' : 'bg-destructive/5',
        !framed && 'border',
        !framed && (refused ? 'border-border' : 'border-destructive/30'),
      )}
    >
      <Icon className={cn('h-4 w-4 shrink-0', refused ? 'text-muted-foreground' : 'text-destructive/70')} aria-hidden />
      <span className="font-medium">{t(copy.title[0], { defaultValue: copy.title[1] })}</span>
      <span className="min-w-0 text-muted-foreground">{message}</span>
      {answer?.code && (
        <code data-testid="related-list-load-failed-code" className="rounded bg-muted px-1 font-mono text-xs text-muted-foreground">
          {answer.code}
        </code>
      )}
      {kind !== 'api-disabled' && !refused && (
        <Button
          variant="outline"
          size="sm"
          className="ms-auto h-11 sm:h-7 gap-1 text-xs shadow-none"
          data-testid="related-list-load-failed-retry"
          onClick={(e) => { e.stopPropagation(); onRetry(); }}
        >
          <RotateCw className="h-3 w-3" aria-hidden />
          {t('list.retry', { defaultValue: 'Retry' })}
        </Button>
      )}
    </div>
  );
};

/*
 * The two-shape field lookup and the ARITY VERDICT that used to live here are
 * now `@object-ui/core`'s `parent-scope` seam (`composeParentScopeFilter` /
 * `isMultiValueRelationship`), imported above.
 *
 * They moved because this component was never the only reader of the question.
 * The related-list tab BADGE compiles the same parent-relationship condition,
 * it kept sending bare equality after objectui#7299 taught this file to compile
 * by arity, and objectui#8882 is the result: a multi-value related list that
 * renders its rows above a tab with no count at all.
 *
 * ⛔ Do not reintroduce a local arity rule here, however small — the warning
 * that stood at this spot still stands, and now names one more reader. This
 * component decides `$contains` vs `=` and the badge decides too; readers of
 * one question disagreeing is the whole defect class. Moving the decision to a
 * shared seam is NOT "putting a local rule one layer up" — the rule is still
 * the spec's, and there is now exactly one caller of it.
 *
 * ⚠️ What the seam does NOT buy is agreement with STORAGE. This spot used to
 * add that the driver refusing the query decides on that same
 * `isMultiValueField`. It does not (objectui#8937): `driver-sql` gates the
 * equality family on its own storage question, which reads `multiple` as truthy
 * on ANY type, so the two rules diverge for `master_detail` / `tree` / `text`
 * carrying `multiple: true`. The measured rule, the divergence and the upstream
 * card that owns which of them is right (objectstack#17469) are recorded on the
 * seam itself — `@object-ui/core`'s `parent-scope` — so one place answers it.
 */

/**
 * The column types a body table totals, and ONLY when a roll-up declares the
 * column additive (objectstack#29943, objectstack#39800). The type alone
 * cannot tell an additive column from one that is not: a `number` /
 * `integer` / `decimal` is as often an ordinal (a version number, an
 * instalment number) as a quantity — objectstack#27055 Target 8 summed both,
 * which printed 「版本号 10」 under versions v1–v4 — and a `currency` is as
 * often a rate (a unit price, a list price, a unit cost) as an amount, whose
 * sum is no figure at all. The parent's `sum` roll-up is the author's one
 * statement that a column adds up.
 */
const ROLLED_UP_FIELD_TYPES = new Set(['currency', 'number', 'integer', 'decimal']);

/**
 * A `sum` roll-up the record's own object declares over a column of this
 * child: a `summary` field on the parent whose `summaryOperations` sums
 * `field` of this child `object` — the author's own declaration that the
 * column adds up (objectstack#29943). Read off the parent schema the record
 * page already holds (`useRecordContext`), in either container shape the
 * metadata API serves.
 *
 * `sameRows` says whether the roll-up's value IS this list's total
 * (objectstack#35597): it sums every child row through this list's foreign key
 * with no `filter` of its own. A roll-up names that key by its
 * `relationshipField`. With none, the engine picks the key from the child's
 * whole definition (`summaryRelationOf`), and the one served here is not whole:
 * it leaves out the fields this reader may not see, so nothing here can say
 * which key was picked (objectstack#44748). A child with two keys to the same
 * parent would then draw the other key's roll-up under this list. Only for a
 * known key may the parent's stored figure stand for the list; otherwise
 * the column is still additive, and the server aggregates it over the list's
 * own condition.
 *
 * One unnamed roll-up has a known key: over a `record` amount that follows its
 * parent's currency, the engine admits a roll-up only through the
 * `master_detail` the amount follows (ADR-0144 D6,
 * `record-currency-aggregate-door.ts`), and the amount's own definition names it.
 */
interface RolledUpSum {
  readonly summaryField: string;
  readonly sameRows: boolean;
}

/** A field container in either shape the metadata API serves, as `[name, def]` pairs in declared order. */
function fieldEntriesOf(container: unknown): Array<[string | undefined, unknown]> {
  if (!container || typeof container !== 'object') return [];
  return Array.isArray(container)
    ? container.map((def) => [typeof (def as any)?.name === 'string' ? (def as any).name : undefined, def])
    : Object.entries(container as Record<string, unknown>);
}

function rolledUpSums(
  parentFields: unknown,
  childObject: string | undefined,
  referenceField: string | undefined,
  childFields: Record<string, any>,
): ReadonlyMap<string, RolledUpSum> {
  const out = new Map<string, RolledUpSum>();
  if (!childObject || !parentFields || typeof parentFields !== 'object') return out;
  const entries = fieldEntriesOf(parentFields);
  for (const [name, def] of entries) {
    const d = def as {
      type?: unknown;
      summaryOperations?: { object?: unknown; field?: unknown; function?: unknown; relationshipField?: unknown; filter?: unknown };
    } | null;
    const ops = d?.type === 'summary' ? d.summaryOperations : undefined;
    if (ops?.function !== 'sum' || ops.object !== childObject || typeof ops.field !== 'string' || ops.field === '') continue;
    const sameRows =
      typeof name === 'string' && name !== ''
      && referenceField !== undefined
      && (ops.relationshipField ?? recordCurrencyPath(childFields[ops.field])?.via) === referenceField
      && (ops.filter === undefined || ops.filter === null);
    const known = out.get(ops.field);
    if (!known || (!known.sameRows && sameRows)) out.set(ops.field, { summaryField: name ?? '', sameRows });
  }
  return out;
}

/** One figure of a body table's totals row, keyed by its column. */
interface BodyTableTotal {
  key: string;
  label: string;
  text: string;
}

/** How one additive column of a body table gets its total. */
interface BodyTableTotalPlan {
  key: string;
  label: string;
  /** The one currency every row is in, for a currency column. */
  currency?: string;
  /**
   * A currency column whose currency does not resolve (objectstack#35710): its
   * total is drawn the way its cells are, as an amount with no symbol.
   */
  amount?: true;
  /** The parent's stored roll-up, when it is this list's total (`RolledUpSum.sameRows`). */
  stored?: number;
}

/**
 * The totals row of a body table (objectstack#35597, under ADR-0035's
 * server-owned rollup): each additive column totalled over EVERY child row of
 * the list — the parent relationship AND the list's own declared filter, the
 * condition its rows are read by — never a sum of the rows on show, which a
 * row cap or a page holds only part of (objectstack#27055 drew 「本页合计」).
 *
 * Which columns are additive (objectstack#39800, narrowing objectstack#29943):
 * a `currency` / `number` / `integer` / `decimal` column ONLY when the record's
 * own object rolls it up with `sum` (`rolledUpSums`), and nothing else. A
 * currency column with no such roll-up — a unit price, a list price — is not
 * totalled, and a list whose parent rolls nothing up draws no totals row.
 *
 * A currency column that does total is totalled in its one currency: a
 * `fixed` code, the tenant default for `dynamic`, the parent's code for a
 * `record` amount that follows its parent; with none resolving, as an amount
 * with no symbol, as its cells draw (objectstack#35710).
 *
 * A `record` amount whose rows carry their own code (a sibling code field) is
 * never totalled: the engine refuses a `sum` roll-up over it at registration
 * (ADR-0144 D6, `record-currency-aggregate-door.ts`), so no parent can declare
 * it additive. Its consolidated figure is a roll-up over the stored
 * home-currency amount, a column of its own (D6).
 *
 * Where each total comes from:
 *
 *  - the parent's own `summary` field, when it sums the column over the same
 *    rows (`sameRows`) and the list declares no filter of its own — the
 *    engine keeps it current inside the write that moved the rows;
 *  - otherwise one aggregate over the list's condition through the data
 *    source's spec-shape `aggregate` (`POST /data/:object/query` with
 *    `aggregations`, `engine.aggregate`). No new endpoint. A `record` amount
 *    is never asked for: the engine refuses that sum, so with no stored figure
 *    its column draws no total.
 *
 * A data source with no `aggregate`, a read that fails, or a list not scoped
 * to a parent draws no totals at all rather than a client sum.
 */
function useBodyTableTotals(opts: {
  enabled: boolean;
  columns: any[] | undefined;
  objectSchema: any;
  childObject: string | undefined;
  dataSource: DataSource | undefined;
  referenceField: string | undefined;
  parentId: unknown;
  listFilterNode: Record<string, any> | FilterNode | undefined;
  filterKey: string;
  refreshKey: unknown;
}): BodyTableTotal[] {
  const { enabled, columns, objectSchema, childObject, dataSource, referenceField, parentId, listFilterNode, filterKey, refreshKey } = opts;
  // The totals format in the reader's display locale, never the machine's.
  const displayLocale = useDisplayLocale();
  // The tenant default currency (ADR-0053) a `dynamic` amount displays in.
  const { currency: tenantCurrency } = useLocalization();
  // The record page's own object: the parent whose roll-ups name this child.
  const recordContext = useRecordContext();
  const parentSchema = recordContext?.objectSchema as { fields?: unknown } | undefined;
  const parentRecord = recordContext?.data as Record<string, unknown> | undefined;
  const fields: Record<string, any> = (objectSchema?.fields as any) ?? {};

  const plans = React.useMemo<BodyTableTotalPlan[]>(() => {
    if (!enabled) return [];
    const rolledUp = rolledUpSums(parentSchema?.fields, childObject, referenceField, fields);
    const out: BodyTableTotalPlan[] = [];
    for (const col of columns ?? []) {
      const key = col?.accessorKey || columnIdentity(col);
      const def = key ? fields[key] : undefined;
      if (!key || !def) continue;
      const isCurrency = def.type === 'currency';
      const rollUp = rolledUp.get(key);
      if (!rollUp || !ROLLED_UP_FIELD_TYPES.has(def.type)) continue;
      const label = col.header || col.label || def.label || key;
      const plan: BodyTableTotalPlan = { key, label };
      if (isCurrency) {
        // A `record` amount following its parent reads the parent's code
        // off the record this list hangs under (ADR-0144 D2).
        // With none resolving (no code of its own, no tenant default), the
        // total is still the server's figure, drawn without a symbol, as
        // the column's cells are (objectstack#35710).
        const currency = resolveFieldCurrency(def, tenantCurrency, withFollowedParent({}, def, parentRecord) as any);
        if (currency) plan.currency = currency;
        else plan.amount = true;
      }
      if (rollUp.sameRows && listFilterNode === undefined) {
        const stored = parentRecord?.[rollUp.summaryField];
        const n = typeof stored === 'number' ? stored : typeof stored === 'string' && stored !== '' ? Number(stored) : NaN;
        if (Number.isFinite(n)) plan.stored = n;
      }
      // The engine refuses an ungrouped sum of a `record` amount (ADR-0144 D6),
      // and the refusal would cost the other columns their totals. Only the
      // stored figure can be this column's.
      if (plan.stored === undefined && recordCurrencyField(def) !== undefined) continue;
      out.push(plan);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, columns, objectSchema, parentSchema, parentRecord, childObject, referenceField, tenantCurrency, filterKey]);

  const [sums, setSums] = React.useState<Record<string, { value: number; currency?: string }> | null>(null);
  const scoped = !!referenceField && parentId !== undefined && parentId !== null && parentId !== '';
  const aggregate = (dataSource as any)?.aggregate as ((resource: string, params: any) => Promise<any[]>) | undefined;
  const plansKey = JSON.stringify(plans);
  React.useEffect(() => {
    if (plans.length === 0 || !childObject || !scoped) {
      setSums(null);
      return;
    }
    let cancelled = false;
    const out: Record<string, { value: number; currency?: string }> = {};
    for (const plan of plans) if (plan.stored !== undefined) out[plan.key] = { value: plan.stored, currency: plan.currency };
    const queried = plans.filter((plan) => plan.stored === undefined);
    if (queried.length === 0) {
      setSums(out);
      return;
    }
    if (typeof aggregate !== 'function') {
      setSums(Object.keys(out).length > 0 ? out : null);
      return;
    }
    const parentScope = composeParentScopeFilter(referenceField!, parentId as any, fields) as Record<string, any>;
    const where = listFilterNode === undefined ? parentScope : mergeFilterNodes(parentScope, listFilterNode);
    const sumOf = (plan: BodyTableTotalPlan) => ({ function: 'sum', field: plan.key, alias: plan.key });
    const toNumber = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN);
    const reads: Array<Promise<void>> = [
      aggregate.call(dataSource, childObject, { aggregations: queried.map(sumOf), where }).then((rows) => {
        const row = Array.isArray(rows) ? rows[0] : undefined;
        for (const plan of queried) {
          const n = toNumber(row?.[plan.key]);
          if (Number.isFinite(n)) out[plan.key] = { value: n, currency: plan.currency };
        }
      }),
    ];
    Promise.all(reads).then(
      () => { if (!cancelled) setSums({ ...out }); },
      () => { if (!cancelled) setSums(null); },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plansKey, childObject, scoped, referenceField, String(parentId), filterKey, aggregate, dataSource, refreshKey]);

  return React.useMemo(() => {
    if (!sums) return [];
    const totals: BodyTableTotal[] = [];
    for (const plan of plans) {
      const sum = sums[plan.key];
      if (!sum) continue;
      let text: string;
      if (sum.currency) {
        text = formatCurrency(sum.value, sum.currency, displayLocale);
      } else if (plan.amount) {
        text = formatCurrency(sum.value, undefined, displayLocale);
      } else {
        try {
          text = new Intl.NumberFormat(displayLocale, { maximumFractionDigits: 2 }).format(sum.value);
        } catch {
          text = String(sum.value);
        }
      }
      totals.push({ key: plan.key, label: plan.label, text });
    }
    return totals;
  }, [sums, plans, displayLocale]);
}

/**
 * The totals of a body table as a line under it — the enlarged face's form;
 * the table face draws the same figures as the table's own last row, each in
 * its column (`summaryRow`). Labelled as the list's total, never as a page's.
 * `omitted`: the table face's line for the columns it left out for width
 * (objectstack#35831), the same figures under their columns' names. `ruled`
 * draws the line that closes a table with no frame, the enlarged face's.
 */
const BodyTableTotalsLine: React.FC<{ totals: readonly BodyTableTotal[]; omitted?: boolean; ruled?: boolean }> = ({ totals, omitted, ruled }) => {
  const { t } = useDetailTranslation();
  if (totals.length === 0) return null;
  return (
    <div
      className={cn('mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs', ruled && 'border-t pt-2')}
      {...(omitted ? { 'data-body-table-omitted-totals': '' } : { 'data-body-table-totals': '' })}
    >
      <span className="font-medium text-muted-foreground">{t('form.masterDetail.total', { defaultValue: 'Total' })}</span>
      {totals.map((total) => (
        <span key={total.key} className="inline-flex items-center gap-1" data-body-table-total={total.key}>
          <span className="text-muted-foreground">{total.label}</span>
          <span className="font-medium tabular-nums">{total.text}</span>
        </span>
      ))}
    </div>
  );
};

/** The field types drawn as a long text (objectstack#47644): free text of any length, and the rich-content types. */
const LONG_TEXT_FIELD_TYPES: ReadonlySet<unknown> = new Set(['textarea', ...RICH_TEXT_FIELD_TYPES]);

/** The keys of a list's long-text columns, which give their width to the others (`GridLongTextProvider`). */
function longTextColumnKeys(columns: readonly any[], fields: Record<string, { type?: unknown } | undefined> | undefined): string[] {
  return columns
    .map((col) => String(col?.accessorKey || columnIdentity(col) || ''))
    .filter((key) => LONG_TEXT_FIELD_TYPES.has(fields?.[key]?.type));
}

/**
 * The width a body table's drawn column asks for: the inline width the table
 * gives its header cell (a user's resize, the declared width or the estimate
 * from what its cells draw), which does not grow when the table stretches
 * its columns to fill the row; else the width already `known` for it, else
 * the drawn width; `undefined` while it has none.
 */
function bodyTableColumnWidth(th: HTMLElement, known: number | undefined): number | undefined {
  const declared = th.style.minWidth;
  if (/^\d+(\.\d+)?(px)?$/.test(declared)) return parseFloat(declared);
  // A width the table spells otherwise (a fit-content `1%`, an authored CSS
  // length) is read off the drawn cell once, and only when it has one: a
  // header drawn before the table has sized it asks for nothing yet.
  if (known !== undefined) return known;
  const drawn = th.getBoundingClientRect().width;
  return drawn > 0 ? drawn : undefined;
}

/**
 * How many of a body table's columns, in their priority order, fit whole in
 * `available` px (objectstack#35742): the leading run whose widths sum to no
 * more than it, never fewer than one. `null` when every column fits, or when
 * a column's width is not known yet (it has not been drawn), so the table
 * draws them all and is measured again.
 */
export function bodyTableColumnsThatFit(
  keys: readonly string[],
  widths: ReadonlyMap<string, number>,
  available: number,
): number | null {
  let used = 0;
  for (let index = 0; index < keys.length; index += 1) {
    const width = widths.get(keys[index]);
    if (width === undefined) return null;
    used += width;
    if (used > available) return Math.max(1, index);
  }
  return null;
}

/** The add config of {@link RelatedListProps.add}, as `derivedAddOf` derives one. */
type RelatedListAdd = NonNullable<RelatedListProps['add']>;

/**
 * A derived add also carries the catalog lookup's own `lookupFilters`
 * (objectstack#45600): the records the form's picker of that field leaves out,
 * the list's picker leaves out too. A field declaration, so it is lowered as
 * the form's picker lowers it, not as an authored `filter` rule list.
 */
interface DerivedRelatedListAdd extends RelatedListAdd {
  picker: RelatedListAdd['picker'] & { limit?: readonly LookupFilterEntry[] };
}

interface RelationFieldDef {
  name?: unknown;
  type?: unknown;
  reference?: unknown;
  required?: unknown;
  visibleWhen?: unknown;
  multiple?: unknown;
  hidden?: unknown;
  readonly?: unknown;
  defaultValue?: unknown;
  options?: unknown;
  dependsOn?: unknown;
  lookupFilters?: unknown;
}

function relationFieldEntries(fields: unknown): Array<[string, RelationFieldDef]> {
  const out: Array<[string, RelationFieldDef]> = [];
  for (const [name, def] of fieldEntriesOf(fields)) {
    if (typeof name === 'string' && name !== '' && def && typeof def === 'object') out.push([name, def as RelationFieldDef]);
  }
  return out;
}

/**
 * The related tab's 「+ 添加」 when the page authored no `add`
 * (objectstack#35601), decided by the relationship this list hangs on:
 *
 *  - `lookup`: the child is a record of its own, so the picker lists the
 *    child object and a pick re-parents it (`add` with no `linkField`). It
 *    lists only UNLINKED children (this relationship empty): a row already
 *    here would be a no-op pick, and a row under another parent would move
 *    silently. Moving a child between parents stays on the child's own
 *    form, where the change is visible (seat ruling on L1-a S1, #35725).
 *    When every saved child must name a parent (`alwaysLinked`), there is no
 *    unlinked child to list and no picker (objectstack#42846 — an account's
 *    Projects tab offered an Add that could only open an empty list).
 *    When the relationship lookup is scoped by the child's own fields
 *    (`dependsOn`: a contract's opportunity `dependsOn` the contract's
 *    account), the picker lists only children that lookup could name this
 *    parent from: each `dependsOn` field equal to the parent's value
 *    (objectstack#36707 — the opportunity's 合同 tab listed every account's
 *    unlinked contracts, and a pick linked another customer's contract).
 *    A scope it cannot resolve (the parent's value is empty or not read, or
 *    a `lookupFilters` comparand reads `$record`) offers no picker;
 *  - `master_detail` with a source catalog: the picker lists the catalog and
 *    a pick creates a row of this list naming it (`linkField`). The catalog
 *    is the child's one other REQUIRED single-valued `lookup` (a line's
 *    product): the field every row must name, so a pick is a whole row. The
 *    lookup's own `lookupFilters` limit the picker as they limit the form's.
 *    New stays the button and this picker sits in the ⋮ (`addEntry`);
 *  - `master_detail` with no catalog (none, or more than one required
 *    lookup): `undefined`, and 「+ 添加」 creates a new row directly.
 *
 * A required lookup is a catalog only when each part of "a pick is a whole
 * row" holds (objectstack#36659 — a contract's required primary contact was
 * read as its catalog, so the account's 合同 tab listed every account's
 * contacts and a pick would have created a contract from a contact):
 *
 *  - its candidates are the same for every row: no `dependsOn` and no
 *    `lookupFilters` entry reading `$record`. A lookup scoped by the row (the
 *    contact `dependsOn` the contract's account) is a party of that row, and
 *    the picker, which lists the catalog for the list, cannot apply the scope;
 *  - the row needs the pick: the insert has no default for the lookup
 *    (objectstack#45272). An invoice whose billing cycle defaults is whole
 *    without one, so it is written on its form. A defaulted lookup still
 *    counts as one of the child's required lookups: beside a product, a
 *    defaulted currency leaves two, and no catalog;
 *  - the pick leaves nothing for a person to write: every OTHER required
 *    field of the child has a default the insert applies (`defaultValue`, or
 *    a select option marked `default`), is `readonly`, or is computed.
 *    `required` is the writer's contract, so a child that still needs a
 *    start date or an amount is a record someone fills in on its form, not a
 *    line a pick completes.
 *
 * `undefined` too for any other field type and for a multi-valued
 * relationship, whose membership a pick cannot write.
 */
export function derivedAddOf(
  childFields: unknown,
  referenceField: string | undefined,
  childObject: string | undefined,
  parentRecord?: Record<string, unknown>,
): DerivedRelatedListAdd | undefined {
  if (!referenceField || !childObject) return undefined;
  const entries = relationFieldEntries(childFields);
  const rel = entries.find(([name]) => name === referenceField)?.[1];
  if (!rel || rel.multiple === true) return undefined;
  if (rel.type === 'lookup') {
    if (alwaysLinked(rel)) return undefined;
    const scope = parentScopeOf(rel, parentRecord);
    if (!scope) return undefined;
    return { picker: { object: childObject, filter: [{ field: referenceField, operator: 'is_empty' }, ...scope] } };
  }
  if (rel.type !== 'master_detail') return undefined;
  const catalogs = entries.filter(([name, def]) =>
    name !== referenceField
    && def.type === 'lookup'
    && def.required === true
    && def.multiple !== true
    && def.hidden !== true
    // A console create fills no hand-locked field (`uiReadonly`), as no `readonly` one.
    && !fieldStaticallyReadOnlyByHand(def)
    && typeof def.reference === 'string' && def.reference !== '');
  if (catalogs.length !== 1) return undefined;
  const [catalogField, catalogDef] = catalogs[0];
  if (scopedByRow(catalogDef) || insertDefaults(catalogDef)) return undefined;
  const leftToWrite = entries.some(([name, def]) =>
    name !== referenceField
    && name !== catalogField
    && def.required === true
    && !insertDefaults(def)
    && !fieldStaticallyReadOnlyByHand(def)
    && !isComputedFieldType(undefined, def.type));
  if (leftToWrite) return undefined;
  return {
    picker: {
      object: catalogDef.reference as string,
      ...(Array.isArray(catalogDef.lookupFilters) && catalogDef.lookupFilters.length > 0
        ? { limit: catalogDef.lookupFilters as readonly LookupFilterEntry[] }
        : {}),
    },
    linkField: catalogField,
  };
}

/**
 * Does the metadata say that every saved child names a parent here: is the
 * relationship field `required` on every record?
 *
 * Not when it also has a `visibleWhen`: such a field is required only on the
 * records that show it (`requiredWhenShown` in the engine), so a record that
 * hides it is saved without a parent. A `requiredWhen` alone binds some records
 * only, and leaves the picker too. A row saved before the field became required
 * may still be empty; it is given its parent on its own form, which asks for
 * the field.
 */
function alwaysLinked(rel: RelationFieldDef): boolean {
  return rel.required === true && rel.visibleWhen == null;
}

/**
 * The candidate rules a `lookup` relationship's own scope adds to the derived
 * picker of children (`derivedAddOf`), seen from the parent: `[]` when the
 * lookup is unscoped, `undefined` when the scope cannot be resolved here.
 *
 * Each `dependsOn` entry, read from the parent (`dependsOnFromParent`, the
 * pairs a New on this tab also opens with, objectstack#37246), becomes
 * `field equals <parent's param>`. With the parent's value empty or not read
 * yet no child could name it: no picker, never an unscoped one. A
 * `lookupFilters` comparand reading `$record` relates the parent's columns to
 * the child's by any operator, and this side does not invert it: no picker
 * either.
 */
function parentScopeOf(rel: RelationFieldDef, parentRecord: Record<string, unknown> | undefined): ViewFilterElement[] | undefined {
  if (Array.isArray(rel.lookupFilters) && rel.lookupFilters.some(readsRecord)) return undefined;
  return dependsOnFromParent(rel.dependsOn, parentRecord)?.map(
    ([field, value]): ViewFilterElement => ({ field, operator: 'equals', value }),
  );
}

/** Does this `lookupFilters` entry compare with a `{ $record }` value? */
function readsRecord(entry: unknown): boolean {
  const value = (entry as { value?: unknown } | null)?.value;
  return !!value && typeof value === 'object' && '$record' in (value as object);
}

/**
 * Does the insert fill this field when a create omits it — the engine's
 * `applyFieldDefaults`: a non-null `defaultValue`, else a select option marked
 * `default: true`?
 */
function insertDefaults(def: RelationFieldDef): boolean {
  if (def.defaultValue != null) return true;
  return Array.isArray(def.options) && def.options.some((o) => (o as { default?: unknown } | null)?.default === true);
}

/**
 * Does this lookup's candidate set depend on the row it is written on — a
 * `dependsOn` entry, or a `lookupFilters` comparand `{ $record }`? Such a
 * lookup is no catalog (`derivedAddOf`).
 */
function scopedByRow(def: RelationFieldDef): boolean {
  if (Array.isArray(def.dependsOn) && def.dependsOn.length > 0) return true;
  return Array.isArray(def.lookupFilters) && def.lookupFilters.some(readsRecord);
}

/** One group of a stateful child list (`statusGroupsOf`). */
export interface RelatedStatusGroup {
  key: string;
  label: string;
  /** The status a settled (completed) row is in: these groups come last. */
  settled: boolean;
  rows: any[];
}

interface StatusOptionDef { value?: unknown; label?: unknown }
interface DeadlineDef { name?: string; type?: unknown; dueLike?: unknown; settledWhen?: unknown }

/**
 * The status groups of a stateful child list (objectstack#35601 item 7), or
 * `null` when the child object does not declare enough to group by.
 *
 * Stateful is DECLARED, never guessed from names: the object has a status
 * field (`detectStatusField`, the record page's own rule) of type `select`
 * with options, AND a deadline (`dueLike: true` on a date field) whose
 * `settledWhen` says when a record is done. A status whose option settles
 * that predicate is a completed group; the others are open groups. Open
 * groups come first, completed last, each in its options' order; a row whose
 * status names no option joins an open group of its own. Empty groups are
 * not drawn. With no option settling the predicate there is nothing to tell
 * open from done, so no grouping.
 */
export function statusGroupsOf(
  objectSchema: { fields?: unknown; stageField?: unknown } | null | undefined,
  rows: readonly any[],
  scope: Record<string, unknown> | undefined,
): RelatedStatusGroup[] | null {
  if (!objectSchema) return null;
  const statusField = detectStatusField(objectSchema as Parameters<typeof detectStatusField>[0]);
  if (!statusField) return null;
  const entries = fieldEntriesOf(objectSchema.fields);
  const statusDef = entries.find(([name]) => name === statusField)?.[1] as
    | { type?: unknown; options?: unknown }
    | undefined;
  if (statusDef?.type !== 'select' || !Array.isArray(statusDef.options) || statusDef.options.length === 0) return null;
  const deadlineEntry = entries.find(([, def]) => {
    const d = def as DeadlineDef | undefined;
    return d?.dueLike === true && d.settledWhen != null && (d.type === 'date' || d.type === 'datetime');
  });
  if (!deadlineEntry) return null;
  const deadline = { ...(deadlineEntry[1] as DeadlineDef), name: deadlineEntry[0] };
  const options = (statusDef.options as StatusOptionDef[]).filter((o) => o && o.value != null);
  const settledOf = (value: unknown) =>
    isDeadlineSettled(deadline as Parameters<typeof isDeadlineSettled>[0], { [statusField]: value }, {
      scope,
      fields: objectSchema.fields as never,
    });
  const groups = options.map((o) => ({
    key: String(o.value),
    label: typeof o.label === 'string' && o.label !== '' ? o.label : String(o.value),
    settled: settledOf(o.value),
    rows: [] as any[],
  }));
  if (!groups.some((g) => g.settled)) return null;
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const unlisted: RelatedStatusGroup = { key: '', label: '—', settled: false, rows: [] };
  for (const row of rows) {
    const raw = row?.[statusField];
    const group = raw == null ? undefined : byKey.get(String(raw));
    (group ?? unlisted).rows.push(row);
  }
  return [
    ...groups.filter((g) => !g.settled),
    unlisted,
    ...groups.filter((g) => g.settled),
  ].filter((g) => g.rows.length > 0);
}

/**
 * objectstack#35892 — the related tab's columns, with the footer calculations
 * the reader picked: as field names while there is none (the node it always
 * sent), as `{ field, summary }` once there is (`null` = None, no summary).
 */
export function tabSummaryColumns(
  fields: readonly string[],
  summaries: Readonly<Record<string, unknown>> | undefined,
): string[] | Array<{ field: string; summary?: unknown }> {
  if (!summaries || Object.keys(summaries).length === 0) return [...fields];
  return fields.map((field) => {
    const pick = summaries[field];
    return pick ? { field, summary: pick } : { field };
  });
}

/** The groups of `statusGroupsOf`, each collapsible under its header. */
const RelatedStatusGroups: React.FC<{
  groups: readonly RelatedStatusGroup[];
  renderRows: (rows: any[]) => React.ReactNode;
  actions: React.ContextType<typeof ActionCtxReact> | null;
}> = ({ groups, renderRows, actions }) => {
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="flex min-w-0 flex-col gap-3" data-related-status-groups="">
      {groups.map((group) => {
        const open = !closed.has(group.key);
        const body = renderRows(group.rows);
        return (
          <div key={group.key} className="min-w-0" data-related-status-group={group.key} data-settled={group.settled ? 'true' : 'false'}>
            <button
              type="button"
              className="mb-1 inline-flex min-h-11 items-center gap-1.5 rounded px-1 text-xs font-medium text-muted-foreground hover:text-foreground sm:min-h-0"
              aria-expanded={open}
              onClick={() => toggle(group.key)}
              data-related-status-group-toggle=""
            >
              {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}
              <span>{group.label}</span>
              <span className="tabular-nums">{group.rows.length}</span>
            </button>
            {open && (actions ? <ActionCtxReact.Provider value={actions}>{body}</ActionCtxReact.Provider> : body)}
          </div>
        );
      })}
    </div>
  );
};

/**
 * objectstack#35892 F1 — whether the related tab reads and writes the header
 * sort the reader's record-page preferences remember (objectstack#35601).
 * `false`: the card's rule, a sort holds for this visit to the record only,
 * as the tab's filter and footer calculations do (`./relatedTabConditions`).
 * The one place that decides it: `true` makes the remembered sort the tab's
 * starting order again and writes a header sort back to it.
 */
const RELATED_TAB_REMEMBERS_SORT = false;

/**
 * objectstack#35892 — whether the related tab's column widths and order go to
 * the reader's record-page preferences (objectstack#35601, on the server).
 * `false`: the grid keeps them in this browser, as the list page does
 * (objectstack#35955). The one place that decides it.
 */
const RELATED_TAB_COLUMNS_IN_PREFERENCES = false;

/** objectstack#35892 — the related tab's window (`./relatedListCompact`, shared with the record page's payload). */
export { RELATED_TAB_WINDOW };

/** How far below the view the next window is asked for, as the list page asks (`LOAD_MORE_THRESHOLD_PX`). */
const RELATED_TAB_LOAD_AHEAD = '320px';

/**
 * objectstack#35892 — the end of the related tab's rows: in view (or within
 * {@link RELATED_TAB_LOAD_AHEAD} of it), it asks for the next window. The
 * record page scrolls as a whole, so the tab loads as the page does, with no
 * scroll box of its own. Says 「加载中…」 while a window is on its way.
 */
const RelatedTabLoadMore: React.FC<{ loading: boolean; onLoadMore: () => void; label: string }> = ({
  loading,
  onLoadMore,
  label,
}) => {
  const [end, setEnd] = React.useState<HTMLDivElement | null>(null);
  const latest = React.useRef({ loading, onLoadMore });
  latest.current = { loading, onLoadMore };
  React.useEffect(() => {
    if (!end || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !latest.current.loading) latest.current.onLoadMore();
      },
      { rootMargin: `0px 0px ${RELATED_TAB_LOAD_AHEAD} 0px` },
    );
    observer.observe(end);
    return () => observer.disconnect();
    // Re-observed after each window lands, so an end still in view asks again.
  }, [end, loading]);
  return (
    <div ref={setEnd} className="flex min-h-6 items-center justify-center text-xs text-muted-foreground" data-related-load-more="">
      {loading ? label : null}
    </div>
  );
};

export const RelatedList: React.FC<RelatedListProps> = ({
  title,
  type,
  api,
  data,
  schema,
  columns,
  className,
  variant,
  dataSource,
  objectName,
  onNew,
  newDisabled,
  onImport,
  importDisabled,
  onViewAll,
  onRowEdit,
  onRowDelete,
  onRowClick,
  recordLink,
  rowActions,
  onRowAction,
  toolbarActions,
  onToolbarAction,
  add: authoredAdd,
  addWithheld = false,
  rowEditWithheld = false,
  redactFields,
  maxColumns = 6,
  pageSize,
  defaultSort,
  sortable = false,
  filter,
  filterable = false,
  collapsible = false,
  defaultCollapsed = false,
  referenceField,
  parentId,
  icon,
  onEmptyChange,
}) => {
  // Distinguish "caller did not provide data" (auto-fetch) from
  // "caller passed an empty array" (no related records — do not fetch).
  const dataProvided = data !== undefined;
  const initialData = data ?? [];
  const [relatedData, setRelatedData] = React.useState(initialData);
  // Start in loading state when we'll auto-fetch (api provided and caller
  // didn't pass data), so the empty state doesn't flash before the fetch
  // effect runs.
  const [loading, setLoading] = React.useState<boolean>(() => !!api && !dataProvided);
  const [currentPage, setCurrentPage] = React.useState(0);
  const [sortField, setSortField] = React.useState<string | null>(null);
  const [sortDirection, setSortDirection] = React.useState<'asc' | 'desc'>('asc');
  const [filterText, setFilterText] = React.useState('');
  // Server-reported collection size / next-page hint (windowed fetch only —
  // see `windowed` below). `total` drives the count badge and page indicator;
  // `hasMore` keeps "Next" usable when a non-conforming backend omits `total`.
  const [total, setTotal] = React.useState<number | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  // objectstack#35892 — the query behind the related tab's rows (set by the read).
  const [tabFindParams, setTabFindParams] = React.useState<Record<string, unknown> | undefined>(undefined);
  /**
   * The child object's definition, and whether the read for THIS `api` has
   * SETTLED: one piece of state, through the shared hook (objectui#10690).
   *
   * Read whenever it can be, not only on the auto-fetch path: it derives the
   * columns when none are authored, attaches type-aware cell renderers to the
   * ones that are (a `status` column draws a "Planned" badge, not `planned`),
   * and gives the arity, `$expand` and `$select` the row fetch sends.
   *
   * It sat in a local `useState` fed by its own effect, and the row fetch went
   * out before it landed, then again after it, whenever it moved the arity,
   * `expandKey` or `selectKey`. For a multi-valued relationship the first
   * query was the equality `driver-sql` refuses with `400 INVALID_FILTER`. The
   * fetch now waits on `ready`, the gate `ObjectMap` and `ObjectDataTable` use.
   *
   * ⚠️ The gate is only safe because the hook SETTLES ON EVERY EXIT: no
   * `dataSource`, no `getObjectSchema`, no `api`, and a read that threw all
   * settle with `def: null`, so rows are never held back by a definition that
   * is never coming. Pinned by the `SETTLES` cases in
   * `RelatedList.multiValueParentScope-7299.test.tsx`.
   */
  const { ready: objectSchemaReady, def: objectSchema } = useSettledSchema<any>(api ?? '', dataSource);
  // The host predicate scope a child row's declared deadline is judged in
  // (objectui#11815) — the scope the grid's cells read.
  const predicateScope = usePredicateScope();
  // The record this list hangs under (ADR-0144 D2 as amended): a child amount
  // that follows its parent's currency reads the code off it, since this list
  // never expands its own foreign key (`filterFK`).
  const recordContext = useRecordContext();
  const parentRecord = recordContext?.data as Record<string, unknown> | undefined;
  const parentFields = (recordContext?.objectSchema as { fields?: unknown } | undefined)?.fields;
  // The compact card's date chip formats in the reader's display locale.
  const displayLocale = useDisplayLocale();
  const [collapsed, setCollapsed] = React.useState(defaultCollapsed);
  // Add-by-picker (generic m2m/junction assignment). `refreshNonce` re-runs the
  // auto-fetch after an add/remove so the list reflects the new link rows.
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [addBusy, setAddBusy] = React.useState(false);
  const [addError, setAddError] = React.useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = React.useState(0);
  // The read that FAILED (objectstack#26415), kept as a value so the card can
  // say so instead of drawing "no related records". Boxed, because a rejection
  // value may itself be falsy. Cleared by every re-read (the fetch effect's
  // first statement) and by Retry.
  const [loadFailure, setLoadFailure] = React.useState<{ error: unknown } | null>(null);
  // objectstack#36822 — whether `relatedData` holds the answer of a read this
  // list actually issued, so the badge may keep drawing its count while a
  // later read is in flight. Set only where an issued read resolves, cleared
  // where one rejects (the rejection empties the rows, and 0 is not their
  // count). A path that reads nothing (no scope yet, a refused filter, no
  // adapter) never sets it, so the first real read still draws no count; one
  // that empties the rows without reading (no scope, no adapter) clears it,
  // so the next parent's read draws no count either.
  const [countKnown, setCountKnown] = React.useState(false);
  // Per-lookup-field cache of resolved labels: fieldName -> Map<id, label>
  const [lookupLabels, setLookupLabels] = React.useState<Record<string, Record<string, string>>>({});
  const { t } = useDetailTranslation();
  const { fieldLabel: resolveFieldLabel } = useSafeFieldLabel();
  /**
   * Field-level security, read by every projection site: the `$expand` roots
   * the auto-fetch below asks the server to resolve, the `$select` it sends
   * (objectui#10186), and the column gate in `effectiveColumns` further down
   * (which is where this call used to sit — it was hoisted here,
   * unconditionally, so the fetch effect can name it).
   */
  const perms = usePermissions();

  /**
   * [ADR-0066 D4 / objectui#9782] The `list` set this header may draw,
   * with `requiredPermissions` mirrored as a UI hide.
   *
   * `@objectstack/spec` declares the key as "enforced with 403 on every call the
   * platform action door (`POST /actions/:object/:action` and MCP `run_action`)
   * dispatches, and **mirrored as a UI hide**" — a declared same-origin
   * `type: api` action included (ADR-0066 D4 as amended). The
   * same bridge (`RelatedRecordActionsBridge.deriveActions`) feeds the child
   * object's `record_row` actions and these header buttons, and it filters on
   * `locations` alone — so before this the toolbar honoured `visible` and
   * nothing else, and an action declaring a capability the caller lacks
   * rendered one surface over from `EnvironmentListToolbar`, which hides it.
   * Third and last carrier of one declaration, after the data-table row menu
   * (objectui#9623) and `DeclaredActionsBar` (objectui#9572).
   *
   * ⛔ A UI MIRROR of a decision the SERVER still enforces, and nothing more:
   * the route still answers 403, the dispatch below is byte-identical either
   * way, and ⛔ no enforcement moves into the renderer. Unknown capabilities
   * fail OPEN (see `useCapabilityGate`) — an absent `systemPermissions` is not
   * a denial — while an EMPTY held set means "holds nothing" and gates
   * normally.
   *
   * ⭐ PLACEMENT is load-bearing, and it is why the filter sits in this body.
   * `useCapabilityGate` resolves the held set from the nearest
   * `ActionProvider` ABOVE its caller, and objectui#9572 measured what a gate
   * on the wrong side of that provider does: it reads a different provider, or
   * none, and fails open on every action forever with a green suite. Unlike
   * `DeclaredActionsBar`, this component mounts NO provider of its own — its
   * host chain is `RecordDetailView`'s `ActionProvider` →
   * `RelatedRecordActionsBridge` → `SchemaRenderer` → here — so this body and
   * the buttons it draws read one and the same provider, the one seeded with
   * the `user.systemPermissions` the engine reads.
   * `RelatedList.toolbarCapabilityGate-9782.test.tsx` supplies the held set
   * through that provider ALONE, so moving this filter out of the component
   * fails it.
   *
   * Applied ONCE over the set rather than inside `RelatedToolbarButton`, so
   * whatever the header derives from these actions and the buttons themselves
   * read one filtered source (the objectui#3562 invariant). ⚠️ Nothing in this
   * header currently counts them — the action row draws Add/New too, so a
   * wholly denied set leaves no orphan chrome today — and gating once is what
   * keeps that true if something starts counting.
   *
   * Composes with, and never replaces, the fail-CLOSED `visible` CEL each
   * button still evaluates: the two are ANDed, so the composition is MONOTONE
   * and can only ever hide more than before.
   */
  const mayInvoke = useCapabilityGate();
  const permittedToolbarActions = React.useMemo(
    () => (toolbarActions ?? []).filter((a) => mayInvoke(a?.requiredPermissions) && !isActionSwitchedOff(a)),
    [toolbarActions, mayInvoke],
  );

  // In the record page's related column (objectstack#26678) the list is a
  // ~20rem card that names its first rows: the identity column alone, since a
  // second column does not fit beside it and the table would be cut off at the
  // column's edge.
  const compact = React.useContext(RelatedListCompactContext);
  // objectstack#27524 — drawn as the record page's active tab: the toolbar
  // face below (`RelatedListEnlargedContext`).
  const enlargedFace = React.useContext(RelatedListEnlargedContext) && !compact;
  // objectstack#36149 — in a side preview (its header bar says so) the tab's
  // rows are the phone's card rows, one per record: the title and one summary
  // line, never a table cut off at the preview's edge.
  const headerBar = React.useContext(RecordHeaderBarContext);
  const previewFace = enlargedFace && !!headerBar?.preview;
  // objectstack#35601 — the related tab's add, decided by the relationship
  // when the page authored none (`derivedAddOf`). The rest of this component
  // reads `add` alone, so a derived add takes the authored one's path.
  const derivedAdd = React.useMemo(
    () => (enlargedFace && !authoredAdd && !addWithheld && !schema ? derivedAddOf(objectSchema?.fields, referenceField, api, parentRecord) : undefined),
    [enlargedFace, authoredAdd, addWithheld, schema, objectSchema, referenceField, api, parentRecord],
  );
  const add = authoredAdd ?? derivedAdd;
  const catalogLimit = authoredAdd ? undefined : derivedAdd?.picker.limit;
  const catalogFilter = React.useMemo(() => (catalogLimit ? lookupFiltersToRecord(catalogLimit) : undefined), [catalogLimit]);
  // objectstack#27056 — the card's count, asked up front with the column's
  // other cards (`RelatedCardStack`); `null` when nothing counted it.
  const cardCount = React.useContext(RelatedCardCountContext);
  // The card reads only the rows it names (`$top` 3), and only once it is in
  // view (Target 2); a card counted at 0 reads none at all.
  const [compactCard, setCompactCard] = React.useState<HTMLElement | null>(null);
  const cardSeen = useSeenOnce(compactCard, compact);
  const rowsWanted = !compact || (cardSeen && cardCount !== 0);
  // objectstack#27055, Target 8 — a body table of the default record page:
  // collapsible, ⤢ to enlarge, a totals row, ↗ to its list, no 「查看全部」.
  // Read here, above the row cap, which it changes.
  const bodyTableIds = React.useContext(RecordBodyTablesContext);
  const ownRelationshipId = objectName && referenceField ? relatedCardId(objectName, referenceField) : null;
  const bodyTable = !compact && !!ownRelationshipId && bodyTableIds.has(ownRelationshipId);
  // objectstack#35601 — the related tab remembers the reader's header sort and
  // column widths, per list, in their record-page preferences (the
  // `sys_user_preference` row of the parent object's record page). No store,
  // no memory: the list's own default, as before.
  const pagePreferences = useRecordPagePreferences();
  const preferenceContext = useRecordContext();
  const preferenceObject = (typeof (preferenceContext?.objectSchema as { name?: unknown } | undefined)?.name === 'string'
    ? (preferenceContext!.objectSchema as { name: string }).name
    : preferenceContext?.objectName) || undefined;
  const preferenceKey = enlargedFace && pagePreferences && preferenceObject && ownRelationshipId ? ownRelationshipId : null;
  const storedListPreference = preferenceKey ? pagePreferences!.get(preferenceObject!).relatedLists?.[preferenceKey] : undefined;
  const writeListPreference = React.useCallback(
    (patch: RelatedListPreference) => {
      if (!preferenceKey || !pagePreferences || !preferenceObject) return;
      const lists = pagePreferences.get(preferenceObject).relatedLists ?? {};
      pagePreferences.update(preferenceObject, {
        relatedLists: { ...lists, [preferenceKey]: { ...lists[preferenceKey], ...patch } },
      });
    },
    [preferenceKey, pagePreferences, preferenceObject],
  );
  // The remembered sort applies once, when it is first read; a header click
  // after that is the reader's and is written back.
  // The tab's column widths and order, read and written here alone. Kept by
  // the grid itself in this browser, under the node's `id`
  // (`related-<relationship>`), as the list page keeps its own
  // (objectstack#35892, objectstack#35955); no longer in the record-page
  // preference (`RELATED_TAB_COLUMNS_IN_PREFERENCES`).
  const tabColumnState = RELATED_TAB_COLUMNS_IN_PREFERENCES ? storedListPreference?.columnState : undefined;
  const writeTabColumnState = React.useMemo(
    () => (RELATED_TAB_COLUMNS_IN_PREFERENCES && preferenceKey
      ? (columnState: RelatedListPreference['columnState']) => writeListPreference({ columnState })
      : undefined),
    [preferenceKey, writeListPreference],
  );
  const storedSortApplied = React.useRef(false);
  const storedSort = RELATED_TAB_REMEMBERS_SORT ? storedListPreference?.sort : undefined;
  React.useEffect(() => {
    if (storedSortApplied.current || !storedSort) return;
    storedSortApplied.current = true;
    setSortField(storedSort.field);
    setSortDirection(storedSort.order);
  }, [storedSort]);
  // objectstack#35892 — the related tab is the child object's full list: the
  // list page's condition row (sort and filter), its column menu, cell
  // editing, selection and footer calculations, over the rows this list
  // reads. What the reader changes there holds while they stay on this record
  // (another tab, or the record's drawer, keeps it) and is gone on a reload or
  // another record; 「Discard」 clears it (`./relatedTabConditions`). Keyed by
  // the reader, the parent record and this list's relationship, as the list
  // page's draft is keyed by its reader: another account signed in on the
  // same tab starts from the default.
  const readerScope = useFilterScope();
  const tabRecord = enlargedFace && !schema && (type === 'grid' || type === 'table')
    && ownRelationshipId && parentId !== undefined && parentId !== null && parentId !== ''
    ? `${readerScope.currentUserId ?? ''}|${preferenceObject ?? ''}:${String(parentId)}`
    : null;
  const tabList = tabRecord !== null;
  const {
    conditions: tabConditions,
    patch: patchTabConditions,
    discard: discardTabConditions,
  } = useRelatedTabConditions(tabRecord, tabList ? ownRelationshipId : null);
  const tabChanged = tabList && relatedTabConditionsChanged(tabConditions);
  // Supplied by the host (`plugin-list`'s row, which this package cannot
  // import: it depends on this one): without it the tab draws no condition row.
  const renderListConditions = React.useContext(RelatedListConditionsSlotContext);
  // The filter the reader set on the tab, ANDed with the list's own scope.
  const tabFilterNode = tabList ? tabConditions.filterNode : undefined;
  const tabFilterKey = tabFilterNode === undefined ? null : JSON.stringify(tabFilterNode);
  // objectstack#35597 — a body table shows its first `pageSize` rows (ten by
  // default, the page may say otherwise) and 「显示全部 N 条」 expands it in
  // place: every row, one read, no pages. N is the server's count when the
  // list reads window by window, so the expansion asks for exactly that many;
  // a list holding its rows already shows them all.
  const [bodyTableShowAll, setBodyTableShowAll] = React.useState(false);
  const pagedSize = pageSize && pageSize > 0 ? pageSize : 0;
  const effectivePageSize = compact
    ? COMPACT_RELATED_ROWS
    : bodyTable && bodyTableShowAll && pagedSize > 0
      ? (total != null ? Math.max(pagedSize, total) : 0)
      // objectstack#35892 — the tab reads window by window as it scrolls.
      : tabList && pagedSize > 0
        ? Math.max(pagedSize, RELATED_TAB_WINDOW)
        : pagedSize;
  // The built-in contains-filter is a CLIENT-side sweep over the list's
  // unmasked columns (objectui#10728, `unmaskedColumnKeysKey`) — inexpressible
  // as a generic server filter. While the user is typing in it
  // (opt-in `filterable` consumers only) we drop back to the legacy
  // fetch-everything mode so the filter keeps seeing the whole collection.
  const filterActive = filterable && filterText !== '';
  // Windowed (server-paged) mode — issue #2711: on the auto-fetch path with
  // pagination enabled, ask the server for ONE page ($top/$skip) plus the
  // running total instead of dumping every child row into the browser.
  // Caller-provided `data` and the raw-URL fallback keep the historical
  // client-side slicing.
  const windowed =
    !dataProvided &&
    !!api &&
    effectivePageSize > 0 &&
    !!dataSource &&
    typeof dataSource.find === 'function' &&
    !filterActive;
  // Freeze paging/sort fetch inputs while not windowed so the fetch effect
  // doesn't re-run (and re-download the full collection) on page clicks or
  // column sorts that the client pipeline already handles in memory.
  const fetchPage = windowed ? currentPage : 0;
  // The reader's sort: the related tab's levels (objectstack#35892), else the
  // header's one field; `null` = the list's declared order.
  const tabSort = tabList && tabConditions.sort.length > 0 ? tabConditions.sort : null;
  const sortSpec = React.useMemo(
    (): Array<{ field: string; order: 'asc' | 'desc' }> | null =>
      tabSort
        ? tabSort.map((item) => ({ field: item.field, order: item.order === 'desc' ? 'desc' : 'asc' }))
        : sortField
          ? [{ field: sortField, order: sortDirection }]
          : null,
    [tabSort, sortField, sortDirection],
  );
  const sortKey = sortSpec ? JSON.stringify(sortSpec) : null;
  const fetchSortSpec = windowed ? sortSpec : null;
  const fetchSortKey = windowed ? sortKey : null;
  // objectstack#35892 — the tab grows ONE window from the first row as it
  // scrolls (`$top` = every row loaded, `$skip` 0), so a re-read after an
  // edit, a delete or an add answers every row on screen, in order.
  const tabGrows = tabList && windowed;
  // Key the memo on content, not identity — inline `sort` arrays from schema
  // nodes would otherwise re-trigger the fetch effect every render.
  const defaultSortKey = JSON.stringify(defaultSort ?? null);
  const defaultSortSpec = React.useMemo(
    () => normalizeSortSpec(defaultSort),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [defaultSortKey],
  );
  // The list's own scope filter, lowered to an ObjectQL node once. Keyed on
  // CONTENT for the reason `defaultSortSpec` is: an inline `filter` array on a
  // schema node is a new identity every render, and this value is a dependency
  // of the fetch effect — keying on identity would refetch the collection on
  // every render. `undefined` means "nothing authored", so the query below stays
  // byte-identical to what it sent before this key had a read site.
  //
  // ⚠️ `toFilterNodeSafely`, not `toFilterNode` — objectui#9050. The lowering
  // refuses eleven authored shapes with a `FilterOperatorError`, and this is a
  // RENDER-time `useMemo`: a throw here is a render error, not a load error, so
  // no `classifyLoadError` ever sees it. The refusal is kept as a VALUE and
  // rendered below; it is deliberately NOT collapsed to `undefined`, which
  // would mean "no filter" and run this list unconstrained — the silent
  // widening objectui#9001 closed.
  //
  // objectui#10666 — the list's own `filter` is lowered AFTER every context
  // token in it (`{current_user_id}`, `{current_org_id}`, the date macros) is
  // resolved ONCE through `@object-ui/core`'s shared
  // `resolveFilterPlaceholders`, against the session scope the host provides,
  // and HELD by structure (`useResolvedFilter` in `@object-ui/react`). The list
  // merged the literal token into the parent scope before. The content key
  // below is taken over the held value, so a new signed-in user moves it and
  // re-queries, and a date macro such as `{now}` does not move it every render.
  const filterScope = useFilterScope();
  const scopeFilter = useResolvedFilter(filter, filterScope);
  const filterKey = JSON.stringify(scopeFilter ?? null);
  const listFilterResult = React.useMemo(
    () => toFilterNodeSafely(scopeFilter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey],
  );
  const filterRefusal = listFilterResult.ok ? undefined : listFilterResult.refusal;
  const listFilterNode = listFilterResult.ok ? listFilterResult.node : undefined;

  /**
   * The `$expand` roots for the auto-fetch below (objectui#10112).
   *
   * An ordinary list resolves a reference column by asking the SERVER to
   * expand it — `buildExpandFields` over the canonical reference-bearing
   * family in `@object-ui/core` — so the cell is handed the related record and
   * draws its display name. This list asked for no expansion at all, so every
   * reference column arrived as its bare foreign key. `lookup` and
   * `master_detail` survived that on the batch fallback further down;
   * `user` did not, because its cell has no resolver of its own, and the
   * stored `sys_user` id reached the DOM as if it were a name.
   *
   * The family is READ here, never restated: `user` is a member of it, and
   * that membership — not a type name written in this file — is why a `user`
   * column resolves once the expansion is requested.
   *
   * ⛔ The column restriction is resolved through THIS component's identity
   * spelling (`accessorKey` first, then `columnIdentity`), not through
   * `columnIdentity` alone. `buildExpandFields` decides that the caller
   * restricted the columns from the raw array's LENGTH, then keeps only the
   * names `columnIdentity` resolves — and `accessorKey` is not one of them. So
   * an authored `[{ accessorKey: 'owner_id' }]`, a shape this component
   * supports on every other path, would restrict the expansion to the empty
   * set and expand NOTHING, with no signal.
   *
   * With nothing authored the columns come from the child object's
   * `highlightFields` or the heuristic walk, neither of which is known before
   * the rows arrive — so no restriction is passed and every declared relation
   * is expanded, minus the parent FK, which `filterFK` removes from every
   * column list this component draws (expanding it could only pay for a
   * sub-read nothing renders).
   *
   * FLS gates the OUTPUT — the shape objectui#7215 / objectui#7230 ruled and
   * `DetailView` already uses. `$expand` asks the server to RESOLVE a
   * reference and return the related record, a strictly larger disclosure than
   * the bare key this fetch already receives. Gating the INPUT would WIDEN
   * rather than narrow, because an emptied column list reads as "no column
   * restriction"; gating the output also makes every name judged here one the
   * object DECLARES, so the "checkField answers false for an undeclared key"
   * trap is unreachable by construction.
   */
  const expandFields = React.useMemo(() => {
    const authored = Array.isArray(columns)
      ? columns
          .map((c: any) =>
            typeof c === 'string' ? c : c?.accessorKey || columnIdentity(c),
          )
          .filter((n: unknown): n is string => typeof n === 'string' && n.length > 0)
      : [];
    const relatedObjectName = objectName || api || '';
    const readable = (field: string): boolean =>
      !perms?.isLoaded || !relatedObjectName || perms.checkField(relatedObjectName, field, 'read');
    // [ADR-0144 D2] An authored amount that follows a parent's currency reads
    // the code off that `master_detail` expanded, whether or not a column
    // shows it. The page's own record is not re-read: `parentRecord` has it.
    const currencyParents = authored
      .filter(readable)
      .map((key) => currencyReadOf(objectSchema?.fields, key))
      .flatMap((read) => (read?.expand ? [read.field] : []));
    return buildExpandFields(
      objectSchema?.fields,
      // [objectstack#46178] The record a row leads to is asked with the rows,
      // whether or not a column shows it: it names that record and answers
      // whether the reader may open it.
      authored.length > 0 ? [...authored, ...currencyParents, ...(recordLink ? [recordLink.recordId] : [])] : undefined,
    ).filter((f) => f !== referenceField && readable(f));
  }, [columns, objectSchema, referenceField, objectName, api, perms, recordLink]);
  /**
   * Content key for the fetch effect, for the same reason `defaultSortKey` and
   * `filterKey` above are one: the memo hands back a fresh array whenever
   * React discards its cache, and naming the array itself would refetch the
   * whole collection on a discard alone (commandment #10).
   *
   * The fetch effect waits for the child object's schema to settle
   * (objectui#10690), so the first query already asks for the roots it
   * yields. This key still changes, and the effect re-runs once, when an
   * input lands after that: the permission answer narrows the roots. A child
   * object with no expandable column keeps an empty key — `'' -> ''` is not a
   * change.
   */
  const expandKey = expandFields.join(',');

  /**
   * [objectui#9053] The redaction list as a lookup, memoised on the PROP's
   * identity so `effectiveColumns` keeps the reference-stable dependency the
   * rest of this file is built around: a caller that passes no list passes
   * `undefined`, which never changes, and one that passes its authored array
   * passes it by reference. Declared up here because the `$select` projection
   * below reads it too.
   */
  const redactedFields = React.useMemo(
    () =>
      new Set(
        (Array.isArray(redactFields) ? redactFields : []).filter(
          (f): f is string => typeof f === 'string' && f.length > 0,
        ),
      ),
    [redactFields],
  );

  // [objectstack#46178] The field the rows lead by, where this list may use it.
  const rowLinkField = React.useMemo(() => {
    const relatedObjectName = objectName || api || '';
    return rowLinkFieldOf({
      recordLink,
      fields: objectSchema?.fields,
      referenceField,
      redacted: redactedFields,
      readable: (field) => !perms?.isLoaded || !relatedObjectName || perms.checkField(relatedObjectName, field, 'read'),
    });
  }, [recordLink, objectSchema, referenceField, redactedFields, objectName, api, perms]);

  /**
   * The `$select` projection for the auto-fetch below (objectui#10186) — the
   * SELECT half of the pair objectui#10112 opened with `$expand`, ruled "per
   * that precedent": objectui#6898's field-level security on the projection,
   * which `ListView` and `ObjectGrid` already send.
   *
   * Without it this list asked for every field of every child row and dropped
   * a denied one only at the column layer, so the value still crossed the wire
   * into `relatedData`. Graded as objectui#6898 graded it: against ObjectStack
   * nothing leaks today, because `plugin-security`'s `FieldMasker.maskRecord`
   * deletes an unreadable key from every returned row; the projection is
   * defence in depth there, and load-bearing for a backend that does not strip.
   *
   * WHAT IT ASKS FOR, each member mirroring the precedent:
   *
   *  - the authored columns that survive the SAME three gates `effectiveColumns`
   *    applies before it draws them (redaction, the parent key, FLS) — the
   *    shared functions above, so what is requested and what is drawn cannot
   *    disagree about a column;
   *  - `id`, unconditionally, as both precedents send it: row click, Edit,
   *    Delete and every row action resolve the record through it;
   *  - the `$expand` roots, already FLS-gated at their own site — a root the
   *    projection omitted would have no key to resolve;
   *  - the fields the row PREDICATES read (objectui#3501): the child object's
   *    `userActions` Edit/Delete overrides, its actions and the host's row
   *    actions, harvested by core's one reader. A predicate operand no column
   *    shows would otherwise be absent from the row, and CEL faults on an
   *    absent key, which fails the row menu CLOSED for everyone. Each operand
   *    must be a field the object declares or a platform column (an unknown
   *    `$select` key zeroes the list on backends that reject it), and a
   *    DECLARED one must pass FLS — `ObjectGrid`'s `passesProjectionGate`
   *    order. Nothing is harvested without the child schema, because
   *    nothing can be validated; the fetch waits for it to settle
   *    (objectui#10690), so the first query carries the operands;
   *  - the field a drawn record-mode amount reads its currency off
   *    (ADR-0144 D2), through the same declared-and-readable gate;
   *  - the mobile card gallery's cover (`MOBILE_GALLERY_COVER_FIELD`), which
   *    no column shows and the gallery reads off every row — through the same
   *    declared-and-readable gate, once the child schema has landed;
   *  - the child object's DECLARED name field, which the row Delete confirm
   *    names the row by — through the same gates, never drawn.
   *
   * Nothing here depends on the rows: an authored column is drawn whether or
   * not they hold a value for it (objectstack#47394).
   *
   * ⭐ `undefined` — no projection, the request byte-identical to before — on
   * every path that DERIVES its columns: no authored `columns`, or redaction
   * emptied them, so `highlightFields` or the field walk decides. Those
   * columns are not known before the fetch: both choose among their
   * candidates by the emptiness of the rows fetched (the walk prunes and then
   * caps at `maxColumns`; `highlightFields` falls through to the walk when
   * every highlight is empty). That path is the design question objectui#10186
   * left open, and it is not answered here. An authored list whose every
   * column FLS denies is NOT that path: it still projects, to `id` and what
   * its row predicates need, rather than reading an emptied column list as
   * "no restriction" — the widening objectui#7215 measured on `$expand`.
   */
  const selectFields = React.useMemo((): string[] | undefined => {
    const authored = dropRedactedColumns(Array.isArray(columns) ? columns : [], redactedFields, objectSchema?.fields);
    if (authored.length === 0) return undefined;
    const relatedObjectName = objectName || api || '';
    const projection = new Set<string>(['id']);
    const drawnKeys: string[] = [];
    for (const col of keepReadableColumns(
      dropParentKeyColumn(authored, referenceField, objectSchema?.fields), perms, relatedObjectName, objectSchema?.fields,
    )) {
      const key = drawnColumnKey(col);
      const requested = columnRequestField(key, objectSchema?.fields);
      if (requested) projection.add(requested);
      if (key) drawnKeys.push(key);
    }
    for (const root of expandFields) projection.add(root);
    const fields = objectSchema?.fields;
    if (fields && typeof fields === 'object') {
      const readable = (field: string): boolean =>
        !perms?.isLoaded || !relatedObjectName || perms.checkField(relatedObjectName, field, 'read');
      // A drawn declared deadline's `settledWhen` (objectui#11815) reads the
      // row like a row predicate does, so its operands ride the same gates.
      const settledWhens = drawnKeys
        .map((key) => parentRelationshipFieldDef(fields, key) as { dueLike?: unknown; settledWhen?: unknown } | undefined)
        .filter((def) => def?.dueLike === true && def.settledWhen != null)
        .map((def) => def!.settledWhen);
      const operands = collectPredicateFieldRefs([
        ...listViewPredicates({
          rowActionDefs: rowActions,
          objectActions: objectSchema?.actions,
          userActions: objectSchema?.userActions,
        }),
        ...settledWhens,
      ]);
      for (const field of operands) {
        // Declared — looked up in EITHER container shape the metadata API
        // serves (the Record, or the array of named defs), because a reader
        // that knows only the Record would call every operand of an
        // array-shaped schema undeclared and drop it — or one of the platform
        // columns every object carries and none declares. That is core's
        // `isProjectableField` rule, read across both shapes.
        const declared = parentRelationshipFieldDef(fields, field) !== undefined;
        if (!declared && !PLATFORM_RECORD_COLUMNS.has(field)) continue;
        if (declared && !readable(field)) continue;
        projection.add(field);
      }
      // [ADR-0158] A drawn quantity's unit: a `record`-mode quantity's code
      // field and the row's organization, which the number cell reads off the
      // row. The code field passes the same declared and FLS gates;
      // `organization_id` is a platform column every object carries.
      // Each column as its object makes it: a unit code field may be one only by
      // a quantity's pointer, and that quantity need not be a drawn column.
      const drawnDefs = Object.fromEntries(
        drawnKeys.map((key) => [key, withObjectUnitCode(parentRelationshipFieldDef(fields, key), key, fields)]),
      );
      for (const field of shownQuantityUnitReads(drawnKeys, drawnDefs)) {
        const declared = parentRelationshipFieldDef(fields, field) !== undefined;
        if (!declared && !PLATFORM_RECORD_COLUMNS.has(field)) continue;
        if (declared && !readable(field)) continue;
        projection.add(field);
      }
      // [ADR-0144 D2] A drawn record-mode amount's code: the sibling field the
      // cell reads its currency off, named by the reader `ListView` and
      // `ObjectGrid` ask too. A parent's code arrives with the `$expand` roots
      // above. Declared, readable, and not one the block redacts.
      for (const key of drawnKeys) {
        const read = currencyReadOf(fields, key);
        if (!read || read.expand || redactedFields.has(read.field)) continue;
        if (parentRelationshipFieldDef(fields, read.field) === undefined || !readable(read.field)) continue;
        projection.add(read.field);
      }
      // The mobile card gallery's cover: no column shows it, but the gallery
      // reads it off every row. Asked for when the child DECLARES it (either
      // container shape) and FLS allows it — on every viewport, not only on
      // mobile, so crossing the breakpoint never changes the key below and
      // never refetches the list.
      if (parentRelationshipFieldDef(fields, MOBILE_GALLERY_COVER_FIELD) !== undefined
          && readable(MOBILE_GALLERY_COVER_FIELD)) {
        projection.add(MOBILE_GALLERY_COVER_FIELD);
      }
      // The object's DECLARED name field (ADR-0079 D2/D4). The row Delete
      // confirm names the row from the row this projection fetched
      // (`getRecordDisplayName`), so a `nameField` no column shows must still
      // be on the row, or the sentence reads the `Record #<id>` floor. Fetched,
      // never drawn: it joins the projection, not the columns — the arm
      // `ObjectGrid` and `ListView` carry for their own confirms. Asked by
      // name whatever its type (the server serves a formula field like any
      // other), through the operands' gates: declared or a platform column,
      // readable when declared, and not one the block redacts. A derived or
      // `titleFormat` title is not asked for: it is no declared pointer.
      const declaredName = declaredNameField(objectSchema);
      if (typeof declaredName === 'string' && declaredName !== '' && !redactedFields.has(declaredName)) {
        const declared = parentRelationshipFieldDef(fields, declaredName) !== undefined;
        if ((declared || PLATFORM_RECORD_COLUMNS.has(declaredName)) && (!declared || readable(declaredName))) {
          projection.add(declaredName);
        }
      }
      // ADR-0148 D2 — the owner, where the caller may delete only the rows they
      // own: the row menu and the bulk Delete tell their rows by it.
      const ownerField = ownRowDeleteField({ objectSchema, objectName: relatedObjectName, perms, userId: perms?.userId });
      if (ownerField && !redactedFields.has(ownerField) && readable(ownerField)) projection.add(ownerField);
      // [objectstack#37891] The child object's `highlightFields` (ADR-0085).
      // On a phone the enlarged tab's grid draws each row as a card whose
      // amount and subtitle are those fields, in that order, whether or not a
      // column shows them. Fetched, never drawn as columns; on every
      // viewport, as the gallery cover above, so crossing the breakpoint never
      // refetches. Through the name field's gates: declared, readable, and not
      // one the block redacts.
      const highlights = (objectSchema as { highlightFields?: unknown } | undefined)?.highlightFields;
      if (Array.isArray(highlights)) {
        for (const field of highlights) {
          if (typeof field !== 'string' || field === '' || redactedFields.has(field)) continue;
          if (parentRelationshipFieldDef(fields, field) === undefined || !readable(field)) continue;
          projection.add(field);
        }
      }
    }
    return Array.from(projection);
  }, [columns, redactedFields, referenceField, objectName, api, perms, expandFields, objectSchema, rowActions]);
  /**
   * Content key for the fetch effect, for the reason `expandKey` is one
   * (commandment #10). It also carries the projection onto the wire when an
   * input lands late: the permission answer (`/me/permissions` resolves
   * asynchronously, so the first request can go out before a denied column is
   * known — the same deferral as `ObjectGrid`). The child schema is not such
   * an input: the fetch waits for it to settle (objectui#10690). A
   * derived-columns list keeps `''` and re-runs exactly as often as it did
   * before.
   */
  const selectKey = selectFields ? selectFields.join(',') : '';

  /**
   * The compact card's chip (objectstack#27055, Target 4): ONE status or date
   * field per row. Among the list's authored columns (the parent's
   * `relatedLists` entry `columns`) when it has any — the status field when it is one
   * of them, else the first date column; otherwise the object's status field,
   * else its first date field.
   */
  const compactChipField = React.useMemo((): string | undefined => {
    if (!compact || !objectSchema) return undefined;
    const fields = objectSchema.fields;
    const isDate = (key: string): boolean => {
      const type = (parentRelationshipFieldDef(fields, key) as { type?: unknown } | undefined)?.type;
      return type === 'date' || type === 'datetime';
    };
    const authored = dropRedactedColumns(Array.isArray(columns) ? columns : [], redactedFields, objectSchema?.fields)
      .map(drawnColumnKey)
      .filter((key): key is string => !!key);
    const statusField = detectStatusField(objectSchema as any) ?? undefined;
    if (authored.length > 0) {
      return statusField && authored.includes(statusField) ? statusField : authored.find(isDate);
    }
    if (statusField) return statusField;
    const declared = Array.isArray(fields)
      ? fields.map((f: any) => f?.name).filter((n: unknown): n is string => typeof n === 'string')
      : fields && typeof fields === 'object'
        ? Object.keys(fields)
        : [];
    return declared.find((key) => !redactedFields.has(key) && isDate(key));
  }, [compact, objectSchema, columns, redactedFields]);

  /**
   * The compact row's first column when the child's name field IS the foreign
   * key back to this record (objectstack#27524, Target 11): a product's line
   * items named by their product all read the product page's own name, so the
   * row names the first column that is not that key — the list's authored
   * columns, then the child's fields in declaration order — skipping platform
   * columns, redacted and unreadable fields. The key is skipped even when no
   * authored column survives: the declared fields are read next. `undefined`:
   * the row names the record as everywhere else.
   *
   * Otherwise, when the list declares authored columns and they leave the
   * child's name field out (objectstack#35263), the row names the first
   * authored column that is a lookup to another record, under the same
   * candidate test: a line named by a stored COPY of the product's title reads
   * the product page's own name on every row, and the author already said
   * which columns tell the rows apart. Only the authored columns are read on
   * this path, and a template title (`titleFormat` with no declared name) is
   * no name field: the row keeps it.
   *
   * Where the rows lead by a lookup (`recordLink`, objectstack#46178) that
   * record names the row already, so nothing stands in for the name of a row
   * that leads to itself.
   */
  const compactNameField = React.useMemo((): string | undefined => {
    if (!compact || !objectSchema || !referenceField) return undefined;
    const nameField = resolveNameField(objectSchema);
    const relatedObjectName = objectName || api || '';
    const authoredColumns = Array.isArray(columns) ? columns : [];
    const authored = dropRedactedColumns(authoredColumns, redactedFields, objectSchema?.fields)
      .map(drawnColumnKey)
      .filter((key): key is string => !!key);
    const fields = objectSchema.fields;
    const candidate = (key: string): boolean =>
      key !== referenceField &&
      key !== rowLinkField &&
      !redactedFields.has(key) &&
      !PLATFORM_RECORD_COLUMNS.has(key) &&
      parentRelationshipFieldDef(fields, key) !== undefined &&
      !(perms?.isLoaded && relatedObjectName && !perms.checkField(relatedObjectName, key, 'read'));
    if (nameField !== referenceField) {
      if (rowLinkField !== undefined) return undefined;
      const declaredName = declaredNameField(objectSchema);
      if (!(typeof declaredName === 'string' && declaredName) && objectSchema.titleFormat) return undefined;
      if (!nameField || authored.length === 0) return undefined;
      if (authoredColumns.some((c) => drawnColumnKey(c) === nameField)) return undefined;
      return authored.find((key) => candidate(key) && isExpandableFieldType(parentRelationshipFieldDef(fields, key)));
    }
    const declared = Array.isArray(fields)
      ? fields.map((f: any) => f?.name).filter((n: unknown): n is string => typeof n === 'string')
      : fields && typeof fields === 'object'
        ? Object.keys(fields)
        : [];
    return [...authored, ...declared].find(candidate);
  }, [compact, objectSchema, referenceField, columns, redactedFields, objectName, api, perms, rowLinkField]);

  /**
   * The compact card's projection (objectstack#27056, Target 2): `id`, the
   * record's name field (or the column that stands in for it,
   * `compactNameField`) and the chip — what the card draws, nothing more. A
   * field only when the child declares it (or it is a platform column) and
   * the principal may read it. `undefined` — the list's own projection — when
   * the name cannot be read off a known field: no child definition, a legacy
   * `titleFormat` template (it may read any field), or no name field at all.
   */
  const compactSelect = React.useMemo((): string[] | undefined => {
    if (!compact || !objectSchema) return undefined;
    const declared = declaredNameField(objectSchema);
    const declaredName = typeof declared === 'string' && declared ? declared : undefined;
    if (!declaredName && objectSchema.titleFormat) return undefined;
    const derivedName = deriveTitleField(objectSchema);
    if (!declaredName && !derivedName) return undefined;
    const relatedObjectName = objectName || api || '';
    const projection = new Set<string>(['id']);
    for (const field of [compactNameField ?? declaredName, compactNameField ? undefined : derivedName, compactChipField, rowLinkField]) {
      if (!field || redactedFields.has(field)) continue;
      const known = parentRelationshipFieldDef(objectSchema.fields, field) !== undefined;
      if (!known && !PLATFORM_RECORD_COLUMNS.has(field)) continue;
      if (known && perms?.isLoaded && relatedObjectName && !perms.checkField(relatedObjectName, field, 'read')) continue;
      projection.add(field);
    }
    // ADR-0148 D2 — the owner the row Delete is offered by, as the list's own projection asks it.
    const ownerField = ownRowDeleteField({ objectSchema, objectName: relatedObjectName, perms, userId: perms?.userId });
    if (ownerField && !redactedFields.has(ownerField)
        && (!perms?.isLoaded || perms.checkField(relatedObjectName, ownerField, 'read'))) projection.add(ownerField);
    return Array.from(projection);
  }, [compact, objectSchema, objectName, api, perms, redactedFields, compactChipField, compactNameField, rowLinkField]);
  /** The field that names a row of this list: the compact card's stand-in, else the child's own name field, unless redacted. */
  const childNameField = compactNameField ?? resolveNameField(objectSchema);
  const rowNameField = childNameField && !redactedFields.has(childNameField) ? childNameField : undefined;
  // What goes on the wire: the card's projection, and the reference roots it
  // names, when it has one; the list's own otherwise.
  const wireSelect = compactSelect ?? selectFields;
  const wireExpand = compactSelect ? expandFields.filter((root) => compactSelect.includes(root)) : expandFields;
  const wireSelectKey = wireSelect ? wireSelect.join(',') : '';
  const wireExpandKey = wireExpand.join(',');

  // Sync internal state when data prop changes (e.g., parent fetches async data)
  React.useEffect(() => {
    if (dataProvided) {
      setRelatedData(data ?? []);
    }
  }, [data, dataProvided]);

  // ARITY of the parent-relationship field, read off the child object's own
  // schema above (objectui#7299). `false` unless that schema PROVES otherwise.
  // The fetch below waits for the schema to settle (objectui#10690), so a
  // multi-valued list sends the membership spelling on its first query. With no
  // schema to read — no `getObjectSchema`, or a read that threw — the schema
  // settles as `null` and this stays `false`: the list still fetches, with the
  // equality form, rather than holding its rows back.
  //
  // ⛔ The gate is on "settled", never on "a schema loaded". Waiting for a
  // schema would strand the rows of every related list whose `DataSource` has
  // no `getObjectSchema` or whose read rejects.
  // The seam's verdict, not a second reading of the metadata: the query below
  // and this flag must never be able to disagree about the arity, which is the
  // defect objectui#8882 records when two call sites each decide for themselves.
  const referenceFieldIsMultiValue = React.useMemo(
    () => isMultiValueRelationship(objectSchema?.fields, referenceField),
    [objectSchema, referenceField],
  );

  // Add-picker target schema, fetched lazily on first open. It drives the
  // picker's display column (`add.picker.labelField` → displayField), the
  // auto-derived multi-column layout, and type-aware cell rendering — without
  // it the dialog fell back to a single title-cased NAME column showing
  // machine names even though the page metadata declared `labelField: 'label'`
  // (#3365).
  const pickerObject = add?.picker?.object;
  const [pickerSchema, setPickerSchema] = React.useState<any>(null);
  React.useEffect(() => {
    if (!pickerOpen || !pickerObject || pickerSchema || !dataSource?.getObjectSchema) return;
    let cancelled = false;
    dataSource.getObjectSchema(pickerObject).then((s: any) => {
      if (!cancelled) setPickerSchema(s);
    }).catch((err: unknown) => {
      console.warn(`[RelatedList] Failed to fetch schema for ${pickerObject}:`, err);
    });
    return () => { cancelled = true; };
  }, [pickerOpen, pickerObject, pickerSchema, dataSource]);
  // The label column is the picked object's name field (ADR-0079: declared
  // `nameField`, else derived) when the add names no `labelField` — a derived
  // add never does (objectstack#36707: a contract's 合同 tab picker led with an
  // empty 「NAME」, the contract's name being `contract_number`). `name` only
  // until the schema is read.
  const pickerDisplayField = add?.picker?.labelField || resolveNameField(pickerSchema) || 'name';
  const pickerColumns = React.useMemo(() => {
    const derived = deriveLookupColumns(pickerSchema, { displayField: pickerDisplayField });
    return derived.length > 0 ? derived : undefined;
  }, [pickerSchema, pickerDisplayField]);

  // Developer hint for an `add` that cannot be honoured (#3838). `picker` is
  // REQUIRED on `add` by the spec (`RecordRelatedListProps.add`), so getting
  // here means the page metadata is off-spec — but nothing on the render path
  // parses it (the sdui-parser manifest gate compares top-level key names and
  // coarse types only), so the renderer is the first place able to say so. It
  // says WHICH key is missing, because the failure it replaces — a bare
  // `add.picker.object` read that threw and made SchemaRenderer swap the whole
  // list for a "failed to render" card — never mentioned `picker` at all.
  // Console-only, matching the in-file hint for the other partial
  // misconfiguration (`no referenceField/parentId` below): the block-level
  // dashed placeholder precedent in `renderers/record-related-list.tsx` is for
  // blocks that can render NOTHING (missing objectName), whereas here only the
  // Add affordance is unconfigured and the list body is perfectly fine.
  React.useEffect(() => {
    if (!add || pickerObject) return;
    console.warn(
      `[RelatedList] "${api || objectName || 'related list'}" declares add without add.picker.object — the Add affordance is not rendered. add.picker is required by the spec (RecordRelatedListProps.add): set add.picker.object to the object the picker should list.`,
    );
  }, [add, pickerObject, api, objectName]);

  // objectstack#27627 — a compact card's first rows arrive with the record
  // page's ONE read (`DataSource.getRecordPage`), which the page hands to the
  // related-count store before any card mounts. The card takes them there
  // rather than reading them again after its child definition settles: that
  // read was the page's second stage. Taken only where the payload asked the
  // card's own question — the first page in the list's declared order, with no
  // reader sort and no refresh since the mount — and held in this ref, so the
  // definition settling re-runs the effect without reading. Any other read is
  // the card's own, as before.
  const seededRead = React.useRef<{ key: string; read: Promise<{ total: number; rows: unknown[] }> } | null>(null);
  // objectstack#47356 — the count the last read of this list answered, and how
  // often a later read of the SAME list found another one: rows somebody else
  // added or removed, which nothing told this list about. The first answer moves
  // no count, whatever the list held before it: it belongs to the question the
  // totals were asked with. `of` names that question: list, record, filter and
  // re-read.
  const countedRead = React.useRef<{ of: string; count: number | null } | null>(null);
  const [countMoves, setCountMoves] = React.useState(0);
  // The query this list sent for the rows it shows; null while it sent none.
  const sentQuery = React.useRef<Record<string, unknown> | null>(null);

  React.useEffect(() => {
    // Stale-response guard: page flips re-run this effect while an earlier
    // window may still be in flight — a slow page-2 response must not
    // overwrite page 3 after the fact.
    let cancelled = false;
    sentQuery.current = null;
    // Every run is a new read, so an earlier failure no longer describes it.
    setLoadFailure(null);
    // A refused filter never reaches the wire (objectui#9050). The render
    // below shows the malformed-filter state instead, and this early return is
    // what keeps "no filter node" from being read as "no filter" by the query
    // builder further down.
    if (filterRefusal) {
      setLoading(false);
      return;
    }
    // Only auto-fetch when the caller didn't pass `data` at all. If the parent
    // explicitly passed an empty array, that means "no related records" — we
    // must NOT fall back to fetching all rows of the API (which would surface
    // unrelated data and confuse users).
    if (api && !dataProvided) {
      // Bug guard: if we don't know how to scope the query to the current
      // parent, the unfiltered fetch would dump the entire target object.
      // Render an explicit empty state instead — better than wrong data.
      const canScope = !!referenceField && parentId !== undefined && parentId !== null && parentId !== '';
      if (!canScope) {
        if (api && (parentId === undefined || parentId === null || parentId === '') && !referenceField) {
          // Developer hint: only surface in console once per mount.
          console.warn(
            `[RelatedList] "${api}" has no referenceField/parentId — refusing to fetch all rows. Pass relationshipField + parentId to scope the query.`,
          );
        }
        setRelatedData([]);
        setTotal(null);
        setHasMore(false);
        // Nothing is read, and the emptied rows hold no count (objectstack#36822).
        setCountKnown(false);
        setLoading(false);
        return;
      }
      setLoading(true);
      if (
        compact
        && windowed
        && fetchPage === 0
        && !fetchSortSpec
        && refreshNonce === 0
      ) {
        const seedKey = JSON.stringify([api, referenceField, String(parentId), filter ?? null]);
        if (seededRead.current?.key !== seedKey) {
          const read = RelatedCountStore.takeRows(
            api,
            referenceField!,
            String(parentId),
            filter as any,
            COMPACT_RELATED_ROWS,
            defaultSortSpec.length > 0 ? JSON.stringify(defaultSortSpec) : undefined,
          );
          seededRead.current = read ? { key: seedKey, read } : null;
        }
        const adopted = seededRead.current;
        if (adopted) {
          adopted.read.then(
            (result) => {
              if (cancelled) return;
              setRelatedData(result.rows as any[]);
              setTotal(result.total);
              setHasMore(result.total > result.rows.length);
              setCountKnown(true);
              setLoading(false);
            },
            (err) => {
              if (cancelled) return;
              setRelatedData([]);
              setTotal(null);
              setHasMore(false);
              setCountKnown(false);
              setLoadFailure({ error: err });
              setLoading(false);
            },
          );
          return () => {
            cancelled = true;
          };
        }
      }
      // ⭐ objectui#10690: the child definition GATES this query; it does not
      // refine it afterwards. The arity, `$expand` and `$select` below all read
      // it, so a query sent before it settles is one this effect would send
      // again. `objectSchemaReady` in the dependency list re-runs the effect
      // when it settles, and this return stops the run before that from
      // spending a query. Removing either half restores the double read, or
      // strands the rows. The loading placeholder is held while it waits.
      if (!objectSchemaReady) return;
      // objectstack#27056 — a compact card out of view, or counted at 0,
      // reads nothing; it reads once it comes into view (`rowsWanted` in the
      // dependency list). The placeholder holds meanwhile.
      if (!rowsWanted) return;
      // The parent-relationship condition, compiled to match the field's ARITY
      // (objectui#7299). A multi-valued relationship asks a MEMBERSHIP question
      // — "is this parent among the stored values" — and `$contains` is the
      // spelling the drivers execute for it, the one `driver-sql` names in the
      // `400 INVALID_FILTER` it answers the equality form with. Single-valued
      // keeps `=`, unchanged. The author never writes either: they named a
      // relationship, and its storage form is this component's business.
      const parentScope = composeParentScopeFilter(
        referenceField!,
        parentId!,
        objectSchema?.fields,
      ) as Record<string, any>;
      // Parent relationship AND the list's own scope (objectstack#7118). The
      // parent condition is never negotiable — an "additional" criterion may only
      // narrow this parent's children — and with nothing authored the query is
      // the untouched MongoDB-style object it has always been, rather than a
      // freshly lowered AST that means the same thing (the difference is
      // invisible on screen and visible to every caller pinning the wire).
      // objectstack#35892 — and the filter the reader set on the related tab,
      // which narrows further still.
      const queryFilter =
        listFilterNode === undefined && tabFilterNode === undefined
          ? parentScope
          : mergeFilterNodes(parentScope, listFilterNode, tabFilterNode);
      if (dataSource && typeof dataSource.find === 'function') {
        const params: Record<string, any> = { $filter: queryFilter };
        // Resolve reference columns server-side, the way every other list in
        // the tree does (objectui#10112). Omitted entirely when there is
        // nothing to expand, so a child object with no reference column sends
        // the byte-identical query it always sent.
        if (wireExpand.length > 0) params.$expand = wireExpand;
        // Ask only for what the principal may read and the list draws or its
        // row predicates read (objectui#10186). Omitted on a derived-columns
        // list — see `selectFields` for why that path sends no projection.
        if (wireSelect) params.$select = wireSelect;
        if (windowed) {
          params.$top = tabGrows ? (fetchPage + 1) * effectivePageSize : effectivePageSize;
          params.$skip = tabGrows ? 0 : fetchPage * effectivePageSize;
          // A user column sort becomes a server $orderby so ordering stays
          // global across pages; otherwise the schema's declared `sort` wins.
          const orderby = fetchSortSpec ?? defaultSortSpec;
          if (orderby.length > 0) params.$orderby = orderby;
        }
        // The query behind the tab's rows, for the grid's whole-set footer
        // and its 「select all N matching」 (objectstack#35892).
        const asked = { $filter: queryFilter, ...(params.$orderby ? { $orderby: params.$orderby } : {}) };
        // objectstack#42435 — the tab's first window arrives with the record
        // page's follow-up read when the page opens on this tab: the payload
        // asks the list the page opens as a tab at the tab's window
        // (`RELATED_TAB_WINDOW`), not a compact card's three rows. The tab
        // takes it there rather than reading it again beside the follow-up.
        // Taken only where the payload asked the tab's own question — the
        // first window in the list's declared order, with no reader filter,
        // sort or refresh since the mount — and held in `seededRead`, so the
        // effect re-running (the definition settling) reads nothing. A window
        // the payload did not ask (a list it asked at three rows, an authored
        // `limit` past the window) is the tab's own read, as before.
        if (
          tabGrows
          && fetchPage === 0
          && !fetchSortSpec
          && refreshNonce === 0
          && tabFilterNode === undefined
        ) {
          const seedKey = JSON.stringify(['tab', api, referenceField, String(parentId), filter ?? null, effectivePageSize]);
          if (seededRead.current?.key !== seedKey) {
            const read = RelatedCountStore.takeRows(
              api,
              referenceField!,
              String(parentId),
              filter as any,
              effectivePageSize,
              defaultSortSpec.length > 0 ? JSON.stringify(defaultSortSpec) : undefined,
            );
            seededRead.current = read ? { key: seedKey, read } : null;
          }
          const adopted = seededRead.current;
          if (adopted) {
            adopted.read.then(
              (result) => {
                if (cancelled) return;
                setRelatedData(result.rows as any[]);
                setTabFindParams(asked);
                setTotal(result.total);
                setHasMore(result.total > result.rows.length);
                setCountKnown(true);
                setLoading(false);
              },
              (err) => {
                if (cancelled) return;
                setRelatedData([]);
                setTotal(null);
                setHasMore(false);
                setCountKnown(false);
                setLoadFailure({ error: err });
                setLoading(false);
              },
            );
            return () => {
              cancelled = true;
            };
          }
        }
        sentQuery.current = params;
        dataSource.find(api, params).then((result) => {
          if (cancelled) return;
          const isArrayResult = Array.isArray(result);
          const items = rowsOf(result);
          setRelatedData(items);
          if (tabList) setTabFindParams(asked);
          const reportedTotal = windowed && !isArrayResult && typeof (result as any)?.total === 'number'
            ? (result as any).total as number
            : null;
          const counted = { of: JSON.stringify([api, referenceField, String(parentId), filterKey, refreshNonce]), count: windowed ? reportedTotal : items.length };
          if (countedRead.current?.of === counted.of && countedRead.current.count !== counted.count) setCountMoves((n) => n + 1);
          countedRead.current = counted;
          if (windowed) {
            setTotal(reportedTotal);
            // Prefer the server's own hint; a full page implies "maybe more"
            // when the backend reports neither total nor hasMore.
            setHasMore(
              !isArrayResult && typeof (result as any)?.hasMore === 'boolean'
                ? (result as any).hasMore as boolean
                : items.length === params.$top,
            );
          } else {
            setTotal(null);
            setHasMore(false);
          }
          setCountKnown(true);
          setLoading(false);
        }).catch((err) => {
          console.error('Failed to fetch related data:', err);
          if (cancelled) return;
          // A failed read is not an empty one (objectstack#26415): keep the
          // error, so the card draws the load-failed line, not "no records".
          setRelatedData([]);
          setTotal(null);
          setHasMore(false);
          setCountKnown(false);
          setLoadFailure({ error: err });
          setLoading(false);
        });
      } else if (listFilterNode !== undefined || tabFilterNode !== undefined) {
        // No adapter — the legacy raw-URL path, whose query language is
        // `filter[<field>]=<value>` and cannot carry an operator, let alone a
        // rule array. Dropping the authored filter here would answer with MORE
        // rows than the metadata asked for, silently: the exact class this key's
        // wiring exists to remove (objectstack#7118), so it refuses and says so
        // instead. Empty-and-loud beats wider-and-quiet; the guard above refuses
        // an unscoped fetch on the same reasoning.
        console.warn(
          `[RelatedList] "${api}" declares a filter but has no dataSource adapter — the raw-URL fallback cannot express it, so no rows are fetched. Pass a dataSource (RecordContext) to use a filtered related list.`,
        );
        setRelatedData([]);
        setTotal(null);
        setHasMore(false);
        setCountKnown(false);
        setLoading(false);
      } else if (referenceFieldIsMultiValue) {
        // The same refusal as the arm above, one cause earlier: this path's
        // `filter[<field>]=<value>` grammar has no MEMBERSHIP operator, so the
        // condition a multi-value relationship needs cannot be written here at
        // all (objectui#7299).
        //
        // Measured, not assumed. The repo's one operator contract for this
        // spelling is `drillUrlFilters`' `URL_FILTER_OPS` (objectstack-ai/objectstack#1752) — `gte`,
        // `lte`, `gt`, `lt` and nothing else — and its parser DROPS an
        // unrecognised suffix rather than downgrading it, so a hopeful
        // `filter[<field>][contains]=` would arrive as no condition whatsoever:
        // an unscoped fetch of the entire child table, exactly what the guard
        // above exists to prevent. The platform's own REST surface does not
        // take this bracket form at all — it reads one `filter=<JSON AST>`
        // param — so there is no third spelling to reach for either.
        //
        // That leaves bare `=`, which is this card's defect. Empty-and-loud
        // beats both a predicate known to be wrong and a silent full-table
        // scan.
        console.warn(
          `[RelatedList] "${api}" relates through the multi-value field "${referenceField}" but has no dataSource adapter — the raw-URL fallback's \`filter[<field>]=<value>\` grammar has no membership operator, so no rows are fetched. Pass a dataSource (RecordContext) to use a related list on a multi-value relationship field.`,
        );
        setRelatedData([]);
        setTotal(null);
        setHasMore(false);
        setCountKnown(false);
        setLoading(false);
      } else {
        const qs = new URLSearchParams({
          [`filter[${referenceField}]`]: String(parentId),
        }).toString();
        fetch(`${api}?${qs}`)
          // A non-2xx answer is a failed read, not a body to look for rows in
          // (objectstack#26415). Asked as `ok === false` — the Response's own
          // verdict — so a bare `{ json }` double reads as the success it means.
          .then(async (res) => {
            if (res.ok === false) throw await rawUrlReadFailure(res);
            return res.json();
          })
          .then(result => {
            if (cancelled) return;
            const items = Array.isArray(result) ? result : (result?.data || []);
            setRelatedData(items);
            setTotal(null);
            setHasMore(false);
            setCountKnown(true);
          })
          .catch(err => {
            console.error('Failed to fetch related data:', err);
            if (cancelled) return;
            setRelatedData([]);
            setTotal(null);
            setHasMore(false);
            setCountKnown(false);
            setLoadFailure({ error: err });
          })
          .finally(() => { if (!cancelled) setLoading(false); });
      }
    }
    return () => {
      cancelled = true;
    };
    // objectui#6697 — keyed on the two CONTENT strings, not on the memoised
    // objects they produce. `useMemo` is a pure optimisation, not a
    // correctness dependency: React may discard a cache and recompute even
    // when the deps compare equal, and `normalizeSortSpec`/`toFilterNode`
    // both hand back a FRESH value on every call (a new array; a freshly
    // lowered AST). Naming `defaultSortSpec`/`listFilterNode` here therefore
    // re-ran this effect — and re-fetched the whole collection — on a discard
    // alone, with nothing an author or a caller controls having changed. The
    // body still reads the memoised values; only the re-run condition moves,
    // onto the very keys the memos are already keyed on, so a content change
    // still refetches exactly as before.
    //
    // `referenceFieldIsMultiValue` belongs here for the same reason the two
    // relationship keys beside it do: it decides WHICH predicate this effect
    // sends (objectui#7299). It is a boolean, so a single-valued list re-runs
    // exactly as often as it did before — false → false is not a change.
    //
    // `expandKey` is the CONTENT of `expandFields` for the reason
    // `defaultSortKey` / `filterKey` are the content of their memos; see the
    // key's own comment above. `selectKey` is the same thing for the `$select`
    // projection (objectui#10186).
    //
    // `objectSchemaReady` is the gate's other half (objectui#10690): a boolean,
    // compared by value, that re-runs the effect when the child definition
    // settles. The definition itself reaches the query through `expandKey`,
    // `selectKey` and the arity flag, never named here by identity
    // (commandment #10). `wireExpandKey` / `wireSelectKey` are those two keys
    // as a compact card narrows them (objectstack#27056), and `rowsWanted` the
    // card's in-view / non-zero gate, a boolean. `compact` decides whether the
    // record page's payload may serve the read (objectstack#27627), a boolean.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, dataProvided, dataSource, referenceField, referenceFieldIsMultiValue, parentId, refreshNonce, windowed, effectivePageSize, fetchPage, fetchSortKey, tabGrows, tabFilterKey, defaultSortKey, filterKey, expandKey, selectKey, wireExpandKey, wireSelectKey, rowsWanted, objectSchemaReady, compact]);

  // objectstack#45359 — the record page asks this after a write nobody names
  // (the assistant's). A list showing its first rows in its declared order takes
  // them from the page's one request; any other window is the list's own query,
  // sent again. A list that failed to load asks too: any answer is news to it
  // (objectstack#45464).
  const showsFirstRows = windowed && fetchPage === 0 && !fetchSortSpec && tabFilterNode === undefined && !!referenceField;
  const showsOwnRows = !!api && !dataProvided && rowsWanted && !loading;
  useRelatedReader({
    windows: () => (showsOwnRows && showsFirstRows ? [{ object: api!, field: referenceField!, top: effectivePageSize }] : []),
    readAgain: async () => {
      if (!showsOwnRows) return [];
      const taken = showsFirstRows
        ? RelatedCountStore.takeRows(
            api!,
            referenceField!,
            String(parentId),
            filter as any,
            effectivePageSize,
            defaultSortSpec.length > 0 ? JSON.stringify(defaultSortSpec) : undefined,
          )
        : undefined;
      let read = await taken;
      if (!read) {
        if (!sentQuery.current || !dataSource?.find) return [];
        const result: any = await dataSource.find(api!, sentQuery.current);
        read = { rows: rowsOf(result), total: result?.total };
      }
      if (loadFailure) return [api!];
      return sameRelatedRows({ rows: relatedData, total: windowed ? total : null }, read) ? [] : [api!];
    },
  });

  // Windowed mode: a page beyond the (shrunken) collection — e.g. the last
  // row of the last page was just deleted — comes back empty. Step back one
  // page instead of stranding the user on an empty window.
  // A FAILED window is not an overflow: it keeps its page and its load-failed
  // line, so Retry reads the same window again (objectstack#26415).
  React.useEffect(() => {
    if (!windowed || loading || loadFailure) return;
    if (currentPage > 0 && relatedData.length === 0) {
      setCurrentPage((p) => Math.max(0, p - 1));
    }
  }, [windowed, loading, loadFailure, relatedData, currentPage]);

  // Retry: clear the failure and read again. `loading` goes up in the same
  // batch, so the render between the two never reads as an empty list (which
  // would answer `true` to the stack fold for one frame).
  const handleRetryRead = React.useCallback(() => {
    setLoadFailure(null);
    setLoading(true);
    setRefreshNonce((n) => n + 1);
  }, []);

  // A different parent (or relationship, or list scope) is a different
  // collection — restart from the first page. `filterKey` belongs here for the
  // same reason the other three do: page 3 of the unfiltered children is not
  // page 3 of the filtered ones.
  React.useEffect(() => {
    setCurrentPage(0);
  }, [api, referenceField, parentId, filterKey]);

  // Refetch when a mutation elsewhere signals this related object changed —
  // e.g. a child row action executed through the host retargets `api` and
  // dispatches `objectui:related-changed`. Only meaningful on the auto-fetch
  // path (parent-provided data is refreshed by the parent).
  //
  // `'*'` is the invalidation bus's "unknown scope — everything is stale"
  // wildcard (undo of an unknown operation, the record header's manual ⟳ in
  // objectui#3460): it must match EVERY list, exactly as `dataChangeMatches` in
  // `@object-ui/react` already does for the bus's own readers. A concrete
  // object name still has to be this list's own — a write to some other object
  // is not a reason to refetch here.
  React.useEffect(() => {
    if (!api || dataProvided) return;
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent).detail || {};
      if (detail.objectName && detail.objectName !== '*' && detail.objectName !== api) return;
      setRefreshNonce((n) => n + 1);
    };
    window.addEventListener('objectui:related-changed', onChanged as EventListener);
    return () => window.removeEventListener('objectui:related-changed', onChanged as EventListener);
  }, [api, dataProvided]);

  // Resolve reference-field display labels by batch-fetching referenced
  // records. For each reference-bearing column whose data is a primitive ID,
  // gather unique IDs and fetch them in one round trip per target object. The
  // resulting id → name map is exposed via `options` on the field meta so
  // the existing LookupCellRenderer renders a friendly label instead of the
  // raw ID; a `user` column has no `options` reader, so `makeCell` folds the
  // resolved name into the VALUE it hands that cell instead.
  //
  // [objectui#10112] The membership test is the canonical reference-bearing
  // family, not a private `lookup`/`master_detail` disjunction. That
  // disjunction named two of the family's four members, so a `user` column
  // holding a primitive id was never gathered here and never resolved
  // anywhere else either — the raw `sys_user` id was what the cell drew. This
  // is the FALLBACK half: the auto-fetch above now asks the server to expand
  // the same family, so this path runs for data a CALLER supplied, and for a
  // backend that does not honour `$expand`.
  //
  // objectstack#28470 — never the parent FK (`referenceField`): `filterFK`
  // drops it from every column list this component draws, so its name is one
  // nothing renders, and every row holds the same id — the record whose page
  // this is. It was the one lookup a seeded or self-read row always left bare
  // (the expansion above leaves it out for that reason), so each card paid a
  // `?$top=1` read of the page's own record after its rows arrived.
  //
  // objectstack#43151 — nor a lookup nothing here draws. The rows of the record
  // page's one request are whole records with only the drawn lookups expanded,
  // so without this every other lookup on them would cost a read of its own.
  // Drawn: the roots this list expands, and the field a row is named by.
  //
  // objectstack#46374 — the cells under this list ask it first
  // (`referenceReads`), so an id in this read costs no read of its own.
  const namesToRead = React.useMemo(
    () => (dataSource?.find
      ? bareReferences({ fields: objectSchema?.fields, rows: relatedData, drawn: (field) => field !== referenceField && (expandFields.includes(field) || field === rowNameField) })
      : []),
    // `expandKey` is the content of `expandFields`, as for the fetch above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataSource, objectSchema, relatedData, referenceField, expandKey, rowNameField],
  );
  const [nameAnswers, setNameAnswers] = React.useState<ReferenceAnswers>({});
  const referenceReads = React.useMemo(() => referenceReadsOf(namesToRead, nameAnswers), [namesToRead, nameAnswers]);
  React.useEffect(() => {
    // Skip ids already cached
    const tasks = namesToRead
      .map(({ fieldName, ids, ...rest }) => ({ ...rest, fieldName, ids: ids.filter((id) => !(String(id) in (lookupLabels[fieldName] || {}))) }))
      .filter(({ ids }) => ids.length > 0);
    if (tasks.length === 0) return;
    let cancelled = false;
    // Each read is taken as it comes: one slow object holds no other column.
    for (const task of tasks) {
      const { fieldName, target } = task;
      void readReferenceNames(dataSource!, task, (answers) => {
        if (!cancelled) setNameAnswers((prev) => withSettlement(prev, target, answers));
      }).then((names) => {
        if (!cancelled) setLookupLabels((prev) => ({ ...prev, [fieldName]: { ...prev[fieldName], ...names } }));
      });
    }
    return () => {
      cancelled = true;
    };
    // Intentionally exclude `lookupLabels` from deps: we add to the cache and
    // would otherwise loop. We dedupe via the `missing` check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, namesToRead]);

  // Confirm-delete dialog state. Replaces window.confirm() so the related
  // list matches the rest of the app's Shadcn AlertDialog UX.
  const [deleteTarget, setDeleteTarget] = React.useState<any | null>(null);
  // The list as one question or one selection sees it: its child object, its
  // relationship and its parent record.
  const bulkDeleteListKey = JSON.stringify([api ?? null, objectName ?? null, referenceField ?? null, parentId == null ? null : String(parentId)]);
  const { ask: askDelete, copy: deleteCopy } = useRelatedDeleteCopy({
    objectName: api ?? objectName,
    objectSchema,
    schemaReady: objectSchemaReady,
    dataSource,
    listKey: bulkDeleteListKey,
  });

  const handleDeleteRow = React.useCallback((row: any) => {
    askDelete({ record: row }, () => setDeleteTarget(row));
  }, [askDelete]);

  const { objectLabel } = useObjectLabel();
  /**
   * objectstack#36851 — a delete the server REFUSES (a hook, a record lock:
   * `409 RECORD_LOCKED`) says so, in the toast the object's list page shows
   * for the same refusal (`recordDelete` in `@object-ui/core`): "Failed to
   * delete LABEL", described by the producer-marked `userMessage` when the
   * refusal carries one (verbatim, `declaredUserMessage`), the read-only
   * sentence for an external datasource (ADR-0015), else the server's own
   * sentence with its machine prefix stripped. It used to reach the console
   * only, so the dialog closed and the row simply stayed. The row stays and
   * the dialog closes as before: the toast is the whole answer, so it stays
   * until it is closed or the delete runs again (objectstack#46108).
   */
  const handleConfirmDelete = React.useCallback(async () => {
    if (deleteTarget) {
      const refusal = refusalToast(toast, {
        name: 'delete',
        objectName: api,
        recordId: deleteTarget.id ?? deleteTarget._id,
      });
      refusal.close();
      try {
        await onRowDelete?.(deleteTarget);
        setRefreshNonce((n) => n + 1); // reflect the removal
      } catch (err) {
        const label = objectLabel({ name: api ?? '', label: objectSchema?.label ?? api ?? '' });
        const description =
          declaredUserMessage(err)
          ?? (isExternalWriteRefusal(err)
            ? t('form.readOnlyExternalSource', { defaultValue: 'This table is read-only. Its records come from an external data source that does not accept changes.' })
            : serverFaultMessage(err, t) ?? extractWriteErrorMessage(err));
        refusal.raise(
          t('objectActions.deleteFailed', { label, defaultValue: `Failed to delete ${label}` }),
          description ? { description } : undefined,
        );
      }
    }
    setDeleteTarget(null);
  }, [deleteTarget, onRowDelete, objectLabel, api, objectSchema, t]);
  // objectstack#35892 — the related tab's floating bar deletes the selected
  // rows (up to every matching row, with "select all"): one confirm that
  // counts them, then the data source's batch delete in one call where it
  // has one, else every row through the row delete this list was handed,
  // settled together as the list page settles them. One re-read, and the
  // outcome stays on screen: how many went, and how many did not, and why
  // (objectstack#37816): each distinct reason on its own line, led by the
  // names of the rows it refused, by the list page's rule (`bulkDeleteRefusalLines`).
  const [bulkDeleteTargets, setBulkDeleteTargets] = React.useState<any[] | null>(null);
  const [bulkDeleteOutcome, setBulkDeleteOutcome] = React.useState<{ listKey: string; succeeded: number; failed: number; reasons: string[] } | null>(null);
  // The selection and the outcome belong to the list they were taken on: its
  // child object, relationship and parent record. The record page reuses one
  // instance across its related tabs, so a change of any of those drops both
  // (during render, so no frame shows the old list's outcome), and an outcome
  // that settles after the change is never drawn on the new list.
  const [bulkDeleteListKeySeen, setBulkDeleteListKeySeen] = React.useState(bulkDeleteListKey);
  if (bulkDeleteListKeySeen !== bulkDeleteListKey) {
    setBulkDeleteListKeySeen(bulkDeleteListKey);
    setBulkDeleteTargets(null);
    setBulkDeleteOutcome(null);
  }
  const bulkDeleteOutcomeHere = bulkDeleteOutcome?.listKey === bulkDeleteListKey ? bulkDeleteOutcome : null;
  const handleBulkDeleteRows = React.useCallback((rows: any[]) => {
    if (rows.length > 0) askDelete({ count: rows.length }, () => setBulkDeleteTargets(rows));
  }, [askDelete]);
  const handleConfirmBulkDelete = React.useCallback(async () => {
    const rows = (bulkDeleteTargets ?? []).filter((row) => row?.id != null || row?._id != null);
    setBulkDeleteTargets(null);
    if (rows.length === 0) return;
    const ids = rows.map((row) => String(row.id ?? row._id));
    let succeeded = 0;
    // Each refused row and what refused it: the ids the batch call names (a
    // plain count names none), every row under a batch call that threw, each
    // rejected row delete.
    let refused: Array<{ record: any; err: unknown }> = [];
    if (api && typeof dataSource?.bulkDelete === 'function') {
      try {
        const answer = await dataSource.bulkDelete(api, ids);
        succeeded = Math.min(ids.length, typeof answer === 'number' ? answer : answer.succeeded);
        if (typeof answer !== 'number') {
          const byId = new Map(rows.map((row, i) => [ids[i], row]));
          refused = (answer.errors ?? []).flatMap((rowError) => {
            const record = byId.get(String(rowError.id));
            return record ? [{ record, err: declaredUserMessage(rowError) ?? rowError.error }] : [];
          });
        }
      } catch (err) {
        console.error('[RelatedList] bulk delete failed', err);
        refused = rows.map((record) => ({ record, err }));
      }
    } else if (onRowDelete) {
      const settled = await Promise.allSettled(rows.map((row) => Promise.resolve(onRowDelete(row))));
      succeeded = settled.filter((result) => result.status === 'fulfilled').length;
      refused = settled.flatMap((result, i) =>
        result.status === 'rejected' ? [{ record: rows[i], err: result.reason as unknown }] : [],
      );
    }
    const failed = ids.length - succeeded;
    setBulkDeleteOutcome({
      listKey: bulkDeleteListKey,
      succeeded,
      failed,
      reasons: failed > 0 ? bulkDeleteRefusalLines({ t, objectDef: objectSchema }, refused) : [],
    });
    setRefreshNonce((n) => n + 1);
  }, [bulkDeleteTargets, onRowDelete, dataSource, api, t, objectSchema, bulkDeleteListKey]);

  /**
   * May the caller Add existing here? The write's row of the affordance-to-grant
   * map (`resolveAffordance` in `@object-ui/core`, objectui#12082), asked of the
   * object the write goes to:
   *
   *  - with a `linkField` the picked records become link rows of THIS list's
   *    object (`api`, the junction) — a create of the child, `relatedNew`, the
   *    row the list's "+ New" reads;
   *  - without one the picked record itself is re-parented — an update of the
   *    picked object (`picker.object`), `relatedRowEdit`, the row a related
   *    list row's Edit reads.
   *
   * The button and its dialog are withheld when the row is closed: the server
   * refuses that write for this caller. With no permission provider every
   * grant reads open, as before.
   *
   * A link row is a child created under the page's record, so the child's
   * `create.visibleWhen` is judged against that record too, by New's own
   * function (objectstack#45599). With no record in context it is not judged.
   */
  const addLinkField = add?.linkField;
  const parentInContext = recordContext?.recordId != null;
  const addCreateAllowed = React.useMemo(() => {
    if (!addLinkField) return false;
    const verdict = resolveAffordance('relatedNew', { objectSchema, objectName: api, perms });
    return verdict.allowed && (!parentInContext || relatedCreateVisible(verdict.predicates, {
      record: parentRecord,
      fields: parentFields,
      scope: predicateScope,
    }));
  }, [addLinkField, objectSchema, api, perms, parentInContext, parentRecord, parentFields, predicateScope]);
  const addGranted = !add
    ? false
    : add.linkField
      ? addCreateAllowed
      : resolveAffordance('relatedRowEdit', {
          objectSchema: add.picker?.object === api ? objectSchema : null,
          objectName: add.picker?.object,
          perms,
        }).allowed;
  /**
   * Can the write the pick ends in land at all, beyond the caller's grant?
   *
   *  - The pick is sent as ONE cross-object `POST /batch` (`handleAddRecords`
   *    below), which the server gates as `bulk ∧ <the op>` on every object it
   *    writes. The grant row above already asks the op's half (create or
   *    update) of the effective API operation set; the `bulk` half is asked
   *    here, of the same object, from the same set (`/me/permissions`
   *    `apiOperations`, never the raw `apiMethods`). No set handed down
   *    (unrestricted object, no provider) keeps the default-allow answer.
   *  - A re-parent writes the relationship field of the picked record. When
   *    that field is read-only by hand on every record (`readonly` or
   *    `uiReadonly`), the console offers no write of it, as a create form
   *    offers none. Judged where the picked object is this list's own, whose
   *    definition is held; a junction link writes a new row and is not judged
   *    here.
   *
   * Either one closed withholds the button and its picker, so a person is
   * never offered a link the server or the form would refuse.
   */
  const addWriteObject = !add ? undefined : add.linkField ? api : add.picker?.object;
  const addWriteOps = addWriteObject ? perms?.getObjectApiOperations?.(addWriteObject) : undefined;
  const addBatchServed = !Array.isArray(addWriteOps) || addWriteOps.includes('bulk');
  const addRelationshipWritable = !add || !!add.linkField || add.picker?.object !== api
    || !fieldStaticallyReadOnlyByHand(
      parentRelationshipFieldDef(objectSchema?.fields, referenceField) as Parameters<typeof fieldStaticallyReadOnlyByHand>[0],
    );
  const addWritable = addBatchServed && addRelationshipWritable;

  // Add existing records via picker → create link rows (junction) or re-parent
  // (1:m), all of them in ONE transactional batch (objectstack#35601, ADR-0119
  // D4): the cross-object `POST /batch` commits every row or none, so a pick
  // of three that fails on one adds nothing. Never a loop of single writes,
  // which left the rows before the failure in place. A data source without
  // the batch offers no add (`addBatchable`). Server-side insert rules (e.g.
  // the AI-seat cap) surface inline.
  const addBatchable = typeof (dataSource as DataSource | undefined)?.batchTransaction === 'function';
  const handleAddRecords = React.useCallback(async (records: any[]) => {
    if (!add || !dataSource || !api || referenceField == null || parentId === undefined || parentId === null) return;
    const ds = dataSource as DataSource;
    if (typeof ds.batchTransaction !== 'function') return;
    const vf = add.picker.valueField || 'id';
    const operations: Parameters<NonNullable<DataSource['batchTransaction']>>[0] = [];
    // The picked record behind each op, index-aligned with `operations`.
    const opPicks: Array<{ rec: any; pickedId: unknown }> = [];
    for (const rec of records || []) {
      const pickedId = rec?.[vf] ?? rec?.id;
      if (pickedId == null) continue;
      opPicks.push({ rec, pickedId });
      operations.push(add.linkField
        ? { object: api, action: 'create', data: { [referenceField]: parentId, [add.linkField]: pickedId } }
        : { object: add.picker.object, action: 'update', id: String(pickedId), data: { [referenceField]: parentId } });
    }
    setPickerOpen(false);
    if (operations.length === 0) return;
    setAddBusy(true);
    setAddError(null);
    try {
      await ds.batchTransaction(operations);
      setRefreshNonce((n) => n + 1);
    } catch (err: any) {
      const outcome = saveOutcomeMessage(err, t);
      if (outcome) {
        // The rows may be linked all the same (objectstack#44545): the list says.
        setRefreshNonce((n) => n + 1);
        setAddError(outcome);
        return;
      }
      const raw = err?.body?.error ?? err?.error ?? err?.message ?? String(err);
      const serverReason = typeof raw === 'string' ? raw : typeof raw?.message === 'string' ? raw.message : 'Failed to add';
      // An object whose API does not serve the write the link uses answers
      // `405 OBJECT_API_METHOD_NOT_ALLOWED` with an English sentence for
      // developers. A person reads the shared reader's sentence instead: in
      // their language, what could not be done here and why, then any hint
      // the app marked for them. The object is the one the refusal names,
      // else the one written.
      const reason = apiMethodRefusalMessage(err, t, {
        change: 'link',
        object: add.linkField ? api : add.picker.object,
        label: (name) => objectLabel({ name, label: name === api ? (objectSchema?.label ?? name) : name }),
      }) ?? serverFaultMessage(err, t) ?? serverReason;
      // objectstack#35726 — the batch refusal names the op it is for
      // (`failedOperation.index`, which the client SDK carries on
      // `err.details`, the flat refusal body). Name the picked record at that
      // index by the label the picker shows; with no index inside the ops
      // sent, the server's reason alone, as before.
      const failedIndex = err?.details?.failedOperation?.index;
      const failedPick = Number.isInteger(failedIndex) ? opPicks[failedIndex] : undefined;
      const shownLabel = failedPick?.rec?.[pickerDisplayField];
      const failedLabel = failedPick
        ? String(shownLabel != null && String(shownLabel) !== '' ? shownLabel : failedPick.pickedId)
        : undefined;
      setAddError(failedLabel ? `${failedLabel}: ${reason}` : reason);
    } finally {
      setAddBusy(false);
    }
  }, [add, dataSource, api, referenceField, parentId, pickerDisplayField, objectLabel, objectSchema, t]);

  /**
   * The related tab's one visible add button. With a picker it opens it — the
   * picker's first row is 「新建」 when New is offered too — and with none it
   * creates a new row directly (New). `null` when neither is offered.
   *
   * objectstack#37251 — the entry is named for what it does: 「添加」 / Add
   * (or the authored `add.label`) only where it opens a picker; where it can
   * only create (a `master_detail` child with no catalog, since
   * objectstack#36704) it reads 「新建」 / New, the create form's own name.
   *
   * objectstack#45922, objectstack#45272 — where the page authored no `add`,
   * the picker is the platform's inference (`derivedAddOf`), never the main
   * way in: New is the button, and the picker sits with Import in the ⋮ beside
   * it (`RelatedTabMenu`). It is 「关联已有」 / Link existing where it re-parents
   * rows that already exist (a plain lookup, `relinksChildren`), and 「添加」 /
   * Add where a pick creates a row from the catalog. With no New to offer, the
   * picker is the button itself. An authored `add` is the button, as before.
   */
  const pickerOffered = !!add && !!add.picker?.object && !!dataSource && addGranted && addBatchable && addWritable;
  const relinksChildren = !!derivedAdd && !derivedAdd.linkField;
  const pickerLabel = add?.label
    || (relinksChildren
      ? t('detail.linkExisting', { defaultValue: 'Link existing' })
      : t('detail.add', { defaultValue: 'Add' }));
  const openPicker = () => { setAddError(null); setPickerOpen(true); };
  const pickerInMenu = !!derivedAdd && pickerOffered && !!onNew;
  const pickerEntry: RelatedHeadEntry = {
    key: 'picker',
    label: pickerLabel,
    icon: relinksChildren ? Link2 : Plus,
    disabled: addBusy,
    onSelect: openPicker,
    marks: relinksChildren ? { 'data-related-link-existing': '' } : { 'data-related-add': '' },
  };
  const importEntry: RelatedHeadEntry | null = onImport
    ? { key: 'import', label: t('common.import'), icon: Upload, disabled: importDisabled, onSelect: () => onImport(), marks: { 'data-testid': 'related-list-import' } }
    : null;
  const addEntry: { label: string; disabled: boolean; onClick: () => void } | null = pickerOffered && !pickerInMenu
    ? { label: pickerLabel, disabled: addBusy, onClick: openPicker }
    : onNew
      ? {
          label: t('detail.new', { defaultValue: 'New' }),
          disabled: !!newDisabled,
          onClick: () => onNew(),
        }
      : null;

  // Generate effective columns from explicit prop or object schema fields.
  // Behavior:
  //  - Hide the parent FK column (already implicit context).
  //  - Skip image and large-blob fields that bloat row height.
  //  - Skip fields with no visible value across the current rows.
  //  - Prefer name-like fields (name, title, subject, ...) first.
  //  - Cap at `maxColumns` to keep the related card readable; users can
  //    click "View All" to see the full list.
  const effectiveColumns = React.useMemo(() => {
    const relatedObjectName = objectName || api || '';
    // FLS: drop columns the current user cannot read on the related object.
    // The gate is shared with the `$select` projection (objectui#10186).
    const filterFLS = (cols: any[]): any[] => keepReadableColumns(cols, perms, relatedObjectName, objectSchema?.fields);
    const filterFK = (cols: any[]): any[] => dropParentKeyColumn(cols, referenceField, objectSchema?.fields);

    /**
     * [objectui#9053] Redaction — the block-level authoring preference, asked
     * on EVERY path below rather than only over the authored array.
     *
     * Identity is resolved the way this component resolves it everywhere else
     * (`accessorKey || columnIdentity`), because that is the key it RENDERS
     * through: filtering on any other reading would leave a column refused by
     * name and drawn by accessor.
     *
     * ⛔ Fail-OPEN on a column it cannot name, exactly like `filterFLS` beside
     * it. Whether an entry whose identity does not resolve should be kept or
     * dropped is objectui#8793's question, not this one, and answering it here
     * would fold two policies into one diff.
     */
    const isRedacted = (key: unknown): boolean =>
      redactedFields.size > 0 && !!key && redactedFields.has(String(key));
    const filterRedacted = (cols: any[]): any[] => dropRedactedColumns(cols, redactedFields, objectSchema?.fields);

    /**
     * Does this cell have nothing to show? **THE** definition of emptiness on
     * this surface (objectui#8459), read by BOTH places that decide what the
     * reader sees:
     *
     *  - `pruneEmpty`, which drops a COLUMN whose every cell is empty;
     *  - the placeholder branch of `makeCell`, which draws the muted em-dash
     *    for an individual CELL.
     *
     * The two MUST agree, because one is defined in terms of the other:
     * `pruneEmpty` keeps a column when `.some()` cell is not empty, and that
     * promise ("a column you can see has something in it") is only true when
     * "empty" means the same thing as "this cell draws the placeholder".
     * They did not agree. The cell branch tested `null | undefined` alone, so
     * the two clauses below that it lacked — whitespace-only strings and empty
     * arrays — were pruned at the column level and rendered as *visually blank
     * cells* in any column that survived because some other row had a value.
     * Measured in real DOM: a `note` column holding `['   ', 'real']` kept its
     * header and painted the first cell with three spaces, where the very same
     * function draws `—` for `null`.
     *
     * ## Why this does NOT delegate to `DetailSection`'s `hasCellValue`
     *
     * ⚠️ objectui#8496 put the four members BOTH functions share into
     * `@object-ui/core`'s `isEmptyValue` and had each call it. That is a shared
     * FLOOR, not a merge: this predicate and `hasCellValue` stay two functions
     * on purpose, because a grid COLUMN and a record ROW ask the question at two
     * granularities, and objectui#8459 measured this one as the better-shaped
     * answer here. ⛔ Do not "finish the job" by deleting one of them.
     *
     * Measured, not assumed. `hasCellValue` answers `true` for every non-null
     * `object`, and `typeof [] === 'object'` — so it calls an EMPTY ARRAY a
     * VALUE. This surface calls it empty, and that is the answer a grid needs:
     * `SelectCellRenderer` maps `[]` over zero options and paints nothing, so
     * an all-`[]` column pruned here would instead survive and render a column
     * of blank cells. Delegating would therefore *introduce* the defect this
     * function exists to remove. The two surfaces agree on every scalar (both
     * trim) and on non-empty objects (both VALUE, so type-aware renderers keep
     * drawing coordinates, addresses and badges); they differ only on `[]`,
     * and here the finer line is the right one.
     *
     * `0` and `false` are VALUES on both — no clause below matches them.
     *
     * Pinned end-to-end (DOM, not predicate) in
     * `__tests__/RelatedList.emptinessAgreement-8459.test.tsx`.
     */
    const isValueEmpty = (v: any) =>
      // THE FLOOR, asked by name (objectui#8496): `null`, `undefined`, `''`,
      // `[]`. Those four are no longer spelled here.
      isEmptyValue(v) ||
      // THE EXTENSION, and the only one: a WHITESPACE-ONLY string is empty in a
      // grid cell. It is not a floor member because the gallery, the kanban and
      // the shared cell renderers all keep `'   '` a value; only this surface
      // and `record:details` trim, each for the reason objectui#8350 measured.
      (typeof v === 'string' && v.trim() === '');

    const pruneEmpty = (cols: any[]): any[] => {
      if (!relatedData.length) return cols;
      return cols.filter((c) => {
        const key = c?.accessorKey || columnIdentity(c);
        if (!key) return true;
        // A `null` the field has a word for ("Unlimited") is a cell that says
        // something, so its column stays (objectstack#45528).
        const def = objectSchema?.fields?.[key];
        return relatedData.some((r) => !isValueEmpty(r?.[key]) || nullLabelOf(r?.[key], def) !== undefined);
      });
    };

    // Build a type-aware cell renderer for a field — so select options resolve
    // to friendly labels/badges, lookups to names, currency/date to formatted
    // values, etc. Shared by BOTH the explicit-columns path and the
    // auto-derived path so a `status` column reads "Planned" (badge), never the
    // raw `planned`, regardless of how the columns were supplied.
    const makeCell = (key: string, declaredDef: any): ((value: any, row?: Record<string, unknown>) => any) | undefined => {
      // A field a quantity points at is a unit code field (ADR-0158).
      const def = withObjectUnitCode(declaredDef, key, objectSchema?.fields);
      // ⛔ A column whose field carries no `type` gets NO cell — and therefore
      // none of the objectui#8459 placeholder below. That boundary is
      // DELIBERATE, and objectui#8477 is the card that measured it and chose to
      // write it down here rather than close it.
      //
      // THE GAP, stated honestly: `pruneEmpty` above judges this very column
      // with the full `isValueEmpty`, so a column survives because *some other
      // row* has a value — and this row's whitespace-only cell then paints
      // visually blank, the exact UI the em-dash below exists to prevent,
      // reached through the one door that never gets a cell. Measured: an
      // undeclared `memo` column holding `'   '` renders a blank `div.truncate`
      // while its sibling row renders `real memo`.
      //
      // ⚠️ WHY "just attach a minimal cell here" IS NOT A SHORTCUT — IT SHIPS A
      // CRASH. The data-table's no-cell branch is not a pass-through: with no
      // `cell` it applies TWO transforms — `String(value)` for a non-null
      // object, and `formatCellValue(value)`, the locale ISO date/datetime face
      // objectui#7443 and the card behind `c15d7eca6` spent two cards folding into ONE home —
      // whereas a `cell`'s return value is handed STRAIGHT to React, with no
      // way to defer any single value back to that default. Measured on one
      // untyped column, same row, `tbody` innerHTML byte for byte, no-cell
      // versus a cell returning its argument unchanged:
      //
      //   `real memo` / `0` / `false`   identical
      //   ISO date `2026-07-04`         `Jul 4`                 becomes `2026-07-04`
      //   ISO datetime                  `Mar 5, 2024, 02:30 PM` becomes the raw ISO string
      //   array `['a','b']`             `a,b`                   becomes `ab`
      //   object `{latitude,longitude}` `[object Object]`       THROWS
      //                                 "Objects are not valid as a React child"
      //
      // The object row is not a rendering difference, it is a crash — and
      // untyped columns rendering `[object Object]` are precisely the
      // population such a cell reaches first.
      //
      // ⛔ Choosing whether to attach a cell by INSPECTING THE VALUE is the same
      // idea in a disguise: that is inferring a type from a value, fenced off
      // by objectui#8477 explicitly.
      //
      // ⇒ SUCCESSOR — objectui#8817. The layer that owns "how a value renders
      // when there is no cell" is the data-table itself, so it also owns "what
      // an empty one draws"; fixing it from out here would force a SECOND
      // spelling of `formatCellValue` (a `useCallback` inside that component,
      // exported nowhere, closing over its own language state). That is a
      // product-wide behaviour change with its own ruling to make — is the
      // table's "empty" this file's `isValueEmpty`, or does the disagreement
      // merely move up one layer? Until it lands, this boundary stands.
      //
      // REACHABILITY, so the next reader need not re-derive it: this line is
      // reached only for a field that IS declared and carries no `type`. The
      // card's own case — a column key the schema never declares — never
      // arrives here at all: both explicit-column call sites guard with
      // `def ? makeCell(...) : undefined`, and the auto-derived walk guards with
      // `if (def.type)`. The `if (!CellRenderer)` line just below is, by
      // contrast, DEAD: `getCellRenderer` is typed to return a component and
      // ends in `standardMap[fieldType] || TextCellRenderer`, so it never
      // returns a falsy renderer — measured over seven spellings, including
      // ones no producer can emit, all of which resolved to `TextCellRenderer`.
      if (!def?.type) return undefined;
      const rendererType = resolveCellRendererType({ type: def.type, format: def.format, widget: def.widget }) || def.type;
      const CellRenderer = getCellRenderer(rendererType);
      if (!CellRenderer) return undefined;
      const isLookup = def.type === 'lookup' || def.type === 'master_detail';
      const resolvedMap = isExpandableFieldType(def) ? lookupLabels[key] : undefined;
      // `options` is how `LookupCellRenderer` takes a resolved label, and only
      // it — so the injection stays on the two types that read it. A `user`
      // cell is served one line down instead (objectui#10112).
      const lookupOptions =
        isLookup && resolvedMap && Object.keys(resolvedMap).length > 0
          ? Object.entries(resolvedMap).map(([id, label]) => ({ value: id, label }))
          : undefined;
      /**
       * A resolved `user` reference, handed to the cell as the RECORD SHAPE
       * that cell already documents (objectui#10112).
       *
       * `UserCellRenderer` reads `value` and nothing else: an object is a
       * person (`name || username`, with initials for the avatar), a primitive
       * is an unresolved reference and draws as one. It has no `field.options`
       * reader and no fetch of its own, so the batch map above cannot reach it
       * the way it reaches a lookup — the only seam is the value.
       *
       * ⛔ This is not a second resolver. The name comes from the one batch
       * map in this file, which resolves through `resolveRelatedLookupLabel`
       * (ADR-0079: the target object's declared `nameField` / `titleFormat`) —
       * the same resolver the lookup column and the cell's own fetch use. All
       * that happens here is a re-shape from the map's `id -> name` into the
       * `{ name }` the user cell reads.
       */
      const resolveUserValue = (value: any): any => {
        if (def.type !== 'user' || !resolvedMap) return value;
        if (typeof value !== 'string' && typeof value !== 'number') return value;
        const name = resolvedMap[String(value)];
        return name ? { name } : value;
      };
      const fieldMeta: FieldMetadata = {
        name: key,
        label: def.label || key,
        type: def.type,
        ...((lookupOptions || def.options) && { options: lookupOptions || def.options }),
        ...(def.currency && { currency: def.currency }),
        // The spec's one declaration of a fixed currency: `FieldSchema`
        // refuses a field-level `currency`, so without this a fixed-EUR amount
        // read in the tenant's currency in this list (objectui#12242).
        ...(def.currencyConfig && { currencyConfig: def.currencyConfig }),
        // A quantity's unit (ADR-0158): the number cell draws its label and
        // display decimal places from it.
        ...((def as { unitConfig?: unknown }).unitConfig ? { unitConfig: (def as { unitConfig?: unknown }).unitConfig } : {}),
        // The list a text value is taken from: a country code reads as its name.
        ...((def as { valueDomain?: unknown }).valueDomain ? { valueDomain: (def as { valueDomain?: unknown }).valueDomain } : {}),
        // A formula's declared result type, which picks its face in the formula
        // cell: `currency` draws through the currency cell with the
        // `currencyConfig` above. Without it a money formula read as a bare
        // number in this list (objectstack#27430).
        ...(def.returnType && { returnType: def.returnType }),
        ...(def.precision !== undefined && { precision: def.precision }),
        ...((def as any).scale !== undefined && { scale: (def as any).scale }),
        // Beside `scale`, whose scale-0 grouping heuristic it overrides in the
        // number cell (objectui#11026).
        ...(def.useGrouping !== undefined && { useGrouping: def.useGrouping }),
        // A percent field's read-only face: `plain` drops the percent cell's
        // progress bar in this list (objectstack#28255).
        ...((def as any).percentDisplay !== undefined && { percentDisplay: (def as any).percentDisplay }),
        // A percent field's declared `max` is its STORAGE statement: the cell
        // reads it through the spec's `percentScaleOf` (a fraction unless `max`
        // is above 1). Dropped here, a whole-stored `50` (`max: 100`) would
        // read `5000%` in this list (objectui#11475).
        ...((def as any).max !== undefined && { max: (def as any).max }),
        ...(def.format && { format: def.format }),
        // The FIELD's deadline declaration (objectui#11815): without it a
        // child row's declared deadline never reads overdue in this list.
        ...(def.dueLike !== undefined && { dueLike: def.dueLike }),
        // objectui#6837 half 2 narrowed the READ to `reference` (the only
        // spelling the protocol declares — `FieldSchema` refuses `reference_to`
        // by name), and objectui#11070 round 4 moved the EMITTED key with it:
        // the target contract here, `FieldMetadata`
        // (`LookupFieldMetadata.reference` in `@object-ui/types`), handed
        // straight to `CellRenderer` as `field`, declares `reference`.
        ...(def.reference && { reference: def.reference }),
        ...(def.reference_field && { reference_field: def.reference_field }),
      };
      return (value: any, row?: Record<string, unknown>) => {
        // ONE definition of emptiness with `pruneEmpty` — see `isValueEmpty`.
        // This used to test `null | undefined` alone, which let a
        // whitespace-only string or an empty array through to a renderer that
        // paints nothing, in a column `pruneEmpty` had already judged empty.
        if (isValueEmpty(value)) {
          return React.createElement(EmptyValue, { nullLabel: nullLabelOf(value, def) });
        }
        return React.createElement(CellRenderer, {
          value: resolveUserValue(value),
          field: fieldMeta,
          // The CHILD row's own `settledWhen` verdict (objectui#11815), judged
          // against the row the table hands this cell — never the parent record.
          deadlineSettled: isDeadlineSettled(def, row, { scope: predicateScope, fields: objectSchema?.fields }),
          // Every cell this builder makes is one of a table COLUMN's cells
          // (objectstack#26344, the grid's objectstack#25884): an undeclared
          // `date` reads in one absolute face down the column, its relative
          // phrase the tooltip. A declared `format` still wins.
          inGridColumn: true,
          // Every cell gets its ROW, as the grid's do: a quantity reads its unit
          // code and organization there (ADR-0158), a queue member which kind of
          // id it holds. A record-mode amount reads its currency there too
          // (ADR-0144 D2): its sibling code field, or, when it follows the
          // parent, the record this list hangs under, laid on the row by
          // `withFollowedParent`.
          dependentValues: recordCurrencyField(def) !== undefined
            ? withFollowedParent(row, def, parentRecord) ?? undefined
            : row,
        });
      };
    };

    // Normalize bare-string column entries (e.g. `'user_agent'`) into the
     // `{accessorKey, header}` shape the data-table renderer expects, and attach
     // a type-aware cell renderer resolved from the object schema.
     // Without this, page authors passing `columns: ['status', 'amount']`
     // would see raw values (e.g. `planned`, unformatted numbers).
     const fieldHeader = (key: string, def: any): string =>
       def?.label || resolveFieldLabel(relatedObjectName, key, key);
     const normalizeColumn = (c: any): any => {
       if (typeof c !== 'string') {
         // Object column: resolve the identity ONCE, then hand the table an
         // entry that already speaks the table's own vocabulary.
         //
         // Every read in this file resolves identity canonical-first through
         // the shared `columnIdentity` reader (objectui#3104), so
         // `{ field: 'status' }` passes
         // the FLS filter, the FK filter, `pruneEmpty` and the sort row. The
         // data-table it feeds does NOT: it normalizes its accessor as
         // `accessorKey: col.accessorKey || col.name` and never looks at
         // `field`. An entry authored in the spec-canonical spelling therefore
         // used to survive every metadata-aware filter and then render a header
         // over `row[undefined]` — blank cells, no warning (objectui#5022; the
         // objectui#3951 shape, one spelling over).
         //
         // The stamp goes HERE rather than in the table's normalization
         // because `accessorKey` is the table LIBRARY's key, not metadata:
         // `column-identity.ts` names it `TABLE_ADAPTER_COLUMN_KEY` and keeps
         // the canonicalizing fold away from it on purpose. Resolving the
         // metadata vocabulary inside the adapter would merge the two
         // vocabularies in the one place that module says must stay separate;
         // translating at the boundary keeps the adapter monolingual.
         //
         // Mirror, don't move: the authored spelling is left in place (a host
         // reading `field`/`name` off these columns keeps working), and an
         // author-supplied `accessorKey` is never overwritten — a deliberate
         // divergence between the table slot and the metadata key belongs to
         // the author. An entry with no resolvable identity is returned
         // untouched, so nothing is invented for it.
         const key = c?.accessorKey || columnIdentity(c);
         if (!c || !key) return c;
         const patch: Record<string, unknown> = {};
         if (!c.accessorKey) patch.accessorKey = key;
         // The display half of the SAME boundary (objectui#5351). The spec
         // spells a column's text `ListColumnSchema.label`; the adapter spells
         // it `TableColumn.header` and, since objectui#5120, reads only that.
         // The alias it used to carry (`header: col.header || col.label`) is
         // gone, so this producer translates instead — otherwise every
         // `record_related_list` block whose columns are authored the spec way
         // arrives headerless. An author-supplied `header` is never overwritten,
         // for the same reason `accessorKey` isn't: it addresses the table
         // directly.
         if (!c.header) {
           // With no text of its own, the entry takes the field's label, as the
           // string form does. An authored `''` stays: a blank header on purpose.
           const def = (objectSchema?.fields as any)?.[key];
           const blank = c.header === '' || c.label === '';
           const text = columnHeader(c) ?? (def && !blank ? fieldHeader(String(key), def) : undefined);
           if (text) patch.header = text;
         }
         // Attach a cell renderer when it lacks one and we can resolve the
         // field def — preserves any author-supplied cell/render.
         if (!c.cell && !c.render) {
           const def = (objectSchema?.fields as any)?.[key];
           const cell = def ? makeCell(String(key), def) : undefined;
           if (cell) patch.cell = cell;
         }
         // Nothing to add: return the INPUT entry by reference, so the
         // downstream `useMemo`s keep a stable dependency on the common path.
         return Object.keys(patch).length > 0 ? { ...c, ...patch } : c;
       }
       const fieldDef = objectSchema?.fields?.[c] as any;
       const header = fieldHeader(c, fieldDef);
       const col: any = { accessorKey: c, header, fieldDef, fieldType: fieldDef?.type };
       const cell = fieldDef ? makeCell(c, fieldDef) : undefined;
       if (cell) col.cell = cell;
       return col;
     };
     if (columns && columns.length > 0) {
       const normalized = columns.map(normalizeColumn);
       // [objectui#9053] Redaction is applied to the authored candidates FIRST
       // and their emptiness judged HERE, so an array emptied by redaction
       // behaves exactly as it already does when the BLOCK empties it upstream
       // — it falls through to the derivation below, which is redaction-filtered
       // too. That keeps one outcome for one input: the same authoring must not
       // render a derived list when the block happened to name the column and an
       // empty one when only this component could. ⛔ What an emptied-by-security
       // column set should LOOK like is objectui#9053's deferred question; this
       // deliberately answers it the way the shipping path already answers it
       // rather than inventing a second answer. Emptiness produced by FLS keeps
       // its existing meaning untouched: still an empty list.
       //
       // ⛔ `pruneEmpty` is NOT applied (objectstack#47394): a column the author
       // listed is drawn whatever the rows hold, so a list has the same columns
       // on every record and shows a field nobody has filled in yet.
       const candidates = filterRedacted(normalized);
       if (candidates.length > 0) {
         return filterFLS(filterFK(candidates));
       }
     }
    if (!objectSchema?.fields) return [];

    // ADR-0085 prominence: when the child object declares `highlightFields` —
    // the canonical "how to list this object" set, the SAME source the lookup
    // picker (`deriveLookupColumns`) leads with — auto-derive from those before
    // the heuristic field walk below, so a related list and a picker of the
    // same object agree on columns with zero per-surface config. Run through the
    // same normalize / FK / FLS gates as explicit columns, and drop the ones
    // every row leaves empty; fall through to the walk if nothing survives (e.g. all FLS-blocked).
    const declaredHighlights = Array.isArray((objectSchema as any).highlightFields)
      ? ((objectSchema as any).highlightFields as any[]).filter(
          (n): n is string => typeof n === 'string' && n.length > 0,
        )
      : [];
    if (declaredHighlights.length > 0) {
      // `highlightFields` is what the record page features BESIDE its title, so
      // it never lists the title. A list has no title above it, so the record's
      // name (ADR-0079, `leadWithNameField`) leads the set, listed once even
      // when a highlight names it, and the grid links that first column to the
      // record. It passes the same gates as the rest: an unreadable or redacted
      // name, or a name that is the key back to this record, is still dropped.
      const hf = pruneEmpty(
        filterFLS(
          filterFK(filterRedacted(leadWithNameField(objectSchema, declaredHighlights).map(normalizeColumn))),
        ),
      );
      if (hf.length > 0) return hf.slice(0, Math.max(1, maxColumns));
    }

    const resolvedObjectName = relatedObjectName;
    // file/image are NOT skipped: they have dedicated cell renderers (name
    // chip / thumbnail), and dropping them hid business columns like a line's
    // receipt attachment (objectui#2360). Only types with no useful tabular
    // rendering stay excluded. (`attachment` is intentionally absent — it is not
    // a `@objectstack/spec` field type, so the renderer does not model it, #2655.)
    //
    // SPELLING: matched against the RAW `def.type`, so every member must be a
    // `@objectstack/spec` `FieldType` name. `rich_text` was not one. The spec
    // spells the type `richtext` and REJECTS `rich_text` / `rich-text`
    // outright — they survive only as typo keys in the spec's own
    // `suggestFieldType` table, i.e. spellings no producer can emit. So the
    // member excluded nothing while a real `richtext` field fell straight
    // through into a derived column (#4250).
    //
    // `markdown` joins its siblings on MEASURED behaviour, not on the
    // raw-markup story: markdown, richtext and html all render FORMATTED here
    // (the first two via `MarkdownCellRenderer`, html via `HtmlCellRenderer`).
    // What makes all three unusable in a table is that the formatted output is
    // BLOCK-level (`<h1>` / `<p>` / `<ul>`) inside a `truncate` single-line
    // cell, so a document renders as one clipped heading with the rest
    // invisible. `textarea` stays OUT by the same measurement read the other
    // way — it renders as plain truncated text, which is a useful cell.
    // Author-declared columns are unaffected: this set only filters the
    // zero-config auto-derive walk.
    const SKIP_TYPES = new Set(['richtext', 'markdown', 'html', 'json']);
    const PRIORITY_NAMES = [
      'name',
      'full_name',
      'fullname',
      'title',
      'subject',
      'label',
      'code',
      'number',
    ];
    // objectstack#44083 — a list whose columns nobody declared does not gain the company's.
    const entries = Object.entries(withoutOfferedCompany(objectSchema).fields)
      .filter(([key, def]: [string, any]) => {
        if (key.startsWith('_')) return false;
        if (key === 'id' || key === referenceField) return false;
        if (def?.hidden) return false;
        if (def?.type && SKIP_TYPES.has(def.type)) return false;
        // [objectui#9053] Redaction: drop redacted fields from the walk too —
        // asked here rather than over `generated` so the priority sort and the
        // `maxColumns` slice below both see the set the reader will get.
        if (isRedacted(key)) return false;
        // FLS: drop unreadable fields from auto-derived columns too.
        if (perms?.isLoaded && resolvedObjectName
            && !perms.checkField(resolvedObjectName, key, 'read')) {
          return false;
        }
        return true;
      });

    // System audit fields are technically real columns, but they should never
    // *lead* an auto-derived related list — a child object with no name/title
    // (e.g. invoice lines) would otherwise show "Created At / Last Modified At"
    // before its business fields (qty, price, amount). Push them last so the
    // maxColumns slice keeps the meaningful columns.
    const SYSTEM_LAST = new Set([
      'created_at', 'updated_at', 'created_by', 'updated_by',
      'owner_id', 'organization_id',
    ]);
    // Sort by priority: name-like → status/select → others → system audit last.
    entries.sort(([aKey, aDef]: any, [bKey, bDef]: any) => {
      const aSys = SYSTEM_LAST.has(aKey);
      const bSys = SYSTEM_LAST.has(bKey);
      if (aSys !== bSys) return aSys ? 1 : -1;
      const aPri = PRIORITY_NAMES.indexOf(aKey);
      const bPri = PRIORITY_NAMES.indexOf(bKey);
      const aScore = aPri >= 0 ? aPri : 100;
      const bScore = bPri >= 0 ? bPri : 100;
      if (aScore !== bScore) return aScore - bScore;
      const aIsStatus = aDef?.type === 'select' || aKey.includes('status');
      const bIsStatus = bDef?.type === 'select' || bKey.includes('status');
      if (aIsStatus !== bIsStatus) return aIsStatus ? -1 : 1;
      return 0;
    });
    // The record's name (ADR-0079) leads the walk too, when it survived the
    // filters above: the name-ish ranking is a guess, the declared name is not.
    // Only moves an entry that is already there, so a field the filters dropped
    // never comes back.
    const lead = leadWithNameField(objectSchema, entries.map(([key]) => key))[0];
    const leadAt = entries.findIndex(([key]) => key === lead);
    if (leadAt > 0) entries.unshift(...entries.splice(leadAt, 1));

    const generated = entries.map(([key, def]: [string, any]) => {
      const col: any = {
        accessorKey: key,
        header: resolveFieldLabel(resolvedObjectName, key, def.label || key),
      };
      if (def.type) {
        const cell = makeCell(key, def);
        if (cell) col.cell = cell;
      }
      return col;
    });

    const pruned = pruneEmpty(generated);
    return pruned.slice(0, Math.max(1, maxColumns));
  }, [columns, objectSchema, objectName, api, resolveFieldLabel, referenceField, relatedData, maxColumns, lookupLabels, perms, redactedFields, predicateScope, parentRecord]);

  /**
   * [#6108] The SERVED per-column sortability projection for this object —
   * objectstack#10235's ruling A, consumed rather than re-derived, through
   * #5729's landed spelling in `@object-ui/core`.
   *
   * `undefined` means the metadata response carried no `sortability` key at
   * all: a backend older than the upstream change, an inline/mock data source,
   * or the schema fetch not yet landed. That is NOT "nothing is sortable" —
   * see the branch in `withheldFromServerSort` below.
   */
  const platformSortability = readObjectSortability(objectSchema);

  /**
   * [#6108] Does a server `$orderby` on this flat field name have to be
   * withheld? THE one predicate behind both of this list's sort entry points —
   * the embedded table's column headers and the `data-list` sort-button row.
   * They never shared a derivation before, which is how the same refused sort
   * stayed reachable through whichever control the other one did not cover.
   *
   * TWO reasons, kept separate on purpose — the same split the grid header
   * makes (`ObjectGrid.withSortability`, #5729):
   *
   *  - RELATIONAL, and deliberately NOT delegated to the platform signal. The
   *    projection answers `sortable: true` for a `lookup`: the platform's
   *    question is whether it can order by the STORED foreign key, which it
   *    can. Ours is whether that order means anything next to a column of
   *    related-record names, and it does not (objectstack#4256 settled that no
   *    relation join is coming). Two different questions; folding this one into
   *    the signal would hand every relational column its sort back.
   *  - PLATFORM. `isPlatformSortableField` is the contract: an entry must EXIST
   *    in the served projection and say `sortable: true`. Absence is a refusal
   *    — an unknown name, a dotted path (a caller may hand `columns` either),
   *    an unprovisioned audit column — never a default of `true`.
   *
   * Both entry points used to read `isUnmaterializedFieldType` off the field's
   * TYPE instead. That agrees with the projection about `formula` — the
   * platform computes its own from the same `@objectstack/spec` storage fact —
   * which is exactly why the drift went unnoticed. It parts company on
   * everything the projection encodes as ABSENCE, and on any verdict the
   * runtime doors add later; and it cannot follow the platform when it moves.
   *
   * NO SIGNAL SERVED keeps the type read as a compatibility floor: behaviour
   * identical to before this card, unreachable the moment a backend serves the
   * signal, and meant to be deleted when the supported floor passes that
   * release.
   */
  const withheldFromServerSort = React.useCallback(
    (field: string | undefined, fieldDef: unknown) => {
      if (isExpandableFieldType(fieldDef)) return true;
      // A field of a further record: no server sort reaches through a lookup.
      if (parseRelatedColumn(field, objectSchema?.fields)) return true;
      if (platformSortability) return !isPlatformSortableField(platformSortability, field);
      return isUnmaterializedFieldType(fieldDef);
    },
    [platformSortability, objectSchema],
  );

  /**
   * The same columns, with the sort affordance withheld from the ones a server
   * `$orderby` cannot honestly order by.
   *
   * A windowed sort goes out as `$orderby` on the flat field name, and two kinds
   * of column cannot survive that trip (objectui#3096, #3950):
   *
   *  - a relational column stores a foreign-key id, so "sort by Owner" would
   *    order the collection by `rec_7f3…` while the cells show names
   *    (objectstack#4256 settled that no relation join is coming);
   *  - a column the PLATFORM will not order by — a `formula` with no
   *    materialised column behind it (silently unordered rows under a `200`
   *    before objectstack#6994, a `400 INVALID_SORT` after it), and every
   *    other name the served projection refuses. `withheldFromServerSort`
   *    above is the whole judgement; this memo only applies it.
   *
   * This is the rule the sort-button row already applied; the headers inherit it
   * rather than re-opening the same door.
   *
   * In client mode the sort keys off the value the cell shows — the resolved
   * label, the hydrated formula result — so those headers stay live: the same
   * split `sortedData` makes.
   */
  const sortableColumns = React.useMemo(() => {
    if (!windowed) return effectiveColumns;
    return effectiveColumns.map((col: any) => {
      const field = col.accessorKey || columnIdentity(col);
      const fieldDef = field ? (objectSchema?.fields as any)?.[field] : undefined;
      return withheldFromServerSort(field, fieldDef) ? { ...col, sortable: false } : col;
    });
  }, [effectiveColumns, windowed, objectSchema, withheldFromServerSort]);

  /**
   * Are this list's OBJECT field types still unknown (objectui#10657)? True
   * while an object definition is expected (there is an object to ask about,
   * and a data source that can answer) but none is in hand: the read is in
   * flight, or it settled with nothing, which is how a failed read settles.
   * With no `getObjectSchema` there is nothing to wait for, and the authored
   * column types are all this list will ever know.
   */
  const objectTypesPending =
    !!api && typeof dataSource?.getObjectSchema === 'function' && !objectSchema?.fields;

  /**
   * The columns handed to the table, each stamped `masked` when its cell is
   * drawn as a mask (objectui#10657). This list draws a `password` / `secret`
   * cell as the mask through `getCellRenderer`, but the table it feeds cannot
   * import `@object-ui/fields`, so without the flag its Ctrl+C / Cmd+C copy,
   * the cell tooltip, the header sort (the embedded table's headers drive this
   * list's own sort) and the auto width all read the raw value.
   *
   * The rule is not restated here: {@link isMaskedDetailFieldType} asks
   * `isMaskedFieldType()`, the one authority, over the authored column `type`
   * and the object-declared type as a narrow-only UNION — the same shape
   * `ObjectGrid` stamps with. Stamped at this one seam rather than in each of
   * the three builders above (authored object columns, bare-string columns,
   * the auto-derived walk), so no path to the table can miss it.
   *
   * Fail closed: while the object's types are unknown
   * ({@link objectTypesPending}), no column can be told apart from a masked
   * one, so every column is stamped. A column the loaded definition does not
   * declare is judged on its authored `type` alone.
   *
   * WITHHELD, not only stamped (objectui#10657, the objectui#10706 class at
   * this producer): in that same window the columns' cells cannot draw a mask
   * either. This list draws a cell from the OBJECT's field type
   * (`makeCell`), never from the column's authored `type`, so with no
   * definition in hand a column has no cell and the table would draw its value
   * as text — a `password` / `secret` field in the clear, and for good when
   * the read failed. So every column without a `cell` of its own draws the
   * mask ({@link withheldCell}) until the definition lands, and keeps drawing
   * it when the read failed: fail closed, never falling back to text. A
   * `cell` the AUTHOR supplied draws what the author chose (none is attached
   * here while the definition is missing, so any `cell` in that window is
   * theirs).
   *
   * With nothing to stamp, the list is handed on BY REFERENCE, as
   * `sortableColumns` hands it on (the data-table re-seed, objectui#4618).
   *
   * This list's own filter box and sort read the same stamp
   * (`unmaskedColumnKeysKey` below, objectui#10728).
   */
  const tableColumns = React.useMemo(() => {
    const stamped = sortableColumns.map((col) => {
      if (!col || typeof col !== 'object') return col;
      const field = col.accessorKey || columnIdentity(col);
      const fieldDef = field ? objectSchema?.fields?.[field] : undefined;
      const masked = objectTypesPending || isMaskedDetailFieldType(col.type, fieldDef?.type);
      const withheld = objectTypesPending && typeof col.cell !== 'function';
      if (!withheld) return masked && col.masked !== true ? { ...col, masked: true } : col;
      return { ...col, masked: true, cell: withheldCell };
    });
    return stamped.every((col, i) => col === sortableColumns[i]) ? sortableColumns : stamped;
  }, [sortableColumns, objectSchema, objectTypesPending]);

  /**
   * The columns this list's OWN filter and sort may read (objectui#10728): the
   * keys of the columns handed to the table that do not carry the `masked`
   * stamp {@link tableColumns} puts on them. The stamp is the one reading. It
   * covers a `password` / `secret` column and, while the object's types are
   * unknown ({@link objectTypesPending}), every withheld one, so the rule
   * behind it is not restated at the filter or the sort.
   *
   * It is the answer the embedded `data-table` gives for its own search and
   * sort (its `isMaskedColumnKey`, objectui#10657), so one related list has
   * one answer:
   *
   *  - the filter box sweeps these columns only. A masked column is left out,
   *    and so is every field the row carries that no column shows: a term that
   *    matches only such a field keeps no row;
   *  - the sort orders by one of these columns only. A key naming a masked
   *    column, or no column at all, orders nothing: fail closed, as the
   *    table's reader does.
   *
   * Held as a content STRING, as `expandKey` and `selectKey` are, so the
   * memos and callbacks below re-run when the set changes and never on a
   * recomputed column list alone (commandment #10).
   */
  const unmaskedColumnKeysKey = React.useMemo(
    () =>
      JSON.stringify(
        tableColumns.flatMap((col) => {
          if (!col || typeof col !== 'object' || col.masked === true) return [];
          const key = drawnColumnKey(col);
          return key ? [key] : [];
        }),
      ),
    [tableColumns],
  );
  const unmaskedColumnKeys = readColumnKeys(unmaskedColumnKeysKey);

  // Filter data (client mode only — windowed mode filters/sorts server-side).
  //
  // Over the unmasked columns only (objectui#10728), see
  // `unmaskedColumnKeysKey`. It swept `Object.values(row)`, so a term matched
  // a `password` / `secret` value its cell draws as the mask: typing a
  // substring answered "does the credential contain this?".
  const filteredData = React.useMemo(() => {
    if (windowed || !filterText) return relatedData;
    const lower = filterText.toLowerCase();
    const searched = readColumnKeys(unmaskedColumnKeysKey);
    return relatedData.filter((row) =>
      searched.some((key) => {
        const val = row?.[key];
        return val !== null && val !== undefined && String(val).toLowerCase().includes(lower);
      })
    );
  }, [relatedData, filterText, windowed, unmaskedColumnKeysKey]);

  // Sort data (client mode only — a windowed sort is a server $orderby)
  //
  // A relational column holds a raw foreign-key id (this list resolves labels
  // itself, see `lookupLabels`) or — when the parent handed us `$expand`-ed
  // rows — the related record object. `String(aVal)` ordered the first by an
  // opaque id and reduced the second to "[object Object]", i.e. every row equal.
  // Feeding the resolved label map to `getSortValue` sorts by the string the
  // cell actually renders (objectui#3096).
  //
  // Level by level (the related tab sorts on several, objectstack#35892).
  const sortedData = React.useMemo(() => {
    if (windowed || !sortSpec) return filteredData;
    // A masked column orders nothing (objectui#10728), including a sort set
    // before its column was stamped: rows ordered by a credential tell the
    // reader how it compares with every other row's.
    const unmasked = readColumnKeys(unmaskedColumnKeysKey);
    const levels = sortSpec.filter((level) => unmasked.includes(level.field));
    if (levels.length === 0) return filteredData;
    const keyed = filteredData.map((row) => ({
      row,
      keys: levels.map((level) => getSortValue(row[level.field], { labels: lookupLabels[level.field] })),
    }));
    // objectstack#43735 — a single-choice field sorts in the order of its
    // options, as the windowed list's server sort does.
    const ranks = levels.map((level) => optionRanksOf(singleChoiceOptions(objectSchema?.fields?.[level.field])));
    keyed.sort((a, b) => {
      for (let i = 0; i < levels.length; i += 1) {
        const rank = ranks[i];
        if (rank) {
          const placed = compareByOptionOrder(a.keys[i], b.keys[i], rank, levels[i].order === 'asc' ? 'asc' : 'desc');
          if (placed !== 0) return placed;
          continue;
        }
        const cmp = compareSortValues(a.keys[i], b.keys[i]);
        if (cmp !== 0) return levels[i].order === 'asc' ? cmp : -cmp;
      }
      return 0;
    });
    return keyed.map((entry) => entry.row);
    // `sortKey` is the content of `sortSpec`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredData, sortKey, windowed, lookupLabels, objectSchema, unmaskedColumnKeysKey]);

  // Paginate data. Windowed mode already holds exactly one page; client mode
  // slices the in-memory collection as before.
  const paginatedData = effectivePageSize && !windowed
    ? sortedData.slice(currentPage * effectivePageSize, (currentPage + 1) * effectivePageSize)
    : sortedData;
  const totalPages = !effectivePageSize
    ? 1
    : windowed
      ? total != null
        ? Math.max(1, Math.ceil(total / effectivePageSize))
        : currentPage + (hasMore ? 2 : 1)
      : Math.max(1, Math.ceil(sortedData.length / effectivePageSize));
  const canGoNext = windowed
    ? (total != null ? (currentPage + 1) * effectivePageSize < total : hasMore)
    : currentPage < totalPages - 1;
  const showPagination = effectivePageSize > 0 && (windowed
    ? currentPage > 0 || canGoNext
    : sortedData.length > effectivePageSize);
  // objectstack#35597 — the N of a body table's 「显示全部 N 条」: the server's
  // count when it reads window by window, the rows it holds otherwise. Offered
  // in place of the pages, on the first page, once N is known.
  const bodyTableAllCount = windowed ? total : sortedData.length;
  const bodyTableShowAllOffered =
    bodyTable && !bodyTableShowAll && showPagination && currentPage === 0 && bodyTableAllCount != null;

  // Reset to first page when filter/sort changes
  React.useEffect(() => {
    setCurrentPage(0);
  }, [filterText, sortKey, tabFilterKey]);

  const handleSort = React.useCallback((field: string) => {
    // A masked column is never sorted by (objectui#10728). The button row
    // offers it no button; this is the one door that row passes through.
    if (!readColumnKeys(unmaskedColumnKeysKey).includes(field)) return;
    // Same-batch page reset: in windowed mode sort + page feed one fetch, so
    // resetting here avoids an extra request against the stale page index.
    setCurrentPage(0);
    if (sortField === field) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  }, [sortField, unmaskedColumnKeysKey]);

  /**
   * The order the embedded table's headers display — this list's own sort, so
   * the arrow on a column header and the rows underneath it come from the same
   * place (objectui#3106).
   *
   * Before any click that is the declared `defaultSort`, which is what the
   * windowed fetch above sends. A header showing nothing while the server was
   * asked for `created_at desc` would make the first click on that column
   * request `asc` on a list that is already `desc`. A closing `id`, which only
   * breaks ties, is no order to show: with it the one arrow would carry the
   * number of a second (objectstack#46624).
   */
  const activeSort = React.useMemo(
    () => sortSpec ?? defaultSortSpec.filter(({ field }, i) => !(field === 'id' && i > 0 && i === defaultSortSpec.length - 1)),
    // `sortKey` is the content of `sortSpec`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortKey, defaultSortSpec],
  );

  /**
   * A header click from the embedded table. It arrives with the direction
   * already resolved against {@link activeSort}, so this assigns rather than
   * toggling — running it back through `handleSort`'s own toggle would undo it
   * whenever the two disagreed about the current state.
   *
   * The table offers no sort on a masked header (objectui#10657). This list
   * refuses the key as well (objectui#10728), because in windowed mode it is
   * sent to the server as `$orderby`, which orders by the stored value.
   */
  const handleTableSort = React.useCallback(
    (next: Array<{ field: string; order: 'asc' | 'desc' }>) => {
      const first = next[0];
      if (!first) return;
      if (!readColumnKeys(unmaskedColumnKeysKey).includes(first.field)) return;
      setCurrentPage(0);
      storedSortApplied.current = true;
      if (RELATED_TAB_REMEMBERS_SORT) writeListPreference({ sort: { field: first.field, order: first.order } });
      if (tabList) {
        // objectstack#35892 — the tab's sort is the condition row's: a
        // header pick leads the reader's levels, as on the list page
        // (`withHeaderSortPick`).
        const picked = withHeaderSortPick(tabConditions.sort, next.map((item) => ({ id: `sort-${item.field}`, ...item })));
        patchTabConditions({ sort: picked });
        return;
      }
      setSortField(first.field);
      setSortDirection(first.order);
    },
    [unmaskedColumnKeysKey, writeListPreference, tabList, tabConditions.sort, patchTabConditions],
  );

  // A `grid`/`table` list renders a real table, whose column headers carry the
  // sort. `list` renders `data-list`, which has none — so it keeps the button
  // row as its only sort control. A caller-supplied `schema` renders whatever
  // it says, so we cannot claim headers for it either.
  const hasSortableHeaders = !schema && (type === 'grid' || type === 'table');

  const hasCustomRowActions = Array.isArray(rowActions) && rowActions.length > 0;
  const hasRowActions = !!onRowEdit || !!onRowDelete || hasCustomRowActions;
  const isMobile = useIsMobile();
  // objectstack#27055 — the reader's controls over this card (drag, ⋯ menu,
  // enlarge), handed down by the arranged stack that draws it; `null`
  // anywhere else.
  const cardChrome = React.useContext(RelatedCardChromeContext);
  // ⤢ for a body table (`bodyTable`, read above the row cap).
  const enlargeRelated = React.useContext(RelatedEnlargeContext);
  // objectstack#46172 — one frame per list: the card, or the frame round the
  // table when there is no card. A phone's row cards are frames already.
  const drawsTable = !schema && (type === 'grid' || type === 'table');
  // A compact card draws one column, one line a row, so it names none.
  const longTextKeys = drawsTable && !compact ? longTextColumnKeys(effectiveColumns, objectSchema?.fields) : [];
  const phoneCards = isMobile && drawsTable;
  const face = relatedListFace(variant, { lines: bodyTable, phoneCards });
  // Inside a card the table runs to the card's edges, and what is not the
  // table (the filter, a message, the pager) keeps the card's inset.
  const flushTable = face.framed && drawsTable;
  const isCollapsible = collapsible || bodyTable;
  // objectstack#29945 — whether the body table is wider than the details
  // column it sits in (ADR-0085 keeps it there). While it is, the first
  // column stays pinned as the row's identity and ⤢ is offered with a label;
  // the right-edge shadow is the table's own (objectui#12708). Read off the
  // table's scroll box by the effect below the empty answer.
  const bodyTableHostRef = React.useRef<HTMLDivElement | null>(null);
  const [bodyTableOverflows, setBodyTableOverflows] = React.useState(false);
  // objectstack#35742 — never a half-cut column: a body table draws the
  // leading run of its columns, in their priority order, that fits whole in
  // its column (`bodyTableColumnsThatFit`); the rest wait behind ⤢ 「全部列」.
  // `null` draws every column. The width each column asks for is kept by its
  // key, so a column left out is still counted when the box grows.
  const [bodyTableColumnCap, setBodyTableColumnCap] = React.useState<number | null>(null);
  const bodyTableColumnWidths = React.useRef(new Map<string, number>());
  // objectstack#47778 — the width the cells that are no column (the row
  // actions) ask for. A table narrower than its box stretches them too, and
  // that width would keep a column out of a box it fits.
  const bodyTableBesideWidth = React.useRef<number | null>(null);
  // objectstack#37212 — how many columns the table last drew as handed: a
  // hand-over it has adopted. `null` until it has drawn one.
  const bodyTableAdoptedCount = React.useRef<number | null>(null);
  // objectstack#47778 — the scroll box whose table has sized its columns from
  // what its cells drew. The commit that mounts a table draws it at an
  // estimate read off the stored values (a 36-character id, whatever its name
  // is), and a column left out on that estimate is never measured again.
  const [bodyTableSizedBox, setBodyTableSizedBox] = React.useState<HTMLElement | null>(null);
  const bodyTableColumnKeysKey = React.useMemo(
    () => JSON.stringify((tableColumns ?? []).map((col: any) => String(col?.accessorKey ?? ''))),
    [tableColumns],
  );
  // A different column set is measured afresh, every column drawn.
  React.useLayoutEffect(() => {
    bodyTableColumnWidths.current.clear();
    bodyTableBesideWidth.current = null;
    bodyTableAdoptedCount.current = null;
    setBodyTableColumnCap(null);
  }, [bodyTableColumnKeysKey]);
  // objectstack#47778 — a column left out while its records' names were still
  // being read was measured around a placeholder: once they arrive that width
  // is forgotten, and where it decided the cut the column is drawn and measured
  // again.
  const bodyTableMeasuredLabels = React.useRef(lookupLabels);
  React.useLayoutEffect(() => {
    const measured = bodyTableMeasuredLabels.current;
    bodyTableMeasuredLabels.current = lookupLabels;
    if (bodyTableColumnCap === null) return;
    const leftOut = readColumnKeys(bodyTableColumnKeysKey).slice(bodyTableColumnCap);
    const renamed = leftOut.filter((key) => lookupLabels[key] !== measured[key]);
    for (const key of renamed) bodyTableColumnWidths.current.delete(key);
    if (renamed.length > 0 && renamed[0] === leftOut[0]) setBodyTableColumnCap(null);
  }, [lookupLabels, bodyTableColumnCap, bodyTableColumnKeysKey]);
  const bodyTableColumnsOmitted = bodyTable && bodyTableColumnCap !== null;
  const mayOmitColumns = enlargeRelated !== null;
  // ⤢ in words, and the overflow cue: the table scrolls, or leaves columns out.
  const bodyTableNarrow = bodyTableOverflows || bodyTableColumnsOmitted;

  // The row click hands the host the rows on show beside the clicked one
  // (objectstack#26679), so its drawer can step through them.
  const handleRowClick = React.useMemo(
    () => (onRowClick ? (row: any, event?: any) => onRowClick(row, event, paginatedData) : undefined),
    [onRowClick, paginatedData],
  );
  // objectstack#46178 — what a press on a row opens: the record it leads to,
  // else its own, which every row's menu then offers as Open.
  const rowRecordLink = useRelatedRowLink({
    field: rowLinkField,
    fields: objectSchema?.fields,
    fieldLabel: rowLinkField === undefined
      ? ''
      : resolveFieldLabel(objectName || api || '', rowLinkField, String((parentRelationshipFieldDef(objectSchema?.fields, rowLinkField) as { label?: unknown } | undefined)?.label ?? rowLinkField)),
    lookupLabels,
    dataSource,
  });
  const handleRowPress = React.useMemo(() => {
    if (!rowRecordLink) return handleRowClick;
    return (row: any, event?: any) => {
      const lead = rowRecordLink(row);
      if (lead) lead.open(event);
      else handleRowClick?.(row, event);
    };
  }, [rowRecordLink, handleRowClick]);
  const onRowOpen = rowRecordLink ? handleRowClick : undefined;

  // objectstack#35597 — the body table's totals, the server's over every row
  // of the list (`useBodyTableTotals`). Re-asked when the list is told to
  // re-read, and when a later read of it finds another count (`countMoves`);
  // never because its first rows landed (objectstack#47356). Rows the host
  // hands over carry no read, so their own number stands for one.
  const bodyTotals = useBodyTableTotals({
    enabled: bodyTable,
    columns: effectiveColumns,
    objectSchema,
    childObject: api || objectName,
    dataSource,
    referenceField,
    parentId,
    listFilterNode,
    filterKey,
    refreshKey: `${refreshNonce}:${dataProvided ? relatedData.length : countMoves}`,
  });
  const totalLabel = t('form.masterDetail.total', { defaultValue: 'Total' });
  // objectstack#35831 — a summed column the table left out for width
  // (`bodyTableColumnCap`) keeps its total on the Overview: the totals of the
  // columns not drawn go on a line under the table, each labelled with its
  // column's name (`BodyTableTotalsLine`). A table that leaves no column out
  // has none, and the drawn columns keep theirs in the table's last row.
  const bodyOmittedTotals = React.useMemo(() => {
    if (!bodyTableColumnsOmitted || bodyTotals.length === 0) return [];
    const omitted = new Set((tableColumns ?? []).slice(bodyTableColumnCap!).map((col: any) => String(col?.accessorKey ?? '')));
    return bodyTotals.filter((entry) => omitted.has(entry.key));
  }, [bodyTableColumnsOmitted, bodyTableColumnCap, tableColumns, bodyTotals]);
  // The columns the table is handed. A body table's figures align at the end
  // as the edit grid's do (objectstack#46172), its total under them.
  const drawnColumns = React.useMemo(() => {
    // objectstack#46178 — the first column opens the record its row leads to;
    // one that shows that very lookup is its link already.
    const leading = (cols: any[]) => !rowRecordLink ? cols : cols.map((col: any, index: number) => {
      const key = index === 0 ? col?.accessorKey || columnIdentity(col) : undefined;
      if (!key || key === rowLinkField) return col;
      const own = col.cell;
      const linksItself = drawsOwnLink(objectSchema?.fields?.[key]);
      return {
        ...col,
        cell: (value: any, row: any) => {
          const lead = rowRecordLink(row);
          const drawn = own && !(lead && linksItself) ? own(value, row) : String(coerceToSafeValue(value) ?? '');
          return lead ? <RelatedRowLinkCell link={lead}>{drawn}</RelatedRowLinkCell> : drawn;
        },
      };
    });
    if (!bodyTable) return leading(tableColumns);
    const drawn = bodyTableColumnsOmitted ? tableColumns.slice(0, bodyTableColumnCap!) : tableColumns;
    return leading(drawn).map((col: any) => {
      if (!col || typeof col !== 'object' || col.align !== undefined) return col;
      const field = col.accessorKey || columnIdentity(col);
      return drawsFigures(col.type, field ? objectSchema?.fields?.[field] : undefined) ? { ...col, align: 'right' } : col;
    });
  }, [bodyTable, bodyTableColumnsOmitted, bodyTableColumnCap, tableColumns, objectSchema, rowRecordLink, rowLinkField]);

  // The columns the reader left in the table, in the reader's order: the
  // column menu hides one, a header is dragged. The choice is the table's own
  // and ends when the table is handed other columns.
  const [readerColumns, setReaderColumns] = React.useState<{ of: unknown; keys: string[] } | null>(null);
  const shownColumnKeys = React.useMemo(
    () => (readerColumns?.of === drawnColumns
      ? readerColumns!.keys
      : (drawnColumns ?? []).map((col: any) => String(col?.accessorKey ?? ''))),
    [readerColumns, drawnColumns],
  );

  // The totals as the table's own last row, each under its column
  // (objectstack#35548's `summaryRow`): 「合计行，与列对齐」. Drawn only while
  // a drawn column has a figure in it: with every summed column left out the
  // line under the table carries them all, and an empty 「合计」 row says nothing.
  // 「合计」 stands beside the first figure, in the cell before it, as in the
  // edit grid (objectstack#46172); a first column with a figure carries both.
  // Read off the columns shown, so hiding or moving one never loses the word.
  const bodySummaryRow = React.useMemo(() => {
    if (bodyTotals.length <= bodyOmittedTotals.length) return undefined;
    const cells: Record<string, React.ReactNode> = Object.fromEntries(bodyTotals.map((entry) => [entry.key, entry.text]));
    const before = shownColumnKeys[shownColumnKeys.findIndex((key) => key in cells) - 1];
    if (!before) return { lead: totalLabel, cells };
    cells[before] = (
      <span className="block text-end text-xs font-normal text-muted-foreground" data-body-table-total-label="">
        {totalLabel}
      </span>
    );
    return { cells };
  }, [bodyTotals, bodyOmittedTotals, totalLabel, shownColumnKeys]);

  // The column headers an empty body table still draws (objectstack#35597).
  const emptyTableHeaders = React.useMemo(
    () => (bodyTable
      ? (drawnColumns ?? [])
        .map((col: any) => ({ key: String(col?.accessorKey || columnIdentity(col) || ''), label: columnHeader(col) ?? '', figures: col?.align === 'right' }))
        .filter((header: { key: string; label: string }) => header.key !== '' && header.label !== '')
      : []),
    [bodyTable, drawnColumns],
  );

  // objectstack#35892 — the related tab edits cells where the list page
  // would: the `listInlineEdit` row of the affordance-to-grant map, asked of
  // the child object.
  const tabInlineEdit = tabList && !rowEditWithheld
    && resolveAffordance('listInlineEdit', { objectSchema, objectName: api, perms }).allowed;
  // The bulk bar's delete is one batch call to the data source, so it reads
  // the child object's `relatedRowDelete` row itself, beside the row delete
  // the host hands in (objectstack#35892).
  //
  // objectstack#40447 — that batch call is gated by the server on the
  // child's `bulk` operation, so the bar's delete also asks for `bulk` in the
  // same effective operation set Add's `addBatchServed` reads
  // (`/me/permissions` `apiOperations`, never the raw `apiMethods`). Without
  // `bulk` no bulk delete is offered: the confirm would only end in a 405,
  // and a loop of single deletes is the non-transactional fallback Add was
  // kept from too. Each row's own delete stays. No set handed down
  // (unrestricted object, no provider) keeps the default-allow answer.
  const tabDeleteOps = api ? perms?.getObjectApiOperations?.(api) : undefined;
  const tabBulkDeleteServed = !Array.isArray(tabDeleteOps) || tabDeleteOps.includes('bulk');
  //
  // ADR-0148 D2 — a caller who may delete only the rows they own is offered it
  // too: the grid leaves the other rows out before it hands them on.
  const deletesOwnOnly = deletesOwnRowsOnly({ objectName: api, perms, userId: perms?.userId });
  const ownDelete = React.useMemo(
    () => ownRowDeleteOf('relatedRowDelete', { objectSchema, objectName: api, perms, userId: perms?.userId }),
    [objectSchema, api, perms],
  );
  const tabBulkDelete = !!onRowDelete
    && tabBulkDeleteServed
    && (resolveAffordance('relatedRowDelete', { objectSchema, objectName: api, perms }).allowed || ownDelete !== null);
  const viewSchema = React.useMemo(() => {
    if (schema) return schema;

    // objectstack#28865 (#27524 item 9) — the ENLARGED tab is the child
    // object's list face, on a desktop as on a phone (objectstack#28484): the
    // list page's grid, `object-grid`, over the rows this list already read.
    // The grid draws the row height and density, the name link, the row
    // actions and (under 768 px) the phone list's card rows. Resolved through
    // the registry: `plugin-grid` depends on this package, so it cannot be
    // imported here.
    //
    // This list stays the source of truth for everything the rows came from.
    // Its window, page and sort reach the grid on the grid's HOST channel
    // (`enlargedGridHost`, the React props `plugin-list`'s `ListView` hands
    // it), never as node keys; the filter box, the chips, 新建 and 导出 stay
    // in this list's toolbar; its own pager stays the one pager, so the
    // grid's is off.
    if (enlargedFace && (type === 'grid' || type === 'table')) {
      return {
        type: 'object-grid',
        // Its own column-layout key, apart from the object's list page grid.
        ...(ownRelationshipId ? { id: `related-${ownRelationshipId}` } : {}),
        objectName: api,
        data: { provider: 'value', items: paginatedData },
        ...(tabColumnState ? { columnState: tabColumnState } : {}),
        // objectstack#35892 — a footer calculation the reader picked on the
        // tab rides back on its column, so it survives the grid remounting
        // (another tab and back) until 「Discard」.
        columns: tabSummaryColumns(
          effectiveColumns.map((c: any) => c.accessorKey || columnIdentity(c)).filter(Boolean),
          tabList ? tabConditions.summaries : undefined,
        ),
        showSearch: false,
        showPagination: false,
        // objectstack#39475 — a grid over an object offers export unasked;
        // this list's own toolbar keeps the related list's export door, so
        // the grid draws none.
        exportOptions: { formats: [] },
        // objectstack#35892 — cell editing as on the list page
        // (objectstack#35683): where the reader may edit the child object.
        ...(tabList ? { editable: tabInlineEdit } : {}),
        // The host's row actions (`record_row`, and `record_related` inside a
        // parent record), already localized — the non-author host key the
        // console's object page hands the same grid. A dispatch from them is
        // routed back to `onRowAction` (`enlargedGridActions`).
        ...(hasCustomRowActions && onRowAction ? { rowActionDefs: rowActions } : {}),
        onRowClick: handleRowClick,
      };
    }

    // Mobile: render grid/table data as a card gallery — single-column,
    // tap-friendly, visually consistent with the standalone gallery view.
    // Reuses the registered `object-gallery` schema so we don't ship a
    // duplicate renderer. Falls back to the data-table on desktop and
    // when explicit `type='list'` is requested (legacy path).
    if (isMobile && (type === 'grid' || type === 'table')) {
      const titleField = effectiveColumns[0]?.accessorKey || columnIdentity(effectiveColumns[0]);
      // A card titled by the record its row leads to keeps every column of its
      // own below; the gallery leaves out the one the title repeats.
      const visibleFields = effectiveColumns
        .slice(rowRecordLink ? 0 : 1, 4)
        .map((c: any) => c.accessorKey || columnIdentity(c))
        .filter(Boolean);
      return {
        type: 'object-gallery',
        data: paginatedData,
        objectName: api,
        gallery: {
          titleField: titleField || 'name',
          visibleFields,
          // Explicit, so the cover the card reads is the one the `$select`
          // projection asks for — see `MOBILE_GALLERY_COVER_FIELD`.
          coverField: MOBILE_GALLERY_COVER_FIELD,
          cardSize: 'medium',
        },
        ...(face.gallery ? { className: face.gallery } : {}),
        onRowClick: handleRowClick,
      };
    }

    // Per-record CEL predicates for the built-in row Edit/Delete, from the
    // CHILD object's `userActions.edit` / `delete` object form (#2614) — the
    // master-detail case where a child row freezes on a parent state change
    // renders through this path. Boolean forms yield no predicates. Parsed by
    // the shared `@object-ui/core` normalizer so there is one parser platform-wide.
    const rowEditPredicates = userActionPredicates(objectSchema?.userActions?.edit);
    const rowDeletePredicates = userActionPredicates(objectSchema?.userActions?.delete);

    // Auto-generate schema based on type. We disable the data-table's own
    // search/toolbar — RelatedList provides its own filter input above.
    switch (type) {
      case 'grid':
      case 'table':
        return {
          type: 'data-table',
          data: paginatedData,
          columns: compact ? tableColumns.slice(0, 1) : drawnColumns,
          // The frame is the card's, or `LINES_FRAME` round this table
          // (objectstack#46172); a `bare` list keeps the table's own.
          ...(bodyTable || flushTable ? { borderless: true } : {}),
          ...(bodyTable ? {
            // Two lines of a long text keep off the row's lines: these cells have no padding above and below.
            className: `${LINES_TABLE} [&_tbody_td>.line-clamp-2]:my-1`,
            onColumnHide: (key: string) => setReaderColumns({ of: drawnColumns, keys: shownColumnKeys.filter((shown) => shown !== key) }),
            onColumnsReorder: (columns: Array<{ accessorKey: string }>) => setReaderColumns({ of: drawnColumns, keys: columns.map((col) => col.accessorKey) }),
          } : {}),
          // A body table wider than its column keeps its first column, the
          // row's identity, in view while it scrolls (objectstack#29945).
          ...(bodyTable && bodyTableOverflows ? { frozenColumns: 1 } : {}),
          ...(bodyTable && bodySummaryRow ? { summaryRow: bodySummaryRow } : {}),
          pagination: false, // We handle pagination ourselves
          pageSize: effectivePageSize || 10,
          searchable: false,
          exportable: false,
          // Sorting is THIS list's, in both modes (objectui#3106).
          //
          // Windowed: `data` is one page, so a table-local sort would order
          // that page and call it the list — the defect. Client mode: this
          // list's own sort resolves a relational column through the label map
          // it built (`lookupLabels`), which the table cannot see, so its sort
          // is the better one even when both are possible.
          //
          // Either way there is now ONE sort behind the headers instead of a
          // table-local order sitting on top of a server order.
          manualSorting: true,
          sort: activeSort,
          onSortChange: handleTableSort,
          rowActions: hasRowActions || !!onRowOpen,
          ...(onRowOpen ? { onRowOpen } : {}),
          onRowEdit,
          onRowDelete: onRowDelete ? handleDeleteRow : undefined,
          // Only the caller's own rows, from the first frame: until the child's
          // definition is here no row is known to be theirs.
          ...(deletesOwnOnly ? { isRowDeletable: (row: any) => !!ownDelete?.owns(row) } : {}),
          rowEditPredicates,
          rowDeletePredicates,
          onRowClick: handleRowPress,
          // Child-object row actions (`record_row`, or `record_related` inside a
          // parent record) rendered in the same overflow menu, dispatched with
          // the clicked row as target.
          rowActionDefs: hasCustomRowActions ? rowActions : undefined,
          onRowActionDef: hasCustomRowActions ? onRowAction : undefined,
        };
      case 'list':
        return {
          type: 'data-list',
          data: paginatedData,
        };
      default:
        return { type: 'div', children: 'No view configured' };
    }
  }, [type, paginatedData, tableColumns, effectiveColumns, schema, effectivePageSize, hasRowActions, hasCustomRowActions, rowActions, onRowAction, onRowEdit, onRowDelete, handleDeleteRow, deletesOwnOnly, ownDelete, handleRowClick, handleRowPress, onRowOpen, rowRecordLink, isMobile, compact, enlargedFace, api, objectSchema, activeSort, handleTableSort, bodyTable, bodyTableOverflows, drawnColumns, shownColumnKeys, flushTable, bodySummaryRow, ownRelationshipId, tabColumnState, tabList, tabConditions.summaries, tabInlineEdit, face.gallery]);

  const enlargedGrid = enlargedFace && !schema && (type === 'grid' || type === 'table');


  /**
   * objectstack#28865 — the enlarged face's grid, driven by this list on the
   * grid's host channel: the React props `ObjectGrid` reads when a host owns
   * the rows (`ObjectGridExternalPaginationProps`), the channel `plugin-list`'s
   * `ListView` uses. Spread on `SchemaRenderer` as props, never node keys.
   *
   *  - `manualPagination` with this list's page and count: `data` IS the page
   *    this list holds, so the grid neither slices nor re-pages it. The grid's
   *    pager is off (`showPagination: false` on the node); this list's pager
   *    answers a window whose total the server did not send (`hasMore`), which
   *    a pager over a row count cannot.
   *  - `sort` / `onSortChange` are this list's sort (objectui#3106), in BOTH
   *    of its modes: windowed it is the server's `$orderby`; while the filter
   *    box has text the list sorts its in-memory rows itself. Under a host
   *    sort the grid offers no header sort on a relational column (the stored
   *    value is an id, not the name the cell shows), in either mode.
   *  - `objectFields`: the definition this list already read, so no column
   *    paints withheld while the grid reads its own (objectui#10657).
   *  - `onEdit` / `onDelete`: this list's row Edit and its confirm-then-delete.
   */
  const tabShownFields = React.useMemo(
    () => (tabList ? effectiveColumns.map((c: any) => c.accessorKey || columnIdentity(c)).filter(Boolean) as string[] : []),
    [tabList, effectiveColumns],
  );
  const tabRecordCountLead = React.useCallback(
    (count: number) => (count === 1 ? t('detail.relatedRecordOne', { count }) : t('detail.relatedRecords', { count })),
    [t],
  );
  const tabSummaries = tabConditions.summaries;
  const pickTabSummary = React.useCallback(
    (field: string, summary: unknown) => {
      const { [field]: _previous, ...rest } = tabSummaries;
      // None on a column that declares nothing is the default, not a change.
      patchTabConditions({ summaries: summary ? { ...rest, [field]: summary as never } : rest });
    },
    [tabSummaries, patchTabConditions],
  );
  /**
   * objectstack#38895 — the fields the enlarged grid's phone card reads
   * (`cardFields`): the list this relationship declares, as this list draws
   * it — its `relatedLists` entry `columns`, else the child's `highlightFields`
   * (ADR-0035 §3/§4) — through the same gates as the columns, so never the
   * key back to the page's own record. Without either declaration the card
   * keeps the grid's shown columns, which are this list's columns already.
   */
  const declaresCardList = (Array.isArray(columns) && columns.length > 0)
    || (Array.isArray((objectSchema as { highlightFields?: unknown } | undefined)?.highlightFields)
      && ((objectSchema as { highlightFields: unknown[] }).highlightFields.length > 0));
  const shownColumnsKey = effectiveColumns.map((c: any) => c.accessorKey || columnIdentity(c)).filter(Boolean).join(',');
  const cardFieldsKey = declaresCardList ? shownColumnsKey : '';
  const cardFields = React.useMemo(
    () => (cardFieldsKey === '' ? undefined : cardFieldsKey.split(',')),
    [cardFieldsKey],
  );
  // objectstack#40193 — the card's title, when the child's name field only
  // repeats the record this list hangs under (`./relatedCardTitle`).
  const cardTitleField = useRelatedCardTitleField(objectSchema, referenceField, shownColumnsKey, relatedData);
  const enlargedGridHost = React.useMemo(() => {
    if (!enlargedGrid) return undefined;
    const heldBefore = currentPage * (effectivePageSize || 0);
    const rowCount = windowed
      ? total ?? heldBefore + relatedData.length + (hasMore ? 1 : 0)
      : sortedData.length;
    // objectstack#35892 — the related tab is the list page's grid: its
    // column menu, select-first cells, the resident footer row with the
    // reader's calculations over every matching row (`findParams`, the
    // tab's own query), and selection with the floating bar (bulk delete).
    // One growing window, no pager: `data` is every row loaded so far and
    // `rowCount` the match total, which the footer leads with.
    const cardHost = {
      ...(previewFace ? { cardFace: true } : {}),
      ...(cardFields ? { cardFields } : {}),
      ...(cardTitleField ? { cardTitleField } : {}),
      ...(rowRecordLink ? { rowRecordLink } : {}),
      // objectstack#40009 — no Actions column in a related list: a row's
      // actions show at its right edge on hover, on focus and while its menu
      // is open.
      rowActionsPlacement: 'overlay' as const,
    };
    if (tabList) {
      return {
        ...cardHost,
        manualPagination: true,
        rowCount: total ?? sortedData.length,
        page: 1,
        pageSize: Math.max(1, paginatedData.length),
        onPageChange: () => {},
        sort: activeSort,
        onSortChange: handleTableSort,
        headerMenu: true,
        cellSelection: true,
        residentSummaryRow: true,
        summaryRowLead: tabRecordCountLead,
        onColumnSummaryPick: pickTabSummary,
        ...(tabFindParams ? { findParams: tabFindParams } : {}),
        ...(objectSchema?.fields ? { objectFields: objectSchema.fields } : {}),
        ...(onRowEdit ? { onEdit: onRowEdit } : {}),
        ...(onRowDelete ? { onDelete: handleDeleteRow } : {}),
        ...(tabBulkDelete ? { onBulkDelete: handleBulkDeleteRows } : {}),
        ...(writeTabColumnState ? { onColumnStateChange: writeTabColumnState } : {}),
      };
    }
    return {
      ...cardHost,
      manualPagination: true,
      rowCount,
      page: currentPage + 1,
      pageSize: Math.max(1, effectivePageSize || paginatedData.length),
      onPageChange: (page: number) => setCurrentPage(Math.max(0, page - 1)),
      sort: activeSort,
      onSortChange: handleTableSort,
      ...(objectSchema?.fields ? { objectFields: objectSchema.fields } : {}),
      ...(onRowEdit ? { onEdit: onRowEdit } : {}),
      ...(onRowDelete ? { onDelete: handleDeleteRow } : {}),
      ...(writeTabColumnState ? { onColumnStateChange: writeTabColumnState } : {}),
    };
  }, [writeTabColumnState, enlargedGrid, windowed, total, currentPage, effectivePageSize, relatedData.length, hasMore, sortedData.length, paginatedData.length, activeSort, handleTableSort, objectSchema, onRowEdit, onRowDelete, handleDeleteRow, tabList, tabRecordCountLead, pickTabSummary, tabFindParams, handleBulkDeleteRows, tabBulkDelete, previewFace, cardFields, cardTitleField, rowRecordLink]);

  // objectstack#35601 — a stateful child (tasks) is grouped by its status on
  // the related tab: open groups first, completed last (`statusGroupsOf`).
  const statusGroups = React.useMemo(
    () => (enlargedGrid ? statusGroupsOf(objectSchema, paginatedData, predicateScope) : null),
    [enlargedGrid, objectSchema, paginatedData, predicateScope],
  );

  /**
   * objectstack#28865 — where a row action the enlarged grid dispatches goes.
   *
   * The grid runs a row action def through the surrounding action runner with
   * the row under `params._rowRecord` and no object of its own: on the record
   * page that runner's object is the PARENT's, and nothing tells this list to
   * read its rows again afterwards. The host that handed this list its row
   * actions also handed it `onRowAction`, which dispatches against the child
   * object and its row and signals the child object changed — the path the
   * row menu of the table this face drew before took. So a dispatch carrying
   * one of THIS list's action defs and a row goes there; every other dispatch
   * (a bulk action, anything the grid runs without a row) reaches the
   * surrounding runner unchanged — or, with no `ActionProvider` above, the
   * local runner the grid's own `useAction()` would have made.
   */
  const outerActions = React.useContext(ActionCtxReact);
  const enlargedGridActions = React.useMemo(() => {
    if (!enlargedGrid || !hasCustomRowActions || !onRowAction) return null;
    const surrounding = outerActions ?? localActionContext(new ActionRunner());
    const execute = async (action: ActionDef, callContext?: Partial<ActionContext>): Promise<ActionResult> => {
      const params = action?.params as Record<string, unknown> | undefined;
      const row = params?._rowRecord;
      const def = row && typeof action?.name === 'string'
        ? rowActions!.find((candidate) => candidate.name === action.name)
        : undefined;
      if (!def) return callContext ? surrounding.execute(action, callContext) : surrounding.execute(action);
      await onRowAction(def, row);
      return { success: true };
    };
    return { ...surrounding, execute };
  }, [enlargedGrid, hasCustomRowActions, rowActions, onRowAction, outerActions]);

  const headerClassName = isCollapsible ? 'cursor-pointer select-none' : undefined;
  const handleHeaderClick = isCollapsible ? () => setCollapsed((c) => !c) : undefined;

  // The section names the related object by its tile (objectstack#35985): the
  // glyph is the list's own `icon`, else the object's; the colour is always
  // the object's, so the list looks as the object does in the menu.
  const SectionIcon = resolveIconComponent(icon ?? (typeof objectSchema?.icon === 'string' ? objectSchema.icon : undefined));
  const sectionColor = typeof objectSchema?.color === 'string' ? objectSchema.color : undefined;
  // Badge shows the COLLECTION size: the server total in windowed mode (only
  // one page is in memory), the loaded row count otherwise.
  // objectstack#27056 — a compact card counted up front answers from that
  // count until its rows land (out of view, or counted at 0, they never do).
  const countAnswers = compact && cardCount !== null && !loadFailure && (loading || !rowsWanted);
  const recordCount = countAnswers ? cardCount! : windowed && total != null ? total : relatedData.length;
  // objectstack#36235 — a count not known yet is drawn as nothing, never as
  // the 0 an empty first read holds: while the first rows are in flight (or a
  // card out of view has not asked) and no count answers for them, the badge
  // waits. A refetch over rows already drawn keeps their count.
  // objectstack#36822 — and so does a refetch over a list that already
  // answered 0: once a read has answered, the count is known (`countKnown`),
  // so a later read in flight keeps drawing the last answer.
  const countPending =
    !countAnswers && loading && !countKnown && relatedData.length === 0 && !(windowed && total != null);
  // In windowed mode an empty page beyond page 0 is a transient overflow (the
  // step-back effect above corrects it), not an empty collection.
  // A failed read is never empty: it draws its own line (objectstack#26415).
  const isEmpty = countAnswers
    ? cardCount === 0
    : !loading && !loadFailure && relatedData.length === 0 && (!windowed || currentPage === 0);
  // The same answer, for a caller that arranges several lists (#25895). Before
  // the early return below, so the hook order never changes. A failed read
  // answers `false`, as a refused filter does, so the stack's empty fold
  // leaves it in its own row instead of hiding the failure in the fold line.
  const emptyAnswer: boolean | null =
    filterRefusal || loadFailure ? false : countAnswers ? isEmpty : loading ? null : isEmpty;
  React.useEffect(() => {
    onEmptyChange?.(emptyAnswer);
  }, [emptyAnswer, onEmptyChange]);
  // objectstack#34250 — the number this list holds, said to the `page:tabs`
  // panel around it when `record:related_list` hands down a reporter (its
  // parent is bound by `parentDataSource`; see `RelatedListTotalReportContext`).
  // The header's own count, said once the read has settled: a list still
  // reading, whose read failed, or whose filter was refused holds no number
  // yet, and says none.
  const reportTotal = React.useContext(RelatedListTotalReportContext);
  // The related tab's own filter narrows its rows, never the number its tab
  // title shows (objectstack#35892): every child, so a filtered read says none.
  const settledTotal = loading || loadFailure || filterRefusal || tabFilterNode !== undefined ? null : recordCount;
  React.useEffect(() => {
    if (settledTotal !== null) reportTotal?.(settledTotal);
  }, [reportTotal, settledTotal]);
  // objectstack#29945 — `bodyTableOverflows`, read where the table scrolls:
  // its scroll box is wider inside than out. Re-read when the box or the
  // table resizes (rows arrive, columns size themselves), and whenever the
  // table is drawn afresh (opened, loaded). A body table that fits reads
  // `false` and shows none of the overflow cues.
  const bodyTableDrawn = bodyTable && !enlargedFace && !collapsed && !isEmpty && !loadFailure
    && !(loading && relatedData.length === 0);
  // The reader's columns are the table's own, so they go when it does (folded,
  // or a phone's row cards in its place): it comes back with every column.
  const bodyTableMounted = bodyTableDrawn && !isMobile;
  React.useEffect(() => {
    if (!bodyTableMounted) setReaderColumns(null);
  }, [bodyTableMounted]);
  React.useLayoutEffect(() => {
    const host = bodyTableDrawn ? bodyTableHostRef.current : null;
    if (!host) {
      setBodyTableOverflows(false);
      return;
    }
    let resizes: ResizeObserver | null = null;
    let mounts: MutationObserver | null = null;
    let cells: MutationObserver | null = null;
    const findBox = () => host.querySelector<HTMLElement>('[data-table-scroll-box]');
    const keys = readColumnKeys(bodyTableColumnKeysKey);
    const watch = (box: HTMLElement) => {
      const read = () => {
        // objectstack#37212 — the table adopts the columns it is handed a
        // render later. While it still draws the hand-over it adopted last (the
        // same leading run of these columns), it is measured for that cap, not
        // this one, and judging this cap by it flips the cap on every commit:
        // skip that read; its re-draw reads again. A table that draws a run of
        // its own choosing (a column hidden from its header menu) is read.
        const drawn = Array.from(box.querySelectorAll('thead th[data-column-key]'), (th) => th.getAttribute('data-column-key'));
        const handed = bodyTableColumnCap ?? keys.length;
        const leadingRun = drawn.every((key, index) => key === keys[index]);
        if (leadingRun && drawn.length === handed) bodyTableAdoptedCount.current = handed;
        else if (leadingRun && drawn.length === bodyTableAdoptedCount.current) return;
        // objectstack#35742 — the columns that fit whole: the box's width
        // less the cells that are no column (the row actions), against the
        // width each column asks for.
        let besideColumns = 0;
        for (const th of Array.from(box.querySelectorAll<HTMLElement>('thead th'))) {
          const key = th.getAttribute('data-column-key');
          if (key === null) besideColumns += th.getBoundingClientRect().width;
          else {
            const width = bodyTableColumnWidth(th, bodyTableColumnWidths.current.get(key));
            if (width !== undefined) bodyTableColumnWidths.current.set(key, width);
          }
        }
        // A table wider than its box stretches nothing, so its cells are as
        // wide as they ask for; else the narrowest they were drawn stands.
        const overflows = box.scrollWidth - box.clientWidth > 1;
        const beside = overflows ? besideColumns : Math.min(besideColumns, bodyTableBesideWidth.current ?? besideColumns);
        bodyTableBesideWidth.current = beside;
        // A box with no width has not been laid out: it leaves nothing out.
        // Nor does a page with no ⤢ (an authored one): nothing on it opens the
        // columns left out, so the table scrolls to them instead.
        setBodyTableColumnCap(mayOmitColumns && box.clientWidth > 0
          ? bodyTableColumnsThatFit(keys, bodyTableColumnWidths.current, box.clientWidth - beside)
          : null);
        setBodyTableOverflows(overflows);
      };
      read();
      // The table settles its columns a render after it is handed others:
      // read again when its cells change.
      if (typeof MutationObserver !== 'undefined') {
        cells = new MutationObserver(read);
        cells.observe(box, { childList: true, subtree: true });
      }
      if (typeof ResizeObserver === 'undefined') return;
      resizes = new ResizeObserver(read);
      resizes.observe(box);
      const table = box.querySelector('table');
      if (table) resizes.observe(table);
    };
    const box = findBox();
    if (box && box !== bodyTableSizedBox) {
      // Just mounted: the table re-sizes itself before the browser paints, in
      // the same pass this update asks for, and is read then.
      setBodyTableSizedBox(box);
    } else if (box) {
      watch(box);
    } else if (typeof MutationObserver !== 'undefined') {
      // The table can mount after this list does (a deferred renderer): wait
      // for its scroll box, then read it.
      mounts = new MutationObserver(() => {
        const found = findBox();
        if (!found) return;
        mounts?.disconnect();
        mounts = null;
        watch(found);
      });
      mounts.observe(host, { childList: true, subtree: true });
    }
    return () => {
      mounts?.disconnect();
      cells?.disconnect();
      resizes?.disconnect();
    };
    // Re-read once the table draws the columns that fit: what scrolls now is
    // the table with those columns.
  }, [bodyTableDrawn, isMobile, bodyTableColumnKeysKey, bodyTableColumnCap, mayOmitColumns, bodyTableSizedBox]);
  // When the consumer explicitly enables `filterable`, always render the
  // filter input — they're opting in. (data-table's own auto-search is
  // suppressed via the viewSchema below to avoid a duplicate input.)
  const showFilterInput = filterable;

  // objectui#9050 step 2 — the authored filter did not lower, so this list has
  // no query it is allowed to send. The card keeps its chrome (the surrounding
  // detail page renders exactly as before; only this section's body changes),
  // and the body NAMES the operator the author has to fix. Placed after every
  // hook above, so the early return cannot change the hook order.
  if (filterRefusal) {
    return (
      <Card className={cn(face.root, className)} data-related-list-variant={variant}>
        <CardHeader className={face.header}>
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <ObjectIconTile glyph={SectionIcon} color={sectionColor} />
            <span className="truncate">{title}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className={cn(face.content, face.inset)}>
          <div role="alert" className={cn('rounded-md bg-amber-50 p-3 text-sm text-amber-800', !face.framed && 'border border-amber-300')} data-testid="related-list-malformed-filter">
            {/* The headline is separately addressable because it is the half that
                has to NAME the operator. The technical line below repeats the
                token incidentally, so a pin that read the whole banner would
                stay green with the name removed from the headline. */}
            <p className="font-medium" data-testid="related-list-malformed-filter-subject">
              {t('view.malformedFilter', { subject: filterRefusalSubject(filterRefusal) ?? '' })}
            </p>
            <p className="mt-1 text-xs opacity-80">{filterRefusal.message}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // The confirm / picker dialogs and the add error, shared by both faces.
  const trailingDialogs = (
    <>
        <AlertDialog
          open={deleteTarget !== null}
          onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              {/* The object list's own question: the title names the row
                  (objectui#13333), the body the objects whose records go too. */}
              <AlertDialogTitle>{deleteCopy?.title}</AlertDialogTitle>
              <AlertDialogDescription>{deleteCopy?.message}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {t('detail.cancel', { defaultValue: 'Cancel' })}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={handleConfirmDelete}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {t('detail.delete', { defaultValue: 'Delete' })}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {/* objectstack#35892 — the related tab's bulk delete, confirmed once. */}
        <AlertDialog
          open={bulkDeleteTargets !== null}
          onOpenChange={(open) => { if (!open) setBulkDeleteTargets(null); }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{deleteCopy?.title}</AlertDialogTitle>
              <AlertDialogDescription>{deleteCopy?.message}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {t('detail.cancel', { defaultValue: 'Cancel' })}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={handleConfirmBulkDelete}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                data-related-bulk-delete-confirm=""
              >
                {t('detail.delete', { defaultValue: 'Delete' })}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {addError && (
          <div
            className="mx-4 mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            role="alert"
          >
            {addError}
          </div>
        )}
        {/* Same gate as the Add button above — `pickerObject` (i.e.
            `add?.picker?.object`, computed once near the picker-schema fetch) is
            what the dialog needs, so requiring it here removes the last
            render-path bare read of `add.picker` rather than optional-chaining
            it: off-spec `add` still does nothing at all, so no second dialect
            appears (AGENTS.md #0.1). #3838. */}
        {add && pickerObject && dataSource && addGranted && addBatchable && addWritable && (
          <RecordPickerDialog
            open={pickerOpen}
            onOpenChange={(o) => setPickerOpen(o)}
            multiple
            dataSource={dataSource as any}
            objectName={pickerObject}
            title={pickerLabel}
            displayField={pickerDisplayField}
            columns={pickerColumns}
            cellRenderer={getCellRenderer}
            fieldsMeta={pickerSchema?.fields}
            // The author's candidate restriction, handed over VERBATIM (#3831).
            // `baseFilter` — never `lookupFilters`, which renders its entries as
            // filter-bar rows the user can edit, i.e. demotes the restriction to a
            // suggestion. The picker lowers the rule array through the repo's
            // single filter sink, so no conversion belongs on this side.
            // A derived catalog's own `lookupFilters` take the same place, so no
            // search brings back a record they leave out.
            baseFilter={add.picker.filter ?? catalogFilter}
            onSelect={() => {}}
            onSelectRecords={(records: any[]) => { void handleAddRecords(records); }}
            // objectstack#35601 — on the related tab the picker's first row is
            // 「新建」: the add entry and New are one entry there.
            {...(enlargedFace && onNew && !newDisabled
              ? { createRow: { label: t('detail.new'), onSelect: () => { setPickerOpen(false); onNew(); } } }
              : {})}
          />
        )}
    </>
  );

  // objectstack#27055, Target 4 — the panel of the record page's related
  // column: its header, no table header, up to three rows of the record's
  // name and ONE status / date chip. The filter and sort are the list's own;
  // the read asks for the rows the panel names and the fields it draws
  // (objectstack#27056). A panel counted at 0 is its header alone.
  //
  // objectstack#27524, Target 1 — the header is the title and the count
  // chip; the row (or the chip) opens the whole list, and on hover the
  // title's end shows › with 「查看全部 N 条」. On hover or focus its right
  // end shows ⠿ (drag, ⌥↑ / ⌥↓), ＋ and ⋯ (隐藏 alone). No collapse, no ⤢:
  // the whole list is the enlarged face. Nothing is reserved on the left.
  if (compact) {
    const rows = paginatedData.slice(0, COMPACT_RELATED_ROWS);
    const chipOf = (row: any): React.ReactNode => {
      const key = compactChipField;
      if (!key || isEmptyValue(row?.[key])) return null;
      const def = parentRelationshipFieldDef(objectSchema?.fields, key) as
        | { type?: unknown; options?: unknown }
        | undefined;
      if (def?.type === 'date' || def?.type === 'datetime') {
        if (Number.isNaN(toDisplayDate(row[key]).getTime())) return null;
        return (
          <span className="shrink-0 text-xs text-muted-foreground" data-related-card-chip="date">
            {formatDate(row[key], undefined, { locale: displayLocale })}
          </span>
        );
      }
      const raw = row[key];
      const option = Array.isArray(def?.options) ? def.options.find((o: any) => o?.value === raw) : undefined;
      return (
        <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-xs font-normal" data-related-card-chip="status">
          {option?.label ?? String(raw)}
        </Badge>
      );
    };
    const open = cardChrome?.onEnlarge;
    // Rows still to come: one placeholder per row the count says the card
    // names, so the card does not grow when they land.
    const pendingRows = countAnswers && cardCount! > 0 ? Math.min(cardCount!, COMPACT_RELATED_ROWS) : 0;
    const countChip = !loadFailure && !countPending && (
      <span
        className="inline-flex h-5 shrink-0 items-center rounded bg-muted px-1.5 text-xs font-normal text-foreground"
        data-related-card-count=""
      >
        {recordCount}
      </span>
    );
    const viewAll = countPending
      ? t('detail.viewAll')
      : t('detail.relatedPanelViewAll', { count: recordCount, defaultValue: 'View all {{count}}' });
    return (
      <section
        ref={setCompactCard}
        className={cn('rounded-[10px] border border-border bg-card', RELATED_CARD_DROP_LINE, className)}
        data-related-card=""
        data-related-card-id={cardChrome?.id}
        aria-label={title}
        aria-busy={pendingRows > 0 || undefined}
      >
        <div
          className="group/panel-head relative flex h-11 sm:h-9 items-center gap-1.5 px-3 text-sm font-medium"
          data-related-panel-head=""
        >
          {open ? (
            // The row is the target: the button's ::after stretches over the
            // whole header, so a click on its free space opens the list too,
            // and the row stays one control. The controls sit above it.
            // `transform: none` keeps the console's pressed-button scale off
            // it: a transform makes the button the containing block of its own
            // ::after, which shrinks to the button mid-press, so the release
            // lands on the header and the click never reaches the button.
            <button
              type="button"
              className="flex min-w-0 cursor-pointer items-center gap-1.5 self-stretch rounded-sm text-start after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{ transform: 'none' }}
              title={viewAll}
              data-related-panel-open=""
              onClick={() => open()}
            >
              <span className={cn('min-w-0 truncate', isEmpty && 'text-muted-foreground font-medium')}>{title}</span>
              {countChip}
              <ChevronRight
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/panel-head:opacity-100 group-focus-within/panel-head:opacity-100"
                aria-hidden
              />
            </button>
          ) : (
            <>
              <span className={cn('min-w-0 truncate', isEmpty && 'text-muted-foreground font-medium')}>{title}</span>
              {countChip}
            </>
          )}
          {cardChrome?.fresh && (
            <Badge className="h-4 shrink-0 px-1 text-xs font-normal" data-related-card-new="">
              {t('detail.relatedCardNew', { defaultValue: 'New' })}
            </Badge>
          )}
          {/* Drawn on hover or focus, and while the ⋯ menu is open: its
              content is portaled, so neither holds there. */}
          <span
            className="relative z-10 ms-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/panel-head:opacity-100 group-focus-within/panel-head:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100"
            data-related-panel-controls=""
          >
            {cardChrome && <RelatedPanelHandle chrome={cardChrome} title={title} />}
            {onNew && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 p-0 sm:h-6 sm:w-6 text-muted-foreground"
                disabled={newDisabled}
                aria-label={t('detail.new')}
                data-testid="related-list-new"
                onClick={(e) => { e.stopPropagation(); onNew(); }}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            )}
            {add && pickerObject && dataSource && addGranted && addBatchable && addWritable && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 p-0 sm:h-6 sm:w-6 text-muted-foreground"
                disabled={addBusy}
                aria-label={add.label || t('detail.add', { defaultValue: 'Add' })}
                onClick={(e) => { e.stopPropagation(); setAddError(null); setPickerOpen(true); }}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            )}
            {cardChrome
              ? <RelatedCardMenu chrome={cardChrome} title={title} onImport={onImport} importDisabled={importDisabled} />
              : onImport && <RelatedImportButton iconOnly disabled={importDisabled} onImport={onImport} />}
          </span>
        </div>
        {loadFailure ? (
          <div className="border-t border-border px-3 py-2">
            <RelatedListLoadFailed error={loadFailure.error} onRetry={handleRetryRead} />
          </div>
        ) : pendingRows > 0 ? (
          Array.from({ length: pendingRows }, (_, index) => (
            <div
              key={index}
              className="flex min-h-11 sm:h-8 sm:min-h-0 items-center gap-2 border-t border-border px-3"
              data-related-card-row-pending=""
            >
              <Skeleton className="h-3 w-2/3 rounded" />
            </div>
          ))
        ) : isEmpty && countAnswers ? null : loading && relatedData.length === 0 ? (
          <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">{t('detail.loading')}</div>
        ) : isEmpty ? (
          <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">{t('detail.noRelatedRecords')}</div>
        ) : (
          rows.map((row: any, index: number) => {
            const lead = rowRecordLink?.(row) ?? null;
            // A row named by a lookup its columns leave out holds a bare id there.
            const resolvedName = rowNameField ? lookupLabels[rowNameField]?.[String(row?.[rowNameField])] : undefined;
            const name =
              lead?.label ||
              resolvedName ||
              (compactNameField ? recordDisplayValueAt(row, compactNameField) : getRecordDisplayName(objectSchema, row)) ||
              String(row?.id ?? '');
            return (
              <div
                key={row?.id ?? index}
                className="flex min-h-11 sm:h-8 sm:min-h-0 items-center justify-between gap-2 border-t border-border px-3 text-sm"
                data-related-card-row=""
              >
                {/* objectstack#27604 — hovering the name (or Space on it)
                    shows the record's card; its title opens the record the
                    way this name does. */}
                <RecordHoverCard
                  objectName={lead?.objectName ?? api}
                  recordId={lead?.recordId ?? row?.id}
                  objectSchema={lead ? undefined : objectSchema}
                  label={name}
                  dataSource={dataSource}
                  onOpen={handleRowPress ? (e) => handleRowPress(row, e) : undefined}
                >
                  {handleRowPress ? (
                    <button
                      type="button"
                      className="min-h-11 min-w-0 truncate text-start text-primary hover:underline sm:min-h-0"
                      onClick={(e) => handleRowPress(row, e)}
                    >
                      {name}
                    </button>
                  ) : (
                    <span className="min-w-0 truncate">{name}</span>
                  )}
                </RecordHoverCard>
                {chipOf(row)}
              </div>
            );
          })
        )}
        {trailingDialogs}
      </section>
    );
  }

  // On a phone the head is one line on every face: the title, one button and
  // the ⋮ that holds the rest (`RelatedPhoneActions`). `emptyRowAdds`: an empty
  // body table offers New and Import in its own row instead.
  const phoneActions = ({ emptyRowAdds = false, elsewhere = [] }: { emptyRowAdds?: boolean; elsewhere?: RelatedHeadEntry[] } = {}) => {
    const newEntry: RelatedHeadEntry | undefined = onNew && !emptyRowAdds
      ? { key: 'new', label: t('detail.new'), icon: Plus, disabled: newDisabled, onSelect: () => onNew(), marks: { 'data-testid': 'related-list-new' } }
      : undefined;
    return (
      <ShownToolbarActions actions={onToolbarAction ? permittedToolbarActions : []}>
        {(shown) => (
          <RelatedPhoneActions
            title={title}
            lead={newEntry ?? (pickerOffered ? pickerEntry : undefined)}
            entries={[
              ...shown.map((action): RelatedHeadEntry => ({
                key: `action:${action.name}`,
                label: action.label || action.name,
                icon: action.icon ? resolveIconComponent(action.icon) : null,
                onSelect: () => { void onToolbarAction?.(action); },
                marks: { 'data-testid': `related-toolbar-action-${action.name}` },
              })),
              ...(newEntry && pickerOffered ? [pickerEntry] : []),
              ...(importEntry && !emptyRowAdds ? [importEntry] : []),
              ...elsewhere,
            ]}
          />
        )}
      </ShownToolbarActions>
    );
  };

  // objectstack#35892 — the record page's related tab is the child object's
  // full list (it was objectstack#35601's bare table). Row one: the child
  // list's tile and name on the left; the child object's toolbar actions and
  // the one add button (`addEntry`), with its ⋮ where the platform derived a
  // picker (objectstack#45922, objectstack#45272), on the right. Row two: the list
  // page's own condition row (the host's `RelatedListConditionsSlotContext`):
  // 「排序」 and 「筛选」, no view switch, view settings or search, and 「放弃」
  // at its end while the reader changed anything. The tab title keeps the
  // count of every child; the table's footer counts the matching ones. No
  // 「在列表中打开」. The rows load as the page scrolls.
  if (enlargedFace) {
    const conditionRow = tabList && renderListConditions ? renderListConditions({
      objectName: api,
      objectDef: objectSchema,
      shownFields: tabShownFields,
      sort: tabConditions.sort,
      onSortChange: (sort) => patchTabConditions({ sort }),
      filters: tabConditions.filters,
      onFiltersChange: (filters, filterNode) => patchTabConditions({ filters, filterNode }),
      dataSource,
      ...(tabChanged ? { onDiscard: discardTabConditions } : {}),
    }) : null;
    // A re-read after a new sort or filter dims the rows it replaces; the
    // next window as the page scrolls does not.
    const rereading = loading && !(tabGrows && currentPage > 0);
    return (
      <section className={cn('flex min-w-0 flex-col gap-2', className)} data-related-enlarged-list="">
        <div className="flex min-w-0 items-center gap-2" data-related-enlarged-head="">
          <ObjectIconTile glyph={SectionIcon} color={sectionColor} />
          <h3 className="min-w-0 flex-1 truncate text-sm font-medium" data-related-enlarged-title="">
            {title}
          </h3>
          <div
            role="toolbar"
            aria-label={title}
            className="flex shrink-0 flex-wrap items-center justify-end gap-1"
            data-related-enlarged-toolbar=""
          >
            {isMobile ? phoneActions() : (<>
            {onToolbarAction && permittedToolbarActions.map((a) => (
              <RelatedToolbarButton key={a.name} action={a} onToolbarAction={onToolbarAction} />
            ))}
            {onImport && !derivedAdd && (
              <RelatedImportButton variant="outline" className="sm:h-8" disabled={importDisabled} onImport={onImport} />
            )}
            {addEntry && (
              <Button
                variant="outline"
                size="sm"
                disabled={addEntry.disabled}
                onClick={addEntry.onClick}
                className="h-11 sm:h-8 gap-1 text-xs shadow-none"
                data-related-add=""
              >
                <Plus className="h-3.5 w-3.5" />
                {addEntry.label}
              </Button>
            )}
            {derivedAdd && (
              <RelatedTabMenu
                title={title}
                entries={[...(pickerInMenu ? [pickerEntry] : []), ...(importEntry ? [importEntry] : [])]}
              />
            )}
            </>)}
          </div>
        </div>
        {conditionRow && <div className="min-w-0" data-related-enlarged-conditions="">{conditionRow}</div>}
        {bulkDeleteOutcomeHere && (
          <div
            role="status"
            data-related-bulk-delete-outcome=""
            className={cn('min-w-0 text-xs', bulkDeleteOutcomeHere.failed > 0 ? 'text-destructive' : 'text-muted-foreground')}
          >
            <p>
              {bulkDeleteOutcomeHere.failed > 0
                ? t('objectActions.bulkDeletePartial', { succeeded: bulkDeleteOutcomeHere.succeeded, failed: bulkDeleteOutcomeHere.failed })
                : t('objectActions.bulkDeleteSuccess', { count: bulkDeleteOutcomeHere.succeeded, label: objectLabel({ name: api ?? '', label: objectSchema?.label ?? api ?? '' }) })}
            </p>
            {bulkDeleteOutcomeHere.reasons.length > 0 && (
              <ul data-related-bulk-delete-reasons="" className="mt-0.5 [overflow-wrap:anywhere]">
                {bulkDeleteOutcomeHere.reasons.map((line) => <li key={line}>{line}</li>)}
              </ul>
            )}
          </div>
        )}
        {loadFailure ? (
          <RelatedListLoadFailed error={loadFailure.error} onRetry={handleRetryRead} />
        ) : loading && relatedData.length === 0 ? (
          <div className="flex items-center justify-center py-6 text-sm text-muted-foreground">{t('detail.loading')}</div>
        ) : isEmpty ? (
          <div className="py-6 text-center text-sm text-muted-foreground" data-related-enlarged-empty="">
            {tabFilterNode !== undefined ? t('detail.relatedNoMatches') : t('detail.noRelatedRecords')}
          </div>
        ) : (
          <ReferenceReadsContext.Provider value={referenceReads}>
          <GridLongTextProvider columns={longTextKeys}>
            {statusGroups ? (
              <RelatedStatusGroups
                groups={statusGroups}
                renderRows={(rows) => (
                  // A grouped tab draws no footer row (objectstack#35892 F5):
                  // its groups already count their rows.
                  <SchemaRenderer
                    schema={{ ...viewSchema, data: { provider: 'value', items: rows } }}
                    {...enlargedGridHost}
                    rowCount={rows.length}
                    page={1}
                    pageSize={Math.max(1, rows.length)}
                    residentSummaryRow={false}
                    onColumnSummaryPick={undefined}
                    findParams={undefined}
                  />
                )}
                actions={enlargedGridActions}
              />
            ) : (
              <div className={cn('min-w-0', rereading && 'pointer-events-none opacity-60 transition-opacity')}>
                {enlargedGridActions ? (
                  <ActionCtxReact.Provider value={enlargedGridActions}>
                    <SchemaRenderer schema={viewSchema} {...enlargedGridHost} />
                  </ActionCtxReact.Provider>
                ) : (
                  <SchemaRenderer schema={viewSchema} {...enlargedGridHost} />
                )}
              </div>
            )}
            {tabGrows && canGoNext && (
              <RelatedTabLoadMore
                loading={loading}
                onLoadMore={() => setCurrentPage((p) => p + 1)}
                label={t('detail.loading')}
              />
            )}
            {showPagination && !tabGrows && (
              <div className="flex items-center justify-end gap-2">
                <span className="me-auto text-xs text-muted-foreground" data-related-enlarged-status="">
                  {t('detail.pageOf', { current: currentPage + 1, total: totalPages })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-11 sm:h-7 gap-1 text-xs"
                  disabled={currentPage === 0}
                  onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft className="h-3 w-3" />
                  {t('detail.previousPage')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-11 sm:h-7 gap-1 text-xs"
                  disabled={!canGoNext}
                  onClick={() => setCurrentPage((p) => (canGoNext ? p + 1 : p))}
                >
                  {t('detail.nextPage')}
                  <ChevronRight className="h-3 w-3" />
                </Button>
              </div>
            )}
            {bodyTable && <BodyTableTotalsLine totals={bodyTotals} ruled />}
          </GridLongTextProvider>
          </ReferenceReadsContext.Provider>
        )}
        {trailingDialogs}
      </section>
    );
  }

  // What follows the table: under a frame, plain; at the foot of a card, one
  // line, which is the table's own last one; a `bare` list keeps its rule.
  const footClass = bodyTable ? 'pt-3' : flushTable ? 'border-t border-border/60 px-4 py-2' : 'mt-3 pt-3 border-t';
  const foldMark = isCollapsible && (
    collapsed
      ? (<ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />)
      : (<ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />)
  );

  return (
    <Card className={cn(face.root, isEmpty && face.emptyRoot, className)} data-related-list-variant={variant}>
      <CardHeader
        className={cn(face.header, headerClassName)}
        onClick={handleHeaderClick}
        data-related-list-head=""
      >
        <CardTitle className={cn('flex items-center justify-between gap-2 text-sm font-medium', bodyTable && !isMobile && 'flex-wrap')}>
          <div className="flex items-center gap-2 min-w-0">
            {/* A document's lines are headed as the editor heads them, by
                their name alone at the frame's edge (objectstack#46172); the
                fold mark follows it. */}
            {!bodyTable && foldMark}
            {!bodyTable && <ObjectIconTile glyph={SectionIcon} color={sectionColor} />}
            <span className={cn('truncate', isEmpty && !bodyTable && 'text-muted-foreground font-medium')}>
              {title}
            </span>
            {/* No count over a failed read: "0" would be the claim the
                load-failed line exists to withdraw (objectstack#26415). */}
            {!loadFailure && !countPending && (
              <Badge
                variant="secondary"
                className={cn(
                  'text-xs font-normal h-5 px-1.5',
                  recordCount === 0 && 'bg-muted text-muted-foreground'
                )}
                aria-label={tabRecordCountLead(recordCount)}
              >
                {recordCount}
              </Badge>
            )}
            {bodyTable && foldMark}
            {/* A body table says it under its header instead, where its
                table would be (objectstack#29944). On a phone the count says
                it: beside one button and the ⋮ the sentence would cut the name. */}
            {isEmpty && !bodyTable && !isMobile && (
              <span className="text-xs text-muted-foreground/70 italic ms-1 truncate">
                {t('detail.noRelatedRecords')}
              </span>
            )}
          </div>
          {/* In a narrow column a document's lines keep their name whole: the
              buttons take a row of their own. */}
          {isMobile ? phoneActions({
            emptyRowAdds: bodyTable && isEmpty && !collapsed && !loadFailure,
            elsewhere: [
              ...(bodyTable && enlargeRelated && ownRelationshipId ? [{
                key: 'enlarge',
                label: bodyTableNarrow
                  ? t('detail.relatedCardAllColumns', { defaultValue: 'All columns' })
                  : t('detail.relatedCardEnlarge', { defaultValue: 'Enlarge' }),
                icon: Maximize2,
                onSelect: () => enlargeRelated(ownRelationshipId),
                marks: { 'data-related-card-enlarge': '' },
              }] : []),
              ...((bodyTable || isEmpty) && onViewAll ? [{
                key: 'open-list',
                label: t('detail.viewAll'),
                icon: ArrowUpRight,
                onSelect: () => onViewAll(),
                marks: { 'data-related-open-list': '' },
              }] : []),
            ],
          }) : (
          <div className="ms-auto flex items-center gap-1 shrink-0">
            {/* Child-object list actions (e.g. Invite User) — the
                related-list equivalent of the object list's toolbar buttons.
                Rendered before Add/New so the domain action leads. */}
            {onToolbarAction && permittedToolbarActions.map((a) => (
              <RelatedToolbarButton
                key={a.name}
                action={a}
                onToolbarAction={onToolbarAction}
              />
            ))}
            {/* Gated on the RESOLVED picker target, not merely on `add` being
                truthy: an `add` without `picker` is metadata the spec rejects,
                and offering a button that could never open a picker is worse
                than withholding it (#3838 — the console hint above names the
                missing key).

                `dataSource` is part of the SAME gate, because the dialog this
                button opens (below, `add && pickerObject && dataSource`) and the
                callback it ends in (`handleAddRecords`: `if (!add ||
                !dataSource || …) return`) both require it. Without it the button
                rendered, `setPickerOpen(true)` ran, and no dialog existed to
                observe the flag: a click with NO visible reaction and no
                message. Hosts where that is real are the ones passing
                `dataSource={ctx?.dataSource}` with no `RecordContext` bound —
                the Studio designer preview and context-free embeds
                (`renderers/record-related-list.tsx`). Same principle as #3838
                one condition further: an affordance is offered only where the
                capability behind it exists (objectui#3895) — and, since
                objectui#12082, only where the caller's grant allows the write
                it ends in (`addGranted`, above). */}
            {add && pickerObject && dataSource && addGranted && addBatchable && addWritable && (
              <Button
                variant={isEmpty ? 'ghost' : 'outline'}
                size="sm"
                disabled={addBusy}
                onClick={(e) => { e.stopPropagation(); setAddError(null); setPickerOpen(true); }}
                className="gap-1 h-11 sm:h-7 text-xs shadow-none"
              >
                <Plus className="h-3.5 w-3.5" />
                {add.label || t('detail.add', { defaultValue: 'Add' })}
              </Button>
            )}
            {bodyTable && enlargeRelated && ownRelationshipId && (bodyTableNarrow ? (
              // A table wider than its column offers ⤢ in words: the enlarged
              // tab is where every column fits (objectstack#29945), the ones
              // the table left out included (objectstack#35742).
              <Button
                variant="outline"
                size="sm"
                className="gap-1 h-11 sm:h-7 text-xs shadow-none"
                data-related-card-enlarge=""
                data-overflow="true"
                onClick={(e) => { e.stopPropagation(); enlargeRelated(ownRelationshipId); }}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                {t('detail.relatedCardAllColumns', { defaultValue: 'All columns' })}
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 p-0 sm:h-7 sm:w-7 text-muted-foreground"
                aria-label={t('detail.relatedCardEnlarge', { defaultValue: 'Enlarge' })}
                data-related-card-enlarge=""
                onClick={(e) => { e.stopPropagation(); enlargeRelated(ownRelationshipId); }}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </Button>
            ))}
            {/* objectstack#35597 — 「↗」 beside a body table's title opens
                the child's list page under this record's condition (the
                host's `onViewAll`, which a body table draws no footer for).
                objectstack#35601 — an empty list draws it too: it has no
                footer, and its list page is where its records get found. */}
            {(bodyTable || isEmpty) && onViewAll && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 p-0 sm:h-7 sm:w-7 text-muted-foreground"
                aria-label={t('detail.viewAll')}
                title={t('detail.viewAll')}
                data-related-open-list=""
                {...(bodyTable ? { 'data-body-table-open-list': '' } : {})}
                onClick={(e) => { e.stopPropagation(); onViewAll(); }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            )}
            {/* An empty, open body table offers New and Import in its empty row instead. */}
            {onImport && !(bodyTable && isEmpty && !collapsed && !loadFailure) && (
              <RelatedImportButton
                variant={isEmpty ? 'ghost' : 'outline'}
                disabled={importDisabled}
                onImport={onImport}
              />
            )}
            {onNew && !(bodyTable && isEmpty && !collapsed && !loadFailure) && (
              <Button
                variant={isEmpty ? 'ghost' : 'outline'}
                size="sm"
                /* [#4646] `userActions.create.disabledWhen` for the record this
                   list hangs off. `visibleWhen` never reaches here — a false
                   one makes the host omit `onNew`, so the button is absent
                   rather than greyed. */
                disabled={newDisabled}
                data-testid="related-list-new"
                onClick={(e) => { e.stopPropagation(); onNew(); }}
                className="gap-1 h-11 sm:h-7 text-xs shadow-none"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('detail.new')}
              </Button>
            )}
          </div>
          )}
        </CardTitle>
      </CardHeader>
      {!collapsed && loadFailure && (
        <CardContent className={cn(face.content, face.inset)}>
          <RelatedListLoadFailed error={loadFailure.error} onRetry={handleRetryRead} framed={face.framed} />
        </CardContent>
      )}
      {/* objectstack#29944, objectstack#35597 — an empty body table is
          still drawn: its column headers, then ONE row saying it is empty,
          with the entry to add the first one where the rows would be. */}
      {!collapsed && isEmpty && bodyTable && !loadFailure && (
        <CardContent className={face.content}>
          <div className={cn(LINES_FRAME, 'overflow-x-auto')} data-body-table-empty="">
            <table className="w-full text-xs">
              {emptyTableHeaders.length > 0 && (
                <thead>
                  <tr className="border-b border-border bg-muted/60">
                    {emptyTableHeaders.map((header) => (
                      <th
                        key={header.key}
                        className={cn('h-8 px-3 font-medium text-muted-foreground whitespace-nowrap', header.figures ? 'text-right' : 'text-start')}
                      >
                        {header.label}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                <tr data-body-table-empty-row="">
                  <td colSpan={Math.max(1, emptyTableHeaders.length)} className="px-3 py-4 text-center text-muted-foreground">
                    <span className="inline-flex flex-wrap items-center justify-center gap-2">
                      <span>{t('detail.noRelatedRecords')}</span>
                      {onNew && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={newDisabled}
                          data-body-table-empty-add=""
                          onClick={(e) => { e.stopPropagation(); onNew(); }}
                          className="gap-1 h-11 sm:h-7 text-xs shadow-none"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {t('detail.new')}
                        </Button>
                      )}
                      {onImport && (
                        <RelatedImportButton variant="outline" disabled={importDisabled} onImport={onImport} />
                      )}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      )}
      {!collapsed && !isEmpty && !loadFailure && <CardContent className={cn(face.content, !flushTable && face.inset)}>
        {/* Filter bar — only when records justify it */}
        {showFilterInput && (
          <div className={cn('mb-3', flushTable && 'px-4')}>
            <Input
              placeholder={t('detail.filterPlaceholder')}
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              className="h-11 sm:h-8 text-sm"
            />
          </div>
        )}

        {/* Sort buttons — only where there are no column headers to click.
            A `grid`/`table` related list renders a real table whose headers now
            drive this same sort (objectui#3106), so a second row of buttons
            above it would be two controls over one order — and, before the
            headers were wired up, two DIFFERENT orders: the buttons sorted the
            collection through the server while the headers sorted the page in
            the browser, in one card, with nothing saying so. `data-list` has no
            headers, so there the buttons stay the only way to sort. */}
        {sortable && !hasSortableHeaders && effectiveColumns && effectiveColumns.length > 0 && relatedData.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-3">
            {effectiveColumns.map((col: any) => {
              const field = col.accessorKey || columnIdentity(col);
              if (!field) return null;
              // A windowed sort goes out as a server `$orderby` on the flat
              // field name, so a relational column would order the collection by
              // its stored foreign-key id while the cells show related-record
              // names — sorting looks broken (objectui#3096) — and a name the
              // PLATFORM refuses to order by has nothing behind it at all
              // (objectstack#6994, objectui#3950, and #6108 for reading that
              // verdict off the served projection instead of the field's type).
              // No button rather than a button that sorts by something invisible
              // or that cannot be answered. The client-mode branch keeps its
              // button: there the sort key is the value the cell shows (see
              // `sortedData`).
              const fieldDef = (objectSchema?.fields as any)?.[field];
              if (windowed && withheldFromServerSort(field, fieldDef)) {
                return null;
              }
              // No button on a masked or withheld column (objectui#10728): a
              // sort by it orders the rows by the value its cell hides. The
              // same reading `handleSort` refuses the key with.
              if (!unmaskedColumnKeys.includes(field)) return null;
              const label = col.header || col.label || field;
              const isActive = sortField === field;
              return (
                <Button
                  key={field}
                  variant={isActive ? 'secondary' : 'ghost'}
                  size="sm"
                  className="gap-1 h-11 sm:h-7 text-xs"
                  onClick={() => handleSort(field)}
                >
                  <ArrowUpDown className="h-3 w-3" />
                  {label}
                  {isActive && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
                </Button>
              );
            })}
          </div>
        )}

        {loading && relatedData.length === 0 ? (
          // Placeholder only while there's nothing to show (first load). Page
          // flips keep the previous rows in place (slightly dimmed) until the
          // next window arrives — swapping to a placeholder collapses the
          // card and makes the whole related section visibly jump.
          <div className="flex items-center justify-center py-6 text-muted-foreground text-sm">
            {t('detail.loading')}
          </div>
        ) : (
          <div
            ref={bodyTableHostRef}
            className={cn(
              loading && 'opacity-60 pointer-events-none transition-opacity',
              bodyTable && !phoneCards && LINES_FRAME,
              flushTable && 'border-t border-border/60',
            )}
            data-body-table-overflow={bodyTable ? (bodyTableNarrow ? 'true' : 'false') : undefined}
            data-body-table-columns-omitted={bodyTableColumnsOmitted ? String(tableColumns.length - bodyTableColumnCap!) : undefined}
          >
            <ReferenceReadsContext.Provider value={referenceReads}>
              <GridLongTextProvider columns={longTextKeys}>
                <SchemaRenderer schema={viewSchema} {...(rowRecordLink && viewSchema?.type === 'object-gallery' ? { rowRecordLink } : {})} />
              </GridLongTextProvider>
            </ReferenceReadsContext.Provider>
          </div>
        )}
        {/* objectstack#35831 — the totals of the summed columns left out for
            width, each named, under the table that left them out. */}
        {bodyTableDrawn && <BodyTableTotalsLine totals={bodyOmittedTotals} omitted />}
        {/* A phone's row cards have no last row to hold the totals. */}
        {bodyTableDrawn && phoneCards && <BodyTableTotalsLine totals={bodyTotals} />}

        {/* objectstack#35597 — a body table past its row cap offers
            「显示全部 N 条」, which expands it in place (no pages); a list
            whose count the server did not report keeps its pages. */}
        {bodyTableShowAllOffered && (
          <div className="pt-3 flex justify-center">
            <button
              type="button"
              data-body-table-show-all=""
              onClick={(e) => { e.stopPropagation(); setCurrentPage(0); setBodyTableShowAll(true); }}
              className="text-xs text-muted-foreground hover:text-foreground inline-flex min-h-[44px] items-center gap-1 transition-colors sm:min-h-0"
            >
              {`${t('list.showAll', { defaultValue: 'Show all' })} ${bodyTableAllCount}`}
            </button>
          </div>
        )}

        {/* Pagination controls */}
        {showPagination && !bodyTableShowAllOffered && (
          <div className={cn('flex items-center justify-between', footClass)}>
            <Button
              variant="outline"
              size="sm"
              className="h-11 sm:h-7 text-xs gap-1"
              disabled={currentPage === 0}
              onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
            >
              <ChevronLeft className="h-3 w-3" />
              {t('detail.previousPage')}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t('detail.pageOf', { current: currentPage + 1, total: totalPages })}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-11 sm:h-7 text-xs gap-1"
              disabled={!canGoNext}
              onClick={() => setCurrentPage((p) => (canGoNext ? p + 1 : p))}
            >
              {t('detail.nextPage')}
              <ChevronRight className="h-3 w-3" />
            </Button>
          </div>
        )}

        {/* Footer "View all" link — whenever the host hands a destination and
            there are records (objectui#12741). The spec's `showViewAll` is
            "Show 'View All' link to see all related records", with no
            truncation condition: the full list page is worth opening even when
            every row fits here (sort, filter, export, a shareable URL). An
            empty list has nothing to see in full. */}
        {onViewAll && !isEmpty && !bodyTable && (
          <div className={cn('flex justify-center', footClass)}>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onViewAll(); }}
              className="text-xs text-muted-foreground hover:text-foreground inline-flex min-h-[44px] items-center gap-1 transition-colors sm:min-h-0"
            >
              {t('detail.viewAll')}
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        )}
      </CardContent>}
      {trailingDialogs}
    </Card>
  );
};
