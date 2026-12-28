// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The read-only audit. Crossing `sys_user.manager_id`
// rows that predate the write gate are not retracted by it, and the
// read screens that neutralize them say nothing about them.
//
// POSITIVE CONTROL DISCIPLINE. Every "the audit reports nothing" assertion here
// runs on `bench()` — the SAME fixture that, with `crossing: true`, produces a
// finding. An audit that reported nothing because it was broken would pass a
// silence assertion on any fixture; it cannot pass one whose only difference is
// the row that must be found.
import { describe, it, expect } from 'vitest';
import {
  auditCrossingManagerLinks,
  formatCrossingManagerAuditReport,
  type CrossingManagerAuditResult,
} from './crossing-manager-audit.js';
import { hierarchyWorld } from './hierarchy-world.fixture.js';
import type { ResolverEngine } from './resolver.js';

const ORG_A = 'org_acme';
const ORG_B = 'org_rival';
const ORG_GROUP = 'org_group';

interface BenchOptions {
  /** Point orgB's user at orgA's manager — the row the audit MUST report. */
  crossing?: boolean;
  users?: Array<{ id: string; manager_id: string | null }>;
  members?: Array<{ id?: string; user_id: string; organization_id: string | null }>;
  /** Make the identity read throw — a deployment with no reachable sys_user. */
  breakUsers?: boolean;
}

/**
 * Membership bench (mirrors `manager-chain-org-gate.test.ts` so the audit and
 * the gate are judged against the same population):
 *   amgr, arep ∈ orgA          — the same-org control pair
 *   brep       ∈ orgB          — the crossing target
 *   gcfo       ∈ {group, orgA} — multi-org: a group officer holding a plant seat
 *   ghost      ∈ (none)        — unplaced, never provably elsewhere
 */
function bench(opts: BenchOptions = {}): ResolverEngine & { reads: string[] } {
  const users = opts.users ?? [
    { id: 'amgr', manager_id: null as string | null },
    { id: 'arep', manager_id: 'amgr' },
    { id: 'brep', manager_id: opts.crossing ? 'amgr' : null },
    { id: 'gcfo', manager_id: 'amgr' },
    { id: 'ghost', manager_id: 'amgr' },
  ];
  const members = opts.members ?? [
    { user_id: 'amgr', organization_id: ORG_A },
    { user_id: 'arep', organization_id: ORG_A },
    { user_id: 'brep', organization_id: ORG_B },
    { user_id: 'gcfo', organization_id: ORG_GROUP },
    { user_id: 'gcfo', organization_id: ORG_A },
  ];
  const { engine, reads } = hierarchyWorld({ sys_user: users, sys_member: members });
  return {
    reads,
    find: (object, query) => (opts.breakUsers && object === 'sys_user'
      ? Promise.reject(new Error('no such table: sys_user'))
      : engine.find(object, query)),
  };
}

const findingFor = (r: CrossingManagerAuditResult, userId: string) =>
  r.findings.find((f) => f.userId === userId);

describe('crossing-manager audit — the positive control', () => {
  it('REPORTS the crossing link, and the same bench without it reports nothing', async () => {
    const crossing = await auditCrossingManagerLinks(bench({ crossing: true }));
    expect(crossing.findings.map((f) => [f.userId, f.managerId])).toEqual([['brep', 'amgr']]);
    expect(crossing.findings[0]!.userOrganizationIds).toEqual([ORG_B]);
    expect(crossing.findings[0]!.managerOrganizationIds).toEqual([ORG_A]);

    // The control: the ONLY difference is brep's manager_id. Silence here is
    // meaningful precisely because the assertion above proves the audit is not
    // silent by construction.
    const clean = await auditCrossingManagerLinks(bench({ crossing: false }));
    expect(clean.findings).toEqual([]);
    expect(clean.available).toBe(true);
    expect(clean.truncated).toBe(false);
  });

  it('admits the in-org pair, the multi-org officer and the unplaced user on the SAME run that reports brep', async () => {
    const r = await auditCrossingManagerLinks(bench({ crossing: true }));
    // arep ∈ orgA under amgr ∈ orgA — shares an org.
    expect(findingFor(r, 'arep')).toBeUndefined();
    // gcfo ∈ {group, orgA} under amgr ∈ orgA — "share AN org", not "THE org".
    expect(findingFor(r, 'gcfo')).toBeUndefined();
    // ghost holds no membership row — absence of evidence is never a crossing.
    expect(findingFor(r, 'ghost')).toBeUndefined();
    expect(r.scanned).toBe(5);
    expect(r.withManager).toBe(4);
  });
});

