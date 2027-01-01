// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23027] The conversion reaches every package body of an option-B artifact.
 *
 * A multi-package artifact (ADR-0130 D4, option B) carries its collections in
 * `packages[i].manifest`, not in the definition's own collections. The strict
 * parse gates each body — `ObjectStackDefinitionSchema` and the entry gate
 * `resolveArtifactPackageOrder` applies (`ArtifactPackageSchema`) alike — so a
 * retired key inside a body refused the boot when the conversion walked only
 * the definition's top level. Measured at `os dev -a dist/objectstack.json
 * --fresh`: "`packages[1]` is not a package entry (ADR-0130 D4):
 * manifest.dashboards.0.refreshInterval: `dashboard.refreshInterval` was renamed".
 *
 * The fixture is the shape `os build` writes for a two-package project,
 * measured on `examples/app-multi-package`: the artifact's own `manifest` is
 * its LAST package's manifest, and every collection sits in a body that also
 * carries that package's manifest fields (its own `engines` included).
 *
 * The window's version boundaries are pinned in `artifact-forward-conversion.test.ts`;
 * this file pins the REACH: the same walk, the same entry list and the same
 * window over each body.
 */

import { describe, it, expect } from 'vitest';
import {
  ALL_CONVERSIONS,
  ArtifactPackageSchema,
  ObjectStackDefinitionSchema,
  applyConversions,
  type ConversionNotice,
  type ConversionTodoNotice,
} from '@objectstack/spec';
import { applyArtifactForwardConversions, type ArtifactUnprovenTotal } from './artifact-forward-conversion.js';
import { SUPERSEDED_AT_THIS_DOOR, afterRetiringEntries, derivedRetiringIds } from './artifact-forward-conversion.test-support.js';

const SUBJECT = 'dashboard-refresh-interval-to-refresh-interval-seconds';

/** The door's DEFAULT-FLIP refusals (`DEFAULT_FLIPS_NOT_REPLAYED_HERE`, module-local by design).
 *  `app-hidden-to-unpublished` left the list when #25767 retired it with the ≤16.x kits. */
const DOOR_DEFAULT_FLIPS: readonly string[] = [
  'flow-decision-mode-inclusive-explicit',
  'permission-view-all-fields-beside-record-bypass',
];

const versionTriple = (v: string): [number, number, number] =>
  v.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10)) as [number, number, number];

function compareVersions(a: string, b: string): number {
  const x = versionTriple(a);
  const y = versionTriple(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

/** The first `x.y.z` past `label` and every `retiredAfter`: a floor no window opens for. */
function currentSurfaceFloor(label: string): string {
  const all = [label, ...ALL_CONVERSIONS.flatMap((c) => (c.retiredFromLoadPath === true ? [c.retiredAfter] : []))];
  const sorted = [...all].sort(compareVersions);
  const [major, minor, patch] = versionTriple(sorted[sorted.length - 1]!);
  return `${major}.${minor}.${patch + 1}`;
}

type Body = Record<string, unknown>;
interface OptionB {
  manifest: Body;
  packages: { manifest: Body }[];
  [key: string]: unknown;
}

const CORE = { id: 'com.example.ob.core', namespace: 'ob', name: 'ob_core', version: '1.0.0', type: 'app' };
const ORDERS = {
  id: 'com.example.ob.orders', namespace: 'ob', name: 'ob_orders', version: '2.0.0', type: 'module',
  dependencies: { 'com.example.ob.core': '^1.0.0' },
};
const engines = (range: string | undefined) => (range === undefined ? {} : { engines: { protocol: range } });

/**
 * An option-B artifact: `orders` first and `core` last, as the example lists
 * them, so the artifact's own manifest is `core`'s. Each body carries its
 * package's manifest fields; `bodyRange` overrides what the bodies declare.
 */
function optionB(
  range: string | undefined,
  core: Body,
  orders: Body = {},
  bodyRange: string | undefined = range,
): OptionB {
  return {
    manifest: { ...CORE, ...engines(range) },
    packages: [
      { manifest: { ...ORDERS, ...engines(bodyRange), ...orders } },
      { manifest: { ...CORE, ...engines(bodyRange), ...core } },
    ],
  };
}

/** A dashboard as an artifact built before the rename carries it. */
const legacyDashboard = (name: string, seconds: number) => ({ name, label: 'Overview', widgets: [], refreshInterval: seconds });

const issuePaths = (value: unknown): string[] => {
  const parsed = ObjectStackDefinitionSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.')).sort();
};

/** What `resolveArtifactPackageOrder`'s entry gate answers for each entry (`[]` = admitted). */
const entryGate = (definition: unknown): string[][] =>
  (definition as OptionB).packages.map((entry) => {
    const parsed = ArtifactPackageSchema.safeParse(entry);
    return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.')).sort();
  });

describe('[#23027] the conversion reaches every package body — ADR-0130 D4 option-B artifacts', () => {
  it('premise: unconverted, the definition parse and the package-entry gate both refuse the body at the retired key', () => {
    const def = optionB('^18', { dashboards: [legacyDashboard('ob_overview', 300)] });
    expect(issuePaths(def)).toEqual(['packages.1.manifest.dashboards.0.refreshInterval']);
    expect(entryGate(def)).toEqual([[], ['manifest.dashboards.0.refreshInterval']]);
  });

  // Pin 1: the option-B dashboard boots, served as `refreshIntervalSeconds: 300`.
  // Three windows that open the subject: undeclared, the major-step half
  // (`^18` on a 17.x label), and the label half (`^18` on 18.0.1).
  const OPEN: readonly [string | undefined, string, string][] = [
    [undefined, '17.7.0', 'converted-undeclared'],
    ['^18', '17.7.0', 'converted-major-step'],
    ['^18', '18.0.1', 'converted-forward'],
  ];
  for (const [range, label, verdict] of OPEN) {
    it(`${range ?? 'no declared range'} on a runtime labelled ${label}: the body converts, the notice names the body, and both gates admit it`, () => {
      const def = optionB(range, { dashboards: [legacyDashboard('ob_overview', 300)] });
      const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: label });
      const out = result.definition as OptionB;

      expect(result.verdict).toBe(verdict);
      expect(out.packages[1]!.manifest.dashboards).toEqual([
        { name: 'ob_overview', label: 'Overview', widgets: [], refreshIntervalSeconds: 300 },
      ]);
      expect(result.notices.map((n) => [n.conversionId, n.path, n.from, n.to])).toEqual([
        [SUBJECT, 'packages[1].manifest.dashboards[0].refreshIntervalSeconds', 'refreshInterval', 'refreshIntervalSeconds'],
      ]);
      // The one place the message quotes the path names the body too.
      expect(result.notices[0]!.message).toContain(' at packages[1].manifest.dashboards[0].refreshIntervalSeconds: ');
      expect(issuePaths(out)).toEqual([]);
      expect(entryGate(out)).toEqual([[], []]);
      // Copy-on-write: the untouched body and the artifact's own manifest keep their references.
      expect(out.packages[0]).toBe(def.packages[0]);
      expect(out.manifest).toBe(def.manifest);
      expect(def.packages[1]!.manifest.dashboards).toEqual([legacyDashboard('ob_overview', 300)]);
    });
  }

  // Pin 2: a multi-package `packages[]` is converted per body.
  it('converts each body on its own, by the whole chain — each notice located under its own package', () => {
    const def = optionB(
      '^18',
      { dashboards: [legacyDashboard('ob_overview', 300)] },
      {
        dashboards: [legacyDashboard('ob_orders_overview', 120)],
        // A second step-18 retirement in the same body: the chain, not one entry.
        objects: [{
          name: 'ob_order', label: 'Order',
          fields: { number: { type: 'text', label: 'Number' } },
          indexes: [{ name: 'ob_order_number', fields: ['number'], unique: true }],
        }],
      },
    );
    def.packages.push({ manifest: { id: 'com.example.ob.clean', name: 'ob_clean', version: '1.0.0', type: 'module' } });
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.7.0' });
    const out = result.definition as OptionB;

    expect(result.verdict).toBe('converted-major-step');
    // Body by body; inside one body, in registry order.
    expect(result.notices.map((n) => `${n.conversionId} at ${n.path}`)).toEqual([
      `${SUBJECT} at packages[0].manifest.dashboards[0].refreshIntervalSeconds`,
      'declared-index-unique-scope at packages[0].manifest.objects[0].indexes[0].unique',
      `${SUBJECT} at packages[1].manifest.dashboards[0].refreshIntervalSeconds`,
    ]);
    expect((out.packages[0]!.manifest.dashboards as Body[])[0]!.refreshIntervalSeconds).toBe(120);
    expect((out.packages[1]!.manifest.dashboards as Body[])[0]!.refreshIntervalSeconds).toBe(300);
    expect(issuePaths(out)).toEqual([]);
    expect(entryGate(out)).toEqual([[], [], []]);
    // The body with nothing to convert comes back by reference.
    expect(out.packages[2]).toBe(def.packages[2]);
  });

  // Pin 3: the definition-collection control stays as it is.
  it('CONTROL — a definition without `packages[]` converts exactly as the primitive does under the same window: same notices, same paths, same messages', () => {
    const def = {
      manifest: { ...CORE },
      dashboards: [legacyDashboard('ob_overview', 300)],
    };
    const primitive: ConversionNotice[] = [];
    const expected = applyConversions(def, {
      includeRetired: true,
      excludeConversionIds: DOOR_DEFAULT_FLIPS,
      onNotice: (n) => primitive.push(n),
    });
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.7.0' });

    expect(result.verdict).toBe('converted-undeclared');
    expect(result.definition).toEqual(expected);
    expect(result.notices).toEqual(primitive);
    expect(result.notices.map((n) => n.path)).toEqual(['dashboards[0].refreshIntervalSeconds']);
  });

  it('CONTROL — an artifact carrying the same definition at its top level AND in a body converts both copies to one answer, each notice at its own site', () => {
    const def = {
      ...optionB(undefined, { dashboards: [legacyDashboard('ob_overview', 300)] }),
      dashboards: [legacyDashboard('ob_overview', 300)],
    };
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.7.0' });
    const out = result.definition as OptionB & { dashboards: Body[] };

    expect(result.notices.map((n) => n.path)).toEqual([
      'dashboards[0].refreshIntervalSeconds',
      'packages[1].manifest.dashboards[0].refreshIntervalSeconds',
    ]);
    expect(out.packages[1]!.manifest.dashboards).toEqual(out.dashboards);
    expect(issuePaths(out)).toEqual([]);
  });

  // The window-closed controls: a body answers to the same window the definition does.
  it('WINDOW SHUT — a floor past every retirement replays nothing in any body: the reference comes back and the strict parse refuses the body', () => {
    const current = currentSurfaceFloor('17.7.0');
    const def = optionB(`^${current}`, { dashboards: [legacyDashboard('ob_overview', 300)] });
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: current });

    expect(result.verdict).toBe('authored-current');
    expect(result.notices).toEqual([]);
    expect(result.definition).toBe(def);
    expect(issuePaths(result.definition)).toEqual(['packages.1.manifest.dashboards.0.refreshInterval']);
  });

  it('WINDOW PER ENTRY — inside an open per-entry window, a body replays the entries the floor predates and keeps a retirement the floor post-dates for its tombstone', () => {
    // `^17.4.0` on a runtime labelled 17.4.0: the 17.5.0 cohort (`retiredAfter`
    // 17.4.0) opens, while the rename (`retiredAfter` 17.3.0) was retired before
    // the artifact's floor and stays a refusal — exactly as at the top level.
    const core = {
      objects: [{
        name: 'ob_deal', label: 'Deal', sharingModel: 'private',
        fields: { stage: { type: 'text', label: 'Stage' }, amount: { type: 'number', label: 'Amount' } },
      }],
      datasets: [{
        name: 'ob_deal_metrics', label: 'Deal metrics', object: 'ob_deal',
        dimensions: [{ name: 'stage', field: 'stage' }],
        measures: [{ name: 'amount', aggregate: 'sum', field: 'amount' }],
      }],
      dashboards: [{
        ...legacyDashboard('ob_pipeline', 300),
        widgets: [{
          id: 'amount_by_stage', title: 'Amount by stage', type: 'bar',
          dataset: 'ob_deal_metrics', dimensions: ['stage'], values: ['amount'],
          chartConfig: { type: 'bar', xAxis: { field: 'stage' }, showLegend: true },
          layout: { x: 0, y: 0, w: 6, h: 4 },
        }],
      }],
    };
    const def = optionB('^17.4.0', core);
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.4.0' });

    expect(result.verdict).toBe('converted-retired-after');
    expect(result.notices.map((n) => `${n.conversionId} at ${n.path}`).sort()).toEqual([
      'dashboard-widget-chart-config-structure-removed at packages[1].manifest.dashboards[0].widgets[0].chartConfig.type',
      'dashboard-widget-chart-config-structure-removed at packages[1].manifest.dashboards[0].widgets[0].chartConfig.xAxis',
    ]);
    expect(issuePaths(result.definition)).toEqual(['packages.1.manifest.dashboards.0.refreshInterval']);
  });

  it('the ARTIFACT\'s window governs every body — a body\'s own `engines.protocol` is not read, in either direction', () => {
    const label = '17.7.0';
    const current = currentSurfaceFloor(label);

    // Artifact `^18` (window open), bodies declaring a floor no window opens for: converted.
    const opened = applyArtifactForwardConversions(
      optionB('^18', { dashboards: [legacyDashboard('ob_overview', 300)] }, {}, `^${current}`),
      { runtimeSpecVersion: label },
    );
    expect(opened.verdict).toBe('converted-major-step');
    expect(opened.notices.map((n) => n.path)).toEqual(['packages[1].manifest.dashboards[0].refreshIntervalSeconds']);

    // Artifact past every retirement (window shut), bodies declaring no range at all: unchanged.
    const shut = optionB(`^${current}`, { dashboards: [legacyDashboard('ob_overview', 300)] }, {}, undefined);
    const closed = applyArtifactForwardConversions(shut, { runtimeSpecVersion: label });
    expect(closed.verdict).toBe('authored-current');
    expect(closed.definition).toBe(shut);
  });

  it('never gates: a `packages` that is not an array, and entries or bodies that are not objects, come back exactly as given', () => {
    for (const packages of ['x', null, 3, [null, 'y', 3, { manifest: 'z' }, { manifest: [] }, {}]]) {
      const def = { manifest: { ...CORE }, packages };
      const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.7.0' });
      expect(result.definition, JSON.stringify(packages)).toBe(def);
      expect(result.notices).toEqual([]);
    }
  });

  /**
   * The whole step over a package body, both directions — every retired
   * step-18 entry's own fixture pair carried as `packages[0].manifest` of a
   * `^18` artifact on a runtime labelled 17.7.0 (the major-step half), so no
   * entry is a sample. `artifact-forward-conversion.test.ts` pins the same step
   * over the definition's own collections.
   */
  describe('the whole of step 18 over a package body — every retired entry, both directions', () => {
    const STEP_18 = ALL_CONVERSIONS.filter((c) => c.toMajor === 18 && c.retiredFromLoadPath === true);
    const inBody = (body: Body): OptionB => ({ manifest: { ...CORE, ...engines('^18') }, packages: [{ manifest: body }] });
    /** A retiring entry's `ID at PATH` site, as the door reports it inside the body. */
    const inBodyPath = (site: string): string => site.replace(' at ', ' at packages[0].manifest.');

    it('the step carries the subject', () => {
      expect(STEP_18.map((c) => c.id)).toContain(SUBJECT);
    });

    for (const entry of STEP_18) {
      const flip = DOOR_DEFAULT_FLIPS.includes(entry.id);
      it(`${entry.id}: ${flip ? 'a default flip — never replayed in a body either' : 'built before it, the body converts to its canonical fixture'}`, () => {
        const def = inBody(structuredClone(entry.fixture.before));
        const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.7.0' });
        expect(result.verdict).toBe('converted-major-step');
        if (flip) {
          expect(result.notices.map((n) => n.conversionId)).not.toContain(entry.id);
          expect(result.definition).toBe(def);
          return;
        }
        // A fixture a later major's retired entry supersedes at this door
        // (`SUPERSEDED_AT_THIS_DOOR`) lands on its canonical shape with the
        // retiring entries applied, and they report every notice beyond its own.
        const retired = afterRetiringEntries(entry, structuredClone(entry.fixture.after));
        const out = result.definition as OptionB;
        expect(out.packages[0]!.manifest).toEqual(retired.stack);
        expect(out.manifest).toBe(def.manifest);
        expect(result.notices.filter((n) => n.conversionId === entry.id)).toHaveLength(entry.fixture.expectedNotices);
        expect(
          result.notices.filter((n) => n.conversionId !== entry.id).map((n) => `${n.conversionId} at ${n.path}`),
        ).toEqual(retired.sites.map(inBodyPath));
        for (const n of result.notices) expect(n.path.startsWith('packages[0].manifest.'), n.path).toBe(true);
      });
    }

    for (const entry of STEP_18) {
      const superseded = SUPERSEDED_AT_THIS_DOOR[entry.id] !== undefined;
      it(`${entry.id}: built after it, the body ${superseded ? 'is changed by its later retiring entries alone' : 'comes back by reference'} with the whole step replayed over it`, () => {
        const retired = afterRetiringEntries(entry, structuredClone(entry.fixture.after));
        const def = inBody(structuredClone(entry.fixture.after));
        const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '17.7.0' });
        expect(result.verdict).toBe('converted-major-step');
        expect(result.notices.map((n) => `${n.conversionId} at ${n.path}`)).toEqual(retired.sites.map(inBodyPath));
        if (superseded) {
          const out = result.definition as OptionB;
          expect(out.packages[0]!.manifest).toEqual(retired.stack);
          expect(out.manifest).toBe(def.manifest);
        } else {
          expect(result.definition).toBe(def);
        }
      });
    }

    it('every superseded fixture names a retired step-18 entry, so no row outlives its fixture', () => {
      for (const id of Object.keys(SUPERSEDED_AT_THIS_DOOR)) expect(STEP_18.map((c) => c.id), id).toContain(id);
    });

    // The row agrees with the registry, and so with `packages/spec`'s
    // `SUPERSEDED_FIXTURES`, which is held to the same derivation.
    it('every step-18 fixture\'s row lists exactly the later entries that change its `after`', () => {
      for (const entry of STEP_18) expect(SUPERSEDED_AT_THIS_DOOR[entry.id] ?? [], entry.id).toEqual(derivedRetiringIds(entry));
    });
  });
});

/**
 * [ADR-0159 D7, D8] The major-19 type moves replay at this door in every
 * window it opens: the form move and its translation companion are retired
 * step-19 entries, and a package artifact built before 19 reads as the 19
 * package its migrated source would build (the module doc's "The major-19
 * form move replays here"). Each window is asked: a range-less body (the full
 * chain), a floor below the label (the label half), and a `^19` floor at the
 * major step (every 19 prerelease build). Over each entry's canonical fixture
 * the same windows change nothing: the replay is idempotent over a 19 body.
 * The HotCRM-shaped pins, through the strict parse, are in
 * `artifact-forward-conversion-39101-pre19-package-forms.test.ts`.
 */
describe('the major-19 type moves replay at the artifact door, in every window it opens', () => {
  const MOVES = ['view-forms-to-form-items', 'translation-view-form-tails-to-forms'] as const;
  const entry = (id: string) => ALL_CONVERSIONS.find((c) => c.id === id)!;
  const WINDOWS: { label: string; range: string | undefined; runtime: string; verdict: string }[] = [
    { label: 'a range-less body', range: undefined, runtime: '19.0.0', verdict: 'converted-undeclared' },
    { label: 'a ^18 floor below the label', range: '^18.0.0', runtime: '19.0.0', verdict: 'converted-forward' },
    { label: 'a ^19 floor at the major step', range: '^19.0.0', runtime: '18.9.0', verdict: 'converted-major-step' },
  ];
  /** The fixture as one body of an option-B artifact declaring `range`. */
  const inBody = (stack: Body, range: string | undefined): OptionB => ({
    manifest: { ...CORE, ...engines(range) },
    packages: [{ manifest: { ...CORE, ...engines(range), ...stack } }],
  });

  it('both entries are registered, retired from the load path, and in step 19', () => {
    for (const id of MOVES) {
      expect(entry(id)).toBeDefined();
      expect(entry(id).toMajor).toBe(19);
      expect(entry(id).retiredFromLoadPath).toBe(true);
    }
  });

  for (const id of MOVES) {
    for (const w of WINDOWS) {
      it(`${id}: ${w.label} converts the body to the entry's canonical fixture, every notice the move's`, () => {
        const { before, after, expectedNotices } = entry(id).fixture;
        const def = inBody(structuredClone(before) as Body, w.range);
        const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: w.runtime });
        expect(result.verdict).toBe(w.verdict);
        expect(result.notices.map((n) => n.conversionId)).toEqual(Array(expectedNotices).fill(id));
        for (const n of result.notices) expect(n.path.startsWith('packages[0].manifest.'), n.path).toBe(true);
        const body = (result.definition as OptionB).packages[0]!.manifest;
        const canonical = after as Body;
        for (const key of ['views', 'forms', 'translations']) expect(body[key], key).toEqual(canonical[key]);
        // The artifact's own manifest carries no collection, so it keeps its reference.
        expect((result.definition as OptionB).manifest).toBe(def.manifest);
      });

      it(`${id}: ${w.label} over the canonical fixture (a 19 body) changes nothing — the same reference comes back`, () => {
        const def = inBody(structuredClone(entry(id).fixture.after) as Body, w.range);
        const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: w.runtime });
        expect(result.verdict).toBe(w.verdict);
        expect(result.notices).toEqual([]);
        expect(result.definition).toBe(def);
      });
    }
  }
});

describe('the entries that read across packages: each finds every body as all the entries before it leave it', () => {
  it('a former primary table gives a sister package its group, then the grid keys, the columns and the title land on what that made', () => {
    const line = {
      name: 'ob_line', label: 'Line', pluralLabel: 'Lines', sharingModel: 'private',
      fields: {
        name: { type: 'text', label: 'Name' }, qty: { type: 'number', label: 'Qty' },
        order: {
          type: 'master_detail', label: 'Order', reference: 'ob_order', relatedList: 'primary', relatedListTitle: 'Positions',
          relatedListColumns: ['qty', 'name'], inlineTitle: 'Rows', inlineEdit: 'form', inlineAmountField: 'qty',
        },
      },
    };
    const visit = { ...line, name: 'ob_visit', label: 'Visit', fields: { name: line.fields.name, order: { ...line.fields.order, relatedList: undefined, relatedListColumns: undefined, relatedListTitle: 'Visits', inlineTitle: undefined, inlineEdit: undefined, inlineAmountField: undefined } } };
    const definition = JSON.parse(JSON.stringify(optionB(
      '^19.0.0',
      { objects: [{ name: 'ob_order', label: 'Order', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }, visit] },
      { objects: [line] },
    ))) as OptionB;
    const { definition: out, notices } = applyArtifactForwardConversions(definition, { runtimeSpecVersion: '19.1.0' });

    const order = (out.packages[1]!.manifest.objects as Body[])[0]!;
    expect(order.fieldGroups).toEqual([{ key: 'ob_line', label: 'Rows', relatedList: 'ob_line.order', inlineEdit: 'form', amountField: 'qty' }]);
    // The page draws a list a group places first, so the group had to stand before the names were written.
    expect(order.relatedLists).toEqual(['ob_line', { list: 'ob_visit', label: 'Visits' }, '*']);
    expect(out.packages[0]!.manifest.objectExtensions).toEqual([
      { extend: 'ob_order', place: [{ list: 'ob_line', columns: ['qty', 'name'], label: 'Positions' }] },
    ]);
    expect(entryGate(out)).toEqual([[], []]);

    // Once each, the definition's own notices first and then each body's, whichever stretch gave them.
    expect(new Set(notices.map((n) => `${n.path}|${n.from}`)).size).toBe(notices.length);
    const root = notices.filter((n) => n.conversionId !== 'field-title-keys-to-parent' || !n.path.includes('packages[1]'));
    expect(notices.slice(0, root.length)).toEqual(root);
    const again = applyArtifactForwardConversions(out, { runtimeSpecVersion: '19.1.0' });
    expect(again.definition).toBe(out);
    expect(again.notices).toEqual([]);
  });
});

describe('a page entry whose amount column the definition does not prove: the one site left as written that the result carries', () => {
  const entry = (childObject: string, over: Body = {}): Body => ({ childObject, totalField: 'total', ...over });
  const pages = [{
    name: 'ob_desk', label: 'Desk', type: 'app', template: 'default', kind: 'full', isDefault: false,
    regions: [{ name: 'main', components: [{
      type: 'object-master-detail-form',
      properties: { objectName: 'ob_order', details: [entry('ob_line'), entry('ob_elsewhere'), { childObject: 'ob_elsewhere', amountField: '' }] },
    }] }],
  }];
  const orders = { objects: [{ name: 'ob_order', label: 'Order', sharingModel: 'private', fields: { total: { type: 'currency', label: 'Total' } } }], pages };
  const lines = {
    objects: [{
      name: 'ob_line', label: 'Line', sharingModel: 'private',
      fields: { net: { type: 'currency', label: 'Net' }, order: { type: 'master_detail', label: 'Order', reference: 'ob_order', inlineAmountField: 'net' } },
    }],
  };
  const at = (root: string): string => `${root}pages[0].regions[0].components[0].properties.details`;
  const details = (body: Body): unknown => JSON.parse(JSON.stringify(body)).pages[0].regions[0].components[0].properties.details;

  it('in an app of several packages: once, located from the definition root, beside the column a sister package proves', () => {
    const { definition, unprovenTotals } = applyArtifactForwardConversions(optionB('^19.0.0', lines, orders), { runtimeSpecVersion: '19.1.0' });
    expect(details(definition.packages[0]!.manifest)).toEqual([
      entry('ob_line', { amountField: 'net' }), entry('ob_elsewhere'), { childObject: 'ob_elsewhere', amountField: '' },
    ]);
    expect(unprovenTotals).toEqual([{
      conversionId: 'master-detail-amount-field-defaulted',
      path: `${at('packages[0].manifest.')}[1].totalField`,
      reason: expect.stringContaining('Set `amountField` to the numeric child column to sum, or delete `totalField`.'),
    }]);
    // Mirrors the spec's own notice, so a renamed member there fails to compile here.
    expect(unprovenTotals satisfies Pick<ConversionTodoNotice, keyof ArtifactUnprovenTotal>[]).toBe(unprovenTotals);
  });

  it('in a flat package body, and nowhere where the window is closed', () => {
    const body = { ...ORDERS, ...engines('^19.0.0'), ...orders };
    const open = applyArtifactForwardConversions(body, { runtimeSpecVersion: '19.1.0' });
    expect(open.definition).toBe(body);
    expect(open.unprovenTotals.map((u) => u.path)).toEqual([0, 1].map((i) => `${at('')}[${i}].totalField`));
    const closed = { ...body, ...engines(`^${currentSurfaceFloor('19.1.0')}`) };
    expect(applyArtifactForwardConversions(closed, { runtimeSpecVersion: '19.1.0' }).unprovenTotals).toEqual([]);
  });
});
