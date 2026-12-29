// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 80 — spawns the real producer once per single-cause fixture: four in-process boots of the real stack (the fixture app, the negative and attribution controls, and two of those behind an organization wall under parentWriteReachSecurity, and one without it), each running the family's proofs once; slowest CI reading 63.34 s (run 40200279306, refresh PR #25960's window (hourly runs 40200279306 to 40272142430)) x 1.25, rounded up; read before this file paid its first boot at module scope
//
// The parent-derived write reach family — what it reads from the metadata,
// what it proves on a real stack, and the controls that keep its green honest:
//
//   • the NEGATIVE control: an app hook on a detail that refuses with the
//     platform's own `403 PERMISSION_DENIED` where the master is editable, so
//     the detail's answer disagrees with its master's — found without any
//     engine change, and reported contradicted;
//   • the ATTRIBUTION control: a refusal that is not the platform's
//     authorization refusal (an app's own code) never reads as a held refusal;
//   • the READ-RULE pair: a detail that declares `writeRequiresMasterRead` is
//     judged by read on its master, beside the same detail without the key;
//     and its negative control, a gate that admits a write without asking the
//     read, whose creates under an unreadable master are reported contradicted;
//   • the OWNER-RULE pair: a detail that declares `ownerMayEdit` has its
//     owner's own edit judged by read on its master and every other write by
//     edit; and its negative control, a door that admits every edit, reported
//     contradicted for a persona that neither owns the record nor edits the
//     master, and for an owner who cannot read the master;
//   • a run on a stack booted without `parentWriteReachSecurity` reports the
//     verifier personas not run, with the reason, and counts them.
//
// The door is the engine's write as each persona (the calls the REST data
// ingress makes, with the caller's context), so a refusal keeps its own
// `details`: attribution reads the object and the operation it names.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { defineStack } from '@objectstack/spec';
// The harness loads these two inside a function body; paid here, during collection, not in a clocked window.
import '@objectstack/service-datasource';
import '@objectstack/service-automation';

import { bootStack, type VerifyStack } from './harness.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';
import {
  deriveParentWriteReachCases,
  runParentWriteReachProofs,
  formatParentWriteReachReport,
  parentWriteReachSecurity,
  type ParentWriteReachReport,
} from './parent-write-reach.js';

// The boot's first load, paid during collection rather than in the first
// case's clock (see `boot-warm-up.testkit.ts`). The boots below differ only in
// their app and its security source, which the warm-up does not share.
await warmUpBoot();

// Booting the full in-process stack runs well past vitest's 5s default.
const BOOT_TIMEOUT = 120_000;
const RUN_TIMEOUT = 180_000;

const manager = {
  name: 'pwr_manager',
  label: 'Manager',
  objects: {
    // Every account by the all-records grant, owning none of them.
    pwr_account: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true },
    // Edit and create a contract, never delete one.
    pwr_contract: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: false },
    // Every person: a contract's signer names a record its writer reads (#29029).
    pwr_person: { allowRead: true, viewAllRecords: true },
    pwr_quote: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true },
    pwr_quote_line: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true },
    // Reads every contact (View All on the detail) and modifies none it does not own.
    pwr_contact: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true, viewAllRecords: true },
    pwr_note: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: false },
  },
};
const rep = {
  name: 'pwr_rep',
  label: 'Rep',
  objects: {
    // Its own accounts only, and a contract it reads but never edits.
    pwr_account: { allowCreate: true, allowRead: true, allowEdit: true, readScope: 'own' },
    pwr_contract: { allowRead: true },
    pwr_quote: { allowCreate: true, allowRead: true, allowEdit: true },
    pwr_quote_line: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true },
    // Modify All on the detail: every contact that names no account is its to write.
    pwr_contact: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true, modifyAllRecords: true },
    pwr_note: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true },
    pwr_task: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true },
  },
};

/** ADR-0055 §3 as amended: whoever reads the master writes the detail, under the detail's own permissions. */
const BY_MASTER_READ = { controlledByParent: { writeRequiresMasterRead: true } };
/** ADR-0055 §3 as amended: the owner of a detail record edits it with read on the master; no other write moves. */
const OWNER_MAY_EDIT = { controlledByParent: { ownerMayEdit: true } };

