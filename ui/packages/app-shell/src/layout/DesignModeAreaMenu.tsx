// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the sidebar's first row opens in the design mode, for an app with areas
 * (objectstack#46246): the app's areas as tiles, and nothing of other apps.
 *
 * - Pressing a tile shows that area's menu for editing.
 * - A tile is dragged to another place, by mouse or from the keyboard (Space,
 *   the arrows, Space), or moved by its 「⋮」, which also has its name and icon
 *   and its deletion.
 * - The last tile adds an area.
 * - The area the console adds for what is in none (「Other」, objectstack#46266)
 *   is shown and stays as it is.
 *
 * A panel of buttons, not a menu: a menu's items take the arrow keys and the
 * typing, which a tile being moved and the 「⋮」 on it need. What a tile asks
 * for is staged by the menu's editor (`DesignModeMenu`), whose dialogs open
 * once the panel has closed and given the focus back.
 *
 * @module
 */

import * as React from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { getIcon } from '../utils/getIcon.js';
import { CURRENT_TILE_CLASS, TILE_CLASS } from './MenuAppAreas.js';
import { designModeAreaNote, type DesignModeArea, type DesignModeAreaActions } from './designModeAreas.js';
import { MENU_KEYBOARD_CODES } from './designModeMenuKeys.js';

const DESIGN_TILE_CLASS =
  'h-[62px] w-full border border-dashed border-border outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';

export function DesignModeAreaMenu({
  label,
  areas,
  actions,
  activeAreaId,
  onPick,
  children,
}: {
  /** Names the panel: the app whose areas these are. */
  label: string;
  areas: readonly DesignModeArea[];
  actions: DesignModeAreaActions | null;
  activeAreaId: string | null;
  onPick: (areaId: string) => void;
  /** The button that opens it. */
  children: React.ReactElement;
}) {
  const { t } = useObjectTranslation();
  const [open, setOpen] = React.useState(false);
  // The area the console adds keeps its place at the end, and is not the app's to change.
  const own = areas.filter((area) => area.state !== 'other');
  const trigger = React.useRef<HTMLButtonElement>(null);
  // A dialog the panel leads to opens after the panel is gone, and gives the
  // focus back to the first row, not to a tile that is no more.
  const next = React.useRef<((back: () => void) => void) | null>(null);
  const leaveFor = (act: (back: () => void) => void) => {
    next.current = act;
    setOpen(false);
  };
  const [moving, setMoving] = React.useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: MENU_KEYBOARD_CODES }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setMoving(false);
    const index = over ? own.findIndex((area) => area.id === over.id) : -1;
    if (index >= 0 && over?.id !== active.id) actions?.onMove(String(active.id), index);
  };
  const said = (id: unknown, overId: unknown) => ({
    name: own.find((area) => area.id === id)?.label ?? '',
    place: own.findIndex((area) => area.id === overId) + 1,
    total: own.length,
  });
  const hint = t('designMode.menu.areasHint', { defaultValue: 'Drag to change the order' });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild ref={trigger}>
        {children}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        aria-label={label}
        className="w-[348px] p-2"
        data-testid="design-area-menu"
        // Escape while a tile is held puts the tile back and leaves the panel open.
        onEscapeKeyDown={(event) => moving && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          const act = next.current;
          next.current = null;
          if (!act) return;
          event.preventDefault();
          const back = () => trigger.current?.focus();
          back();
          act(back);
        }}
      >
        <div className="flex items-baseline gap-2 px-1.5 pb-2 pt-0.5">
          <span className="min-w-0 truncate text-sm font-semibold">{label}</span>
          {actions && <span className="shrink-0 text-xs text-muted-foreground">{hint}</span>}
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{
            announcements: {
              onDragStart: ({ active }) => t('designMode.menu.areaPicked', { defaultValue: '{{name}} is picked up.', ...said(active.id, active.id) }),
              onDragOver: ({ active, over }) =>
                over ? t('designMode.menu.areaOver', { defaultValue: '{{name}} is over place {{place}} of {{total}}.', ...said(active.id, over.id) }) : undefined,
              onDragEnd: ({ active, over }) =>
                t('designMode.menu.areaDropped', { defaultValue: '{{name}} is at place {{place}} of {{total}}.', ...said(active.id, over?.id ?? active.id) }),
              onDragCancel: ({ active }) => t('designMode.menu.areaPutBack', { defaultValue: '{{name}} is back in its place.', ...said(active.id, active.id) }),
            },
            screenReaderInstructions: {
              draggable: t('designMode.menu.areasKeyboardHint', {
                defaultValue: 'Press Space to pick the area up, then the arrow keys to move it. Enter shows its menu.',
              }),
            },
          }}
          onDragStart={() => setMoving(true)}
          onDragEnd={onDragEnd}
          onDragCancel={() => setMoving(false)}
        >
          <SortableContext items={own.map((area) => area.id)} strategy={rectSortingStrategy}>
            <ul className="grid max-h-[min(60vh,28rem)] grid-cols-4 gap-1.5 overflow-y-auto p-0.5" aria-label={label}>
              {areas.map((area, index) => (
                <AreaTile
                  key={area.id}
                  area={area}
                  current={area.id === activeAreaId}
                  first={index === 0}
                  last={index === own.length - 1}
                  onPick={() => {
                    onPick(area.id);
                    setOpen(false);
                  }}
                  actions={
                    actions &&
                    area.state !== 'other' && {
                      onEdit: () => leaveFor((back) => actions.onEdit(area.id, back)),
                      onDelete: () => leaveFor((back) => actions.onDelete(area.id, back)),
                      onMoveBy: (by) => actions.onMove(area.id, index + by),
                    }
                  }
                />
              ))}
              {actions && (
                <li>
                  <button
                    type="button"
                    onClick={() => leaveFor(actions.onAdd)}
                    className={cn(TILE_CLASS, DESIGN_TILE_CLASS, 'border-primary/50 text-primary')}
                    data-testid="design-area-add"
                  >
                    <Plus className="size-5 shrink-0" aria-hidden />
                    <span className="max-w-full truncate">{t('designMode.menu.addArea', { defaultValue: 'Add area' })}</span>
                  </button>
                </li>
              )}
            </ul>
          </SortableContext>
        </DndContext>
      </PopoverContent>
    </Popover>
  );
}

