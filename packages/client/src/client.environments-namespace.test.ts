// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0006 D2, SDK half — the control-plane namespace is `client.environments`,
 * its declared unwrap keys are `environments` / `environment`, and there is NO
 * alias for either old spelling.
 *
 * ## Why this file exists at all
 *
 * The rename is one half of a cross-repo coordinated change: the cloud control
 * plane renames the response FIELD keys (`projects` → `environments`,
 * `project` → `environment`) and this SDK renames the METHOD namespace plus the
 * shapes it declares. Neither half ships alone — shipping this one alone is
 * ADR-0006 D3, permanently declined.
 *
 * The load-bearing half of that decision is the ABSENCE of a compatibility
 * layer, and absence is exactly what no ordinary test observes: every assertion
 * about `client.environments` stays green if someone later adds a `projects`
 * getter beside it, or a `res.project ?? res.environment` hedge in a consumer.
 * ADR-0006 D3 declined that mapping layer with reasons, so it needs a pin that
 * fails when one appears, not merely one that passes while none does.
 *
 * ## What each pin is really asserting
 *
 * - The RUNTIME pins drive the client with a recording `fetch` answering the
 *   post-rename envelope the producer half emits, and read the keys back. They
 *   are the half that would catch a mapping layer rewriting keys in transit:
 *   `unwrapResponse` is a passthrough today, and these say so out loud.
 * - The TYPE pins are `@ts-expect-error` reads of the RETIRED key spellings.
 *   They are compiled — `packages/client`'s `tsconfig.test.json` includes
 *   `src/**` and `package.json`'s `typecheck` script names it — so they are
 *   real checks rather than the phantom class AGENTS.md warns about. Each one
 *   goes red the moment a declared shape grows the old key back.
 *
 * Producer half: `objectstack-ai/cloud` — `packages/service-cloud/src/routes/
 * environment-crud.ts` and `environment-lifecycle.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Pays the client's lazy load of this module during collection, not inside a test's timeout.
import '@objectstack/spec/api';
import { ObjectStackClient } from './index';

type EnvironmentsNamespace = ObjectStackClient['environments'];
type ListShape = Awaited<ReturnType<EnvironmentsNamespace['list']>>;
type GetShape = Awaited<ReturnType<EnvironmentsNamespace['get']>>;
type CreateShape = Awaited<ReturnType<EnvironmentsNamespace['create']>>;
type UpdateShape = Awaited<ReturnType<EnvironmentsNamespace['update']>>;
type ActivateShape = Awaited<ReturnType<EnvironmentsNamespace['activate']>>;
type RetryShape = Awaited<ReturnType<EnvironmentsNamespace['retryProvisioning']>>;
type HostnameShape = Awaited<ReturnType<EnvironmentsNamespace['updateHostname']>>;

/**
 * The list envelope: the row array is `environments`, and `total` is unchanged
 * by the rename (it was never part of it).
 */
export function listEnvelopeCarriesTheWireKeys(): void {
    const shape = {} as ListShape;
    void shape.environments;
    void shape.total;
    // @ts-expect-error ADR-0006 D2 renamed the list row key to `environments`; no `projects` alias exists
    void shape.projects;
}

/**
 * Every single-row envelope: the key is `environment`. One `@ts-expect-error`
 * per method rather than one for the family, so a shape that regressed on its
 * own is named by the failure rather than hidden behind a sibling's.
 */
export function singleRowEnvelopesCarryTheWireKey(): void {
    const get = {} as GetShape;
    void get.environment;
    void get.database;
    void get.credential;
    void get.membership;
    // @ts-expect-error the detail envelope's row key is `environment`
    void get.project;

    const created = {} as CreateShape;
    void created.environment;
    // @ts-expect-error create answers `environment` — and has never answered `project` at all
    void created.project;

    const updated = {} as UpdateShape;
    void updated.environment;
    // @ts-expect-error PATCH answers `environment`
    void updated.project;

    const activated = {} as ActivateShape;
    void activated.environment;
    void activated.sessionUpdated;
    // @ts-expect-error activate answers `environment` beside `sessionUpdated`
    void activated.project;

    const retried = {} as RetryShape;
    void retried.environment;
    // @ts-expect-error retry answers `environment`
    void retried.project;

    const renamedHost = {} as HostnameShape;
    void renamedHost.environment;
    // @ts-expect-error change-hostname answers `environment`
    void renamedHost.project;
}

/**
 * `updateVisibility` is GONE from the namespace (ADR-0049 retirement, #17964).
 *
 * The removal's own pin, and it is the one worth having: a pin that proves what
 * REMAINS goes green whether or not the method came back, while this one goes red
 * the moment `updateVisibility` is re-declared on `environments`. The capability
 * arrives on its OWN control-plane endpoint when the public-listing feature ships
 * (2026-09-12 maintainer ruling), so the method that returns is a NEW one against
 * that endpoint — never this signature against the generic update, which the
 * control plane refuses.
 */
export function updateVisibilityIsRetiredFromTheNamespace(): void {
    const ns = {} as EnvironmentsNamespace;
    void ns.updateHostname;   // control: its sibling is still declared
    // @ts-expect-error ADR-0049 — `updateVisibility` was removed from the published SDK surface (#17964)
    void ns.updateVisibility;
}

/**
 * `create` declares no `database` key. It never had one on the wire: the
 * producer's `POST /cloud/environments` builds its body key by key and forwards
 * `environment` / `warnings` / `durationMs` (plus a conditional
 * `hostnameAssignment`) and nothing else. The old declaration promised a
 * NON-optional `database`, so `res.database.driver` typechecked and threw at
 * runtime — the failure direction a declared shape is supposed to prevent.
 */
export function createDeclaresNoDatabaseBlock(): void {
    const created = {} as CreateShape;
    // @ts-expect-error `POST /cloud/environments` does not answer a `database` block; `get` is the method that does
    void created.database;
}

/**
 * `create` declares the three keys the route sends BESIDE `environment`.
 *
 * ⚖️ Maintainer ruling, 2026-08-29, verbatim: 「同意」 — option 甲. `warnings`
 * and `durationMs` are declared PRESENT, `hostnameAssignment` OPTIONAL (the
 * producer's own "absence stays absence" contract), all three typed as the
 * INLINE WIRE SHAPE and ⛔ NOT bound to `ProvisionEnvironmentResponseSchema`
 * (declared by `@objectstack/spec/cloud` until #16325, by the cloud repo since)
 * — those are camelCase row contracts for a control plane that speaks
 * snake_case on `/api/v1/cloud/*` (#11925/#12036).
 *
 * Each read below is a separate assertion on purpose: a key that regresses on
 * its own is named by the failure instead of hidden behind a sibling's.
 */
