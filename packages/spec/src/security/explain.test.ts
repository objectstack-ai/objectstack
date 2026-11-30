// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Contract lock for the public explain / access-matrix schemas (ADR-0090 D6).
 *
 * These schemas are the wire contract that downstream consumers depend on —
 * notably the ADR-0091 **L3** enterprise product (cloud `security-enterprise`:
 * recertification review UX, evidence export, break-glass attribution) reads
 * `ExplainDecision.layers[].contributors[]` and `AccessMatrixEntry` directly.
 *
 * `api-surface.json` already locks the export NAMES (a removed export fails the
 * lint gate); this file locks the FIELD SHAPE (a removed/renamed field, a
 * dropped enum member, or a changed default). Together they make explain a
 * stable contract cloud can consume without drift fear. Any break here is a
 * deliberate, reviewable protocol change — bump the protocol major with it.
 */

import { describe, it, expect } from 'vitest';
import {
  ExplainOperationSchema,
  ExplainLayerSchema,
  ExplainRequestSchema,
  ExplainDecisionSchema,
  AccessMatrixEntrySchema,
  AccessMatrixSchema,
  AuthzPostureSchema,
  ExplainMatchedRuleSchema,
  ExplainRecordAttributionSchema,
  EXPLAIN_BATCH_MAX_RECORD_IDS,
} from './explain.zod';
// [#16870] Imported for ONE assertion: the boundary between the snapshot shape
// this file locks and the AUTHORING accept set that now refuses the same pair.
import { ObjectPermissionSchema } from './permission.zod';

describe('ExplainOperationSchema — the operation vocabulary is fixed', () => {
  it('accepts exactly the seven CRUD + lifecycle operations', () => {
    for (const op of ['read', 'create', 'update', 'delete', 'transfer', 'restore', 'purge']) {
      expect(ExplainOperationSchema.parse(op)).toBe(op);
    }
  });
  it('rejects an unknown operation', () => {
    expect(() => ExplainOperationSchema.parse('list')).toThrow();
  });
});

