// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D3; ruling 7652307414, Q2] The `object_extension` save, publish
 * and restore gate refuses an extension of a kernel object: an object whose
 * owning package declares manifest scope `system` or `cloud`. Without it the
 * dependency closure (step 5), which holds every platform object, let any
 * app's `.custom` pair add a column to `sys_user`.
 *
 * Each refusal is paired with a CONTROL through the same call that differs by
 * one thing: the owner's scope (`project`, a business package the platform
 * delivers), the registry's knowledge of the owner, or the writer.
 */

import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { objectExtensionItemRefusal, storedKernelObjectExtensionLine } from './protocol-object-extension-item.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { kernelPackageScope, kernelPackageScopeIn } from './protocol-customization-package.js';
import { resolveWritePackageScope } from './protocol-write-package-scope.js';
import { installedManifestsOf } from '@objectstack/metadata-core';
import { fieldTargetsOutsideClosure } from '@objectstack/lint';

const APP = 'com.example.todo';
const PAIR = `${APP}.custom`;
const AUTH = 'com.objectstack.plugin-auth';
const CLOUD = 'com.objectstack.cloud-control';
const WORK = 'com.objectstack.platform-objects.work';
const ORG = 'com.objectstack.organization-customization';

const manifests: Record<string, Record<string, unknown>> = {
    [APP]: { id: APP, type: 'app', namespace: 'todo' },
    [PAIR]: { id: PAIR, type: 'app', namespace: 'todo_custom', dependencies: { [APP]: '^1' } },
    [AUTH]: { id: AUTH, type: 'plugin', scope: 'system' },
    // The pair the 18.3.0 ensure door could create for a kernel package.
    [`${AUTH}.custom`]: { id: `${AUTH}.custom`, type: 'module', namespace: 'sys_custom', dependencies: { [AUTH]: '^18' } },
    [CLOUD]: { id: CLOUD, type: 'plugin', scope: 'cloud' },
    [WORK]: { id: WORK, type: 'plugin', scope: 'project', namespace: 'work' },
    [ORG]: { id: ORG, type: 'module', scope: 'project', namespace: 'org_customization' },
};
/** object → its owner's package id. */
const owners: Record<string, string> = {
    sys_user: AUTH,
    sys_session: AUTH,
    sys_organization: AUTH,
    cloud_tenant: CLOUD,
    sys_task: WORK,
    todo_task: APP,
};
const registry = {
    getObject: (name: string) => (name in owners ? { name, _packageId: owners[name] } : undefined),
    getObjectOwner: (name: string) => (name in owners ? { packageId: owners[name], definition: { name } } : undefined),
    getPackage: (id: string) => (id in manifests ? { manifest: manifests[id] } : undefined),
};

type Refusal = (Error & { code?: string; status?: number; issues?: Array<{ path: string; message: string }> }) | undefined;
const ask = (binding: string, target: string, reg: unknown = registry): Refusal =>
    objectExtensionItemRefusal('object_extension', {
        item: { extend: target, fields: { nickname__c: { type: 'text', label: 'Nickname' } } },
        name: target,
        binding,
        registry: reg as never,
        scope: undefined,
    }) as Refusal;

