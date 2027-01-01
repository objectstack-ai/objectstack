// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0106 D1] A denied field is removed WHOLE — its references elsewhere in
 * the served object document go with its `fields` entry. These pins drive the
 * real projection (`applyObjectSchemaMask`) over synthetic documents, one
 * position kind at a time, each with its control: the reference to a READABLE
 * field in the same position survives.
 */

import { describe, it, expect } from 'vitest';
import { FieldSchema, InlineGridColumnSchema, ObjectSchema } from '@objectstack/spec/data';
import { ActionSchema, ColumnPrefixSchema, ColumnSummaryConfigSchema, ListColumnSchema } from '@objectstack/spec/ui';
import {
    applyObjectSchemaMask,
    relateObjectSchemaMaskPosture,
    resolveObjectSchemaMaskPosture,
    type ObjectSchemaMaskPosture,
} from './object-schema-fls.js';
import {
    COLUMN_PREFIX_POSITIONS,
    COLUMN_SUMMARY_POSITIONS,
    FIELD_REFERENCE_POSITIONS,
    INLINE_COLUMN_POSITIONS,
    LIST_COLUMN_POSITIONS,
    LOOKUP_AUTOFILL_PAIR_POSITIONS,
    OBJECT_REFERENCE_POSITIONS,
    ACTION_NOTICE_POSITIONS,
    ACTION_SCRIPT_KEYS,
    ACTION_SENTENCE_POSITIONS,
    UNATTRIBUTED_READ,
    mentionsDenied,
    objectOverrideReads,
} from './object-schema-fls-references.js';
import {
    FLS_CONTRACT_OBJECT,
    OBJECT_SCHEMA_MASK_CASES,
    assertObjectSchemaMaskCase,
} from './object-schema-fls-contract.js';
import { celRootMemberReads, UNNAMED_MEMBER } from './cel-root-member-reads.js';

const project = (readable: string[]): ObjectSchemaMaskPosture => ({ kind: 'project', readable: new Set(readable) });

/** Three fields; `secret_score` is the one a restricted caller cannot read. */
const fieldsWith = (extra: Record<string, unknown> = {}) => ({
    id: { type: 'text' },
    title: { type: 'text', ...extra },
    secret_score: { type: 'number' },
});

const mask = (document: Record<string, unknown>) =>
    applyObjectSchemaMask(document, project(['id', 'title'])).document as Record<string, any>;