export function createDeclaresTheWireResponseKeys(): void {
    const created = {} as CreateShape;

    // PRESENT, not optional. Assigning into a non-optional local is the pin:
    // weakening either key to `?` puts `undefined` in the type, which stops
    // being assignable, and the red lands on the declaration rather than in
    // some caller months later.
    const warnings: string[] = created.warnings;
    const durationMs: number = created.durationMs;
    void warnings;
    void durationMs;

    // OPTIONAL by the producer's contract — forwarded only when the control
    // plane renamed a colliding hostname, so `hostnameAssignment !== undefined`
    // is itself the signal. The `@ts-expect-error` IS the optionality
    // assertion: it holds only while `undefined` is part of the type, so
    // promoting the key to required makes the error vanish and this line goes
    // red as an unused expect-error.
    // @ts-expect-error `hostnameAssignment` is optional; a non-optional local cannot take its `undefined`
    const assignment: { requestedHostname: string; assignedHostname: string } = created.hostnameAssignment;
    void assignment;
    void created.hostnameAssignment?.requestedHostname;
    void created.hostnameAssignment?.assignedHostname;

    // ⛔ `credential` stays UNDECLARED, and this pin is what keeps it that way.
    // `ProvisionEnvironmentResponseSchema` declares it REQUIRED while the
    // producer body this declaration was written against does not send it —
    // an unjudged divergence that is NOT settled by copying the key here.
    // Declaring it would make the SDK promise a key the wire does not carry,
    // which is this method's own defect class pointed the other way.
    // @ts-expect-error `POST /cloud/environments` is not declared to answer a `credential`; `rotateCredential` is the method that does
    void created.credential;
}

/** Helper: a client whose `fetch` answers one canned BaseResponse envelope. */
function clientAnswering(data: unknown) {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ success: true, data }),
        headers: new Headers(),
    });
    const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock });
    return { client, fetchMock };
}

