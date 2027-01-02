// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0150 D3/D4, #44363] `GET /meta/:type/:name/audit?package=` on a booted
// showcase, with the audit rows the real save doors write.
//
// A name two packages hold has two trails under one name. Naming no package is
// refused `409` naming both, and until this door took `?package=` the audit tab
// of either item could not be read at all. Which rows a package's answer holds
// is the history door's rule:
//
//  - the rows of the package named, and of the slot a read naming it serves:
//    a shipped item is customized in its `.custom` pair alone, so the trail
//    Studio opens under the base package holds the pair's rows too;
//  - a row that names no package (written before the column was) is the item's
//    while one holder has the name. With two nothing says whose it is: it is
//    left out, and `omittedWithoutPackage` says how many were.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { AppPlugin } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { bootShowcase } from './showcase-boot.js';

const BOOT_TIMEOUT = 180_000;
const CASE_TIMEOUT = 60_000;
// Base namespaces stay ≤ 13 characters so the `.custom` pair namespace fits the
// 20-character manifest limit (ADR-0146 D3).
const ALPHA = 'com.qa.ap44363.alpha';
const BETA = 'com.qa.ap44363.beta';
const ALPHA_PAIR = `${ALPHA}.custom`;
const BETA_PAIR = `${BETA}.custom`;
const SYS = { isSystem: true };

const dashboardBody = (name: string, label: string) => ({
  name, label,
  widgets: [{ id: 'kpi', type: 'metric', title: 'Total Tasks', dataset: 'showcase_task_metrics', values: ['task_count'] }],
});
const appBody = (name: string, label: string) => ({
  name, label,
  navigation: [
    { id: 'nav_grp', type: 'group', label, children: [{ id: 'nav_work', type: 'page', pageName: 'showcase_my_work', label: 'Work' }] },
  ],
});
const bookBody = (name: string, label: string) => ({
  name, label, groups: [{ key: 'start', label: 'Getting Started', order: 1, pages: ['...'] }],
});

/** The three types gated per caller (`RestServer.gatesPerCaller`) a package addresses: the door reads the item first. */
const TYPES: ReadonlyArray<{ type: string; name: string; body: (n: string, l: string) => Record<string, unknown> }> = [
  { type: 'dashboard', name: 'qa_ap44363_dashboard', body: dashboardBody },
  { type: 'app', name: 'qa_ap44363_app', body: appBody },
  { type: 'book', name: 'qa_ap44363_book', body: bookBody },
];

/** Shipped by alpha alone; customized in alpha's pair. */
const SHIPPED = 'qa_ap44363_shipped';
/** Shipped by alpha alone; the environment's row and beta's own item beside it. */
const SHIPPED_BESIDE = 'qa_ap44363_shipped_beside';
/** Shipped by alpha alone; customized in alpha's pair, as a draft first, then restored. */
const SHIPPED_DRAFT = 'qa_ap44363_shipped_draft';
/** Shipped by both packages, saved by nobody. */
const SHIPPED_BOTH = 'qa_ap44363_shipped_both';
/** Alpha's pair alone holds it, as its own item. */
const SOLO = 'qa_ap44363_solo';

/** Shipped by gamma and, as code, by the package whose id is gamma's pair id. */
const SHIPPED_PAIR = 'qa_ap44363_shipped_pair';
const GAMMA = 'com.qa.ap44363.gamma';
const GAMMA_PAIR = `${GAMMA}.custom`;

const gammaPackage = (id: string, namespace: string) => defineStack({
  manifest: { id, namespace, name: namespace, version: '1.0.0', type: 'app' },
  dashboards: [dashboardBody(SHIPPED_PAIR, `Shipped by ${id}`)],
} as never);

