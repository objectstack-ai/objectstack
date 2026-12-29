/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { Suspense } from 'react';
import { Skeleton } from '@object-ui/components';
import { createSafeTranslation } from '@object-ui/i18n';
// ⚠️ A cycle, and a harmless one: `./index` imports this module back. The
// binding is read at RENDER time only, never while either module evaluates,
// which is the same shape `ObjectKanban.tsx` <-> `index.tsx` already has.
import { bucketCardsIntoColumns } from './index';
import type { KanbanRendererProps } from './index';
import type { KanbanBoardProps } from './KanbanImpl';

const useUncolumnedT = createSafeTranslation(
  { 'kanban.uncategorized': 'Uncategorized' },
  'kanban.uncategorized',
);

// 🚀 Lazy load the implementation files
const LazyKanban = React.lazy(() => import('./KanbanImpl'));

/**
 * The document this board reads: `KanbanRendererProps['schema']` WITHOUT the
 * Quick Add pair. The two keys are left out of the type on purpose, so that a
 * `schema.quickAdd` / `schema.onQuickAdd` read written into this module does
 * not compile.
 */
export type KanbanBoardCoreSchema = Omit<KanbanRendererProps['schema'], 'quickAdd' | 'onQuickAdd'>;

export interface KanbanBoardCoreProps {
  schema: KanbanBoardCoreSchema;
  /** Forwarded unchanged — see `KanbanRendererProps.objectFields`. */
  objectFields?: KanbanRendererProps['objectFields'];
  /**
   * The swimlane field's referenced object definition — see
   * `KanbanBoardProps.swimlaneTargetDef` (objectstack#36930). A PROP, never a
   * schema key: only `ObjectKanban`, which holds a data source to read it
   * with, supplies it.
   */
  swimlaneTargetDef?: KanbanBoardProps['swimlaneTargetDef'];
  /**
   * The swimlane level's own heading and empty-group word — see
   * `KanbanBoardProps.swimlaneLevelText`. A PROP for the same reason: only
   * `ObjectKanban` reads the view's `grouping`.
   */
  swimlaneLevelText?: KanbanBoardProps['swimlaneLevelText'];
  /** Forwarded unchanged — see `KanbanRendererProps.onCardMove`. */
  onCardMove?: KanbanRendererProps['onCardMove'];
  onCardGrab?: KanbanRendererProps['onCardGrab'];
  /**
   * Whether the cards may be dragged at all (default `true`). A PROP, never a
   * schema key: `ObjectKanban` passes `false` when its `kanbanCardMove` row of
   * the affordance-to-grant map is closed (objectui#12082), so the board offers
   * no move the caller may not make.
   */
  cardsMovable?: boolean;
  /**
   * Whether a click on a card opens anything — see
   * `KanbanBoardProps.rowOpensRecord` (objectstack#33548). A PROP, never a
   * schema key, for the reason `cardsMovable` is: `ObjectKanban` passes the
   * host's own answer.
   */
  rowOpensRecord?: boolean;
  /**
   * The per-column drop gate — see `KanbanBoardProps.canDropCard` (#25933). A
   * PROP, never a schema key, for the reason `cardsMovable` is: `ObjectKanban`
   * derives it from the object's `state_machine` rule on the grouped field.
   */
  canDropCard?: KanbanBoardProps['canDropCard'];
  /**
   * Why `canDropCard` refuses a lane — see `KanbanBoardProps.dropBlockedReason`
   * (#27099). A PROP for the same reason: `ObjectKanban` reads it off the rule
   * that closes the lane.
   */
  dropBlockedReason?: KanbanBoardProps['dropBlockedReason'];
  /**
   * The cards each open lane shows — see `KanbanBoardProps.onLaneRowsChange`
   * (objectstack#28461). A PROP for the same reason: `ObjectKanban` relays it
   * from its host.
   */
  onLaneRowsChange?: KanbanBoardProps['onLaneRowsChange'];
  /**
   * Each lane's whole record count on a board its host hands one page to —
   * see `KanbanBoardProps.laneCounts` (objectstack#37327). A PROP for the same
   * reason: only `ObjectKanban`, which asks the grouped lane read, supplies it.
   */
  laneCounts?: KanbanBoardProps['laneCounts'];
  /**
   * Each swimlane row's whole record count on a windowed board — see
   * `KanbanBoardProps.swimlaneCounts` (objectstack#37844). A PROP for the
   * reason `laneCounts` is.
   */
  swimlaneCounts?: KanbanBoardProps['swimlaneCounts'];
  /**
   * Draw the trailing "Uncategorized" lane even when no loaded card lands in
   * it: its records sit past the page (objectstack#37516). A PROP for the
   * reason `laneCounts` is: only `ObjectKanban`, which asks the grouped lane
   * read, knows it.
   */
  keepUncolumned?: boolean;
  /** Half of the Quick Add pair. Only `KanbanRenderer` supplies it. */
  quickAdd?: boolean;
  /** The other half of the Quick Add pair. Only `KanbanRenderer` supplies it. */
  onQuickAdd?: (columnId: string, title: string) => void;
}