describe('ExplainLayerSchema — the ten-layer pipeline + contributor shape', () => {
  const LAYERS = [
    // [ADR-0095 D1] Layer 0 — the always-first tenant wall, ahead of principal.
    'tenant_isolation',
    'principal', 'required_permissions', 'object_crud', 'fls',
    'owd_baseline', 'depth', 'sharing', 'vama_bypass', 'rls',
  ];
  it('locks the ten layer ids, including the ADR-0095 tenant_isolation Layer 0', () => {
    for (const layer of LAYERS) {
      expect(ExplainLayerSchema.parse({ layer, verdict: 'neutral', detail: 'x' }).layer).toBe(layer);
    }
    // A near-miss ('tenant') is still rejected — only the full id is a member.
    expect(() => ExplainLayerSchema.parse({ layer: 'tenant', verdict: 'neutral', detail: 'x' })).toThrow();
  });

  it('locks the six verdicts', () => {
    for (const verdict of ['grants', 'denies', 'narrows', 'widens', 'neutral', 'not_applicable']) {
      expect(ExplainLayerSchema.parse({ layer: 'rls', verdict, detail: 'x' }).verdict).toBe(verdict);
    }
    expect(() => ExplainLayerSchema.parse({ layer: 'rls', verdict: 'allows', detail: 'x' })).toThrow();
  });

  it('[ruling 6912661484] fieldChannels: the read axis has exactly four channels, the edit axis three (viewAllFields is read-only)', () => {
    const fieldShape = (ExplainLayerSchema as any).shape.fieldChannels.unwrap().element.shape;
    expect([...fieldShape.read.unwrap().shape.channel.options].sort()).toEqual(
      ['default', 'other_set_row', 'own_row', 'view_all_fields'],
    );
    expect([...fieldShape.edit.unwrap().shape.channel.options].sort()).toEqual(['default', 'other_set_row', 'own_row']);

    const layer = (fieldChannels: unknown) => ExplainLayerSchema.safeParse({ layer: 'fls', verdict: 'neutral', detail: 'x', fieldChannels });
    expect(layer([
      { field: 'f', read: { channel: 'other_set_row', sets: ['finance'] }, edit: { channel: 'own_row', sets: ['finance'] } },
      { field: 'g', read: { channel: 'view_all_fields', sets: ['auditor'] } },
      { field: 'h', read: { channel: 'default' }, edit: { channel: 'default' } },
      { field: 'i' },
    ]).success).toBe(true);
    // viewAllFields votes no edit, so it is refused on the edit axis.
    expect(layer([{ field: 'f', edit: { channel: 'view_all_fields', sets: ['auditor'] } }]).success).toBe(false);
    // View All / Modify All cast no field vote: not a channel on either axis.
    expect(layer([{ field: 'f', read: { channel: 'view_all_records' } }]).success).toBe(false);
    // Optional: a layer without the key still parses (pre-existing consumers).
    expect(layer(undefined).success).toBe(true);
  });

  it('contributors default to [] and carry kind / name / via / state', () => {
    const bare = ExplainLayerSchema.parse({ layer: 'principal', verdict: 'neutral', detail: 'x' });
    expect(bare.contributors).toEqual([]);

    const full = ExplainLayerSchema.parse({
      layer: 'principal',
      verdict: 'neutral',
      detail: 'x',
      contributors: [
        { kind: 'position', name: 'approver', via: 'delegation from u_boss until 2026-08-01', state: 'active' },
        { kind: 'permission_set', name: 'approve_set', via: 'position:approver' },
        { kind: 'position', name: 'payroll_approver', via: 'held until 2026-07-01 — expired', state: 'expired' },
        // [commit 42b05af89 / ADR-0049] the second member of the shared held-state
        // vocabulary: the catalogue row is switched off.
        { kind: 'permission_set', name: 'crm_full', via: 'held — deactivated', state: 'deactivated' },
        { kind: 'system', name: 'platform_admin' },
      ],
    });
    expect(full.contributors.map((c) => c.kind)).toEqual(['position', 'permission_set', 'position', 'permission_set', 'system']);
    // [ADR-0091 D2] the lifecycle state member L3 reads for the "expired" report
    expect(full.contributors[2].state).toBe('expired');
    // [commit 42b05af89 / ADR-0049] the shared vocabulary's deactivated member
    expect(full.contributors[3].state).toBe('deactivated');
    expect(full.contributors[1].state).toBeUndefined();
  });

  it('rejects an unknown contributor kind or lifecycle state', () => {
    expect(() => ExplainLayerSchema.parse({
      layer: 'principal', verdict: 'neutral', detail: 'x',
      contributors: [{ kind: 'role', name: 'x' }],
    })).toThrow();
    // [commit 42b05af89] `suspended` is deliberately a STILL-UNKNOWN value: it proves the
    // reason enumeration stays CLOSED (extended only deliberately), not merely
    // widened. If a future lifecycle control legitimately adds `suspended`,
    // replace this pin with another unknown value in the same edit.
    expect(() => ExplainLayerSchema.parse({
      layer: 'principal', verdict: 'neutral', detail: 'x',
      contributors: [{ kind: 'position', name: 'x', state: 'suspended' }],
    })).toThrow();
  });

  it('[C2] kernelTier + record are optional — object-level layers omit them', () => {
    const bare = ExplainLayerSchema.parse({ layer: 'sharing', verdict: 'not_applicable', detail: 'x' });
    expect(bare.kernelTier).toBeUndefined();
    expect(bare.record).toBeUndefined();
  });

  it('[ADR-0095 D1] kernelTier tags Layer 0 vs Layer 1; rejects other values', () => {
    expect(ExplainLayerSchema.parse({
      layer: 'tenant_isolation', verdict: 'narrows', detail: 'x', kernelTier: 'layer_0_tenant',
    }).kernelTier).toBe('layer_0_tenant');
    expect(ExplainLayerSchema.parse({
      layer: 'rls', verdict: 'narrows', detail: 'x', kernelTier: 'layer_1_business',
    }).kernelTier).toBe('layer_1_business');
    expect(() => ExplainLayerSchema.parse({
      layer: 'rls', verdict: 'narrows', detail: 'x', kernelTier: 'layer_2',
    })).toThrow();
  });

  it('[C2] a record-grained layer carries per-record attribution', () => {
    const layer = ExplainLayerSchema.parse({
      layer: 'sharing', verdict: 'widens', detail: 'x', kernelTier: 'layer_1_business',
      record: {
        outcome: 'admitted',
        rowFilter: { owner: 'u2' },
        matchesRecord: true,
        rules: [
          { kind: 'record_share', name: 'share_row_42', grants: 'read', via: 'group:sales_team', effect: 'admits' },
          { kind: 'ownership', name: 'owner-check', via: 'owner', effect: 'neutral' },
        ],
        detail: 'admitted: an explicit share targets this row',
      },
    });
    expect(layer.record?.outcome).toBe('admitted');
    expect(layer.record?.matchesRecord).toBe(true);
    expect(layer.record?.rules.map((r) => r.kind)).toEqual(['record_share', 'ownership']);
    expect(layer.record?.rules[0].grants).toBe('read');
  });
});