describe('[ADR-0106 D1] references to a denied field — object level', () => {
    it('drops a validation rule whose condition reads the denied field, and keeps the one that does not', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            validations: [
                { type: 'script', name: 'score_cap', condition: { dialect: 'cel', source: 'record.secret_score > 10' }, message: 'Too high.' },
                { type: 'script', name: 'title_set', condition: 'record.title == ""', message: 'Title required.' },
            ],
        });
        expect(served.validations.map((r: any) => r.name)).toEqual(['title_set']);
    });

    it('drops a rule that names the denied field only through a pointer (`field` / `fields[]`)', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            validations: [
                { type: 'state_machine', name: 'score_flow', field: 'secret_score', transitions: {}, message: 'x' },
                { type: 'cross_field', name: 'pair', fields: ['secret_score', 'title'], condition: 'true', message: 'x' },
            ],
        });
        expect(served).not.toHaveProperty('validations');
    });

    it('deletes role pointers naming the denied field, keeps pointers naming readable ones', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), nameField: 'title', stageField: 'secret_score', imageField: 'secret_score' });
        expect(served.nameField).toBe('title');
        expect(served).not.toHaveProperty('stageField');
        expect(served).not.toHaveProperty('imageField');
    });

    it('filters name lists, and deletes a list left empty', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            highlightFields: ['secret_score', 'title'],
            searchableFields: ['secret_score'],
        });
        expect(served.highlightFields).toEqual(['title']);
        expect(served).not.toHaveProperty('searchableFields');
    });

    it('deletes an expression that reads the denied field (template, field-group predicate)', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            titleFormat: '{title} / {secret_score}',
            fieldGroups: [
                { key: 'scores', label: 'Scores', visibleWhen: 'record.secret_score != null' },
                { key: 'main', label: 'Main', visibleWhen: 'record.title != null' },
            ],
        });
        expect(served).not.toHaveProperty('titleFormat');
        expect(served.fieldGroups).toEqual([
            { key: 'scores', label: 'Scores' },
            { key: 'main', label: 'Main', visibleWhen: 'record.title != null' },
        ]);
    });

    it('drops indexes and milestones over the denied field', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            indexes: [{ fields: ['secret_score'] }, { fields: ['title'] }],
            activityMilestones: [{ field: 'secret_score', value: 1, summary: 'Scored' }],
        });
        expect(served.indexes).toEqual([{ fields: ['title'] }]);
        expect(served).not.toHaveProperty('activityMilestones');
    });

    it('drops the default row scope whose predicate reads the denied field WHOLE, and keeps one that does not (#24338)', () => {
        // One row policy (`defaultRowScope`), a rule entry in all but arity: deleting
        // only its `using` would serve a policy that reads as restricting nothing.
        const scope = (using: string) => ({ name: 'thing_self', operation: 'select', using });
        const denied = mask({
            name: 'thing',
            fields: fieldsWith(),
            defaultRowScope: scope('secret_score > 0 && owner_id == current_user.id'),
        });
        expect(denied).not.toHaveProperty('defaultRowScope');

        const readable = scope('title != null && owner_id == current_user.id');
        const served = mask({ name: 'thing', fields: fieldsWith(), defaultRowScope: readable });
        expect(served.defaultRowScope).toEqual(readable);

        // The leg that tells the classification from the unclassified fail-safe, which
        // drops on a mention too: a denied field named like one of the policy's own
        // schema words (`operation`) costs the scope nothing, because in a classified
        // position a key is a schema word, never a field reference.
        const wordy = mask({ name: 'thing', fields: { ...fieldsWith(), operation: { type: 'text' } }, defaultRowScope: readable });
        expect(wordy.defaultRowScope).toEqual(readable);
    });

    it('drops a membership key whose columns or filter read the denied field WHOLE, and keeps the others (#25234)', () => {
        // Each key is a rule entry: deleting only its `valueField` would serve a
        // declaration that reads as a different set.
        const readable = { userField: 'title', valueField: 'id' };
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            membershipKeys: {
                by_value: { userField: 'title', valueField: 'secret_score' },
                by_filter: { ...readable, filter: 'secret_score > 0' },
                kept_ids: readable,
            },
        });
        expect(served.membershipKeys).toEqual({ kept_ids: readable });

        // Every key reading the denied field: the map goes, not an empty one.
        const none = mask({ name: 'thing', fields: fieldsWith(), membershipKeys: { by_value: { userField: 'title', valueField: 'secret_score' } } });
        expect(none).not.toHaveProperty('membershipKeys');

        // A key NAME is the set's name, never a field reference, and a denied field
        // named like a member (`filter`) is a schema word in a classified position:
        // neither costs the key anything.
        const named = mask({ name: 'thing', fields: { ...fieldsWith(), filter: { type: 'text' } }, membershipKeys: { secret_score: readable } });
        expect(named.membershipKeys).toEqual({ secret_score: readable });
    });

    it('filters the lookups a new record takes its company from, and drops an emptied declaration', () => {
        const declared = (inheritFrom: string[]) =>
            mask({ name: 'thing', fields: fieldsWith(), owningCompany: { inheritFrom } });
        expect(declared(['secret_score', 'title']).owningCompany).toEqual({ inheritFrom: ['title'] });
        expect(declared(['secret_score'])).not.toHaveProperty('owningCompany');
    });

    it('scrubs the nested policy blocks: tenancy, lifecycle, publicSharing, external, userActions', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            tenancy: { enabled: true, tenantField: 'secret_score' },
            lifecycle: { class: 'record', ttl: { field: 'secret_score', expireAfter: '30d' } },
            publicSharing: { enabled: true, redactFields: ['secret_score', 'title'], eligibility: 'record.secret_score > 0' },
            external: { remoteName: 't', columnMap: { SCORE: 'secret_score', TITLE: 'title' } },
            userActions: {
                edit: { enabled: true, disabledWhen: 'record.secret_score > 5' },
                delete: false,
                transfer: { enabled: true, visibleWhen: 'record.secret_score > 0', disabledWhen: 'record.title == ""' },
            },
        });
        expect(served.tenancy).toEqual({ enabled: true });
        expect(served.lifecycle).toEqual({ class: 'record' });
        expect(served.publicSharing).toEqual({ enabled: true, redactFields: ['title'] });
        expect(served.external).toEqual({ remoteName: 't', columnMap: { TITLE: 'title' } });
        // `transfer` is a CRUD flag like `edit`: the predicate reading the denied
        // field goes, the switch and the readable predicate stay (the unclassified
        // fail-safe would drop the whole entry instead).
        expect(served.userActions).toEqual({
            edit: { enabled: true },
            delete: false,
            transfer: { enabled: true, disabledWhen: 'record.title == ""' },
        });
    });

    it('filters a list view\'s columns, and drops a view whose filter reads the denied field', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            listViews: {
                all: { label: 'All', columns: ['title', 'secret_score'] },
                high: { label: 'High', columns: ['title'], filter: [['secret_score', '>', 5]] },
            },
        });
        expect(served.listViews).toEqual({ all: { label: 'All', columns: ['title'] } });
    });

    it('drops an object-form column whose nested `prefix.field` / `summary.field` names the denied field', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            listViews: {
                all: {
                    label: 'All',
                    columns: [
                        { field: 'title', prefix: { field: 'secret_score', type: 'badge' } },
                        { field: 'title', summary: { type: 'sum', field: 'secret_score' } },
                        { field: 'id', prefix: { field: 'title', type: 'badge' }, summary: { type: 'count', field: 'title' } },
                        { field: 'title', summary: 'sum', type: 'currency', action: 'secret_score' },
                    ],
                },
                only: { label: 'Only', columns: [{ field: 'title', prefix: { field: 'secret_score', type: 'text' } }] },
            },
        });
        // Control: nested pointers to a readable field, the bare summary
        // vocabulary, a renderer type and an action id all stay.
        expect(served.listViews).toEqual({
            all: {
                label: 'All',
                columns: [
                    { field: 'id', prefix: { field: 'title', type: 'badge' }, summary: { type: 'count', field: 'title' } },
                    { field: 'title', summary: 'sum', type: 'currency', action: 'secret_score' },
                ],
            },
            only: { label: 'Only' },
        });
    });

    it('drops an object-form column carrying a key the column table does not classify, when it mentions the denied field', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            listViews: { all: { label: 'All', columns: [{ field: 'title', futureFacet: { field: 'secret_score' } }, { field: 'id', futureFacet: 'title' }] } },
        });
        expect(served.listViews.all.columns).toEqual([{ field: 'id', futureFacet: 'title' }]);
    });

    it('drops an action whose predicate reads the denied field — but not for a word in its prose', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            actions: [
                { name: 'rescore', label: 'Rescore', visible: 'record.secret_score > 0' },
                { name: 'retitle', label: 'Retitle', description: 'Ignores secret_score entirely.' },
            ],
        });
        expect(served.actions.map((a: any) => a.name)).toEqual(['retitle']);
    });

    // [#39182] A notice is display only: its sentence never costs the caller the
    // action; only its condition is a read, as every other predicate on it is.
    it('keeps an action whose notice SAYS a denied field\'s name, and drops one whose notice condition READS it', () => {
        const host = { type: 'api', target: '/x', params: [{ name: 'note', type: 'text' }] };
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            actions: [
                { ...host, name: 'prose_body', notices: { heads_up: { severity: 'warning', body: 'The secret_score is not sent.' } } },
                { ...host, name: 'locale_body', notices: { heads_up: { title: 'Heads up', body: { en: 'secret_score stays.', 'zh-CN': 'secret_score 保留。' } } } },
                { ...host, name: 'named_like_it', notices: { secret_score: { body: 'Named like the field.' } } },
                { ...host, name: 'reads_it', notices: { heads_up: { body: 'High.', visible: 'record.secret_score > 10' } } },
                { ...host, name: 'reads_envelope', notices: { heads_up: { body: 'High.', visible: { dialect: 'cel', source: 'record.secret_score > 10' } } } },
                { ...host, name: 'reads_other', notices: { heads_up: { body: 'secret_score aside.', visible: 'record.title != ""' } } },
                { ...host, name: 'unknown_key', notices: { heads_up: { body: 'x', futureFacet: 'secret_score' } } },
                { ...host, name: 'top_level_body', type: 'script', body: { language: 'js', source: 'return record.secret_score;' } },
            ],
        });
        // [#46075] `top_level_body` stays: an action's handler is not a position the caller is served.
        expect(served.actions.map((a: any) => a.name)).toEqual(['prose_body', 'locale_body', 'named_like_it', 'reads_other', 'top_level_body']);
        // Served as written: the mask removes an action, never part of a notice.
        expect(served.actions[0].notices).toEqual({ heads_up: { severity: 'warning', body: 'The secret_score is not sent.' } });
    });

    // [#46075] ADR-0106, amendment "an action's handler": the handler runs as the
    // system, so a field name in its code does not withhold the action.
    describe('[#46075] an action\'s handler is not a read', () => {
        const script = (name: string, source: string, extra: Record<string, unknown> = {}) => ({
            name, label: name, type: 'script', locations: ['record_header'],
            body: { language: 'js', source, capabilities: ['data.read'] },
            ...extra,
        });

        it('keeps an action whose handler names the denied field: in code, a comment, a string, another object\'s key', () => {
            const actions = [
                script('reads_it', 'return { ok: ctx.record.secret_score > 0 };'),
                script('in_a_comment', '// secret_score is settled elsewhere\nreturn { ok: true };'),
                script('in_a_string', 'return { message: "secret_score" };'),
                script('other_object_key', 'await ctx.api.object("audit_line").insert({ secret_score: 1 });\nreturn {};'),
                script('clean', 'return { ok: true };'),
            ];
            const served = mask({ name: 'thing', fields: fieldsWith(), actions });
            expect(served.actions.map((a: any) => a.name)).toEqual(['reads_it', 'in_a_comment', 'in_a_string', 'other_object_key', 'clean']);
            // Nothing else of the document named the field, so the list is the one handed in.
            expect(served.actions).toBe(actions);
        });

        it('reads none of the script keys, whatever their shape', () => {
            const served = mask({
                name: 'thing',
                fields: fieldsWith(),
                actions: [
                    { name: 'unlowered', type: 'script', handler: 'secret_score', capabilities: ['secret_score'], timeoutMs: 1000, memoryMb: 64 },
                    { name: 'body_as_text', type: 'script', body: 'record.secret_score' },
                    { name: 'body_keyed', type: 'script', body: { secret_score: true } },
                    { name: 'checked', type: 'script', handlerReads: { secret_score: 'The answer does not name secret_score.' } },
                ],
            });
            expect(served.actions.map((a: any) => a.name)).toEqual(['unlowered', 'body_as_text', 'body_keyed', 'checked']);
        });

        it('[#47065] `handlerReads` changes neither which actions are served nor which fields', () => {
            const source = 'return { ok: ctx.record.secret_score > 0 };';
            const handlerReads = { secret_score: 'The answer is a yes or no, never secret_score itself.' };
            const served = (mark: Record<string, unknown>) => mask({
                name: 'thing',
                fields: fieldsWith(),
                actions: [
                    script('reads_it', source, mark),
                    script('visible_reads', source, { visible: 'record.secret_score > 0', ...mark }),
                    script('param_field', source, { params: [{ field: 'secret_score' }], ...mark }),
                ],
            });
            const marked = served({ handlerReads });
            expect(marked.actions.map((a: any) => a.name)).toEqual(['reads_it']);
            expect(marked.actions.map((a: any) => a.name)).toEqual(served({}).actions.map((a: any) => a.name));
            expect(marked.fields).toEqual(served({}).fields);
            expect(marked.fields).not.toHaveProperty('secret_score');
        });

        it('still withholds the action for each position the caller would be served', () => {
            const source = 'return { ok: ctx.record.secret_score > 0 };';
            const served = mask({
                name: 'thing',
                fields: fieldsWith(),
                actions: [
                    script('param_field', source, { params: [{ field: 'secret_score' }] }),
                    script('param_default', source, { params: [{ name: 'note', type: 'text', defaultValue: 'secret_score' }] }),
                    script('visible_reads', source, { visible: 'record.secret_score > 0' }),
                    script('disabled_reads', source, { disabled: { dialect: 'cel', source: 'record.secret_score == 0' } }),
                    { name: 'patch_writes', label: 'Reset', type: 'script', operation: 'update', patch: { secret_score: 0 } },
                    script('notice_reads', source, { notices: { high: { body: 'High.', visible: 'record.secret_score > 10' } } }),
                    script('control', source, { params: [{ field: 'title' }], visible: 'record.title != ""' }),
                ],
            });
            expect(served.actions.map((a: any) => a.name)).toEqual(['control']);
        });

        it('…and for any other key that names the field, labels and messages apart: the general rule stands', () => {
            const source = 'return { ok: ctx.record.secret_score > 0 };';
            const served = mask({
                name: 'thing',
                fields: fieldsWith(),
                actions: [
                    script('target_names', source, { target: 'secret_score' }),
                    script('record_id_field', source, { recordIdField: 'secret_score' }),
                    script('pressed_reads', source, { pressed: 'record.secret_score > 0' }),
                    script('body_extra', source, { bodyExtra: { score: '{{ record.secret_score }}' } }),
                    script('label_says', source, { label: 'secret_score', confirmText: 'Reset secret_score?', successMessage: 'secret_score reset' }),
                ],
            });
            expect(served.actions.map((a: any) => a.name)).toEqual(['label_says']);
        });

        // [#47063] A param of a declared sentence is a hole the handler fills, not a field.
        it('keeps an action whose refusals or texts name the denied field: a param, a code, a reason, a key', () => {
            const source = 'throw { code: "ON_HOLD", params: { secret_score: "7" } };';
            const actions = [
                script('refusal_param', source, {
                    refusals: { ON_HOLD: { message: '{{secret_score}} is on hold.', status: 409, params: ['secret_score'] } },
                }),
                script('refusal_reason', source, {
                    refusals: { ON_HOLD: { message: 'On hold.', reasons: { secret_score: { message: 'secret_score is on hold.' } } } },
                }),
                // Named like keys the general walk reads in another way.
                script('refusal_reason_filter', source, {
                    refusals: { ON_HOLD: { message: 'On hold.', params: ['secret_score'], reasons: { filter: { message: '{{ secret_score }}' }, where: { message: 'x' } } } },
                }),
                script('text_param', source, { texts: { secret_score: { message: '{{ secret_score }} set.', params: ['secret_score'] } } }),
                script('clean', source),
            ];
            const served = mask({ name: 'thing', fields: fieldsWith(), actions });
            expect(served.actions).toBe(actions);
        });

        // [#47157] `locale: 'caller'` says whose language the sentence is in, whatever a field is called.
        it('keeps an action whose text is in the caller\'s language beside a denied field named `caller`', () => {
            const actions = [script('caller_text', 'return {};', { texts: { overdue: { message: 'Overdue.', locale: 'caller' } } })];
            const served = mask({ name: 'thing', fields: { ...fieldsWith(), caller: { type: 'text' } }, actions });
            expect(served.actions).toBe(actions);
        });

        it('…while the same action is withheld for a position it is served, and for a key or shape nothing declares', () => {
            const source = 'return {};';
            const refusals = { ON_HOLD: { message: '{{secret_score}}', params: ['secret_score'] } };
            const served = mask({
                name: 'thing',
                fields: fieldsWith(),
                actions: [
                    script('own_param', source, { refusals, params: [{ field: 'secret_score' }] }),
                    script('own_condition', source, { refusals, visible: 'record.secret_score > 0' }),
                    script('unknown_key', source, { refusals: { ON_HOLD: { message: 'x', futureFacet: 'secret_score' } } }),
                    script('unknown_key_of_a_reason', source, { refusals: { ON_HOLD: { message: 'x', reasons: { closed: { message: 'x', futureFacet: 'secret_score' } } } } }),
                    script('params_not_names', source, { refusals: { ON_HOLD: { message: 'x', params: [{ field: 'secret_score' }] } } }),
                    script('entry_not_an_object', source, { refusals: { ON_HOLD: 'secret_score' } }),
                    script('catalogue_not_a_map', source, { texts: ['secret_score'] }),
                    script('control', source, { refusals }),
                ],
            });
            expect(served.actions.map((a: any) => a.name)).toEqual(['control']);
        });

        it('serves a caller denied nothing the document it was handed', () => {
            const document = {
                name: 'thing',
                fields: fieldsWith(),
                actions: [script('reads_it', 'return ctx.record.secret_score;', { visible: 'record.secret_score > 0' })],
            };
            const everything = applyObjectSchemaMask(document, project(['id', 'title', 'secret_score']));
            expect(everything.document).toBe(document);
            expect(applyObjectSchemaMask(document, { kind: 'passthrough', reason: 'exempt' }).document).toBe(document);
        });
    });

    it('drops a list view KEYED by the denied field\'s name; the others stay', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            listViews: {
                secret_score: { label: 'By score', columns: ['title'] },
                all: { label: 'All', columns: ['title'] },
            },
        });
        expect(served.listViews).toEqual({ all: { label: 'All', columns: ['title'] } });
    });

    it('drops an action whose `patch` writes the denied field (a field-keyed block)', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith(),
            actions: [
                { name: 'zero', label: 'Zero', type: 'script', operation: 'update', patch: { secret_score: 0 } },
                { name: 'clear', label: 'Clear', type: 'script', operation: 'update', patch: { title: '' } },
            ],
        });
        expect(served.actions.map((a: any) => a.name)).toEqual(['clear']);
    });

    it('serves a field group keyed like the denied field — a group name is not a field reference', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({ group: 'secret_score' }),
            fieldGroups: [{ key: 'secret_score', label: 'Scores' }],
        });
        expect(served.fieldGroups).toEqual([{ key: 'secret_score', label: 'Scores' }]);
        expect(served.fields.title.group).toBe('secret_score');
    });

    it('[#35900] filters the denied field out of a group\'s own fields list and keeps the readable rest in order', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({}),
            fieldGroups: [
                { key: 'main', label: 'Main', fields: ['secret_score', 'title', 'id'] },
                { key: 'other', label: 'Other', fields: ['id'] },
            ],
        });
        expect(served.fieldGroups).toEqual([
            { key: 'main', label: 'Main', fields: ['title', 'id'] },
            { key: 'other', label: 'Other', fields: ['id'] },
        ]);
    });

    it('[#35900] CONTROL: a fields list naming only readable fields is served as written', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({}),
            fieldGroups: [{ key: 'main', label: 'Main', fields: ['title', 'id'] }],
        });
        expect(served.fieldGroups).toEqual([{ key: 'main', label: 'Main', fields: ['title', 'id'] }]);
    });

    it('[#27069] serves relatedLists and a group relatedList naming a child that shares the denied field\'s name', () => {
        // The entries name CHILD objects (or `object.field`), never a field of
        // this object, so a child called like the denied field is still served.
        const served = mask({
            name: 'thing',
            fields: fieldsWith({}),
            relatedLists: ['secret_score', 'task.thing_id'],
            fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'secret_score.thing_id' }],
        });
        expect(served.relatedLists).toEqual(['secret_score', 'task.thing_id']);
        expect(served.fieldGroups).toEqual([{ key: 'lines', label: 'Lines', relatedList: 'secret_score.thing_id' }]);
    });

    it('[#35899] serves a relatedLists object entry whose columns share the denied field\'s name', () => {
        // The columns are fields of the CHILD, judged on the child (#41415);
        // filtering them against THIS object's denied set would drop an
        // unrelated child column.
        const entries = [{ list: 'task', label: 'Open tasks', columns: ['subject', 'secret_score'] }, 'sys_activity'];
        const served = applyObjectSchemaMask({ name: 'thing', fields: fieldsWith({}), relatedLists: entries }, {
            kind: 'project', readable: new Set(['id', 'title']), related: new Map([['task', new Set(['subject', 'secret_score'])]]),
        }).document as Record<string, any>;
        expect(served.relatedLists).toEqual(entries);
    });

    describe('[#41415] a relatedLists entry\'s columns are judged on the CHILD its list names', () => {
        /** The caller reads `id`, `title` here and `childReadable` on `task`. */
        const maskWithChild = (document: Record<string, unknown>, childReadable: string[] | undefined) =>
            applyObjectSchemaMask(document, {
                kind: 'project',
                readable: new Set(['id', 'title', 'secret_score']),
                related: new Map([['task', childReadable === undefined ? undefined : new Set(childReadable)]]),
            });
        const entries = [
            { list: 'task.thing_id', label: 'Open tasks', columns: ['subject', 'hidden_cost', 'due'] },
            'sys_activity',
            { list: 'task', label: 'All tasks' },
        ];

        it('filters out a column the caller cannot read on the child, keeping the readable ones in order', () => {
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), relatedLists: entries }, ['subject', 'due']);
            // Nothing of THIS object is denied, yet the body varies with the child read.
            expect(result.denied).toEqual([]);
            expect(result.fingerprint).not.toBe('');
            expect((result.document as any).relatedLists).toEqual([
                { list: 'task.thing_id', label: 'Open tasks', columns: ['subject', 'due'] },
                'sys_activity',
                { list: 'task', label: 'All tasks' },
            ]);
        });

        it('filters a list placement an object extension folded onto the parent the same way', () => {
            // The registry fold writes a list placement's `label` / `columns`
            // onto the parent's entry; the served document carries them there.
            const placed = [{ list: 'task', columns: ['hidden_cost', 'subject'] }, '*'];
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), relatedLists: placed }, ['subject']);
            expect((result.document as any).relatedLists).toEqual([{ list: 'task', columns: ['subject'] }, '*']);
        });

        it('serves the columns whole to a caller who reads every named child field', () => {
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), relatedLists: entries }, ['subject', 'hidden_cost', 'due']);
            expect((result.document as any).relatedLists).toBe(entries);
        });

        it('deletes columns the child read empties, so the tab falls back to the child\'s derived columns', () => {
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), relatedLists: entries }, ['other']);
            expect((result.document as any).relatedLists[0]).toEqual({ list: 'task.thing_id', label: 'Open tasks' });
        });

        it('fails closed when the child\'s readable set is undetermined or was never related', () => {
            const expected = [{ list: 'task.thing_id', label: 'Open tasks' }, 'sys_activity', { list: 'task', label: 'All tasks' }];
            const undetermined = maskWithChild({ name: 'thing', fields: fieldsWith({}), relatedLists: entries }, undefined);
            expect((undetermined.document as any).relatedLists).toEqual(expected);
            const unrelated = applyObjectSchemaMask({ name: 'thing', fields: fieldsWith({}), relatedLists: entries }, project(['id', 'title', 'secret_score']));
            expect((unrelated.document as any).relatedLists).toEqual(expected);
        });

        it('[#46178] drops a recordLink whose child field the caller cannot read, keeping the entry', () => {
            const linked = [{ list: 'task', label: 'All tasks', recordLink: { recordId: 'project' } }];
            const document = { name: 'thing', fields: fieldsWith({}), relatedLists: linked };
            const withheld = maskWithChild(document, ['subject']);
            expect((withheld.document as any).relatedLists).toEqual([{ list: 'task', label: 'All tasks' }]);
            expect(withheld.fingerprint).not.toBe('');
            expect((maskWithChild(document, undefined).document as any).relatedLists).toEqual([{ list: 'task', label: 'All tasks' }]);
            const read = maskWithChild(document, ['project']);
            expect((read.document as any).relatedLists).toBe(linked);
            expect(read.fingerprint).toBe('');
        });

        it('leaves entries without columns untouched', () => {
            const bare = ['task', { list: 'task.thing_id', label: 'Open tasks' }, 'sys_activity'];
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), relatedLists: bare }, undefined);
            expect(result.fingerprint).toBe('');
            expect((result.document as any).relatedLists).toBe(bare);
        });

        it('relates the caller on the child each entry names, asking once', async () => {
            const asked: string[] = [];
            const posture: ObjectSchemaMaskPosture = {
                kind: 'project', readable: new Set(['id', 'title']),
                relate: async (object) => { asked.push(object); return new Set(['subject']); },
            };
            const document = { name: 'thing', fields: fieldsWith({}), relatedLists: [...entries, { list: 'task', columns: ['due'] }] };
            const related = await relateObjectSchemaMaskPosture(posture, document);
            expect(asked).toEqual(['task']);
            expect([...(related as any).related.get('task')]).toEqual(['subject']);
        });

        it('removes an entry\'s columns the scrub cannot attribute even when nothing else starts the walk (L2 N7)', async () => {
            // No `list`, `columns` that is no list, a column that is no string: the
            // scrub removes them whatever the caller reads, so the reads list names
            // the unattributed read, which is never asked about and always unreadable.
            const odd = [{ columns: ['subject'] }, { list: 'task', columns: 'subject' }, { list: 'thing.parent_id', columns: [7, 'title'] }];
            const document = { name: 'thing', fields: fieldsWith({}), relatedLists: odd };
            expect(objectOverrideReads(document)).toEqual([UNATTRIBUTED_READ, UNATTRIBUTED_READ, UNATTRIBUTED_READ]);
            const asked: string[] = [];
            const posture = await relateObjectSchemaMaskPosture({
                kind: 'project', readable: new Set(['id', 'title', 'secret_score']),
                relate: async (object) => { asked.push(object); return new Set(['subject']); },
            }, document);
            expect(asked).toEqual([]);
            const result = applyObjectSchemaMask(document, posture);
            expect(result.denied).toEqual([]);
            expect(result.fingerprint).not.toBe('');
            expect((result.document as any).relatedLists).toEqual([{}, { list: 'task' }, { list: 'thing.parent_id', columns: ['title'] }]);
        });

        it('reads a dotted column on the child by its root field', () => {
            const document = { name: 'thing', fields: fieldsWith({}), relatedLists: [{ list: 'task', columns: ['owner.name', 'due'] }] };
            expect(objectOverrideReads(document)).toEqual([{ object: 'task', field: 'owner' }, { object: 'task', field: 'due' }]);
            const result = maskWithChild(document, ['owner']);
            expect((result.document as any).relatedLists).toEqual([{ list: 'task', columns: ['owner.name'] }]);
        });

        it('judges a list of this object\'s own children against THIS object\'s denied set', () => {
            const self = [{ list: 'thing.parent_id', columns: ['title', 'secret_score'] }];
            const served = mask({ name: 'thing', fields: fieldsWith({}), relatedLists: self });
            expect(served.relatedLists).toEqual([{ list: 'thing.parent_id', columns: ['title'] }]);
        });
    });

    describe('[#41414] a placing group\'s table keys are judged on the CHILD it places', () => {
        /** The caller reads `id`, `title` here and `childReadable` on `task`. */
        const maskWithChild = (document: Record<string, unknown>, childReadable: string[] | undefined) =>
            applyObjectSchemaMask(document, {
                kind: 'project',
                readable: new Set(['id', 'title']),
                related: new Map([['task', childReadable === undefined ? undefined : new Set(childReadable)]]),
            });
        const group = {
            key: 'lines', label: 'Lines', relatedList: 'task.thing_id',
            tableColumns: ['subject', 'secret_score'],
            formColumns: [
                { name: 'subject', readonlyWhen: 'record.secret_score > 0' },
                { name: 'secret_score', label: 'Score' },
                { name: 'qty', computed: true, expr: 'record.qty * secret_score' },
                { name: 'rate', requiredWhen: "parent.title == 'x'" },
                { name: 'note', readonlyWhen: 'parent.secret_score > 0' },
            ],
            inlineEdit: 'grid',
            amountField: 'secret_score',
        };

        it('serves them whole to a caller who reads the named child fields, though one shares THIS object\'s denied name (L2 N1: the parent-denied pin)', () => {
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), fieldGroups: [group] }, ['subject', 'secret_score', 'qty', 'rate', 'note']);
            expect(result.denied).toEqual(['secret_score']);
            // Only the header read of THIS object's denied field goes.
            const formColumns = [...group.formColumns.slice(0, 4), { name: 'note' }];
            expect((result.document as any).fieldGroups).toEqual([{ ...group, formColumns }]);
        });

        it('filters out what a caller denied a CHILD field reads, and deletes the totals pointer (L2 S1: the child-denied pin)', () => {
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), fieldGroups: [group] }, ['subject', 'qty', 'rate', 'note']);
            expect((result.document as any).fieldGroups).toEqual([{
                key: 'lines', label: 'Lines', relatedList: 'task.thing_id',
                tableColumns: ['subject'],
                // The denied column goes, so do a column computed from it and a
                // predicate reading it on the row; a `parent.*` read is this object's.
                formColumns: [{ name: 'subject' }, { name: 'rate', requiredWhen: "parent.title == 'x'" }, { name: 'note' }],
                inlineEdit: 'grid',
            }]);
            // Nothing of THIS object is denied here, yet the body varies with the child read.
            const whole = { ...fieldsWith({}) };
            const thisWhole = applyObjectSchemaMask({ name: 'thing', fields: whole, fieldGroups: [group] }, {
                kind: 'project', readable: new Set(['id', 'title', 'secret_score']),
                related: new Map([['task', new Set(['subject', 'qty', 'rate', 'note'])]]),
            });
            expect(thisWhole.denied).toEqual([]);
            expect(thisWhole.fingerprint).not.toBe('');
            expect((thisWhole.document as any).fieldGroups[0]).not.toHaveProperty('amountField');
        });

        describe('a served predicate that reads a field the reader may not see is left out, whichever way it is written', () => {
            /** Every way `os validate` accepts a read of a field of the root `$`. */
            const spellings = [
                '$.secret_score > 0', '$ . secret_score > 0', '$ // the root\n.secret_score > 0', "'//' == '' || $.secret_score > 0", "true // '''\n && $.secret_score > 0 // '''", '$.?secret_score.orValue(0) > 0',
                "$['secret_score'] > 0", '$["secret_score"] > 0', "$ [ 'secret_score' ] > 0", "$[?'secret_score'].orValue(0) > 0",
                "$['''secret_score'''] > 0", '$["""secret_score"""] > 0', "$[r'secret_score'] > 0", "$['\\x73ecret_score'] > 0",
                "$['secret_' + 'score'] > 0", 'has($.secret_score)', '($).secret_score > 0', '[$][0].secret_score > 0',
                '[$].exists(r, r.secret_score > 0)', "{'a': $}.a.secret_score > 0", '(true ? $ : $).secret_score > 0',
                "$.exists(k, k == 'secret_score')", "'secret_score' in $", '$ != null && ($).secret_score > 0',
                "'secret_score' in $ == null", "null != $ in ['secret_score']", "$['secret_score > 0", "true // see $.secret_score", "title == '$.secret_score'",
            ];
            const readers = [
                ['parent', 'the header field', ['note', 'rate', 'secret_score']],
                ['record', 'the field of the row', ['note', 'rate']],
            ] as const;
            const served = (key: string, source: string, childReadable: readonly string[]) => maskWithChild({
                name: 'thing', fields: fieldsWith({}),
                fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'task', formColumns: [{ name: 'note', [key]: source }] }],
            }, [...childReadable]);

            describe.each(['visibleWhen', 'readonlyWhen', 'requiredWhen'])('%s', (key) => {
                it.each(readers.flatMap(([root, of, childReadable]) => spellings.map((s) => [s.split('$').join(root), of, childReadable] as const)))(
                    '%s, %s', (source, _of, childReadable) => {
                        for (const written of [source, { dialect: 'cel', source }] as unknown as string[]) {
                            const result = served(key, written, childReadable);
                            expect((result.document as any).fieldGroups[0].formColumns).toEqual([{ name: 'note' }]);
                            expect(result.fingerprint).not.toBe('');
                        }
                    },
                );

                it.each([
                    "parent.title == 'x'", "parent['title'] == 'secret_score'", 'parent != null && parent.title != null', 'null != record && record.rate > 0',
                    'record.note != null || parent.?title.orValue("") == "record"', 'record["rate"] > 0 && previous.rate > 0', 'true ? record.rate > 0 : false', 'record.rate > 0 // not the secret_score', 'record.rate > 0 // Set on the record. Then fixed, as in the parent. Ask.',
                ])('keeps %s, whose fields the reader sees', (source) => {
                    const column = { name: 'note', [key]: { dialect: 'cel', source, meta: { rationale: "It's locked for the record. Ask the record's owner, or that of the parent. Then wait." } } };
                    const document = { name: 'thing', fields: fieldsWith({}), fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'task', formColumns: [column] }] };
                    expect((maskWithChild(document, ['note', 'rate']).document as any).fieldGroups[0].formColumns).toEqual([column]);
                });
            });

            it.each([
                'Locked while $.secret_score > 0', 'See https://x.test/a. Locks when $.secret_score > 0', 'Locked:\n$.secret_score > 0',
                'Locked:\t$.secret_score > 0', "It's $.secret_score that locks it", 'Locks "$.secret_score"', 'a\\$.secret_score',
            ])('leaves out a predicate whose description names the field: %s', (text) => {
                for (const [root, , childReadable] of readers) {
                    for (const meta of [{ rationale: text.split('$').join(root) }, { rationale: { notes: [text.split('$').join(root)] } }]) {
                        const result = served('readonlyWhen', { dialect: 'cel', source: 'true', meta } as unknown as string, childReadable);
                        expect((result.document as any).fieldGroups[0].formColumns).toEqual([{ name: 'note' }]);
                    }
                }
            });

            it('leaves out a predicate whose `ast` holds the root, the one beside a `source` the reader sees included', () => {
                for (const [root, , childReadable] of readers) {
                    const ast = { op: '.', args: [{ op: 'id', args: root }, 'title'] };
                    for (const value of [{ dialect: 'cel', source: 'true', ast }, { dialect: 'cel', ast }]) {
                        const result = served('readonlyWhen', value as unknown as string, [...childReadable, 'title']);
                        expect((result.document as any).fieldGroups[0].formColumns).toEqual([{ name: 'note' }]);
                    }
                }
            });

            it('reads a long text of unclosed quotes once', () => {
                const text = "'\\".repeat(200_000);
                expect(celRootMemberReads(`${text} record.x`, new Set(['record']))).toEqual([UNNAMED_MEMBER]);
                expect(celRootMemberReads('"""\\'.repeat(100_000), new Set(['record']))).toEqual([]);
            });

            it('judges a group of this object\'s own children against this object, and keeps every spelling while nothing is denied', () => {
                const document = (source: string) => ({ name: 'thing', fields: fieldsWith({}), fieldGroups: [
                    { key: 'parts', label: 'Parts', relatedList: 'thing.parent_id', formColumns: [{ name: 'title', readonlyWhen: source }] },
                ] });
                for (const source of spellings.map((s) => s.split('$').join('record'))) {
                    expect((mask(document(source)) as any).fieldGroups[0].formColumns).toEqual([{ name: 'title' }]);
                    const whole = applyObjectSchemaMask(document(source), project(['id', 'title', 'secret_score']));
                    expect((whole.document as any).fieldGroups[0].formColumns).toEqual([{ name: 'title', readonlyWhen: source }]);
                }
            });
        });

        it('[#46538] keeps a column whose `visibleWhen` it leaves out, and any other column\'s', () => {
            const shown = { ...group, tableColumns: undefined, amountField: undefined, formColumns: [
                { name: 'note', visibleWhen: { dialect: 'cel', source: 'parent.secret_score > 0' } },
                { name: 'rate', visibleWhen: { dialect: 'cel', source: "parent.title == 'x'" } },
            ] };
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), fieldGroups: [shown] }, ['note', 'rate', 'secret_score']);
            expect((result.document as any).fieldGroups[0].formColumns).toEqual([{ name: 'note' }, shown.formColumns[1]]);
        });

        it('deletes a key the child read empties, so the readers fall back to the relationship field\'s own', () => {
            const only = { key: 'lines', label: 'Lines', relatedList: 'task', tableColumns: ['secret_score'], formColumns: [{ name: 'secret_score' }], amountField: 'secret_score', inlineEdit: 'form' };
            const result = maskWithChild({ name: 'thing', fields: fieldsWith({}), fieldGroups: [only] }, ['subject']);
            expect((result.document as any).fieldGroups).toEqual([{ key: 'lines', label: 'Lines', relatedList: 'task', inlineEdit: 'form' }]);
        });

        it('fails closed when the child\'s readable set is undetermined or was never related', () => {
            const expected = [{ key: 'lines', label: 'Lines', relatedList: 'task.thing_id', inlineEdit: 'grid' }];
            const undetermined = maskWithChild({ name: 'thing', fields: fieldsWith({}), fieldGroups: [group] }, undefined);
            expect((undetermined.document as any).fieldGroups).toEqual(expected);
            const unrelated = applyObjectSchemaMask({ name: 'thing', fields: fieldsWith({}), fieldGroups: [group] }, project(['id', 'title', 'secret_score']));
            expect((unrelated.document as any).fieldGroups).toEqual(expected);
        });

        it('relates the caller on the child the group places, asking once', async () => {
            const asked: string[] = [];
            const posture: ObjectSchemaMaskPosture = {
                kind: 'project', readable: new Set(['id', 'title']),
                relate: async (object) => { asked.push(object); return new Set(['subject']); },
            };
            const document = { name: 'thing', fields: fieldsWith({}), fieldGroups: [group, { ...group, key: 'more' }] };
            const related = await relateObjectSchemaMaskPosture(posture, document);
            expect(asked).toEqual(['task']);
            expect([...(related as any).related.get('task')]).toEqual(['subject']);
        });

        it('judges a group placing this object\'s own child list against THIS object\'s denied set', () => {
            const self = { key: 'children', label: 'Children', relatedList: 'thing.parent_id', tableColumns: ['title', 'secret_score'], amountField: 'secret_score' };
            const served = mask({ name: 'thing', fields: fieldsWith({}), fieldGroups: [self] });
            expect(served.fieldGroups).toEqual([{ key: 'children', label: 'Children', relatedList: 'thing.parent_id', tableColumns: ['title'] }]);
        });
    });

    it('deletes an UNCLASSIFIED key that mentions the denied field — fail-safe, never a leak', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), futureKey: { pick: 'record.secret_score' }, otherKey: 'title' });
        expect(served).not.toHaveProperty('futureKey');
        expect(served.otherKey).toBe('title');
    });
});