describe('crossing-manager audit — per-row consumer attribution, not a count', () => {
  it('names BOTH consumers, and the person each consequence lands on', async () => {
    const r = await auditCrossingManagerLinks(bench({ crossing: true }));
    const f = findingFor(r, 'brep')!;
    // The hierarchy depth shrinks what the MANAGER sees; the approval step is short of an approver for the REPORT.
    expect(f.consumers.map((c) => [c.consumer, c.affectedUserId])).toEqual([['own_and_reports', 'amgr'], ['approval_manager', 'brep']]);
  });

  it('spells both effects out with the real ids, so one log line is actionable alone', async () => {
    const r = await auditCrossingManagerLinks(bench({ crossing: true }));
    const f = findingFor(r, 'brep')!;
    const [hierarchy, approvals] = f.consumers;
    expect(hierarchy!.effect).toContain('org chart');
    expect(hierarchy!.effect).toContain('brep');
    expect(hierarchy!.effect).toContain('amgr');
    expect(approvals!.effect).toContain('opens no slot for amgr on a request of brep');
    expect(approvals!.effect).toContain('onEmptyApprovers');
  });
});

describe('crossing-manager audit — the class that becomes crossing later', () => {
  it('REPORTS a link made crossing by a sys_member removal that never touched sys_user', async () => {
    // gcfo was {group, orgA} under amgr ∈ orgA — compliant when written. Drop
    // the orgA seat and nothing about `sys_user` changes, but the link now
    // crosses. The audit judges CURRENT state, so it catches it.
    const engine = bench({
      members: [
        { user_id: 'amgr', organization_id: ORG_A },
        { user_id: 'gcfo', organization_id: ORG_GROUP },
      ],
      users: [
        { id: 'amgr', manager_id: null },
        { id: 'gcfo', manager_id: 'amgr' },
      ],
    });
    const r = await auditCrossingManagerLinks(engine);
    expect(r.findings.map((f) => f.userId)).toEqual(['gcfo']);
    expect(r.findings[0]!.userOrganizationIds).toEqual([ORG_GROUP]);
  });

  it('stays SILENT when the removal strips the last membership — the predicate boundary, not a bug', async () => {
    // Same story, one row further: gcfo now holds no membership at all. An
    // empty set is absence of evidence, so nobody is provably elsewhere. The
    // audit draws exactly the boundary the write gate and read screen draw —
    // reporting more than the platform refuses would hand operators a worklist
    // of rows it considers fine.
    const engine = bench({
      members: [{ user_id: 'amgr', organization_id: ORG_A }],
      users: [
        { id: 'amgr', manager_id: null },
        { id: 'gcfo', manager_id: 'amgr' },
      ],
    });
    const r = await auditCrossingManagerLinks(engine);
    expect(r.findings).toEqual([]);
    expect(r.withManager).toBe(1); // the link WAS examined, not skipped
  });

  it('reports nothing in single-org mode, where membership rows carry a null organization', async () => {
    const engine = bench({
      crossing: true,
      members: [
        { user_id: 'amgr', organization_id: null },
        { user_id: 'brep', organization_id: null },
      ],
    });
    const r = await auditCrossingManagerLinks(engine);
    expect(r.findings).toEqual([]);
  });
});

