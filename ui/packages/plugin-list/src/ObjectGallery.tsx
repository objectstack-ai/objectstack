/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useState, useEffect, useCallback, useMemo, useContext } from 'react';
import { useDataScope, SchemaRendererContext, useNavigationOverlay, useSafeFieldLabel, useSettledSchema, useDataInvalidation, useFilterScope, useResolvedFilter, usePredicateScope, useRelatedRecordActions, RelatedRecordActionsProvider, type RowRecordLinkOf } from '@object-ui/react';
import { ComponentRegistry, buildExpandFields, compareByOptionOrder, getSortValue, optionRanksOf, singleChoiceOptions, getRecordDisplayName, groupingLevelEmptyLabel, groupingLevelLabel, referencedRecordTitle, resolveNameField, isEmptyValue, nullLabelOf, isExpandableFieldType, isDeadlineSettled, resolveAffordance, readWithheldFieldNames, withoutWithheldFilterFields, withheldNamesLeftOut, NO_WITHHELD_NAMES_LEFT_OUT, viewBindingFieldRefs, declaresQuantityUnit, declaresUnitCode, withObjectUnitCode, type SchemaLike } from '@object-ui/core';
import { Button, cn, Card, CardContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, NavigationOverlay, WithheldFieldsNotice } from '@object-ui/components';
import { usePermissions } from '@object-ui/permissions';
import type { DataSource, GalleryConfig, ObjectGallerySchema, QueryParams } from '@object-ui/types';
import { ChevronRight, ChevronDown, MoreVertical, PanelRightOpen } from 'lucide-react';
import { ReferenceReads, getCellRenderer, resolveCellRendererType, resolveFormulaValueType, readFileValues, type CellRendererProps } from '@object-ui/fields';
import { useDisplayLocale } from '@object-ui/i18n';
import { RecordDetailPanel } from '@object-ui/plugin-detail';
import { ListEmptyState, hasDeclaredFilter, filterNamesCurrentUser } from './ListEmptyState';
import { useListViewTranslation } from './ListView';

export interface ObjectGalleryProps {
    /**
     * The `object-gallery` node — anchored to the exported schema type
     * (objectui#6576). Every `BaseSchema` member is writable, `bind` and
     * `className` included; the widget's own keys are declared there.
     */
    schema: ObjectGallerySchema;
    data?: Record<string, unknown>[];
    /**
     * The host's adapter. Declared as the published `DataSource` contract
     * (objectui#7912) — this used to be a hand-rolled `{ find(name, query:
     * unknown): Promise<unknown> }` stand-in, which is a second, weaker
     * spelling of a type this repo already publishes: it accepted any object
     * with a `find`, and it erased `find`'s real parameter and return types at
     * every call below.
     */
    dataSource?: DataSource;
    /** The other arm of the same `??` that feeds the hook — see `onRowClick` below (objectui#9357). */
    onCardClick?: (record: Record<string, unknown>, event?: any) => void;
    /**
     * Callback when a row/item is clicked (overrides NavigationConfig).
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
     */
    onRowClick?: (record: Record<string, unknown>, event?: any) => void;
    /**
     * Whether a click on a card opens anything, as the host that owns the
     * click (`onRowClick`) knows it — the grid's `rowOpensRecord`, handed down
     * by `ListView` (objectstack#33548). `false` ⇒ the cards draw no pointer and
     * no hover lift; the click still reaches `onRowClick`, so whatever else the
     * host routes through it is untouched, and links inside a card stay links.
     * Absent (or `true`) ⇒ every card is drawn as before.
     *
     * A RUNTIME prop, never authored metadata: the host resolves it, and no
     * node key reaches it.
     */
    rowOpensRecord?: boolean;
    /**
     * The record each card leads to instead of its own (objectstack#46178): a
     * related list whose entry carries `recordLink`. A card it answers for is
     * titled by that record and opens it; a card it answers `null` for is
     * titled by its own record's name and opens that one. Either way the card
     * does not repeat the title below it.
     *
     * A RUNTIME prop, never authored metadata: the host resolves it, and no
     * node key reaches it.
     */
    rowRecordLink?: RowRecordLinkOf;
}

/**
 * Whether a middle click landed on a link or a control the card holds (or on a
 * surface it portals out): that one answers for itself, the card does not.
 */
function onOwnControl(e: React.MouseEvent): boolean {
    const target = e.target as Element;
    return !e.currentTarget.contains(target)
        || !!target.closest('a, button, input, select, textarea, label, video, audio, [role="button"], [role="link"], [contenteditable="true"]');
}

const GRID_CLASSES: Record<NonNullable<GalleryConfig['cardSize']>, string> = {
    small: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
    medium: 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4',
    large: 'grid-cols-1 sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-3',
};

const ASPECT_CLASSES: Record<NonNullable<GalleryConfig['cardSize']>, string> = {
    small: 'aspect-square',
    medium: 'aspect-[4/3]',
    large: 'aspect-[16/10]',
};

/**
 * Cell renderer types that produce bare values with no inherent visual
 * context. A card row rendered with one of these renderers is just a
 * number / string with no decoration — without a label prefix, the user
 * has no way to tell whether `5,000,000` is revenue, headcount, or
 * pipeline value. Self-describing renderers (badges, icons on links/
 * phone/email, dates, attachments) are excluded so the card layout
 * stays compact for those types.
 */
const LOW_SEMANTIC_RENDERER_TYPES: ReadonlySet<string> = new Set([
    'number',
    'currency',
    'percent',
    'integer',
    'decimal',
]);

/**
 * Renderer types drawn by the formula cell, whose result face is not the
 * renderer type but the value type `resolveFormulaValueType` answers — the
 * two types `@object-ui/fields` registers `FormulaCellRenderer` under.
 */
const FORMULA_FACED_RENDERER_TYPES: ReadonlySet<string> = new Set(['formula', 'summary']);

/**
 * Deterministic palette for placeholder card covers (no-image fallback).
 * Index is derived from a tiny title hash so each record gets a stable —
 * but visually varied — soft gradient backdrop. Mirrors the home-page
 * AppCard accent treatment for cross-screen consistency.
 */
const PLACEHOLDER_GRADIENTS: ReadonlyArray<{ bg: string; ring: string; text: string }> = [
    { bg: 'from-indigo-500/15 via-indigo-500/5 to-purple-500/10', ring: 'ring-indigo-500/15', text: 'text-indigo-600/70 dark:text-indigo-300/70' },
    { bg: 'from-sky-500/15 via-sky-500/5 to-cyan-500/10',          ring: 'ring-sky-500/15',    text: 'text-sky-600/70 dark:text-sky-300/70' },
    { bg: 'from-emerald-500/15 via-emerald-500/5 to-teal-500/10',  ring: 'ring-emerald-500/15',text: 'text-emerald-600/70 dark:text-emerald-300/70' },
    { bg: 'from-amber-500/15 via-amber-500/5 to-orange-500/10',    ring: 'ring-amber-500/15',  text: 'text-amber-600/70 dark:text-amber-300/70' },
    { bg: 'from-rose-500/15 via-rose-500/5 to-pink-500/10',        ring: 'ring-rose-500/15',   text: 'text-rose-600/70 dark:text-rose-300/70' },
    { bg: 'from-violet-500/15 via-violet-500/5 to-fuchsia-500/10', ring: 'ring-violet-500/15', text: 'text-violet-600/70 dark:text-violet-300/70' },
];