describe('objectExtensionItemRefusal — an extension of a kernel object is refused', () => {
    it.each([
        ['a `system` kernel object (plugin-auth\'s users)', 'sys_user', AUTH, 'system'],
        ['another `system` kernel object (sessions)', 'sys_session', AUTH, 'system'],
        ['a `cloud` kernel object', 'cloud_tenant', CLOUD, 'cloud'],
    ])('%s: VALIDATION_ERROR / 400 at `extend`, naming the object, its package and scope, and where its fields go', (_kind, target, owner, scope) => {
        const err = ask(PAIR, target);
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['extend']);
        expect(err?.message.split('. ')[0]).toBe(
            `Object extension '${target}' in package '${PAIR}': object '${target}' is a kernel object (package `
            + `'${owner}', scope '${scope}'), ${target === 'sys_user'
                ? `which takes fields and rules from package '${ORG}' only`
                : 'which takes no fields or rules from another package'}`,
        );
        expect(err!.message.includes('Save it there, or keep')).toBe(target === 'sys_user');
        expect(err!.message.length).toBeLessThanOrEqual(500);
    });

    it('is refused into any writer, not only a `.custom` pair: an app package writing its own extension', () => {
        const err = ask(APP, 'sys_user');
        expect([err?.code, err?.status]).toEqual(['VALIDATION_ERROR', 400]);
        expect(err?.message).toContain(`object 'sys_user' is a kernel object (package '${AUTH}', scope 'system')`);
    });

    it('the installed organization customization package extends Users and Organizations, and no other kernel object', () => {
        expect(ask(ORG, 'sys_user')).toBeUndefined();
        expect(ask(ORG, 'sys_organization')).toBeUndefined();
        expect(ask(ORG, 'sys_session')?.issues?.map((i) => i.path)).toEqual(['extend']);
        expect(ask(ORG, 'cloud_tenant')?.issues?.map((i) => i.path)).toEqual(['extend']);
        // No other package takes one either, so the sentence sends its author to an object of their own.
        for (const target of ['sys_session', 'cloud_tenant']) {
            expect(ask(ORG, target)?.message).toContain('which takes no fields or rules from another package. Keep the data in an object of your own');
        }
        // The package is the id AND the namespace: a package under the id with another namespace is an author's.
        const other = { ...registry, getPackage: (id: string) => (id === ORG ? { manifest: { id, namespace: 'mine' } } : registry.getPackage(id)) };
        expect(ask(ORG, 'sys_user', other)?.issues?.map((i) => i.path)).toEqual(['extend']);
    });

    it.each([
        ['an object of a business package the platform delivers', 'sys_task'],
        ['an app\'s object', 'todo_task'],
        ['an object of no package', 'loose_thing'],
    ])('the organization customization package takes its two objects and nothing else: %s', (_what, target) => {
        const reg = { ...registry, getObject: (name: string) => (name === 'loose_thing' ? { name } : registry.getObject(name)) };
        expect(ask(ORG, target, reg)).toMatchObject({
            code: 'VALIDATION_ERROR', status: 400, issues: [{ path: 'extend' }],
            message: expect.stringContaining("takes fields and rules of 'sys_user' and 'sys_organization' only"),
        });
        // CONTROL: the same object, the same registry, an app's pair.
        expect(ask(PAIR, target, reg)).toBeUndefined();
    });

    it.each<[string, Record<string, unknown>, string | undefined]>([
        ['a formula', { fields: { f__c: { type: 'formula', expression: { dialect: 'cel', source: 'record.seed_hash' } } } }, 'fields.f__c.expression.source'],
        ['a formula by key', { fields: { f__c: { type: 'formula', expression: "record['seed_hash']" } } }, 'fields.f__c.expression'],
        ['a default', { fields: { f__c: { type: 'text', defaultValue: { dialect: 'cel', source: 'record.seed_hash' } } } }, 'fields.f__c.defaultValue.source'],
        ['a rule\'s condition', { validations: [{ type: 'script', name: 'r__c', message: 'm', condition: { dialect: 'cel', source: 'previous.seed_hash == null' } }] }, 'validations[0].condition.source'],
        ['a rule\'s field', { validations: [{ type: 'format', name: 'r__c', message: 'm', field: 'seed_hash', regex: '^a' }] }, 'validations[0].field'],
        ['CONTROL: a longer name', { fields: { f__c: { type: 'formula', expression: { dialect: 'cel', source: 'record.seed_hash_date' } } } }, undefined],
        ['CONTROL: an ordinary column', { fields: { f__c: { type: 'formula', expression: { dialect: 'cel', source: 'record.email' } } } }, undefined],
    ])('the organization customization package names no internal column of the platform: %s', (_what, body, path) => {
        const definition = { name: 'sys_user', fields: { email: { type: 'text' }, seed_hash: { type: 'text', internal: true }, seed_hash_date: { type: 'date' } } };
        const reg = { ...registry, getObjectOwner: (name: string) => ({ ...registry.getObjectOwner(name)!, definition }) };
        const refused = objectExtensionItemRefusal('object_extension', {
            item: { extend: 'sys_user', ...body }, name: 'sys_user', binding: ORG, registry: reg as never, scope: undefined,
        }) as Refusal;
        expect(refused?.issues?.map((i) => i.path)).toEqual(path && [path]);
        if (path) expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining("names 'seed_hash'") });
    });

    it('nor an internal column another contributor adds', () => {
        const added = (packageId: string, name: string) => ({ packageId, definition: { name: 'sys_user', fields: { [name]: { type: 'text', internal: true } } } });
        const reg = { ...registry, getObjectContributors: () => [added(APP, 'app_seed'), added(ORG, 'own_seed__c')] };
        const paths = (source: string) => (objectExtensionItemRefusal('object_extension', {
            item: { extend: 'sys_user', fields: { f__c: { type: 'formula', expression: { dialect: 'cel', source } } } },
            name: 'sys_user', binding: ORG, registry: reg as never, scope: undefined,
        }) as Refusal)?.issues?.map((i) => i.path);
        expect(paths('record.app_seed')).toEqual(['fields.f__c.expression.source']);
        // CONTROL: the package's own earlier version is no other contributor.
        expect(paths('record.own_seed__c')).toBeUndefined();
    });

    const askBody = (body: Record<string, unknown>, target = 'sys_user'): Refusal => objectExtensionItemRefusal('object_extension', {
        item: { extend: target, ...body }, name: target, binding: ORG, registry: registry as never, scope: undefined,
    }) as Refusal;
    const formula = (expression: unknown) => ({ fields: { f__c: { type: 'formula', label: 'F', returnType: 'text', expression } } });
    const cel = (source: string) => ({ dialect: 'cel', source });

    it.each([
        ["record['em' + 'ail']"],
        ["previous['em' + 'ail']"],
        ["record[?('em' + 'ail')]"],
        ["['email'].map(k, record[k])[0]"],
        ['[record].map(r, r.email)[0]'],
        ['string(record)'],
        ["record.exists(k, k == 'x')"],
        ["record.manager__c['em' + 'ail']"],
        ["record.email == '' ? '' : record[record.email]"],
    ])('an expression of the package names each field it reads; a computed member name is refused here: %s', (source) => {
        for (const target of ['sys_user', 'sys_organization']) {
            const refused = askBody(formula(cel(source)), target);
            expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, issues: [{ path: 'fields.f__c.expression.source' }] });
            expect(refused!.message).toContain('names each field it reads, as in `record.email`');
        }
    });

    it('the same in a default, a rule, and an expression written as a bare string', () => {
        const source = "record['em' + 'ail']";
        const condition = cel(`${source} == 'x'`);
        expect(askBody({ fields: { f__c: { type: 'text', label: 'F', defaultValue: cel(source) } } })?.issues?.map((i) => i.path))
            .toEqual(['fields.f__c.defaultValue.source']);
        expect(askBody({ validations: [{ type: 'script', name: 'r__c', message: 'm', condition }] })?.issues?.map((i) => i.path))
            .toEqual(['validations[0].condition.source']);
        expect(askBody(formula(source))?.issues?.map((i) => i.path)).toEqual(['fields.f__c.expression']);
    });

    it.each<[string, Record<string, unknown>, string]>([
        ['a default', { fields: { f__c: { type: 'text', label: 'F', defaultValue: { dialect: 'template', source: '{{ record.email }}' } } } }, 'fields.f__c.defaultValue.dialect'],
        ['a default of an undeclared dialect', { fields: { f__c: { type: 'text', label: 'F', defaultValue: { dialect: 'other', source: 'record.email' } } } }, 'fields.f__c.defaultValue.dialect'],
        ['a formula', formula({ dialect: 'template', source: '{{ record.email }}' }), 'fields.f__c.expression.dialect'],
        ['a rule\'s condition', { validations: [{ type: 'script', name: 'r__c', message: 'm', condition: { dialect: 'template', source: '{{ record.email }}' } }] }, 'validations[0].condition.dialect'],
    ])('an expression of the package is CEL; another dialect is refused here: %s', (_what, body, path) => {
        expect(askBody(body)).toMatchObject({
            code: 'VALIDATION_ERROR', status: 400, issues: [{ path }],
            message: expect.stringContaining('an expression here is CEL and names each field it reads'),
        });
    });

    it('a source CEL cannot read is refused at its place', () => {
        expect(askBody(formula(cel('record.email +')))?.issues?.map((i) => i.path)).toEqual(['fields.f__c.expression.source']);
        expect(askBody(formula('record.email +'))?.issues?.map((i) => i.path)).toEqual(['fields.f__c.expression']);
    });

    describe('a roll-up field', () => {
        type Verdict = { key: string; column?: string; withheld: boolean; reason: string } | undefined;
        const filter = { status: 'x', $or: [{ owner_id: { seed: { $gte: 'a' } } }, { note: { $eq: { $field: 'mark' } } }] };
        const summary = (over: Record<string, unknown> = {}) => ({
            type: 'summary', label: 'S', summaryOperations: { object: 'sys_session', function: 'count', filter }, ...over,
        });
        const askRollUp = (field: Record<string, unknown>, answer: Verdict | ((schemaOf: (name: string) => unknown) => Verdict), more: Record<string, unknown> = {}): Refusal =>
            objectExtensionItemRefusal('object_extension', {
                item: { extend: 'sys_user', fields: { new__c: { type: 'text', label: 'New' }, s__c: field }, ...more },
                name: 'sys_user',
                binding: ORG,
                registry: {
                    ...registry,
                    getObject: (name: string) => ({ ...registry.getObject(name)!, fields: { email: { type: 'text' }, old__c: { type: 'text' } } }),
                    getObjectContributors: () => [{ packageId: ORG, ownership: 'extend', definition: { fields: { old__c: { type: 'text' } } } }],
                    rollUpRefusal: (_ops: unknown, schemaOf: (name: string) => unknown) => (typeof answer === 'function' ? answer(schemaOf) : answer),
                } as never,
                scope: undefined,
            }) as Refusal;

        it.each<[Verdict, string, string]>([
            [{ key: 'field', column: 'token', withheld: true, reason: 'R' }, 'field', "roll-up 's__c' is refused: R. Use another field."],
            [{ key: 'filter', column: 'seed', withheld: true, reason: 'R' }, 'filter.$or[0].owner_id.seed', "roll-up 's__c' is refused: R."],
            [{ key: 'filter', column: 'mark', withheld: true, reason: 'R' }, 'filter.$or[1].note.$eq.$field', "roll-up 's__c' is refused: R."],
            [{ key: 'filter', withheld: false, reason: 'R' }, 'filter', "roll-up 's__c' cannot be computed: R. Each write of a 'sys_session' record would then fail."],
        ])('is refused where the engine refuses it: %j', (verdict, path, message) => {
            expect(askRollUp(summary(), verdict)).toMatchObject({
                code: 'VALIDATION_ERROR', status: 400, issues: [{ path: `fields.s__c.summaryOperations.${path}` }],
                message: expect.stringContaining(message),
            });
        });

        it('is asked over the object as this save would leave it', () => {
            let fields: string[] = [];
            expect(askRollUp(summary(), (schemaOf) => {
                fields = Object.keys((schemaOf('sys_user') as { fields: object }).fields);
                return undefined;
            })).toBeUndefined();
            expect(fields).toEqual(['email', 'new__c', 's__c']);
        });

        it.each<[string, Record<string, unknown>, (fields: Record<string, { type: string }>) => boolean, string[] | undefined, unknown[]?]>([
            ['a field it reads is taken away', {}, (fields) => !fields.old__c, ['fields.old__c']],
            ['a field it reads changes its type, beside a new field and one that goes', { a__c: { type: 'text' }, old__c: { type: 'number' } },
                (fields) => fields.old__c?.type !== 'text', ['fields.old__c']],
            ['no single field of the save is enough', { a__c: { type: 'text' }, b__c: { type: 'text' } }, (fields) => !!fields.a__c && !!fields.b__c, ['fields']],
            ['CONTROL: the field stays', { old__c: { type: 'text', label: 'Old' } }, (fields) => !fields.old__c, undefined],
            ['CONTROL: it cannot be computed today either', {}, () => true, undefined],
            ['CONTROL: the request writes the other extension too, which its own save judges', {}, (fields) => !fields.old__c, undefined, [
                { extend: 'sys_organization', fields: { s__c: summary() } }, { extend: 'sys_user', fields: {} },
            ]],
        ])('of the package on the other object is left computable: %s', (_what, fields, breaks, paths, requestObjectExtensions) => {
            const asked: string[] = [];
            const contributed: Record<string, object> = {
                sys_user: { also__c: { type: 'text' }, old__c: { type: 'text' } },
                sys_organization: { name__c: { type: 'text' }, s__c: summary() },
            };
            const answer = objectExtensionItemRefusal('object_extension', {
                item: { extend: 'sys_user', fields },
                name: 'sys_user',
                binding: ORG,
                registry: {
                    ...registry,
                    getObject: (name: string) => ({ ...registry.getObject(name)!, fields: { email: { type: 'text' }, old__c: { type: 'text' } } }),
                    getObjectContributors: (name: string) => [{ packageId: ORG, ownership: 'extend', definition: { fields: contributed[name] } }],
                    rollUpRefusal: (ops: { parent: string }, schemaOf: (name: string) => unknown): unknown => {
                        asked.push(ops.parent);
                        return breaks((schemaOf('sys_user') as { fields: Record<string, { type: string }> }).fields)
                            ? { key: 'filter', object: 'sys_user', column: 'old__c', withheld: false, reason: 'R' } : undefined;
                    },
                } as never,
                scope: undefined,
                requestObjectExtensions,
            }) as Refusal;
            expect(answer?.issues?.map((i) => i.path)).toEqual(paths);
            if (paths) expect(answer?.message).toContain("roll-up 's__c' on 'sys_organization' reads this object, and could no longer be computed: R.");
            expect(new Set(asked)).toEqual(new Set(requestObjectExtensions ? [] : ['sys_organization']));
        });

        it('is asked with the other extension of the same request in place, whichever is written first', () => {
            let fields: string[] = [];
            const answer = objectExtensionItemRefusal('object_extension', {
                item: { extend: 'sys_organization', fields: { s__c: summary() } },
                name: 'sys_organization',
                binding: ORG,
                registry: {
                    ...registry,
                    getObject: (name: string) => ({ ...registry.getObject(name)!, fields: { email: { type: 'text' }, old__c: { type: 'text' } } }),
                    getObjectContributors: () => [{ packageId: ORG, ownership: 'extend', definition: { fields: { old__c: { type: 'text' } } } }],
                    rollUpRefusal: (_ops: unknown, schemaOf: (name: string) => unknown) => {
                        fields = Object.keys((schemaOf('sys_user') as { fields: object }).fields);
                        return undefined;
                    },
                } as never,
                scope: undefined,
                requestObjectExtensions: [{ extend: 'sys_user', fields: { new__c: { type: 'text' } } }, 'no extension'],
            });
            expect(answer).toBeUndefined();
            expect(fields).toEqual(['email', 'new__c']);
        });

        it.each([[true], ['organization'], ['global']])('is not `unique: %j`; CONTROL: a text field may be', (unique) => {
            expect(askRollUp(summary({ unique }), undefined)?.issues?.map((i) => i.path)).toEqual(['fields.s__c.unique']);
            expect(askRollUp({ type: 'text', label: 'T', unique }, undefined)).toBeUndefined();
        });

        it.each([['organization'], ['global']])('stands in no index that is `unique: %j`; CONTROL: in one that is not, and beside one of another field', (unique) => {
            const index = (field: string, more: Record<string, unknown> = {}) => ({ indexes: [{ fields: ['new__c'] }, { fields: ['new__c', field], ...more }] });
            expect(askRollUp(summary(), undefined, index('s__c', { unique }))?.issues?.map((i) => i.path)).toEqual(['indexes[1].unique']);
            expect(askRollUp(summary(), undefined, index('s__c'))).toBeUndefined();
            expect(askRollUp(summary(), undefined, index('email', { unique }))).toBeUndefined();
        });
    });

    it.each([
        ["record.email + ' ' + record['email']"],
        ["has(record.email) && record.?email.orValue('') != ''"],
        ["['a', 'b'].exists(k, k == record.email)"],
        ["{'a': 'A'}[record.email]"],
        ['record.tags__c[0]'],
    ])('CONTROL: an expression that names its fields is taken: %s', (source) => {
        expect(askBody(formula(cel(source)))).toBeUndefined();
    });

    it('CONTROL: an object of a business package the platform delivers (`project` scope) is admitted', () => {
        expect(ask(PAIR, 'sys_task')).toBeUndefined();
    });

    it('CONTROL: an object of an installed app is admitted', () => {
        expect(ask(PAIR, 'todo_task')).toBeUndefined();
    });

    it('reads the owner from the object\'s `_packageId` where the registry does not answer `getObjectOwner`', () => {
        const { getObjectOwner: _owner, ...noOwner } = registry;
        expect(ask(PAIR, 'sys_user', noOwner)?.message).toContain(`is a kernel object (package '${AUTH}'`);
        expect(ask(PAIR, 'sys_task', noOwner)).toBeUndefined();
    });

    it('the owning package\'s own write is not judged (no door reaches it: a kernel package is not writable)', () => {
        // Step 5a passes it; the later steps judge it as any owner's write (here the `__c` reservation).
        const own = ask(AUTH, 'sys_user');
        expect(own?.message).not.toContain('is a kernel object');
        expect(own?.issues?.map((i) => i.path)).toEqual(['fields.nickname__c']);
        // …and the kernel package's own pair is judged like any other writer.
        expect(ask(`${AUTH}.custom`, 'sys_user')?.status).toBe(400);
    });

    it('CONTROL: an owner whose manifest the registry does not hold is not judged (fail-open)', () => {
        const { getPackage: _pkg, ...noManifests } = registry;
        expect(ask(PAIR, 'sys_user', noManifests)).toBeUndefined();
    });
});