describe('[ADR-0106 D1] references to a denied field — inside a READABLE field', () => {
    it('filters `relatedListColumns` and `dependsOn` (both entry shapes)', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({
                relatedListColumns: ['title', 'secret_score'],
                dependsOn: ['id', { field: 'secret_score', param: 's' }],
            }),
        });
        expect(served.fields.title.relatedListColumns).toEqual(['title']);
        expect(served.fields.title.dependsOn).toEqual(['id']);
    });

    it('reads a dotted path rooted at the denied field as a reference to it — keys, names and pointers alike', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({ relatedListFilter: { 'secret_score.city': 'x' }, relatedListColumns: ['title', 'secret_score.city'] }),
            nameField: 'secret_score.city',
            displayNameField: 'title.city',
            lifecycle: { class: 'record', retention: { maxAge: '30d', onlyWhen: { 'secret_score.city': 'x' } } },
            listViews: { all: { label: 'All', columns: ['title.city', 'secret_score.city'] } },
        });
        expect(served.fields.title).not.toHaveProperty('relatedListFilter');
        expect(served.fields.title.relatedListColumns).toEqual(['title']);
        expect(served).not.toHaveProperty('nameField');
        expect(served.displayNameField).toBe('title.city');
        expect(served.lifecycle).toEqual({ class: 'record', retention: { maxAge: '30d' } });
        expect(served.listViews.all.columns).toEqual(['title.city']);
    });

    it('reads a `dependsOn` entry\'s `param` as the lookup target\'s key, not a field of this object', () => {
        const served = mask({ name: 'thing', fields: fieldsWith({ dependsOn: [{ field: 'id', param: 'secret_score' }] }) });
        expect(served.fields.title.dependsOn).toEqual([{ field: 'id', param: 'secret_score' }]);
    });

    it('deletes the formula and predicates that read the denied field; the field and its other facets stay', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({
                label: 'Title',
                expression: { dialect: 'cel', source: 'record.secret_score * 2' },
                visibleWhen: 'record.secret_score > 0',
                requiredWhen: 'record.id != null',
                relatedListFilter: { secret_score: { $gt: 0 } },
                options: [{ value: 'a', label: 'A', visibleWhen: 'record.secret_score > 1' }],
            }),
        });
        expect(served.fields.title).toEqual({
            type: 'text',
            label: 'Title',
            requiredWhen: 'record.id != null',
            options: [{ value: 'a', label: 'A' }],
        });
    });

    it('drops a cell formatting rule whose condition reads the denied field WHOLE, keeping the others in order (#22228)', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({
                conditionalFormatting: [
                    { condition: 'value == null', style: { color: '#6b7280' } },
                    { condition: { dialect: 'cel', source: 'record.secret_score > 90' }, style: { color: '#b91c1c' } },
                    { condition: "record.id != ''", style: { fontWeight: '600' } },
                ],
            }),
        });
        // Not `{ style }` alone: a rule without its condition would read as
        // always-on, so the whole rule goes.
        expect(served.fields.title.conditionalFormatting).toEqual([
            { condition: 'value == null', style: { color: '#6b7280' } },
            { condition: "record.id != ''", style: { fontWeight: '600' } },
        ]);

        const allDenied = mask({
            name: 'thing',
            fields: fieldsWith({ conditionalFormatting: [{ condition: 'record.secret_score > 90', style: { color: '#b91c1c' } }] }),
        });
        expect(allDenied.fields.title).not.toHaveProperty('conditionalFormatting');
    });

    it('scrubs the inline master-detail grid — its columns are THIS (child) object\'s own fields', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({
                type: 'master_detail',
                reference: 'parent_thing',
                inlineColumns: [
                    { name: 'id' },
                    { name: 'secret_score', label: 'Score' },
                    { name: 'title', label: 'Title', type: 'lookup', reference: 'other', displayField: 'secret_score', readonlyWhen: 'record.secret_score > 0' },
                    { name: 'id', computed: true, expr: 'secret_score * 2' },
                    { name: 'title', computed: true, expr: 'id + 1' },
                ],
                inlineAmountField: 'secret_score',
            }),
        });
        expect(served.fields.title.inlineColumns).toEqual([
            { name: 'id' },
            // `displayField` names a field of the lookup's own target — kept.
            { name: 'title', label: 'Title', type: 'lookup', reference: 'other', displayField: 'secret_score' },
            { name: 'title', computed: true, expr: 'id + 1' },
        ]);
        expect(served.fields.title).not.toHaveProperty('inlineAmountField');
    });

    // [#36806] No server judges the hand lock, and the console fails it closed:
    // a predicate the caller cannot be served must not silently OPEN the field.
    it('[#36806] serves a field locked by hand (`uiReadonly: true`) when its `uiReadonlyWhen` reads the denied field', () => {
        const served = mask({ name: 'thing', fields: fieldsWith({ uiReadonlyWhen: 'record.secret_score > 0' }) });
        expect(served.fields.title).not.toHaveProperty('uiReadonlyWhen');
        expect(served.fields.title.uiReadonly).toBe(true);
    });

    it('[#36806] CONTROL: a `uiReadonlyWhen` over readable fields is served as written, with no static lock added', () => {
        const served = mask({ name: 'thing', fields: fieldsWith({ uiReadonlyWhen: "record.id != ''" }) });
        expect(served.fields.title.uiReadonlyWhen).toBe("record.id != ''");
        expect(served.fields.title).not.toHaveProperty('uiReadonly');
    });

    it('[#36806] CONTROL: a deleted `readonlyWhen` adds no hand lock (the server still judges it), nor does a field already `readonly`', () => {
        const served = mask({ name: 'thing', fields: fieldsWith({ readonlyWhen: 'record.secret_score > 0' }) });
        expect(served.fields.title).not.toHaveProperty('readonlyWhen');
        expect(served.fields.title).not.toHaveProperty('uiReadonly');
        const locked = mask({ name: 'thing', fields: fieldsWith({ readonly: true, uiReadonlyWhen: 'record.secret_score > 0' }) });
        expect(locked.fields.title).not.toHaveProperty('uiReadonly');
        expect(locked.fields.title.readonly).toBe(true);
    });

    // [#37402] The object level: the whole-record hand lock fails closed the same way.
    it('[#37402] serves the object-level `uiReadonlyWhen` as the constant `true` when it reads the denied field', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), uiReadonlyWhen: 'record.secret_score > 0' });
        expect(served.uiReadonlyWhen).toBe('true');
        const envelope = mask({ name: 'thing', fields: fieldsWith(), uiReadonlyWhen: { dialect: 'cel', source: 'record.secret_score > 0' } });
        expect(envelope.uiReadonlyWhen).toEqual({ dialect: 'cel', source: 'true' });
    });

    it('[#37402] CONTROL: an object-level `uiReadonlyWhen` over readable fields is served as written', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), uiReadonlyWhen: "record.title != ''" });
        expect(served.uiReadonlyWhen).toBe("record.title != ''");
    });

    // [ADR-0162 D1] The closed states are keyed by this object's fields.
    it('[ADR-0162] drops a `closedStates` entry keyed by the denied field, and keeps the readable one', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), closedStates: { secret_score: ['high'], title: ['done'] } });
        expect(served.closedStates).toEqual({ title: ['done'] });
    });

    it('[ADR-0162] deletes `closedStates` when its only entry is keyed by the denied field', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), closedStates: { secret_score: ['high'] } });
        expect('closedStates' in served).toBe(false);
    });

    it('[ADR-0162] CONTROL: a closing VALUE spelled like the denied field is a literal, served as written', () => {
        const served = mask({ name: 'thing', fields: fieldsWith(), closedStates: { title: ['secret_score'] } });
        expect(served.closedStates).toEqual({ title: ['secret_score'] });
    });

    it('drops a `lookupAutofill` pair whose target is denied, and keeps a source named on the referenced object', () => {
        // #27945 — `target` is a field of THIS object; `source` names a field of
        // the lookup's `reference` object, which this projection cannot judge.
        const served = mask({
            name: 'thing',
            fields: fieldsWith({
                type: 'lookup',
                reference: 'other',
                lookupAutofill: [
                    { target: 'id', source: 'secret_score' },
                    { target: 'secret_score', source: 'price', overwrite: true },
                ],
            }),
        });
        expect(served.fields.title.lookupAutofill).toEqual([{ target: 'id', source: 'secret_score' }]);

        const allDenied = mask({
            name: 'thing',
            fields: fieldsWith({ type: 'lookup', reference: 'other', lookupAutofill: [{ target: 'secret_score', source: 'price' }] }),
        });
        expect(allDenied.fields.title).not.toHaveProperty('lookupAutofill');
    });

    it('keeps a readable inline amount field, and deletes a grid left with no column', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({ type: 'master_detail', inlineColumns: [{ name: 'secret_score' }], inlineAmountField: 'id' }),
        });
        expect(served.fields.title).not.toHaveProperty('inlineColumns');
        expect(served.fields.title.inlineAmountField).toBe('id');
    });

    it('deletes a `referenceDeletedWhen` predicate whose sibling is denied, and keeps one over a readable sibling', () => {
        // #23735 — `field` names a sibling `select` of this object; `value` is an
        // option value, never a field, so a value spelled like a denied field
        // costs nothing.
        const denied = mask({
            name: 'thing',
            fields: fieldsWith({ referenceVia: 'id', referenceDeletedWhen: { field: 'secret_score', value: 'gone' } }),
        });
        expect(denied.fields.title).not.toHaveProperty('referenceDeletedWhen');
        expect(denied.fields.title.referenceVia).toBe('id');

        const readable = mask({
            name: 'thing',
            fields: fieldsWith({ referenceVia: 'id', referenceDeletedWhen: { field: 'id', value: 'secret_score' } }),
        });
        expect(readable.fields.title.referenceDeletedWhen).toEqual({ field: 'id', value: 'secret_score' });
    });

    it('deletes a `suggestFrom` whose source is denied, and keeps one over a readable source', () => {
        const denied = mask({
            name: 'thing',
            fields: fieldsWith({ suggestFrom: { field: 'secret_score', transform: 'slugify' } }),
        });
        expect(denied.fields.title).not.toHaveProperty('suggestFrom');

        const readable = mask({
            name: 'thing',
            fields: fieldsWith({ suggestFrom: { field: 'id', transform: 'slugify' } }),
        });
        expect(readable.fields.title.suggestFrom).toEqual({ field: 'id', transform: 'slugify' });
    });

    it('leaves names of ANOTHER object\'s fields alone — they are that object\'s projection', () => {
        const served = mask({
            name: 'thing',
            fields: fieldsWith({ type: 'lookup', reference: 'other', lookupColumns: ['secret_score'], displayField: 'secret_score' }),
        });
        expect(served.fields.title.lookupColumns).toEqual(['secret_score']);
        expect(served.fields.title.displayField).toBe('secret_score');
    });
});