describe('[ADR-0095 D2] AuthzPostureSchema — the monotonic posture ladder', () => {
  it('locks the four rungs', () => {
    for (const rung of ['PLATFORM_ADMIN', 'TENANT_ADMIN', 'MEMBER', 'EXTERNAL']) {
      expect(AuthzPostureSchema.parse(rung)).toBe(rung);
    }
    expect(() => AuthzPostureSchema.parse('SUPERUSER')).toThrow();
  });
});

describe('[C2] ExplainMatchedRule / ExplainRecordAttribution — row-level attribution', () => {
  it('matched rule locks its kinds, effect, and optional grants/via/predicate', () => {
    for (const kind of ['tenant_filter', 'owd_baseline', 'ownership', 'record_share', 'sharing_rule', 'team', 'territory', 'rls_policy']) {
      expect(ExplainMatchedRuleSchema.parse({ kind, name: 'r', effect: 'admits' }).kind).toBe(kind);
    }
    expect(() => ExplainMatchedRuleSchema.parse({ kind: 'guess', name: 'r', effect: 'admits' })).toThrow();
    expect(() => ExplainMatchedRuleSchema.parse({ kind: 'ownership', name: 'r', effect: 'maybe' })).toThrow();
    const full = ExplainMatchedRuleSchema.parse({
      kind: 'sharing_rule', name: 'open_leads_to_sales', grants: 'edit',
      via: 'criteria: status == open', predicate: { status: 'open' }, effect: 'admits',
    });
    expect(full.grants).toBe('edit');
    expect(full.predicate).toEqual({ status: 'open' });
  });

  it('record attribution defaults rules to [] and locks outcome', () => {
    const bare = ExplainRecordAttributionSchema.parse({ outcome: 'excluded' });
    expect(bare.rules).toEqual([]);
    expect(bare.matchesRecord).toBeUndefined();
    expect(() => ExplainRecordAttributionSchema.parse({ outcome: 'hidden' })).toThrow();
  });
});

