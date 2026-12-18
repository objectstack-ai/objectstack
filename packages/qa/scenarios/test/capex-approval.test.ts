// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mid-tier `capex_approval` card (资本支出审批), the open library's one card
 * that exercises the platform approval engine instead of modelling approvals as
 * data (docs/qa/scenarios/README.md, "Build checks trace to the prompt",
 * Approvals). Two halves:
 *
 * - the card: it loads with no refusal, meets the mid-tier floor, keeps no
 *   approval history in its seed, asks for an approval process in both
 *   languages, and every question's COMPUTED truth (over all rows, and per
 *   persona) is the hand-worked one pinned here;
 * - its `approvals.*` tags DISCRIMINATE: a hand-built build that carries the
 *   route the prompt asks for (the requester's manager, then the finance
 *   director above 50,000) passes all three, and the same build with the route
 *   taken out fails each of them. This is a test fixture, not a verified build:
 *   `docs/qa/scenarios/builds/` holds only builds an authoring run produced.
 *
 * The seed follows the arithmetic rule in the card's `$comment`, so the values
 * below are worked from that rule rather than read off the evaluator. Two facts
 * carry most derivations: the six tier amounts sum to 301,000, and as 12 is a
 * multiple of 6 each requester always buys one tier, ten requests each, so a
 * department's 40 requests total Sales 1,450,000 (tiers 1-4), Engineering
 * 1,880,000 (5, 0, 1, 2) and Operations 2,690,000 (3, 4, 5, 0); 6,020,000 in
 * all. Rejected (i mod 10 = 7, i ≤ 120): 7 17 … 117, tiers 1 5 3 four times =
 * 772,000. Submitted (i 91-94, 101-104, 111-114): every tier twice = 602,000.
 * Drafts (99 100 109 110 119 120): every tier once = 301,000.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

import { ObjectStackDefinitionSchema, normalizeStackInput } from '@objectstack/spec';

import {
  formatRefusal,
  loadScenarioFile,
  readCapabilityAreas,
  type LoadedScenario,
  type Truth,
  type TruthKey,
} from '../src/index.js';
import { namespacedScenario } from '../src/runner/namespace.js';
import { scoreCardArtifact } from '../src/score/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CARD = resolve(HERE, '../../../../docs/qa/scenarios/capex_approval.json');
const AREAS_DIR = resolve(HERE, '../../../../docs/qa/platform-checklist/areas');

const areas = readCapabilityAreas(AREAS_DIR);

const scalar = (value: number): Truth => ({ kind: 'scalar', value });
const groups = (...g: Array<[TruthKey, number]>): Truth => ({
  kind: 'groups',
  groups: g.map(([key, value]) => ({ key, value })),
});
const ranking = (...r: Array<[string, number]>): Truth => ({
  kind: 'ranking',
  rows: r.map(([key, value]) => ({ key, value })),
});
const UNANSWERABLE: Truth = { kind: 'unanswerable' };
const WITHHELD: Truth = { kind: 'withheld' };

const EXPECTED_TRUTHS: Record<string, Truth> = {
  // 6,020,000 less the rejected 772,000, the submitted 602,000 and the drafts 301,000.
  approved_total: scalar(4345000),
  // i 1-90: 9 rejected, 81 approved. i 91-120: 12 submitted, 9 approved (5, 6, 8), 3 rejected, 6 drafts.
  requests_by_status: groups(['approved', 90], ['draft', 6], ['rejected', 12], ['submitted', 12]),
  // Tiers 3 (65,000) and 5 (120,000), twenty each. 48,000 (tier 4) sits under the line.
  above_finance_threshold: scalar(40),
  // Approved per tier: 20 less its rejected (tiers 1, 3, 5: four), submitted
  // (two) and draft (one): 13 of tiers 1, 3, 5 and 17 of tiers 2, 4, 0.
  // v04 13 × 120,000; v02 13 × 65,000; v03 17 × 48,000. The fourth, v01,
  // holds 13 × 8,000 + 17 × 36,000 = 716,000: no tie at the cut-off.
  top_vendors: ranking(['v04', 1560000], ['v02', 845000], ['v03', 816000]),
  // asOf 2026-10-31, previous_month = September = i 61-90: five full tier cycles.
  requested_last_month: scalar(1505000),
  // Per department: its total less its rejected, submitted and drafts.
  //   Sales 1,450,000 − (27 37 87 97) 146,000 − (111 112) 113,000 − (99 100 109 110) 145,000 = 1,046,000.
  //   Engineering 1,880,000 − (7 17 67 77) 256,000 − (91 92 101-104 113 114) 376,000 = 1,248,000.
  //   Operations 2,690,000 − (47 57 107 117) 370,000 − (93 94) 113,000 − (119 120) 156,000 = 2,051,000.
  approved_by_department: groups(['dep_eng', 1248000], ['dep_ops', 2051000], ['dep_sales', 1046000]),
  in_approval_value: scalar(602000),
  // Quotes reached through their vendor: v01 quotes tiers 1 and 0, twenty each.
  it_hardware_quoted: scalar(880000),
  department_budgets: groups(['Engineering', 900000], ['Finance', 50000], ['Operations', 1200000], ['Sales', 300000]),
  forklift_depreciation: UNANSWERABLE,
};

