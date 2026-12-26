// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The options of a single or multiple choice field, as an administrator edits
 * them on a list (objectstack#45521): one row each with its colour, its name,
 * a handle that moves it and a button that removes it. The options an
 * installed app brought are only renamed ({@link FieldOptionNames}). Studio's
 * option editor (`ObjectFieldInspector`) also edits stored values and every
 * other key; here a value is derived when the field is written, and never
 * shown.
 */

import { useEffect, useId, useRef, useState } from 'react';
import {
    DndContext,
    KeyboardSensor,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from '@object-ui/components';
import { getBadgeHexAppearance } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/i18n';
import { Check, GripVertical, Plus, X } from 'lucide-react';

/** One option as edited: `id` is the row's, never stored. */
export interface EditedOption {
    readonly id: string;
    /** The value it is stored by; absent for one just added. */
    readonly value?: string;
    readonly label: string;
    readonly color: string;
}

/** The colours an option may take, each stored as a hex, the way the platform stores option colours. */
export const OPTION_COLORS = {
    red: '#EF4444',
    orange: '#F97316',
    yellow: '#F59E0B',
    green: '#10B981',
    blue: '#3B82F6',
    indigo: '#6366F1',
    purple: '#8B5CF6',
    pink: '#EC4899',
    gray: '#94A3B8',
} as const;

/** The order new options take them in: neighbours are told apart at a glance. */
const NEW_OPTION_ORDER = [0, 2, 3, 4, 6, 1, 7, 5, 8];

let rowCount = 0;

/** `option` as a row of the editor. */
export function optionRow(option: Omit<EditedOption, 'id'>): EditedOption {
    rowCount += 1;
    return { id: `option-${rowCount}`, ...option };
}

/** A new option after `options`, in the first colour none of them has. */
export function nextOption(options: readonly EditedOption[]): EditedOption {
    const colors = NEW_OPTION_ORDER.map((at) => Object.values(OPTION_COLORS)[at]);
    const color = colors.find((hex) => !options.some((option) => option.color.toUpperCase() === hex)) ?? colors[options.length % colors.length];
    return optionRow({ label: '', color });
}

function Swatch({ color, className }: { color: string; className?: string }) {
    const appearance = getBadgeHexAppearance(color);
    return <span aria-hidden="true" className={cn('block size-4 rounded-full border', appearance?.className, className)} style={appearance?.style} />;
}

function OptionColor({ option, onPick }: { option: EditedOption; onPick: (color: string) => void }) {
    const { t } = useObjectTranslation();
    const [open, setOpen] = useState(false);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0"
                    aria-label={t('list.newField.optionColor', { name: option.label })}
                    data-testid="field-option-color"
                >
                    <Swatch color={option.color} />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="grid w-auto grid-cols-3 gap-1 p-1.5">
                {Object.entries(OPTION_COLORS).map(([name, hex]) => (
                    <Button
                        key={name}
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="relative size-7"
                        aria-label={t(`list.newField.colors.${name}`)}
                        aria-pressed={option.color === hex}
                        onClick={() => {
                            onPick(hex);
                            setOpen(false);
                        }}
                    >
                        <Swatch color={hex} className="size-5" />
                        {option.color === hex && <Check aria-hidden="true" className="absolute size-3" />}
                    </Button>
                ))}
            </PopoverContent>
        </Popover>
    );
}

/** How many records use an option, inside the end of its name's box. */
function InUse({ count }: { count: number | undefined }) {
    const { t } = useObjectTranslation();
    if (!count) return null;
    return (
        <span className="pointer-events-none absolute inset-y-0 end-2 flex items-center text-xs text-muted-foreground" data-testid="field-option-uses">
            {t('list.editField.inUse', { count })}
        </span>
    );
}

function OptionRow({
    option,
    focused,
    uses,
    onChange,
    onRemove,
    onNext,
}: {
    option: EditedOption;
    focused: boolean;
    uses: number | undefined;
    onChange: (next: EditedOption) => void;
    onRemove: () => void;
    onNext: () => void;
}) {
    const { t } = useObjectTranslation();
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: option.id });
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (focused) input.current?.focus();
    }, [focused]);
    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={cn('flex items-center gap-0.5', isDragging && 'relative z-10 opacity-80')}
            data-testid="field-option"
        >
            <button
                type="button"
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                aria-label={t('list.newField.moveOption', { name: option.label })}
                className="flex h-7 w-4 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                <GripVertical aria-hidden="true" className="size-3.5" />
            </button>
            <OptionColor option={option} onPick={(color) => onChange({ ...option, color })} />
            <div className="relative min-w-0 flex-1">
                <Input
                    ref={input}
                    value={option.label}
                    onChange={(event) => onChange({ ...option, label: event.target.value })}
                    onKeyDown={(event) => {
                        // Enter goes on to the next option; the field is added by its button.
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        if (option.label.trim()) onNext();
                    }}
                    aria-label={t('list.newField.optionName')}
                    autoComplete="off"
                    className={cn('h-7 w-full text-sm', uses && 'pe-20')}
                    data-testid="field-option-name"
                />
                <InUse count={uses} />
            </div>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0 text-muted-foreground"
                aria-label={t('list.newField.removeOption', { name: option.label })}
                onClick={onRemove}
                data-testid="field-option-remove"
            >
                <X aria-hidden="true" className="size-3.5" />
            </Button>
        </li>
    );
}

