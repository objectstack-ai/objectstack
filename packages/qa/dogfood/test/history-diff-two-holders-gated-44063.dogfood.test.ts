// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0150 D3/D4, #44063] The `/meta` history and diff doors of a DASHBOARD,
// APP or BOOK name two packages hold, on a booted showcase.
//
// These three types are gated per caller (`RestServer.gatesPerCaller`), so
// before serving their history or diff the doors read the item's CURRENT
// document, through `fetchCurrentMetaDocument`, to judge the caller against it.
// That read asked for the document by TYPE and NAME alone: when two packages
// hold the name, it answered `409 RESOURCE_CONFLICT` (ambiguous — name the
// package) — BEFORE the versions read, which does take `?package=`, was
// reached — even when `?package=` WAS named. Measured on the unfixed build,
// `history?package=A` and `diff?package=A` of a two-holder dashboard, app or
// book answered 409. The twin pins (`history-diff-two-holders-33308`,
// `history-rollback-two-holders`) exercise a FLOW, which is not gated per
// caller, so that current-document read never ran and the defect was invisible
// to them.
//
// Now the `?package=` holder is threaded to that first read as it already is to
// the versions read, so:
//
//  - naming no package, the two-holder name is refused `409 RESOURCE_CONFLICT`
//    naming each holder, at both doors — unchanged;
//  - `?package=` lists / compares that holder's versions alone: two saved into
//    each pair, so `history?package=A` is A's two and B's two are disjoint, and
//    `diff?package=A` compares A's own v1 against v2.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { AppPlugin } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { bootShowcase } from './showcase-boot.js';

const BOOT_TIMEOUT = 180_000;
const CASE_TIMEOUT = 60_000;
// Base namespaces stay ≤ 13 characters so the `.custom` pair namespace fits the
// 20-character manifest limit (ADR-0146 D3) — `ensure-customization` refuses a
// longer base.
const ALPHA = 'com.qa.hd44063.alpha';
const BETA = 'com.qa.hd44063.beta';
const ALPHA_PAIR = `${ALPHA}.custom`;
const BETA_PAIR = `${BETA}.custom`;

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

/** The three gated-per-caller, package-addressed history types #44063 names. */
const TYPES: ReadonlyArray<{ type: string; name: string; body: (n: string, l: string) => Record<string, unknown> }> = [
  { type: 'dashboard', name: 'qa_hd44063_dashboard', body: dashboardBody },
  { type: 'app', name: 'qa_hd44063_app', body: appBody },
  { type: 'book', name: 'qa_hd44063_book', body: bookBody },
];

function holderPackage(p: 'alpha' | 'beta') {
  return defineStack({
    manifest: {
      id: `com.qa.hd44063.${p}`, namespace: `hd63${p}`, name: `qa_hd44063_${p}`, version: '1.0.0', type: 'app',
      // The dashboard saved below reads a dataset of the showcase (#48246).
      dependencies: { 'com.example.showcase': '^0.1.0' },
    },
  } as never);
}

describe('the /meta history and diff doors of a dashboard, app or book two packages hold (ADR-0150 D3/D4, #44063)', () => {
  let stack: VerifyStack;
  let admin: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const codeOf = (json: any) => (json?.error && typeof json.error === 'object' ? json.error.code : undefined) ?? json?.code;
  const versions = (json: any): number[] => (json?.events ?? []).map((e: any) => e.version);
  const candidatesOf = (json: any) =>
    (json?.details?.candidates ?? []).map((c: any) => c.packageId ?? c.kind).sort();
  const diffLabel = (json: any) => (json?.changed ?? []).find((e: any) => e.path === 'label');
  const save = async (type: string, name: string, pkg: string, body: Record<string, unknown>) => {
    const res = await call('PUT', `/meta/${type}/${name}?package=${pkg}`, body);
    expect(res.status, `save ${type} ${pkg}: ${JSON.stringify(res.json)}`).toBe(200);
  };
  const historyVersions = async (type: string, name: string, pkg: string) =>
    versions((await call('GET', `/meta/${type}/${name}/history?package=${pkg}`)).json);

  /** The two versions each holder's saves wrote, read back from the history door. */
  const saved: Record<string, Record<string, number[]>> = {};

  beforeAll(async () => {
    stack = await bootShowcase({
      extraPlugins: [new AppPlugin(holderPackage('alpha') as never), new AppPlugin(holderPackage('beta') as never)],
    });
    admin = await stack.signIn();
    for (const base of [ALPHA, BETA]) {
      expect([200, 201]).toContain((await call('POST', `/packages/${base}/ensure-customization`)).status);
    }
    for (const { type, name, body } of TYPES) {
      for (const pair of [ALPHA_PAIR, BETA_PAIR]) {
        await save(type, name, pair, body(name, `${pair} r1`));
        await save(type, name, pair, body(name, `${pair} r2`));
      }
      saved[type] = {
        [ALPHA_PAIR]: await historyVersions(type, name, ALPHA_PAIR),
        [BETA_PAIR]: await historyVersions(type, name, BETA_PAIR),
      };
    }
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  for (const { type, name } of TYPES) {
    describe(`a ${type} two packages hold, each with two versions`, () => {
      it('the bare history and diff are refused 409 naming both holders (no package still picks nobody)', async () => {
        for (const door of ['history', 'diff']) {
          const res = await call('GET', `/meta/${type}/${name}/${door}`);
          expect(res.status, `${door}: ${JSON.stringify(res.json)}`).toBe(409);
          expect(codeOf(res.json), door).toBe('RESOURCE_CONFLICT');
          expect(candidatesOf(res.json), door).toEqual([ALPHA_PAIR, BETA_PAIR].sort());
        }
      }, CASE_TIMEOUT);

      it('history?package= lists that holder\'s two versions only, disjoint from the other\'s', async () => {
        const alpha = await historyVersions(type, name, ALPHA_PAIR);
        const beta = await historyVersions(type, name, BETA_PAIR);
        expect(alpha, 'alpha').toEqual(saved[type]![ALPHA_PAIR]);
        expect(beta, 'beta').toEqual(saved[type]![BETA_PAIR]);
        expect(alpha).toHaveLength(2);
        expect(beta).toHaveLength(2);
        expect(alpha.some((v) => beta.includes(v)), 'disjoint').toBe(false);
      }, CASE_TIMEOUT);

      it('diff?package= compares that holder\'s own versions alone, each holder its own', async () => {
        for (const pair of [ALPHA_PAIR, BETA_PAIR]) {
          const own = saved[type]![pair]!;
          const res = await call('GET', `/meta/${type}/${name}/diff?package=${pair}`);
          expect(res.status, `${pair}: ${JSON.stringify(res.json)}`).toBe(200);
          expect([res.json.fromVersion, res.json.toVersion], pair).toEqual(own);
          expect(diffLabel(res.json), pair).toEqual({ path: 'label', from: `${pair} r1`, to: `${pair} r2` });
        }
      }, CASE_TIMEOUT);
    });
  }
});