/**
 * [#46731] The publish rules (`@objectstack/lint`) refuse a field that points
 * outside the package's closure. This gate does not repeat it: it also judges a
 * draft, and a draft may point anywhere until it is published.
 */
describe('the target of a field an extension adds is the publish rules\' question, not this gate\'s (#46631, #46731)', () => {
    const scope = { packageId: ORG, dependencies: [] };
    const askTarget = (field: Record<string, unknown>, target = 'sys_user', binding = ORG): Refusal =>
        objectExtensionItemRefusal('object_extension', {
            item: { extend: target, fields: { added__c: { label: 'Added', ...field } } },
            name: target,
            binding,
            registry: registry as never,
            scope: { ...scope, packageId: binding },
        }) as Refusal;

    it.each([
        ['a lookup', { type: 'lookup', reference: 'todo_task' }],
        ['a master-detail', { type: 'master_detail', reference: 'todo_task' }],
        ['a roll-up', { type: 'summary', summaryOperations: { object: 'todo_task', function: 'count' } }],
    ])('%s to an installed app\'s object outside the closure passes here', (_kind, field) => {
        expect([...fieldTargetsOutsideClosure([registry.getObject('todo_task')], scope).keys()]).toEqual(['todo_task']);
        expect(askTarget(field)).toBeUndefined();
    });

    it('CONTROL: under such a closure the EXTENDED object is judged, so the closure is in force', () => {
        const refused = askTarget({ type: 'text' }, 'todo_task', 'com.example.other');
        expect(refused?.issues?.map((i) => i.path)).toEqual(['extend']);
        expect(refused?.message).toContain("outside the package's dependency closure");
    });
});