describe('crossing-manager audit — a partial or failed scan is never an all-clear', () => {
  it('marks a capped scan TRUNCATED, and says so in the report even with zero findings', async () => {
    // Cap below the row count: `brep` (row 3) is never read.
    const r = await auditCrossingManagerLinks(bench({ crossing: true }), { limit: 2 });
    expect(r.findings).toEqual([]);
    expect(r.truncated).toBe(true);
    const msg = formatCrossingManagerAuditReport(r);
    expect(msg).toContain('PARTIAL');
    expect(msg).not.toContain('DATA INTEGRITY');
  });

  it('marks an unreadable sys_user unavailable, and the report refuses to read as clean', async () => {
    const r = await auditCrossingManagerLinks(bench({ breakUsers: true }));
    expect(r).toMatchObject({ available: false, findings: [], scanned: 0 });
    expect(formatCrossingManagerAuditReport(r)).toContain('NOT an all-clear');
  });

  it('memberships that cannot be read are an error, never a clean result', async () => {
    const e = bench({ crossing: true });
    const failing: ResolverEngine = {
      find: async (object, query) => { if (object === 'sys_member') throw new Error('store down'); return e.find(object, query); },
    };
    await expect(auditCrossingManagerLinks(failing)).rejects.toThrow('store down');
  });

  it('the memberships are read over more than one page', async () => {
    const r = await auditCrossingManagerLinks(bench({
      users: [{ id: 'amgr', manager_id: null }, { id: 'aaa', manager_id: 'amgr' }, { id: 'brep', manager_id: 'amgr' }],
      members: [
        ...[...Array(1_500).keys()].map((n) => ({ id: `a${String(n).padStart(5, '0')}`, user_id: 'aaa', organization_id: n === 0 ? ORG_A : `org_${n}` })),
        { id: 'b1', user_id: 'amgr', organization_id: ORG_A },
        { id: 'b2', user_id: 'brep', organization_id: ORG_B },
      ],
    }));
    expect(r.findings.map((f) => f.userId)).toEqual(['brep']);
  });

  it('is READ-ONLY: it touches sys_user and sys_member and calls no write seam', async () => {
    const engine = bench({ crossing: true }) as ResolverEngine & { reads: string[] } & Record<string, unknown>;
    await auditCrossingManagerLinks(engine);
    expect(new Set(engine.reads)).toEqual(new Set(['sys_user', 'sys_member']));
    // The fake exposes only `find`; a write attempt would have thrown here.
    expect(Object.keys(engine).filter((k) => /insert|update|delete|upsert/i.test(k))).toEqual([]);
  });
});

describe('crossing-manager audit — the operator message', () => {
  it('says what is wrong, what the platform quietly does per consumer, and why nothing is repaired', async () => {
    const r = await auditCrossingManagerLinks(bench({ crossing: true }));
    const msg = formatCrossingManagerAuditReport(r);

    // What is wrong, and on which row.
    expect(msg).toContain('DATA INTEGRITY');
    expect(msg).toContain('cross an organization boundary');
    expect(msg).toContain('report brep');
    expect(msg).toContain('manager amgr');
    expect(msg).toContain(ORG_A);
    expect(msg).toContain(ORG_B);

    // What the platform is quietly doing — both halves.
    expect(msg).toContain("own_and_reports: hierarchy scope 'own_and_reports' is SCREENED");
    expect(msg).toContain("approval_manager: an approval step with approverType 'manager' opens no slot");

    // Why no repair, and what the operator can do instead.
    expect(msg).toContain('NOT repaired');
    expect(msg).toContain('Remedy:');
    expect(msg).toContain('sys_member');
  });

  it('says NOTHING at all on a clean, complete scan — the report is not boot noise', async () => {
    const r = await auditCrossingManagerLinks(bench({ crossing: false }));
    expect(formatCrossingManagerAuditReport(r)).toBe('');
  });
});
