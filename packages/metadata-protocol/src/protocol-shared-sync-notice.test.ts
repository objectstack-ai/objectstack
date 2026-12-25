// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0153 D3] The notices of two pull jobs that write the same records: which
// change says which one, about which job, and what an unchanged save says
// (nothing). The registry is a small real map of items, so each case is the
// state before a write and the state after it; the doors that call it are
// driven over HTTP in packages/qa/dogfood/test/shared-sync-target-notice.dogfood.test.ts.

import { describe, expect, it, vi } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { captureSharedSyncs } from './protocol-shared-sync-notice.js';
import { SHARED_SYNC_USER_TEXT, sharedSyncJobList } from './protocol-shared-sync-notice.user-text.js';

type Item = Record<string, unknown> & { name: string };

const job = (pkg: string | undefined, more: Record<string, unknown> = {}): Item => ({
  name: 'pull_orders', label: 'Pull orders', pull: { mapping: 'orders' }, ...(pkg ? { _packageId: pkg } : {}), ...more,
});
const mapping = (pkg: string | undefined, more: Record<string, unknown> = {}): Item => ({
  name: 'orders', targetObject: 'erp_order', upsertKey: ['external_id'],
  connectorSource: { connector: 'erp', action: 'request', input: { path: '/orders' } }, ...(pkg ? { _packageId: pkg } : {}), ...more,
});

const [A, B] = ['com.acme.erp', 'com.acme.erp_copy'] as const;

/** An engine that serves `jobs` and `mappings`, each mapping resolved as the job's own package's. */
function engineOf(jobs: Item[], mappings: Item[]) {
  const state = { jobs, mappings, connectors: [] as Item[], objects: new Map<string, unknown>([['erp_order', { name: 'erp_order', label: 'Order' }]]) };
  const names: Record<string, string> = { [A]: 'ERP', [B]: 'ERP copy' };
  return {
    state,
    registry: {
      listItems: (type: string) => (type === 'job' ? state.jobs : state.mappings),
      resolveItem: (type: string, name: string, pkg?: string | null) =>
        (type === 'connector' ? state.connectors : state.mappings).find((item) => item.name === name && item._packageId === (pkg ?? undefined)),
      getObject: (name: string) => state.objects.get(name),
      getPackage: (id: string) => (names[id] ? { manifest: { name: names[id] } } : undefined),
    },
  };
}

/** What a write of `type` that makes `change` says. */
function said(before: { jobs: Item[]; mappings: Item[] }, type: string, change: (state: ReturnType<typeof engineOf>['state']) => void, locales = ['en']) {
  const engine = engineOf(before.jobs, before.mappings);
  const capture = captureSharedSyncs(engine, type);
  change(engine.state);
  return capture.notices(locales).map(({ issue, job: name, jobPackage }) => ({ rule: issue.rule, name, jobPackage, issue }));
}
const rules = (notices: ReturnType<typeof said>) => notices.map(({ rule, jobPackage }) => [rule, jobPackage]);
const both = [mapping(A), mapping(B)];

describe('a job that starts to share its records', () => {
  it('is told which other job writes them, by label and package', () => {
    const notices = said({ jobs: [job(A), job(B, { enabled: false })], mappings: both }, 'job', (s) => { s.jobs = [job(A), job(B)]; });
    expect(rules(notices)).toEqual([['sync-records-shared', B]]);
    expect(notices[0]!.issue).toMatchObject({ severity: 'info', where: 'job "pull_orders"' });
    expect(notices[0]!.issue.message).toContain("'pull_orders' (com.acme.erp)");
    expect(notices[0]!.issue.userMessage).toBe(
      '"Pull orders" and "Pull orders" (ERP) now write the same records in "Order". Nothing is duplicated while they run. '
      + 'If you later switch one off or remove its records, records still in use can be left out of date or go missing.',
    );
  });

  it('is told so in the request\'s language', () => {
    const [notice] = said({ jobs: [job(A)], mappings: both }, 'job', (s) => { s.jobs = [job(A), job(B)]; }, ['zh-CN', 'en']);
    expect(notice!.issue.userMessage).toContain('“Pull orders”和“Pull orders”（ERP）现在会写入“Order”中的同一批记录');
  });

  it('is told a save that points its mapping at the object, and about one the environment holds', () => {
    expect(rules(said(
      { jobs: [job(A), job(undefined)], mappings: [mapping(A), mapping(undefined, { targetObject: 'other' })] }, 'mapping',
      (s) => { s.mappings = [mapping(A), mapping(undefined)]; },
    ))).toEqual([['sync-records-shared', undefined]]);
  });

  it('is told a pair that goes live in one publish once', () => {
    expect(rules(said({ jobs: [], mappings: both }, 'job', (s) => { s.jobs = [job(A), job(B)]; }))).toEqual([['sync-records-shared', A]]);
  });

  it('is told of an overwrite where the sources differ, also when only the source changed', () => {
    const elsewhere = mapping(B, { connectorSource: { connector: 'erp_2', action: 'request', input: { path: '/orders' } } });
    const switchedOn = said({ jobs: [job(A)], mappings: [mapping(A), elsewhere] }, 'job', (s) => { s.jobs = [job(A), job(B)]; });
    expect(rules(switchedOn)).toEqual([['sync-records-overwritten', B]]);
    expect(switchedOn[0]!.issue.severity).toBe('warning');
    expect(rules(said({ jobs: [job(A), job(B)], mappings: both }, 'mapping', (s) => { s.mappings = [mapping(A), elsewhere]; })))
      .toEqual([['sync-records-overwritten', B]]);
    // The way back needs no word: the two read one source again.
    expect(said({ jobs: [job(A), job(B)], mappings: [mapping(A), elsewhere] }, 'mapping', (s) => { s.mappings = both; })).toEqual([]);
  });

  it('compares how each package\'s connector is set up: a copied connector is no overwrite, one pointed elsewhere is', () => {
    const told = (copied: string) => {
      const engine = engineOf([job(A)], both);
      engine.state.connectors = [[A, 'https://erp.test'], [B, copied]].map(([pkg, baseUrl]) => ({ name: 'erp', provider: 'rest', providerConfig: { baseUrl }, _packageId: pkg }));
      const capture = captureSharedSyncs(engine, 'job');
      engine.state.jobs = [job(A), job(B)];
      return capture.notices(['en']).map(({ issue }) => issue.rule);
    };
    expect(told('https://erp.test')).toEqual(['sync-records-shared']);
    expect(told('https://test.erp.test')).toEqual(['sync-records-overwritten']);
  });

  it('says nothing of a job whose connector its mapping may not reach: that pull is refused and writes nothing', () => {
    const engine = engineOf([job(A)], both);
    const { resolveItem } = engine.registry;
    engine.registry.resolveItem = (type, name, pkg) => {
      if (type === 'connector' && pkg === B) throw new Error('held outside the declared dependency closure');
      return resolveItem(type, name, pkg);
    };
    const capture = captureSharedSyncs(engine, 'job');
    engine.state.jobs = [job(A), job(B)];
    expect(capture.notices(['en'])).toEqual([]);
  });
});