describe('[ADR-0106 D1] a denied field named like a schema word costs only its own references', () => {
    /** `type` and `source` are both denied; `title` is the readable control. */
    const maskWords = (document: Record<string, unknown>) =>
        applyObjectSchemaMask(document, project(['id', 'title'])).document as Record<string, any>;
    const wordFields = (extra: Record<string, unknown> = {}) => ({
        id: { type: 'text' },
        title: { type: 'text', ...extra },
        type: { type: 'text' },
        source: { type: 'text' },
    });

    it('keeps every rule that does not read `type` / `source`, though each carries a `type` key and a `{ dialect, source }` envelope', () => {
        const served = maskWords({
            name: 'thing',
            fields: wordFields(),
            validations: [
                { type: 'script', name: 'title_set', condition: { dialect: 'cel', source: 'record.title == ""' }, message: 'x' },
                { type: 'format', name: 'title_url', field: 'title', format: 'url', message: 'x' },
                { type: 'script', name: 'typed', condition: { dialect: 'cel', source: 'record.type == "a"' }, message: 'x' },
                { type: 'cross_field', name: 'pair', fields: ['source', 'title'], condition: 'true', message: 'x' },
            ],
            indexes: [{ name: 'by_title', fields: ['title'], unique: 'global' }, { fields: ['source'] }],
        });
        expect(served.validations.map((r: any) => r.name)).toEqual(['title_set', 'title_url']);
        expect(served.indexes).toEqual([{ name: 'by_title', fields: ['title'], unique: 'global' }]);
    });

    it('keeps every list view and action that does not read them, though each carries a `type` key', () => {
        const served = maskWords({
            name: 'thing',
            fields: wordFields(),
            listViews: {
                all: { label: 'All', type: 'grid', columns: ['title', 'type'], filter: [{ field: 'title', operator: 'is_not_null' }] },
                typed: { label: 'Typed', type: 'grid', columns: ['title'], filter: [{ field: 'type', operator: 'equals', value: 'a' }] },
            },
            actions: [
                { name: 'retitle', label: 'Retitle', type: 'script', visible: { dialect: 'cel', source: 'record.title != null' } },
                { name: 'resource', label: 'Re-source', type: 'script', visible: 'record.source != null' },
            ],
        });
        expect(served.listViews).toEqual({
            all: { label: 'All', type: 'grid', columns: ['title'], filter: [{ field: 'title', operator: 'is_not_null' }] },
        });
        expect(served.actions.map((a: any) => a.name)).toEqual(['retitle']);
    });

    it('keeps a readable field\'s CEL envelopes; a field-keyed filter still keys on the field name', () => {
        const served = maskWords({
            name: 'thing',
            fields: wordFields({
                visibleWhen: { dialect: 'cel', source: 'record.id != null' },
                expression: { dialect: 'cel', source: 'record.id * 2' },
                relatedListFilter: { type: { $eq: 'a' } },
            }),
            lifecycle: { class: 'record', retention: { maxAge: '30d', onlyWhen: { source: 'import' } } },
        });
        expect(served.fields.title.visibleWhen).toEqual({ dialect: 'cel', source: 'record.id != null' });
        expect(served.fields.title.expression).toEqual({ dialect: 'cel', source: 'record.id * 2' });
        expect(served.fields.title).not.toHaveProperty('relatedListFilter');
        expect(served.lifecycle).toEqual({ class: 'record', retention: { maxAge: '30d' } });
    });

    it('a field-keyed filter does not read a `$`-operator as a field: denied `and` keeps `$and` over readable fields', () => {
        const served = applyObjectSchemaMask({
            name: 'thing',
            fields: { id: { type: 'text' }, title: { type: 'text', relatedListFilter: { $and: [{ id: { $ne: null } }] } }, and: { type: 'text' } },
        }, project(['id', 'title'])).document as Record<string, any>;
        expect(served.fields.title.relatedListFilter).toEqual({ $and: [{ id: { $ne: null } }] });
    });
});