describe('ExplainRequestSchema — the request contract', () => {
  it('requires object + operation; userId optional', () => {
    expect(ExplainRequestSchema.parse({ object: 'leave_request', operation: 'read' })).toMatchObject({
      object: 'leave_request', operation: 'read',
    });
    expect(ExplainRequestSchema.parse({ object: 'x', operation: 'update', userId: 'u2' }).userId).toBe('u2');
    expect(() => ExplainRequestSchema.parse({ operation: 'read' })).toThrow();
  });

  it('[C2] recordId is optional and round-trips; object-level requests stay backward-compatible', () => {
    // Backward compat: the pre-C2 object-level request still parses, recordId absent.
    const objectLevel = ExplainRequestSchema.parse({ object: 'leave_request', operation: 'read' });
    expect(objectLevel.recordId).toBeUndefined();
    // Record-grained request round-trips the recordId.
    const recordLevel = ExplainRequestSchema.parse({ object: 'leave_request', operation: 'update', recordId: 'lr_42' });
    expect(recordLevel.recordId).toBe('lr_42');
  });

  it('recordIds round-trips a batch; singular and object-level requests are untouched by its presence in the schema', () => {
    const batch = ExplainRequestSchema.parse({ object: 'leave_request', operation: 'update', recordIds: ['lr_1', 'lr_2'] });
    expect(batch.recordIds).toEqual(['lr_1', 'lr_2']);
    expect(batch.recordId).toBeUndefined();
    // The singular spelling parses to an identical shape with recordIds absent.
    const singular = ExplainRequestSchema.parse({ object: 'leave_request', operation: 'update', recordId: 'lr_1' });
    expect(singular.recordIds).toBeUndefined();
  });

  it('the cap is 200: exactly 200 ids parse, 201 are refused (never truncated)', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `r_${i}`);
    expect(ExplainRequestSchema.parse({ object: 'x', operation: 'read', recordIds: ids(200) }).recordIds).toHaveLength(200);
    expect(EXPLAIN_BATCH_MAX_RECORD_IDS).toBe(200);
    const over = ExplainRequestSchema.safeParse({ object: 'x', operation: 'read', recordIds: ids(201) });
    expect(over.success).toBe(false);
  });

  it('an empty recordIds array is refused — send at least one id or omit the field', () => {
    expect(ExplainRequestSchema.safeParse({ object: 'x', operation: 'read', recordIds: [] }).success).toBe(false);
  });

  it('recordId + recordIds together is a loud refusal, never a silent precedence', () => {
    const both = ExplainRequestSchema.safeParse({
      object: 'x', operation: 'read', recordId: 'r_1', recordIds: ['r_1', 'r_2'],
    });
    expect(both.success).toBe(false);
    expect(JSON.stringify(both.success ? [] : both.error.issues)).toContain('mutually exclusive');
  });

  it('non-string members are refused by the element schema', () => {
    expect(ExplainRequestSchema.safeParse({ object: 'x', operation: 'read', recordIds: [42] }).success).toBe(false);
  });
});