export function FieldOptionsEditor({
    options,
    onChange,
    uses,
}: {
    options: readonly EditedOption[];
    onChange: (next: readonly EditedOption[]) => void;
    /** How many records use each option, by stored value. */
    uses?: ReadonlyMap<string, number> | null;
}) {
    const { t } = useObjectTranslation();
    const labelId = useId();
    const [focusedId, setFocusedId] = useState<string | null>(null);
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const add = () => {
        const option = nextOption(options);
        setFocusedId(option.id);
        onChange([...options, option]);
    };
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        const at = (id: unknown) => options.findIndex((option) => option.id === id);
        onChange(arrayMove([...options], at(active.id), at(over.id)));
    };
    return (
        <div className="space-y-1">
            <p id={labelId} className="text-xs text-muted-foreground">{t('list.newField.options')}</p>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={options.map((option) => option.id)} strategy={verticalListSortingStrategy}>
                    <ul aria-labelledby={labelId} className="space-y-1">
                        {options.map((option, index) => (
                            <OptionRow
                                key={option.id}
                                option={option}
                                focused={option.id === focusedId}
                                uses={option.value === undefined ? undefined : uses?.get(option.value)}
                                onChange={(next) => onChange(options.map((held) => (held.id === next.id ? next : held)))}
                                onRemove={() => onChange(options.filter((held) => held.id !== option.id))}
                                onNext={() => {
                                    const after = options[index + 1];
                                    if (after) setFocusedId(after.id);
                                    else add();
                                }}
                            />
                        ))}
                    </ul>
                </SortableContext>
            </DndContext>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-1.5 text-muted-foreground" onClick={add} data-testid="field-option-add">
                <Plus aria-hidden="true" className="size-3.5" />
                {t('list.newField.addOption')}
            </Button>
        </div>
    );
}

/** The options of a field an installed app brought: their names alone change. */
export function FieldOptionNames({
    options,
    onChange,
}: {
    options: readonly EditedOption[];
    onChange: (next: readonly EditedOption[]) => void;
}) {
    const { t } = useObjectTranslation();
    const labelId = useId();
    return (
        <div className="space-y-1">
            <p id={labelId} className="text-xs text-muted-foreground">{t('list.editField.optionNames')}</p>
            <ul aria-labelledby={labelId} className="space-y-1">
                {options.map((option) => (
                    <li key={option.id} className="flex items-center gap-2 ps-1" data-testid="field-option">
                        <Swatch color={option.color} className="size-2.5 shrink-0" />
                        <Input
                            value={option.label}
                            onChange={(event) => onChange(options.map((held) => (held.id === option.id ? { ...held, label: event.target.value } : held)))}
                            aria-label={t('list.newField.optionName')}
                            autoComplete="off"
                            className="h-7 min-w-0 flex-1 text-sm"
                            data-testid="field-option-name"
                        />
                    </li>
                ))}
            </ul>
        </div>
    );
}
