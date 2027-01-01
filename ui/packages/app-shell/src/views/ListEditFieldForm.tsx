// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The form that edits a column's field on its list (objectstack#45521), opened
 * from the column's menu: the other lazy half of `./objectViewNewField.tsx`.
 * What it reads, and the difference it stages, are `./listFieldEdit.ts`;
 * 「Done」 stages, and the design mode's 「Save」 writes.
 *
 * Everything else about the field is changed in the object's settings, which
 * the form leads to. A field not saved yet is edited where it is staged. A
 * field an installed app brought changes its texts alone.
 */

import { createElement, useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@object-ui/components';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { fieldTypeIcon } from '@object-ui/plugin-list';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { useDesignModeRefusal } from '../layout/designMode.js';
import { withFieldEdit } from '../layout/designModeFieldEdits.js';
import { objectPinsSelectionRefusal, type ObjectPinsSelectionDoors } from '../layout/designModeHeaderPinsSave.js';
import { fetchDeploymentLocales, labelLanguageOf } from '../layout/designModeMenuSave.js';
import { objectChangeKey, type ObjectFieldEdit } from '../layout/designModeObjectChange.js';
import { consoleObjectChangeDoors, readObjectPublishPin, useDesignModeObjectChange, type ObjectChangeSaveDoors } from '../layout/designModeObjectSave.js';
import { useObjectSettingsGate, useObjectSettingsPath } from '../layout/SidebarItemMenu.js';
import { FieldOptionNames, FieldOptionsEditor, optionRow, type EditedOption } from './FieldOptionsEditor.js';
import { LIST_FIELD_TYPES, optionValue } from './ListNewFieldForm.js';
import {
    countOptionUses,
    fieldBaseline,
    fieldEdit,
    openFieldForm,
    readFieldHome,
    type FieldBaseline,
    type FieldForm,
    type StoredOption,
} from './listFieldEdit.js';
import { t as designerText, useMetadataLocale } from './metadata-admin/i18n.js';
import { languageName } from './metadata-admin/inspectors/fieldDisplayTranslation.js';
import { romanizerPending, useHanRomanizer } from './metadata-admin/romanizeHan.js';
import type { DraftPin } from './metadata-admin/draftVersionGuard.js';
import { useMetadataClient } from './metadata-admin/useMetadata.js';
import { useNewFieldTarget, type NewFieldTarget } from './objectViewNewField.js';
import { useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';

/** Radix refuses an empty item value; no option row is called this. */
const NO_DEFAULT = 'none';

export default function ListEditFieldForm({ field, close }: { field: string; close: () => void }) {
    const target = useNewFieldTarget();
    // The list stopped offering it (the reader left the view it was open on).
    return target ? <EditField target={target} field={field} close={close} /> : null;
}

/** The field read, or why it is not: another package's, or a read that failed. */
type Read = { readonly base: FieldBaseline; readonly published: DraftPin | null } | { readonly refusal: 'otherPackage' | 'readFailed' };

function EditField({ target, field, close }: { target: NewFieldTarget; field: string; close: () => void }) {
    const { t, language } = useObjectTranslation();
    const { fieldLabel, fieldOptionLabel } = useObjectLabel();
    const { objectName, packageId } = target;
    const client = useMetadataClient() as unknown as ObjectChangeSaveDoors['client'] & ObjectPinsSelectionDoors['client'];
    const walled = useCustomizeDoorWalled();
    const change = useDesignModeObjectChange(objectName);
    const created = change.value?.newFields?.added?.[field];
    const staged = change.value?.fieldEdits?.edited[field];

    // Asked as the form that creates a field asks it.
    const notWritable = t('list.editField.objectNotWritable');
    const pendingDraft = t('list.editField.objectPendingDraft');
    const check = useCallback(
        () => objectPinsSelectionRefusal(
            { objectName, packageId, walled },
            { notListed: notWritable, pendingDraft, walled: notWritable, pairNotWritable: notWritable },
            { listPackages: fetchListedPackageSummaries, client },
        ),
        [objectName, packageId, walled, notWritable, pendingDraft, client],
    );
    const refusal = useDesignModeRefusal(`${objectChangeKey(objectName)}@editField@${packageId}@${walled}`, check);

    // Read once, as the form opens: it is closed before anything else can change it.
    const [read, setRead] = useState<Read | null>(null);
    useEffect(() => {
        let live = true;
        const shown = {
            field: (fallback: string) => fieldLabel(objectName, field, fallback),
            option: (value: string, fallback: string) => fieldOptionLabel(objectName, field, value, fallback),
        };
        void (async (): Promise<Read> => {
            try {
                // Before the field: what somebody else publishes from here on refuses the save.
                const published = await readObjectPublishPin(objectName, packageId, consoleObjectChangeDoors(client), 'throws');
                const home = created
                    ? { own: true, def: created }
                    : await readFieldHome({ objectName, packageId, name: field }, client);
                if (!home) return { refusal: 'otherPackage' };
                const locales = await fetchDeploymentLocales();
                return { base: fieldBaseline(home, field, shown, labelLanguageOf(language, locales)), published };
            } catch {
                return { refusal: 'readFailed' };
            }
        })().then((answer) => {
            if (live) setRead((held) => held ?? answer);
        });
        return () => {
            live = false;
        };
    }, [objectName, packageId, field, client, created, language, fieldLabel, fieldOptionLabel]);

    const refused = refusal.reason
        ?? (read && 'refusal' in read ? t(read.refusal === 'otherPackage' ? 'list.editField.otherPackage' : 'list.editField.readFailed') : null);
    if (refused) {
        return <p role="alert" className="p-3 text-sm text-muted-foreground" data-testid="edit-field-refused">{refused}</p>;
    }
    if (!read || !('base' in read) || refusal.checking) {
        return <p role="status" className="h-64 p-3 text-sm text-muted-foreground">{t('list.newField.checking')}</p>;
    }
    const stage = (edit: ObjectFieldEdit | null) => {
        if (created) {
            if (edit) {
                const added = { ...change.value?.newFields?.added, [field]: withFieldEdit(created, edit) };
                change.stagePart(packageId, 'newFields', { ...change.value?.newFields, added }, client);
            }
        } else if (edit || staged) {
            const { [field]: _was, ...others } = change.value?.fieldEdits?.edited ?? {};
            const edited = edit ? { ...others, [field]: edit } : others;
            change.stagePart(packageId, 'fieldEdits', Object.keys(edited).length > 0 ? { edited } : undefined, client, read.published);
        }
        close();
    };
    return <EditFieldForm target={target} field={field} base={read.base} staged={staged} created={!!created} onDone={stage} />;
}

function Row({ id, label, children }: { id: string; label: string; children: ReactNode }) {
    return (
        <div className="space-y-2">
            <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">{label}</Label>
            {children}
        </div>
    );
}

function EditFieldForm({
    target,
    field,
    base,
    staged,
    created,
    onDone,
}: {
    target: NewFieldTarget;
    field: string;
    base: FieldBaseline;
    staged: ObjectFieldEdit | undefined;
    /** Created here and not saved yet: no record holds a value of it. */
    created: boolean;
    onDone: (edit: ObjectFieldEdit | null) => void;
}) {
    const { t, language } = useObjectTranslation();
    const { fieldLabel } = useObjectLabel();
    const designerLocale = useMetadataLocale();
    const { objectName, fields, dataSource } = target;
    const navigate = useNavigate();
    const settingsPath = useObjectSettingsGate(useObjectSettingsPath({ appSegment: target.appSegment, objectName }));
    const id = useId();
    const [opened] = useState<FieldForm>(() => openFieldForm(base, staged));
    const [label, setLabel] = useState(opened.label);
    const [description, setDescription] = useState(opened.description);
    const [rows] = useState<readonly EditedOption[]>(() => opened.options.map(optionRow));
    const [options, setOptions] = useState(rows);
    // A default option is held by its row: one just added has no stored value yet.
    const [defaultText, setDefaultText] = useState(() => (base.defaultControl === 'option'
        ? options.find((option) => option.value === opened.defaultValue)?.id ?? NO_DEFAULT
        : String(opened.defaultValue ?? (base.defaultControl === 'boolean' ? NO_DEFAULT : ''))));

    const counted = base.own && base.options !== null && !created;
    const [uses, setUses] = useState<ReadonlyMap<string, number> | null>(null);
    useEffect(() => {
        if (!counted) return;
        let live = true;
        // A count that fails is one nothing is said of.
        countOptionUses(dataSource, objectName, field).catch(() => null).then((counts) => {
            if (live) setUses(counts);
        });
        return () => {
            live = false;
        };
    }, [counted, dataSource, objectName, field]);

    const name = label.trim();
    const names = options.map((option) => option.label.trim());
    const typed = names.join(' ');
    useHanRomanizer(typed);
    // The dictionary a new option's value derives from is on its way.
    const pending = options.some((option) => option.value === undefined) && romanizerPending(typed);

    const removed = created ? [] : (base.options ?? []).filter((option) => !option.withdrawn && !options.some((held) => held.value === option.value));
    const twice = names.find((option, index) => option && names.findIndex((other) => other.toLowerCase() === option.toLowerCase()) !== index);
    const sameName = name !== base.shown && name !== opened.label && Object.entries(fields).some(([other, def]) => {
        const said = typeof def?.label === 'string' && def.label ? def.label : other;
        return other !== field && [said, fieldLabel(objectName, other, said)].some((held) => held.toLowerCase() === name.toLowerCase());
    });
    const hasOptions = base.options !== null;
    const wrong = !name
        ? t('list.newField.needsName')
        : sameName
            ? t('list.editField.exists', { name })
            : hasOptions && options.length === 0
                ? t('list.newField.needsOption')
                : names.includes('')
                    ? t('list.editField.optionNeedsName')
                    : twice
                        ? t('list.newField.optionTwice', { name: twice })
                        : null;
    const blocked = wrong !== null || pending;

    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (blocked) return;
        // An option added back under a removed one's name is that option.
        const taken = new Set([...(base.options ?? []), ...options].flatMap(({ value }) => (value === undefined ? [] : [value])));
        const values = new Map<string, string>();
        options.forEach((option, index) => {
            const back = base.options?.find(({ value: was, shown, stored }) => !options.some((held) => held.value === was) && [shown, stored].includes(names[index]));
            const value = option.value ?? back?.value ?? optionValue(names[index], index, taken);
            taken.add(value);
            values.set(option.id, value);
        });
        onDone(fieldEdit(base, {
            label,
            description,
            options: options.map((option) => ({ value: values.get(option.id) as string, label: option.label, color: option.color })),
            defaultValue: defaultOf(base.defaultControl, defaultText, values),
        }, created));
    };
    const undo = (option: StoredOption) => {
        const at = (base.options ?? []).filter((held) => !held.withdrawn).indexOf(option);
        // Its own row, so it is the default again where it was.
        const row = rows.find(({ value }) => value === option.value) ?? optionRow({ value: option.value, label: option.shown, color: option.color });
        setOptions([...options.slice(0, at), row, ...options.slice(at)]);
    };

    const typeName = (LIST_FIELD_TYPES as readonly string[]).includes(base.type)
        ? t(`list.newField.types.${base.type}`)
        : designerText(`engine.fieldType.${base.type}`, designerLocale);
    const renamed = name !== base.shown || options.some((option) => base.options?.some((held) => held.value === option.value && held.shown !== option.label.trim()));
    return (
        <form onSubmit={submit} className="flex flex-col" data-testid="edit-field-form">
            <div className="max-h-[calc(var(--radix-popover-content-available-height)-7rem)] space-y-3 overflow-y-auto p-3">
                {!base.own && <p className="rounded-md bg-muted px-2.5 py-2 text-xs text-muted-foreground" data-testid="edit-field-app">{t('list.editField.appField')}</p>}
                <Row id={`${id}-name`} label={t('list.newField.name')}>
                    <Input
                        id={`${id}-name`}
                        autoFocus
                        autoComplete="off"
                        value={label}
                        onChange={(event) => setLabel(event.target.value)}
                        aria-invalid={!name || sameName || undefined}
                        aria-describedby={wrong ? `${id}-wrong` : undefined}
                        className="h-8 text-sm aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive"
                        data-testid="edit-field-name"
                    />
                </Row>
                {base.translatedTo && !base.source && renamed && (
                    <p role="status" className="text-xs text-muted-foreground" data-testid="edit-field-translated">
                        {t('list.editField.translated', { language: languageName(base.translatedTo, language) })}
                    </p>
                )}
                <Row id={`${id}-description`} label={t('list.newField.description')}>
                    <Input
                        id={`${id}-description`}
                        autoComplete="off"
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        placeholder={t('list.newField.descriptionPlaceholder')}
                        aria-describedby={!base.own && base.description && !description.trim() ? `${id}-description-hint` : undefined}
                        className="h-8 text-sm"
                        data-testid="edit-field-description"
                    />
                    {!base.own && base.description && !description.trim() && (
                        <p id={`${id}-description-hint`} className="text-xs text-muted-foreground">{t('list.editField.emptyDescription')}</p>
                    )}
                </Row>
                <div className="space-y-2">
                    <p id={`${id}-type`} className="text-xs text-muted-foreground">
                        {base.own && settingsPath ? t('list.editField.typeHint') : t('list.newField.type')}
                    </p>
                    <p aria-labelledby={`${id}-type`} className="flex h-8 items-center gap-2 rounded-md border bg-muted px-3 text-sm text-muted-foreground" data-testid="edit-field-type">
                        {createElement(fieldTypeIcon(base.type), { 'aria-hidden': true, className: 'size-4 shrink-0' })}
                        <span className="truncate">{typeName}</span>
                    </p>
                </div>
                {base.sharedOptions && <p className="text-xs text-muted-foreground">{t('list.editField.sharedOptions')}</p>}
                {hasOptions && (base.own
                    ? <FieldOptionsEditor options={options} onChange={setOptions} uses={uses} />
                    : <FieldOptionNames options={options} onChange={setOptions} />)}
                {removed.length > 0 && (
                    <ul className="space-y-1.5" role="status">
                        {removed.map((option) => (
                            <li key={option.value} className="rounded-md border border-warning/40 bg-warning-subtle px-2.5 py-2 text-xs text-warning-subtle-foreground" data-testid="edit-field-removed">
                                {removedText(t, option, uses)}{' '}
                                <button
                                    type="button"
                                    className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    onClick={() => undo(option)}
                                >
                                    {t('list.editField.undo')}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {base.defaultControl && (
                    <Row id={`${id}-default`} label={t('list.editField.defaultValue')}>
                        <DefaultInput id={`${id}-default`} base={base} options={options} value={defaultText} onChange={setDefaultText} />
                    </Row>
                )}
            </div>
            <div className="space-y-2 border-t p-3">
                {wrong && <p id={`${id}-wrong`} role="alert" className="text-xs text-destructive" data-testid="edit-field-wrong">{wrong}</p>}
                <div className="flex items-center justify-between gap-2">
                    {settingsPath
                        ? (
                            <Button type="button" variant="link" size="sm" className="h-8 px-0" onClick={() => confirmUnsavedLeave(() => navigate(settingsPath))} data-testid="edit-field-more">
                                {t('list.editField.more')}
                            </Button>
                        )
                        : <span />}
                    <Button
                        type="submit"
                        size="sm"
                        aria-disabled={blocked || undefined}
                        aria-describedby={wrong ? `${id}-wrong` : undefined}
                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        data-testid="edit-field-done"
                    >
                        {t('list.editField.done')}
                    </Button>
                </div>
            </div>
        </form>
    );
}

function removedText(t: ReturnType<typeof useObjectTranslation>['t'], { value, shown }: StoredOption, uses: ReadonlyMap<string, number> | null): string {
    if (!uses) return t('list.editField.removedUncounted', { name: shown });
    const count = uses.get(value) ?? 0;
    return count > 0 ? t('list.editField.removed', { name: shown, count }) : t('list.editField.removedUnused', { name: shown });
}

/** The default as it is stored: `values` are the options' by row; a removed option is none. */
function defaultOf(control: FieldBaseline['defaultControl'], text: string, values: ReadonlyMap<string, string>): FieldBaseline['defaultValue'] {
    if (control === 'option') return values.get(text) ?? null;
    if (control === 'boolean') return text === NO_DEFAULT ? null : text === 'true';
    if (!text.trim()) return null;
    return control === 'number' ? Number(text) : text;
}

function DefaultInput({
    id,
    base,
    options,
    value,
    onChange,
}: {
    id: string;
    base: FieldBaseline;
    options: readonly EditedOption[];
    value: string;
    onChange: (next: string) => void;
}) {
    const { t } = useObjectTranslation();
    if (base.defaultControl === 'text' || base.defaultControl === 'number') {
        return (
            <Input
                id={id}
                type={base.defaultControl === 'number' ? 'number' : 'text'}
                step="any"
                autoComplete="off"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                className="h-8 text-sm"
                data-testid="edit-field-default"
            />
        );
    }
    const choices = base.defaultControl === 'boolean'
        ? [['true', t('list.editField.checked')], ['false', t('list.editField.unchecked')]]
        : options.filter((option) => option.label.trim()).map((option) => [option.id, option.label.trim()]);
    return (
        <Select value={choices.some(([key]) => key === value) ? value : NO_DEFAULT} onValueChange={onChange}>
            <SelectTrigger id={id} className="h-8 text-sm" data-testid="edit-field-default">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NO_DEFAULT}>{t('list.editField.noDefault')}</SelectItem>
                {choices.map(([key, shown]) => <SelectItem key={key} value={key}>{shown}</SelectItem>)}
            </SelectContent>
        </Select>
    );
}