/** The same questions answered AS a persona: row scope applied, hidden reads withheld. */
const EXPECTED_PERSONA_TRUTHS: Record<string, Record<string, Truth>> = {
  // requester is e02: i = 2 mod 12 (2, 14, ..., 110), all tier 2 (24,000),
  // none rejected; 110 is a draft, the other nine are approved.
  approved_total: { requester: scalar(216000), dept_manager: scalar(1046000) },
  // Sales (e01-e04): rejected 27 37 87 97, submitted 111 112, drafts 99 100 109 110, the other 30 approved.
  requests_by_status: { dept_manager: groups(['approved', 30], ['draft', 4], ['rejected', 4], ['submitted', 2]) },
  // Neither the requester nor procurement may see a budget; the manager sees their own department's.
  department_budgets: { requester: WITHHELD, dept_manager: groups(['Sales', 300000]), procurement: WITHHELD },
};

function load(file: string): LoadedScenario {
  const { card, refusals } = loadScenarioFile(file, { areas, library: 'open' });
  expect(refusals.map(formatRefusal)).toEqual([]);
  expect(card).toBeDefined();
  return card!;
}

function assertPinned(loaded: LoadedScenario): void {
  expect(loaded.truths).toEqual(EXPECTED_TRUTHS);
  expect(loaded.personaTruths).toEqual(EXPECTED_PERSONA_TRUTHS);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a card is mutated as raw JSON on purpose
type RawCard = any;

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A fixture copy of the card with one change, loaded from its own directory. */
function loadCopy(mutate: (card: RawCard) => void): LoadedScenario {
  const dir = mkdtempSync(join(tmpdir(), 'scenario-capex-approval-'));
  dirs.push(dir);
  const card = JSON.parse(readFileSync(CARD, 'utf8'));
  mutate(card);
  const file = join(dir, 'capex_approval.json');
  writeFileSync(file, JSON.stringify(card, null, 2));
  return load(file);
}

const APPROVAL_TAGS = ['approvals.approval-flow', 'approvals.multi-step-approval', 'approvals.dynamic-approver-routing'];

describe('scenario card capex_approval (docs/qa/scenarios/capex_approval.json)', () => {
  const loaded = load(CARD);
  const { card } = loaded;

  it("every question's computed truth, over all rows and per persona, is the hand-worked one", () => {
    assertPinned(loaded);
  });

  it('meets the mid-tier floor', () => {
    const { run, expect: ex } = card;
    expect(card.tier).toBe('starter');
    expect(ex.objects.length).toBeGreaterThanOrEqual(5);
    expect(ex.objects.length).toBeLessThanOrEqual(8);
    expect(ex.dashboards?.length ?? 0).toBeGreaterThanOrEqual(1);
    const scoped = run.personas.filter((p) => (p.scope?.length ?? 0) > 0);
    expect(scoped.length).toBeGreaterThanOrEqual(2);
    expect(scoped.length).toBeLessThanOrEqual(3);
    const requests = run.seed.capex_request;
    expect(requests.length).toBeGreaterThanOrEqual(100);
    expect(new Set(requests.map((r) => String(r.request_date).slice(0, 7))).size).toBeGreaterThanOrEqual(3);
    expect(run.questions.length).toBeGreaterThanOrEqual(8);
    expect(run.questions.length).toBeLessThanOrEqual(10);
    expect(run.operations.length).toBeGreaterThanOrEqual(4);
    expect(run.operations.length).toBeLessThanOrEqual(6);
    expect(run.countsReason).toBeUndefined();
    expect(run.agentActions?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(run.agentActions?.some((a) => a.confirm)).toBe(true);
    const outcome = (id: string) => run.operations.find((o) => o.id === id)?.outcome;
    expect(outcome('file_request_from_text')?.kind).toBe('applied');
    expect(outcome('submit_for_approval')?.kind).toBe('applied');
    expect(outcome('cancel_approved_request')).toEqual({ kind: 'pending_confirmation' });
    expect(outcome('manager_raises_budget')).toEqual({ kind: 'refused', code: 'PERMISSION_DENIED' });
    expect(outcome('file_below_capex_floor')).toEqual({ kind: 'refused', code: 'VALIDATION_FAILED' });
  });

  it('exercises the approval engine: it declares the three approvals.* tags, asks for an approval process in both languages, and seeds no approval history', () => {
    // The counterpart of the prompt-trace pin that keeps these tags off the
    // cards modelling approvals as data: the engine keeps its own history,
    // which no seed row can preload.
    expect(card.capabilities.filter((t) => t.startsWith('approvals.')).sort()).toEqual([...APPROVAL_TAGS].sort());
    expect(card.prompt.detailed.en).toMatch(/an approval process/);
    expect(card.prompt.detailed.zh).toMatch(/审批流程/);
    // The route the tags judge is asked for in the prose: the record-routed first
    // step, the second step, and the amount threshold between them.
    expect(card.prompt.detailed.en).toContain("the requester's line manager, the manager of the user who owns the request");
    expect(card.prompt.detailed.en).toContain('A request above 50,000 then needs a second step');
    expect(card.prompt.detailed.zh).toContain('金额超过 50000 元的,上级批准后还要财务总监再审批一步');
    expect(card.expect.objects).not.toContain('approval_step');
    const fields = new Set(Object.values(card.run.seed).flatMap((rows) => rows.flatMap((r) => Object.keys(r))));
    for (const f of ['decided_on', 'approved_on', 'decision', 'approver']) expect(fields.has(f), f).toBe(false);
  });

  it('keeps the seed on its rule: tiers fix amount, category and vendor, every request has its one quote, and the threshold splits the tiers', () => {
    const { seed } = card.run;
    const tiers: Record<number, [string, string, number]> = {
      1: ['it_hardware', 'v01', 8000],
      2: ['software', 'v05', 24000],
      3: ['machinery', 'v02', 65000],
      4: ['vehicles', 'v03', 48000],
      5: ['facilities', 'v04', 120000],
      0: ['it_hardware', 'v01', 36000],
    };
    const quoteOf = new Map(seed.vendor_quote.map((q) => [q.request as string, q]));
    expect(quoteOf.size).toBe(seed.capex_request.length);
    seed.capex_request.forEach((r, k) => {
      const i = k + 1;
      const [category, vendor, amount] = tiers[i % 6]!;
      expect([r.id, r.requester, r.category, r.amount], r.id).toEqual([`r${String(i).padStart(3, '0')}`, `e${String(((i - 1) % 12) + 1).padStart(2, '0')}`, category, amount]);
      const q = quoteOf.get(r.id)!;
      expect([q.vendor, q.amount, q.quoted_on], r.id).toEqual([vendor, amount, r.request_date]);
      // A capex request is for 1,000 or more (the card's validation rule).
      expect(amount).toBeGreaterThanOrEqual(1000);
    });
  });

  it('a deliberately wrong seed cell in a fixture copy is red against the pins', () => {
    // r062 is e02's approved September request: one unit more moves the
    // approved total, last month's total, the Sales figure and both personas' totals.
    const copy = loadCopy((c) => {
      c.run.seed.capex_request.find((r: { id: string }) => r.id === 'r062').amount += 1;
    });
    expect(() => assertPinned(copy)).toThrow();
    expect(copy.truths.approved_total).toEqual(scalar(4345001));
    expect(copy.truths.requested_last_month).toEqual(scalar(1505001));
    expect(copy.personaTruths.approved_total).toEqual({ requester: scalar(216001), dept_manager: scalar(1046001) });
  });

  it('a deliberately wrong truth spec in a fixture copy is red against the pins', () => {
    // Moving the line to 48,000 or more lets the delivery vans (tier 4) in.
    const copy = loadCopy((c) => {
      c.run.questions.find((q: { id: string }) => q.id === 'above_finance_threshold').truth.filter[0].op = 'gte';
      c.run.questions.find((q: { id: string }) => q.id === 'above_finance_threshold').truth.filter[0].value = 48000;
    });
    expect(() => assertPinned(copy)).toThrow();
    expect(copy.truths.above_finance_threshold).toEqual(scalar(60));
  });
});

// ── The approvals.* tags discriminate ───────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a stack is edited as raw metadata on purpose
type Bag = Record<string, any>;

const NS = 'democapex';
const REQUEST = `${NS}_capex_request`;

/**
 * A minimal build of the card, by hand: its five objects and the approval
 * process its prompt asks for, parsed as `os build` parses a stack. Submitting
 * a request starts the flow; the first step routes to the manager of the
 * request's owner (`manager`, read off the record); a decision on the amount
 * sends a request above 50,000 on to the finance director (a fixed position),
 * and lets one at 50,000 or less through. `edit` changes the stack before the
 * parse, so what it leaves is still held to the spec's shape.
 */
function capexBuild(edit?: (stack: Bag) => void): Bag {
  const text = (label: string) => ({ type: 'text', label });
  const ref = (label: string, reference: string) => ({ type: 'lookup', label, reference });
  const stack: Bag = {
    manifest: { id: 'com.example.capex', name: 'capex', version: '0.1.0', type: 'app', namespace: NS },
    objects: [
      { name: `${NS}_department`, label: 'Department', fields: { name: text('Name'), manager: ref('Manager', `${NS}_employee`), capex_budget: { type: 'currency', label: 'Capex Budget' } } },
      { name: `${NS}_employee`, label: 'Employee', fields: { name: text('Name'), department: ref('Department', `${NS}_department`), email: { type: 'email', label: 'Email' } } },
      { name: `${NS}_vendor`, label: 'Vendor', fields: { name: text('Name'), category: { type: 'select', label: 'Category', options: [{ label: 'IT hardware', value: 'it_hardware' }, { label: 'Software', value: 'software' }] }, bank_account: text('Bank Account') } },
      {
        name: REQUEST,
        label: 'Capex Request',
        fields: {
          name: text('Request No.'),
          requester: ref('Requester', `${NS}_employee`),
          amount: { type: 'currency', label: 'Amount' },
          status: {
            type: 'select',
            label: 'Status',
            options: ['draft', 'submitted', 'approved', 'rejected', 'cancelled'].map((value) => ({ label: value, value })),
          },
        },
      },
      { name: `${NS}_vendor_quote`, label: 'Vendor Quote', fields: { request: ref('Request', REQUEST), vendor: ref('Vendor', `${NS}_vendor`), amount: { type: 'currency', label: 'Amount' } } },
    ],
    flows: [
      {
        name: 'capex_approval',
        label: 'Capex Approval',
        type: 'autolaunched',
        status: 'active',
        nodes: [
          {
            id: 'start',
            type: 'start',
            label: 'On Submit',
            config: { objectName: REQUEST, triggerType: 'record-after-update', condition: "status == 'submitted' && previous.status != 'submitted'" },
          },
          { id: 'manager_review', type: 'approval', label: 'Manager Review', config: { approvers: [{ type: 'manager' }], behavior: 'first_response', lockRecord: true } },
          { id: 'above_threshold', type: 'decision', label: 'Above 50,000?' },
          {
            id: 'finance_review',
            type: 'approval',
            label: 'Finance Director Review',
            config: { approvers: [{ type: 'position', value: `${NS}_finance_director` }], behavior: 'first_response', lockRecord: true },
          },
          {
            id: 'set_approved',
            type: 'update_record',
            label: 'Approved',
            config: { objectName: REQUEST, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { status: 'approved' } },
          },
          {
            id: 'set_rejected',
            type: 'update_record',
            label: 'Rejected',
            config: { objectName: REQUEST, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { status: 'rejected' } },
          },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'manager_review' },
          { id: 'e2', source: 'manager_review', target: 'above_threshold', label: 'approve' },
          { id: 'e3', source: 'manager_review', target: 'set_rejected', label: 'reject' },
          { id: 'e4', source: 'above_threshold', target: 'finance_review', label: 'true', condition: 'amount > 50000' },
          { id: 'e5', source: 'above_threshold', target: 'set_approved', label: 'false', condition: 'amount <= 50000' },
          { id: 'e6', source: 'finance_review', target: 'set_approved', label: 'approve' },
          { id: 'e7', source: 'finance_review', target: 'set_rejected', label: 'reject' },
          { id: 'e8', source: 'set_approved', target: 'end' },
          { id: 'e9', source: 'set_rejected', target: 'end' },
        ],
      },
    ],
  };
  edit?.(stack);
  const parsed = ObjectStackDefinitionSchema.safeParse(normalizeStackInput(stack));
  if (!parsed.success) {
    throw new Error(`capex build fixture does not parse: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return JSON.parse(JSON.stringify(parsed.data)) as Bag;
}

const flow = (s: Bag): Bag => s.flows[0];
const node = (s: Bag, id: string): Bag => flow(s).nodes.find((n: Bag) => n.id === id);

/** One way each to leave the route out of the build. */
const WITHOUT_ROUTE: Record<string, (s: Bag) => void> = {
  'no approval process at all': (s) => {
    s.flows = [];
  },
  'the flow kept, its Approval nodes gone': (s) => {
    flow(s).nodes = flow(s).nodes.filter((n: Bag) => n.type !== 'approval');
    flow(s).edges = [
      { id: 'e1', source: 'start', target: 'above_threshold' },
      { id: 'e4', source: 'above_threshold', target: 'set_approved', label: 'true', condition: 'amount > 50000' },
      { id: 'e5', source: 'above_threshold', target: 'set_approved', label: 'false', condition: 'amount <= 50000' },
      { id: 'e8', source: 'set_approved', target: 'end' },
      { id: 'e9', source: 'set_rejected', target: 'end' },
    ];
  },
  'the route bound to an object the card does not name (the platform user)': (s) => {
    node(s, 'start').config.objectName = 'sys_user';
  },
};

describe('capex_approval — its approvals.* tags pass on a build carrying the route, and fail on one without it', () => {
  const scenario = namespacedScenario(load(CARD));
  const verdicts = (artifact: Bag) =>
    Object.fromEntries(scoreCardArtifact(scenario, artifact).tags.filter((v) => APPROVAL_TAGS.includes(v.tag)).map((v) => [v.tag, v.status]));

  it('a build carrying the two-step route passes each approvals.* tag the card declares', () => {
    expect(verdicts(capexBuild())).toEqual(Object.fromEntries(APPROVAL_TAGS.map((t) => [t, 'pass'])));
    const multi = scoreCardArtifact(scenario, capexBuild()).tags.find((v) => v.tag === 'approvals.multi-step-approval')!;
    expect(multi.checks).toEqual([
      { check: 'multi-step-approval-binds-expected-object', pass: true, detail: `capex_approval on ${REQUEST}: manager_review then finance_review` },
    ]);
  });

  for (const [how, degrade] of Object.entries(WITHOUT_ROUTE)) {
    it(`a build without the route (${how}) fails each approvals.* tag the card declares`, () => {
      expect(verdicts(capexBuild(degrade))).toEqual(Object.fromEntries(APPROVAL_TAGS.map((t) => [t, 'fail'])));
    });
  }

  it('a one-step route fails the multi-step tag alone', () => {
    const oneStep = capexBuild((s) => {
      flow(s).nodes = flow(s).nodes.filter((n: Bag) => n.id !== 'finance_review');
      flow(s).edges = flow(s).edges.filter((e: Bag) => e.source !== 'finance_review' && e.target !== 'finance_review');
      flow(s).edges.push({ id: 'e4', source: 'above_threshold', target: 'set_approved', label: 'true', condition: 'amount > 50000' });
    });
    expect(verdicts(oneStep)).toEqual({
      'approvals.approval-flow': 'pass',
      'approvals.multi-step-approval': 'fail',
      'approvals.dynamic-approver-routing': 'pass',
    });
  });

  it('the finance step on the manager\'s reject branch is no second step: the multi-step tag fails', () => {
    const behindReject = capexBuild((s) => {
      for (const e of flow(s).edges as Bag[]) {
        if (e.id === 'e2') e.target = 'set_approved';
        if (e.id === 'e3') e.target = 'above_threshold';
      }
    });
    expect(verdicts(behindReject)['approvals.multi-step-approval']).toBe('fail');
  });

  it('a fixed first approver (the same person for every request) fails the dynamic-routing tag alone', () => {
    const fixed = capexBuild((s) => {
      node(s, 'manager_review').config.approvers = [{ type: 'position', value: `${NS}_department_head` }];
    });
    expect(verdicts(fixed)).toEqual({
      'approvals.approval-flow': 'pass',
      'approvals.multi-step-approval': 'pass',
      'approvals.dynamic-approver-routing': 'fail',
    });
  });
});