function pickPlaceholderGradient(seed: string): typeof PLACEHOLDER_GRADIENTS[number] {
    // djb2-ish lightweight hash — stable across renders, no PRNG.
    let h = 5381;
    for (let i = 0; i < seed.length; i++) h = ((h << 5) + h) + seed.charCodeAt(i);
    return PLACEHOLDER_GRADIENTS[Math.abs(h) % PLACEHOLDER_GRADIENTS.length];
}

/**
 * Card cover art with graceful degradation.
 *
 *  - `contain` covers (icons / logos) are centred at a capped size on a soft
 *    tinted backdrop so cards read as polished "app tiles" instead of a giant
 *    glyph stretched edge-to-edge.
 *  - `cover` covers (photos) fill the tile.
 *  - When there is no cover value — or the cover URL fails to load (404, dead
 *    CDN) — we fall back to the deterministic letter-avatar placeholder rather
 *    than leaving a broken `<img>` (alt text on a blank box).
 */
const GalleryCover: React.FC<{
    imageUrl?: string;
    title: string;
    coverFit: 'cover' | 'contain';
    aspectClass: string;
    placeholder: typeof PLACEHOLDER_GRADIENTS[number];
    hidden: boolean;
}> = ({ imageUrl, title, coverFit, aspectClass, placeholder, hidden }) => {
    const [errored, setErrored] = useState(false);
    const showImage = !!imageUrl && !errored;

    return (
        <div className={cn('w-full overflow-hidden relative', aspectClass)} hidden={hidden}>
            {showImage ? (
                coverFit === 'contain' ? (
                    <div className={cn('flex h-full w-full items-center justify-center bg-gradient-to-br', placeholder.bg)}>
                        <img
                            src={imageUrl}
                            alt={title}
                            loading="lazy"
                            onError={() => setErrored(true)}
                            className="h-1/2 w-1/2 max-h-24 max-w-24 object-contain transition-transform duration-300 ease-out group-hover:scale-[1.08]"
                        />
                    </div>
                ) : (
                    <img
                        src={imageUrl}
                        alt={title}
                        loading="lazy"
                        onError={() => setErrored(true)}
                        className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
                    />
                )
            ) : (
                <div
                    className={cn(
                        'flex h-full w-full items-center justify-center bg-gradient-to-br ring-1 ring-inset',
                        placeholder.bg,
                        placeholder.ring,
                    )}
                >
                    <span className={cn('text-5xl font-semibold tracking-tight opacity-90', placeholder.text)}>
                        {title[0]?.toUpperCase()}
                    </span>
                </div>
            )}
        </div>
    );
};

/**
 * Small rounded icon tile used in the compact "app card" layout (icon-style
 * galleries, coverFit:'contain'). Renders the cover image at icon scale on a
 * soft tinted backdrop; falls back to the letter avatar on missing/broken art.
 */
const GalleryIconTile: React.FC<{
    imageUrl?: string;
    title: string;
    placeholder: typeof PLACEHOLDER_GRADIENTS[number];
}> = ({ imageUrl, title, placeholder }) => {
    const [errored, setErrored] = useState(false);
    const showImage = !!imageUrl && !errored;
    return (
        <div
            className={cn(
                'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset',
                placeholder.bg,
                placeholder.ring,
            )}
        >
            {showImage ? (
                <img
                    src={imageUrl}
                    alt={title}
                    loading="lazy"
                    onError={() => setErrored(true)}
                    className="h-6 w-6 object-contain transition-transform duration-300 ease-out group-hover:scale-110"
                />
            ) : (
                <span className={cn('text-base font-medium', placeholder.text)}>
                    {title[0]?.toUpperCase()}
                </span>
            )}
        </div>
    );
};

/**
 * The cover image URL for one record, whatever shape its file value arrived in.
 *
 * ADR-0104 D3 wave 2 made the **stored** value of a `file`/`image`/`avatar`/
 * `video`/`audio` field an opaque `sys_file` id, which the read path expands
 * in place into `{ id, name, size, mimeType, url }`. So a spec-correct cover
 * reaches this component as an **object**, and the old `item[coverField] as
 * string` read resolved to no usable URL for every conforming record: the only
 * values that ever rendered a cover were the inline `data:` URIs and external
 * links ADR-0104 retired (objectui#3317).
 *
 * Shape handling is delegated to `readFileValues` — the platform's single
 * arbiter of file value shapes (`@object-ui/fields`, `widgets/file-value`) —
 * rather than re-derived here, so the gallery cover, the `image` cell renderer
 * and the edit-form widgets can never disagree about what a value means. It
 * accepts the expanded object, a legacy bare URL string (still valid during the
 * dual-mode window), and a still-bare `sys_file` id, which it resolves to the
 * stable `/files/:id` download endpoint rather than dropping — a bare reference
 * is what the read path leaves behind when it did not expand, and that endpoint
 * is directly usable as an `<img src>`. A value carrying no resolvable URL at
 * all yields `undefined`, which collapses the cover area instead of emitting a
 * broken `<img src>`.
 *
 * A `multiple` file field arrives as an array; its first entry is the cover.
 */
const resolveCoverUrl = (
    item: Record<string, unknown> | undefined,
    coverField: string,
): string | undefined => {
    const raw = item?.[coverField];
    // THE FLOOR by name (objectui#8496), no extension: a cover field holding
    // `[]` has no first entry either, so the four members are one answer here.
    if (isEmptyValue(raw)) return undefined;
    return readFileValues(raw)[0]?.url;
};

