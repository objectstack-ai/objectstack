// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Maintainer ruling 2026-08-24 (verbatim: 「同意 第一步(创业阶段,Salesforce
 * 式)」) — step 1: LOCK THE BASE, CLONE TO CUSTOMIZE.
 *
 * A Studio/API save targeting a package-declared permission set is refused at
 * the server with a message that names the sanctioned path (clone it), so no
 * silent overlay row is ever minted again.
 *
 * The lock's one door is the metadata door's authoring gate
 * (`packaged-permission-set-lock-gate.ts`, pinned end to end in
 * `packaged-permission-set-lock-gate.test.ts`). The `sys_permission_set` data
 * door that also consulted it retired with the catalog row objects (ADR-0131
 * D3), and its pins with it. This file pins the two halves that do not depend
 * on a door:
 *
 *  - the CLASSIFIER — "shipped by a code package" is judged from the
 *    provenance the SchemaRegistry carries, never from a name-keyed page read
 *    over a table (#21789);
 *  - the refusal's END-USER copy — the guidance reaches the wire as
 *    `userMessage`, through the producer's own error resolution.
 */

import { describe, it, expect } from 'vitest';
import { resolveThrownHttpError } from '@objectstack/types';
import {
  classifyPackagedPermissionSet,
  PackagedPermissionSetLockedError,
  PackagedPermissionSetProvenanceUnknownError,
} from './packaged-permission-set-lock.js';
import { registerPackagedPermissionSetLockGate } from './packaged-permission-set-lock-gate.js';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from '@objectstack/objectql';

// ─────────────────────────────────────────────────────────────────────────────
// Doubles
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The engine surface the classifier reads: its SchemaRegistry, and nothing
 * else. `null` models a kernel with no readable registry.
 */
function makeQl(declared: any[] | null = null) {
  const ql: any = {};
  if (declared !== null) {
    ql.registry = { listItems: (type: string) => (type === 'permission' ? declared : []) };
  }
  return ql;
}

/** Register the lock on a protocol double and hand back the gate it registered. */
function lockGate(
  ql: any,
  getMetaItemLayered: (req: { name: string }) => Promise<unknown> = async ({ name }) =>
    ({ type: 'permission', name, code: null, overlay: null, effective: null }),
) {
  let gate: ((ctx: { type: string; name: string; body: unknown }) => Promise<void>) | undefined;
  const protocol = {
    registerAuthoringGate: (_type: string, g: typeof gate) => { gate = g; },
    getMetaItemLayered,
  };
  expect(registerPackagedPermissionSetLockGate(protocol, ql)).toBe(true);
  return gate!;
}

/** A shipped artifact: a body as the SchemaRegistry stamps it (ADR-0010). */
const packagedSet = (over: Record<string, any> = {}) => ({
  name: 'ehr_quality_inspector',
  label: 'Quality Inspector',
  objects: { obj_a: { allowRead: true }, obj_b: { allowRead: true } },
  systemPermissions: ['pkg.baseline'],
  _packageId: 'com.example.ehr',
  ...over,
});

/** An env-authored definition — the same body shape, with no package behind it. */
const orgSet = (over: Record<string, any> = {}) => ({
  name: 'org_support_agent',
  label: 'Support Agent',
  objects: { ticket: { allowRead: true } },
  systemPermissions: ['support.use'],
  ...over,
});

// ─────────────────────────────────────────────────────────────────────────────
// [#21789] The lock reads the ROW's provenance, not the presence of a package id
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The registry holds stored rows as well as artifacts. The metadata layer
 * hydrates every env-wide `sys_metadata` row into it (a list read, and the
 * boot) as `mergeArtifactProtection(stateTenantAuthorship(row), artifact)`: the
 * row's `package_id` column stamped on as `_packageId`, `_provenance: 'org'`
 * written over it, and, only where a code artifact ships the name, the
 * artifact's envelope written over that. These builders produce exactly those
 * three bodies, so the verdicts below are about the shapes the boot really
 * registers, measured on a booted showcase.
 */
const RUNTIME_PACKAGE = 'app.crm_workspace';
/** Shape 1: a set saved into a writable runtime package, as hydrated. */
const hydratedRuntimePackageRow = (over: Record<string, any> = {}) => ({
  ...orgSet({ name: 'workspace_rep' }),
  _packageId: RUNTIME_PACKAGE,
  _provenance: 'org',
  ...over,
});
/** Shapes 2 and 3: the org's own set, and a clone, as hydrated (no package column). */
const hydratedOrgRow = (over: Record<string, any> = {}) => ({ ...orgSet(), _provenance: 'org', ...over });
/** A code-shipped artifact as the loader registers it (`applyProtection` with a package id). */
const shippedArtifact = (over: Record<string, any> = {}) => packagedSet({ _provenance: 'package', ...over });

describe('[#21789] the lock judges "shipped by a code package" from the row\'s provenance', () => {
  it('a set in a writable runtime package, hydrated with its package id, is NOT packaged', () => {
    expect(classifyPackagedPermissionSet('workspace_rep', makeQl([hydratedRuntimePackageRow()])))
      .toEqual({ status: 'org' });
  });

  it('an org-owned set and a clone, hydrated as stored rows, are NOT packaged', () => {
    const ql = makeQl([hydratedOrgRow(), hydratedOrgRow({ name: 'ehr_quality_inspector_local' })]);
    expect(classifyPackagedPermissionSet('org_support_agent', ql)).toEqual({ status: 'org' });
    expect(classifyPackagedPermissionSet('ehr_quality_inspector_local', ql)).toEqual({ status: 'org' });
  });

  it('control: a code-shipped set stays packaged, alone and beside a stored row of its name', () => {
    expect(classifyPackagedPermissionSet('ehr_quality_inspector', makeQl([shippedArtifact()])))
      .toEqual({ status: 'packaged', packageId: 'com.example.ehr', packageIds: ['com.example.ehr'] });
    // A legacy overlay of a shipped name is hydrated wearing the artifact's
    // envelope, and the artifact is in the same list: still packaged, in either order.
    const legacyOverlay = shippedArtifact({ systemPermissions: ['overlaid'] });
    for (const items of [[legacyOverlay, shippedArtifact()], [shippedArtifact(), legacyOverlay]]) {
      expect(classifyPackagedPermissionSet('ehr_quality_inspector', makeQl(items)))
        .toEqual({ status: 'packaged', packageId: 'com.example.ehr', packageIds: ['com.example.ehr'] });
    }
  });

  it('the layered read\'s code layer is judged the same way when there is no registry', () => {
    const ql = makeQl(null);
    const read = (code: unknown) => ({ status: 'read' as const, envelope: { code, overlay: null, effective: code } });
    expect(classifyPackagedPermissionSet('workspace_rep', ql, read(hydratedRuntimePackageRow())))
      .toEqual({ status: 'org' });
    expect(classifyPackagedPermissionSet('ehr_quality_inspector', ql, read(shippedArtifact())))
      .toEqual({ status: 'packaged', packageId: 'com.example.ehr', packageIds: ['com.example.ehr'] });
  });

  it('the metadata door accepts a runtime-package set and still refuses a code-shipped one with 403 NOT_OVERRIDABLE', async () => {
    const gate = lockGate(makeQl([hydratedRuntimePackageRow(), shippedArtifact()]));

    await expect(gate({ type: 'permission', name: 'workspace_rep', body: orgSet({ name: 'workspace_rep' }) }))
      .resolves.toBeUndefined();
    await expect(gate({ type: 'permission', name: 'ehr_quality_inspector', body: packagedSet() }))
      .rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0086 D3] The lock reads a set's package from its BINDING only
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A set's owner is the package it is registered under (`_packageId`); its
 * body's `packageId` is an author's declaration, refused at every door where it
 * disagrees with that binding. The lock used to fall back to the body key when
 * the binding was absent, so a set filed into no package whose body named one
 * was locked as that package's: the one reader still treating the declaration
 * as provenance.
 */
describe('[ADR-0086 D3] the lock never reads a set\'s body `packageId` as its package', () => {
  /** Filed with no binding, its body naming a package: the shape the fallback locked. */
  const unboundNamingAPackage = () => orgSet({ name: 'ehr_quality_inspector', packageId: 'com.example.ehr' });

  it('a registry item with no binding is NOT packaged, whatever its body declares', () => {
    expect(classifyPackagedPermissionSet('ehr_quality_inspector', makeQl([unboundNamingAPackage()])))
      .toEqual({ status: 'org' });
  });

  it('the layered read\'s code layer, the same', () => {
    const read = { status: 'read' as const, envelope: { code: unboundNamingAPackage(), overlay: null, effective: null } };
    expect(classifyPackagedPermissionSet('ehr_quality_inspector', makeQl(null), read)).toEqual({ status: 'org' });
  });

  it('CONTROL: the binding decides, and a body key naming another package does not move it', () => {
    expect(classifyPackagedPermissionSet('ehr_quality_inspector', makeQl([packagedSet()])))
      .toEqual({ status: 'packaged', packageId: 'com.example.ehr', packageIds: ['com.example.ehr'] });
    expect(classifyPackagedPermissionSet('ehr_quality_inspector', makeQl([packagedSet({ packageId: 'com.example.other' })])))
      .toEqual({ status: 'packaged', packageId: 'com.example.ehr', packageIds: ['com.example.ehr'] });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The refusal's guidance reaches the END USER — `userMessage` on the wire
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The console renders a refusal's `userMessage` verbatim and substitutes its
 * generic "You don't have permission to save this record." for every 403 that
 * carries none (the objectui#5210 producer-side opt-in; `declaredUserMessage`
 * in `@objectstack/types` is the one read every door applies). An unmarked
 * lock refusal therefore told the admin nothing about the clone path, which is
 * the whole point of the ruling the lock implements.
 *
 * The wire envelope is computed by the producer's own mapping, not restated:
 * `resolveThrownHttpError` is the dispatcher door's resolution of the throw the
 * metadata door's gate raises.
 *
 * Every case asserts the envelope (`status` + `code`) AND the `userMessage`:
 * the code and status are the refusal's identity and must not move, and the
 * marked text is what this block is about. The text itself is not pinned word
 * for word — what is pinned is what the end user must and must not be shown:
 * the guidance (adjust it or clone it), and none of the diagnostic's machine names, package
 * ids or API paths (the console's friendly-copy rule, objectstack#3821).
 */
describe('the lock refusal carries its guidance as `userMessage` on the wire envelope', () => {
  const PACKAGE_ID = 'com.example.ehr';
  const SET_NAME = 'ehr_quality_inspector';

  /** End-user copy: a non-empty string carrying none of the diagnostic's machine identifiers. */
  const expectEndUserCopy = (text: unknown, ...machineNames: string[]) => {
    expect(typeof text, 'userMessage must be present on the wire').toBe('string');
    expect(String(text).trim().length).toBeGreaterThan(0);
    for (const machineName of machineNames) {
      expect(text, `userMessage must not name '${machineName}'`).not.toContain(machineName);
    }
    expect(text, 'userMessage must not carry an API path').not.toMatch(/\/api\//);
  };

  it('a save of a package-declared set: 403 NOT_OVERRIDABLE with the adjust-or-clone guidance in `userMessage`', async () => {
    const gate = lockGate(makeQl([shippedArtifact()]));
    const rejection = await gate({ type: 'permission', name: SET_NAME, body: packagedSet() })
      .then(() => null, (e: any) => e);
    expect(rejection).toBeInstanceOf(PackagedPermissionSetLockedError);

    const resolved = resolveThrownHttpError(rejection);
    expect(resolved.status).toBe(403);
    expect(resolved.code).toBe('NOT_OVERRIDABLE');
    expectEndUserCopy(resolved.userMessage, SET_NAME, PACKAGE_ID);
    expect(String(resolved.userMessage)).toMatch(/open it in Setup and use "Adjust".*Or clone it/);
    // The diagnostic channel is untouched: it still names the set and the
    // package for logs and developers. The mark never replaces `message`.
    expect(String(rejection.message)).toContain(SET_NAME);
    expect(String(rejection.message)).toContain(PACKAGE_ID);
  });

  it('the fail-closed sibling (provenance unknown): 403 NOT_OVERRIDABLE with retry, adjust or clone guidance, and no diagnostic reason', async () => {
    const ql = makeQl([]);
    ql.registry = { listItems: () => { throw new Error('registry unavailable'); } };
    const gate = lockGate(ql, async () => { throw new Error('metadata store unavailable'); });
    const rejection = await gate({ type: 'permission', name: 'unknown_provenance', body: {} })
      .then(() => null, (e: any) => e);
    expect(rejection).toBeInstanceOf(PackagedPermissionSetProvenanceUnknownError);

    const resolved = resolveThrownHttpError(rejection);
    expect(resolved.status).toBe(403);
    expect(resolved.code).toBe('NOT_OVERRIDABLE');
    expectEndUserCopy(
      resolved.userMessage, 'unknown_provenance', 'registry unavailable', 'metadata store unavailable',
    );
    expect(String(resolved.userMessage)).toMatch(/try again/i);
    expect(String(resolved.userMessage)).toMatch(/"Adjust".*clone/);
    // The reason stays where it was: the diagnostic channel.
    expect(String(rejection.message)).toContain('registry unavailable');
  });

  // [#32656] Ruling C on #32440: the producer composes the sentence in the
  // request's language, else the workspace default, else `en`. The write door
  // states the two locales on the gate's context (`userTextLocales`).
  it('[#32656] the refusal speaks the caller\'s language: request locale, then the workspace default, then en', async () => {
    const gate = lockGate(makeQl([shippedArtifact()]));
    const refuse = (userTextLocales?: string[]) => gate({
      type: 'permission', name: SET_NAME, body: packagedSet(), ...(userTextLocales ? { userTextLocales } : {}),
    } as any).then(() => null, (e: any) => e);

    const zh = await refuse(['zh-CN', 'en']);
    expect(zh).toBeInstanceOf(PackagedPermissionSetLockedError);
    expect(zh.userMessage).toContain('此权限集由已安装的软件包提供');
    expectEndUserCopy(zh.userMessage, SET_NAME, PACKAGE_ID);
    const ja = await refuse(['ja-JP', 'zh-CN']);
    expect(ja.userMessage, 'the request language wins when it has text').toContain('この権限セット');
    const workspace = await refuse(['tlh', 'zh-TW']);
    expect(workspace.userMessage, 'an unsupported request language falls back to the workspace default').toContain('此權限集');
    const floor = await refuse(['tlh', 'tlh']);
    const unstated = await refuse();
    expect(floor.userMessage).toBe(unstated.userMessage);
    expect(String(unstated.userMessage)).toMatch(/open it in Setup and use "Adjust".*Or clone it/);
    // Only the user's half moves: code, status and the diagnostic are the same in every language.
    for (const r of [zh, ja, workspace, floor]) {
      expect(r.code).toBe('NOT_OVERRIDABLE');
      expect(r.status).toBe(403);
      expect(r.message).toBe(unstated.message);
    }
  });

  it('[#32656] the provenance-unknown refusal follows the same ladder', async () => {
    const ql = makeQl([]);
    ql.registry = { listItems: () => { throw new Error('registry unavailable'); } };
    const gate = lockGate(ql, async () => { throw new Error('metadata store unavailable'); });
    const rejection = await gate({ type: 'permission', name: 'unknown_provenance', body: {}, userTextLocales: ['de-DE'] } as any)
      .then(() => null, (e: any) => e);
    expect(rejection).toBeInstanceOf(PackagedPermissionSetProvenanceUnknownError);
    expect(rejection.userMessage).toContain('kann gerade nicht gespeichert werden');
    expectEndUserCopy(rejection.userMessage, 'unknown_provenance', 'registry unavailable', 'metadata store unavailable');
  });

  it('a SchemaRegistry that answers with a NON-LIST is the same ambiguity: the save is refused, not read as "nothing declared"', async () => {
    const ql = makeQl([]);
    ql.registry = { listItems: () => undefined as any };
    expect(classifyPackagedPermissionSet('unknown_provenance', ql)).toMatchObject({ status: 'unknown' });

    const gate = lockGate(ql, async () => { throw new Error('metadata store unavailable'); });
    const rejection = await gate({ type: 'permission', name: 'unknown_provenance', body: {} })
      .then(() => null, (e: any) => e);
    expect(rejection).toBeInstanceOf(PackagedPermissionSetProvenanceUnknownError);
    expect(resolveThrownHttpError(rejection)).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
    expect(String(rejection.message)).toContain('schema registry returned no list of declared permission sets');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0150 D2/D3, #31698] A name two packages declare: every holder is named
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A set is one per `(package, name)`: two packages may each declare one of a
 * name (a cross-namespace pair). The lock refuses an edit of that name through
 * the metadata door, and its refusal names EVERY declaring package. On a kernel
 * with no readable registry, the layered read naming no package is refused
 * across the holders (`409`, ADR-0150 D5); each holder's layers are then read at
 * its package. BASE: the refusal named the first package in registry order,
 * and the registry-less refusal answered "provenance unknown".
 */
describe('[#31698] a name two packages declare: the lock names every holder', () => {
  const A = 'com.acme.alpha';
  const B = 'com.acme.beta';
  const declared = (packageId: string) => shippedArtifact({ name: 'ops_reader', _packageId: packageId });
  const twoHolderRefusal = () => Object.assign(new Error('permission set "ops_reader" is held by more than one package'), {
    code: 'RESOURCE_CONFLICT', status: 409,
    refusal: { reason: 'ambiguous-in-environment', candidates: [{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }] },
  });

  it('with a registry: the verdict and the 403 name both packages (BASE: the first one only)', async () => {
    const ql = makeQl([declared(A), declared(B)]);
    expect(classifyPackagedPermissionSet('ops_reader', ql)).toEqual({ status: 'packaged', packageId: A, packageIds: [A, B] });
    const refusal = await lockGate(ql)({ type: 'permission', name: 'ops_reader', body: {} }).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(PackagedPermissionSetLockedError);
    expect((refusal as Error).message).toContain(`declared by packages '${A}' and '${B}'`);
  });

  it('with no registry: each holder\'s layers are read at its package, and the 403 names both (BASE: provenance unknown)', async () => {
    const asked: Array<string | undefined> = [];
    const gate = lockGate(makeQl(null), async (req: { name: string; packageId?: string }) => {
      asked.push(req.packageId);
      if (req.packageId === undefined) throw twoHolderRefusal();
      return { type: 'permission', name: req.name, code: declared(req.packageId), overlay: null, effective: declared(req.packageId) };
    });
    const refusal = await gate({ type: 'permission', name: 'ops_reader', body: {} }).catch((e: unknown) => e);
    expect(asked).toEqual([undefined, A, B]);
    expect(refusal).toBeInstanceOf(PackagedPermissionSetLockedError);
    expect((refusal as Error).message).toContain(`declared by packages '${A}' and '${B}'`);
  });

  it('CONTROL one holder: the refusal text is unchanged; a failed per-holder read is still provenance-unknown', async () => {
    const one = await lockGate(makeQl([declared(A)]))({ type: 'permission', name: 'ops_reader', body: {} }).catch((e: unknown) => e);
    expect((one as Error).message).toContain(`declared by package '${A}' and is locked`);
    const gate = lockGate(makeQl(null), async (req: { name: string; packageId?: string }) => {
      if (req.packageId === undefined) throw twoHolderRefusal();
      throw new Error('store down');
    });
    const unknown = await gate({ type: 'permission', name: 'ops_reader', body: {} }).catch((e: unknown) => e);
    expect(unknown).toBeInstanceOf(PackagedPermissionSetProvenanceUnknownError);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0150 D2, #32780] A stored set in its package's registry slot is tenant-authored
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The host kernel's boot hydration (`loadMetaFromDb`, the real
 * `ObjectStackProtocolImplementation` over a real `SchemaRegistry`) keeps each
 * package's stored set of a name in that package's own registry slot. The
 * classifier reads those slots as the tenant-authored sets they are, in either
 * order the store reads the rows: two namespaces' stored sets of one name lock
 * nothing, and a set stored beside a set another namespace ships never lends
 * the lock its own package.
 */
describe('[#32780] a stored permission set in its package\'s registry slot is never read as shipped', () => {
  const CRM = 'com.qa.crm';
  const HR = 'com.qa.hr';
  const N = 'qa_shared_reader';
  const set = (label: string) => ({ name: N, label, objects: {} });

  async function hydrate(rows: Array<{ packageId: string; label: string }>, ships?: string) {
    const registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    for (const id of [CRM, HR]) {
      registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop() } as never, 'authored');
    }
    if (ships) registry.registerItem('permission', set(`shipped:${ships}`) as never, 'name' as never, ships);
    const stored = rows.map((r, i) => ({
      id: `row_${i}`, type: 'permission', name: N, organization_id: null, package_id: r.packageId, state: 'active',
      metadata: JSON.stringify(set(r.label)),
    }));
    const engine: any = {
      async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
        if (table !== 'sys_metadata') return [];
        const where = opts?.where ?? {};
        const found = stored.filter((r) => Object.entries(where).every(([k, v]) => v === undefined || typeof v === 'object' || (r as any)[k] === v));
        return typeof opts?.limit === 'number' ? found.slice(0, opts.limit) : found;
      },
      registry,
    };
    const load = await new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod').loadMetaFromDb();
    const label = (id: string) => (registry.getPackageScopedItem('permission', N, id) as { label?: string } | undefined)?.label;
    return { load, ql: { registry }, label };
  }

  for (const order of [[CRM, HR], [HR, CRM]] as const) {
    it(`two packages' stored sets (${order[0].split('.').pop()}'s row read first): each is its package's own, and the name is not locked`, async () => {
      const { load, ql, label } = await hydrate(order.map((id) => ({ packageId: id, label: `row:${id}` })));
      expect(load).toMatchObject({ loaded: 2, errors: 0 });
      expect([label(CRM), label(HR)]).toEqual([`row:${CRM}`, `row:${HR}`]);
      expect(classifyPackagedPermissionSet(N, ql)).toEqual({ status: 'org' });
    });
  }

  it('a set stored beside the set another namespace ships: the lock names the shipper alone, and each package serves its own set', async () => {
    const { ql, label } = await hydrate([{ packageId: HR, label: `row:${HR}` }], CRM);
    expect([label(CRM), label(HR)]).toEqual([`shipped:${CRM}`, `row:${HR}`]);
    expect(classifyPackagedPermissionSet(N, ql)).toEqual({ status: 'packaged', packageId: CRM, packageIds: [CRM] });
  });
});

// The control the refusal sends the admin to is named by its common name in the
// admin's language: "Save as new" (the console's `perm.clone.action`),
// "另存为新权限集" in a Chinese session, and every other language's usual
// "Save As" wording, never the untranslated English label. A sentence naming a
// "Clone" button points at a control that is not there.
describe('the lock refusals name the clone control by its common name', () => {
  const ACTION_NAME: Readonly<Record<string, string>> = {
    en: '"Save as new"',
    'zh-Hans': '“另存为新权限集”',
    'zh-Hant': '「另存為新權限集」',
    ja: '「名前を付けて保存」',
    ko: '"다른 이름으로 저장"',
    es: '«Guardar como»',
    fr: '« Enregistrer sous »',
    de: '„Speichern unter“',
    'pt-BR': '"Salvar como"',
    ru: '«Сохранить как»',
    ar: '"حفظ باسم"',
  };
  /**
   * [#43562] The adjustment (ADR-0168 D3.3): the Setup app by its label
   * (`packages/platform-objects/src/apps/translations`), and the "Adjust"
   * control on an app's set there (`adj.adjust`, `en` and `zh`), by that
   * language's plain word elsewhere.
   */
  const ADJUST_NAME: Readonly<Record<string, readonly [setup: string, adjust: string]>> = {
    en: ['Setup', '"Adjust"'],
    'zh-Hans': ['“系统设置”', '“调整”'],
    'zh-Hant': ['「系統設定」', '「調整」'],
    ja: ['「セットアップ」', '「調整」'],
    ko: ['"설정"', '"조정"'],
    es: ['«Configuración»', '«Ajustar»'],
    fr: ['« Configuration »', '« Ajuster »'],
    de: ['„Setup“', '„Anpassen“'],
    'pt-BR': ['"Configuração"', '"Ajustar"'],
    ru: ['«Настройка»', '«Скорректировать»'],
    ar: ['"الإعداد"', '"ضبط"'],
  };
  const refusals = (locale: string) => [
    new PackagedPermissionSetLockedError('crm_sales', 'com.example.crm', 'update', [locale]),
    new PackagedPermissionSetProvenanceUnknownError('crm_sales', 'registry unavailable', [locale]),
  ];

  for (const [locale, name] of Object.entries(ACTION_NAME)) {
    it(`${locale}: the guidance names the ${name} action`, () => {
      for (const refusal of refusals(locale)) {
        expect(refusal.code).toBe('NOT_OVERRIDABLE');
        expect(refusal.status).toBe(403);
        expect(refusal.userMessage).toContain(name);
        expect(refusal.userMessage).not.toMatch(/New similar|新建类似/);
        expect(refusal.userMessage).not.toMatch(/Clone action|“克隆”|「複製」動作|「複製」アクション|Clonar|Cloner|„Klonen“|«Клонировать»|복제 작업/);
      }
    });

    it(`[#43562] ${locale}: both texts name the adjustment in Setup first, then the clone`, () => {
      const [setup, adjust] = ADJUST_NAME[locale]!;
      const places = refusals(locale).map(({ userMessage }) => [setup, adjust, name].map((part) => userMessage.indexOf(part)));
      for (const at of places) {
        expect(at.every((i) => i >= 0), `${locale}: ${at}`).toBe(true);
        expect(at).toEqual([...at].sort((a, b) => a - b));
      }
    });
  }

  it('[#43562] an app\'s set and a platform set reach one refusal, and its text is true for both', async () => {
    const sets = [
      packagedSet({ name: 'crm_sales', _packageId: 'com.example.crm', _provenance: 'package' }),
      packagedSet({ name: 'member_default', _packageId: 'com.objectstack.plugin-security', _provenance: 'package' }),
    ];
    const gate = lockGate(makeQl(sets));
    const [app, platform] = await Promise.all(sets.map(({ name }) =>
      gate({ type: 'permission', name, body: {} }).then(() => null, (e: any) => e)));
    for (const [refusal, name] of [[app, 'crm_sales'], [platform, 'member_default']] as const) {
      expect(refusal).toBeInstanceOf(PackagedPermissionSetLockedError);
      expect({ code: refusal.code, status: refusal.status }).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
      expect(refusal.message).toContain(`Permission set '${name}'`);
      expect(refusal.message).toContain('Adjust it in Setup (PUT /api/v1/security/permission-sets/:name/adjustment; not a platform set), or clone it');
    }
    expect(app.userMessage).toBe(platform.userMessage);
    expect(app.userMessage).toContain('If an app provides it');
    expect(app.userMessage).toContain('a platform permission set can\'t be adjusted');
  });

  it('[#43562] the diagnostic arrives whole at the REST door: under 500 characters', () => {
    // A 60-character package id and an 88-character name, the bound every sealed sentence is held to.
    const { message } = new PackagedPermissionSetLockedError(`crm_${'x'.repeat(84)}`, `com.example.${'x'.repeat(48)}`, 'update');
    expect(message.length).toBeLessThan(500);
  });

  it('the diagnostic names the same control', () => {
    const [locked] = refusals('en');
    expect(locked.message).toContain('the "Save as new" action on the permission set, or POST /api/v1/security/permission-sets/:name/clone)');
    expect(locked.message).not.toContain('"Clone" action');
  });
});