describe('resolveWritePackageScope says whose dependencies the platform keeps fixed (#46731)', () => {
    const scopeOf = (id: string, reg: unknown = registry) => resolveWritePackageScope.call({ engine: { registry: reg } as never }, id);

    it('the organization customization package, and no other', () => {
        expect(scopeOf(ORG)).toEqual({ packageId: ORG, dependencies: [], dependenciesFixed: true });
        expect(scopeOf(PAIR)).toEqual({ packageId: PAIR, dependencies: [APP] });
        // The id alone is not the package (`isOrganizationCustomizationManifest`).
        const other = { ...registry, getPackage: (id: string) => ({ manifest: { ...manifests[id], namespace: 'elsewhere' } }) };
        expect(scopeOf(ORG, other)).toEqual({ packageId: ORG, dependencies: [] });
    });
});

describe('kernelPackageScopeIn — the ensure door\'s reading, over a lookup', () => {
    it('answers what kernelPackageScope answers over the same registry', () => {
        const lookup = installedManifestsOf(registry);
        for (const id of [APP, PAIR, AUTH, CLOUD, WORK, 'com.example.absent']) {
            expect(kernelPackageScopeIn(lookup, id), id).toBe(kernelPackageScope({ registry }, id));
        }
        expect(kernelPackageScopeIn(lookup, AUTH)).toBe('system');
        expect(kernelPackageScopeIn(lookup, CLOUD)).toBe('cloud');
        expect(kernelPackageScopeIn(lookup, WORK)).toBeUndefined();
    });
});