export const ObjectGallery: React.FC<ObjectGalleryProps> = (props) => {
    const { schema } = props;
    const context = useContext(SchemaRendererContext);
    const dataSource = props.dataSource || context?.dataSource;
    const boundData = useDataScope(schema.bind);

    const [fetchedData, setFetchedData] = useState<Record<string, unknown>[]>([]);
    const [loading, setLoading] = useState(false);

    /**
     * The object definition, and whether the read for THIS object has SETTLED —
     * one piece of state, through the shared hook (objectui#7903).
     *
     * `ObjectGallery` sat outside the set objectui#6482 converged
     * (`ObjectKanban`, `ObjectView`, `ObjectCalendar`, `ObjectTree`; `ObjectGantt`
     * at objectui#7225 ask 2, `ObjectTimeline` at objectui#7895) and nothing
     * marked it a deliberate exclusion. It still held the definition in a local
     * `useState` fed by its own metadata effect, with `objectDef` listed in the
     * record-fetch effect's dependency array below — so every object-bound
     * gallery load issued the record query TWICE: once before the definition
     * landed, with `buildExpandFields` seeing no fields and therefore carrying
     * no `$expand` at all, and once after.
     *
     * Measured on THIS component before the change (objectui#6482's per-component
     * standard — the cost differs by component), instrumented renderer, one mount
     * per hold, `getObjectSchema` held 0/1/2/3/4/5/6/7/8/9/10/15/25/50/100 ms,
     * with `ObjectCalendar` as a positive control in the same run: 2 `find` calls
     * with expand sets `[null, ['owner']]` at EVERY hold, the issue order always
     * `schema:issued, find(unexpanded), schema:settled, find(expanded)`, two
     * distinct painted states (raw foreign-key ids, then the expanded rows), 3
     * late writes into the card grid after the first paint, and a first paint
     * FLAT at 3-8 ms across the whole 0->100 ms sweep. The control read 1 `find`
     * carrying `['owner']`, one painted state, and a first paint that TRACKS the
     * hold (33-69 ms at 0-15 ms, 77 ms at +50, 161 ms at +100).
     *
     * ⚠️ This component's visible cost is a TWO-step paint, not the three-step
     * one `ObjectCalendar` (objectui#6453) and `ObjectTimeline` (objectui#7895)
     * each measured. Those two make `loading` an unconditional early return, so
     * the re-run's `setLoading(true)` drops them back to their placeholder
     * between the two paints. Here the early return is `loading && !items.length`
     * — once the first (raw) rows are in state the skeleton cannot come back —
     * so the user sees raw foreign-key ids replaced in place by the expanded
     * rows. Measured, not inherited: `skelAfter=false` at every hold.
     *
     * ⚠️ The gate below is only safe because this resolution SETTLES ON EVERY
     * EXIT (objectui#7232) — no source, no `getObjectSchema`, no object name, and
     * a read that threw alike. The hand-written effect it replaces returned
     * WITHOUT settling on all four, which cost nothing while nothing waited on it
     * and would hold a gated query open forever.
     *
     * ⛔ `dataSource` is passed unconditionally, NOT `hasInlineData ? undefined :
     * dataSource` the way `ObjectCalendar` and `ObjectGantt` pass it — the same
     * departure `ObjectTimeline` made, and it applies here for a stronger reason.
     * Those two read metadata only to expand a record query, so an inline data
     * set has nothing to wait for. This component reads the definition on EVERY
     * path, query or not: `buildEnrichedField` above reads `objectDef.fields` for
     * each visible field's type, options, currency, precision, scale and
     * reference target, and `getRecordDisplayName(objectDef, item)` below resolves each
     * card's title under ADR-0079. Disabling the read for authored `data` /
     * `bind` items would strip cell semantics and card titles off exactly the
     * paths that issue no query — a second, unasked-for change riding on a
     * fetch-sequencing fix.
     *
     * The key is `schema.objectName` — the object the record query itself names
     * (`dataSource.find(schema.objectName, …)` below) and the one the replaced
     * effect read. ⛔ Not `resolveRecordSourceObjectName`, the same departure
     * `ObjectTimeline` made, and again for a stronger reason: that reader's
     * second rung is a resolved `data` BLOCK (`dataConfig.provider === 'object'`),
     * and `ObjectGallerySchema['data']` is typed `Record<string, unknown>[]` — a
     * bare inline record array, not a provider config. This component calls
     * `getDataConfig` nowhere, so there is no second name to read; the ladder
     * would degenerate to `schema.objectName` with extra spelling. Gating on a
     * key the query does not use is exactly the stale-key mismatch
     * `useSettledSchema`'s render-time comparison exists to make unrepresentable.
     */
    const { ready: objectDefReady, def: settledDef } = useSettledSchema<any>(
        schema.objectName ?? '',
        // No cast: `useSettledSchema` declares `DataSource<any> | null |
        // undefined` and, since objectui#7912, that is exactly what the seam
        // hands over.
        dataSource,
    );
    // Until it settles, the definition the data source already holds, so rows a
    // list hands down are drawn by it from the first frame: without it a card
    // drew a lookup's stored id as plain text for that frame (objectstack#46374).
    // The record query waits for the settled one.
    const heldDef = useMemo<any>(
        () => (schema.objectName ? dataSource?.peekObjectSchema?.(schema.objectName) : undefined) ?? null,
        [dataSource, schema.objectName],
    );
    const objectDef = objectDefReady ? settledDef : heldDef;

    // Permissions context, read here rather than inside the fetch effect below:
    // an effect's DEPENDENCY ARRAY is evaluated during render, so `perms` has
    // to be a binding that already exists by the time this component's render
    // reaches that effect (objectui#7429, same structural note PR #7229 /
    // PR #7428 recorded for `ListView`'s memo and `ObjectCalendar`'s effect).
    const perms = usePermissions();

    // --- NavigationConfig support ---
    const navigation = useNavigationOverlay({
        navigation: schema.navigation,
        objectName: schema.objectName,
        onRowClick: props.onRowClick ?? props.onCardClick,
    });
    // The host's record address: what a card's title links to and what a click
    // for a new tab opens. A host that publishes none leaves both to its click.
    const recordHost = useRelatedRecordActions();

    // Resolve GalleryConfig with backwards-compatible fallbacks
    const gallery = schema.gallery;
    const coverField = gallery?.coverField ?? schema.imageField ?? 'image';
    const coverFit = gallery?.coverFit ?? 'cover';
    const cardSize = gallery?.cardSize ?? 'medium';
    // ADR-0079: honour an author-chosen title field, but DON'T fall back to the
    // literal `'name'`. When unset, each card's title is resolved via the
    // unified `getRecordDisplayName` (titleFormat → object.displayNameField →
    // type-aware derivation → `Record #<id>`), so a gallery over an object whose
    // name lives in e.g. `activity_name` shows the real name, not "Untitled".
    const titleField = gallery?.titleField ?? schema.titleField;
    const visibleFields = gallery?.visibleFields;

    // i18n: translate select-field option labels in card cells
    const { fieldLabel, fieldOptionLabel } = useSafeFieldLabel();
    // The empty state's `list.*` copy and the locale it resolves against
    // (objectui#12217): the same translation hook `ListView` draws it with.
    const { t } = useListViewTranslation();
    const displayLocale = useDisplayLocale();

    // Build an enriched FieldMetadata for a given field name so the shared
    // cell renderer pipeline (used by Detail/Grid/Related) receives the
    // same context: type, options, currency, precision, scale, reference
    // target, etc. This is what keeps card output visually aligned with the
    // record detail page.
    // The host predicate scope a card's declared deadline is judged in
    // (objectui#11815).
    const predicateScope = usePredicateScope();
    const buildEnrichedField = useCallback((fieldName: string) => {
      const def = withObjectUnitCode(objectDef?.fields?.[fieldName], fieldName, objectDef?.fields);
      const enriched: Record<string, any> = { name: fieldName };
      if (def) {
        if (def.type) enriched.type = def.type;
        if (def.label) enriched.label = def.label;
        if (def.options) enriched.options = def.options;
        if (def.currency) enriched.currency = def.currency;
        // The spec's one declaration of which currency an amount is in — a
        // currency field's, a `returnType: 'currency'` formula's, and the ONLY
        // thing that makes a roll-up (`summary`) money. Plus the formula's
        // declared result type, which picks its face in the formula cell.
        // Without the pair a money formula read `12,000` on a card beside the
        // related-list table's `12,000.00` (objectstack#37008); same presence
        // tests as the RelatedList builder.
        if (def.currencyConfig) enriched.currencyConfig = def.currencyConfig;
        if (def.returnType) enriched.returnType = def.returnType;
        // The author's word for a `null` value, drawn by the cell (objectstack#46047).
        if (def.nullLabel) enriched.nullLabel = def.nullLabel;
        // A quantity's unit, or the unit code field's own declaration
        // (ADR-0158). Without it a card read `H87` where the table reads the
        // unit's name.
        if (def.unitConfig) enriched.unitConfig = def.unitConfig;
        // The list a text value is taken from: a country code reads as its name.
        if (def.valueDomain) enriched.valueDomain = def.valueDomain;
        if (def.precision !== undefined) enriched.precision = def.precision;
        // `scale` is the member the number and percent cell renderers pad
        // decimals to (`precision` is the TOTAL digit count, never read for
        // decimal places). Without it a gallery card rendered a `scale: 2`
        // percent as `25%` beside a Grid/Detail `25.00%` (objectui#9575).
        // Same presence test the ObjectGrid and RelatedList builders use.
        if (def.scale !== undefined) enriched.scale = def.scale;
        // The author's digit-grouping hint rides beside `scale`, whose scale-0
        // heuristic it overrides in the number cell (objectui#11026).
        if (def.useGrouping !== undefined) enriched.useGrouping = def.useGrouping;
        // A percent field's read-only face: `plain` drops the percent cell's
        // progress bar on a card as in the grid (objectstack#28255).
        if (def.percentDisplay !== undefined) enriched.percentDisplay = def.percentDisplay;
        // A percent field's declared `max` is its STORAGE statement: the percent
        // cell reads it through the spec's `percentScaleOf` (a fraction unless
        // `max` is above 1) instead of guessing from the value. Dropped here, a
        // whole-stored `50` (`max: 100`) would read `5000%` on a card beside
        // `50%` in the grid (objectui#11475). Same presence test as `scale`.
        if (def.max !== undefined) enriched.max = def.max;
        if (def.format) enriched.format = def.format;
        // The field's deadline declaration (objectui#11815): the date cells
        // paint overdue from `dueLike` alone, so without it a card's declared
        // deadline never reads overdue.
        if (def.dueLike !== undefined) enriched.dueLike = def.dueLike;
        // objectui#6837 half 2 — maintainer 2026-08-31: protocol normalization
        // belongs on the SERVER, the front end just executes the protocol.
        // `reference` is the only target spelling `@objectstack/spec`'s
        // `FieldSchema` declares; it refuses `reference_to` by name with its own
        // "did you mean -> `reference`?" rename. objectstack#13847 rewrites
        // stored `reference_to` on the serve path and in `os migrate meta`. A
        // legacy-only def is canonicalised ONCE at the ingestion choke point
        // (`normalizeSchemaReferenceKeys`, which warns in dev) — never here.
        const refTarget = (def as any).reference;
        // The cell reads `reference` alone (objectui#11070 round 4).
        if (refTarget) enriched.reference = refTarget;
        if ((def as any).reference_field) enriched.reference_field = (def as any).reference_field;
      }
      // Route the field label through the i18n dictionary so the auto-
      // prepended labels on number/currency cards show up translated.
      if (schema.objectName) {
        const fallback = String(enriched.label ?? fieldName);
        enriched.label = fieldLabel(schema.objectName, fieldName, fallback);
      }
      // Translate select option labels via i18n, falling back to raw labels.
      if (schema.objectName && Array.isArray(enriched.options)) {
        enriched.options = enriched.options.map((opt: any) => {
          const value = String(opt?.value ?? opt);
          const fallback = String(opt?.label ?? value);
          return { ...opt, value, label: fieldOptionLabel(schema.objectName!, fieldName, value, fallback) };
        });
      }
      return enriched;
    }, [objectDef, schema.objectName, fieldLabel, fieldOptionLabel]);

    // objectui#10623 — the data-invalidation bus (`notifyDataChanged` from
    // `@object-ui/react`), read the objectui#10494 way: the nonce moves when a
    // write to the object this gallery QUERIES is declared, and the fetch
    // effect below names it, so the cards are re-read in place. The grid stays
    // mounted through the re-read (the placeholder below is drawn only while
    // there are no items yet), so collapsed groups and scroll survive.
    // Subscribed only when the gallery fetches for itself: host `data`,
    // authored `schema.data` and bound rows are not this effect's query.
    const fetchesForItself = !!schema.objectName && !boundData && !schema.data && !props.data;
    const invalidationNonce = useDataInvalidation(fetchesForItself ? schema.objectName : undefined);

    // objectui#10666 — the node's own `filter`, with every placeholder
    // (`{current_user_id}`, `{current_org_id}`, the date macros) resolved ONCE
    // through `@object-ui/core`'s shared `resolveFilterPlaceholders`, against
    // the session scope the host provides, and HELD by structure (see
    // `useResolvedFilter` in `@object-ui/react`, the hold `ListView` has used
    // since objectui#10607). A directly authored gallery sent the literal token
    // before; a gallery rendered as a `list-view` child was already handed a
    // resolved filter, and resolving it again changes nothing. The query and
    // the fetch effect's dependency list below read THIS, never the raw
    // `schema.filter`, so the effect does not re-run on every render.
    const filterScope = useFilterScope();
    const authoredFilter = useResolvedFilter(schema.filter, filterScope);
    // objectstack#40991 — the withheld names this gallery's own read leaves
    // out of its filter, drawn as the list view's notice line. A gallery whose
    // cards come from a host draws none: the host prunes its own request and
    // says so itself.
    const withheldLeftOut = useMemo(
        () => (fetchesForItself
            ? withheldNamesLeftOut(readWithheldFieldNames(objectDef), {
                filter: authoredFilter,
                // objectstack#41020 — and its own bindings (a withheld cover
                // draws no image), the `gallery` block and the flat pair it
                // falls back to, as the list view names them.
                refs: [...viewBindingFieldRefs(schema.gallery), schema.imageField, schema.titleField],
            })
            : NO_WITHHELD_NAMES_LEFT_OUT),
        [fetchesForItself, objectDef, authoredFilter, schema.gallery, schema.imageField, schema.titleField],
    );

    useEffect(() => {
        let isMounted = true;

        if (props.data && Array.isArray(props.data)) {
            setFetchedData(props.data);
            return;
        }

        const fetchData = async () => {
            if (!dataSource || typeof dataSource.find !== 'function' || !schema.objectName) return;
            if (isMounted) setLoading(true);
            try {
                // Auto-inject $expand for lookup/master_detail fields.
                //
                // [objectui#7429] FIELD-LEVEL SECURITY ON `$expand` — the same
                // gate objectui#7215 / PR #7229 put on the two projection sites
                // in its scope, and objectui#7230 / PR #7428 applied unchanged
                // at four more; `ListView.tsx` in this same package already
                // carries it. `$select` on a denied lookup asks the server for
                // a bare foreign key; `$expand` asks it to RESOLVE the relation
                // and return the related record, the larger of the two
                // requests.
                //
                // THIS SITE PASSES NO COLUMN LIST, which makes it the sharp
                // one: `buildExpandFields` reads an absent column list as "no
                // column restriction" and falls back to EVERY declared
                // relation on the object, denied ones included. A standalone
                // gallery therefore asks for the maximum possible set by
                // default, not by configuration.
                //
                // Graded as objectui#7215 graded it, by measurement rather
                // than assumption: against ObjectStack this is
                // defence-in-depth, because `plugin-security`'s
                // `FieldMasker.maskRecord` does `delete result[field]` on
                // every unreadable key and objectql's expand path writes the
                // resolved record back under THAT SAME KEY, so one statement
                // removes the expanded object and the bare id alike; the
                // expansion sub-read itself takes the referenced object's full
                // CRUD + RLS + FLS treatment (objectstack#7626). It is
                // load-bearing for a backend that does not strip.
                //
                // THE GATE IS ON THE HELPER'S OUTPUT, and on this site the
                // alternative is not merely unsound but unreachable: the call
                // passes `undefined`, so there is no input to gate. Gating the
                // output also gives the required ordering structurally:
                // `buildExpandFields` returns a subset of the object's
                // DECLARED reference-bearing fields, so every name judged here
                // is declared by construction and the "`checkField` answers
                // false for an undeclared key" trap cannot be reached. Pinned
                // in `__tests__/ObjectGallery.expandFls-7429.test.tsx`.
                //
                // Deferral matches every other gate on this path: an
                // unanswered policy filters nothing, and `perms` is in this
                // effect's dependency list, so the expansion is rebuilt the
                // moment the answer arrives.
                const expandable = buildExpandFields(objectDef?.fields);
                const expand = !perms?.isLoaded
                  ? expandable
                  : expandable.filter((f) => perms.checkField(schema.objectName as string, f, 'read'));
                const results = await dataSource.find(schema.objectName, {
                    // `ObjectGallerySchema.filter` is declared `unknown` — the
                    // one view schema in `@object-ui/types` whose `filter` is
                    // not `any[]` — and its docblock says it is "forwarded
                    // verbatim as `$filter`". Typing the adapter above makes
                    // `find`'s parameter real, so the verbatim forward has to
                    // name the parameter's own type instead of riding on
                    // `unknown`. Asserted, not coerced. The value is the
                    // node's filter with its placeholders resolved
                    // (objectui#10666); a filter that carries none reaches
                    // the query structurally unchanged.
                    //
                    // objectstack#34989 — less its comparisons on a field a
                    // disabled package withholds: the data door refuses the
                    // name (`400 INVALID_FIELD`) and with it the gallery.
                    $filter: withoutWithheldFilterFields(authoredFilter, readWithheldFieldNames(objectDef)) as QueryParams['$filter'],
                    ...(expand.length > 0 ? { $expand: expand } : {}),
                });

                // `find` now DECLARES `QueryResult<any>`, whose only required
                // member is `data` (objectui#7912 typed the adapter). This
                // block predates that declaration and sniffs three envelopes:
                // a bare array, `{ records }`, and the declared `{ data }`.
                //
                // Every branch is kept and every runtime path is unchanged. The
                // declared value is widened ONCE, here, so the existing checks
                // keep doing their own narrowing instead of being deleted on
                // the strength of a declaration: whether any adapter really
                // answers with the two UNDECLARED envelopes is a question about
                // the adapters, and answering it is not this card's business.
                const envelope: unknown = results;
                let data: Record<string, unknown>[] = [];
                if (Array.isArray(envelope)) {
                    data = envelope;
                } else if (envelope && typeof envelope === 'object') {
                    const r = envelope as Record<string, unknown>;
                    if (Array.isArray(r.records)) {
                        data = r.records as Record<string, unknown>[];
                    } else if (Array.isArray(r.data)) {
                        data = r.data as Record<string, unknown>[];
                    }
                }

                if (isMounted) {
                    setFetchedData(data);
                }
            } catch (e) {
                console.error('[ObjectGallery] Fetch error:', e);
            } finally {
                if (isMounted) setLoading(false);
            }
        };

        if (fetchesForItself) {
            // ⭐ objectui#7903 — the object definition GATES this query; it does
            // not refine it afterwards. `objectDef` stays in the dependency list
            // below and the two are ONE mechanism, not two: the dependency is
            // what makes this effect re-run when the definition lands, and this
            // branch is what stops the first run from spending a query before it
            // has. Removing either half alone restores the double fetch.
            //
            // Scoped to the branch that actually issues the query. The authored
            // (`props.data` / `schema.data`) and bound (`bind`) paths never query,
            // so gating them would hold nothing useful — and this component still
            // reads the definition on those paths (cell semantics and ADR-0079
            // card titles), which is why the resolution above is not disabled for
            // them.
            if (!objectDefReady) {
                // ⚠️ Hold the placeholder across the gate window. `loading` starts
                // `false` here and was only ever flipped inside `fetchData`, so a
                // bare `return` would leave the gallery showing its empty state
                // — a FALSE one — for the whole metadata read,
                // where before the gate it showed the loading placeholder. The
                // two siblings get this for free from their own initial state
                // (`ObjectCalendar` starts `loading` at `true`; `ObjectTimeline`
                // computes the same thing in a lazy initializer); this component
                // does not, so the same guarantee is stated here, in the one
                // branch that knows a query is coming.
                if (isMounted) setLoading(true);
                return;
            }
            fetchData();
        }
        return () => { isMounted = false; };
    }, [schema.objectName, dataSource, boundData, schema.data, authoredFilter, props.data, objectDefReady, objectDef, perms, fetchesForItself, invalidationNonce]);

    const items: Record<string, unknown>[] = props.data || boundData || schema.data || fetchedData || [];

    // Hide the placeholder cover area when no item actually has an image.
    // Without this, gallery cards on data sets that have no `coverField` (or
    // an explicit one but no populated values) render with a giant empty
    // letter-placeholder block that dwarfs the actual content. By collapsing
    // it when there's nothing to show, the cards become information-dense.
    // Resolved through the very same `resolveCoverUrl` each card renders with:
    // when this predicate and the per-card read disagree about what counts as a
    // cover, the area collapses for values that would have rendered fine (the
    // objectui#3317 failure — a string-only test against an expanded object).
    const hasAnyCover = useMemo(
        () => items.some((it) => !!resolveCoverUrl(it, coverField)),
        [items, coverField],
    );
    // Show the cover area only when at least one record has a non-empty
    // cover image value. Previously, having `coverField` configured was
    // enough to force the cover area on — which produced giant letter-
    // placeholder blocks (200×200 gradients with a single character) on
    // datasets like Contacts where the field is declared but unpopulated.
    // The configured-but-empty state now matches the unconfigured state:
    // collapse to a compact card with just the title + visible fields.
    const showCoverArea = hasAnyCover;

    // --- Grouping support ---
    const groupingFields = schema.grouping?.fields;
    const isGrouped = !!(groupingFields && groupingFields.length > 0);

    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

    // Initialize collapsed state from grouping config
    const defaultCollapsed = useMemo(() => {
        if (!groupingFields) return false;
        return groupingFields.some((f) => f.collapsed);
    }, [groupingFields]);

    const toggleGroup = useCallback((key: string) => {
        setCollapsedGroups((prev) => ({
            ...prev,
            [key]: prev[key] !== undefined ? !prev[key] : !defaultCollapsed,
        }));
    }, [defaultCollapsed]);

    // [#40807] The objects the grouping's reference fields point at, read so a
    // lookup group is named by its target's declared `nameField`, as the kanban
    // swimlanes and the server-grouped grid name theirs. Keyed on the names
    // (`ui/AGENTS.md` #10); a target in flight or unreadable is absent, and its
    // groups are named by the record alone meanwhile.
    const groupTargetsKey = JSON.stringify(
        [...new Set((groupingFields ?? []).flatMap((f) => {
            const def = objectDef?.fields?.[f.field];
            return isExpandableFieldType(def) && typeof def?.reference === 'string' && def.reference ? [def.reference as string] : [];
        }))].sort(),
    );
    const [groupTargetDefs, setGroupTargetDefs] = useState<{ key: string; defs: Record<string, unknown> } | null>(null);
    useEffect(() => {
        const names = JSON.parse(groupTargetsKey) as string[];
        if (!names.length || !dataSource || typeof dataSource.getObjectSchema !== 'function') return;
        let cancelled = false;
        void Promise.all(names.map((name) => Promise.resolve(dataSource.getObjectSchema!(name)).then((d) => [name, d] as const, () => [name, undefined] as const)))
            .then((answers) => {
                if (cancelled) return;
                const defs: Record<string, unknown> = {};
                for (const [name, d] of answers) if (d && typeof d === 'object') defs[name] = d;
                setGroupTargetDefs({ key: groupTargetsKey, defs });
            });
        return () => { cancelled = true; };
    }, [dataSource, groupTargetsKey]);
    const heldTargetDefs = groupTargetDefs?.key === groupTargetsKey ? groupTargetDefs.defs : undefined;
    // [#45140] The words the grid's group heading draws a yes/no value with. They
    // are `grid.*` and not `common.*`: the two pairs differ in Korean.
    const yesWord = t('grid.yes', { defaultValue: 'Yes' });
    const noWord = t('grid.no', { defaultValue: 'No' });

    const groupedItems = useMemo(() => {
        if (!isGrouped || !groupingFields) return [];
        const map = new Map<string, { keys: string[]; labels: string[]; segments: React.ReactNode[]; items: Record<string, unknown>[] }>();
        const keyOrder: string[] = [];
        // [#38794, #40807] Only a reference field's cell is a referenced record:
        // keyed by its id and named by the target's `displayField` / `nameField`
        // through the shared ladder. A cell with no id is not one.
        const ref = (field: string, val: unknown): { id: string; title?: string } | null => {
            if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
            const def = objectDef?.fields?.[field];
            if (def && !isExpandableFieldType(def)) return null;
            const v = val as Record<string, unknown>;
            const id = v.id ?? v._id;
            if (id === undefined || id === null || id === '') return null;
            const target = typeof def?.reference === 'string' ? heldTargetDefs?.[def.reference] : undefined;
            const displayField = typeof def?.displayField === 'string' && def.displayField ? def.displayField : undefined;
            return { id: String(id), title: referencedRecordTitle(target, v, displayField) };
        };
        // Any other structured cell is a value: grouped by its content and
        // drawn in the header by the field's own cell renderer.
        // The empty section is DRAWN as the level's `nullLabel` where it declares
        // one; it sorts by `(empty)` either way, so naming it moves no section.
        const optionsOf: Record<string, Array<{ value: string; label: string }> | undefined> =
            Object.fromEntries(groupingFields.map((f) => [f.field, buildEnrichedField(f.field).options]));
        // A yes/no value as the grid's group heading reads one: a real boolean,
        // or its text on a boolean field.
        const yesNoWord = (field: string, val: unknown): string | undefined => {
            if (typeof val !== 'boolean' && objectDef?.fields?.[field]?.type !== 'boolean') return undefined;
            if (val === true || val === 'true') return yesWord;
            if (val === false || val === 'false') return noWord;
            return undefined;
        };
        const segment = (level: (typeof groupingFields)[number], val: unknown): { key: string; label: string; node?: React.ReactNode } => {
            const field = level.field;
            const r = ref(field, val);
            if (r) return { key: r.id, label: r.title ?? r.id };
            if (isEmptyValue(val)) return { key: '', label: '(empty)', node: groupingLevelEmptyLabel(level, displayLocale, '(empty)') };
            if (typeof val === 'object') {
                const json = JSON.stringify(val);
                const enriched = buildEnrichedField(field);
                const CellRenderer = getCellRenderer(resolveCellRendererType(enriched) || enriched.type || 'text');
                return { key: json, label: json, node: <CellRenderer value={val} field={enriched as CellRendererProps['field']} /> };
            }
            // [#44918] A choice is DRAWN by its option's label, translated as the
            // card's cell draws it, and a yes/no value by its word (#45140); a code
            // the options do not list stays as it is. Both key and sort by the
            // stored value, so naming it moves no section.
            const code = String(val);
            const option = optionsOf[level.field]?.find((o) => o.value === code);
            return { key: code, label: code, node: option?.label ?? yesNoWord(field, val) };
        };
        for (const item of items) {
            const parts = groupingFields.map((f) => segment(f, item[f.field]));
            const key = parts.map((p) => p.key).join(' / ');
            if (!map.has(key)) {
                map.set(key, {
                    keys: parts.map((p) => p.key),
                    labels: parts.map((p) => p.label),
                    segments: parts.map((p) => p.node ?? p.label),
                    items: [],
                });
                keyOrder.push(key);
            }
            map.get(key)!.items.push(item);
        }
        // [#44921] The sections are placed level by level, each in its own
        // `order`, as the grid's nested groups are. [#43735] A level on a
        // single-choice field follows the order its options are declared, the
        // empty section last. Any other level goes by its label, the empty
        // section first ascending and last descending.
        const ranks = groupingFields.map((f) => optionRanksOf(singleChoiceOptions(objectDef?.fields?.[f.field])));
        // Two groups of one level can compare equal (two records of one name):
        // the one met first goes first, so the sections of each stay together.
        const metAt = groupingFields.map(() => new Map<string, number>());
        for (const key of keyOrder) map.get(key)!.keys.forEach((k, i) => { if (!metAt[i].has(k)) metAt[i].set(k, metAt[i].size); });
        const byLabel = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
        keyOrder.sort((a, b) => {
            const left = map.get(a)!;
            const right = map.get(b)!;
            for (const [i, level] of groupingFields.entries()) {
                const [leftKey, rightKey] = [left.keys[i], right.keys[i]];
                if (leftKey === rightKey) continue;
                const order = level.order ?? 'asc';
                const rank = ranks[i];
                const cmp = rank
                    ? compareByOptionOrder(getSortValue(left.items[0][level.field]), getSortValue(right.items[0][level.field]), rank, order)
                    : (order === 'desc' ? -1 : 1) * (leftKey === '' ? -1 : rightKey === '' ? 1 : byLabel(left.labels[i], right.labels[i]));
                return cmp || metAt[i].get(leftKey)! - metAt[i].get(rightKey)!;
            }
            return 0;
        });
        return keyOrder.map((key) => {
            const entry = map.get(key)!;
            const collapsed = key in collapsedGroups ? collapsedGroups[key] : defaultCollapsed;
            return { key, segments: entry.segments, items: entry.items, collapsed };
        });
    }, [items, groupingFields, isGrouped, collapsedGroups, defaultCollapsed, objectDef, heldTargetDefs, buildEnrichedField, displayLocale, yesWord, noWord]);
    // Each level's own heading, drawn before its value in every section header;
    // `segments` holds one value per level, in this order.
    const groupCaptions = (groupingFields ?? []).map((level) => groupingLevelLabel(level, displayLocale));

    if (loading && !items.length) return <div className="p-4 text-sm text-muted-foreground">{t('list.loading')}</div>;
    // objectui#12217 — the empty state `ListView` draws for a grid, through the
    // one shared component. Under `ListView` this branch is not reached: the
    // view draws it itself, with the view's authored `emptyState` and the
    // toolbar's search and filters. Standalone, the gallery says what it
    // knows: the `object-gallery` node declares no `emptyState`, there is no
    // search box, user filter or add-record control here, and its own
    // `filter` emptied the list only when the gallery issued the query.
    // objectstack#25898 — and it says what the caller may do: a filter naming
    // the signed-in user reads "nothing of yours yet", and a caller known not
    // to hold the create grant (`listNew`, asked once permissions have loaded)
    // is not invited to create the first record.
    if (!items.length) {
        return (
            <>
                <WithheldFieldsNotice fields={withheldLeftOut} />
                <ListEmptyState
                    hasUserQuery={false}
                    hasBaseFilter={fetchesForItself && hasDeclaredFilter(authoredFilter)}
                    baseFilterNamesCurrentUser={fetchesForItself && filterNamesCurrentUser(authoredFilter, filterScope.currentUserId)}
                    mayCreate={perms.isLoaded && schema.objectName
                        ? resolveAffordance('listNew', { objectSchema: objectDef as SchemaLike, objectName: schema.objectName, perms }).allowed
                        : undefined}
                    t={t}
                    displayLocale={displayLocale}
                />
            </>
        );
    }

    // Detail rows (description / tags / badges) shared by both card layouts.
    const renderFields = (item: Record<string, unknown>, titledBy?: string) => {
        if (!visibleFields || visibleFields.length === 0) return null;
        return (
            <div className="mt-1.5 space-y-1">
                {visibleFields.map((field) => {
                    if (field === titledBy) return null;
                    const value = (item as any)[field];
                    // THE FLOOR by name (objectui#8496), no extension: a card
                    // row is OMITTED for a valueless field rather than drawn
                    // with a placeholder, so this asks the floor and nothing
                    // more. ⚠️ `[]` is a MEMBER, and it used to fall through
                    // here: the row survived and the shared renderer painted
                    // the em-dash affordance (objectui#8481) under a label, on
                    // a card that omits every other valueless field. ⛔ Do NOT
                    // trim — `'   '` is deliberately a value on this surface;
                    // only `record:details` and `RelatedList` extend that far.
                    //
                    // objectstack#46047 — a `null` whose field carries a
                    // `nullLabel` is not valueless to the reader: its row stays
                    // and the cell draws the word.
                    const enriched = buildEnrichedField(field);
                    const nullWord = nullLabelOf(value, enriched);
                    if (isEmptyValue(value) && nullWord === undefined) return null;
                    const rendererType = resolveCellRendererType(enriched as any) || enriched.type || 'text';
                    const CellRenderer = getCellRenderer(rendererType);
                    // Auto-prepend a muted label for low-semantic field types
                    // (bare numbers/currency/percent) so a card row isn't an
                    // unlabeled "5,000,000". Types with inherent visual context
                    // (badges, links, dates) stay unlabeled for a clean look.
                    const fieldLabel: string | undefined =
                        (enriched as any)?.label && String((enriched as any).label).trim()
                            ? String((enriched as any).label)
                            : undefined;
                    // A `formula` / `summary` cell draws its result through the
                    // number, currency or percent cell when its result is one
                    // (objectstack#37008), so the label follows the face that
                    // cell picks, asked of the same `resolveFormulaValueType`
                    // it draws by — a money formula read as a bare `12,000`
                    // beside a labelled `Unit price 6,000.00`. A text result
                    // stays unlabeled, as a text field does.
                    const valueFace = FORMULA_FACED_RENDERER_TYPES.has(rendererType)
                        ? resolveFormulaValueType(enriched, value)
                        : rendererType;
                    const showLabel =
                        fieldLabel != null &&
                        // "Unlimited" alone does not say what is unlimited.
                        (nullWord !== undefined || LOW_SEMANTIC_RENDERER_TYPES.has(valueFace));
                    return (
                        <div
                            key={field}
                            className={cn(
                                'text-xs text-muted-foreground truncate [&_*]:!text-xs',
                                showLabel && 'flex items-baseline gap-1.5',
                            )}
                            onClick={(e) => {
                                // Don't navigate when interacting with rich cell
                                // content (email/phone/url links) inside a card.
                                const target = e.target as HTMLElement;
                                if (target.closest('a,button')) e.stopPropagation();
                            }}
                        >
                            {showLabel && (
                                <span className="shrink-0 text-muted-foreground/70 tabular-nums">
                                    {fieldLabel}
                                </span>
                            )}
                            <CellRenderer
                                value={value}
                                field={enriched as any}
                                // A quantity reads its unit code and organization off
                                // the record, and a unit code its organization.
                                {...(declaresQuantityUnit(enriched) ? { dependentValues: item } : {})}
                                deadlineSettled={isDeadlineSettled(objectDef?.fields?.[field], item, { scope: predicateScope, fields: objectDef?.fields })}
                            />
                        </div>
                    );
                })}
            </div>
        );
    };

    /**
     * The heading CONTENT of one card (objectui#12188).
     *
     * A title field of the reference-bearing family (`isExpandableFieldType`,
     * the `@object-ui/core` set: `lookup`, `master_detail`, `tree`, `user`)
     * renders through the cell renderer `renderFields` uses, enriched by the
     * same `buildEnrichedField` — the formatter the grid and this card's own
     * detail rows already draw that value with. Its value is the related
     * RECORD once `$expand`-ed (and a bare id when not), so the plain-text
     * heading used to print `[object Object]` (or the raw id) where the grid
     * printed the person's name. The cell names an embedded record and
     * resolves a bare id by its own fetch; ⛔ no second lookup-to-label path
     * lives here.
     *
     * A unit code field stores a code the same way (ADR-0158): it reads by its
     * unit's name, as its detail row does.
     *
     * Every other title — and a reference field with no value, or no
     * definition to type it — stays the TEXT `title`, byte for byte, so a
     * plain text heading is unchanged.
     */
    const renderTitleContent = (item: Record<string, unknown>, title: string): React.ReactNode => {
        if (titleField == null) return title;
        const value = item[titleField];
        if (isEmptyValue(value)) return title;
        const enriched = buildEnrichedField(titleField);
        if (!isExpandableFieldType(enriched) && !declaresUnitCode(enriched)) return title;
        const CellRenderer = getCellRenderer(resolveCellRendererType(enriched));
        return <CellRenderer value={value} field={enriched as any} {...(declaresUnitCode(enriched) ? { dependentValues: item } : {})} />;
    };

    const renderCard = (item: Record<string, unknown>, i: number) => {
        const id = (item.id ?? item._id ?? i) as string | number;
        // The title TEXT — the heading's tooltip, the cover / icon tile and the
        // placeholder seed all need a string. One call to the unified ADR-0079
        // resolver: its `titleField` option honours the author's field first
        // (an embedded record resolving through its display chain rather than
        // stringifying to `[object Object]`, objectui#12188) and otherwise
        // falls back to the object-level precedence, as before.
        // A list whose rows lead to another record titles each card by the
        // record it opens (`rowRecordLink`), or, where a row leads to itself,
        // by its own name. A row with no name keeps the title of every other
        // list, the view's `titleField`.
        const lead = props.rowRecordLink?.(item) ?? null;
        const named = lead?.label ?? (props.rowRecordLink ? referencedRecordTitle(objectDef, item) : undefined);
        const title = named ?? getRecordDisplayName(objectDef, item, { titleField });
        const titleContent = named !== undefined ? title : renderTitleContent(item, title);
        const titledBy = !props.rowRecordLink ? undefined
            : lead?.field ?? (named !== undefined ? resolveNameField(objectDef) : titleField);
        const imageUrl = resolveCoverUrl(item, coverField);
        const placeholder = pickPlaceholderGradient(String(id) + '|' + title);

        // A card the host says opens nothing looks like nothing to open: no
        // pointer and no hover lift (objectstack#33548).
        const cardOpens = props.rowOpensRecord !== false;
        const clickOpens = !!(props.onRowClick ?? props.onCardClick)
            || (!!schema.navigation && navigation.mode !== 'none' && !schema.navigation.preventNavigation);
        const recordId = (item.id ?? item._id) as string | number | null | undefined;
        const href = cardOpens && clickOpens && schema.objectName && recordId != null && recordId !== ''
            ? recordHost?.recordHref?.(lead?.objectName ?? schema.objectName, lead?.recordId ?? recordId) ?? null
            : null;
        const openCard = (e: React.MouseEvent) => {
            if (href && (e.metaKey || e.ctrlKey || e.button === 1)) window.open(href, '_blank');
            else if (lead) lead.open(e);
            else navigation.handleClick(item, e);
        };
        // The middle button sends `auxclick`, never `click`. Its `mousedown` is
        // kept from the browser's autoscroll, which would take the gesture.
        const cardMouse = {
            onClick: openCard,
            ...(cardOpens ? {
                onMouseDown: (e: React.MouseEvent) => { if (e.button === 1 && !onOwnControl(e)) e.preventDefault(); },
                onAuxClick: (e: React.MouseEvent) => { if (e.button === 1 && !onOwnControl(e)) openCard(e); },
            } : {}),
        };
        // A real link, so the browser's own menu and keys work on it. A plain
        // click goes on to the card, which opens the record as the view is set
        // up; any other click is the browser's. The value inside is drawn under
        // a host with no record address, so it puts no second link in this one.
        const heading = href && recordHost ? (
            <a
                href={href}
                className="focus-visible:underline focus-visible:outline-none"
                onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) e.stopPropagation();
                    else e.preventDefault();
                }}
            >
                <RelatedRecordActionsProvider value={{ ...recordHost, recordHref: undefined, openRecord: undefined, anticipateRecordOpen: undefined }}>
                    {titleContent}
                </RelatedRecordActionsProvider>
            </a>
        ) : titleContent;
        // Such a card opens no record of its own on a tap, so its "⋮" does. It
        // answers for itself: a press on it never reaches the card.
        const ownMenu = props.rowRecordLink && clickOpens ? (
            <div className="-my-2 -me-2 shrink-0" onClick={(e) => e.stopPropagation()} data-testid="gallery-card-actions">
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-11 w-11 text-muted-foreground" aria-label={t('grid.openMenu')}>
                            <MoreVertical className="h-4 w-4" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => navigation.handleClick(item)} data-testid="gallery-card-open">
                            <PanelRightOpen className="me-2 h-4 w-4 rtl:-scale-x-100" />
                            {t('table.open')}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
        ) : null;
        const cardClass = cn(
            'group relative overflow-hidden border-border/60 bg-card',
            'transition-all duration-200 ease-out',
            cardOpens && 'hover:shadow-lg hover:border-border hover:-translate-y-0.5',
            cardOpens && (props.onCardClick || props.onRowClick || schema.navigation) && 'cursor-pointer',
        );

        const headingLine = (
            <h3 className={cn('font-medium tracking-tight truncate text-sm leading-tight text-foreground', ownMenu && 'min-w-0')} title={title}>
                {heading}
            </h3>
        );

        // Icon-style galleries (coverFit:'contain' — app marketplaces, logo
        // catalogues) read far better as a compact "app card": a small rounded
        // icon tile beside the title with details below, instead of a giant
        // glyph stretched across a photo-sized cover. Photographic galleries
        // (coverFit:'cover') keep the full-bleed cover layout.
        const isAppCard = showCoverArea && coverFit === 'contain';

        if (isAppCard) {
            return (
                <Card key={id} role="listitem" className={cardClass} {...cardMouse}>
                    <div
                        aria-hidden
                        className={cn('absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r', placeholder.bg)}
                    />
                    <CardContent className="p-4">
                        <div className="flex items-start gap-3">
                            <GalleryIconTile imageUrl={imageUrl} title={title} placeholder={placeholder} />
                            <div className="min-w-0 flex-1">
                                {headingLine}
                                {renderFields(item, titledBy)}
                            </div>
                            {ownMenu}
                        </div>
                    </CardContent>
                </Card>
            );
        }

        return (
            <Card key={id} role="listitem" className={cardClass} {...cardMouse}>
                {/* Top accent strip: only for text-only cards (no cover area). */}
                {!showCoverArea && (
                    <div
                        aria-hidden
                        className={cn('absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r', placeholder.bg)}
                    />
                )}
                <GalleryCover
                    imageUrl={imageUrl}
                    title={title}
                    coverFit={coverFit}
                    aspectClass={ASPECT_CLASSES[cardSize]}
                    placeholder={placeholder}
                    hidden={!showCoverArea}
                />
                <CardContent className={cn('p-3', showCoverArea && 'border-t border-border/60')}>
                    {ownMenu ? <div className="flex items-center justify-between gap-2">{headingLine}{ownMenu}</div> : headingLine}
                    {renderFields(item, titledBy)}
                </CardContent>
            </Card>
        );
    };

    const renderGrid = (gridItems: Record<string, unknown>[]) => (
        <div
            className={cn('grid gap-4 p-4 auto-rows-min content-start', GRID_CLASSES[cardSize], schema.className)}
            role="list"
        >
            {gridItems.map((item, i) => renderCard(item, i))}
        </div>
    );

    return (
        <>
            <WithheldFieldsNotice fields={withheldLeftOut} />
            {/* objectstack#46431 — one read of the records the cards name, not one per card. */}
            <ReferenceReads>
            {isGrouped ? (
                <div className="space-y-2">
                    {groupedItems.map((group) => (
                        <div key={group.key} className="border rounded-md">
                            <button
                                type="button"
                                className="flex w-full items-center gap-2 px-3 py-2 text-sm font-medium text-start bg-muted/50 hover:bg-muted transition-colors"
                                onClick={() => toggleGroup(group.key)}
                            >
                                {group.collapsed
                                    ? <ChevronRight className="h-4 w-4 shrink-0" />
                                    : <ChevronDown className="h-4 w-4 shrink-0" />}
                                <span className="inline-flex flex-wrap items-center gap-1">
                                    {group.segments.map((part, i) => (
                                        <React.Fragment key={i}>
                                            {i > 0 && ' / '}
                                            {groupCaptions[i] && (
                                                <span className="me-1 text-xs text-muted-foreground group-label-caption">{groupCaptions[i]}</span>
                                            )}
                                            {part}
                                        </React.Fragment>
                                    ))}
                                </span>
                                <span className="ms-auto text-xs text-muted-foreground">{group.items.length}</span>
                            </button>
                            {!group.collapsed && renderGrid(group.items)}
                        </div>
                    ))}
                </div>
            ) : (
                renderGrid(items)
            )}
            </ReferenceReads>
            {navigation.isOverlay && (
                <NavigationOverlay {...navigation} title={t('detail.recordDetail')}>
                    {(record) => {
                        // objectui#13458 — the same payload the grid, tree, kanban,
                        // calendar and gantt overlays mount, in place of a raw
                        // key/value dump: declared labels, typed widgets, `hidden`
                        // honoured, the object's field order. Read-only, as on the
                        // grid and the tree: capability is handler presence, and
                        // this view hands the panel no write path.
                        const recordId = record.id ?? record._id;
                        if (schema.objectName && (typeof recordId === 'string' || typeof recordId === 'number')) {
                            return (
                                <div className="px-6 pt-6 pb-6">
                                    <RecordDetailPanel
                                        record={record}
                                        objectName={schema.objectName}
                                        recordId={recordId}
                                        dataSource={dataSource ?? undefined}
                                        objectSchema={objectDef}
                                        onClose={navigation.close}
                                    />
                                </div>
                            );
                        }
                        // No addressable record (inline rows with no object name or
                        // id): the panel needs both, so the plain reading of the row
                        // is the answer.
                        return (
                            <div className="space-y-3">
                                {Object.entries(record).map(([key, value]) => (
                                    <div key={key} className="flex flex-col">
                                        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                                            {key.replace(/_/g, ' ')}
                                        </span>
                                        <span className="text-sm">{String(value ?? '—')}</span>
                                    </div>
                                ))}
                            </div>
                        );
                    }}
                </NavigationOverlay>
            )}
        </>
    );
};

ComponentRegistry.register('object-gallery', ObjectGallery, {
    namespace: 'plugin-list',
    label: 'Gallery View',
    category: 'view',
});