describe('[ADR-0106 D1/D3] the projection stays pure', () => {
    const SOURCE = {
        name: 'thing',
        fields: fieldsWith({ visibleWhen: 'record.secret_score > 0' }),
        validations: [{ type: 'script', name: 'cap', condition: 'record.secret_score > 1', message: 'x' }],
    };

    it('never mutates the shared cache entry', () => {
        const source = JSON.parse(JSON.stringify(SOURCE));
        const before = JSON.stringify(source);
        mask(source);
        expect(JSON.stringify(source)).toBe(before);
    });

    it('serves the SAME reference to a caller who denies nothing', () => {
        expect(applyObjectSchemaMask(SOURCE, project(['id', 'title', 'secret_score'])).document).toBe(SOURCE);
    });

    it('is total on a cyclic document: it terminates, and still removes the reference', () => {
        const cyclic: Record<string, any> = { name: 'thing', fields: fieldsWith() };
        const loop: Record<string, any> = { pick: 'record.secret_score' };
        loop.self = loop;
        cyclic.futureKey = loop;
        cyclic.otherKey = { back: cyclic };
        cyclic.validations = [{ type: 'script', name: 'cap', condition: 'record.title == ""', message: 'x' }];
        cyclic.validations[0].again = cyclic.validations;
        const served = mask(cyclic);
        expect(served).not.toHaveProperty('futureKey');
        expect(served.validations.map((r: any) => r.name)).toEqual(['cap']);
    });

    it('keeps the document\'s key order', () => {
        expect(Object.keys(mask({ ...SOURCE, label: 'Thing' }))).toEqual(['name', 'fields', 'label']);
    });
});