describe('ExplainDecisionSchema — the full decision report L3 consumes', () => {
  it('round-trips a representative decision with every field L3 reads', () => {
    const decision = {
      allowed: true,
      object: 'leave_request',
      operation: 'read',
      principal: {
        userId: 'u2',
        positions: ['approver', 'everyone'],
        permissionSets: ['approve_set', 'member_default'],
        principalKind: 'human',
        onBehalfOf: { userId: 'u9' },
      },
      layers: [
        {
          layer: 'principal', verdict: 'neutral', detail: '…',
          contributors: [{ kind: 'position', name: 'approver', via: 'delegation from u_boss until 2026-08-01', state: 'active' }],
        },
        { layer: 'rls', verdict: 'narrows', detail: '…', contributors: [] },
      ],
      readFilter: { owner: 'u2' },
    };
    const parsed = ExplainDecisionSchema.parse(decision);
    expect(parsed.allowed).toBe(true);
    expect(parsed.principal.userId).toBe('u2');
    expect(parsed.principal.positions).toContain('approver');
    expect(parsed.principal.permissionSets).toContain('approve_set');
    expect(parsed.principal.principalKind).toBe('human');
    expect(parsed.principal.onBehalfOf).toEqual({ userId: 'u9' });
    expect(parsed.layers).toHaveLength(2);
    expect(parsed.readFilter).toEqual({ owner: 'u2' });
  });

  it('[C2] round-trips a record-grained decision with posture + per-record trace', () => {
    const decision = {
      allowed: false,
      object: 'leave_request',
      operation: 'update',
      principal: {
        userId: 'u2',
        positions: ['approver', 'everyone'],
        permissionSets: ['approve_set', 'member_default'],
        principalKind: 'human',
        posture: 'MEMBER',
      },
      layers: [
        {
          layer: 'tenant_isolation', verdict: 'narrows', detail: '…', kernelTier: 'layer_0_tenant',
          record: { outcome: 'admitted', matchesRecord: true, rules: [{ kind: 'tenant_filter', name: 'org_wall', effect: 'admits' }] },
        },
        {
          layer: 'sharing', verdict: 'not_applicable', detail: '…', kernelTier: 'layer_1_business',
          record: {
            outcome: 'excluded',
            rowFilter: { owner: 'u2' },
            matchesRecord: false,
            rules: [{ kind: 'ownership', name: 'owner-check', via: 'owner', effect: 'excludes' }],
            detail: 'excluded: you are not the owner and no share targets this row',
          },
        },
      ],
      record: { recordId: 'lr_42', visible: false, decidedBy: 'sharing' },
    };
    const parsed = ExplainDecisionSchema.parse(decision);
    expect(parsed.principal.posture).toBe('MEMBER');
    expect(parsed.record?.recordId).toBe('lr_42');
    expect(parsed.record?.visible).toBe(false);
    expect(parsed.record?.decidedBy).toBe('sharing');
    expect(parsed.layers[0].kernelTier).toBe('layer_0_tenant');
    expect(parsed.layers[1].record?.outcome).toBe('excluded');
  });

  it('round-trips a batch decision — records[] carries the same verdict shape as record', () => {
    const parsed = ExplainDecisionSchema.parse({
      allowed: true, object: 'leave_request', operation: 'update',
      principal: { userId: 'u2' },
      layers: [{ layer: 'object_crud', verdict: 'grants', detail: 'x', contributors: [] }],
      records: [
        { recordId: 'lr_1', visible: true, decidedBy: 'sharing' },
        { recordId: 'lr_2', visible: false, decidedBy: 'rls' },
        // Missing record: fail-closed verdict with decidedBy omitted.
        { recordId: 'lr_gone', visible: false },
      ],
    });
    expect(parsed.records).toHaveLength(3);
    expect(parsed.records?.[0]).toEqual({ recordId: 'lr_1', visible: true, decidedBy: 'sharing' });
    expect(parsed.records?.[2]).toEqual({ recordId: 'lr_gone', visible: false });
    // An unknown decidedBy is refused in records[] exactly as in record.
    expect(() => ExplainDecisionSchema.parse({
      allowed: true, object: 'x', operation: 'read',
      principal: { userId: 'u' }, layers: [],
      records: [{ recordId: 'r1', visible: true, decidedBy: 'quantum' }],
    })).toThrow();
  });

  it('[C2] object-level decisions omit record + posture (backward-compatible)', () => {
    const parsed = ExplainDecisionSchema.parse({
      allowed: true, object: 'x', operation: 'read',
      principal: { userId: 'u2' },
      layers: [{ layer: 'rls', verdict: 'narrows', detail: 'x', contributors: [] }],
      readFilter: { owner: 'u2' },
    });
    expect(parsed.record).toBeUndefined();
    // [#8326] The batch array is absent too — singular and object-level
    // responses are byte-identical to the pre-batch contract.
    expect(parsed.records).toBeUndefined();
    expect(parsed.principal.posture).toBeUndefined();
  });

  it('[ADR-0095] rejects an unknown posture or decidedBy layer', () => {
    expect(() => ExplainDecisionSchema.parse({
      allowed: true, object: 'x', operation: 'read',
      principal: { userId: 'u', posture: 'GOD_MODE' }, layers: [],
    })).toThrow();
    expect(() => ExplainDecisionSchema.parse({
      allowed: true, object: 'x', operation: 'read',
      principal: { userId: 'u' }, layers: [],
      record: { recordId: 'r1', visible: true, decidedBy: 'quantum' },
    })).toThrow();
  });

  it('principal.userId is nullable (anonymous), positions/permissionSets default to []', () => {
    const parsed = ExplainDecisionSchema.parse({
      allowed: false, object: 'x', operation: 'read',
      principal: { userId: null },
      layers: [],
    });
    expect(parsed.principal.userId).toBeNull();
    expect(parsed.principal.positions).toEqual([]);
    expect(parsed.principal.permissionSets).toEqual([]);
  });

  it('rejects an unknown principalKind', () => {
    expect(() => ExplainDecisionSchema.parse({
      allowed: true, object: 'x', operation: 'read',
      principal: { userId: 'u', principalKind: 'robot' }, layers: [],
    })).toThrow();
  });
});