/**
 * The board both kanban entry points render. It buckets flat `data` into
 * lanes (`bucketCardsIntoColumns`) and hands the result to the lazily loaded
 * `KanbanImpl`.
 *
 * ⛔ INTERNAL (objectui#11234). `index.tsx` is the package barrel, and this
 * component is deliberately NOT re-exported from it. The two callers are
 * `KanbanRenderer`, the exported component a React host mounts, and
 * `ObjectKanban`, which every `object-kanban` entry point reaches.
 *
 * ## Why the Quick Add pair arrives as PROPS, and never off `schema`
 *
 * Ruling B of the director seat's decision batch #91 (objectui#8285): the
 * object-bound board does not grow an inline record-creation write path, and
 * the Quick Add pair stays with a React host. So the two callers differ on
 * exactly this pair:
 *
 *   - `KanbanRenderer` reads `schema.quickAdd` / `schema.onQuickAdd` and passes
 *     both here. Its public props are unchanged, so a host that mounts it keeps
 *     the control.
 *   - `ObjectKanban` passes neither. An `object-kanban` board draws no Quick Add
 *     control, whatever its document carries.
 *
 * This is also what lets `ObjectKanbanSchema.onQuickAdd` be a TOMBSTONE rather
 * than a runtime slot. `check:handler-key-reads` refuses a `'retired'`
 * disposition while a renderer reachable from the registration still reads the
 * key off the document. The `object-kanban` path used to reach
 * `KanbanRenderer`'s `schema.onQuickAdd` read. That read kept the key a runtime
 * slot, although on that path the function was never called. The path now
 * reaches this component, which reads neither key off the document, so the arm
 * carries the tombstone.
 *
 * ⛔ Do not read `quickAdd` or `onQuickAdd` off `schema` here. That puts the
 * read back on the `object-kanban` path, and the gate reports
 * `retired-but-read`. `KanbanBoardCoreSchema` leaves both keys out so that such
 * a read fails `type-check` first.
 */
export const KanbanBoardCore: React.FC<KanbanBoardCoreProps> = ({
  schema,
  objectFields,
  swimlaneTargetDef,
  swimlaneLevelText,
  onCardMove,
  onCardGrab,
  cardsMovable,
  rowOpensRecord,
  canDropCard,
  dropBlockedReason,
  onLaneRowsChange,
  laneCounts,
  swimlaneCounts,
  keepUncolumned,
  quickAdd,
  onQuickAdd,
}) => {
  const { t } = useUncolumnedT();
  // ⚡️ Adapter: Map flat 'data' + 'groupBy' to nested 'cards' structure.
  const processedColumns = React.useMemo(
    () =>
      bucketCardsIntoColumns(
        schema.columns ?? [],
        schema.data,
        schema.groupBy,
        schema.coverImageField,
        t('kanban.uncategorized'),
        keepUncolumned === true,
      ),
    [schema, t, keepUncolumned],
  );

  return (
    <Suspense fallback={<Skeleton className="w-full h-[600px]" />}>
      <LazyKanban
        columns={processedColumns}
        onCardMove={onCardMove}
        onCardGrab={onCardGrab}
        cardsMovable={cardsMovable}
        rowOpensRecord={rowOpensRecord}
        canDropCard={canDropCard}
        dropBlockedReason={dropBlockedReason}
        onLaneRowsChange={onLaneRowsChange}
        onCardClick={schema.onCardClick}
        className={schema.className}
        quickAdd={quickAdd}
        onQuickAdd={onQuickAdd}
        coverImageField={schema.coverImageField}
        conditionalFormatting={schema.conditionalFormatting}
        objectFields={objectFields}
        swimlaneTargetDef={swimlaneTargetDef}
        swimlaneLevelText={swimlaneLevelText}
        swimlaneField={schema.swimlaneField}
        countsAreWindowed={schema.countsAreWindowed}
        laneCounts={laneCounts}
        swimlaneCounts={swimlaneCounts}
      />
    </Suspense>
  );
};