describe('mentionsDenied is an identifier-token test', () => {
    const denied = new Set(['score']);
    it('matches a name embedded in an expression, a template and a filter key', () => {
        expect(mentionsDenied('record.score > 1', denied)).toBe(true);
        expect(mentionsDenied('{score}', denied)).toBe(true);
        expect(mentionsDenied({ score: { $gt: 1 } }, denied)).toBe(true);
    });
    it('reads keys only where the caller says they are field names', () => {
        expect(mentionsDenied({ score: 1 }, denied, 'include', 'classified')).toBe(false);
        expect(mentionsDenied({ filter: { score: 1 } }, denied, 'include', 'classified')).toBe(true);
        expect(mentionsDenied({ score: 1 }, denied, 'include', 'field-keyed')).toBe(true);
        expect(mentionsDenied({ type: 'score' }, denied, 'include', 'classified')).toBe(false);
        expect(mentionsDenied({ type: 'score' }, denied, 'include', 'all')).toBe(true);
    });
    it('does not match a longer identifier or a capitalised word', () => {
        expect(mentionsDenied('record.score_band', denied)).toBe(false);
        expect(mentionsDenied('Score', denied)).toBe(false);
    });
});

describe('[ADR-0106 D1] an action param under `objectOverride` is judged against the object it names', () => {
    // The shape of `sys_user.invite_user`: `role` is a field of BOTH objects,
    // and the param names the member's — not the user's.
    const SYS_USER = {
        name: 'sys_user',
        fields: { id: { type: 'text' }, email: { type: 'email' }, role: { type: 'text' } },
        actions: [
            {
                name: 'invite_user',
                label: 'Invite User',
                type: 'api',
                params: [
                    { field: 'email', required: true },
                    { field: 'role', objectOverride: 'sys_member', required: true },
                ],
            },
            { name: 'set_role', label: 'Set Role', type: 'api', params: [{ field: 'role', required: true }] },
            { name: 'mail', label: 'Mail', type: 'api', params: [{ field: 'email' }] },
        ],
    };

    /** A security service answering per object, as plugin-security does. */
    const securityFor = (answers: Record<string, string[] | undefined | 'throw'>) => ({
        getMetadataReadableFields: async (object: string) => {
            const answer = answers[object];
            if (answer === 'throw') throw new Error(`security unhealthy for ${object} (test)`);
            return answer === undefined ? undefined : [...answer];
        },
    });

    /** The exit's sequence: resolve before the fetch, relate after it, mask. */
    const serve = async (
        answers: Record<string, string[] | undefined | 'throw'>,
        document: Record<string, unknown> = SYS_USER,
        context: Record<string, unknown> = { userId: 'u_delegate', systemPermissions: [] },
    ) => {
        const posture = await resolveObjectSchemaMaskPosture({
            objectName: String(document.name), context, security: securityFor(answers), enabled: true,
        });
        return applyObjectSchemaMask(document, await relateObjectSchemaMaskPosture(posture, document));
    };
    const actionNames = (result: { document: unknown }) => ((result.document as any).actions ?? []).map((a: any) => a.name);

    it('serves `invite_user` to a caller denied THIS object\'s `role` who may read the named object\'s `role` (the delegated_admin shape)', async () => {
        const result = await serve({ sys_user: ['id', 'email'], sys_member: ['id', 'role', 'user_id'] });
        expect(result.denied).toEqual(['role']);
        expect(actionNames(result)).toEqual(['invite_user', 'mail']);
        // Served as authored — the param still names the member's `role`.
        expect((result.document as any).actions[0].params[1]).toEqual({ field: 'role', objectOverride: 'sys_member', required: true });
    });

    it('still drops an action whose param names a denied field of THIS object', async () => {
        const result = await serve({ sys_user: ['id', 'email'], sys_member: ['id', 'role'] });
        expect(actionNames(result)).not.toContain('set_role');
        // An override naming this object IS this object: the same reading.
        const self = await serve({ sys_user: ['id', 'email'], sys_member: ['id', 'role'] }, {
            ...SYS_USER,
            actions: [{ name: 'self_role', type: 'api', params: [{ field: 'role', objectOverride: 'sys_user' }] }],
        });
        expect(actionNames(self)).toEqual([]);
    });

    it('still drops the action when the caller is denied the field on the object the override names', async () => {
        const denied = await serve({ sys_user: ['id', 'email'], sys_member: ['id', 'user_id'] });
        expect(actionNames(denied)).toEqual(['mail']);
        // Even when nothing of THIS object is denied: the read is the other object's.
        const thisWhole = await serve({ sys_user: ['id', 'email', 'role'], sys_member: ['id', 'user_id'] });
        expect(thisWhole.denied).toEqual([]);
        expect(actionNames(thisWhole)).toEqual(['set_role', 'mail']);
    });

    it('fails closed when the named object\'s readable set cannot be determined — undetermined, throwing, or unknown', async () => {
        for (const sysMember of [undefined, 'throw'] as const) {
            expect(actionNames(await serve({ sys_user: ['id', 'email', 'role'], sys_member: sysMember }))).toEqual(['set_role', 'mail']);
        }
        const unknown = await serve({ sys_user: ['id', 'email', 'role'] }, {
            ...SYS_USER,
            actions: [{ name: 'ghost', type: 'api', params: [{ field: 'role', objectOverride: 'no_such_object' }] }],
        });
        expect(actionNames(unknown)).toEqual([]);
        // A posture nobody related (an exit that skipped the step) relates nothing: closed too.
        const unrelated = applyObjectSchemaMask(SYS_USER, { kind: 'project', readable: new Set(['id', 'email', 'role']) });
        expect(actionNames(unrelated)).toEqual(['set_role', 'mail']);
    });

    it('leaves an exempt caller\'s schema whole, and never asks about the related object', async () => {
        let asked = 0;
        const posture = await resolveObjectSchemaMaskPosture({
            objectName: 'sys_user',
            context: { userId: 'u_admin', systemPermissions: ['setup.access'] },
            security: { getMetadataReadableFields: async () => { asked++; return []; } },
            enabled: true,
        });
        const related = await relateObjectSchemaMaskPosture(posture, SYS_USER);
        expect(related).toBe(posture);
        expect(applyObjectSchemaMask(SYS_USER, related).document).toBe(SYS_USER);
        expect(asked).toBe(0);
    });

    it('reads a `name` restating `field` as that field; an explicit other `name`, and a `defaultFromRow` seed, as THIS object\'s', async () => {
        const answers = { sys_user: ['id', 'email'], sys_member: ['id', 'role', 'title'] };
        const withParam = (param: Record<string, unknown>) => ({ ...SYS_USER, actions: [{ name: 'act', type: 'api', params: [param] }] });
        // The default body key, spelled out, is the same read.
        expect(actionNames(await serve(answers, withParam({ name: 'role', field: 'role', objectOverride: 'sys_member' })))).toEqual(['act']);
        // A body key that differs from the field keeps the existing reading: it
        // spells a denied field of this object, so the action goes.
        expect(actionNames(await serve(answers, withParam({ name: 'role', field: 'title', objectOverride: 'sys_member' })))).toEqual([]);
        expect(actionNames(await serve(answers, withParam({ name: 'member_role', field: 'role', objectOverride: 'sys_member' })))).toEqual(['act']);
        // `defaultFromRow` seeds the value from THIS object's row — a read here too.
        expect(actionNames(await serve(answers, withParam({ field: 'role', objectOverride: 'sys_member', defaultFromRow: true })))).toEqual([]);
        // The rest of the param is still this object's: a predicate over a denied field drops it.
        expect(actionNames(await serve(answers, withParam({ field: 'role', objectOverride: 'sys_member', visible: 'record.role != null' })))).toEqual([]);
    });

    it('folds a withheld related read into the fingerprint, so two cohorts never share a validator for different bodies', async () => {
        const reads = await serve({ sys_user: ['id', 'email'], sys_member: ['id', 'role'] });
        const cannot = await serve({ sys_user: ['id', 'email'], sys_member: ['id'] });
        expect(reads.denied).toEqual(cannot.denied);
        expect(reads.fingerprint).not.toBe(cannot.fingerprint);
        // An unrestricted caller on both objects keeps the empty fingerprint and the same reference.
        const whole = await serve({ sys_user: ['id', 'email', 'role'], sys_member: ['id', 'role'] });
        expect(whole.fingerprint).toBe('');
        expect(whole.document).toBe(SYS_USER);
    });

    it('relates each named object once, across documents, and leaves a document with no such read alone', async () => {
        const asked: string[] = [];
        const posture = await resolveObjectSchemaMaskPosture({
            objectName: 'sys_user',
            context: { userId: 'u' },
            security: { getMetadataReadableFields: async (object: string) => { asked.push(object); return ['id', 'role']; } },
            enabled: true,
        });
        expect(await relateObjectSchemaMaskPosture(posture, { name: 'sys_user', actions: [] })).toBe(posture);
        const related = await relateObjectSchemaMaskPosture(posture, SYS_USER, SYS_USER);
        expect(await relateObjectSchemaMaskPosture(related, SYS_USER)).toBe(related);
        expect(asked).toEqual(['sys_user', 'sys_member']);
    });
});