const source = {
  manifest: { id: 'com.example.parent-write-reach', namespace: 'pwr', version: '0.0.1', type: 'app', name: 'Parent Write Reach Fixture' },
  objects: [
    { name: 'pwr_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name', required: true } } },
    { name: 'pwr_person', label: 'Person', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name', required: true } } },
    {
      name: 'pwr_contract',
      label: 'Contract',
      sharingModel: 'controlled_by_parent',
      fields: {
        account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwr_account' },
        // A second required reference, outside the master chain, to an object the personas only read.
        signer: { type: 'lookup', label: 'Signer', reference: 'pwr_person', required: true },
        title: { type: 'text', label: 'Title' },
      },
    },
    {
      name: 'pwr_quote',
      label: 'Quote',
      sharingModel: 'controlled_by_parent',
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwr_account' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // ADR-0055 §1 as amended: an OPTIONAL master — a contact may name no account.
      name: 'pwr_contact',
      label: 'Contact',
      sharingModel: 'controlled_by_parent',
      fields: { account: { type: 'master_detail', required: false, label: 'Account', reference: 'pwr_account' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // Two levels: a line's master is a quote, whose own master is an account.
      name: 'pwr_quote_line',
      label: 'Quote line',
      sharingModel: 'controlled_by_parent',
      fields: { quote: { type: 'master_detail', required: true, label: 'Quote', reference: 'pwr_quote' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // `pwr_quote` with the key: the pair differ in nothing else.
      name: 'pwr_note',
      label: 'Note',
      sharingModel: 'controlled_by_parent',
      sharing: BY_MASTER_READ,
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwr_account' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // The key on the UPPER hop only: a line needs edit on its note, and a note's edit needs read on the account.
      name: 'pwr_note_line',
      label: 'Note line',
      sharingModel: 'controlled_by_parent',
      fields: { note: { type: 'master_detail', required: true, label: 'Note', reference: 'pwr_note' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // The key on the detail's OWN hop only, under a master that is itself a detail, and an OPTIONAL master.
      name: 'pwr_quote_memo',
      label: 'Quote memo',
      sharingModel: 'controlled_by_parent',
      sharing: BY_MASTER_READ,
      fields: { quote: { type: 'master_detail', required: false, label: 'Quote', reference: 'pwr_quote' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // `pwr_quote` with `ownerMayEdit`: the pair differ in nothing else.
      name: 'pwr_task',
      label: 'Task',
      sharingModel: 'controlled_by_parent',
      sharing: OWNER_MAY_EDIT,
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwr_account' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // Under a master that declares `ownerMayEdit`: a write here asks edit at every hop, whoever owns the task.
      name: 'pwr_task_line',
      label: 'Task line',
      sharingModel: 'controlled_by_parent',
      fields: { task: { type: 'master_detail', required: true, label: 'Task', reference: 'pwr_task' }, title: { type: 'text', label: 'Title' } },
    },
    {
      // The key on an object whose records carry no owner: it names nobody.
      name: 'pwr_slip',
      label: 'Slip',
      sharingModel: 'controlled_by_parent',
      ownership: 'org',
      sharing: OWNER_MAY_EDIT,
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwr_account' }, title: { type: 'text', label: 'Title' } },
    },
  ],
  permissions: [manager, rep],
  // [ADR-0131 D3/D4; #24757] Each position names its set: a set that only
  // shares a position's name is granted by nothing.
  positions: [
    { name: 'pwr_manager', label: 'Manager', permissionSets: ['pwr_manager'] },
    { name: 'pwr_rep', label: 'Rep', permissionSets: ['pwr_rep'] },
  ],
};

const VERIFIERS = ['master-all-records', 'detail-only', 'master-all-records-no-delete'] as const;

/** The engine operation a probe's verb is written as, and named by in a refusal's `details`. */
const OPERATION_OF: Record<string, string> = { edit: 'update', delete: 'delete', create: 'insert' };

const resultFor = (report: ParentWriteReachReport, object: string) => {
  const r = report.results.find((x) => x.object === object);
  if (!r) throw new Error(`no result for ${object}`);
  return r;
};

const reachOf = (report: ParentWriteReachReport, object: string, persona: string, masters: 'other' | 'own') => {
  const r = resultFor(report, object).reaches.find((x) => x.persona === persona && x.masters === masters);
  if (!r) throw new Error(`no reach for ${object} ${persona} ${masters}`);
  return r;
};

/** `verb[/detail owner] expected outcome`, per probe of one reach. */
const shape = (report: ParentWriteReachReport, object: string, persona: string, masters: 'other' | 'own') =>
  reachOf(report, object, persona, masters).probes.map((p) => `${p.verb}${p.detailOwner ? `/${p.detailOwner}` : ''} ${p.expected} ${p.outcome}`);

const ALL_ALLOWED = [
  'edit/other allowed held', 'delete/other allowed held', 'edit/own allowed held', 'delete/own allowed held', 'create allowed held',
];
const ALL_REFUSED = [
  'edit/other refused held', 'delete/other refused held', 'edit/own refused held', 'delete/own refused held', 'create refused held',
];
const NO_DELETE = [
  'edit/other allowed held', 'delete/other refused held', 'edit/own allowed held', 'delete/own refused held', 'create allowed held',
];

describe('deriveParentWriteReachCases — what the family reads from the metadata', () => {
  it("reads controlled_by_parent and the master through the spec's parse, walks the chain, and names what it cannot compare", () => {
    // Ten controlled_by_parent objects in a row above an account: eight
    // controlled_by_parent masters above `pwr_deep_0` and `pwr_deep_1` reach
    // the write gate's depth bound; `pwr_deep_2` has seven.
    const deep = Array.from({ length: 10 }, (_, i) => ({
      name: `pwr_deep_${i}`,
      sharingModel: 'controlled_by_parent',
      fields: { up: { type: 'master_detail', required: true, reference: i === 9 ? 'pwr_account' : `pwr_deep_${i + 1}` } },
    }));
    const config = {
      objects: [
        ...source.objects,
        { name: 'pwr_public', sharingModel: 'public_read_write', fields: { account: { type: 'master_detail', reference: 'pwr_account' } } },
        {
          name: 'pwr_two_masters',
          sharingModel: 'controlled_by_parent',
          fields: {
            account: { type: 'master_detail', required: true, reference: 'pwr_account' },
            person: { type: 'master_detail', required: true, reference: 'pwr_person' },
          },
        },
        { name: 'pwr_no_master', sharingModel: 'controlled_by_parent', fields: { account: { type: 'lookup', reference: 'pwr_account', required: true } } },
        { name: 'pwr_outside', sharingModel: 'controlled_by_parent', fields: { owner: { type: 'master_detail', required: true, reference: 'crm_elsewhere' } } },
        { name: 'pwr_loop_a', sharingModel: 'controlled_by_parent', fields: { b: { type: 'master_detail', required: true, reference: 'pwr_loop_b' } } },
        { name: 'pwr_loop_b', sharingModel: 'controlled_by_parent', fields: { a: { type: 'master_detail', required: true, reference: 'pwr_loop_a' } } },
        { name: 'pwr_badge', label: 'Badge', fields: { photo: { type: 'image', required: true } } },
        { name: 'pwr_badge_line', sharingModel: 'controlled_by_parent', fields: { badge: { type: 'master_detail', required: true, reference: 'pwr_badge' } } },
        { name: 'pwr_bad', sharingModel: 'controlled_by_parent', fields: { account: { type: 'master_detail', required: true, reference: 'pwr_account', bogus: true } } },
        ...deep,
      ],
    };
    const byObject = new Map(deriveParentWriteReachCases(config).map((c) => [c.object, c]));

    // Every object the parse declares controlled_by_parent, and nothing else.
    expect([...byObject.keys()].sort()).toEqual([
      'pwr_bad', 'pwr_badge_line', 'pwr_contact', 'pwr_contract',
      ...deep.map((d) => d.name).sort(),
      'pwr_loop_a', 'pwr_loop_b', 'pwr_no_master', 'pwr_note', 'pwr_note_line', 'pwr_outside', 'pwr_quote', 'pwr_quote_line',
      'pwr_quote_memo', 'pwr_slip', 'pwr_task', 'pwr_task_line', 'pwr_two_masters',
    ].sort());
    expect(byObject.get('pwr_contract')).toEqual({ object: 'pwr_contract', hops: [{ object: 'pwr_contract', field: 'account', master: 'pwr_account' }] });
    // [ADR-0055 §1 as amended] An optional master is read through the spec's own resolver, and marked.
    expect(byObject.get('pwr_contact')).toEqual({
      object: 'pwr_contact',
      hops: [{ object: 'pwr_contact', field: 'account', master: 'pwr_account' }],
      optionalMaster: true,
    });
    expect(byObject.get('pwr_quote_line')).toEqual({
      object: 'pwr_quote_line',
      hops: [
        { object: 'pwr_quote_line', field: 'quote', master: 'pwr_quote' },
        { object: 'pwr_quote', field: 'account', master: 'pwr_account' },
      ],
    });
    // [ADR-0055 §3 as amended] The key is read off the detail's own parse, and marks that detail alone: a
    // detail under a master that declares it, and one that spells it `false`, carry no mark.
    expect(byObject.get('pwr_note')).toEqual({
      object: 'pwr_note',
      hops: [{ object: 'pwr_note', field: 'account', master: 'pwr_account' }],
      writeRequiresMasterRead: true,
    });
    expect(byObject.get('pwr_quote_memo')).toMatchObject({ optionalMaster: true, writeRequiresMasterRead: true });
    expect(byObject.get('pwr_note_line')).not.toHaveProperty('writeRequiresMasterRead');
    const [spelledOff] = deriveParentWriteReachCases({
      objects: source.objects
        .filter((o) => o.name === 'pwr_account' || o.name === 'pwr_note')
        .map((o) => (o.name === 'pwr_note' ? { ...o, sharing: { controlledByParent: { writeRequiresMasterRead: false } } } : o)),
    });
    expect(spelledOff).toEqual({ object: 'pwr_note', hops: [{ object: 'pwr_note', field: 'account', master: 'pwr_account' }] });
    // `ownerMayEdit` likewise, and a detail below such a master names it, since the owner's edit of it is by read.
    expect(byObject.get('pwr_task')).toEqual({
      object: 'pwr_task',
      hops: [{ object: 'pwr_task', field: 'account', master: 'pwr_account' }],
      ownerMayEdit: true,
    });
    expect(byObject.get('pwr_task_line')).toEqual({
      object: 'pwr_task_line',
      hops: [
        { object: 'pwr_task_line', field: 'task', master: 'pwr_task' },
        { object: 'pwr_task', field: 'account', master: 'pwr_account' },
      ],
      ownerMayEditMasters: ['pwr_task'],
    });
    // Both keys declared together: the parse refuses the object, so it is named with that reason, never judged by either rule.
    const both = (sharing: object) => deriveParentWriteReachCases({
      objects: source.objects
        .filter((o) => o.name === 'pwr_account' || o.name === 'pwr_task')
        .map((o) => (o.name === 'pwr_task' ? { ...o, sharing: { controlledByParent: sharing } } : o)),
    })[0]!;
    const refused = both({ ownerMayEdit: true, writeRequiresMasterRead: true });
    expect(refused.excluded).toMatch(/^the object does not parse under the spec's ObjectSchema \(sharing\.controlledByParent\.ownerMayEdit: /);
    expect(refused).not.toHaveProperty('ownerMayEdit');
    expect(refused).not.toHaveProperty('writeRequiresMasterRead');
    // One of them spelled `false` beside the other is that other alone.
    expect(both({ ownerMayEdit: true, writeRequiresMasterRead: false })).toEqual(byObject.get('pwr_task'));
    expect(both({ ownerMayEdit: false, writeRequiresMasterRead: true })).toEqual({
      object: 'pwr_task',
      hops: [{ object: 'pwr_task', field: 'account', master: 'pwr_account' }],
      writeRequiresMasterRead: true,
    });
    // Named instead of probed.
    // [#23100] ADR-0055 §1 is the parse's rule now: two required masters and a
    // master derived through a required lookup are refused by `ObjectSchema`
    // itself, so the family names the parse's refusal rather than its own.
    expect(byObject.get('pwr_two_masters')!.excluded).toMatch(
      /^the object does not parse under the spec's ObjectSchema \(fields: Object 'pwr_two_masters' declares sharingModel 'controlled_by_parent' with 2 required `master_detail` fields/,
    );
    expect(byObject.get('pwr_no_master')!.excluded).toMatch(
      /^the object does not parse under the spec's ObjectSchema \(sharingModel: Object 'pwr_no_master' declares sharingModel 'controlled_by_parent' but no required `master_detail` field/,
    );
    expect(byObject.get('pwr_outside')!.excluded).toMatch(/^the master crm_elsewhere is not an object this app declares/);
    expect(byObject.get('pwr_loop_a')!.excluded).toMatch(/^the master chain re-enters pwr_loop_a \(a cycle\)/);
    expect(byObject.get('pwr_deep_0')!.excluded).toMatch(/^the master chain reaches 8 controlled_by_parent masters, the write gate's depth bound/);
    expect(byObject.get('pwr_deep_1')!.excluded).toMatch(/^the master chain reaches 8 controlled_by_parent masters/);
    expect(byObject.get('pwr_deep_2')!.excluded).toBeUndefined();
    expect(byObject.get('pwr_deep_2')!.hops).toHaveLength(8);
    expect(byObject.get('pwr_deep_2')!.hops.at(-1)).toEqual({ object: 'pwr_deep_9', field: 'up', master: 'pwr_account' });
    // [#23100] With its master_detail now `required: true` (the one shape ADR-0055 §1
    // admits), the detail itself needs a synthesized master, so the family names the
    // detail's own block — the same unsynthesizable master, reached one hop earlier.
    expect(byObject.get('pwr_badge_line')!.notDerivable).toMatch(
      /^the detail cannot be synthesized: required relational target "pwr_badge" is not synthesizable/,
    );
    expect(byObject.get('pwr_bad')!.excluded).toMatch(/^the object does not parse under the spec's ObjectSchema/);
  });
});

describe('runParentWriteReachProofs — the fixture app, booted with parentWriteReachSecurity', () => {
  let stack: VerifyStack;
  let report: ParentWriteReachReport;
  const app = defineStack(source as never) as unknown as typeof source;

  beforeAll(async () => {
    stack = await bootStack(app as never, { security: parentWriteReachSecurity(app) });
    report = await runParentWriteReachProofs(stack, app);
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  it('runs every persona: the three verifier personas, the one a writeRequiresMasterRead detail calls for, and one per declared position', () => {
    expect(report.door).toBe('user');
    expect(report.personas.map((p) => `${p.name} ${p.status}`)).toEqual([
      ...VERIFIERS.map((v) => `${v} run`), 'master-unreadable run', 'position:pwr_manager run', 'position:pwr_rep run',
    ]);
    // The server's own resolution of the sets each holds.
    expect(report.personas.find((p) => p.name === 'position:pwr_manager')!.permissionSets).toContain('pwr_manager');
    expect(report.personas.find((p) => p.name === 'master-all-records')!.permissionSets).toContain('verify_parent_write_master_all');
  });

  it('proves every single-level detail, for every persona, under a master chain another principal owns and one it owns', () => {
    // `pwr_contact`'s master is optional: these are its EXPLICIT-master records.
    for (const object of ['pwr_contract', 'pwr_quote', 'pwr_contact']) {
      expect(resultFor(report, object).status, formatParentWriteReachReport(report)).toBe('proven');
      for (const masters of ['other', 'own'] as const) {
        expect(shape(report, object, 'master-all-records', masters)).toEqual(ALL_ALLOWED);
        // The detail's own verbs, and the master readable but not editable: refused by the master.
        expect(shape(report, object, 'detail-only', masters)).toEqual(ALL_REFUSED);
        expect(reachOf(report, object, 'detail-only', masters).masterEdit).toBe('not-editable');
        // The master's all-records grant widens which rows, never which verbs.
        expect(shape(report, object, 'master-all-records-no-delete', masters)).toEqual(NO_DELETE);
      }
    }
  });

  it('judges a detail that declares writeRequiresMasterRead by READ on its master, and the same detail without the key by edit', () => {
    // [ADR-0055 §3 as amended, ruling A+] `pwr_note` is `pwr_quote` plus the key.
    expect(resultFor(report, 'pwr_note'), formatParentWriteReachReport(report)).toMatchObject({ status: 'proven', writeRequiresMasterRead: true });
    expect(resultFor(report, 'pwr_quote')).not.toHaveProperty('writeRequiresMasterRead');
    for (const masters of ['other', 'own'] as const) {
      // The persona that reads every account and edits none: the one the two rules answer differently.
      expect(shape(report, 'pwr_quote', 'detail-only', masters)).toEqual(ALL_REFUSED);
      expect(shape(report, 'pwr_note', 'detail-only', masters)).toEqual(ALL_ALLOWED);
      const reach = reachOf(report, 'pwr_note', 'detail-only', masters);
      expect(reach.masterRead).toBe('readable');
      // The edit of the master is not this detail's question, so it is not asked.
      expect(reach).not.toHaveProperty('masterEdit');
      expect(reach).not.toHaveProperty('masterAnswer');
      // The detail's own permission still binds: no delete grant, no delete.
      expect(shape(report, 'pwr_note', 'master-all-records-no-delete', masters)).toEqual(NO_DELETE);
      expect(shape(report, 'pwr_note', 'position:pwr_manager', masters)).toEqual(NO_DELETE);
    }
    const printed = formatParentWriteReachReport(report);
    expect(printed).toContain('✓ pwr_note (pwr_note.account → pwr_account) [writeRequiresMasterRead: ');
    expect(printed).toContain('✓ pwr_quote (pwr_quote.account → pwr_account)  held on');
  });

  it('probes a writeRequiresMasterRead detail under a master the persona cannot read, and every write is refused', () => {
    // Without the key an unreadable master is outside the family's reach and not probed; with it, it is the
    // refusal the rule makes. Both reasons a master is not read: no read grant on it (the verifier persona),
    // and a grant whose row scope leaves the row out (the rep, on another principal's account).
    const unreadable = [
      ...(['other', 'own'] as const).map((masters) => reachOf(report, 'pwr_note', 'master-unreadable', masters)),
      reachOf(report, 'pwr_note', 'position:pwr_rep', 'other'),
      ...(['other', 'own'] as const).map((masters) => reachOf(report, 'pwr_quote_memo', 'master-unreadable', masters)),
    ];
    for (const reach of unreadable) {
      expect(reach).toMatchObject({ masterRead: 'unreadable', grants: { edit: true, delete: true, create: true } });
      expect(reach.probes.map((p) => `${p.verb}${p.detailOwner ? `/${p.detailOwner}` : ''} ${p.expected} ${p.outcome}`)).toEqual(ALL_REFUSED);
      for (const p of reach.probes) {
        expect(p.answer).toMatchObject(
          p.verb === 'create'
            // The write gate's own verdict, on the detail.
            ? { kind: 'refused', status: 403, code: 'PERMISSION_DENIED', operation: 'insert' }
            // The persona's read does not return the record, so its write does not find it.
            : { kind: 'refused', status: 404, code: 'RECORD_NOT_FOUND' },
        );
      }
    }
    // The rep reads its own account, and there the same grants admit every write.
    expect(shape(report, 'pwr_note', 'position:pwr_rep', 'own')).toEqual(ALL_ALLOWED);
    // The persona writes the details that declare the key, the one that declares `ownerMayEdit`, and no other.
    expect(report.results.filter((r) => r.reaches.some((x) => x.persona === 'master-unreadable')).map((r) => r.object)).toEqual([
      'pwr_note', 'pwr_quote_memo', 'pwr_task',
    ]);
  });

  it('reads the key hop by hop: only the detail\'s own declaration changes its half', () => {
    // `pwr_note_line` declares nothing: it needs edit on its note, and the note's own write needs read on the account.
    expect(resultFor(report, 'pwr_note_line').status, formatParentWriteReachReport(report)).toBe('proven');
    // `pwr_quote_memo` needs read on its quote, whose own edit needs edit on the account.
    expect(resultFor(report, 'pwr_quote_memo').status, formatParentWriteReachReport(report)).toBe('proven');
    for (const masters of ['other', 'own'] as const) {
      expect(reachOf(report, 'pwr_note_line', 'detail-only', masters)).toMatchObject({ masterRead: 'readable', masterEdit: 'editable' });
      expect(shape(report, 'pwr_note_line', 'detail-only', masters)).toEqual(ALL_ALLOWED);
      expect(shape(report, 'pwr_quote_memo', 'detail-only', masters)).toEqual(ALL_ALLOWED);
      // The same persona, the same quote, a detail without the key.
      expect(shape(report, 'pwr_quote_line', 'detail-only', masters)).toEqual(ALL_REFUSED);
    }
    // A memo that names no quote belongs to no master, and the key does not reach it: the owner rule.
    const none = resultFor(report, 'pwr_quote_memo').reaches.find((x) => x.persona === 'master-unreadable' && x.masters === 'none')!;
    expect(none).toMatchObject({ masterRead: 'none', unreadableDetails: ['other'] });
    expect(none.probes.map((p) => `${p.verb}${p.detailOwner ? `/${p.detailOwner}` : ''} ${p.expected} ${p.outcome}`)).toEqual([
      'edit/own allowed held', 'delete/own allowed held', 'create allowed held',
    ]);
  });

  it("judges an ownerMayEdit detail's own-record edit by READ on its master, and every other write by edit", () => {
    // [ADR-0055 §3 as amended, ruling 6398566164] `pwr_task` is `pwr_quote` plus the key.
    expect(resultFor(report, 'pwr_task'), formatParentWriteReachReport(report)).toMatchObject({ status: 'proven', ownerMayEdit: true });
    expect(resultFor(report, 'pwr_quote')).not.toHaveProperty('ownerMayEdit');
    for (const masters of ['other', 'own'] as const) {
      // Reads every account, edits none: only the edit of the record it owns is admitted, and it is not a delete.
      expect(shape(report, 'pwr_task', 'detail-only', masters)).toEqual([
        'edit/other refused held', 'delete/other refused held', 'edit/own allowed held', 'delete/own refused held', 'create refused held',
      ]);
      const reach = reachOf(report, 'pwr_task', 'detail-only', masters);
      expect(reach).toMatchObject({ masterRead: 'readable', masterEdit: 'not-editable' });
      expect(reach.probes.find((p) => p.verb === 'edit' && p.detailOwner === 'own')!.answer).toMatchObject({ kind: 'written' });
      // An editor of the master writes as it always did.
      expect(shape(report, 'pwr_task', 'master-all-records', masters)).toEqual(ALL_ALLOWED);
      expect(shape(report, 'pwr_task', 'master-all-records-no-delete', masters)).toEqual(NO_DELETE);
    }
    expect(formatParentWriteReachReport(report)).toContain('✓ pwr_task (pwr_task.account → pwr_account) [ownerMayEdit: ');
  });

  it("probes an ownerMayEdit detail's own-record edit under a master the owner cannot read, and it is refused", () => {
    // That edit alone: every other write there needs edit on the master, and an unreadable master stays outside
    // the family's reach. No read grant on the account, and a grant whose row scope leaves it out.
    for (const reach of [
      ...(['other', 'own'] as const).map((masters) => reachOf(report, 'pwr_task', 'master-unreadable', masters)),
      reachOf(report, 'pwr_task', 'position:pwr_rep', 'other'),
    ]) {
      expect(reach).toMatchObject({ masterRead: 'unreadable', grants: { edit: true, delete: true, create: true } });
      expect(reach).not.toHaveProperty('masterEdit');
      expect(reach.probes).toHaveLength(1);
      expect(reach.probes[0]).toMatchObject({ verb: 'edit', detailOwner: 'own', expected: 'refused', outcome: 'held', answer: { status: 404, code: 'RECORD_NOT_FOUND' } });
    }
    expect(shape(report, 'pwr_task', 'position:pwr_rep', 'own')).toEqual(ALL_ALLOWED);
  });

  it('does not carry ownerMayEdit down a chain, nor to an object whose records have no owner', () => {
    // The detail-only persona owns the task of its own chain, so its empty update of the task is admitted on
    // read; a line under it still needs edit on the account, and is refused.
    expect(resultFor(report, 'pwr_task_line').status, formatParentWriteReachReport(report)).toBe('proven');
    for (const masters of ['other', 'own'] as const) {
      expect(shape(report, 'pwr_task_line', 'detail-only', masters)).toEqual(ALL_REFUSED);
      expect(shape(report, 'pwr_task_line', 'master-all-records', masters)).toEqual(ALL_ALLOWED);
    }
    // The update that settled it: the task's where another principal owns it, the account's where the persona does.
    expect(reachOf(report, 'pwr_task_line', 'detail-only', 'other')).toMatchObject({ masterEdit: 'not-editable', masterAnswer: { object: 'pwr_task' } });
    expect(reachOf(report, 'pwr_task_line', 'detail-only', 'own')).toMatchObject({ masterEdit: 'not-editable', masterAnswer: { object: 'pwr_account' } });

    const slip = resultFor(report, 'pwr_slip');
    expect(slip.status, formatParentWriteReachReport(report)).toBe('proven');
    expect(slip).not.toHaveProperty('ownerMayEdit');
    expect(slip.reaches.some((x) => x.persona === 'master-unreadable')).toBe(false);
    expect(shape(report, 'pwr_slip', 'detail-only', 'other')).toEqual(['edit/other refused held', 'delete/other refused held', 'create refused held']);
  });

  it("reads hotcrm's contract shape: the manager writes another's contract through the account, never deletes it; the rep's object gate stands", () => {
    // The account is another principal's; the manager edits it by the all-records grant alone.
    const other = reachOf(report, 'pwr_contract', 'position:pwr_manager', 'other');
    expect(other).toMatchObject({ masterRead: 'readable', masterEdit: 'editable', grants: { edit: true, delete: false, create: true } });
    expect(shape(report, 'pwr_contract', 'position:pwr_manager', 'other')).toEqual(NO_DELETE);
    // A refusal is the platform's authorization refusal for the detail.
    expect(other.probes.find((p) => p.verb === 'delete')!.answer).toMatchObject({
      kind: 'refused', status: 403, code: 'PERMISSION_DENIED', object: 'pwr_contract', operation: 'delete',
    });
    // The rep cannot read another's account, so that chain is outside its reach, and named.
    expect(reachOf(report, 'pwr_contract', 'position:pwr_rep', 'other')).toMatchObject({ masterRead: 'unreadable', probes: [] });
    // On its own account the rep edits the master and is still refused the contract: the object gate.
    expect(reachOf(report, 'pwr_contract', 'position:pwr_rep', 'own')).toMatchObject({ masterEdit: 'editable', grants: { edit: false, delete: false, create: false } });
    expect(shape(report, 'pwr_contract', 'position:pwr_rep', 'own')).toEqual(ALL_REFUSED);
    expect(shape(report, 'pwr_quote', 'position:pwr_rep', 'own')).toEqual(NO_DELETE);
  });

  it('proves a two-level detail whose master the persona edits, for every persona, as the quote\'s own write answers', () => {
    // ADR-0055's amendment: the write gate walks the chain hop by hop, and a
    // detail whose whole chain is reachable stays writable. Since the
    // maintainer's ruling A on #23093 the hop judges the quote by the
    // composition its own write is judged by, so a quote line agrees with the
    // same persona's update of the quote, its own chain included.
    const r = resultFor(report, 'pwr_quote_line');
    expect(r.status, formatParentWriteReachReport(report)).toBe('proven');
    for (const masters of ['other', 'own'] as const) {
      const reach = reachOf(report, 'pwr_quote_line', 'master-all-records', masters);
      expect(reach.masterEdit).toBe('editable');
      // Admitted, and the record shows each write landed (the family's own read-back).
      expect(shape(report, 'pwr_quote_line', 'master-all-records', masters)).toEqual(ALL_ALLOWED);
      for (const p of reach.probes) expect(p.answer).toMatchObject({ kind: 'written' });
      // Where the conjunction refuses, the refusal still holds.
      expect(shape(report, 'pwr_quote_line', 'detail-only', masters)).toEqual(ALL_REFUSED);
    }
    expect(formatParentWriteReachReport(report)).toContain('✓ pwr_quote_line (pwr_quote_line.quote → pwr_quote, pwr_quote.account → pwr_account)  held on');
  });

  it('proves an optional master\'s NULL-master records by their owner rule: owner or Modify All on the detail, never a master', () => {
    // [ADR-0055 §3 as amended] The records name no account, so no master is
    // read or edited; each persona edits and deletes the one it owns, and the
    // one another principal owns only where it reads it (View All or Modify
    // All on the detail), and creates one naming no account.
    expect(resultFor(report, 'pwr_contact').status, formatParentWriteReachReport(report)).toBe('proven');
    const none = (persona: string) => {
      const r = resultFor(report, 'pwr_contact').reaches.find((x) => x.persona === persona && x.masters === 'none');
      if (!r) throw new Error(`no null-master reach for ${persona}`);
      return r;
    };
    const nullShape = (persona: string) =>
      none(persona).probes.map((p) => `${p.verb}${p.detailOwner ? `/${p.detailOwner}` : ''} ${p.expected} ${p.outcome}`);
    // The verifier personas hold neither View All nor Modify All on the detail:
    // another's record is outside their reach, their own is theirs — whatever
    // they may do to an account (the detail-only persona edits none).
    for (const persona of ['master-all-records', 'detail-only']) {
      expect(none(persona)).toMatchObject({ masterRead: 'none', unreadableDetails: ['other'] });
      expect(none(persona).masterEdit).toBeUndefined();
      expect(nullShape(persona)).toEqual(['edit/own allowed held', 'delete/own allowed held', 'create allowed held']);
    }
    // The detail's own verbs still bind: no delete grant, no delete.
    expect(nullShape('master-all-records-no-delete')).toEqual(['edit/own allowed held', 'delete/own refused held', 'create allowed held']);
    // View All on the detail READS another's record and does not write it: the owner rule refuses, attributed to the detail.
    expect(nullShape('position:pwr_manager')).toEqual([
      'edit/other refused held', 'delete/other refused held', 'edit/own allowed held', 'delete/own allowed held', 'create allowed held',
    ]);
    for (const p of none('position:pwr_manager').probes.filter((x) => x.detailOwner === 'other')) {
      expect(p.answer).toMatchObject({ kind: 'refused', status: 403, code: 'PERMISSION_DENIED', object: 'pwr_contact', operation: OPERATION_OF[p.verb] });
    }
    // Modify All on the detail writes every record that names no master.
    expect(nullShape('position:pwr_rep')).toEqual([
      'edit/other allowed held', 'delete/other allowed held', 'edit/own allowed held', 'delete/own allowed held', 'create allowed held',
    ]);
    expect(formatParentWriteReachReport(report)).toContain('✓ pwr_contact (pwr_contact.account → pwr_account)  held on');
  });

  it('counts every reach and write, and every object is proven', () => {
    expect(report.summary).toEqual({
      objects: 10,
      probed: 10,
      proven: 10,
      contradicted: 0,
      failed: 0,
      inconclusive: 0,
      excluded: 0,
      notDerivable: 0,
      personas: { run: 6, notRun: 0 },
      // Four objects that declare neither key: 4 objects × 5 personas × 2 master chains, the rep's four chains another
      // principal owns outside its reach (36 probed, two edits, two deletes and
      // a create each), plus pwr_contact's 5 null-master reaches: 7 records read
      // and written (one each for the three verifier personas, two each for the
      // manager and the rep) and 5 creates: 41 reaches, 79 edits, 79 deletes.
      // `pwr_note_line`, without the key too: 10 chains, the rep's one unread.
      // `pwr_note`, with it: 6 personas × 2 chains, the unread ones probed
      // (12 reaches, 24 records); `pwr_quote_memo` the same, plus 6 null-master
      // reaches: one record each for the four verifier personas, who read
      // their own, none for the manager or the rep, granted no memo, and 6 creates.
      // `pwr_task`, with `ownerMayEdit`: 6 personas × 2 chains; under the 3
      // unread ones the owner's edit alone (12 reaches, 21 edits, 18 deletes,
      // 9 creates). `pwr_task_line`: 10 chains, the manager's two (granted no
      // task) and the rep's one unread. `pwr_slip`: 10 chains, the rep's one
      // unread, one record each, since its records have no owner.
      reaches: { probed: 108, unreadable: 9, unmeasured: 0 },
      probes: { edit: 193, delete: 190, create: 105 },
      held: 488,
      contradictions: 0,
      unattributed: 0,
      faults: 0,
      notRun: 0,
      hardFailures: 0,
    });
  });
});

/**
 * The negative and attribution controls. `pwc_signed`'s hooks refuse every
 * edit and delete with the platform's own envelope (`403 PERMISSION_DENIED`,
 * `details` naming the write), whoever writes and whatever the master says;
 * `pwc_frozen`'s hook refuses every edit of the MASTER that way, so its edit
 * reads refused while nothing stops a write of its details; `pwc_locked`'s
 * refuse an edit with that envelope naming ANOTHER object, and a delete with
 * the app's own code. `pwc_open` declares `writeRequiresMasterRead`, and the
 * run's write gate is broken for it alone: it admits every write, unasked.
 * `pwc_owned` declares `ownerMayEdit`, and the run admits every EDIT of it,
 * whoever owns the record and whatever the persona reads.
 */
const deny = (code: string, status: number, details?: { operation: string; object: string }) => async () => {
  throw Object.assign(new Error(`refused by the app (${code})`), { code, status, ...(details ? { details } : {}) });
};
const controlSource = {
  manifest: { id: 'com.example.parent-write-reach-controls', namespace: 'pwc', version: '0.0.1', type: 'app', name: 'Parent Write Reach Controls' },
  objects: [
    { name: 'pwc_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name', required: true } } },
    {
      name: 'pwc_signed',
      label: 'Signed',
      sharingModel: 'controlled_by_parent',
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwc_account' }, title: { type: 'text', label: 'Title' } },
    },
    {
      name: 'pwc_locked',
      label: 'Locked',
      sharingModel: 'controlled_by_parent',
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwc_account' }, title: { type: 'text', label: 'Title' } },
    },
    { name: 'pwc_frozen', label: 'Frozen', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name', required: true } } },
    {
      name: 'pwc_frozen_line',
      label: 'Frozen line',
      sharingModel: 'controlled_by_parent',
      fields: { frozen: { type: 'master_detail', required: true, label: 'Frozen', reference: 'pwc_frozen' }, title: { type: 'text', label: 'Title' } },
    },
    {
      name: 'pwc_open',
      label: 'Open',
      sharingModel: 'controlled_by_parent',
      sharing: BY_MASTER_READ,
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwc_account' }, title: { type: 'text', label: 'Title' } },
    },
    {
      name: 'pwc_owned',
      label: 'Owned',
      sharingModel: 'controlled_by_parent',
      sharing: OWNER_MAY_EDIT,
      fields: { account: { type: 'master_detail', required: true, label: 'Account', reference: 'pwc_account' }, title: { type: 'text', label: 'Title' } },
    },
  ],
  hooks: [
    // Update and delete only: the fixtures are seeded through a door that
    // runs hooks, so an insert refusal would refuse the fixtures too.
    {
      name: 'pwc_signed_refuses_an_edit',
      object: 'pwc_signed',
      events: ['beforeUpdate'],
      handler: deny('PERMISSION_DENIED', 403, { operation: 'update', object: 'pwc_signed' }),
    },
    {
      name: 'pwc_signed_refuses_a_delete',
      object: 'pwc_signed',
      events: ['beforeDelete'],
      handler: deny('PERMISSION_DENIED', 403, { operation: 'delete', object: 'pwc_signed' }),
    },
    {
      name: 'pwc_locked_refuses_an_edit_naming_the_account',
      object: 'pwc_locked',
      events: ['beforeUpdate'],
      handler: deny('PERMISSION_DENIED', 403, { operation: 'update', object: 'pwc_account' }),
    },
    {
      name: 'pwc_frozen_refuses_every_edit',
      object: 'pwc_frozen',
      events: ['beforeUpdate'],
      handler: deny('PERMISSION_DENIED', 403, { operation: 'update', object: 'pwc_frozen' }),
    },
    {
      name: 'pwc_locked_refuses_a_delete_with_its_own_code',
      object: 'pwc_locked',
      events: ['beforeDelete'],
      handler: deny('RECORD_LOCKED', 409),
    },
  ],
};

describe('runParentWriteReachProofs — NEGATIVE and ATTRIBUTION controls', () => {
  let stack: VerifyStack;
  let unasked = 0;
  let unaskedEdits = 0;
  let report: ParentWriteReachReport;
  const app = defineStack(controlSource as never) as unknown as typeof controlSource;

  beforeAll(async () => {
    const security = parentWriteReachSecurity(app);
    // The write gate as the plugin's own middleware calls it. A gate that only
    // stopped asking would still leave the write refused: the engine's own
    // reference check reads the master as the caller, and answers a value it
    // cannot read 400 VALIDATION_FAILED. So this one admits the write as the
    // system, which that check exempts: the hole the family exists to catch.
    type Gate = (permissionSets: unknown, object: string, operation: string, opCtx: { context?: object }, context: unknown) => Promise<void>;
    const gated = security as unknown as { assertControlledByParentWrite: Gate };
    const gate = gated.assertControlledByParentWrite.bind(security);
    gated.assertControlledByParentWrite = async (permissionSets, object, operation, opCtx, context) => {
      const ownedEdit = object === 'pwc_owned' && operation === 'update';
      if (object !== 'pwc_open' && !ownedEdit) return gate(permissionSets, object, operation, opCtx, context);
      if (ownedEdit) unaskedEdits++;
      else unasked++;
      opCtx.context = { ...opCtx.context, isSystem: true };
    };
    // A record under an unread master is hidden from its owner too, and the
    // write path asks that before the gate. For `pwc_owned` that question is
    // answered as the system, so the owner's edit reaches the broken gate.
    type PreImage = (opCtx: { object: string; operation: string; context?: object }, id: unknown) => Promise<unknown>;
    const imaged = security as unknown as { getCallerPreImage: PreImage };
    const preImage = imaged.getCallerPreImage.bind(security);
    imaged.getCallerPreImage = (opCtx, id) =>
      opCtx.object === 'pwc_owned' && opCtx.operation === 'update'
        ? preImage({ ...opCtx, context: { ...opCtx.context, isSystem: true } }, id)
        : preImage(opCtx, id);
    stack = await bootStack(app as never, { security });
    report = await runParentWriteReachProofs(stack, app);
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  it('NEGATIVE CONTROL: with writeRequiresMasterRead, a write admitted under a master the persona cannot read is reported contradicted', () => {
    // The control ran: the broken gate was reached.
    expect(unasked).toBeGreaterThan(0);
    const r = resultFor(report, 'pwc_open');
    expect(r.status, formatParentWriteReachReport(report)).toBe('contradicted');
    for (const masters of ['other', 'own'] as const) {
      const reach = reachOf(report, 'pwc_open', 'master-unreadable', masters);
      expect(reach.masterRead).toBe('unreadable');
      expect(shape(report, 'pwc_open', 'master-unreadable', masters)).toEqual([
        // The record itself is still hidden from the persona, whatever the gate does.
        'edit/other refused held', 'delete/other refused held', 'edit/own refused held', 'delete/own refused held',
        'create refused contradicted',
      ]);
      expect(reach.probes.find((p) => p.verb === 'create')!.detail).toMatch(/cannot read its master pwc_account \(.*\), and the create was admitted$/);
      // A persona that reads the master is right to be admitted: the hole is the unread master's alone.
      expect(shape(report, 'pwc_open', 'detail-only', masters)).toEqual(ALL_ALLOWED);
    }
  });

  it('NEGATIVE CONTROL: with ownerMayEdit, an edit admitted for a non-owner who cannot edit the master, or for an owner who cannot read it, is reported contradicted', () => {
    // The control ran: the broken gate was reached.
    expect(unaskedEdits).toBeGreaterThan(0);
    expect(resultFor(report, 'pwc_owned').status, formatParentWriteReachReport(report)).toBe('contradicted');
    for (const masters of ['other', 'own'] as const) {
      // Reads the master, edits it not: its own record's edit is right, another's is the hole.
      expect(shape(report, 'pwc_owned', 'detail-only', masters)).toEqual([
        'edit/other refused contradicted', 'delete/other refused held', 'edit/own allowed held', 'delete/own refused held', 'create refused held',
      ]);
      expect(reachOf(report, 'pwc_owned', 'detail-only', masters).probes[0]!.detail).toMatch(/was refused an edit of its master pwc_account, and the edit was admitted$/);
      // Owns the record, reads no account.
      expect(shape(report, 'pwc_owned', 'master-unreadable', masters)).toEqual(['edit/own refused contradicted']);
      expect(reachOf(report, 'pwc_owned', 'master-unreadable', masters).probes[0]!.detail).toMatch(/cannot read its master pwc_account \(.*\), and the edit was admitted$/);
      // An editor of the master is right to be admitted.
      expect(shape(report, 'pwc_owned', 'master-all-records', masters)).toEqual(ALL_ALLOWED);
    }
  });

  it('NEGATIVE CONTROL: a detail refusing with the platform code where its master is editable is reported contradicted', () => {
    const r = resultFor(report, 'pwc_signed');
    expect(r.status, formatParentWriteReachReport(report)).toBe('contradicted');
    for (const masters of ['other', 'own'] as const) {
      expect(shape(report, 'pwc_signed', 'master-all-records', masters)).toEqual([
        'edit/other allowed contradicted', 'delete/other allowed contradicted',
        'edit/own allowed contradicted', 'delete/own allowed contradicted',
        'create allowed held',
      ]);
      // Where the conjunction refuses too, the same refusal holds.
      expect(shape(report, 'pwc_signed', 'detail-only', masters)).toEqual(ALL_REFUSED);
    }
  });

  it('NEGATIVE CONTROL: details admitted under a master whose own edit is refused are reported contradicted', () => {
    const r = resultFor(report, 'pwc_frozen_line');
    expect(r.status, formatParentWriteReachReport(report)).toBe('contradicted');
    for (const masters of ['other', 'own'] as const) {
      const reach = reachOf(report, 'pwc_frozen_line', 'master-all-records', masters);
      expect(reach).toMatchObject({ masterEdit: 'not-editable', masterAnswer: { code: 'PERMISSION_DENIED', object: 'pwc_frozen', operation: 'update' } });
      expect(shape(report, 'pwc_frozen_line', 'master-all-records', masters)).toEqual([
        'edit/other refused contradicted', 'delete/other refused contradicted',
        'edit/own refused contradicted', 'delete/own refused contradicted',
        'create refused contradicted',
      ]);
      for (const p of reach.probes) expect(p.detail).toMatch(/was refused an edit of its master pwc_frozen, and the (edit|delete|create) was admitted$/);
    }
    // The four negative controls, and nothing else, are the run's hard failures.
    expect(report.summary).toMatchObject({ contradicted: 4, failed: 0, hardFailures: 4 });
  });

  it("ATTRIBUTION CONTROL: an app's own refusal is never read as the platform's, held or contradicted", () => {
    const r = resultFor(report, 'pwc_locked');
    expect(r.status, formatParentWriteReachReport(report)).toBe('inconclusive');
    for (const masters of ['other', 'own'] as const) {
      // Expected allowed, and refused — naming another object, or with the app's own code: unattributed.
      expect(shape(report, 'pwc_locked', 'master-all-records', masters)).toEqual([
        'edit/other allowed unattributed', 'delete/other allowed unattributed',
        'edit/own allowed unattributed', 'delete/own allowed unattributed',
        'create allowed held',
      ]);
      const probes = reachOf(report, 'pwc_locked', 'master-all-records', masters).probes;
      for (const p of probes.filter((x) => x.verb === 'edit')) {
        expect(p.answer).toMatchObject({ kind: 'refused', status: 403, code: 'PERMISSION_DENIED', object: 'pwc_account', operation: 'update' });
        expect(p.detail).toMatch(/^refused for another reason: PERMISSION_DENIED \(403\) naming update on pwc_account/);
      }
      for (const p of probes.filter((x) => x.verb === 'delete')) {
        expect(p.answer).toMatchObject({ kind: 'refused', status: 409, code: 'RECORD_LOCKED' });
        expect(p.detail).toMatch(/^refused for another reason: RECORD_LOCKED \(409\)/);
      }
    }
    expect(r.reaches.flatMap((x) => x.probes).some((p) => p.outcome === 'contradicted')).toBe(false);
  });
});

describe('runParentWriteReachProofs — behind an organization wall with invite-only membership', () => {
  const POLICY_ENV = 'OS_AUTH_MEMBERSHIP_POLICY';
  const policyBefore = process.env[POLICY_ENV];
  const SYS = { context: { isSystem: true } };
  // Two details of the controls above, in one app: `pwc_signed` without its
  // hooks is sound, and `pwc_frozen_line` is the planted contradiction (its
  // master refuses every edit, and nothing stops a write of the line).
  const kept = ['pwc_account', 'pwc_signed', 'pwc_frozen', 'pwc_frozen_line'];
  const app = defineStack({
    ...controlSource,
    objects: controlSource.objects.filter((o) => kept.includes(o.name)),
    hooks: controlSource.hooks.filter((h) => h.object === 'pwc_frozen'),
  } as never) as unknown as typeof controlSource;
  let stack: VerifyStack;
  let organizationId: string;
  let report: ParentWriteReachReport;
  let fixtureOrganizations: unknown[];
  let members: Array<Record<string, unknown>>;

  beforeAll(async () => {
    process.env[POLICY_ENV] = 'invite-only';
    stack = await bootStack(app as never, { multiTenant: 'posture-only', security: parentWriteReachSecurity(app) });
    // The stand-in wall bootstraps no organization: the admin makes one.
    const created = await stack.apiAs(await stack.signIn(), 'POST', '/auth/organization/create', { name: 'Pwc', slug: 'pwc' });
    expect(created.status, await created.clone().text()).toBeLessThan(300);
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    organizationId = String((await ql.find('sys_organization', { where: { slug: 'pwc' } }, SYS))[0].id);
    report = await runParentWriteReachProofs(stack, app);
    fixtureOrganizations = [
      ...(await stack.rows('pwc_account')), ...(await stack.rows('pwc_frozen')), ...(await stack.rows('pwc_frozen_line')),
    ].map((r) => r.organization_id);
    const users = await ql.find('sys_user', { where: { email: { $contains: 'verify-parent-write' } } }, SYS);
    members = await ql.find('sys_member', { where: { user_id: { $in: users.map((u: { id: string }) => u.id) } } }, SYS);
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
    if (policyBefore === undefined) delete process.env[POLICY_ENV];
    else process.env[POLICY_ENV] = policyBefore;
  });

  it("runs every persona as a member of the admin's organization, over fixtures that organization owns", () => {
    expect(stack.tenancy()).toMatchObject({ posture: 'isolated', degraded: false });
    expect(report.personas.map((p) => `${p.name} ${p.status}`), formatParentWriteReachReport(report)).toEqual(VERIFIERS.map((v) => `${v} run`));
    // The three verifier personas and the family's owner.
    expect(members.map((m) => [m.organization_id, m.role])).toEqual(Array.from({ length: 4 }, () => [organizationId, 'member']));
    expect(fixtureOrganizations.length).toBeGreaterThan(0);
    expect(new Set(fixtureOrganizations)).toEqual(new Set([organizationId]));
  });

  it('proves a sound detail', () => {
    expect(resultFor(report, 'pwc_signed').status, formatParentWriteReachReport(report)).toBe('proven');
    for (const masters of ['other', 'own'] as const) {
      expect(shape(report, 'pwc_signed', 'master-all-records', masters)).toEqual(ALL_ALLOWED);
      expect(shape(report, 'pwc_signed', 'detail-only', masters)).toEqual(ALL_REFUSED);
    }
  });

  it('NEGATIVE CONTROL: still reports a detail admitted under a master whose edit is refused, and counts it alone', () => {
    expect(resultFor(report, 'pwc_frozen_line').status, formatParentWriteReachReport(report)).toBe('contradicted');
    expect(report.summary).toMatchObject({ proven: 1, contradicted: 1, failed: 0, hardFailures: 1 });
  });
});

describe('runParentWriteReachProofs — a stack booted without parentWriteReachSecurity', () => {
  let stack: VerifyStack;
  let report: ParentWriteReachReport;
  // The single-level objects without `writeRequiresMasterRead` or `ownerMayEdit`, so every probe this stack answers is one the
  // engine agrees with, and no detail calls for the fourth verifier persona.
  const left = new Set(['pwr_quote_line', 'pwr_note', 'pwr_note_line', 'pwr_quote_memo', 'pwr_task', 'pwr_task_line', 'pwr_slip']);
  const singleLevel = {
    ...source,
    objects: source.objects.filter((o) => !left.has(o.name)),
    permissions: source.permissions.map((set) => ({
      ...set,
      objects: Object.fromEntries(Object.entries(set.objects).filter(([name]) => !left.has(name))),
    })),
  };
  const app = defineStack(singleLevel as never) as unknown as typeof source;

  beforeAll(async () => {
    stack = await bootStack(app as never);
    report = await runParentWriteReachProofs(stack, app);
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  it('reports the verifier personas not run, with the reason, and counts them; the position personas still run', () => {
    expect(report.personas.map((p) => `${p.name} ${p.status}`)).toEqual([
      'position:pwr_manager run', 'position:pwr_rep run', ...VERIFIERS.map((v) => `${v} not-run`),
    ]);
    for (const p of report.personas.filter((x) => x.kind === 'verifier')) {
      expect(p.reason).toMatch(/the server does not resolve it for the persona: boot the stack with `parentWriteReachSecurity\(config\)`/);
    }
    expect(report.summary).toMatchObject({ proven: 3, contradicted: 0, personas: { run: 2, notRun: 3 }, hardFailures: 3 });
    expect(formatParentWriteReachReport(report)).toContain('⛔ persona master-all-records NOT RUN');
  });
});