describe('[ADR-0006 D2] client.environments — the control-plane namespace after the rename', () => {
    it('exposes `environments`, and exposes NO `projects` alias beside it', () => {
        const { client } = clientAnswering({});

        expect(typeof client.environments).toBe('object');
        expect(typeof client.environments.list).toBe('function');
        expect(typeof client.environments.packages.install).toBe('function');

        // The declined-mapping-layer pin. `in` rather than a truthiness check:
        // a getter returning `undefined` would still be a re-exported namespace,
        // and this must fail on the SHAPE, not on the value.
        expect('projects' in client).toBe(false);
        expect((client as unknown as Record<string, unknown>).projects).toBeUndefined();
    });

    it('no longer exposes `updateVisibility` — retired under ADR-0049 (#17964)', () => {
        const { client } = clientAnswering({});

        // `in` rather than a truthiness check, for the reason the sibling pin
        // above gives: a getter answering `undefined` is still a declared member,
        // and this must fail on the SHAPE.
        expect('updateVisibility' in client.environments).toBe(false);
        expect((client.environments as unknown as Record<string, unknown>).updateVisibility).toBeUndefined();

        // Control: the sibling that was NOT retired is still there, so the
        // assertion above is a reading rather than a misspelled namespace.
        expect(typeof client.environments.updateHostname).toBe('function');
    });

    it('relays the list envelope untouched — `environments` + `total`', async () => {
        const { client, fetchMock } = clientAnswering({
            environments: [{ id: 'env_1', display_name: 'Staging' }],
            total: 1,
        });

        const res = await client.environments.list({ organization_id: 'org_1' });

        expect(res.total).toBe(1);
        expect(res.environments).toHaveLength(1);
        expect(res.environments[0].id).toBe('env_1');
        // No key rewriting on the way through — the SDK is a passthrough, and a
        // mapping layer added later would have to break one of these two.
        expect(Object.keys(res).sort()).toEqual(['environments', 'total']);
        expect(fetchMock.mock.calls[0][0]).toBe(
            'http://localhost:3000/api/v1/cloud/environments?organizationId=org_1',
        );
    });

    it('relays the detail envelope untouched — `environment` beside its joined blocks', async () => {
        const { client } = clientAnswering({
            environment: { id: 'env_1', display_name: 'Staging' },
            database: { driver: 'turso', database_url: 'libsql://x' },
            credential: { id: 'cred_1' },
            membership: { role: 'owner' },
        });

        const res = await client.environments.get('env_1');

        expect(res.environment.id).toBe('env_1');
        expect(res.database.driver).toBe('turso');
        expect(res.membership.role).toBe('owner');
        expect('project' in res).toBe(false);
    });

    it('relays the create envelope — `environment`, the key this route has always sent', async () => {
        const { client, fetchMock } = clientAnswering({
            environment: { id: 'env_new', display_name: 'Dev' },
            warnings: [],
            durationMs: 1234,
        });

        const res = await client.environments.create({
            organization_id: 'org_1',
            display_name: 'Dev',
        });

        expect(res.environment.id).toBe('env_new');
        expect('project' in res).toBe(false);
        expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/cloud/environments');
        expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    });

    it('relays `warnings` and `durationMs` beside `environment` — reachable without an `as any`', async () => {
        const { client } = clientAnswering({
            environment: { id: 'env_new', display_name: 'Dev' },
            warnings: ['seed package skipped: registry unreachable'],
            durationMs: 4210,
        });

        const res = await client.environments.create({
            organization_id: 'org_1',
            display_name: 'Dev',
        });

        // `warnings` is the partial-degradation channel: this read is the whole
        // point of the card, and before the declaration widened it needed a cast.
        expect(res.warnings).toEqual(['seed package skipped: registry unreachable']);
        expect(res.durationMs).toBe(4210);
    });

    it('relays `hostnameAssignment` when the control plane renamed a colliding hostname', async () => {
        const { client } = clientAnswering({
            environment: { id: 'env_new', hostname: 'dev-a1b2' },
            warnings: [],
            durationMs: 900,
            hostnameAssignment: { requestedHostname: 'dev', assignedHostname: 'dev-a1b2' },
        });

        const res = await client.environments.create({
            organization_id: 'org_1',
            display_name: 'Dev',
        });

        expect(res.hostnameAssignment?.requestedHostname).toBe('dev');
        expect(res.hostnameAssignment?.assignedHostname).toBe('dev-a1b2');
    });

    it('absence stays absence — no `hostnameAssignment` key when the requested hostname was kept', async () => {
        const { client } = clientAnswering({
            environment: { id: 'env_new', hostname: 'dev' },
            warnings: [],
            durationMs: 880,
        });

        const res = await client.environments.create({
            organization_id: 'org_1',
            display_name: 'Dev',
        });

        // `in` rather than a truthiness check: the producer's contract is that
        // the KEY is absent, and reading absence as "unknown" is what its own
        // schema comment forbids. A relay that materialised `undefined` would
        // pass a truthiness assertion while breaking that contract.
        expect('hostnameAssignment' in res).toBe(false);
    });

    it('relays the activate envelope — `environment` beside `sessionUpdated`', async () => {
        const { client } = clientAnswering({
            environment: { id: 'env_1' },
            sessionUpdated: true,
        });

        const res = await client.environments.activate('env_1');

        expect(res.environment.id).toBe('env_1');
        expect(res.sessionUpdated).toBe(true);
        expect('project' in res).toBe(false);
    });

    it('keeps the environment-scoped `packages` block reachable under the new namespace', async () => {
        const { client, fetchMock } = clientAnswering({ packages: [], total: 0 });

        const res = await client.environments.packages.list('env_1');

        expect(res.total).toBe(0);
        expect(fetchMock.mock.calls[0][0]).toBe(
            'http://localhost:3000/api/v1/cloud/environments/env_1/packages',
        );
    });

    it('anti-vacuity: the type pins above are exported functions that really name the shapes', () => {
        // They are compile-time only, so nothing calls them at runtime. This
        // asserts they are not dead text: each is a real binding in this module.
        expect(typeof listEnvelopeCarriesTheWireKeys).toBe('function');
        expect(typeof singleRowEnvelopesCarryTheWireKey).toBe('function');
        expect(typeof createDeclaresNoDatabaseBlock).toBe('function');
        expect(typeof createDeclaresTheWireResponseKeys).toBe('function');
        expect(typeof updateVisibilityIsRetiredFromTheNamespace).toBe('function');
    });
});