describe('AccessMatrix schemas — the authoring-time companion', () => {
  // [#16870] ⚠️ The sample row below carries `viewAllRecords: true` BESIDE a
  // `readScope`, and that is deliberate — but its reason changed, so read this
  // before reading the assertion.
  //
  // That pair is a contradiction: the read-scope resolver answers `org` on the
  // super-user bit before it ever consults `readScope`, so the depth is unread
  // on every runtime path. The AUTHORING accept set (`ObjectPermissionSchema`)
  // therefore REFUSES it now — pinned in `permission.test.ts`, and asserted
  // from here in the next test so the two surfaces cannot drift apart silently.
  //
  // `AccessMatrixEntry` deliberately does NOT refuse it, for two measured
  // reasons:
  //
  //  1. It is a DERIVED SNAPSHOT shape, not an accept set. `buildAccessMatrix`
  //     constructs entries from ALREADY-PARSED metadata, and `os build` reads a
  //     committed `access-matrix.json` back with a bare `JSON.parse` to diff it.
  //     A snapshot written by an older toolchain may well carry the pair, and
  //     the drift diff has to keep describing it.
  //  2. Nothing in the tree parses through this schema outside this file —
  //     it is a TYPE contract that cloud's L3 product reads. A refusal added
  //     here would be a check no code path can ever run: exactly the
  //     declared-but-unenforced shape #16870 is about, reproduced one level up.
  //
  // ⇒ What this test locks is unchanged — the FIELD SHAPE, every key present
  // and typed. It is no longer evidence that the platform accepts the pair.
  it('AccessMatrixEntry locks the crud bits + super-user bypass + scopes + sharingModel (a SNAPSHOT shape: tolerant by design)', () => {
    const entry = AccessMatrixEntrySchema.parse({
      permissionSet: 'crm_admin', object: 'crm_lead',
      create: true, read: true, edit: true, delete: false,
      viewAllRecords: true, modifyAllRecords: false,
      readScope: 'unit_and_below', writeScope: 'own', sharingModel: 'private',
    });
    expect(entry).toMatchObject({
      permissionSet: 'crm_admin', object: 'crm_lead',
      create: true, read: true, edit: true, delete: false,
      viewAllRecords: true, modifyAllRecords: false,
      readScope: 'unit_and_below', writeScope: 'own', sharingModel: 'private',
    });
  });

  it('the AUTHORING accept set refuses a readScope beside viewAllRecords, the pair this snapshot shape tolerates', () => {
    // The boundary, asserted rather than described. If a later change makes
    // the authoring schema accept the pair again, this fails here too — the
    // snapshot tolerance above is only defensible while the door upstream of
    // it is shut.
    const authored = ObjectPermissionSchema.safeParse({
      allowRead: true, viewAllRecords: true, readScope: 'unit_and_below',
    });
    expect(authored.success, 'the accept set refuses a depth the resolver never reads').toBe(false);
    const snapshot = AccessMatrixEntrySchema.safeParse({
      permissionSet: 'crm_admin', object: 'crm_lead',
      create: true, read: true, edit: true, delete: false,
      viewAllRecords: true, modifyAllRecords: false, readScope: 'unit_and_below',
    });
    expect(snapshot.success, 'the snapshot shape still describes artifacts written before the refusal').toBe(true);
  });

  it('the crud + bypass bits are REQUIRED (a missing bit is a contract break)', () => {
    expect(() => AccessMatrixEntrySchema.parse({
      permissionSet: 'x', object: 'y', create: true, read: true, edit: true, delete: true,
      viewAllRecords: true, /* modifyAllRecords missing */
    })).toThrow();
  });

  it('AccessMatrix defaults version=1 and entries=[]', () => {
    expect(AccessMatrixSchema.parse({})).toEqual({ version: 1, entries: [] });
    expect(() => AccessMatrixSchema.parse({ version: 2 })).toThrow();
  });
});