describe('storedKernelObjectExtensionLine — the boot names a stored row that extends a kernel object', () => {
    it('in an app\'s pair: one error line naming the row, the object\'s package and scope, the upgrade entry and the move', () => {
        const line = storedKernelObjectExtensionLine('sys_user', PAIR, registry as never);
        expect(line).toBe(
            `[Protocol] [metadata_kernel_object_extension] stored object_extension/sys_user of package '${PAIR}' extends `
            + `kernel object 'sys_user' (package '${AUTH}', scope 'system'), which takes no fields or rules from this `
            + 'package. Registered anyway, so every field it adds is still served and behaves as before; '
            + 'its next save, publish or restore is refused (400), as the upgrade entry object-extension-kernel-object-refused says. '
            + `Keep the data in an object of your own package with a lookup to 'sys_user', then delete the row `
            + `(DELETE /api/v1/meta/object_extension/sys_user naming package '${PAIR}').`,
        );
    });

    it('in a kernel package\'s own pair (18.3.0): served as it is, no move asked', () => {
        const line = storedKernelObjectExtensionLine('sys_user', `${AUTH}.custom`, registry as never);
        expect(line).toContain(`extends kernel object 'sys_user' (package '${AUTH}', scope 'system')`);
        expect(line).toContain(`The row is in the pair of kernel package '${AUTH}', which an earlier version created and which stays `
            + 'served as it is (ADR-0146 D3): leave it in place.');
        expect(line).not.toContain('DELETE');
    });

    it('no line for a row the gate admits: the organization customization package on Users', () => {
        expect(storedKernelObjectExtensionLine('sys_user', ORG, registry as never)).toBeUndefined();
        expect(storedKernelObjectExtensionLine('sys_session', ORG, registry as never)).toContain('which takes no fields or rules from this package');
    });

    it('CONTROL: no line for a business package\'s object, an app\'s object, an unknown object or no registry', () => {
        expect(storedKernelObjectExtensionLine('sys_task', PAIR, registry as never)).toBeUndefined();
        expect(storedKernelObjectExtensionLine('todo_task', PAIR, registry as never)).toBeUndefined();
        expect(storedKernelObjectExtensionLine('nope', PAIR, registry as never)).toBeUndefined();
        expect(storedKernelObjectExtensionLine('sys_user', PAIR, undefined)).toBeUndefined();
    });
});