function AreaTile({
  area,
  current,
  first,
  last,
  onPick,
  actions,
}: {
  area: DesignModeArea;
  current: boolean;
  first: boolean;
  last: boolean;
  onPick: () => void;
  actions: { onEdit: () => void; onDelete: () => void; onMoveBy: (by: -1 | 1) => void } | false | null;
}) {
  const { t } = useObjectTranslation();
  const sortable = useSortable({ id: area.id, disabled: !actions });
  const Icon = getIcon(area.icon);
  const note = designModeAreaNote(area.state, t);
  return (
    <li
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={cn('group/tile relative', sortable.isDragging && 'z-10 opacity-70')}
    >
      <button
        type="button"
        {...(actions ? { ...sortable.attributes, ...sortable.listeners } : {})}
        onClick={onPick}
        title={note ? `${area.label}: ${note}` : area.label}
        aria-current={current ? 'true' : undefined}
        className={cn(TILE_CLASS, DESIGN_TILE_CLASS, note && 'text-muted-foreground', current && CURRENT_TILE_CLASS, current && 'border-solid border-primary/50')}
        data-testid={`design-area-${area.id}`}
      >
        {React.createElement(Icon, { className: cn('size-5 shrink-0 [stroke-width:1.7]', note && 'opacity-60'), 'aria-hidden': true })}
        <span className="max-w-full truncate">{area.label}</span>
        {note && <span className="sr-only">{note}</span>}
      </button>
      {actions && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('designMode.menu.actions', { defaultValue: 'Actions for {{name}}', name: area.label })}
              className={cn(
                'absolute end-0.5 top-0.5 flex size-5 items-center justify-center rounded-md outline-none hover:bg-background focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/tile:opacity-100 data-[state=open]:opacity-100',
                !current && 'md:opacity-0',
              )}
              data-testid={`design-area-actions-${area.id}`}
            >
              <MoreHorizontal className="size-3.5" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start">
            <DropdownMenuItem disabled={first} onSelect={() => actions.onMoveBy(-1)}>
              {t('designMode.menu.moveEarlier', { defaultValue: 'Move earlier' })}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={last} onSelect={() => actions.onMoveBy(1)}>
              {t('designMode.menu.moveLater', { defaultValue: 'Move later' })}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={actions.onEdit}>
              <Pencil className="size-4" aria-hidden />
              {t('designMode.menu.areaNameIcon', { defaultValue: 'Name and icon' })}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={actions.onDelete} className="text-destructive focus:text-destructive">
              <Trash2 className="size-4" aria-hidden />
              {t('designMode.menu.deleteArea', { defaultValue: 'Delete area' })}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}
