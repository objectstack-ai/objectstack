/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from "react"
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCorners,
} from "@dnd-kit/core"
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { Avatar, AvatarFallback, AvatarImage, Badge, Card, CardHeader, CardTitle, CardDescription, CardContent, ScrollArea, Button, Input, useResizeObserver, DataEmptyState, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@object-ui/components"
import { countryFieldText } from "@object-ui/fields"
import { useHasDndProvider, useDnd, usePredicateScope } from "@object-ui/react"
import { groupingLevelEmptyLabel, groupingLevelLabel, resolveConditionalFormatting, type GroupingLevelText } from "@object-ui/core"
import type { KanbanConditionalFormattingRule } from "@object-ui/types"
import type { KanbanCard, KanbanColumn } from './types'
import { createSafeTranslation, useDisplayLocale } from "@object-ui/i18n"
import { EyeOff, FoldHorizontal, MessageSquare, MoreHorizontal, Paperclip, Plus, Sigma, UnfoldHorizontal } from "lucide-react"
import { useKanbanRecordsSettled } from './KanbanRecordsSettled'
import { useKanbanColumnSummary, sumLaneField } from './KanbanColumnSummary'
import { laneFigureOf, laneUnitOfCards } from './KanbanLaneStatistic'
import { cardFooterCountsOf, useKanbanCardDisplay } from './KanbanCardDisplay'
import { laneCount, useKanbanLanePaging } from './KanbanLanePaging'
import { readCollapsedLanes, useKanbanLaneMenu, writeCollapsedLanes } from './KanbanLaneMenu'
import { ownerInitials, type KanbanCardOwner } from './KanbanCardOwner'
import { createKanbanDndAnnouncer } from './kanbanDndAnnouncements'
import { laneKeyOf, lanesFromRecords } from './kanbanReferenceLanes'

// Utility function to merge class names (inline to avoid external dependency)
const cn = (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' ')

// Safe translation hook — falls back to English defaults when no I18nProvider
// is mounted (e.g. plugin-kanban consumed standalone or in unit tests).
const useKanbanT = createSafeTranslation(
  {
    'kanban.addCard': 'Add card',
    'kanban.noCards': 'No cards',
    // objectstack#37327 — a lane whose whole count the board knows and none of
    // whose cards are on the page it was handed.
    'kanban.notLoaded': 'Cards not loaded: {{count}}',
    'kanban.cardTitlePlaceholder': 'Enter card title…',
    'kanban.loadMore': 'Load more',
    // The heading of the swimlane that holds cards with no value in the
    // swimlane field, unless its grouping level names one (objectui#12899); the bucket key stays `UNCATEGORIZED_LANE`.
    'kanban.uncategorized': 'Uncategorized',
    // The badge of a lane over its `limit`, and the board's accessible names.
    'kanban.laneFull': 'Full',
    'kanban.boardLabel': 'Kanban board',
    'kanban.swimlaneBoardLabel': 'Kanban board with swimlanes',
    // The accessible names of a lane's card list and of a swimlane cell's card
    // list (objectui#12838): one sentence each, with the column (and lane)
    // label interpolated, so the words around the label are translated too.
    'kanban.columnCards': '{{column}} cards',
    'kanban.laneCards': '{{column}} - {{lane}} cards',
    // What the drag live region speaks (objectui#12716), built by
    // `kanbanDndAnnouncements.ts`.
    'kanban.dnd.start': 'Picked up {{card}} in {{column}}.',
    'kanban.dnd.overCard': 'Moving {{card}} over {{target}} in {{column}}.',
    'kanban.dnd.overColumn': 'Moving {{card}} over {{column}}.',
    'kanban.dnd.overNone': 'Moving {{card}}. It is not over a column.',
    'kanban.dnd.moved': 'Moved {{card}} to {{column}}.',
    'kanban.dnd.dropped': 'Dropped {{card}}. It stays in {{column}}.',
    'kanban.dnd.cancelled': 'Cancelled moving {{card}}. It stays in {{column}}.',
    'kanban.dnd.untitledCard': 'an untitled card',
    'kanban.dnd.unnamedColumn': 'an unnamed column',
    // Each card's accessible description (objectui#12837). It names no key:
    // the board's sensors are pointer and touch only.
    'kanban.dnd.instructions': 'To move this card to another column, drag it with a pointer or by touch.',
    // The drag overlay's accessible name (objectui#12838).
    'kanban.dnd.dragging': 'Dragging {{card}}',
    // Why a lane refuses the dragged card (#27099), when the board's
    // `dropBlockedReason` gives no sentence of its own.
    'kanban.dropBlocked': 'A card in {{from}} cannot be moved to {{to}}.',
    // objectstack#36370 — the lane header's 「+」 and 「⋯」 menu, and the empty
    // lane's create row, when the host asks for them (`KanbanLaneMenu.ts`).
    'kanban.laneMenu.actions': '{{column}} column actions',
    'kanban.laneMenu.collapse': 'Collapse column',
    'kanban.laneMenu.expand': 'Expand column',
    'kanban.laneMenu.hide': 'Hide column',
    'kanban.laneMenu.hideHint': 'Its cards move to Uncategorized',
    'kanban.laneMenu.createIn': 'New record in {{column}}',
    'kanban.laneMenu.create': 'New',
    // objectstack#36423 — a card's foot counts (`kanban.cardFooter`).
    'kanban.cardFooter.comments': 'Open comments: {{count}}',
    'kanban.cardFooter.attachments': 'Attachments: {{count}}',
  },
  'kanban.noCards',
)

/**
 * The bucket KEY of the swimlane that holds cards with no value in the swimlane
 * field. It buckets, filters, counts, keys the lane element and tracks the
 * collapsed set, so it never changes with the locale; the lane is DRAWN as the
 * grouping level's `nullLabel` where it declares one, else as
 * `kanban.uncategorized` (objectui#12899).
 */
const UNCATEGORIZED_LANE = 'Uncategorized'

/**
 * The swimlane a card's swimlane-field value belongs to (objectstack#36841).
 *
 * Keyed the way a column lane keys a card (`laneKeyOf`, objectstack#36430): an
 * expanded reference (a lookup, user or master-detail value the board fetched
 * with `$expand`) by its foreign key, never by `String(value)`, which is the
 * same `"[object Object]"` for every target. A
 * missing value, a stored empty text (`''`) and an expanded record with no key
 * sit in the no-value lane, as a column lane puts them in one lane
 * (`laneKeyOf` keys all three `''`) and as the swimlane read counts them in
 * one group (objectstack#38261); any other value keeps the key it always had.
 * This one key buckets, sorts, counts and tracks the collapsed set; the
 * heading is drawn from it.
 */
function swimlaneKeyOf(value: unknown): string {
  const key = laneKeyOf(value)
  return key === '' ? UNCATEGORIZED_LANE : key
}

/**
 * The `displayField` a reference swimlane field declares, read only when the
 * field names the object it references — the rule `ObjectKanban` applies to a
 * reference column lane.
 */
function swimlaneDisplayFieldOf(objectFields: unknown, swimlaneField: string): string | undefined {
  const def = (objectFields as Record<string, { reference?: unknown; displayField?: unknown } | undefined> | undefined)?.[swimlaneField]
  return typeof def?.reference === 'string' && def.reference && typeof def.displayField === 'string' && def.displayField
    ? def.displayField
    : undefined
}

/**
 * Marks a swimlane row as a participant in the board's ONE horizontal axis
 * (objectui#8448).
 *
 * The swimlane layout paints its column titles once, above every lane, and then
 * paints each lane's cells in its own row. Both rows are `overflow-x-auto`, so
 * before this attribute existed they were INDEPENDENT scroll containers: driving
 * a lane to `scrollLeft: 298` left the header at `0`, and every column title
 * then sat over the wrong column. Measured in Chromium 1194 at 1600x1000 with
 * five columns — `'Open'` title at x=200, the Open lane cell at x=-97 — and the
 * row already overflows at ordinary widths there (`scrollWidth` 1840 vs
 * `clientWidth` 1552). Nothing errored; the board simply lied about which lane
 * was which status, which is worse than the height-0 row objectui#7303 fixed
 * because that one failed loudly.
 *
 * ⚠️ The sync is a scroll handler rather than one shared scrolling ANCESTOR,
 * and that is a measurement, not a preference. Folding the header row and the
 * lane rows into a single `overflow-x-auto` wrapper is refused by objectui#7303's
 * own pin, which reads the header row as `region.firstElementChild` and asserts
 * that its `pl-*` indent EQUALS the lane content row's. A wrapper becomes that
 * first child, and hoisting the shared indent onto it is exactly what makes the
 * two indents differ — so the restructuring cannot be done without editing a pin
 * that must stay unweakened. It also drags the lane chrome (border box and
 * collapse button) inside the scroller, where the lane's own name scrolls out of
 * view: a second "the board no longer says which lane this is" defect, of the
 * family this fix exists to remove.
 *
 * Keeping the DOM as it is has a second payoff: the header row stays a direct
 * flex child of the swimlane region, so objectui#8449's ruled vertical arm
 * (region scrolls, header row sticks) remains reachable without undoing any of
 * this. That arm has since landed — the region is `overflow-y-auto` and this
 * row is `sticky top-0` — and it needed no change here, as predicted.
 */
const SWIMLANE_SCROLL_ROW_ATTR = 'data-swimlane-scroll-row'

/**
 * The horizontal padding carried by EVERY row on the swimlane board's shared
 * horizontal axis — the column-header row and each lane content row alike.
 *
 * It is one constant, used twice, because equal `scrollLeft` is only equal
 * ALIGNMENT while the two kinds of row have the same scrollable RANGE, and the
 * range is `scrollWidth - clientWidth` — which horizontal padding moves
 * (objectui#8797). The rows carried different padding before this: the lane
 * rows had `px-2`, the header row had none, so the lane rows' `scrollWidth` was
 * 8px larger. objectui#8448's sync copies one `scrollLeft` onto every row, so
 * driving a lane to its own maximum asked the header row for a position past
 * ITS maximum, the header row CLAMPED, and every column title stopped tracking
 * its column — permanently, until the user scrolled back.
 *
 * ⚠️ `ps-36 sm:ps-44` must stay AFTER `px-2`, and both must stay in this one
 * string. Tailwind emits `pl-*` after `px-*`, so the indent wins the left side
 * and `px-2`'s only live effect is the 8px on the RIGHT — measured, both rows
 * read `padding-left: 176px` at `sm`. Splitting them across two class lists is
 * what let them drift apart in the first place.
 *
 * Measured in Chromium 1194 at 1600x1000, five columns and six swimlanes, the
 * axis driven through the real input pipeline with `mouse.wheel`:
 *
 *   before  header max scrollLeft 288, lane max 298 -> worst title/cell dx 9px
 *   after   header max scrollLeft 296, lane max 298 -> worst title/cell dx 1px
 *
 * ⚠️ The residual 2px of range is NOT padding and cannot be closed from here:
 * each lane row sits inside the lane's `border rounded-lg` wrapper, so its
 * `clientWidth` is 1550 against the header row's 1552. That same 1px border is
 * the 1px title/cell baseline objectui#7303 and objectui#8448 already record.
 * Reported on objectui#8797 rather than compensated for with a magic offset.
 */
const SWIMLANE_AXIS_X_PADDING = 'px-2 ps-36 sm:ps-44'

// `KanbanCard` / `KanbanColumn` have ONE authority in this package: `./types`
// (objectui#6172 / #6155). This file used to redeclare both, and the copies had
// drifted — the local `KanbanCard` carried `cardSubtitle` / `cardFieldCells` /
// `coverImage` that `./types` did not. Those members moved to the canonical
// declaration (all optional, so nothing that type-checked before stopped), and
// the re-export below keeps this module's export surface byte-for-byte what it
// was for any importer. A re-export is not a second declaration.
export type { KanbanCard, KanbanColumn } from './types'

// Card formatting is the spec `{ condition, style }` CEL rule — the one dialect
// `object-kanban` declares since objectui#11522 — spelled by its own name,
// `KanbanConditionalFormattingRule` from @object-ui/types. This module used to
// alias it as `ConditionalFormattingRule`, a second meaning behind the name
// `@object-ui/types` gives the grid's and list view's rule (objectui#6349,
// batch 7); no package entry reached the alias.

/**
 * The event a card activation hands `onCardClick`: the pointer click, or the
 * Enter / Space key that activates a focused card the same way
 * (objectui#12883). Both carry what the readers of this channel take from it —
 * `target` for the popover anchor, `metaKey` / `ctrlKey` for open-in-new-tab;
 * a key event has no `button`, so it never reads as a middle click.
 */
export type KanbanCardActivationEvent = React.MouseEvent | React.KeyboardEvent

/**
 * What a cross-column move's write answered, as the board's mover reports it
 * (objectui#13054): the card moved; the write was refused, with the sentence
 * the mover showed the user for it; or no write ran yet because the mover
 * asked for more input first. Package-private: the board reads it to speak
 * the outcome, and nothing outside this package sets it.
 */
type KanbanCardMoveOutcome =
  | { kind: 'moved' }
  | { kind: 'refused'; message: string }
  | { kind: 'deferred' }

export interface KanbanBoardProps {
  columns: KanbanColumn[]
  /**
   * A mover that writes may return a promise of the write's
   * {@link KanbanCardMoveOutcome}; the board announces the move once it
   * settles (objectui#13054). A mover that returns anything else is taken as
   * having moved the card, and the board announces the move at once.
   */
  onCardMove?: (cardId: string, fromColumnId: string, toColumnId: string, newIndex: number) => void | Promise<KanbanCardMoveOutcome | void>
  /** A card was picked up: the moment whose record a later `onCardMove` moves. */
  onCardGrab?: (cardId: string) => void
  onCardClick?: (card: KanbanCard, event?: KanbanCardActivationEvent) => void
  className?: string
  quickAdd?: boolean
  onQuickAdd?: (columnId: string, title: string) => void
  coverImageField?: string
  conditionalFormatting?: KanbanConditionalFormattingRule[]
  /** Object field definitions — see `getCardStyles` (objectui#3501). */
  objectFields?: unknown
  /** Field name for swimlane rows (2D grouping) */
  swimlaneField?: string
  /**
   * The object `swimlaneField` references, as read by `ObjectKanban`
   * (objectstack#36930). A reference swimlane is titled through it by
   * `lanesFromRecords` → `referencedRecordTitle`, so it names a record by the
   * target's declared `nameField` (ADR-0079) exactly as a column lane over the
   * same reference does. Absent, the title falls to the field's
   * `displayField` and then the shared ladder on the expanded record.
   */
  swimlaneTargetDef?: unknown
  /**
   * The presentation text of the grouping level `swimlaneField` groups by
   * (`GroupingFieldSchema.label` / `nullLabel`), as authored: `label` is drawn
   * beside each swimlane's title, `nullLabel` titles the swimlane of cards
   * with no value. Absent, or a key it leaves out: no heading, and
   * `kanban.uncategorized`. Display only, so no lane key, count or collapsed
   * state reads it. A PROP, never a schema key: `ObjectKanban` finds the level
   * in the view's `grouping`.
   */
  swimlaneLevelText?: GroupingLevelText
  /**
   * The cards in `columns` are a fetched WINDOW, not the whole group
   * (`5591f03bd`) — see `laneCountLabel`. Injected by `ObjectKanban`, the
   * only entry point that issues the windowed query; a board handed its rows
   * whole leaves it unset and keeps the bare number.
   */
  countsAreWindowed?: boolean
  /**
   * objectstack#37327 — each lane's whole record count, by lane id, on a board
   * its host hands ONE PAGE of its query to (`ListView`'s board over a lookup
   * lane). `ObjectKanban` reads it off the grouped lane read
   * (`readLaneCounts`). Absent: the board counts its cards, as before. `null`:
   * the read has not answered or cannot (no door, a refusal, a partial
   * answer), so a lane writes its page count marked `+` (`laneCountLabel`).
   * Drawn on both layouts: a flat lane's header, and a swimlane board's column
   * title row and foot statistic (objectstack#37326), where it is the column's
   * across every swimlane (`swimlaneColumnCount`). A swimlane row's own count
   * stays the cards drawn; this only decides whether it is marked `+`
   * (`swimlaneCountIsWhole`). A PROP, never a schema key.
   */
  laneCounts?: Readonly<Record<string, number>> | null
  /**
   * objectstack#37844 — each swimlane row's whole record count, by the key
   * `laneKeyOf` gives the swimlane value (the no-value swimlane under `''`),
   * on a board drawn in swimlanes that holds a window of its query.
   * `ObjectKanban` reads it off one grouped read on the lane field and the
   * swimlane field (`readLaneCounts` folded by the swimlane key). Absent: the
   * row counts its cards, marked `+` where `swimlaneCountIsWhole` says the
   * board holds part of its query. `null`: the read has not answered or cannot
   * (no door, a refusal, a cut answer), so the row stays marked. A PROP, never
   * a schema key.
   */
  swimlaneCounts?: Readonly<Record<string, number>> | null
  /**
   * Whether the cards may be dragged at all (default `true`). `ObjectKanban`
   * passes `false` when the caller may not make the move its `onCardMove`
   * writes — the `kanbanCardMove` row of the affordance-to-grant map
   * (objectui#12082) — so no card offers a drag that would be refused.
   */
  cardsMovable?: boolean
  /**
   * Whether a click on a card opens anything, as the host that owns the click
   * knows it — `ObjectKanban`'s `rowOpensRecord` (objectstack#33548). `false` ⇒
   * a card that cannot be dragged is no control (no `button` role, tab stop,
   * key activation, pointer or hover); the click still reaches `onCardClick`. Absent (or `true`) ⇒ every card is drawn as before.
   */
  rowOpensRecord?: boolean
  /**
   * The per-column drop gate (#25933): whether a card that sits in
   * `fromColumnId` may be dropped into `toColumnId`. Absent, every column takes
   * every card, as before. `ObjectKanban` derives it from the object's
   * blocking `state_machine` rule on the grouped field, so a move the server is
   * bound to refuse is never offered:
   *
   *  - while a card is dragged, every column it may not enter is dimmed
   *    (`data-kanban-drop-blocked`) and draws no drop highlight;
   *  - a drop into such a column is refused here, before the mover runs: the
   *    card stays where it was and `onCardMove` is not called.
   *
   * The card's own column is never asked — a same-column drop moves nothing.
   * The server still refuses an invalid move, and the mover's rollback stays.
   */
  canDropCard?: (fromColumnId: string, toColumnId: string) => boolean
  /**
   * Why {@link canDropCard} refuses `toColumnId` for a card from
   * `fromColumnId` (#27099), asked only for a lane the gate closed. The
   * sentence becomes the blocked lane's `title` and the text its
   * `aria-describedby` points at, so a disabled lane explains itself.
   * `ObjectKanban` answers with the `message` of the rule that closes the
   * lane. Absent, or answering nothing, the lane says it cannot take a card
   * from that column (`kanban.dropBlocked`). An open lane carries neither.
   */
  dropBlockedReason?: (fromColumnId: string, toColumnId: string) => string | undefined
  /**
   * The cards the board shows, lane by lane (objectstack#28461): every open
   * lane in board order, with its title and its cards in the order it draws
   * them — on a swimlane board, row by row down the open swimlanes. A
   * collapsed lane draws no cards and is left out, and so is an empty one.
   * Reported on a change of CONTENT — lane ids, titles and card ids — never of
   * identity. `ObjectKanban` relays it to its host, so a record pane opened
   * from a card steps within that card's lane.
   */
  onLaneRowsChange?: (lanes: readonly KanbanLaneRows[]) => void
}

/** One open lane's cards, as {@link KanbanBoardProps.onLaneRowsChange} reports them. */
export interface KanbanLaneRows {
  /** The lane's column id. */
  key: string
  /** The lane's title, as its heading reads it. */
  label: string
  /** The cards the lane draws, in order. */
  rows: ReadonlyArray<KanbanCard>
}

/**
 * Whether the board's cards are draggable — {@link KanbanBoardProps.cardsMovable},
 * read by every {@link SortableCard} however deep the layout (flat columns,
 * swimlane rows, the drag overlay) without threading it through each.
 */
const KanbanCardsMovable = React.createContext(true)

/**
 * Whether a click on a card opens anything — {@link KanbanBoardProps.rowOpensRecord},
 * read by every {@link SortableCard} the way {@link KanbanCardsMovable} is.
 */
const KanbanCardsOpenRecord = React.createContext(true)

/**
 * Evaluate conditional formatting rules for a card.
 * Returns CSS style overrides for backgroundColor and borderColor.
 */
// Card conditional formatting delegates to the shared CEL evaluator
// (issue #1584 / ADR-0058) so kanban cards, list rows, and grid rows reach the
// identical verdict. The kanban schema declares the spec `{ condition, style }`
// rule only (objectui#11522), as the grid and the list view do since
// objectui#11533; the shared evaluator still reads the native and colour-key
// arms as a compatibility read for rules STORED in that dialect — a rule a relay
// hands this board is painted as it was.
// The host predicate scope is bound alongside the card so `features.*` /
// `current_user.*` conditions resolve here exactly as they do on grid rows.
function getCardStyles(
  card: KanbanCard,
  rules?: KanbanConditionalFormattingRule[],
  scope?: Record<string, unknown>,
  objectFields?: unknown,
): React.CSSProperties {
  // `objectFields` binds a relation field as the stored foreign key rather than
  // the record `$expand` substituted for it. The board expands relations for
  // display exactly as the grid does, so without it a rule like
  // `record.account == "<id>"` compared an object to a string and could only
  // ever be false — on the board only, while the same rule matched on the grid
  // view of the same list (objectui#3501). Absent on the schema-only entry
  // point, where the payload is used verbatim.
  return resolveConditionalFormatting(card as Record<string, unknown>, rules as any, scope, objectFields as never) as React.CSSProperties
}

function SortableCard({ card, onCardClick, conditionalFormatting, objectFields }: { card: KanbanCard; onCardClick?: (card: KanbanCard, event?: KanbanCardActivationEvent) => void; conditionalFormatting?: KanbanConditionalFormattingRule[]; objectFields?: unknown }) {
  // A disabled sortable attaches no drag listeners and reports
  // `aria-disabled` (objectui#12082).
  const movable = React.useContext(KanbanCardsMovable)
  const opens = React.useContext(KanbanCardsOpenRecord)
  // objectstack#36370 — `kanban.showFieldLabels: false` draws the values alone.
  // objectstack#36423 — and the board's read of each card's foot counts.
  const { showFieldLabels, footerCounts } = useKanbanCardDisplay()
  const footer = cardFooterCountsOf(footerCounts, card.id)
  const { t } = useKanbanT()
  // A card that neither drags nor opens (objectstack#33548) is no control: no
  // `button` role, no tab stop, no key activation and no hover-as-link face.
  // Its click still reaches `onCardClick`, which the host routes to nothing.
  const control = movable || opens
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: card.id, disabled: !movable })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
  }

  const predicateScope = usePredicateScope()
  const cardStyles = getCardStyles(card, conditionalFormatting, predicateScope, objectFields)
  // objectui#12619 — the owner `ObjectKanban` resolved for this card, when the
  // object has one (a package-local hand-off; see `KanbanCardOwner`).
  const owner = (card as { cardOwner?: KanbanCardOwner }).cardOwner

  return (
    // objectui#12883 — the list item and the control are two elements. The
    // card is a tab stop (dnd-kit's `tabIndex`), so it is a control a key
    // activates: a `button`, the role dnd-kit itself gives a draggable, whose
    // Enter and Space take the SAME `onCardClick` a pointer click takes. A
    // `button` cannot also be the `listitem` its `list` needs, so the item
    // wraps it — the APG shape for an activatable item in a list. The
    // description dnd-kit points `aria-describedby` at (objectui#12837) stays
    // on the focusable element, where it is read.
    <div role="listitem" aria-label={card.title}>
    <div ref={setNodeRef} style={style} {...(control ? attributes : {})} {...listeners} role={control ? 'button' : undefined} aria-label={control ? card.title : undefined}
      // objectui#12725 — names the card's record on its element, so a host
      // (the Studio canvas) can tell which card a click landed on.
      data-kanban-card={card.id}
      onClick={(e) => onCardClick?.(card, e)}
      onKeyDown={(e) => {
        // A key on something inside the card (a link a field renders) is that
        // element's own; only the card's own key opens it.
        if (!control || e.target !== e.currentTarget) return
        if (e.key === 'Enter') {
          e.preventDefault()
          onCardClick?.(card, e)
        } else if (e.key === ' ') {
          // A button activates on Space's release; held here, the press
          // would scroll the board. No sensor binds a key (the board builds
          // pointer and touch only), so Space is free.
          e.preventDefault()
        }
      }}
      onKeyUp={(e) => {
        if (!control || e.target !== e.currentTarget) return
        if (e.key === ' ') {
          e.preventDefault()
          onCardClick?.(card, e)
        }
      }}
    >
      {/* A card that is no control draws no pointer, no hover lift and no
          title hover (`group` drives the title's `group-hover:text-primary`). */}
      <Card className={cn("mb-2 border-border border-s-4 border-s-primary/40 bg-card/60 transition-all duration-300 touch-manipulation", control && "group hover:border-primary/40 hover:shadow-lg hover:shadow-primary/10", movable ? "cursor-grab active:cursor-grabbing" : opens && "cursor-pointer")} style={cardStyles}>
        {card.coverImage && (
          <div className="w-full h-32 overflow-hidden rounded-t-lg">
            <img
              src={card.coverImage}
              alt=""
              className="w-full h-full object-cover"
              loading="lazy"
            />
          </div>
        )}
        {/* objectui#12619 — the reduced side is restated at `sm:`. `sm:p-4`
            is emitted after `pb-2` / `pt-0`, so from `sm` up it padded the
            header's foot and the content's top back to 16px each: a 32px band
            between the title and the first field line on every card with
            field lines, which since objectui#12619 is every list-view card. */}
        <CardHeader className="p-2 sm:p-4 pb-2 sm:pb-2">
          {/* The title row exists only to place an owner's avatar beside the
              title (objectui#12619). A card with no owner draws its title
              exactly as before, with no wrapper, so a board without owners
              keeps its markup. */}
          {owner ? (
            <div className="flex items-start justify-between gap-2">
              <CardTitle className="min-w-0 text-xs sm:text-sm font-medium tracking-tight text-foreground group-hover:text-primary transition-colors leading-snug line-clamp-2">{card.title}</CardTitle>
              <Avatar className="size-6 shrink-0" title={owner.name} aria-label={owner.name} data-kanban-card-owner="">
                {owner.image && <AvatarImage src={owner.image} alt={owner.name} />}
                <AvatarFallback className="bg-primary/10 text-primary text-[10px] font-medium">
                  {ownerInitials(owner.name)}
                </AvatarFallback>
              </Avatar>
            </div>
          ) : (
            <CardTitle className="text-xs sm:text-sm font-medium tracking-tight text-foreground group-hover:text-primary transition-colors leading-snug line-clamp-2">{card.title}</CardTitle>
          )}
          {!(card.cardFieldCells && card.cardFieldCells.length > 0) && (card.cardSubtitle ?? card.description) && (
            <CardDescription className="text-xs text-muted-foreground line-clamp-2 sm:line-clamp-none">
              {card.cardSubtitle ?? card.description}
            </CardDescription>
          )}
        </CardHeader>
        {((card.cardFieldCells && card.cardFieldCells.length > 0) || (card.badges && card.badges.length > 0)) && (
          <CardContent className="p-2 sm:p-4 pt-0 sm:pt-0 space-y-1.5">
            {card.cardFieldCells && card.cardFieldCells.length > 0 && (
              // One line per card field, its label then its value
              // (objectui#12619). The values used to stand alone with the
              // label as a hover tooltip only, so a card read "Acme Corp ·
              // $150K" and a reader had to guess which column each value came
              // from; an amount and a probability, or two dates, cannot be
              // told apart by their type. The label is muted and keeps its
              // natural width; the value takes the rest and truncates.
              <dl className="space-y-1 text-xs">
                {card.cardFieldCells.map((cell) => (
                  <div
                    key={cell.field}
                    className="flex min-w-0 items-baseline gap-1.5 text-foreground/85"
                    title={cell.label || cell.field}
                  >
                    {showFieldLabels && <dt className="shrink-0 text-muted-foreground">{cell.label || cell.field}</dt>}
                    <dd className="min-w-0 flex-1 truncate">{cell.node}</dd>
                  </div>
                ))}
              </dl>
            )}
            {card.badges && card.badges.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {card.badges.map((badge, index) => (
                  <Badge
                    key={index}
                    variant={badge.colorClass ? "outline" : (badge.variant || "default")}
                    className={cn("text-xs font-normal", badge.colorClass)}
                    style={badge.colorStyle}
                  >
                    {badge.label}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        )}
        {/* objectstack#36423 — the card's foot: its open comment threads and
            its attachments, each only when the view asks it and above zero. */}
        {footer && (
          <div className="flex items-center gap-3 px-2 sm:px-4 pb-2 text-xs text-muted-foreground" data-kanban-card-footer="">
            {footer.comments !== undefined && (
              <span
                className="inline-flex items-center gap-1"
                data-kanban-card-comments={footer.comments}
                title={t('kanban.cardFooter.comments', { count: footer.comments })}
                aria-label={t('kanban.cardFooter.comments', { count: footer.comments })}
              >
                <MessageSquare className="size-3.5" aria-hidden="true" />
                {footer.comments}
              </span>
            )}
            {footer.attachments !== undefined && (
              <span
                className="inline-flex items-center gap-1"
                data-kanban-card-attachments={footer.attachments}
                title={t('kanban.cardFooter.attachments', { count: footer.attachments })}
                aria-label={t('kanban.cardFooter.attachments', { count: footer.attachments })}
              >
                <Paperclip className="size-3.5" aria-hidden="true" />
                {footer.attachments}
              </span>
            )}
          </div>
        )}
      </Card>
    </div>
    </div>
  )
}

function QuickAddForm({ columnId, onAdd }: { columnId: string; onAdd: (columnId: string, title: string) => void }) {
  const { t } = useKanbanT()
  const [isAdding, setIsAdding] = React.useState(false)
  const [title, setTitle] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)

  const handleSubmit = () => {
    const trimmed = title.trim()
    if (trimmed) {
      onAdd(columnId, trimmed)
      setTitle('')
    }
    setIsAdding(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleSubmit()
    } else if (e.key === 'Escape') {
      setTitle('')
      setIsAdding(false)
    }
  }

  if (!isAdding) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="w-full mt-2 text-muted-foreground hover:text-foreground"
        onClick={() => {
          setIsAdding(true)
          setTimeout(() => inputRef.current?.focus(), 0)
        }}
      >
        <Plus className="h-4 w-4 me-1" />
        {t('kanban.addCard')}
      </Button>
    )
  }

  return (
    <div className="mt-2 space-y-2">
      <Input
        ref={inputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={handleKeyDown} 
        onBlur={handleSubmit}
        placeholder={t('kanban.cardTitlePlaceholder')}
        className="text-sm"
        autoFocus
      />
    </div>
  )
}

/**
 * The column-width contract, in ONE place, for BOTH board layouts.
 *
 * `KanbanBoardInner` derives `columnInlineStyle` from the board's own slot
 * (`useResizeObserver`) and hands the SAME object to both layouts: the flat
 * one through `KanbanColumnView`'s `columnStyle` prop, the swimlane one
 * straight onto the plain cells it paints itself. Where a container-derived
 * width is present the viewport-relative classes must step aside rather than
 * fight the inline value; where it is absent (SSR, or before the first
 * observation) they are the fallback.
 *
 * This is a shared function rather than a ternary copied per call site because
 * the swimlane layout has no column components to inherit the behaviour from.
 * The rule previously existed only on the flat path, so a swimlane board stayed
 * viewport-sized — `w-[85vw]` on every cell — while the docblock over
 * `columnInlineStyle` claimed those hard-coded classes had been replaced
 * (objectui#8508). Adding a layout means calling this, not re-deriving it.
 */
function columnWidthClasses(columnStyle?: React.CSSProperties): string {
  return columnStyle && columnStyle.width != null
    ? "shrink-0"
    : "w-[85vw] sm:w-80 shrink-0";
}

/** The width a collapsed lane occupies — a spine wide enough for its title. */
const COLLAPSED_COLUMN_WIDTH = 56

/**
 * The lane box — width classes AND inline width — for BOTH board layouts, with
 * the collapsed case folded in (objectui#9628).
 *
 * It wraps `columnWidthClasses` rather than replacing it: an expanded lane is
 * exactly what that function already decided, and the only thing added here is
 * what a COLLAPSED lane is. A collapsed lane always carries an explicit inline
 * width, so its class list is the bare `shrink-0` — the viewport-relative
 * fallback would otherwise paint an 85vw "collapsed" lane before the board's
 * first `useResizeObserver` reading.
 *
 * ⚠️ It has to be ONE function for the same reason `columnWidthClasses` does,
 * and the swimlane layout makes the reason sharper: that layout paints the
 * column-title row and each lane's content row as two independent scrollers
 * whose `scrollLeft` is synced (objectui#8448), and equal `scrollLeft` is equal
 * ALIGNMENT only while both rows give a given column the same width
 * (objectui#8797). A collapsed column that narrowed in one row and not the
 * other would put every title past it over the wrong column. Both rows call
 * this; neither computes a width of its own.
 */
function laneBox(
  columnStyle: React.CSSProperties | undefined,
  collapsed: boolean,
): { className: string; style: React.CSSProperties | undefined } {
  return collapsed
    ? { className: "shrink-0", style: { ...columnStyle, width: COLLAPSED_COLUMN_WIDTH } }
    : { className: columnWidthClasses(columnStyle), style: columnStyle }
}

/** Han, kana and Hangul: scripts whose glyphs stand upright in vertical text. */
const UPRIGHT_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

/**
 * How a COLLAPSED lane's title runs down its narrow spine.
 *
 * A Latin title reads bottom-to-top, the book-spine convention: vertical-rl
 * lays it top-to-bottom and the 180° turn flips it. That same turn stands
 * every CJK glyph on its head — vertical-rl already sets Han, kana and Hangul
 * upright, so the rotation is what made 「已取消」 unreadable. A title in one of
 * those scripts drops the turn and sets EVERY glyph upright
 * (`text-orientation: upright`), so a mixed title such as 「Q3 已取消」 runs
 * down the spine as one column instead of turning its Latin run sideways.
 */
function collapsedTitleClass(title: string): string {
  return UPRIGHT_SCRIPT.test(title)
    ? "[writing-mode:vertical-rl] [text-orientation:upright]"
    : "[writing-mode:vertical-rl] rotate-180"
}

/**
 * The lane heading, as a disclosure when the lane declared `collapsed`
 * (objectui#9628).
 *
 * ## Why the heading itself is the control
 *
 * The button's accessible name is the lane title, so no new user-facing string
 * enters the product and no catalogue gains a key — the same reason the
 * swimlane rows' own collapse control carries its lane name. It is the
 * `heading > button` disclosure shape, which is valid HTML (a `<button>` is
 * phrasing content inside the heading) and leaves the `id` every board consumer
 * reads on the `<h3>`.
 *
 * ## ⚠️ Why the affordance is conditional
 *
 * `collapsible` is the AUTHORED value, not the live one: a lane the author did
 * not declare `collapsed: true` on renders exactly the heading it rendered
 * before this card — no button, same DOM — so every existing board and every
 * pin over one is untouched, and an authored `collapsed: false` stays
 * indistinguishable from an omitted key rather than quietly minting a control.
 */
function LaneHeading({
  column,
  collapsed,
  collapsible,
  onToggle,
  className,
}: {
  column: KanbanColumn
  collapsed: boolean
  collapsible: boolean
  onToggle: () => void
  className?: string
}) {
  // ⚠️ A lane with no disclosure renders the title EXACTLY as it did before
  // objectui#9628 — bare text where the caller already owns the element, a
  // single `<span>` where the caller passed one's classes. Wrapping it in one
  // more element unconditionally is not cosmetic: `laneCountHonesty-8307`
  // locates the count badge as the first `<span>` beside the `<h3>`, and an
  // extra span inside the heading hands that locator the title instead.
  if (!collapsible) {
    return className ? <span className={className}>{column.title}</span> : <>{column.title}</>
  }
  return (
    <button
      type="button"
      className={cn(
        "inline-flex items-center gap-1 min-w-0 hover:text-foreground transition-colors",
        collapsed && "flex-col",
        className,
      )}
      aria-expanded={!collapsed}
      onClick={onToggle}
    >
      <span
        aria-hidden="true"
        className={cn("text-[10px] transition-transform shrink-0", collapsed ? "" : "rotate-90")}
      >
        ▶
      </span>
      <span className={cn("truncate", collapsed && collapsedTitleClass(column.title))}>
        {column.title}
      </span>
    </button>
  )
}

/**
 * How a lane count is WRITTEN, in ONE place, for every header on this board.
 *
 * The number handed in is `col.cards.length` — the count of fetched rows that
 * fell into this lane. The fetch is windowed at a real `$top` (objectui#4025),
 * and the board groups what came back, so over any object with more rows than
 * the window that number is not the size of the group: every lane is short,
 * the lanes sum to the window, and the result is CREDIBLE — 77 / 19 / 2 reads
 * as a plausible funnel against a true 88 / 46 / 28 / 14 / 9 / 15, so nothing
 * prompts the reader to distrust it (`5591f03bd`).
 *
 * The fix is not a better number — this component does not have one, and
 * getting one means a server-side group-count aggregate over the whole
 * filtered set. The fix is to stop the number claiming to be something it is
 * not: `77+` says "at least 77", which is what a count over a window actually
 * establishes.
 *
 * ⚠️ The boundary case is deliberate. `countsAreWindowed` comes from
 * "the fetch came back with at least as many rows as it asked for", and a
 * board holding EXACTLY the window is indistinguishable from a truncated one
 * from this side of the wire — no client-side signal separates them without
 * asking the server a second question. So such a board renders `77+` for a
 * lane that really does hold 77. That is the safe half of the ambiguity:
 * "at least 77" is TRUE when the lane holds exactly 77, whereas the bare
 * "77" is FALSE whenever the board is in fact truncated. The marker is
 * conservative; it is never wrong.
 *
 * A shared function rather than a template literal repeated per header,
 * because this board paints lane counts from three places (the flat column
 * header, and the swimlane layout's column-title row and lane rows) and a
 * count that is honest on one layout and bare on another is the same defect
 * with a smaller blast radius. Adding a header means calling this.
 */
function laneCountLabel(count: number, countsAreWindowed?: boolean): string {
  return countsAreWindowed ? `${count}+` : String(count)
}

/**
 * objectstack#37327 — a lane's count on a board its host hands one page of its
 * query to (`KanbanBoardProps.laneCounts`): the grouped read's whole count of
 * the lane, else the page's count marked as a floor. `null` when the board was
 * handed no such counts (absent), so the lane counts as before.
 *
 * A lane the read named no group for holds no record past the page: it is
 * `0` when it draws no card. One that draws cards the read did not count (a
 * write landed between the two reads) keeps its page count, marked. A whole
 * count below the cards drawn (the same race) reads as the cards drawn.
 */
function wholeLaneCount(
  laneCounts: Readonly<Record<string, number>> | null | undefined,
  laneId: string,
  cards: number,
): { count: number; atLeast: boolean } | null {
  if (laneCounts === undefined) return null
  if (laneCounts !== null && Object.prototype.hasOwnProperty.call(laneCounts, laneId)) {
    return { count: Math.max(cards, laneCounts[laneId]), atLeast: false }
  }
  if (laneCounts !== null && cards === 0) return { count: 0, atLeast: false }
  return { count: cards, atLeast: true }
}

/**
 * objectstack#37326 — a column's count on the swimlane layout, across every
 * swimlane: the whole lane's where the host hands them (`wholeLaneCount`),
 * else the cards it holds, marked over a windowed fetch (`laneCountLabel`).
 * The same figure the flat header writes, so the two layouts never disagree.
 */
function swimlaneColumnCount(
  laneCounts: Readonly<Record<string, number>> | null | undefined,
  column: { id: string | number; cards: readonly unknown[] },
  countsAreWindowed?: boolean,
): { count: number; atLeast: boolean } {
  return wholeLaneCount(laneCounts, String(column.id), column.cards.length)
    ?? { count: column.cards.length, atLeast: countsAreWindowed === true }
}

/** A count as a header writes it: `12`, or `12+` where it is a floor. */
function countText(count: { count: number; atLeast: boolean }): string {
  return `${count.count}${count.atLeast ? '+' : ''}`
}

/**
 * objectstack#37326 — may a swimlane row write the cards it holds as its
 * count, unmarked? No read groups by the swimlane field, so a row's count is
 * always the cards drawn. That is the whole count only when the board holds
 * every record of its query: not a windowed fetch, and, on a board its host
 * hands one page (`laneCounts`), only when the grouped read answered and every
 * lane it counted is drawn with all its records. Otherwise the row's count is
 * a floor and carries `+`.
 */
function swimlaneCountIsWhole(
  laneCounts: Readonly<Record<string, number>> | null | undefined,
  columns: ReadonlyArray<{ id: string | number; cards: readonly unknown[] }>,
  countsAreWindowed?: boolean,
): boolean {
  if (countsAreWindowed) return false
  if (laneCounts === undefined) return true
  if (laneCounts === null) return false
  const drawn = new Map(columns.map((col) => [String(col.id), col.cards.length]))
  for (const [laneId, count] of Object.entries(laneCounts)) {
    if (count > (drawn.get(laneId) ?? 0)) return false
  }
  return true
}

/**
 * objectstack#37844 — a swimlane row's whole count from the swimlane read
 * (`KanbanBoardProps.swimlaneCounts`), or `null` where it gives none and the
 * row falls back to its cards (`swimlaneCountIsWhole`). The no-value row
 * (`UNCATEGORIZED_LANE`) reads the read's no-value group (`''`), which holds
 * the records with no value and those storing an empty text, the same records
 * the row draws (`swimlaneKeyOf`). A
 * row the whole answer names no group for holds no record of the query when it
 * draws no card, and is a floor when it draws some (a write landed between the
 * two reads).
 */
function swimlaneRowCount(
  swimlaneCounts: Readonly<Record<string, number>> | null | undefined,
  lane: string,
  cards: number,
): { count: number; atLeast: boolean } | null {
  if (!swimlaneCounts) return null
  return wholeLaneCount(swimlaneCounts, lane === UNCATEGORIZED_LANE ? '' : lane, cards)
}

/**
 * What a lane header shows IN PLACE OF its count while the board's records
 * have not settled (objectstack#30431).
 *
 * A lane count is a claim about the data, the same claim "No cards" makes, and
 * before the records settle the only number this board holds is the length of
 * an array nothing has filled yet. Drawn, that number is `0` on every lane.
 * Measured on cloud's two-plane stack: a board opened right after publish,
 * under a list view whose own count had already answered, showed footer
 * 「12 条记录」 over lanes reading 0 / 0 / 0 / 0 for as long as its lane
 * queries were in flight, then 2 / 4 / 2 / 3. "Pending" and "this lane holds
 * nothing" were the same pixels.
 *
 * So the count waits for what the empty state waits for — `recordsSettled`
 * (objectui#8827) — at every header that writes one. The badge itself stays,
 * at its size, so the header does not reflow when the number lands. The
 * marker is decorative (`aria-hidden`); the lane it sits in carries
 * `aria-busy`, which is what assistive technology reads. No new string.
 */
function LaneCountPending() {
  return (
    <span
      aria-hidden="true"
      data-kanban-lane-count-pending=""
      className="inline-block h-2 w-2.5 rounded-sm bg-muted-foreground/30 animate-pulse"
    />
  )
}

/**
 * A column's total of the view's `summarizeField`, painted beside its count
 * (objectui#11629). Renders nothing when the board declares no
 * `summarizeField` (no provider), so every other header is unchanged.
 *
 * The total covers the cards the lane holds — the rows the board loaded — and
 * says so the way the count does: over a windowed fetch it carries the same
 * `+` the count carries (`laneCountLabel`), so a total over a window never
 * reads as the total of the group. A lane holding a value that is not a number
 * shows no total (`sumLaneField` answers `null`), never `NaN`.
 *
 * The field's label is the tooltip and the screen-reader name, and a `Sigma`
 * glyph (hidden from assistive technology) tells the total from the count
 * badge beside it, so no new user-facing string enters the product.
 *
 * objectstack#37327 — on a board its host hands one page of its query to, the
 * total is the grouped lane read's `SUM` over every record of the lane
 * (`KanbanColumnSummary.figures`). Until that read answers, or where it cannot
 * (no door, a refusal, a partial answer), the total is the page's, marked `+`.
 *
 * objectstack#44733 — over a measure whose unit each record names
 * (`KanbanColumnSummary.unitOf`), a lane of one unit totals in that unit and a
 * lane of more than one shows no total (ADR-0144 D6, ADR-0158 U7 R1). A whole
 * lane the read found mixed stays without one, also where the page's cards
 * share a unit.
 */
function LaneTotal({
  laneId,
  cards,
  countsAreWindowed,
  className,
}: {
  /** The lane's id, to read its whole figure by. Absent: the cards' sum. */
  laneId?: string
  cards: KanbanCard[]
  countsAreWindowed?: boolean
  className?: string
}) {
  const summary = useKanbanColumnSummary()
  // objectstack#36370 — the view's lane statistic is drawn at the foot.
  if (!summary || summary.placement === 'foot') return null
  const whole =
    summary.figures && laneId !== undefined
      ? laneFigureOf(summary.figures, laneId, 'sum', cards.length > 0)
      : null
  const wholeTotal = typeof whole === 'number' ? whole : null
  const total = wholeTotal ?? sumLaneField(cards, summary.field)
  if (total === null) return null
  const wholeUnit = laneId !== undefined ? summary.units?.[laneId] : undefined
  const unit = wholeTotal === null && wholeUnit !== null && summary.unitOf
    ? laneUnitOfCards(cards, summary.field, summary.unitOf)
    : wholeUnit
  if (unit === null) return null
  const marked = wholeTotal === null && (countsAreWindowed || (summary.figures !== undefined && laneId !== undefined))
  return (
    <span
      className={cn("inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground tabular-nums whitespace-nowrap", className)}
      title={summary.label}
      data-kanban-lane-total=""
    >
      <Sigma aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span className="sr-only">{`${summary.label} `}</span>
      {summary.renderTotal(total, unit)}
      {marked ? '+' : null}
    </span>
  )
}

/**
 * objectstack#36370 — the view's lane statistic (`kanban.summary`), at the
 * lane's foot: its calculation's name and its figure, 「Sum · Amount
 * ¥1,200」. A count over a lane the board pages for itself is the server's
 * count of the lane, and carries the windowed `+` where that is a floor.
 *
 * objectstack#36520 — a `sum`, `avg`, `min` or `max` covers every record of
 * the lane: the server lane read's figure (`KanbanColumnSummary.figures`),
 * never one added up over the cards the lane has loaded, on every board that
 * queries its own cards. objectstack#36871 — and on a board whose host hands
 * it its cards together with the query they came from (`laneStatisticQuery`):
 * `ListView` hands a board whose lanes it does not know before the query
 * (lanes over a lookup field) one page of rows and that query, so its figures
 * are the whole lane's too, never the page's. Only over cards a host hands in
 * WITHOUT its query (rows handed in whole) is a `sum` added up here, and the
 * other three draw nothing there. objectstack#37326 — a board drawn in
 * swimlanes (a view with grouping, or `swimlaneField`) draws it once per
 * column, in a foot row under every swimlane (the swimlane layout's
 * `data-kanban-swimlane-foot` row): the figure is the column's across every
 * swimlane, the one the flat board draws. No read groups by the swimlane
 * field, so no cell draws one of its own.
 * Renders nothing without the statistic, or while the figure is pending or
 * unknowable, or over a lane of more than one unit (see `LaneTotal`).
 */
function LaneFootStatistic({
  laneId,
  cards,
  count,
}: {
  laneId: string
  cards: KanbanCard[]
  /** The lane's count as its header writes it, for a `count`. */
  count: { count: number; atLeast: boolean }
}) {
  const summary = useKanbanColumnSummary()
  if (!summary || summary.placement !== 'foot' || !summary.type) return null
  const type = summary.type
  const isCount = type === 'count'
  const value = isCount
    ? count.count
    : summary.figures !== undefined
      ? summary.figures === null ? null : laneFigureOf(summary.figures, laneId, type, count.count > 0)
      : type === 'sum' ? sumLaneField(cards, summary.field) : null
  if (value === null) return null
  const unit = summary.figures !== undefined
    ? summary.units?.[laneId]
    : summary.unitOf && laneUnitOfCards(cards, summary.field, summary.unitOf)
  if (unit === null) return null
  const name = isCount ? summary.typeLabel : `${summary.typeLabel} · ${summary.label}`
  return (
    <div
      className="flex items-center justify-between gap-2 border-t border-border/40 px-3 sm:px-4 py-1.5 text-xs text-muted-foreground tabular-nums"
      data-kanban-lane-statistic=""
    >
      <span className="truncate" title={name}>{name}</span>
      <span className="shrink-0 font-medium text-foreground/85">
        {summary.renderTotal(value, unit)}
        {isCount && count.atLeast ? '+' : null}
      </span>
    </div>
  )
}

/**
 * objectstack#36370 — the lane header's 「+」 and 「⋯」, drawn only where the
 * host asked for the lane menu (`KanbanLaneMenu.ts`). 「+」 opens the host's
 * create form with this lane's value filled in; 「⋯」 collapses the lane (the
 * reader's own, in this browser) or hides it (the view's lanes, in the list's
 * draft). The `Uncategorized` lane has no value to fill in or to hide, so it
 * offers the collapse alone.
 */
function LaneHeaderActions({
  column,
  collapsed,
  onToggleCollapse,
}: {
  column: KanbanColumn
  collapsed: boolean
  onToggleCollapse?: () => void
}) {
  const { t } = useKanbanT()
  const laneMenu = useKanbanLaneMenu()
  if (!laneMenu) return null
  const laneId = String(column.id)
  const takesActions = laneMenu.laneTakesActions(laneId)
  const create = takesActions ? laneMenu.onCreateInLane : undefined
  const hide = takesActions ? laneMenu.onHideLane : undefined
  return (
    <div className="flex items-center" data-kanban-lane-actions="">
      {create && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          aria-label={t('kanban.laneMenu.createIn', { column: column.title })}
          title={t('kanban.laneMenu.createIn', { column: column.title })}
          onClick={() => create(laneId)}
          data-kanban-lane-create=""
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
            aria-label={t('kanban.laneMenu.actions', { column: column.title })}
            title={t('kanban.laneMenu.actions', { column: column.title })}
            data-kanban-lane-menu=""
          >
            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[10rem]">
          {onToggleCollapse && (
            <DropdownMenuItem onSelect={() => onToggleCollapse()} data-kanban-lane-menu-collapse="">
              {collapsed
                ? <UnfoldHorizontal className="me-2 h-3.5 w-3.5" aria-hidden="true" />
                : <FoldHorizontal className="me-2 h-3.5 w-3.5" aria-hidden="true" />}
              {collapsed ? t('kanban.laneMenu.expand') : t('kanban.laneMenu.collapse')}
            </DropdownMenuItem>
          )}
          {hide && (
            <DropdownMenuItem onSelect={() => hide(laneId)} data-kanban-lane-menu-hide="" className="items-start">
              <EyeOff className="me-2 mt-0.5 h-3.5 w-3.5" aria-hidden="true" />
              {/* objectstack#36370 — the view's lanes pick lanes, not records
                  (#28211): a hidden lane's cards show under Uncategorized,
                  and the item says so. */}
              <span className="flex flex-col">
                <span>{t('kanban.laneMenu.hide')}</span>
                <span className="text-xs text-muted-foreground" data-kanban-lane-menu-hide-hint="">{t('kanban.laneMenu.hideHint')}</span>
              </span>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/**
 * objectstack#36370 — the 「+ New」 row of an empty lane, under the same
 * conditions as the header's 「+」.
 */
function LaneCreateRow({ column }: { column: KanbanColumn }) {
  const { t } = useKanbanT()
  const laneMenu = useKanbanLaneMenu()
  const laneId = String(column.id)
  const create = laneMenu && laneMenu.laneTakesActions(laneId) ? laneMenu.onCreateInLane : undefined
  if (!create) return null
  return (
    <button
      type="button"
      onClick={() => create(laneId)}
      aria-label={t('kanban.laneMenu.createIn', { column: column.title })}
      className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-start text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-kanban-lane-create-row=""
    >
      <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {t('kanban.laneMenu.create')}
    </button>
  )
}

function KanbanColumnView({
  column,
  cards,
  onCardClick,
  quickAdd,
  onQuickAdd,
  conditionalFormatting,
  objectFields,
  columnStyle,
  suppressEmptyPlaceholder,
  countsAreWindowed,
  laneCounts,
  collapsed,
  dropBlocked,
  dropBlockedReason,
  onToggleCollapse,
}: {
  column: KanbanColumn
  cards: KanbanCard[]
  onCardClick?: (card: KanbanCard, event?: KanbanCardActivationEvent) => void
  quickAdd?: boolean
  onQuickAdd?: (columnId: string, title: string) => void
  conditionalFormatting?: KanbanConditionalFormattingRule[]
  /** Object field definitions — see `getCardStyles` (objectui#3501). */
  objectFields?: unknown
  /** Container-aware width override from useResizeObserver in KanbanBoardInner. */
  columnStyle?: React.CSSProperties
  /**
   * When the board is globally empty (every column has zero cards), the
   * parent renders a single page-level Empty banner and asks each column
   * to suppress its own dashed "No cards" placeholder so the screen
   * doesn't read as N redundant copies of the same message.
   */
  suppressEmptyPlaceholder?: boolean
  /** The cards handed in are a fetched window — see `laneCountLabel` (`5591f03bd`). */
  countsAreWindowed?: boolean
  /** Each lane's whole count on a board handed one page — see `KanbanBoardProps.laneCounts`. */
  laneCounts?: Readonly<Record<string, number>> | null
  /**
   * Whether this lane renders collapsed right now — the authored
   * `KanbanColumn.collapsed` until the viewer says otherwise (objectui#9628).
   * The board owns that resolution; this component only paints it.
   */
  collapsed?: boolean
  /**
   * The card being dragged may not enter this lane (#25933,
   * {@link KanbanBoardProps.canDropCard}): the lane is dimmed and draws no
   * drop highlight. A drop here is refused by the board's drag-end handler.
   */
  dropBlocked?: boolean
  /**
   * Why the lane refuses the dragged card (#27099) — set together with
   * `dropBlocked`, and only then. It titles the lane and is what the lane's
   * `aria-describedby` reads.
   */
  dropBlockedReason?: string
  /**
   * Toggles the lane's collapse. Present only on a lane that DECLARED
   * `collapsed: true`, and its presence is what puts the disclosure in the
   * heading — see `LaneHeading`.
   */
  onToggleCollapse?: () => void
}) {
  const { t } = useKanbanT()
  const safeCards = cards || [];
  const { setNodeRef, isOver: pointerOver } = useSortable({
    id: column.id,
    data: {
      type: "column",
    },
  })
  // A lane the dragged card may not enter never claims the drop (#25933).
  const isOver = pointerOver && !dropBlocked
  // The element the blocked lane's `aria-describedby` names (#27099).
  const dropReasonId = React.useId()

  // objectui#12619 — a lane the board pages for itself carries the server's
  // count of its records and a "Load more" while it holds more than it drew.
  // A lane with no page is a lane of the board's one query, drawn as before.
  const lanePaging = useKanbanLanePaging()
  const lanePage = lanePaging?.pages[String(column.id)]
  const pagedCount = lanePage ? laneCount(lanePage, safeCards.length) : null
  // objectstack#37327 — a lane of a board handed one page of its query writes
  // the grouped read's whole count, and its page count marked `+` while the
  // read has not answered or cannot (see `KanbanBoardProps.laneCounts`).
  // Read beside a lane page too (objectstack#37517): that board's lanes carry
  // a page for their "Load more", and a lane none of whose records is on the
  // board still says so. `laneCounts` is set only on a board handed one page,
  // which never pages its lanes itself, so a self-paged lane reads `null` here.
  const hostCount = wholeLaneCount(laneCounts, String(column.id), safeCards.length)
  const laneCountOf = pagedCount ?? hostCount
  // A lane that holds records none of which is on the page draws that, never
  // "No cards" under a count above zero.
  const notLoaded = safeCards.length === 0 && hostCount !== null && !hostCount.atLeast && hostCount.count > 0
  // objectstack#30431 — no count before the records settle; see `LaneCountPending`.
  const countPending = !useKanbanRecordsSettled()
  const laneCountText = countPending
    ? <LaneCountPending />
    : laneCountOf
      ? `${laneCountOf.count}${laneCountOf.atLeast ? '+' : ''}`
      : laneCountLabel(safeCards.length, countsAreWindowed)
  // A lane total over a lane that holds more than it drew is a total of what
  // it drew, so it carries the `+` the windowed count carries.
  const laneTotalPartial = countsAreWindowed || lanePage?.hasMore === true || hostCount?.atLeast === true

  const isLimitExceeded = column.limit && (laneCountOf ? laneCountOf.count : safeCards.length) >= column.limit

  // When the parent passes inline width, drop the viewport-relative classes
  // so they don't fight with the container-derived value. A collapsed lane
  // takes its own width instead. Shared with the swimlane layout's own cells —
  // see `laneBox`.
  const isCollapsed = collapsed === true
  const box = laneBox(columnStyle, isCollapsed);

  // Stage progress indicator: the colored top stripe was distracting on
  // boards with many columns ("rainbow stripe" effect). The lane border
  // and header `border-b` are sufficient for scannability; the **cards**
  // should be the loudest thing on screen — Linear / HubSpot pattern.

  return (
    <div
      ref={setNodeRef}
      role="group"
      aria-label={column.title}
      aria-busy={countPending || undefined}
      aria-disabled={dropBlocked || undefined}
      data-kanban-drop-blocked={dropBlocked ? "" : undefined}
      title={dropBlocked ? dropBlockedReason : undefined}
      aria-describedby={dropBlocked && dropBlockedReason ? dropReasonId : undefined}
      style={box.style}
      className={cn(
        "relative flex flex-col rounded-xl border border-border/60 bg-muted/15 snap-start max-h-full min-h-0 transition-all duration-200 shadow-sm hover:shadow-md overflow-hidden",
        box.className,
        // P2-5: when a card is being dragged over this column, highlight the
        // whole column so users can see exactly which lane will receive the
        // drop. This is critical for empty columns where there's no card
        // gap-indicator from SortableContext to show drop position.
        isOver && "ring-2 ring-primary/60 bg-primary/5",
        dropBlocked && "opacity-40",
        column.className
      )}
    >
      {dropBlocked && dropBlockedReason && (
        <span id={dropReasonId} className="sr-only">{dropBlockedReason}</span>
      )}
      <div className={cn("border-b border-border/40", isCollapsed ? "px-1 py-3" : "px-3 sm:px-4 pt-3 pb-2.5")}>
        <div className={cn("flex gap-2", isCollapsed ? "flex-col items-center" : "items-center justify-between")}>
          <h3 id={`kanban-col-${column.id}`} className={cn("text-xs font-medium tracking-tight truncate text-foreground/85 uppercase", isCollapsed && "min-w-0")}>
            <LaneHeading
              column={column}
              collapsed={isCollapsed}
              // objectstack#36370 — the host's lane menu collapses any lane, but
              // the heading discloses only a collapsed lane (to open it again)
              // and the lane the author made collapsible: an open lane keeps
              // the bare title, collapsing from its 「⋯」.
              collapsible={onToggleCollapse != null && (isCollapsed || column.collapsed === true)}
              onToggle={() => onToggleCollapse?.()}
            />
          </h3>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={cn(
                "inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-md text-xs font-medium tabular-nums",
                isLimitExceeded
                  ? "bg-destructive/10 text-destructive ring-1 ring-inset ring-destructive/30"
                  : "bg-muted/70 text-muted-foreground",
              )}
            >
              {laneCountText}
              {column.limit && <span className="text-muted-foreground/70 font-normal">{` / ${column.limit}`}</span>}
            </span>
            {isLimitExceeded && (
              <Badge variant="destructive" className="text-xs h-[20px] px-1.5">
                {t('kanban.laneFull')}
              </Badge>
            )}
            {/* A total over cards that have not arrived is the same false `0`. */}
            {!isCollapsed && !countPending && <LaneTotal laneId={String(column.id)} cards={safeCards} countsAreWindowed={laneTotalPartial} />}
            {!isCollapsed && <LaneHeaderActions column={column} collapsed={isCollapsed} onToggleCollapse={onToggleCollapse} />}
          </div>
        </div>
      </div>
      {/* A collapsed lane withholds its cards — that is what the authored
          `collapsed` asks for (objectui#9628). The lane BOX stays mounted and
          keeps `setNodeRef`, so it remains a drop target: a card dragged onto a
          collapsed lane still lands in it, and the count above updates. */}
      {!isCollapsed && (
      <ScrollArea className="flex-1 p-4">
        <SortableContext
          items={safeCards.map((c) => c.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-2" role="list" aria-label={t('kanban.columnCards', { column: column.title })}>
            {safeCards.length === 0 && !suppressEmptyPlaceholder && (
              <div
                className={cn(
                  "flex flex-col items-center justify-center py-6 rounded-md border-2 border-dashed transition-colors gap-1",
                  isOver
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border/40 text-muted-foreground/60"
                )}
              >
                {!isOver && quickAdd && onQuickAdd && (
                  <Plus className="h-3.5 w-3.5 opacity-60" aria-hidden />
                )}
                <span className="text-xs" {...(notLoaded ? { 'data-kanban-lane-not-loaded': '' } : {})}>
                  {isOver ? '↓ ' : ''}{notLoaded ? t('kanban.notLoaded', { count: hostCount?.count ?? 0 }) : t('kanban.noCards')}
                </span>
              </div>
            )}
            {safeCards.map((card) => (
              <SortableCard key={card.id} card={card} onCardClick={onCardClick} conditionalFormatting={conditionalFormatting} objectFields={objectFields} />
            ))}
          </div>
        </SortableContext>
        {safeCards.length === 0 && !countPending && <LaneCreateRow column={column} />}
        {/* objectui#12619 — the next page of this lane, at its foot. */}
        {lanePaging && lanePage?.hasMore && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full mt-2 text-muted-foreground hover:text-foreground"
            disabled={lanePage.loading}
            aria-busy={lanePage.loading || undefined}
            onClick={() => lanePaging.loadMore(String(column.id))}
            data-kanban-load-more=""
          >
            {t('kanban.loadMore')}
          </Button>
        )}
        {quickAdd && onQuickAdd && (
          <QuickAddForm columnId={column.id} onAdd={onQuickAdd} />
        )}
      </ScrollArea>
      )}
      {!isCollapsed && !countPending && (
        <LaneFootStatistic
          laneId={String(column.id)}
          cards={safeCards}
          count={laneCountOf ?? { count: safeCards.length, atLeast: countsAreWindowed === true }}
        />
      )}
    </div>
  )
}

/** Bridge wrapper that reads the ObjectUI DnD context and injects it into KanbanBoardInner. */
function DndBridge({ children }: { children: (dnd: ReturnType<typeof useDnd>) => React.ReactNode }) {
  const dnd = useDnd()
  return <>{children(dnd)}</>
}

const titledOr = (text: string | undefined, fallback: string): string =>
  typeof text === 'string' && text.trim() !== '' ? text : fallback

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as PromiseLike<unknown> | null)?.then === 'function'
}

/**
 * The sentence a settled move speaks (objectui#13054): the refusal the mover
 * showed the user, word for word; nothing for a move waiting on more input
 * (its dialog speaks for it); otherwise the move.
 */
function moveOutcomeSentence(outcome: unknown, movedSentence: string): string | null {
  const o = outcome as Partial<{ kind: string; message: unknown }> | null | undefined
  if (o?.kind === 'refused') return typeof o.message === 'string' && o.message.trim() !== '' ? o.message : null
  if (o?.kind === 'deferred') return null
  return movedSentence
}

export default function KanbanBoard({ columns, onCardMove, onCardGrab, onCardClick, className, quickAdd, onQuickAdd, coverImageField, conditionalFormatting, objectFields, swimlaneTargetDef, swimlaneLevelText, swimlaneField, countsAreWindowed, laneCounts, swimlaneCounts, cardsMovable = true, rowOpensRecord = true, canDropCard, dropBlockedReason, onLaneRowsChange }: KanbanBoardProps) {
  const hasDnd = useHasDndProvider()

  if (hasDnd) {
    return (
      <KanbanCardsMovable.Provider value={cardsMovable}>
      <KanbanCardsOpenRecord.Provider value={rowOpensRecord}>
        <DndBridge>
          {(dnd) => <KanbanBoardInner columns={columns} onCardMove={onCardMove} onCardGrab={onCardGrab} onCardClick={onCardClick} className={className} dnd={dnd} quickAdd={quickAdd} onQuickAdd={onQuickAdd} coverImageField={coverImageField} conditionalFormatting={conditionalFormatting} objectFields={objectFields} swimlaneTargetDef={swimlaneTargetDef} swimlaneLevelText={swimlaneLevelText} swimlaneField={swimlaneField} countsAreWindowed={countsAreWindowed} laneCounts={laneCounts} swimlaneCounts={swimlaneCounts} canDropCard={canDropCard} dropBlockedReason={dropBlockedReason} onLaneRowsChange={onLaneRowsChange} />}
        </DndBridge>
      </KanbanCardsOpenRecord.Provider>
      </KanbanCardsMovable.Provider>
    )
  }

  return (
    <KanbanCardsMovable.Provider value={cardsMovable}>
      <KanbanCardsOpenRecord.Provider value={rowOpensRecord}>
      <KanbanBoardInner columns={columns} onCardMove={onCardMove} onCardGrab={onCardGrab} onCardClick={onCardClick} className={className} dnd={null} quickAdd={quickAdd} onQuickAdd={onQuickAdd} coverImageField={coverImageField} conditionalFormatting={conditionalFormatting} objectFields={objectFields} swimlaneTargetDef={swimlaneTargetDef} swimlaneLevelText={swimlaneLevelText} swimlaneField={swimlaneField} countsAreWindowed={countsAreWindowed} laneCounts={laneCounts} swimlaneCounts={swimlaneCounts} canDropCard={canDropCard} dropBlockedReason={dropBlockedReason} onLaneRowsChange={onLaneRowsChange} />
    </KanbanCardsOpenRecord.Provider>
      </KanbanCardsMovable.Provider>
  )
}

function KanbanBoardInner({ columns, onCardMove, onCardGrab, onCardClick, className, dnd, quickAdd, onQuickAdd, coverImageField: _coverImageField, conditionalFormatting, objectFields, swimlaneTargetDef, swimlaneLevelText, swimlaneField, countsAreWindowed, laneCounts, swimlaneCounts, canDropCard, dropBlockedReason, onLaneRowsChange }: KanbanBoardProps & { dnd: ReturnType<typeof useDnd> | null }) {
  const { t } = useKanbanT()
  // The prefix of each swimlane cell's drop-reason element id (#27099).
  const dropReasonIdBase = React.useId()
  const [activeCard, setActiveCard] = React.useState<KanbanCard | null>(null)

  /**
   * objectui#8827 — have the records this board is drawing SETTLED?
   *
   * Read from a package-private context (`ObjectKanban` provides it, the
   * schema-only `kanban-ui` entry has no provider and gets the settled
   * default). It gates the two places below that say "No cards", because both
   * of them are assertions ABOUT THE DATA and this component is reachable —
   * through `KanbanRenderer`'s `React.lazy` boundary — before the data exists.
   * It gates the lane COUNTS for the same reason (objectstack#30431): every
   * header that writes a count writes `LaneCountPending` instead until the
   * records settle, since the number it holds before then is a `0` nobody
   * answered. ⛔ It gates nothing else: lanes, headers, cards and drop targets
   * all keep rendering while the rows are in flight. The full argument, the
   * measured reproduction and the settle contract live on the context.
   */
  const recordsSettled = useKanbanRecordsSettled()
  // objectstack#37326 — whether the swimlane layout draws its foot row.
  const columnSummary = useKanbanColumnSummary()

  /**
   * Container-aware column sizing — replaces hard-coded `w-[85vw] sm:w-80`
   * (viewport-relative) with a width derived from the board's own slot.
   * That way an embedded Kanban (in a panel, drawer, or pop-out window)
   * scales correctly without overflowing or wasting space.
   *
   * `boardRef` is on the wrapper that encloses BOTH layouts, and both read this
   * value: the flat layout passes it to `KanbanColumnView` as `columnStyle`,
   * the swimlane layout puts it on the header cells and lane cells it paints
   * itself. Until objectui#8508 only the flat path consumed it, so the sentence
   * above was true of one of the two layouts and an embedded swimlane board —
   * the panel/drawer/pop-out case this exists for — stayed viewport-sized.
   * Whichever layout a cell belongs to, its class list comes from
   * `columnWidthClasses(columnInlineStyle)` so the two cannot drift apart.
   */
  const boardRef = React.useRef<HTMLDivElement>(null);
  const { width: boardWidth } = useResizeObserver(boardRef);
  const columnInlineStyle = React.useMemo<React.CSSProperties>(() => {
    if (!boardWidth) return {};
    if (boardWidth < 480) return { width: Math.max(boardWidth - 32, 220) }; // 1-up
    if (boardWidth < 720) return { width: 280 };
    return { width: 320 };
  }, [boardWidth]);

  // Persist collapsed swimlane state per swimlaneField
  const storageKey = swimlaneField ? `objectui:kanban-collapsed:${swimlaneField}` : null
  const [collapsedLanes, setCollapsedLanes] = React.useState<Set<string>>(() => {
    if (!storageKey) return new Set()
    try {
      const stored = localStorage.getItem(storageKey)
      if (stored) {
        const parsed = JSON.parse(stored)
        if (Array.isArray(parsed)) return new Set(parsed.filter((v): v is string => typeof v === 'string'))
      }
    } catch { /* ignore corrupt data */ }
    return new Set()
  })
  
  /**
   * Per-LANE collapse — the authored `KanbanColumn.collapsed`, with the
   * viewer's own decision layered over it (objectui#9628).
   *
   * ⚠️ The authored value is not copied into state, and that is the whole
   * design. `columns` is re-derived on every data round-trip (`ObjectKanban`
   * re-buckets, so the lane objects are new on each pass), so a state seeded
   * from them and re-seeded on prop change would re-collapse a lane the viewer
   * had opened, every time the records refreshed — AGENTS.md #8's "state that
   * must survive a data refresh". Holding only the OVERRIDES and resolving
   * against the current prop keeps the viewer's decision and the author's
   * default independent, and depends on no object identity (#10).
   *
   * The override map is deliberately NOT persisted: the swimlane ROW collapse
   * beside it is keyed by `swimlaneField`, and a lane key that stable does not
   * exist here — a board has no identity of its own at this level. An authored
   * default that survives reload plus a per-view viewer override is the shape
   * the declaration describes.
   */
  //
  // objectstack#36370 — where the host asks for the lane menu
  // (`KanbanLaneMenu.ts`), every lane may be collapsed from its 「⋯」, and the
  // overrides ARE kept: the host names the board (`collapseKey`), so the
  // reader's choice is kept in this browser under that name and read back on
  // the next mount. Without the menu nothing here changes.
  const laneMenu = useKanbanLaneMenu()
  const collapseKey = laneMenu?.collapseKey
  const [laneCollapseOverrides, setLaneCollapseOverrides] = React.useState<ReadonlyMap<string, boolean>>(
    () => (laneMenu ? readCollapsedLanes(collapseKey) : new Map<string, boolean>()),
  )
  // Another board under the same mount (the host switched views): its own
  // choices, read during render as `syncedColumns` below is.
  const [overridesKey, setOverridesKey] = React.useState(collapseKey)
  if (overridesKey !== collapseKey) {
    setOverridesKey(collapseKey)
    setLaneCollapseOverrides(laneMenu ? readCollapsedLanes(collapseKey) : new Map<string, boolean>())
  }
  const isColumnCollapsed = React.useCallback(
    (col: KanbanColumn) => laneCollapseOverrides.get(String(col.id)) ?? col.collapsed === true,
    [laneCollapseOverrides],
  )
  const toggleColumnCollapse = React.useCallback((columnId: string, next: boolean) => {
    setLaneCollapseOverrides(prev => {
      const updated = new Map(prev)
      updated.set(String(columnId), next)
      return updated
    })
  }, [])
  // Kept after the state settles, never inside the updater (an updater may
  // run twice under StrictMode). Only a choice the reader made is written:
  // the first read is what the store already holds.
  const overridesTouched = React.useRef(false)
  React.useEffect(() => {
    if (!laneMenu || !overridesTouched.current) return
    writeCollapsedLanes(collapseKey, laneCollapseOverrides)
  }, [laneMenu, collapseKey, laneCollapseOverrides])
  const toggleLaneFromMenu = React.useCallback((column: KanbanColumn) => {
    overridesTouched.current = true
    toggleColumnCollapse(String(column.id), !isColumnCollapsed(column))
  }, [toggleColumnCollapse, isColumnCollapsed])

  // Ensure we always have valid columns with cards array
  const safeColumns = React.useMemo(() => {
    return (columns || []).map(col => ({
      ...col,
      cards: col.cards || []
    }));
  }, [columns]);

  // The board keeps its own copy of the columns, and that mirror STAYS: the
  // cross-column drag path writes it optimistically (`handleDragEnd` below), so
  // a card the user moved between columns is in its new column on screen before
  // any data round-trip carries that membership back — and on the ownership
  // where a parent owns the records, nothing re-renders this board until that
  // parent reflows. Deriving the mirror away would strand such a move.
  //
  // ⚠️ What the mirror no longer holds is card ORDER (objectui#8826). The
  // `columns` prop never carried order back, so an optimistic reorder was a
  // claim nothing could keep; the same-column branch below now leaves the
  // mirror alone, and the cross-column branch appends rather than honouring the
  // slot the card was dropped in. Order is whatever the data round-trip says.
  //
  // What does NOT stay is syncing it from a passive effect. An effect runs after
  // commit, so every prop-driven column change reached the DOM one commit late:
  // a board whose data resolved after mount painted a frame of headers with
  // empty lists before the cards appeared. Aligning during render instead makes
  // React re-run this component with the new state BEFORE it commits, so the
  // first painted frame that has headers already has the cards. This is React's
  // documented "adjusting state when a prop changes" pattern, and it keeps the
  // reset trigger byte-identical to the effect's (`safeColumns` identity), so
  // the rejected-move rollback of objectui#4138 still fires exactly as before.
  // objectui#8534.
  const [boardColumns, setBoardColumns] = React.useState<KanbanColumn[]>(safeColumns)
  const [syncedColumns, setSyncedColumns] = React.useState<KanbanColumn[]>(safeColumns)

  if (syncedColumns !== safeColumns) {
    setSyncedColumns(safeColumns)
    setBoardColumns(safeColumns)
  }

  // Compute swimlane rows when swimlaneField is provided: one per lane key
  // (`swimlaneKeyOf`), sorted by that key, each titled by the referenced
  // record's name when the value is an expanded reference (`lanesFromRecords`,
  // the column lanes' titling), by the country's name when it is a country code,
  // else by the key itself.
  const swimlaneDisplayField = swimlaneField ? swimlaneDisplayFieldOf(objectFields, swimlaneField) : undefined
  const displayLocale = useDisplayLocale()
  const swimlanes = React.useMemo(() => {
    if (!swimlaneField) return null
    const swimlaneDef = (objectFields as Record<string, unknown> | undefined)?.[swimlaneField]
    const allCards = boardColumns.flatMap(col => col.cards)
    const titles = new Map(
      lanesFromRecords(allCards, swimlaneField, swimlaneTargetDef, swimlaneDisplayField).map(lane => [lane.id, lane.title]),
    )
    const keys = new Set<string>()
    allCards.forEach(card => keys.add(swimlaneKeyOf(card[swimlaneField])))
    return Array.from(keys).sort().map(key => ({
      key,
      title: countryFieldText(swimlaneDef, key, displayLocale) ?? titles.get(key) ?? key,
    }))
  }, [boardColumns, objectFields, displayLocale, swimlaneField, swimlaneTargetDef, swimlaneDisplayField])
  const swimlaneOf = (card: KanbanCard) => swimlaneKeyOf(card[swimlaneField!])
  // The swimlane level's own heading and empty-group word, else none and the
  // board's own (`swimlaneLevelText`). Drawn text only.
  const swimlaneCaption = groupingLevelLabel(swimlaneLevelText, displayLocale)
  const emptySwimlaneLabel = groupingLevelEmptyLabel(swimlaneLevelText, displayLocale, t('kanban.uncategorized'))

  const toggleLane = React.useCallback((lane: string) => {
    setCollapsedLanes(prev => {
      const next = new Set(prev)
      if (next.has(lane)) next.delete(lane)
      else next.add(lane)
      if (storageKey) {
        try { localStorage.setItem(storageKey, JSON.stringify([...next])) } catch { /* quota exceeded */ }
      }
      return next
    })
  }, [storageKey])

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 200,
        tolerance: 5,
      },
    })
  )

  /**
   * The column the dragged card left, for the drop gate (#25933). Held only
   * while a drag is live; `null` otherwise, which leaves every lane open.
   */
  const [dragFromColumnId, setDragFromColumnId] = React.useState<string | null>(null)
  /** Whether the dragged card may NOT enter `columnId` — see {@link KanbanBoardProps.canDropCard}. */
  const isDropBlocked = (columnId: string): boolean =>
    canDropCard != null &&
    dragFromColumnId != null &&
    String(columnId) !== String(dragFromColumnId) &&
    !canDropCard(String(dragFromColumnId), String(columnId))
  /**
   * Why the dragged card may not enter `columnId` (#27099), or `undefined` for
   * a lane it may enter — see {@link KanbanBoardProps.dropBlockedReason}.
   */
  const dropBlockedReasonFor = (columnId: string): string | undefined => {
    if (!isDropBlocked(columnId)) return undefined
    const from = String(dragFromColumnId)
    const to = String(columnId)
    const reason = dropBlockedReason?.(from, to)
    if (reason) return reason
    const titleOf = (id: string) => boardColumns.find(col => String(col.id) === id)?.title ?? id
    return t('kanban.dropBlocked', { from: titleOf(from), to: titleOf(to) })
  }

  const handleDragStart = (event: DragStartEvent) => {
    const { active } = event
    const card = findCard(active.id as string)
    setActiveCard(card)
    setDragFromColumnId(card ? findColumnByCardId(card.id)?.id ?? null : null)
    if (card) onCardGrab?.(card.id)

    // Bridge to ObjectUI spec DnD system
    if (dnd && card) {
      const column = findColumnByCardId(card.id)
      if (column) {
        dnd.startDrag({ id: card.id, type: 'kanban-card', data: card, sourceId: column.id })
      }
    }
  }

  /**
   * The board's own move status region (objectui#13054). dnd-kit's live region
   * takes a sentence only from its own drag events, so nothing can write it
   * once the drop is over; the outcome of a move's write lands here instead,
   * as assertively as dnd-kit's region speaks.
   *
   * Each drop clears it and only the latest drop's answer may fill it, so a
   * slow answer to an earlier drop never speaks over a later one, and the same
   * sentence twice in a row is still a change a screen reader reads.
   */
  const [moveStatus, setMoveStatus] = React.useState('')
  const moveSeq = React.useRef(0)
  const moveStatusId = `KanbanMoveStatus-${React.useId()}`
  const announceMoveOutcome = (outcome: unknown, movedSentence: string) => {
    const seq = ++moveSeq.current
    setMoveStatus('')
    const speak = (settled: unknown) => {
      if (seq !== moveSeq.current) return
      const sentence = moveOutcomeSentence(settled, movedSentence)
      if (sentence !== null) setMoveStatus(sentence)
    }
    if (isThenable(outcome)) {
      // A mover that throws reports nothing it can stand behind: say nothing
      // rather than claim the move.
      outcome.then(speak, () => undefined)
    } else {
      speak(outcome)
    }
  }

  // A cancelled drag (Escape, or the pointer lost) moves nothing; it only has
  // to put the lanes the drop gate dimmed back to normal.
  const handleDragCancel = () => {
    setActiveCard(null)
    setDragFromColumnId(null)
    if (dnd) dnd.endDrag()
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    setActiveCard(null)
    setDragFromColumnId(null)

    if (!over) {
      if (dnd) dnd.endDrag()
      return
    }

    const activeId = active.id as string
    const overId = over.id as string

    if (activeId === overId) {
      if (dnd) dnd.endDrag()
      return
    }

    const activeColumn = findColumnByCardId(activeId)
    const overColumn = findColumnByCardId(overId) || findColumnById(overId)

    if (!activeColumn || !overColumn) {
      if (dnd) dnd.endDrag()
      return
    }

    // The lane the card was picked up from. A read during the drag may have
    // moved the card to another one (`activeColumn`) since.
    const fromColumnId = dragFromColumnId ?? activeColumn.id

    if (
      activeColumn.id !== overColumn.id &&
      fromColumnId !== overColumn.id &&
      canDropCard != null &&
      !canDropCard(String(fromColumnId), String(overColumn.id))
    ) {
      // A lane the drop gate closed (#25933): refused here, before any
      // optimistic move or write — the card stays in its column, and the
      // mover is not asked for a move the server is bound to refuse.
      if (dnd) dnd.endDrag()
      return
    }

    if (activeColumn.id === overColumn.id || fromColumnId === overColumn.id) {
      // Same-column drop: the board does NOTHING, deliberately (objectui#8826).
      //
      // Card ORDER is persisted nowhere. This branch notifies nobody, the
      // `onCardMove` consumer this board is given (`ObjectKanban`'s mover)
      // returns early when the source and target columns are equal, and the
      // write it would otherwise send carries the grouped field and no
      // positional key. There is no declared ordering slot in
      // `@objectstack/spec` to write one to.
      //
      // An optimistic `arrayMove` here therefore showed the user a success the
      // board cannot keep: the reorder landed on screen, nothing recorded it,
      // and the next prop change — a refetch, a poll, any data round-trip —
      // re-synced this mirror from `columns` and silently put the card back.
      // A drop that visibly returns the card to its position is duller and
      // TRUE: nothing is persisted, so nothing is shown as persisted.
      //
      // ⛔ Do not restore the reorder without an ordering slot to write it to.
      // Ruled on objectui#8826 (letter B); a spec card is that slot's entry.
    } else {
      // Moving between columns
      const activeCards = [...activeColumn.cards]
      const overCards = [...overColumn.cards]
      const activeIndex = activeCards.findIndex((c) => c.id === activeId)
      
      // Calculate target index: if dropping on column itself, append to end; otherwise insert at card position
      const isDroppingOnColumn = overId === overColumn.id
      const overIndex = isDroppingOnColumn 
        ? overCards.length 
        : overCards.findIndex((c) => c.id === overId)

      const [movedCard] = activeCards.splice(activeIndex, 1)
      // Membership moves; the landing POSITION is not claimed (objectui#8826).
      // `overIndex` is where the pointer was released. It is still handed to
      // `onCardMove` below — the prop's contract is unchanged — and the
      // consumer still discards it, so nothing persists it. Splicing the card
      // in at that slot painted a position the next data round-trip cannot
      // reproduce: the board re-buckets in record order, and on the ownership
      // that re-renders it snapped out of the dropped slot within the same
      // commit, while on the ownership that does not it sat in a slot no
      // reload would ever reproduce. Appending claims only what the board can
      // say for itself — the card is in this column now — and leaves the
      // position to the round-trip, which is the only thing that decides it.
      overCards.push(movedCard)

      setBoardColumns((prev) =>
        prev.map((col) => {
          if (col.id === activeColumn.id) {
            return { ...col, cards: activeCards }
          }
          if (col.id === overColumn.id) {
            return { ...col, cards: overCards }
          }
          return col
        })
      )

      // The move is announced when its write answers, never at the drop
      // (objectui#13054): `kanbanDndAnnouncements` says nothing for this drop.
      const movedSentence = t('kanban.dnd.moved', {
        card: titledOr(movedCard?.title, t('kanban.dnd.untitledCard')),
        column: titledOr(overColumn.title, t('kanban.dnd.unnamedColumn')),
      })
      const outcome = onCardMove ? onCardMove(activeId, fromColumnId, overColumn.id, overIndex) : undefined
      announceMoveOutcome(outcome, movedSentence)
    }

    // Bridge to ObjectUI spec DnD system
    if (dnd) dnd.endDrag(overColumn.id)
  }

  const findCard = React.useCallback(
    (cardId: string): KanbanCard | null => {
      for (const column of boardColumns) {
        const card = column.cards.find((c) => c.id === cardId)
        if (card) return card
      }
      return null
    },
    [boardColumns]
  )

  const findColumnByCardId = React.useCallback(
    (cardId: string): KanbanColumn | null => {
      return boardColumns.find((col) => col.cards.some((c) => c.id === cardId)) || null
    },
    [boardColumns]
  )

  const findColumnById = React.useCallback(
    (columnId: string): KanbanColumn | null => {
      return boardColumns.find((col) => col.id === columnId) || null
    },
    [boardColumns]
  )

  // Mobile: track which column is currently snapped into view so we can
  // render a compact dot indicator instead of the noisier "← Swipe to
  // navigate →" hint that used to live above the board.
  const flatScrollRef = React.useRef<HTMLDivElement | null>(null)
  const [activeColumnIndex, setActiveColumnIndex] = React.useState(0)
  React.useEffect(() => {
    const el = flatScrollRef.current
    if (!el) return
    const handle = () => {
      const colWidth = el.clientWidth
      if (colWidth <= 0) return
      // Right to left, `scrollLeft` counts down from 0.
      const idx = Math.round(Math.abs(el.scrollLeft) / colWidth)
      setActiveColumnIndex(Math.max(0, Math.min(boardColumns.length - 1, idx)))
    }
    handle()
    el.addEventListener('scroll', handle, { passive: true })
    return () => el.removeEventListener('scroll', handle)
  }, [boardColumns.length])

  /**
   * Open the board on its first column that holds a card (#27418).
   *
   * A phone shows one column at a time, so a pipeline whose first stages are
   * empty opened on an empty column and read as an empty board. On the FIRST
   * load only, the flat scroller brings the first non-empty column into view.
   * The column order is untouched, and a column already in view (the first
   * column holds cards, or a wide board shows several) is never scrolled to.
   *
   * ⛔ It never moves the board after the viewer did: any pointer, touch,
   * wheel or key input on the scroller ends it, and so does the first settled
   * load that holds a card, whether or not it scrolled. A board that settles
   * empty waits for its first card, unless the viewer moved first.
   *
   * It waits for `recordsSettled` (a column's cards are only a fact once the
   * rows have arrived) and for `boardWidth` (the columns take their final width
   * from it, so an offset read before it would land on the wrong column).
   */
  const initialColumnShownRef = React.useRef(false)
  React.useEffect(() => {
    const el = flatScrollRef.current
    if (!el) return
    const viewerMoved = () => { initialColumnShownRef.current = true }
    const events = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const
    for (const name of events) el.addEventListener(name, viewerMoved, { passive: true })
    return () => { for (const name of events) el.removeEventListener(name, viewerMoved) }
  }, [swimlaneField])
  React.useLayoutEffect(() => {
    if (initialColumnShownRef.current || !recordsSettled || !boardWidth) return
    const el = flatScrollRef.current
    if (!el) return
    const firstFilled = boardColumns.findIndex((col) => col.cards.length > 0)
    if (firstFilled < 0) return
    initialColumnShownRef.current = true
    const first = el.children[0]
    const target = el.children[firstFilled]
    if (firstFilled === 0 || !first || !target) return
    const box = el.getBoundingClientRect()
    const column = target.getBoundingClientRect()
    if (column.left >= box.left && column.right <= box.right) return
    // Move by the distance between the two columns, from wherever the snap
    // rests the first one (Chromium rests a phone board at `scrollLeft: 16`).
    el.scrollLeft += column.left - first.getBoundingClientRect().left
  }, [recordsSettled, boardWidth, boardColumns])

  /**
   * The swimlane board's single horizontal scroll position (objectui#8448).
   *
   * A ref, not state: this value must be readable from a `scroll` handler and
   * from a mount-time `ref` callback without re-rendering the board on every
   * scroll frame. Nothing renders from it.
   */
  const swimlaneScrollLeftRef = React.useRef(0)

  /**
   * Propagate one row's new position to every other row of the same board.
   *
   * Rows are found by attribute rather than collected into a ref, because a
   * plain `ref` callback is handed `null` on unmount and cannot say WHICH
   * element left; a DOM query is always the live set. `boardRef` scopes it to
   * this board, and the attribute is carried only by swimlane rows, so the flat
   * layout's own scroller can never be pulled along.
   *
   * The equality guards are what make this terminate. Assigning a `scrollLeft`
   * that a row already holds fires no `scroll` event, so the echo from the rows
   * this handler moves dies on its first hop; the shared-position guard on top
   * makes a second row reporting the same value a no-op rather than a second
   * pass. The one place a row can disagree is the extreme right edge: a lane row
   * carries ~10px more scrollable width than the header row (its `pr` plus the
   * lane's border), so a lane driven to its own maximum clamps the header to the
   * header's, whose echo then pulls the lanes back to it. That converges in one
   * hop and settles on the most restrictive row, which is the honest reading of
   * "one axis for the whole board".
   */
  const syncSwimlaneScroll = React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const source = event.currentTarget
    const next = source.scrollLeft
    if (next === swimlaneScrollLeftRef.current) return
    swimlaneScrollLeftRef.current = next
    const board = boardRef.current
    if (!board) return
    for (const row of board.querySelectorAll<HTMLElement>(`[${SWIMLANE_SCROLL_ROW_ATTR}]`)) {
      if (row !== source && row.scrollLeft !== next) row.scrollLeft = next
    }
  }, [])

  /**
   * Give a row that mounts LATE the board's current position.
   *
   * Expanding a collapsed lane mounts a fresh row at `scrollLeft: 0`; without
   * this it would render one lane's cells offset from every other lane's and
   * from the titles above them — the same defect, arriving by a different door.
   * The callback identity is stable, so React runs it once per mount and once
   * with `null` per unmount rather than on every render (which would reset the
   * position mid-scroll).
   */
  const adoptSwimlaneScroll = React.useCallback((el: HTMLDivElement | null) => {
    if (el && el.scrollLeft !== swimlaneScrollLeftRef.current) {
      el.scrollLeft = swimlaneScrollLeftRef.current
    }
  }, [])

  // What the drag live region speaks (objectui#12716): the card's title and
  // the column's label, never the record id or the option value dnd-kit's
  // default sentences read. The sentences read the columns this render drew,
  // which are the ones `handleDragEnd` resolves a drop against. The announcer
  // is held for the board's lifetime and keeps the memory a drag's sentences
  // share, so a rebuild of this object — here or on React's own account —
  // repeats no sentence (AGENTS.md #10).
  //
  // Each card's description (objectui#12837) replaces dnd-kit's default, which
  // told the reader to press the space bar and the arrow keys: the board has
  // no keyboard sensor, so neither key moves a card. The bundle sentence says
  // how a card moves today, by pointer or touch, and names no key.
  const [announceDnd] = React.useState(createKanbanDndAnnouncer)
  const dndAccessibility = React.useMemo(
    () => ({
      announcements: announceDnd(t, boardColumns),
      screenReaderInstructions: { draggable: t('kanban.dnd.instructions') },
    }),
    [announceDnd, t, boardColumns],
  )

  // objectstack#28461 — the cards each open lane draws, in the order it draws
  // them, for a host that steps through a lane (`onLaneRowsChange`). Keyed on
  // the lane ids, titles and card ids, never on an array's identity
  // (AGENTS.md #10): the board re-buckets into new arrays on every pass.
  const shownLanes: KanbanLaneRows[] = []
  if (onLaneRowsChange) {
    for (const col of boardColumns) {
      if (isColumnCollapsed(col)) continue
      const rows = swimlanes
        ? swimlanes
            .filter((lane) => !collapsedLanes.has(lane.key))
            .flatMap((lane) => col.cards.filter((card) => swimlaneOf(card) === lane.key))
        : col.cards
      if (rows.length > 0) shownLanes.push({ key: String(col.id), label: String(col.title ?? col.id), rows })
    }
  }
  const shownLanesKey = onLaneRowsChange
    ? JSON.stringify(shownLanes.map((lane) => [lane.key, lane.label, lane.rows.map((card) => card.id)]))
    : ''
  const shownLanesRef = React.useRef({ shownLanes, onLaneRowsChange })
  shownLanesRef.current = { shownLanes, onLaneRowsChange }
  React.useEffect(() => {
    if (!shownLanesKey) return
    shownLanesRef.current.onLaneRowsChange?.(shownLanesRef.current.shownLanes)
  }, [shownLanesKey])

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      accessibility={dndAccessibility}
    >
      <div ref={boardRef} className="flex flex-col min-w-0 min-h-0 h-full">
      {/* Mobile-only column indicator. Replaces the prior verbose
          "← Swipe to navigate →" caption with a low-noise dot row that
          also doubles as a position indicator. Hidden when there is only
          one column since the affordance is meaningless then. */}
      {boardColumns.length > 1 && (
        <div className="flex sm:hidden items-center justify-center gap-1.5 px-3 pb-2" aria-hidden>
          {boardColumns.map((col, i) => (
            <span
              key={col.id}
              className={cn(
                "h-1.5 rounded-full transition-all",
                i === activeColumnIndex ? "w-4 bg-foreground/70" : "w-1.5 bg-muted-foreground/30"
              )}
            />
          ))}
        </div>
      )}

      {(() => {
        const totalCardCount = boardColumns.reduce((sum, c) => sum + (c.cards?.length || 0), 0);
        // "This board holds no cards" — a fact about what was HANDED to this
        // component, true the instant it renders.
        //
        // ⚠️ It reads the CARDS and deliberately not the LANE COUNT
        // (objectui#9045). It used to also require more than one lane, which
        // made the announcement below unreachable on a zero-lane board and on
        // a one-lane board: `DataEmptyState` is the board's only
        // `aria-live` region, so on those two shapes assistive technology was
        // told nothing at all. A zero-lane board became authorable when
        // objectui#9021 made `ObjectKanbanSchema.groupBy` optional, as the
        // protocol declares it — which is what moved this from theoretical to
        // reachable. ⛔ The lane count never separated "still loading" from
        // "genuinely empty"; `recordsSettled` below is the conjunct that does,
        // and it is untouched by this.
        const isBoardEmpty = totalCardCount === 0;
        // "This board HAS no cards" — a fact about the DATA, which is only
        // knowable once the records have settled (objectui#8827). Before
        // #8827 the two were the same expression, so a board whose lazy chunk
        // won the race against its own fetch announced an empty result it had
        // not yet received. ⚠️ `recordsSettled` defaults to `true`, so a
        // genuinely empty board still paints this the moment it settles —
        // withholding it forever is the regression this must not trade for.
        const showEmptyState = isBoardEmpty && recordsSettled;
        return (
      <>
      {showEmptyState && (
        <div className="px-4 sm:px-6 pt-3">
          <DataEmptyState
            role="status"
            aria-live="polite"
            showIcon={false}
            className="rounded-lg border border-dashed border-border/60 bg-muted/10 py-8 gap-2 [&>h3]:text-sm [&>h3]:font-medium [&>h3]:text-foreground/80"
            title={t('kanban.noCards')}
            // ⛔ NO DESCRIPTION, deliberately (objectui#9170, maintainer ruling
            // 2026-09-12). This region's job is "no cards"; the lane count is
            // already on screen, and read aloud it is noise.
            //
            // It used to be composed by CONCATENATION — the lane count, a space,
            // then the pack's `kanban.columns` unit word, which is a bare plural
            // with no singular form. That was safe only while this region required
            // more than one lane, because the count could then never be 1.
            // Widening `isBoardEmpty` above is what made "1 columns" reachable
            // here, and this region is announced rather than merely printed.
            //
            // ⭐ Removing the number is what makes the bare plural safe BY
            // CONSTRUCTION, rather than by a predicate objectui#9169 had to remove
            // for the announcement to exist at all. ⛔ Do not put a count back in
            // any spelling: a number in this region needs a plural family across
            // ten packs, and that decision was taken the other way.
            // `residue-namespaces-3546.test.tsx` fails if one returns.
          />
        </div>
      )}
      {swimlanes ? (
        /* Swimlane (2D) layout — the region OWNS the vertical scroll (objectui#8449).
           It was `overflow-hidden`, which made the lanes below the fold
           UNREACHABLE rather than merely awkward: the region is a flex item of
           a height-bounded (`h-full`) board, and a non-`visible` overflow
           zeroes a flex item's automatic minimum size, so the region was
           already being shrunk to the board's height while its content stayed
           at full height — measured in Chromium at 1600x1000 with three lanes
           as `scrollHeight` 2104 against `clientHeight` 1000, with
           `document.documentElement` not scrollable either. Two of the three
           lanes had no gesture that reached them.

           `overflow-y-auto` puts the scroll where the overflow is and leaves
           the board a self-contained pane — the ruling's option A. Option B
           (drop the height bound, let the page scroll) was refused on blast
           radius: it changes what the component promises every embedder, and
           none were enumerated.

           ⚠️ The Y axis only. `overflow-x` stays `hidden` here so this does not
           become a second horizontal scroller competing with the ONE axis
           objectui#8448 settled on the header row and the lane rows. Pinned by
           `__tests__/swimlaneVerticalScroll-8449.test.tsx`. */
        <div className={cn("flex flex-col gap-2 px-4 sm:px-6 pb-3 sm:pb-4 min-w-0 overflow-x-hidden overflow-y-auto", className)} role="region" aria-label={t('kanban.swimlaneBoardLabel')}>
          {/* Column headers.
              This is a SECOND header implementation, parallel to the per-column
              `<h3 id={`kanban-col-${column.id}`}>` that `KanbanColumnView`
              renders. The two cannot be folded into one: this layout has no
              column components at all — every lane paints its own row of plain
              column cells — so the titles have to be drawn once, above every
              lane, instead of once per column.

              Having no column components is also why the width has to be
              applied by hand here: these cells and the lane cells below take it
              from `columnWidthClasses(columnInlineStyle)`, the same source
              `KanbanColumnView` reads on the flat path (objectui#8508). The two
              rows must stay on the same width for the titles to sit over their
              columns, exactly as with the `pl-*` indent noted below.

              `shrink-0` is load-bearing, not cosmetic (objectui#7303). This row
              is a flex ITEM of the swimlane region, which is a `flex-col` inside
              a height-bounded board (`h-full`). `overflow-x-auto` makes the row
              a scroll container, and a flex item's automatic minimum size
              (`min-height: auto`) applies only while its overflow is `visible`
              — so as a scroll container this row may legally be shrunk to
              height 0. The lanes below stay `overflow: visible`, so their own
              automatic minimum size clamps them at content height and they
              refuse to shrink: the moment the lanes overflow the board, the
              ENTIRE deficit lands on this one shrinkable item. The titles then
              stay in the DOM, at the right coordinates, painting nothing.
              Measured in Chromium 1194 at 1600x1000 before the fix: row height
              0, cell height 0, title span height 16, and `elementFromPoint` at
              a title's own centre returning the lane-collapse `<button>` behind
              it. Pinned by `__tests__/swimlaneColumnHeaderRow-7303.test.tsx`.

              The horizontal padding is shared with the lane content rows
              below, as the single `SWIMLANE_AXIS_X_PADDING` constant both class
              lists interpolate — the `ps-36 sm:ps-44` half is what lines the
              titles up with their columns, and the `px-2` half is what keeps
              the two rows' scroll RANGES equal (objectui#8797). It must move on
              both rows or neither, which is now a property of the source rather
              than of two class lists agreeing by hand.

              `pt-3 sm:pt-4` is the region's former TOP padding, moved onto this
              row on purpose. A scroll container's padding is inside its
              scrollport, so content scrolls THROUGH it: with the padding left
              on the region, a 16px band of the previous lane's cards stayed
              visible above the pinned header (measured in Chromium — the header
              stuck at `top + 16`, not `top + 0`). Carried here it is painted
              with the row's own opaque background instead. The region keeps
              `pb-*`, which nothing scrolls past.

              `sticky top-0` is the other half of objectui#8449's ruling. Now
              that the region scrolls vertically, a header row that scrolled
              away with the lanes would recreate objectui#7303's defect by a
              different route — the titles gone, the cells still there. The row
              is a direct flex child of the scrolling region, so it sticks to
              that region's scrollport. `bg-background` is load-bearing with it:
              without an opaque background the lanes paint THROUGH the pinned
              row. `z-10` orders it above the lane cards, whose drag transforms
              (dnd-kit) otherwise paint over it as later positioned siblings.

              ⚠️ `sticky` does NOT take the row out of the flex shrink pool —
              a sticky box is still in flow — so `shrink-0` above stays exactly
              as load-bearing as objectui#7303's pin says it is. */}
          <div
            className={`flex shrink-0 gap-3 sm:gap-4 ${SWIMLANE_AXIS_X_PADDING} pt-3 sm:pt-4 overflow-x-auto sticky top-0 z-10 bg-background`}
            ref={adoptSwimlaneScroll}
            onScroll={syncSwimlaneScroll}
            data-swimlane-scroll-row=""
          >
            {/* objectui#9628 — this row carries the column-collapse control on
                the swimlane layout, because it is the only place a column is
                drawn once rather than once per lane. The width comes from
                `laneBox`, the same source the lane content cells below read,
                which is what keeps the two synced scrollers on equal ranges. */}
            {boardColumns.map(col => {
              const collapsed = isColumnCollapsed(col)
              const box = laneBox(columnInlineStyle, collapsed)
              return (
                <div
                  key={col.id}
                  style={box.style}
                  className={cn(box.className, "text-center")}
                >
                  <LaneHeading
                    column={col}
                    collapsed={collapsed}
                    collapsible={col.collapsed === true}
                    onToggle={() => toggleColumnCollapse(col.id, !collapsed)}
                    className=" text-xs sm:text-sm font-medium tracking-wider text-primary/90 uppercase"
                  />
                  {/* objectstack#30431 — the count, and the total, wait for the
                      records like the flat header's do (`LaneCountPending`). */}
                  {!collapsed && (
                    <span className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">
                      {recordsSettled ? `(${countText(swimlaneColumnCount(laneCounts, col, countsAreWindowed))})` : <LaneCountPending />}
                    </span>
                  )}
                  {!collapsed && recordsSettled && (
                    <LaneTotal laneId={String(col.id)} cards={col.cards} countsAreWindowed={countsAreWindowed} className="ms-2" />
                  )}
                </div>
              )
            })}
          </div>

          {/* Swimlane rows */}
          {swimlanes.map(({ key: lane, title }) => {
            const isCollapsed = collapsedLanes.has(lane)
            // Display only: the key above and below is still `lane`.
            const laneLabel = lane === UNCATEGORIZED_LANE ? emptySwimlaneLabel : title
            const laneCardCount = boardColumns.reduce((sum, col) =>
              sum + col.cards.filter(c => swimlaneOf(c) === lane).length, 0)

            return (
              <div key={lane} className="border rounded-lg bg-muted/10">
                {/* Lane header */}
                <button type="button"
                  className="w-full flex items-center gap-2 px-3 py-2 text-start hover:bg-muted/30 transition-colors"
                  onClick={() => toggleLane(lane)}
                  aria-expanded={!isCollapsed}
                >
                  <span className={cn("transition-transform text-xs", isCollapsed ? "rtl:rotate-180" : "rotate-90")}>▶</span>
                  {swimlaneCaption && (
                    <span className="text-xs text-muted-foreground group-label-caption">{swimlaneCaption}</span>
                  )}
                  <span className=" text-xs font-medium text-muted-foreground uppercase tracking-wider">{laneLabel}</span>
                  <span className=" text-xs text-muted-foreground">
                    {recordsSettled
                      ? `(${countText(swimlaneRowCount(swimlaneCounts, lane, laneCardCount)
                          ?? { count: laneCardCount, atLeast: !swimlaneCountIsWhole(laneCounts, boardColumns, countsAreWindowed) })})`
                      : <LaneCountPending />}
                  </span>
                </button>

                {/* Lane content */}
                {!isCollapsed && (
                  <div
                    className={`flex gap-3 sm:gap-4 overflow-x-auto ${SWIMLANE_AXIS_X_PADDING} pb-3`}
                    ref={adoptSwimlaneScroll}
                    onScroll={syncSwimlaneScroll}
                    data-swimlane-scroll-row=""
                  >
                    {boardColumns.map(col => {
                      const laneCards = col.cards.filter(c => swimlaneOf(c) === lane)
                      // A collapsed column narrows in EVERY row and withholds
                      // its cards in each of them (objectui#9628) — a column
                      // collapsed in the title row and open here would be the
                      // misalignment objectui#8797 measured, self-inflicted.
                      const collapsed = isColumnCollapsed(col)
                      const box = laneBox(columnInlineStyle, collapsed)
                      const dropBlocked = isDropBlocked(col.id)
                      const blockedReason = dropBlockedReasonFor(col.id)
                      const reasonId = `${dropReasonIdBase}-${encodeURIComponent(lane)}-${encodeURIComponent(String(col.id))}`
                      return (
                        <div
                          key={col.id}
                          style={box.style}
                          aria-disabled={dropBlocked || undefined}
                          data-kanban-drop-blocked={dropBlocked ? "" : undefined}
                          title={blockedReason}
                          aria-describedby={blockedReason ? reasonId : undefined}
                          className={cn(box.className, "min-h-[60px] rounded-md bg-card/20 p-2", dropBlocked && "opacity-40")}
                        >
                          {blockedReason && <span id={reasonId} className="sr-only">{blockedReason}</span>}
                          {!collapsed && (
                            <SortableContext items={laneCards.map(c => c.id)} strategy={verticalListSortingStrategy}>
                              <div className="space-y-2" role="list" aria-label={t('kanban.laneCards', { column: col.title, lane: laneLabel })}>
                                {laneCards.map(card => (
                                  <SortableCard key={card.id} card={card} onCardClick={onCardClick} conditionalFormatting={conditionalFormatting} objectFields={objectFields} />
                                ))}
                              </div>
                            </SortableContext>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}

          {/* objectstack#37326 — the view's lane statistic (`kanban.summary`),
              once per column under every swimlane: the column's figure across
              all of them, the one the flat board draws at each lane's foot.
              The row joins the board's ONE horizontal axis (objectui#8448) and
              takes each cell's width from `laneBox`, like the title row, so a
              figure sits under its column. `shrink-0` for the reason the title
              row carries it (objectui#7303). A collapsed column draws an empty
              cell, as it withholds its cards in every swimlane. */}
          {recordsSettled && columnSummary?.placement === 'foot' && columnSummary.type && (
            <div
              className={`flex shrink-0 gap-3 sm:gap-4 overflow-x-auto ${SWIMLANE_AXIS_X_PADDING}`}
              ref={adoptSwimlaneScroll}
              onScroll={syncSwimlaneScroll}
              data-swimlane-scroll-row=""
              data-kanban-swimlane-foot=""
            >
              {boardColumns.map(col => {
                const collapsed = isColumnCollapsed(col)
                const box = laneBox(columnInlineStyle, collapsed)
                return (
                  <div key={col.id} style={box.style} className={box.className}>
                    {!collapsed && (
                      <LaneFootStatistic
                        laneId={String(col.id)}
                        cards={col.cards}
                        count={swimlaneColumnCount(laneCounts, col, countsAreWindowed)}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        /* Standard flat layout */
        <div ref={flatScrollRef} className={cn("flex gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory px-4 sm:px-6 py-3 sm:py-4 [-webkit-overflow-scrolling:touch] min-w-0 min-h-0 h-full", className)} role="region" aria-label={t('kanban.boardLabel')}>
          {boardColumns.map((column) => (
            <KanbanColumnView
              key={column.id}
              column={column}
              dropBlocked={isDropBlocked(column.id)}
              dropBlockedReason={dropBlockedReasonFor(column.id)}
              cards={column.cards}
              onCardClick={onCardClick}
              quickAdd={quickAdd}
              onQuickAdd={onQuickAdd}
              conditionalFormatting={conditionalFormatting}
              objectFields={objectFields}
              columnStyle={columnInlineStyle}
              // Two reasons to withhold a column's "No cards" placeholder,
              // and they are different reasons (objectui#8827). `isBoardEmpty`
              // means the BOARD-level empty state above is already saying it,
              // so a per-column copy would be a duplicate. `!recordsSettled`
              // means nobody may say it yet: the placeholder renders the same
              // `kanban.noCards` string, and leaving it ungated would keep that
              // false claim alive on a board that is only PARTLY empty — some
              // lanes already holding rows while a refetch is in flight, where
              // `isBoardEmpty` is false and the board-level gate never runs.
              // ⚠️ objectui#9045 widened the first reason rather than adding
              // one: now that `isBoardEmpty` is blind to the lane count, a
              // one-lane empty board reaches the board-level region and gives
              // up its own placeholder to it — the same trade a multi-lane
              // empty board has always made, and the reason the duplicate
              // clause above is TRUE there instead of merely vacuous.
              suppressEmptyPlaceholder={isBoardEmpty || !recordsSettled}
              countsAreWindowed={countsAreWindowed}
              laneCounts={laneCounts}
              // objectui#9628 — the authored lane default, the viewer's toggle
              // over it, and the disclosure only where the author asked for one.
              collapsed={isColumnCollapsed(column)}
              onToggleCollapse={
                // objectstack#36370 — with the host's lane menu, every lane
                // collapses from its 「⋯」 and opens again from its heading.
                laneMenu
                  ? () => toggleLaneFromMenu(column)
                  : column.collapsed === true
                    ? () => toggleColumnCollapse(column.id, !isColumnCollapsed(column))
                    : undefined
              }
            />
          ))}
        </div>
      )}
      </>
        );
      })()}
      </div>

      <div id={moveStatusId} role="status" aria-live="assertive" aria-atomic="true" className="sr-only">
        {moveStatus}
      </div>

      <DragOverlay dropAnimation={{ duration: 200, easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)' }}>
        <div
          aria-live="assertive"
          aria-label={activeCard ? t('kanban.dnd.dragging', { card: activeCard.title }) : undefined}
          // Lift the card visibly while in flight: slight rotate + scale +
          // strong shadow + ring. Matches the Linear / Trello "pickup"
          // affordance and makes the destination obvious because the
          // overlay reads as elevated above every column.
          className={cn(
            activeCard && 'motion-safe:rotate-2 motion-safe:scale-[1.03] motion-safe:transition-transform shadow-2xl shadow-primary/25 ring-1 ring-primary/40 rounded-xl cursor-grabbing'
          )}
        >
          {activeCard ? <SortableCard card={activeCard} conditionalFormatting={conditionalFormatting} objectFields={objectFields} /> : null}
        </div>
      </DragOverlay>
    </DndContext>
  )
}