function holderPackage(p: 'alpha' | 'beta') {
  return defineStack({
    manifest: {
      id: `com.qa.ap44363.${p}`, namespace: `ap63${p}`, name: `qa_ap44363_${p}`, version: '1.0.0', type: 'app',
      // The dashboard saved below reads a dataset of the showcase (#48246).
      dependencies: { 'com.example.showcase': '^0.1.0' },
    },
    dashboards: [
      dashboardBody(SHIPPED_BOTH, `Shipped by ${p}`),
      ...(p === 'alpha' ? [dashboardBody(SHIPPED, 'Shipped'), dashboardBody(SHIPPED_BESIDE, 'Shipped'), dashboardBody(SHIPPED_DRAFT, 'Shipped')] : []),
    ],
  } as never);
}

describe('GET /meta/:type/:name/audit?package= (ADR-0150 D3/D4, #44363)', () => {
  let stack: VerifyStack;
  let admin: string;
  let ql: any;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const codeOf = (json: any) => (json?.error && typeof json.error === 'object' ? json.error.code : undefined) ?? json?.code;
  const candidatesOf = (json: any) =>
    (json?.details?.candidates ?? []).map((c: any) => c.packageId ?? c.kind).sort();
  const save = (type: string, name: string, pkg: string | undefined, body: Record<string, unknown>) =>
    call('PUT', `/meta/${type}/${name}${pkg ? `?package=${pkg}` : ''}`, body);
  const saved = async (type: string, name: string, pkg: string, body: Record<string, unknown>) => {
    const res = await save(type, name, pkg, body);
    expect(res.status, `save ${type}/${name} ${pkg}: ${JSON.stringify(res.json)}`).toBe(200);
  };
  const audit = async (type: string, name: string, query = '') => {
    const res = await call('GET', `/meta/${type}/${name}/audit${query}`);
    return { ...res, ids: (res.json?.events ?? []).map((e: any) => String(e.id)) as string[] };
  };
  /** Every stored audit row of the name, read past the door. */
  const rowsOf = async (type: string, name: string): Promise<any[]> =>
    ql.find('sys_metadata_audit', { where: { type, name }, orderBy: [{ field: 'occurred_at', order: 'desc' }], context: SYS });
  const idsOf = (rows: any[], packages: Array<string | null>) =>
    rows.filter((r) => packages.includes(r.package_id ?? null)).map((r) => String(r.id));
  /** A row as the audit writer wrote it before the package column was. */
  const insertRowWithoutPackage = (type: string, name: string, id: string) => ql.insert('sys_metadata_audit', {
    id, occurred_at: '2026-01-01T00:00:00.000Z', actor: 'system', source: 'protocol.saveMetaItem',
    type, name, operation: 'save', outcome: 'allowed', code: 'ok', lock_state: 'none', lock_overridden: false,
  }, { context: SYS });

  beforeAll(async () => {
    stack = await bootShowcase({
      extraPlugins: [new AppPlugin(holderPackage('alpha') as never), new AppPlugin(holderPackage('beta') as never),
        new AppPlugin(gammaPackage(GAMMA, 'ap63gamma') as never), new AppPlugin(gammaPackage(GAMMA_PAIR, 'ap63gamma_custom') as never)],
    });
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const base of [ALPHA, BETA]) {
      expect([200, 201]).toContain((await call('POST', `/packages/${base}/ensure-customization`)).status);
    }
    for (const { type, name, body } of TYPES) {
      await saved(type, name, ALPHA_PAIR, body(name, 'alpha r1'));
      await saved(type, name, BETA_PAIR, body(name, 'beta r1'));
      await saved(type, name, ALPHA_PAIR, body(name, 'alpha r2'));
      await insertRowWithoutPackage(type, name, `ap44363_old_${type}`);
    }
    // Refused for naming the read-only base, then customized where the refusal says.
    expect((await save('dashboard', SHIPPED, ALPHA, dashboardBody(SHIPPED, 'refused'))).status).toBe(403);
    for (const label of ['customized r1', 'customized r2']) {
      await saved('dashboard', SHIPPED, ALPHA_PAIR, {
        ...dashboardBody(SHIPPED, label), overrides: { package: ALPHA, basedOn: '1.0.0' },
      });
    }
    await insertRowWithoutPackage('dashboard', SHIPPED, 'ap44363_old_shipped');
    await saved('dashboard', SOLO, ALPHA_PAIR, dashboardBody(SOLO, 'solo'));
    await insertRowWithoutPackage('dashboard', SOLO, 'ap44363_old_solo');
    await insertRowWithoutPackage('dashboard', SHIPPED_BOTH, 'ap44363_old_shipped_both');
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  for (const { type, name } of TYPES) {
    describe(`a ${type} two packages hold`, () => {
      it('naming no package is refused 409 naming both holders (nothing picks one)', async () => {
        const res = await audit(type, name);
        expect(res.status, JSON.stringify(res.json)).toBe(409);
        expect(codeOf(res.json)).toBe('RESOURCE_CONFLICT');
        expect(candidatesOf(res.json)).toEqual([ALPHA_PAIR, BETA_PAIR]);
      }, CASE_TIMEOUT);

      it('?package= answers that holder\'s rows alone, and says the row that names no package was left out', async () => {
        const rows = await rowsOf(type, name);
        for (const [pair, count] of [[ALPHA_PAIR, 2], [BETA_PAIR, 1]] as const) {
          const res = await audit(type, name, `?package=${pair}`);
          expect(res.status, JSON.stringify(res.json)).toBe(200);
          expect(res.ids, pair).toEqual(idsOf(rows, [pair]));
          expect(res.ids, pair).toHaveLength(count);
          expect(res.json.omittedWithoutPackage, pair).toBe(1);
        }
      }, CASE_TIMEOUT);

      it('`limit` counts the named package\'s rows, not the name\'s', async () => {
        // Beta's one row is older than alpha's second: cut before the filter, the page would be empty.
        const res = await audit(type, name, `?package=${BETA_PAIR}&limit=1`);
        expect(res.ids).toEqual(idsOf(await rowsOf(type, name), [BETA_PAIR]));
        expect(res.ids).toHaveLength(1);
      }, CASE_TIMEOUT);
    });
  }

  it('a shipped dashboard opened under its base answers the refused save and the customizations saved in its pair', async () => {
    const rows = await rowsOf('dashboard', SHIPPED);
    expect(rows.map((r) => r.package_id ?? null)).toEqual([ALPHA_PAIR, ALPHA_PAIR, ALPHA, null]);
    const base = await audit('dashboard', SHIPPED, `?package=${ALPHA}`);
    expect(base.status, JSON.stringify(base.json)).toBe(200);
    // One holder has the name: the row that names no package is its own.
    expect(base.ids).toEqual(rows.map((r) => String(r.id)));
    expect(base.json.omittedWithoutPackage).toBe(0);
    // One item, opened under either id.
    expect((await audit('dashboard', SHIPPED, `?package=${ALPHA_PAIR}`)).json).toEqual(base.json);
  }, CASE_TIMEOUT);

  it('a customization that is only a draft, and one restored, is still the shipped item\'s trail under either id', async () => {
    const name = SHIPPED_DRAFT;
    const body = (label: string) => ({ ...dashboardBody(name, label), overrides: { package: ALPHA, basedOn: '1.0.0' } });
    await insertRowWithoutPackage('dashboard', name, 'ap44363_old_shipped_draft');
    const expectOneTrail = async (stored: Array<string | null>, omitted: string[] = []) => {
      const rows = await rowsOf('dashboard', name);
      expect(rows.map((r) => r.package_id ?? null)).toEqual(stored);
      for (const id of [ALPHA, ALPHA_PAIR]) {
        const res = await audit('dashboard', name, `?package=${id}`);
        expect(res.status, `${id}: ${JSON.stringify(res.json)}`).toBe(200);
        expect(res.ids, id).toEqual(rows.map((r) => String(r.id)).filter((row) => !omitted.includes(row)));
        expect(res.json.omittedWithoutPackage, id).toBe(omitted.filter((row) => row.startsWith('ap44363_old')).length);
      }
    };
    const publishedRows = async () => ql.find('sys_metadata', { where: { type: 'dashboard', name, state: 'active' }, context: SYS });
    const draft = await call('PUT', `/meta/dashboard/${name}?package=${ALPHA_PAIR}&mode=draft`, body('draft'));
    expect(draft.status, JSON.stringify(draft.json)).toBe(200);
    expect(await publishedRows()).toEqual([]);
    await expectOneTrail([ALPHA_PAIR, null]);

    await saved('dashboard', name, ALPHA_PAIR, body('published'));
    await expectOneTrail([ALPHA_PAIR, ALPHA_PAIR, null]);

    const restored = await call('DELETE', `/meta/dashboard/${name}?package=${ALPHA_PAIR}`);
    expect(restored.status, JSON.stringify(restored.json)).toBe(200);
    expect(await publishedRows()).toEqual([]);
    await expectOneTrail([ALPHA_PAIR, ALPHA_PAIR, ALPHA_PAIR, null]);

    // A second holder: alpha's trail stays one, and the row that names no package is nobody's.
    await saved('dashboard', name, BETA_PAIR, dashboardBody(name, 'beta own'));
    const beta = (await rowsOf('dashboard', name)).find((r) => r.package_id === BETA_PAIR);
    await expectOneTrail([BETA_PAIR, ALPHA_PAIR, ALPHA_PAIR, ALPHA_PAIR, null], [String(beta.id), 'ap44363_old_shipped_draft']);
  }, CASE_TIMEOUT);

  it('a dashboard two packages ship in code, saved by nobody, gives the row that names no package to neither', async () => {
    for (const base of [ALPHA, BETA]) {
      const res = await audit('dashboard', SHIPPED_BOTH, `?package=${base}`);
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.json, base).toEqual({ events: [], omittedWithoutPackage: 1 });
    }
  }, CASE_TIMEOUT);

  it('a pair that ships the name itself is a second holder, not its base\'s customization', async () => {
    for (const [id, row] of [[GAMMA, 'ap44363_gamma'], [GAMMA_PAIR, 'ap44363_gamma_pair']] as const) {
      await insertRowWithoutPackage('dashboard', SHIPPED_PAIR, row);
      await ql.update('sys_metadata_audit', { id: row, package_id: id }, { context: SYS });
    }
    await insertRowWithoutPackage('dashboard', SHIPPED_PAIR, 'ap44363_old_gamma');
    for (const [id, row] of [[GAMMA, 'ap44363_gamma'], [GAMMA_PAIR, 'ap44363_gamma_pair']] as const) {
      const res = await audit('dashboard', SHIPPED_PAIR, `?package=${id}`);
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.ids, id).toEqual([row]);
      expect(res.json.omittedWithoutPackage, id).toBe(1);
    }
  }, CASE_TIMEOUT);

  it('a one-holder name is unchanged without `?package=`, and answers the same rows under it', async () => {
    const rows = await rowsOf('dashboard', SOLO);
    expect(rows).toHaveLength(2);
    const bare = await audit('dashboard', SOLO);
    expect(bare.ids).toEqual(rows.map((r) => String(r.id)));
    expect(Object.keys(bare.json)).toEqual(['events']);
    const named = await audit('dashboard', SOLO, `?package=${ALPHA_PAIR}`);
    expect(named.json).toEqual({ events: bare.json.events, omittedWithoutPackage: 0 });
  }, CASE_TIMEOUT);

  it('refuses a package that does not hold the name 409, a type not addressed by package 400, a repeated parameter 400', async () => {
    for (const pkg of [BETA, 'com.qa.ap44363.gone']) {
      const unheld = await audit('dashboard', SOLO, `?package=${pkg}`);
      expect(unheld.status, JSON.stringify(unheld.json)).toBe(409);
      expect(candidatesOf(unheld.json), pkg).toEqual([ALPHA_PAIR]);
    }
    const object = await audit('object', 'showcase_account', `?package=${ALPHA}`);
    expect(object.status, JSON.stringify(object.json)).toBe(400);
    expect(codeOf(object.json)).toBe('VALIDATION_ERROR');
    const repeated = await audit('dashboard', SOLO, `?package=${ALPHA_PAIR}&package=${BETA_PAIR}`);
    expect(repeated.status, JSON.stringify(repeated.json)).toBe(400);
    expect(codeOf(repeated.json)).toBe('VALIDATION_ERROR');
  }, CASE_TIMEOUT);

  it('an item that so far has only a draft has its package as its holder; a second package\'s draft makes two', async () => {
    const name = 'qa_ap44363_draft';
    const draft = (pair: string) => call('PUT', `/meta/dashboard/${name}?package=${pair}&mode=draft`, dashboardBody(name, `draft ${pair}`));
    const first = await draft(ALPHA_PAIR);
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    await insertRowWithoutPackage('dashboard', name, 'ap44363_old_draft');
    const alone = await audit('dashboard', name, `?package=${ALPHA_PAIR}`);
    expect(alone.ids).toEqual((await rowsOf('dashboard', name)).map((r) => String(r.id)));
    expect(alone.ids).toHaveLength(2);
    expect(alone.json.omittedWithoutPackage).toBe(0);

    expect((await draft(BETA_PAIR)).status).toBe(200);
    for (const pair of [ALPHA_PAIR, BETA_PAIR]) {
      const res = await audit('dashboard', name, `?package=${pair}`);
      expect(res.ids, pair).toEqual(idsOf(await rowsOf('dashboard', name), [pair]));
      expect(res.json.omittedWithoutPackage, pair).toBe(1);
    }

    // Alpha's published, beta's still a draft: Studio opens both tabs, and both answer.
    await saved('dashboard', name, ALPHA_PAIR, dashboardBody(name, 'published'));
    for (const [pair, count] of [[ALPHA_PAIR, 2], [BETA_PAIR, 1]] as const) {
      const res = await audit('dashboard', name, `?package=${pair}`);
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.ids, pair).toEqual(idsOf(await rowsOf('dashboard', name), [pair]));
      expect(res.ids, pair).toHaveLength(count);
      expect(res.json.omittedWithoutPackage, pair).toBe(1);
    }
  }, CASE_TIMEOUT);

  it('the package-less row a shipper\'s read serves beside another holder keeps its own rows', async () => {
    // Stored before the write naming no package was closed: alpha's customization, in the environment's row.
    const name = SHIPPED_BESIDE;
    await ql.insert('sys_metadata', {
      type: 'dashboard', name, state: 'active', version: 1, metadata: JSON.stringify(dashboardBody(name, 'environment')),
    }, { context: SYS });
    await insertRowWithoutPackage('dashboard', name, 'ap44363_mark');
    await ql.update('sys_metadata_audit', { id: 'ap44363_mark', package_id: 'sys_metadata' }, { context: SYS });
    await insertRowWithoutPackage('dashboard', name, 'ap44363_old_beside');
    await saved('dashboard', name, BETA_PAIR, dashboardBody(name, 'beta own'));
    const alpha = await audit('dashboard', name, `?package=${ALPHA}`);
    expect(alpha.status, JSON.stringify(alpha.json)).toBe(200);
    expect(alpha.ids).toEqual(['ap44363_mark']);
    expect(alpha.json.omittedWithoutPackage).toBe(1);
    const beta = await audit('dashboard', name, `?package=${BETA_PAIR}`);
    expect(beta.json.events).toHaveLength(1);
    expect(beta.json.omittedWithoutPackage).toBe(2);
  }, CASE_TIMEOUT);

  it('after the last holder is gone, a package answers its own rows and the row that names none is given to nobody', async () => {
    const name = 'qa_ap44363_deleted';
    await saved('dashboard', name, ALPHA_PAIR, dashboardBody(name, 'to delete'));
    await insertRowWithoutPackage('dashboard', name, 'ap44363_old_deleted');
    expect((await call('DELETE', `/meta/dashboard/${name}?package=${ALPHA_PAIR}`)).status).toBe(200);
    const own = await audit('dashboard', name, `?package=${ALPHA_PAIR}`);
    expect(own.json.events.map((e: any) => e.operation)).toEqual(['delete', 'save']);
    expect(own.json.omittedWithoutPackage).toBe(1);
    const other = await audit('dashboard', name, `?package=${BETA_PAIR}`);
    expect(other.json).toEqual({ events: [], omittedWithoutPackage: 1 });
  }, CASE_TIMEOUT);
});