/** The keys a Zod object schema declares. */
function declaredKeys(schema: unknown): string[] {
    const shape = (schema as { shape?: Record<string, unknown> }).shape;
    if (!shape || typeof shape !== 'object') throw new Error('schema exposes no `.shape` — the pin cannot read it');
    return Object.keys(shape);
}

describe('[ADR-0106 D1] every position is classified — closed against the live spec', () => {
    it('classifies every top-level ObjectSchema key (`fields` is the projection itself)', () => {
        const unclassified = declaredKeys(ObjectSchema).filter((key) => key !== 'fields' && !(key in OBJECT_REFERENCE_POSITIONS));
        expect(unclassified, 'classify each new ObjectSchema key in OBJECT_REFERENCE_POSITIONS').toEqual([]);
    });

    it('classifies every FieldSchema key', () => {
        const unclassified = declaredKeys(FieldSchema).filter((key) => !(key in FIELD_REFERENCE_POSITIONS));
        expect(unclassified, 'classify each new FieldSchema key in FIELD_REFERENCE_POSITIONS').toEqual([]);
    });

    it('classifies every InlineGridColumnSchema key', () => {
        const unclassified = declaredKeys(InlineGridColumnSchema).filter((key) => !(key in INLINE_COLUMN_POSITIONS));
        expect(unclassified, 'classify each new InlineGridColumnSchema key in INLINE_COLUMN_POSITIONS').toEqual([]);
    });

    // A lookup autofill pair's `target` names a field of this object (#27945).
    it('classifies every lookupAutofill pair key, and nothing it no longer declares', () => {
        const list = (FieldSchema.shape as unknown as Record<string, { unwrap(): { element: unknown } }>).lookupAutofill!;
        const keys = declaredKeys(list.unwrap().element);
        expect(keys.filter((key) => !(key in LOOKUP_AUTOFILL_PAIR_POSITIONS)), 'classify each new lookupAutofill pair key').toEqual([]);
        expect(Object.keys(LOOKUP_AUTOFILL_PAIR_POSITIONS).filter((key) => !keys.includes(key))).toEqual([]);
    });

    // A list column's nested pointers (`prefix.field`, `summary.field`) name
    // fields of this object: a new facet must be classified before it ships.
    for (const [label, schema, table] of [
        ['ListColumnSchema', ListColumnSchema, LIST_COLUMN_POSITIONS],
        ['ColumnPrefixSchema', ColumnPrefixSchema, COLUMN_PREFIX_POSITIONS],
        ['ColumnSummaryConfigSchema', ColumnSummaryConfigSchema, COLUMN_SUMMARY_POSITIONS],
    ] as const) {
        it(`classifies every ${label} key, and nothing it no longer declares`, () => {
            const keys = declaredKeys(schema);
            expect(keys.filter((key) => !(key in table)), `classify each new ${label} key`).toEqual([]);
            expect(Object.keys(table).filter((key) => !keys.includes(key))).toEqual([]);
        });
    }

    // [#39182] An action notice's keys: a new one must be classified before it ships.
    it('classifies every action notice key, and nothing it no longer declares', () => {
        // Through the wrappers in the way (`lazy`, `pipe`, `optional`) to the
        // action's shape, then to the notice map's value schema.
        const peel = (schema: unknown, done: (node: any) => boolean): any => {
            let node: any = schema;
            for (let i = 0; i < 12 && !done(node); i++) {
                const def = node?._def ?? node?.def;
                node = def?.getter?.() ?? def?.innerType ?? def?.in ?? def?.schema;
            }
            if (!done(node)) throw new Error('the pin could not reach the notice schema');
            return node;
        };
        const action = peel(ActionSchema, (n) => n?.shape && 'notices' in n.shape);
        const record = peel(action.shape.notices, (n) => (n?._def ?? n?.def)?.type === 'record');
        const keys = declaredKeys((record._def ?? record.def).valueType);
        expect(keys.filter((key) => !(key in ACTION_NOTICE_POSITIONS)), 'classify each new action notice key').toEqual([]);
        expect(Object.keys(ACTION_NOTICE_POSITIONS).filter((key) => !keys.includes(key))).toEqual([]);
        // [#47063] …and so are the keys of a refusal, of its reasons and of a text.
        const valueKeys = (slot: unknown) => {
            const map = peel(slot, (n) => (n?._def ?? n?.def)?.type === 'record');
            return peel((map._def ?? map.def).valueType, (n) => !!n?.shape).shape as Record<string, unknown>;
        };
        const refusal = valueKeys(action.shape.refusals);
        const sentenceKeys = [...Object.keys(refusal), ...Object.keys(valueKeys(refusal.reasons)), ...Object.keys(valueKeys(action.shape.texts))];
        expect(sentenceKeys.filter((key) => !(key in ACTION_SENTENCE_POSITIONS)), 'classify each new key of a declared sentence').toEqual([]);
        expect(Object.keys(ACTION_SENTENCE_POSITIONS).filter((key) => !sentenceKeys.includes(key))).toEqual([]);
        // [#46075] The script keys the mask never reads are keys the action declares.
        expect(ACTION_SCRIPT_KEYS.filter((key) => !(key in action.shape))).toEqual([]);
    });

    it('classifies nothing the spec no longer declares', () => {
        const objectKeys = new Set(declaredKeys(ObjectSchema));
        const fieldKeys = new Set(declaredKeys(FieldSchema));
        const columnKeys = new Set(declaredKeys(InlineGridColumnSchema));
        expect(Object.keys(INLINE_COLUMN_POSITIONS).filter((key) => !columnKeys.has(key))).toEqual([]);
        expect(Object.keys(OBJECT_REFERENCE_POSITIONS).filter((key) => !objectKeys.has(key))).toEqual([]);
        expect(Object.keys(FIELD_REFERENCE_POSITIONS).filter((key) => !fieldKeys.has(key))).toEqual([]);
    });
});