describe('a job that stops writing records another job still writes', () => {
  const live = { jobs: [job(A), job(B)], mappings: both };
  it.each<[string, string, (s: ReturnType<typeof engineOf>['state']) => void]>([
    ['switched off', 'job', (s) => { s.jobs = [job(A), job(B, { enabled: false })]; }],
    ['deleted', 'job', (s) => { s.jobs = [job(A)]; }],
    ['pointed at another object', 'mapping', (s) => { s.mappings = [mapping(A), mapping(B, { targetObject: 'other' })]; }],
    ['uninstalled with its package', 'package', (s) => { s.jobs = [job(A)]; s.mappings = [mapping(A)]; }],
  ])('%s', (_what, type, change) => {
    const notices = said(live, type, change);
    expect(rules(notices)).toEqual([['sync-records-left-shared', B]]);
    expect(notices[0]!.issue.userMessage).toBe(
      '"Pull orders" no longer writes to "Order". Still writing to it: "Pull orders" (ERP). The records stay. '
      + 'Those "Pull orders" wrote last can keep an old value, or stay after they were deleted in the source.',
    );
  });

  it('says nothing when a second job still pulls the mapping, when both stop, or when the object goes too', () => {
    const second = job(B, { name: 'pull_orders_nightly' });
    expect(said({ jobs: [job(A), job(B), second], mappings: both }, 'job', (s) => { s.jobs = [job(A), second]; })).toEqual([]);
    expect(said(live, 'job', (s) => { s.jobs = []; })).toEqual([]);
    expect(said(live, 'package', (s) => { s.jobs = [job(A)]; s.objects.clear(); })).toEqual([]);
  });
});

describe('a write that changes nothing the jobs share', () => {
  it('says nothing', () => {
    const live = { jobs: [job(A), job(B)], mappings: both };
    expect(said(live, 'job', (s) => { s.jobs = [job(A), job(B, { label: 'Renamed', schedule: { type: 'cron', expression: '0 1 * * *' } })]; })).toEqual([]);
    expect(said({ jobs: [job(A)], mappings: [mapping(A)] }, 'job', (s) => { s.jobs = [job(A), job(A, { name: 'nightly' })]; })).toEqual([]);
    expect(said(live, 'flow', (s) => { s.jobs = [job(A)]; })).toEqual([]);
  });

  it('says nothing over a registry that cannot be read, and does not fail the write', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(captureSharedSyncs({}, 'job').notices(['en'])).toEqual([]);
    const engine = engineOf([job(A)], both);
    const capture = captureSharedSyncs(engine, 'job');
    engine.registry.listItems = () => { throw new Error('gone'); };
    expect(capture.notices(['en'])).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('the sentences', () => {
  it('have every platform locale, each naming the job, the object and the others', () => {
    for (const entry of Object.values(SHARED_SYNC_USER_TEXT)) {
      for (const locale of PLATFORM_LOCALE_TAGS) {
        const text = entry[locale]!({ job: 'JOB', object: 'OBJ', others: 'OTHERS' });
        for (const part of ['JOB', 'OBJ', 'OTHERS']) expect(text, locale).toContain(part);
      }
    }
  });

  it('list the others as each language writes a list', () => {
    const jobs = [{ label: 'a', holder: 'P' }, { label: 'b' }];
    expect(sharedSyncJobList(jobs, 'en')).toBe('"a" (P), "b"');
    expect(sharedSyncJobList(jobs, 'zh-Hans')).toBe('“a”（P）、“b”');
  });
});