/**
 * A control plane whose upgrade plan has findings: it refuses with the findings
 * and their token until the body carries that token as `confirm_schema_upgrade`,
 * then upgrades. The key and the refusal are the hosted door's (`POST
 * /cloud/environments/:id/packages/:pkgId/upgrade`).
 */
function clientUpgradingWithFindings(findingSet: string) {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        const confirmed = JSON.parse(String(init.body)).confirm_schema_upgrade === findingSet;
        const body = confirmed
            ? { success: true, data: { package: { package_version: '2.0.0' } } }
            : {
                success: false,
                error: {
                    code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
                    message: 'Upgrading would change stored fields. Nothing was installed.',
                    httpStatus: 409,
                    details: {
                        findingSet,
                        findings: [{ kind: 'type_change', object: 'crm_lead', field: 'score', describe: 'crm_lead.score: text to number.' }],
                    },
                },
            };
        return new Response(JSON.stringify(body), { status: confirmed ? 200 : 409 });
    });
    const client = new ObjectStackClient({
        baseUrl: 'http://localhost:3000',
        fetch: fetchMock as unknown as typeof globalThis.fetch,
    });
    const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    return { client, fetchMock, sent };
}

describe('client.environments.packages.upgrade: confirming a schema-changing upgrade', () => {
    it('without a confirmation, rejects with the refusal, its findings and their token', async () => {
        const { client, fetchMock } = clientUpgradingWithFindings('fs_1');

        await expect(client.environments.packages.upgrade('env_1', 'com.acme.crm', '2.0.0')).rejects.toMatchObject({
            code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
            httpStatus: 409,
            details: { findingSet: 'fs_1', findings: [{ describe: 'crm_lead.score: text to number.' }] },
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('completes the upgrade when called again with the token read off the refusal', async () => {
        const { client, fetchMock, sent } = clientUpgradingWithFindings('fs_1');
        const { packages } = client.environments;

        const refusal = await packages.upgrade('env_1', 'com.acme.crm', '2.0.0').catch((err) => err);
        const res = await packages.upgrade('env_1', 'com.acme.crm', '2.0.0', {
            confirmSchemaUpgrade: refusal.details.findingSet,
        });

        expect(res.package.package_version).toBe('2.0.0');
        expect(sent()).toEqual([
            { targetVersion: '2.0.0' },
            { targetVersion: '2.0.0', confirm_schema_upgrade: 'fs_1' },
        ]);
        expect(fetchMock.mock.calls[1][0]).toBe(
            'http://localhost:3000/api/v1/cloud/environments/env_1/packages/com.acme.crm/upgrade',
        );
    });

    it('a token for other findings is refused again, with the token that would confirm', async () => {
        const { client } = clientUpgradingWithFindings('fs_2');

        await expect(
            client.environments.packages.upgrade('env_1', 'com.acme.crm', '2.0.0', { confirmSchemaUpgrade: 'fs_1' }),
        ).rejects.toMatchObject({ code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', httpStatus: 409, details: { findingSet: 'fs_2' } });
    });

    it('sends no new key unless a confirmation is given', async () => {
        const { client, fetchMock } = clientAnswering({ package: {} });
        const { packages } = client.environments;

        await packages.upgrade('env_1', 'com.acme.crm');
        await packages.upgrade('env_1', 'com.acme.crm', '2.0.0');
        await packages.upgrade('env_1', 'com.acme.crm', '2.0.0', {});

        expect(fetchMock.mock.calls.map(([, init]) => init.body)).toEqual([
            '{}',
            '{"targetVersion":"2.0.0"}',
            '{"targetVersion":"2.0.0"}',
        ]);
    });
});

/**
 * A control plane holding a version that adds a permission, changes an access
 * choice made in the environment AND changes a stored field. Like the hosted
 * doors (`POST /cloud/environments/:id/packages` and `.../:pkgId/upgrade`), it
 * asks for the permissions first (`reconsent: true`), then for the access
 * changes (`confirm_access_upgrade`), then for the field changes
 * (`confirm_schema_upgrade`), and installs nothing until one body answers all
 * three. Each token is read as a string only: `true` confirms nothing.
 */
function clientAskingForAll({ access, schema }: { access: string; schema: string }) {
    const refusal = (code: string, details: Record<string, unknown>) =>
        new Response(JSON.stringify({ success: false, error: { code, message: 'Nothing was installed.', httpStatus: 409, details } }), { status: 409 });
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        if (body.reconsent !== true) {
            return refusal('PERMISSION_RECONSENT_REQUIRED', {
                version: '2.0.0', granted: {}, requested: { network: ['api.acme.test'] }, widened: { network: ['api.acme.test'] },
            });
        }
        if (body.confirm_access_upgrade !== access) {
            return refusal('ACCESS_UPGRADE_CONFIRMATION_REQUIRED', {
                version: '2.0.0',
                findings: [{ kind: 'orphan', name: 'crm_sales', describe: 'crm_sales is no longer in the app.' }],
                findingSet: access,
                confirmWith: { body: { confirm_access_upgrade: access } },
            });
        }
        if (body.confirm_schema_upgrade !== schema) {
            return refusal('SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', { version: '2.0.0', findings: [], findingSet: schema });
        }
        return new Response(JSON.stringify({ success: true, data: { package: { package_version: '2.0.0' } } }), { status: 200 });
    });
    const client = new ObjectStackClient({
        baseUrl: 'http://localhost:3000',
        fetch: fetchMock as unknown as typeof globalThis.fetch,
    });
    const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    return { client, sent };
}

type Packages = EnvironmentsNamespace['packages'];
type RefusalAnswers = { reconsent?: boolean; confirmSchemaUpgrade?: string; confirmAccessUpgrade?: string };

/** Compile-time only: each method declares the three answers (an undeclared key in a literal does not compile), with their types. */
export function bothMethodsDeclareEveryAnswer(p: Packages): void {
    void p.install('env_1', { packageId: 'com.acme.crm' }, { reconsent: true, confirmSchemaUpgrade: 'fs_1', confirmAccessUpgrade: 'as_1' });
    void p.upgrade('env_1', 'com.acme.crm', '2.0.0', { reconsent: true, confirmSchemaUpgrade: 'fs_1', confirmAccessUpgrade: 'as_1' });
    // @ts-expect-error `reconsent` is a boolean: the door reads nothing but `true`
    void p.install('env_1', { packageId: 'com.acme.crm' }, { reconsent: 'yes' });
    // @ts-expect-error `reconsent` is a boolean: the door reads nothing but `true`
    void p.upgrade('env_1', 'com.acme.crm', '2.0.0', { reconsent: 'yes' });
    // @ts-expect-error `confirmAccessUpgrade` is the refusal's token: the door reads `true` as no confirmation
    void p.install('env_1', { packageId: 'com.acme.crm' }, { confirmAccessUpgrade: true });
    // @ts-expect-error `confirmAccessUpgrade` is the refusal's token: the door reads `true` as no confirmation
    void p.upgrade('env_1', 'com.acme.crm', '2.0.0', { confirmAccessUpgrade: true });
}

describe.each([
    {
        method: 'install' as const,
        call: (p: Packages, answers?: RefusalAnswers) => p.install('env_1', { packageId: 'com.acme.crm', version: '2.0.0' }, answers),
        plain: { packageId: 'com.acme.crm', version: '2.0.0' },
    },
    {
        method: 'upgrade' as const,
        call: (p: Packages, answers?: RefusalAnswers) => p.upgrade('env_1', 'com.acme.crm', '2.0.0', answers),
        plain: { targetVersion: '2.0.0' },
    },
])('client.environments.packages.$method: answering the refusals of a version that asks for more', ({ call, plain }) => {
    it('unanswered, rejects with the permissions the version adds', async () => {
        const { client, sent } = clientAskingForAll({ access: 'as_1', schema: 'fs_1' });

        await expect(call(client.environments.packages)).rejects.toMatchObject({
            code: 'PERMISSION_RECONSENT_REQUIRED',
            httpStatus: 409,
            details: { version: '2.0.0', widened: { network: ['api.acme.test'] } },
        });
        expect(sent()).toEqual([plain]);
    });

    it('goes through once all three refusals are answered in one call, each token from its own refusal', async () => {
        const { client, sent } = clientAskingForAll({ access: 'as_1', schema: 'fs_1' });
        const { packages } = client.environments;

        const second = await call(packages, { reconsent: true }).catch((err) => err);
        expect(second).toMatchObject({
            code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED',
            httpStatus: 409,
            details: { version: '2.0.0', findings: [{ describe: 'crm_sales is no longer in the app.' }], findingSet: 'as_1' },
        });
        const agreed = { reconsent: true, confirmAccessUpgrade: second.details.findingSet };
        const third = await call(packages, agreed).catch((err) => err);
        expect(third).toMatchObject({ code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', httpStatus: 409 });
        const res = await call(packages, { ...agreed, confirmSchemaUpgrade: third.details.findingSet });

        expect(res.package.package_version).toBe('2.0.0');
        expect(sent()).toEqual([
            { ...plain, reconsent: true },
            { ...plain, reconsent: true, confirm_access_upgrade: 'as_1' },
            { ...plain, reconsent: true, confirm_access_upgrade: 'as_1', confirm_schema_upgrade: 'fs_1' },
        ]);
    });

    it('sends the schema confirmation alone when only that is given', async () => {
        const { client, fetchMock } = clientAnswering({ package: {} });

        await call(client.environments.packages, { confirmSchemaUpgrade: 'fs_1' });

        expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ ...plain, confirm_schema_upgrade: 'fs_1' });
    });

    it('sends the access confirmation alone when only that is given', async () => {
        const { client, fetchMock } = clientAnswering({ package: {} });

        await call(client.environments.packages, { confirmAccessUpgrade: 'as_1' });

        expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ ...plain, confirm_access_upgrade: 'as_1' });
    });

    it('sends the same bytes as before when no answer is given', async () => {
        const { client, fetchMock } = clientAnswering({ package: {} });

        await call(client.environments.packages);
        await call(client.environments.packages, {});
        await call(client.environments.packages, { reconsent: undefined, confirmSchemaUpgrade: undefined, confirmAccessUpgrade: undefined });

        expect(fetchMock.mock.calls.map(([, init]) => init?.body)).toEqual(Array(3).fill(JSON.stringify(plain)));
    });
});

describe('client.environments.packages.install: a wire key an untyped caller puts in the body', () => {
    it('still reaches the door', async () => {
        const { client, fetchMock } = clientAnswering({ package: {} });
        const body = { packageId: 'com.acme.crm', confirm_schema_upgrade: 'fs_1', confirm_access_upgrade: 'as_1', reconsent: true };

        await client.environments.packages.install('env_1', body);

        expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(body);
    });
});