describe('loadMetaFromDb — a stored kernel-object extension is registered and named, never dropped', () => {
    afterEach(() => vi.restoreAllMocks());

    /** A row as a release before the refusal left it in `sys_metadata`. */
    const row = (target: string, packageId: string) => ({
        id: `r_${target}`, type: 'object_extension', name: target, organization_id: null, package_id: packageId,
        state: 'active', metadata: JSON.stringify({ extend: target, fields: { nickname__c: { type: 'text', label: 'Nickname' } } }),
    });

    function boot(rows: Array<ReturnType<typeof row>>) {
        const registered: Array<{ extend: string; packageId: string }> = [];
        const engine: any = {
            async find(table: string) { return table === 'sys_metadata' ? rows : []; },
            async findOne(object: string, query?: EngineFindOneQueryInput) { assertEngineFindOnePredicate(object, query); return null; },
            registry: {
                ...registry,
                registerObjectExtension: (ext: { extend: string }, packageId: string) => {
                    registered.push({ extend: ext.extend, packageId });
                    return ext.extend;
                },
                registerItem: () => undefined,
                registerObject: () => undefined,
                listItems: () => [],
                getItem: () => undefined,
                getArtifactItem: () => undefined,
            },
        };
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), undefined) as any;
        return { protocol, registered };
    }

    it('the row registers, and one error line names it; CONTROL: a task extension registers with no line', async () => {
        const errors: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(' ')); });
        const { protocol, registered } = boot([row('sys_user', PAIR), row('sys_task', PAIR)]);
        const result = await protocol.loadMetaFromDb();
        expect(registered).toEqual([{ extend: 'sys_user', packageId: PAIR }, { extend: 'sys_task', packageId: PAIR }]);
        expect(result.errors).toBe(0);
        const kernelLines = errors.filter((l) => l.includes('[metadata_kernel_object_extension]'));
        expect(kernelLines).toHaveLength(1);
        expect(kernelLines[0]).toContain(`stored object_extension/sys_user of package '${PAIR}' extends kernel object 'sys_user'`);
        expect(kernelLines[0]).toContain('object-extension-kernel-object-refused');
    });
});