describe('[ADR-0106] the shared contract table, driven through the bare projection', () => {
    for (const testCase of OBJECT_SCHEMA_MASK_CASES.filter((c) => c.expect.kind === 'fields')) {
        it(testCase.id, () => {
            const readable = testCase.readable as readonly string[];
            // Related as an exit relates it: the contract's double answers the
            // same set for every object, `contact` included (#21884).
            const posture: ObjectSchemaMaskPosture = {
                kind: 'project', readable: new Set(readable), related: new Map([['contact', new Set(readable)]]),
            };
            const { document } = applyObjectSchemaMask(FLS_CONTRACT_OBJECT, posture);
            assertObjectSchemaMaskCase('applyObjectSchemaMask', testCase, { kind: 'document', document });
        });
    }
});

describe('the published contract fixture meets the stage-field rule', () => {
    // [#23809] `ObjectSchema` requires every option of the `stageField` field to
    // declare `kind`. The fixture is not a whole spec-valid object (its `script`
    // actions carry no `body` / `target` on purpose — it exercises the mask's
    // reference positions, not the action contract), so this asserts the one
    // rule that names its stage field: no issue at `stageField` or under
    // `fields.salary_grade.options`. The positive control strips one `kind` and
    // must raise exactly there.
    //
    // [#41414] The fixture's `name` field also carries a relationship field's
    // `inlineColumns` / `inlineAmountField`, which spec 19.1.0 retired: a
    // stored body may still hold them, so the mask still reads them there, but
    // the parse refuses them, and a base-shape refusal stops the object's
    // refinements, the stage-field rule among them. They are stripped before
    // the parse: this block judges the stage field, not those keys.
    // [#41415] Its `relatedListColumns`, retired in 19.1.0 too, the same way.
    const withoutRetiredGridKeys = (doc: unknown) => {
        const copy = JSON.parse(JSON.stringify(doc));
        for (const def of Object.values(copy.fields ?? {}) as Array<Record<string, unknown>>) {
            for (const key of ['inlineEdit', 'inlineColumns', 'inlineAmountField', 'relatedListColumns']) delete def[key];
        }
        return copy;
    };
    const stageIssues = (doc: unknown) => {
        const parsed = ObjectSchema.safeParse(withoutRetiredGridKeys(doc));
        const issues = parsed.success ? [] : parsed.error.issues;
        return issues
            .map((i) => i.path.join('.'))
            .filter((p) => p === 'stageField' || p.startsWith('fields.salary_grade.options'));
    };

    it('`FLS_CONTRACT_OBJECT` raises no stage-field issue: both `salary_grade` options declare `kind`', () => {
        expect(stageIssues(FLS_CONTRACT_OBJECT)).toEqual([]);
    });

    it('positive control: the same fixture with one option\'s `kind` removed is refused at that option', () => {
        const copy = JSON.parse(JSON.stringify(FLS_CONTRACT_OBJECT));
        delete copy.fields.salary_grade.options[1].kind;
        expect(stageIssues(copy)).toEqual(['fields.salary_grade.options.1.kind']);
    });
});
