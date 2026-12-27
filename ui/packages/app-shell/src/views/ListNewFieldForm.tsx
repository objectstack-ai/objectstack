// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The form that creates a field of an object on its list (objectstack#45521),
 * the lazy half of `./objectViewNewField.tsx`: a name, what the field is for,
 * a type and its options. Nothing is written here: 「Add」 stages the field on
 * the object's one change and its column on the open view, both saved by the
 * design mode's 「Save」.
 *
 * The name in the system is derived from the label, as Studio derives it
 * (`AddFieldPopover`), and never shown: a derived name another field holds
 * takes a number, and only a label that derives none (another script) asks for
 * one. A label the object already has is refused, with the field shown on the
 * list instead when the list does not show it.
 *
 * Fourteen types whose definition is complete with these answers are offered.
 * Every other one (a link to another object, a formula) needs a designer, so
 * the form leads to the object's settings.
 */

import { useCallback, useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { fieldTypeIcon } from '@object-ui/plugin-list';
import { useMetadata, usePageAssignment } from '@object-ui/react';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { useDesignModeRefusal } from '../layout/designMode.js';
import { objectChangeKey } from '../layout/designModeObjectChange.js';
import { useDesignModeObjectChange } from '../layout/designModeObjectSave.js';
import { objectPinsSelectionRefusal, type ObjectPinsSelectionDoors } from '../layout/designModeHeaderPinsSave.js';
import { useObjectSettingsGate, useObjectSettingsPath } from '../layout/SidebarItemMenu.js';
import { matchAppBySegment } from '../utils/appRoute.js';
import { FieldOptionsEditor, nextOption, type EditedOption } from './FieldOptionsEditor.js';
import { newField, toFieldNameLoose, toFieldNameOrEmpty } from './metadata-admin/previews/object-fields-io.js';
import { romanizeHan, romanizerPending, useHanRomanizer } from './metadata-admin/romanizeHan.js';
import { useMetadataClient } from './metadata-admin/useMetadata.js';
import { recordPageTakesNewFields, useNewFieldTarget, type NewFieldTarget } from './objectViewNewField.js';
import { extensionFieldName, useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';
import { revealColumn } from './studio-design/recordsGridChrome.js';

/** The types a field may be created with here. */
export const LIST_FIELD_TYPES = [
    'text', 'textarea', 'number', 'currency', 'percent', 'date', 'datetime',
    'boolean', 'select', 'multiselect', 'user', 'email', 'phone', 'url',
] as const;
type ListFieldType = (typeof LIST_FIELD_TYPES)[number];

const hasOptions = (type: ListFieldType) => type === 'select' || type === 'multiselect';

/** `base`, or `base_2`, `base_3`… : the first one `taken` does not hold. */
function freeName(base: string, taken: (name: string) => boolean, spell: (name: string) => string = (name) => name): string {
    let name = spell(base);
    for (let n = 2; taken(name); n += 1) name = spell(`${base}_${n}`);
    return name;
}

/** The value a new option called `label` is stored by, one `taken` does not hold. */
export function optionValue(label: string, index: number, taken: ReadonlySet<string>): string {
    return freeName(toFieldNameOrEmpty(romanizeHan(label)) || `option_${index + 1}`, (name) => taken.has(name));
}

/** The options as a field stores them: each value derived from its name, one of a kind. */
export function storedOptions(options: readonly EditedOption[]): Array<{ value: string; label: string; color: string }> {
    const values = new Set<string>();
    return options.map((option, index) => {
        const label = option.label.trim();
        const value = optionValue(label, index, values);
        values.add(value);
        return { value, label, color: option.color };
    });
}

/** Scrolls the list to the new column once it is drawn, the table's 「+」 after it included. */
function revealNewColumn(name: string): void {
    let frames = 120;
    const look = () => {
        const header = document.querySelector(`th[data-column-key="${CSS.escape(name)}"]`);
        if (header) {
            revealColumn(header.parentElement?.querySelector('[data-testid="grid-add-column"]')?.closest('th') ?? header);
            revealColumn(header);
        }
        else if ((frames -= 1) > 0) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
}

export default function ListNewFieldForm({ close }: { close: () => void }) {
    const target = useNewFieldTarget();
    // The list stopped offering it (the reader left the view it was open on).
    return target ? <NewFieldForm target={target} close={close} /> : null;
}

function NewFieldForm({ target, close }: { target: NewFieldTarget; close: () => void }) {
    const { t } = useObjectTranslation();
    const { objectName, packageId, installed, fields } = target;
    const client = useMetadataClient();
    const walled = useCustomizeDoorWalled();
    const change = useDesignModeObjectChange(objectName);
    const added = change.value?.newFields?.added;
    const navigate = useNavigate();
    const settingsPath = useObjectSettingsGate(useObjectSettingsPath({ appSegment: target.appSegment, objectName }));
    // The page a record of this app opens on, for what is said after the save.
    const recordPage = usePageAssignment(objectName, { app: matchAppBySegment(useMetadata().apps, target.appSegment)?.name });
    const id = useId();
    const [label, setLabel] = useState('');
    const [description, setDescription] = useState('');
    const [type, setType] = useState<ListFieldType>('text');
    const [options, setOptions] = useState<readonly EditedOption[]>(() => [nextOption([])]);
    const [typedName, setTypedName] = useState('');

    // Whether the object itself may be changed, asked as its other in-page
    // editors ask it: a refusal is said here, never at 「Save」 alone.
    const notWritable = t('list.newField.objectNotWritable');
    const pendingDraft = t('list.newField.objectPendingDraft');
    const check = useCallback(
        () => objectPinsSelectionRefusal(
            { objectName, packageId, walled },
            { notListed: notWritable, pendingDraft, walled: notWritable, pairNotWritable: notWritable },
            { listPackages: fetchListedPackageSummaries, client: client as unknown as ObjectPinsSelectionDoors['client'] },
        ),
        [objectName, packageId, walled, notWritable, pendingDraft, client],
    );
    const refusal = useDesignModeRefusal(`${objectChangeKey(objectName)}@newField@${packageId}@${walled}`, check);
    const refused = target.view.reason ?? refusal.reason;
    const checking = target.view.checking || refusal.checking;

    const trimmed = label.trim();
    const typed = options.map((option) => option.label).join(' ');
    useHanRomanizer(`${trimmed} ${typed}`);
    // The dictionary the names derive from is on its way: 「Add」 waits for it.
    const pending = romanizerPending(`${trimmed} ${typed}`);
    const named = useMemo(() => {
        const labels = new Map<string, string>();
        for (const [name, def] of [...Object.entries(fields), ...Object.entries(added ?? {})]) {
            const said = typeof def?.label === 'string' && def.label ? def.label : name;
            if (!labels.has(said.toLowerCase())) labels.set(said.toLowerCase(), name);
        }
        return labels;
    }, [fields, added]);
    // The two last ones no object may name a field.
    const taken = (name: string) => ['id', 'constructor', 'prototype'].includes(name) || name in fields || (!!added && name in added);
    const spell = (name: string) => (installed ? extensionFieldName(name) : name);
    const derived = toFieldNameLoose(romanizeHan(trimmed)).replace(/_+$/, '');
    const asksName = !!trimmed && !pending && !derived;
    const ownName = spell(typedName.replace(/_+$/, ''));
    const name = derived ? freeName(derived, taken, spell) : ownName;

    const same = trimmed ? named.get(trimmed.toLowerCase()) : undefined;
    const sameHidden = same !== undefined && !target.isShown(same);
    const filled = options.filter((option) => option.label.trim());
    const twice = filled.find((option, index) =>
        filled.findIndex((other) => other.label.trim().toLowerCase() === option.label.trim().toLowerCase()) !== index);

    // What is still missing, said under 「Add」 once something is typed.
    const missing = !trimmed
        ? t('list.newField.needsName')
        : asksName && !ownName
            ? t('list.newField.systemNameHint')
            : hasOptions(type) && filled.length === 0
                ? t('list.newField.needsOption')
                : null;
    const wrong = same !== undefined
        ? t(sameHidden ? 'list.newField.existsHidden' : 'list.newField.exists', { name: trimmed })
        : asksName && !!ownName && taken(ownName)
            ? t('list.newField.systemNameTaken')
            : hasOptions(type) && twice
                ? t('list.newField.optionTwice', { name: twice.label.trim() })
                : null;
    const blocked = checking || pending || missing !== null || wrong !== null;

    const show = (column: string) => {
        target.showColumn(column);
        close();
        revealNewColumn(column);
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (blocked) return;
        const { def } = newField(name, type, trimmed);
        change.stagePart(
            packageId,
            'newFields',
            {
                added: {
                    ...added,
                    [name]: {
                        ...def,
                        ...(description.trim() ? { description: description.trim() } : {}),
                        ...(hasOptions(type) ? { options: storedOptions(filled) } : {}),
                    },
                },
                ...(recordPageTakesNewFields(recordPage) ? {} : { offRecordPage: true }),
            },
            client as unknown as Parameters<typeof change.stagePart>[3],
        );
        show(name);
    };

    if (refused) {
        return <p role="alert" className="p-3 text-sm text-muted-foreground" data-testid="new-field-refused">{refused}</p>;
    }
    return (
        <form onSubmit={submit} className="flex flex-col" data-testid="new-field-form">
            <div className="max-h-[min(26rem,60vh)] space-y-3 overflow-y-auto p-3">
                <div className="space-y-1.5">
                    <Label htmlFor={`${id}-name`} className="text-xs font-normal text-muted-foreground">{t('list.newField.name')}</Label>
                    <Input
                        id={`${id}-name`}
                        autoFocus
                        autoComplete="off"
                        value={label}
                        onChange={(event) => setLabel(event.target.value)}
                        aria-invalid={same !== undefined || undefined}
                        aria-describedby={same !== undefined ? `${id}-wrong` : undefined}
                        className="h-8 text-sm aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive"
                        data-testid="new-field-name"
                    />
                </div>
                {asksName && (
                    <div className="space-y-1.5">
                        <Label htmlFor={`${id}-system`} className="text-xs font-normal text-muted-foreground">{t('list.newField.systemName')}</Label>
                        <Input
                            id={`${id}-system`}
                            autoComplete="off"
                            value={typedName}
                            onChange={(event) => setTypedName(toFieldNameLoose(event.target.value))}
                            aria-describedby={`${id}-system-hint`}
                            className="h-8 text-sm"
                            data-testid="new-field-system-name"
                        />
                        <p id={`${id}-system-hint`} className="text-xs text-muted-foreground">{t('list.newField.systemNameHint')}</p>
                    </div>
                )}
                <div className="space-y-1.5">
                    <Label htmlFor={`${id}-description`} className="text-xs font-normal text-muted-foreground">{t('list.newField.description')}</Label>
                    <Input
                        id={`${id}-description`}
                        autoComplete="off"
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        placeholder={t('list.newField.descriptionPlaceholder')}
                        className="h-8 text-sm"
                        data-testid="new-field-description"
                    />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor={`${id}-type`} className="text-xs font-normal text-muted-foreground">{t('list.newField.type')}</Label>
                    <Select value={type} onValueChange={(next) => setType(next as ListFieldType)}>
                        <SelectTrigger id={`${id}-type`} className="h-8 text-sm" data-testid="new-field-type">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {LIST_FIELD_TYPES.map((offered) => {
                                const Icon = fieldTypeIcon(offered);
                                return (
                                    <SelectItem key={offered} value={offered}>
                                        <span className="flex items-center gap-2">
                                            <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                                            {t(`list.newField.types.${offered}`)}
                                        </span>
                                    </SelectItem>
                                );
                            })}
                        </SelectContent>
                    </Select>
                </div>
                {hasOptions(type) && <FieldOptionsEditor options={options} onChange={setOptions} />}
                {settingsPath && (
                    <p className="text-xs text-muted-foreground">
                        {t('list.newField.moreTypes')}{' '}
                        <button
                            type="button"
                            className="rounded-sm text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => confirmUnsavedLeave(() => navigate(settingsPath))}
                            data-testid="new-field-object-settings"
                        >
                            {t('list.newField.openSettings')}
                        </button>
                    </p>
                )}
            </div>
            <div className="space-y-2 border-t p-3">
                {target.ownView && <p className="text-xs text-muted-foreground">{t('list.newField.ownView')}</p>}
                {checking && <p role="status" className="text-xs text-muted-foreground">{t('list.newField.checking')}</p>}
                {wrong && <p id={`${id}-wrong`} role="alert" className="text-xs text-destructive" data-testid="new-field-wrong">{wrong}</p>}
                <div className="flex items-center justify-end gap-2">
                    {same !== undefined && sameHidden && (
                        <Button type="button" variant="outline" size="sm" disabled={checking} onClick={() => show(same)} data-testid="new-field-show">
                            {t('list.newField.show')}
                        </Button>
                    )}
                    {/* It stays focusable while something is missing, and says what. */}
                    <Button
                        type="submit"
                        size="sm"
                        aria-disabled={blocked || undefined}
                        aria-describedby={missing ? `${id}-missing` : undefined}
                        title={missing ?? undefined}
                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        data-testid="new-field-add"
                    >
                        {t('list.newField.add')}
                    </Button>
                    {missing && <span id={`${id}-missing`} className="sr-only">{missing}</span>}
                </div>
            </div>
        </form>
    );
}
