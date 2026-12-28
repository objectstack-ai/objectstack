import { describe, it, expect } from 'vitest';
import {
  ApproverType,
  DEPRECATED_APPROVER_TYPES,
  NON_AUTHORABLE_APPROVER_TYPES,
  APPROVER_VALUE_BINDINGS,
  APPROVER_VALUE_SOURCES,
  ORG_MEMBERSHIP_LEVELS,
  canonicalApproverType,
  APPROVAL_NODE_TYPE,
  ApprovalDecision,
  APPROVAL_BRANCH_LABELS,
  ApprovalNodeApproverSchema,
  ApprovalEscalationSchema,
  ApprovalNodeConfigSchema,
  DecisionOutputDefSchema,
  getApprovalNodeConfigJsonSchema,
  normalizeDecisionOutputs,
} from './approval.zod';
import { BUILTIN_MEMBERSHIP_ROLES } from '../identity/membership-role';
import { MetadataTypeSchema } from '../kernel/metadata-plugin.zod';
import { FlowSchema } from './flow.zod';

describe('ApproverType', () => {
  it('should accept all valid approver types', () => {
    ['user', 'org_membership_level', 'position', 'team', 'department', 'manager', 'field', 'queue'].forEach(t => {
      expect(() => ApproverType.parse(t)).not.toThrow();
    });
  });

  it('should reject invalid approver type', () => {
    expect(() => ApproverType.parse('group')).toThrow();
  });

  // ADR-0090 D3: `role` is the pre-relabel spelling of `org_membership_level`.
  // It stays parseable for one deprecation window so a stored 15.x flow keeps
  // loading; the runtime warns and `os lint` prescribes the rewrite.
  it('still accepts the deprecated `role` spelling during its window', () => {
    expect(() => ApproverType.parse('role')).not.toThrow();
  });

  it('canonicalises the deprecated spelling, passes others through', () => {
    expect(DEPRECATED_APPROVER_TYPES.role).toBe('org_membership_level');
    expect(canonicalApproverType('role')).toBe('org_membership_level');
    expect(canonicalApproverType('position')).toBe('position');
    expect(canonicalApproverType('user')).toBe('user');
    // Every canonical target must itself be a member of the enum, or the
    // rewrite the lint prescribes would not parse.
    for (const target of Object.values(DEPRECATED_APPROVER_TYPES)) {
      expect(() => ApproverType.parse(target)).not.toThrow();
    }
  });

  // Cross-repo contract: the published node configSchema must carry
  // `xEnumDeprecated` on the approver type, or the Studio designer (objectui)
  // derives its dropdown straight from `enum` and keeps offering `role` — the
  // exact trap ADR-0090 D3 retires. Renderers read this to omit these members
  // from pickers while still rendering a stored value.
  it('publishes xEnumDeprecated on the approver type so pickers drop `role`', () => {
    const schema = getApprovalNodeConfigJsonSchema() as any;
    const typeNode = schema?.properties?.approvers?.items?.properties?.type;
    expect(typeNode?.enum).toContain('role');            // still parses (back-compat)
    expect(typeNode?.enum).toContain('queue');
    expect(typeNode?.enum).toContain('org_membership_level');
    expect(typeNode?.xEnumDeprecated).toEqual([...NON_AUTHORABLE_APPROVER_TYPES]);
    expect(typeNode?.xEnumDeprecated).toContain('role');
    // ADR-0142 D6: the queue approver resolves to the queue's members, so the
    // picker offers it again.
    expect(typeNode?.xEnumDeprecated).not.toContain('queue');
  });

  // Every deprecated spelling is non-authorable; `queue` is authorable again
  // since the runtime resolves it (ADR-0142 D6, closing #3508's
  // declared-but-unenforced gap).
  it('keeps every deprecated spelling non-authorable and re-admits queue', () => {
    expect(() => ApproverType.parse('queue')).not.toThrow();
    expect(NON_AUTHORABLE_APPROVER_TYPES).not.toContain('queue');
    for (const spelling of Object.keys(DEPRECATED_APPROVER_TYPES)) {
      expect(NON_AUTHORABLE_APPROVER_TYPES).toContain(spelling);
    }
  });
});

// `ORG_MEMBERSHIP_LEVELS` once hand-spelled a three-value copy of the
// membership vocabulary while `sys_member.role` enforced four, so the enforced
// `delegated_admin` tier (ADR-0105 D8) could not be authored as an approver.
// The list is now DERIVED from `BUILTIN_MEMBERSHIP_ROLES`; these pins keep the
// derivation from ever being silently replaced by a copy again.
// The enum's `.describe()` reaches authors twice over: `os lint` is not its only
// reader, the generated reference renders it verbatim ONCE PER SHAPE that reuses
// the approver entry — so a stale sentence there multiplies rather than sits
// still. It is a POINTER at the remedy by design; what it must never do is make
// a claim of its own that the platform contradicts.
describe('ApproverType.describe() points at the remedy without asserting a stale fact', () => {
  const doc = () => ApproverType.description ?? '';

  it('⛔ does not deny a write surface that exists', () => {
    // `sys_user.manager_id` gained a dedicated admin operation. An author who
    // reads "no product write surface" stops looking for it.
    expect(doc()).not.toContain('no product write surface');
    expect(doc()).not.toContain('from outside the product');
  });

  it('still routes the reader to the one authoritative remedy', () => {
    expect(doc()).toContain('approval-approvers-may-resolve-empty');
    expect(doc()).toContain('os lint');
    // ⛔ And still does not restate it — one copy, in the lint rule.
    expect(doc()).not.toContain('/api/v1/auth/admin/set-user-manager');
  });

  it('names the node-level escape this widening added', () => {
    expect(doc()).toContain('onEmptyApprovers');
  });
});

describe('ORG_MEMBERSHIP_LEVELS derives from BUILTIN_MEMBERSHIP_ROLES', () => {
  it('is the same list, in the same display order, as the sys_member.role vocabulary', () => {
    expect([...ORG_MEMBERSHIP_LEVELS]).toEqual([...BUILTIN_MEMBERSHIP_ROLES]);
  });

  it('admits delegated_admin — an enforced sys_member.role value — as an approver tier', () => {
    expect(ORG_MEMBERSHIP_LEVELS).toContain('delegated_admin');
  });

  it('exposes the whole vocabulary on the wire picker surface, deprecated alias included', () => {
    expect(APPROVER_VALUE_SOURCES.org_membership_level).toEqual({
      source: 'enum',
      values: [...BUILTIN_MEMBERSHIP_ROLES],
    });
    expect(APPROVER_VALUE_SOURCES.role).toEqual(APPROVER_VALUE_SOURCES.org_membership_level);
  });
});

// #3508: the designer contract for sourcing each approver row's `value`. The
// record-backed kinds MUST match the engine's resolution semantics
// (`plugin-approvals` resolveApproverSpec / expand*Users) — these assertions
// pin the object names and stored fields the engine actually queries.
describe('APPROVER_VALUE_BINDINGS — an approver value is picked from the records the engine resolves', () => {
  it('covers every ApproverType member', () => {
    for (const t of ApproverType.options) {
      expect(APPROVER_VALUE_BINDINGS[t]).toBeDefined();
    }
  });

  it('binds record-backed kinds to the objects and fields the engine queries', () => {
    // applyOooDelegation(String(value)) — a sys_user id.
    expect(APPROVER_VALUE_BINDINGS.user).toEqual({ source: 'record', object: 'sys_user', valueField: 'id' });
    // find('sys_team_member', { team_id: value }) — a sys_team id.
    expect(APPROVER_VALUE_BINDINGS.team).toEqual({ source: 'record', object: 'sys_team', valueField: 'id' });
    // find('sys_business_unit', { id: value }) — a sys_business_unit id
    // (deliberately NOT a `sys_department`).
    expect(APPROVER_VALUE_BINDINGS.department).toEqual({ source: 'record', object: 'sys_business_unit', valueField: 'id' });
  });

  it('binds position to the registry by machine name — a catalog item, not a sys_position row (ADR-0131 D4)', () => {
    // find('sys_user_position', { position: value }) — the position machine
    // NAME, the only reference a registry item has. No `valueField`: there is
    // no other column a catalog item could commit.
    expect(APPROVER_VALUE_BINDINGS.position).toEqual({ source: 'registry', type: 'position' });
    // Every registry binding names a type the registry actually serves — the
    // compile-time check the binding forgoes to keep approval.zod.ts free of
    // the kernel module graph.
    for (const [type, binding] of Object.entries(APPROVER_VALUE_BINDINGS)) {
      if (binding.source !== 'registry') continue;
      expect(MetadataTypeSchema.safeParse(binding.type).success, `'${type}' binds unknown metadata type '${binding.type}'`)
        .toBe(true);
    }
    // No binding names the retiring table as its source.
    for (const [type, binding] of Object.entries(APPROVER_VALUE_BINDINGS)) {
      expect((binding as { object?: string }).object, `'${type}' binds sys_position rows`).not.toBe('sys_position');
    }
  });

  it('keeps the non-record kinds off the record-lookup path', () => {
    expect(APPROVER_VALUE_BINDINGS.org_membership_level).toEqual({ source: 'enum', values: ORG_MEMBERSHIP_LEVELS });
    // The deprecated alias renders with the same control as its replacement.
    expect(APPROVER_VALUE_BINDINGS.role).toEqual(APPROVER_VALUE_BINDINGS.org_membership_level);
    expect(APPROVER_VALUE_BINDINGS.manager.source).toBe('auto');
    expect(APPROVER_VALUE_BINDINGS.field.source).toBe('trigger-field');
    // ADR-0142 D6: a queue is named by its machine name, declared or authored.
    expect(APPROVER_VALUE_BINDINGS.queue).toEqual({
      source: 'registry-and-record', type: 'queue', object: 'sys_queue', valueField: 'name',
    });
  });

  it('publishes a manager mapping in the value xRef so designers can render auto-resolution', () => {
    const schema = getApprovalNodeConfigJsonSchema() as any;
    const valueNode = schema?.properties?.approvers?.items?.properties?.value;
    expect(valueNode?.xRef?.map?.manager).toBe('manager');
    // queue maps to the queue picker (declared queues and `sys_queue` rows).
    expect(valueNode?.xRef?.map?.queue).toBe('queue');
  });
});

// #3508 follow-up: `xRef.map` names a picker KIND but never said where that
// picker's candidates live — which is how the designer came to query the
// metadata registry for data records. The data contract now ships on the wire.
describe('APPROVER_VALUE_SOURCES — where each picker finds its candidates, published on the wire', () => {
  it('covers every ApproverType member, exactly like the bindings it projects', () => {
    for (const t of ApproverType.options) {
      expect(APPROVER_VALUE_SOURCES[t], `no source published for '${t}'`).toBeDefined();
      const bound = APPROVER_VALUE_BINDINGS[t].source;
      expect(APPROVER_VALUE_SOURCES[t].source).toBe(
        bound === 'record' ? 'data' : bound === 'registry-and-record' ? 'registry-and-data' : bound,
      );
    }
  });

  it('routes the directory kinds to the DATA API, naming the object and the committed column', () => {
    // `data`, not `meta`: these are rows in system objects, and the metadata
    // registry (`GET /api/v1/meta/:type`) cannot list them (#3508).
    expect(APPROVER_VALUE_SOURCES.user).toEqual({ source: 'data', object: 'sys_user', valueField: 'id' });
    expect(APPROVER_VALUE_SOURCES.team).toEqual({ source: 'data', object: 'sys_team', valueField: 'id' });
    expect(APPROVER_VALUE_SOURCES.department).toEqual({ source: 'data', object: 'sys_business_unit', valueField: 'id' });
  });

  it('routes position to the metadata registry, where positions are declared items (ADR-0131 D4)', () => {
    // `GET /api/v1/meta/position` serves both provenances; the picker commits
    // the item's name, which is what the engine filters sys_user_position by.
    expect(APPROVER_VALUE_SOURCES.position).toEqual({ source: 'registry', type: 'position' });
    // `registry` is position's alone: every directory kind stays on the data API.
    const registryKinds = Object.entries(APPROVER_VALUE_SOURCES)
      .filter(([, s]) => s.source === 'registry')
      .map(([type]) => type);
    expect(registryKinds).toEqual(['position']);
  });

  it('keeps the non-record kinds off the lookup path and carries the closed enum inline', () => {
    expect(APPROVER_VALUE_SOURCES.org_membership_level).toEqual({ source: 'enum', values: [...ORG_MEMBERSHIP_LEVELS] });
    expect(APPROVER_VALUE_SOURCES.role).toEqual(APPROVER_VALUE_SOURCES.org_membership_level);
    expect(APPROVER_VALUE_SOURCES.manager).toEqual({ source: 'auto' });
    expect(APPROVER_VALUE_SOURCES.field).toEqual({ source: 'trigger-field' });
    expect(APPROVER_VALUE_SOURCES.expression).toEqual({ source: 'expression' });
    // ADR-0142 D6: both sources, one committed name.
    expect(APPROVER_VALUE_SOURCES.queue).toEqual({
      source: 'registry-and-data', type: 'queue', object: 'sys_queue', valueField: 'name',
    });
  });

  it('ships on the published JSON schema, where the designer reads it', () => {
    const schema = getApprovalNodeConfigJsonSchema() as any;
    const sources = schema?.properties?.approvers?.items?.properties?.value?.xRef?.sources;
    expect(sources).toBeDefined();
    expect(sources.department).toEqual({ source: 'data', object: 'sys_business_unit', valueField: 'id' });
    expect(sources.position).toEqual({ source: 'registry', type: 'position' });
  });
});

// A typed decision output's picker is read downstream by an `expression`
// approver's `resolveAs` of the same name, so it must source and commit what
// that approver type takes. The docblock says so; this holds it: every picker
// kind is an approver type whose binding is a lookup (record or registry).
describe('DecisionOutputDef picker kinds follow the approver bindings of the same name', () => {
  const pickerKinds = (DecisionOutputDefSchema as any).shape.type.unwrap().options
    .filter((k: string) => k !== 'text') as string[];

  it('names only approver types that are looked up, and covers the four it always had', () => {
    expect([...pickerKinds].sort()).toEqual(['department', 'position', 'team', 'user']);
    for (const kind of pickerKinds) {
      const binding = (APPROVER_VALUE_BINDINGS as Record<string, { source: string }>)[kind];
      expect(binding, `decision output '${kind}' has no approver binding`).toBeDefined();
      expect(['record', 'registry'], `decision output '${kind}' is bound to '${binding.source}'`)
        .toContain(binding.source);
    }
  });
});

// objectui#2834 argued for leading with indirect bindings, but shipped the
// order in its own options array — which the Studio inspector never reads (it
// derives the picker from this enum via the published JSON schema). The intent
// only takes effect if the enum itself carries it, so pin it here.
describe('ApproverType declaration order is the authoring recommendation', () => {
  const authorable = ApproverType.options.filter((t) => !NON_AUTHORABLE_APPROVER_TYPES.includes(t));

  it('leads with indirect bindings and puts the literal `user` last', () => {
    expect(authorable).toEqual([
      'manager', 'position', 'department', 'team', 'queue', 'field', 'expression', 'org_membership_level', 'user',
    ]);
  });

  it('never offers a non-authorable spelling, wherever it sits in the enum', () => {
    expect(authorable).not.toContain('role');
  });
});

describe('Approval node constants (ADR-0019)', () => {
  it('exposes the canonical node type and decision branch labels', () => {
    expect(APPROVAL_NODE_TYPE).toBe('approval');
    // The decision surface stays approve|reject — send-back (ADR-0044) is a
    // separate service verb, not a third decision.
    expect(ApprovalDecision.options).toEqual(['approve', 'reject']);
    expect(APPROVAL_BRANCH_LABELS).toEqual({
      approve: 'approve',
      reject: 'reject',
      revise: 'revise',
      resubmit: 'resubmit',
    });
  });
});

describe('ApprovalNodeApproverSchema', () => {
  it('accepts a typed approver with an optional value', () => {
    expect(() => ApprovalNodeApproverSchema.parse({ type: 'user', value: 'u1' })).not.toThrow();
    // ADR-0090 D3: positions route by machine name (sys_user_position)
    expect(() => ApprovalNodeApproverSchema.parse({ type: 'position', value: 'sales_manager' })).not.toThrow();
    // manager resolves from the submitter, so value is optional
    expect(() => ApprovalNodeApproverSchema.parse({ type: 'manager' })).not.toThrow();
  });

  it('rejects an unknown approver type', () => {
    expect(() => ApprovalNodeApproverSchema.parse({ type: 'group', value: 'x' })).toThrow();
  });
});

describe('ApprovalNodeConfigSchema', () => {
  const minimal = { approvers: [{ type: 'user', value: 'u1' }] };

  it('applies node-level defaults', () => {
    const result = ApprovalNodeConfigSchema.parse(minimal);
    expect(result.behavior).toBe('first_response');
    expect(result.lockRecord).toBe(true);
    expect(result.escalation).toBeUndefined();
    // ADR-0044: revision budget defaults to 3 send-backs.
    expect(result.maxRevisions).toBe(3);
  });

  it('accepts an explicit maxRevisions and rejects negatives (ADR-0044)', () => {
    expect(ApprovalNodeConfigSchema.parse({ ...minimal, maxRevisions: 0 }).maxRevisions).toBe(0);
    expect(ApprovalNodeConfigSchema.parse({ ...minimal, maxRevisions: 5 }).maxRevisions).toBe(5);
    expect(() => ApprovalNodeConfigSchema.parse({ ...minimal, maxRevisions: -1 })).toThrow();
    expect(() => ApprovalNodeConfigSchema.parse({ ...minimal, maxRevisions: 1.5 })).toThrow();
  });

  it('accepts a full node config with escalation', () => {
    const result = ApprovalNodeConfigSchema.parse({
      approvers: [
        { type: 'manager' },
        { type: 'role', value: 'finance_team' },
      ],
      behavior: 'unanimous',
      lockRecord: false,
      approvalStatusField: 'approval_status',
      escalation: {
        enabled: true,
        timeoutHours: 48,
        action: 'reassign',
        escalateTo: 'vp_operations',
        notifySubmitter: true,
      },
    });
    expect(result.behavior).toBe('unanimous');
    expect(result.lockRecord).toBe(false);
    expect(result.approvalStatusField).toBe('approval_status');
    expect(result.escalation?.action).toBe('reassign');
  });

  it('rejects an empty approvers array', () => {
    expect(() => ApprovalNodeConfigSchema.parse({ approvers: [] })).toThrow();
  });

  it('rejects an unknown behavior', () => {
    expect(() => ApprovalNodeConfigSchema.parse({ ...minimal, behavior: 'weighted' })).toThrow();
  });

  it('accepts quorum / per_group behaviors with minApprovals and grouped approvers', () => {
    const quorum = ApprovalNodeConfigSchema.parse({ ...minimal, behavior: 'quorum', minApprovals: 2 });
    expect(quorum.behavior).toBe('quorum');
    expect(quorum.minApprovals).toBe(2);
    const perGroup = ApprovalNodeConfigSchema.parse({
      approvers: [
        { type: 'position', value: 'legal_counsel', group: 'legal' },
        { type: 'position', value: 'controller', group: 'finance' },
      ],
      behavior: 'per_group',
    });
    expect(perGroup.behavior).toBe('per_group');
    expect(perGroup.approvers[0].group).toBe('legal');
  });

  // The schema injects NO default for `minApprovals`: omitting it leaves the
  // key undefined and the enforced threshold is then chosen by `behavior` —
  // every resolvable approver under `quorum`, one per group under `per_group`.
  // The `.describe()` prose is the only place an author can read that, so pin
  // both halves together: a threshold silently declared as 1 while the runtime
  // demands unanimity is the drift this test exists to catch.
  it('declares the per-behavior default of an omitted minApprovals', () => {
    const quorum = ApprovalNodeConfigSchema.parse({ ...minimal, behavior: 'quorum' });
    expect(quorum.minApprovals).toBeUndefined();
    const perGroup = ApprovalNodeConfigSchema.parse({ ...minimal, behavior: 'per_group' });
    expect(perGroup.minApprovals).toBeUndefined();

    const doc = ApprovalNodeConfigSchema.shape.minApprovals.description ?? '';
    expect(doc).toContain('quorum');
    expect(doc).toContain('per_group');
    expect(doc).toContain('all resolvable approvers for quorum');
    expect(doc).toContain('1 per group for per_group');
    expect(doc).not.toContain('Default 1');
  });
});

// The node-level empty-slate policy that NAMES people. `manager` is the card's
// proving rung, but nothing here is manager-specific: all five graph approver
// types fall back to the same `type:value` literal when their lookup finds
// nobody, and the node is where that is decided.
describe("ApprovalNodeConfigSchema — onEmptyApprovers: 'fallback' + fallbackApprovers", () => {
  const minimal = { approvers: [{ type: 'manager' }] };
  const owner = { type: 'org_membership_level', value: 'owner' };

  const issuesOf = (input: unknown) => {
    const r = ApprovalNodeConfigSchema.safeParse(input);
    expect(r.success, 'expected this config to be REFUSED').toBe(false);
    return r.error!.issues;
  };

  it("accepts 'fallback' with a sibling fallbackApprovers, and keeps the list verbatim", () => {
    const cfg = ApprovalNodeConfigSchema.parse({
      ...minimal,
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [owner, { type: 'user', value: 'u_backstop', group: 'backstop' }],
    });
    expect(cfg.onEmptyApprovers).toBe('fallback');
    expect(cfg.fallbackApprovers).toEqual([
      { type: 'org_membership_level', value: 'owner' },
      { type: 'user', value: 'u_backstop', group: 'backstop' },
    ]);
  });

  // The whole point of reusing ApprovalNodeApproverSchema rather than declaring
  // a second approver shape: the fallback is not a dialect. An entry that the
  // primary list would refuse is refused here too, by the SAME surface error.
  it('resolves entries through the approver shape `approvers` uses, not a second one', () => {
    expect(ApprovalNodeConfigSchema.shape.fallbackApprovers).toBeDefined();
    const bad = issuesOf({
      ...minimal,
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'not_a_type', value: 'x' }],
    });
    expect(bad.some((i) => i.path.join('.') === 'fallbackApprovers.0.type')).toBe(true);

    // …and an unknown KEY inside an entry is rejected by the approver surface's
    // own strict error, the same one an `approvers` entry would raise.
    const unknownKey = issuesOf({
      ...minimal,
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'u1', escalateTo: 'u2' }],
    });
    expect(unknownKey.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });

  it("refuses 'fallback' with no fallbackApprovers, naming BOTH keys", () => {
    const issues = issuesOf({ ...minimal, onEmptyApprovers: 'fallback' });
    const hit = issues.find((i) => i.path.join('.') === 'fallbackApprovers');
    expect(hit, 'no issue on fallbackApprovers').toBeTruthy();
    expect(hit!.message).toContain('onEmptyApprovers');
    expect(hit!.message).toContain('fallbackApprovers');
    // The remedy offers both edits, because only the author knows which
    // they meant.
    expect(hit!.message).toContain('admin_rescue');
  });

  it('refuses an empty fallbackApprovers array — a named slate that names nobody', () => {
    const issues = issuesOf({ ...minimal, onEmptyApprovers: 'fallback', fallbackApprovers: [] });
    expect(issues.some((i) => i.path.join('.').startsWith('fallbackApprovers'))).toBe(true);
  });

  // The reverse arm, and the one that earns its place: `admin_rescue` is the
  // DEFAULT, so "added the list, forgot the policy" is the likeliest slip and
  // the one that would otherwise ship a node silently ignoring half its config.
  it('refuses fallbackApprovers under the DEFAULT policy, and says the key is omitted', () => {
    const issues = issuesOf({ ...minimal, fallbackApprovers: [owner] });
    const hit = issues.find((i) => i.path.join('.') === 'onEmptyApprovers');
    expect(hit, 'no issue on onEmptyApprovers').toBeTruthy();
    expect(hit!.message).toContain('fallbackApprovers');
    expect(hit!.message).toContain("'fallback'");
    expect(hit!.message).toContain('admin_rescue');
    expect(hit!.message).toContain('default');
  });

  it.each(['admin_rescue', 'fail', 'auto_approve'])(
    "refuses fallbackApprovers under '%s', naming that policy",
    (policy) => {
      const issues = issuesOf({ ...minimal, onEmptyApprovers: policy, fallbackApprovers: [owner] });
      const hit = issues.find((i) => i.path.join('.') === 'onEmptyApprovers');
      expect(hit, `no issue on onEmptyApprovers for ${policy}`).toBeTruthy();
      expect(hit!.message).toContain(`'${policy}'`);
      expect(hit!.message).toContain('fallbackApprovers');
    },
  );

  // Negative controls: the three pre-existing policies are untouched by this
  // widening — they still parse with no sibling key, and the default still
  // resolves to admin_rescue.
  it.each(['admin_rescue', 'fail', 'auto_approve'])('leaves %s parsing exactly as before', (policy) => {
    const cfg = ApprovalNodeConfigSchema.parse({ ...minimal, onEmptyApprovers: policy });
    expect(cfg.onEmptyApprovers).toBe(policy);
    expect(cfg.fallbackApprovers).toBeUndefined();
  });

  it('leaves the omitted policy defaulting to admin_rescue', () => {
    expect(ApprovalNodeConfigSchema.parse(minimal).onEmptyApprovers).toBe('admin_rescue');
  });

  // The refinement must not cost the shape its strictness or its class: a
  // ZodEffects wrapper would silently drop `.shape`, `additionalProperties:
  // false` on the published JSON schema, and the whole #4001 unknown-key error.
  it('keeps the strict unknown-key contract the refinement is attached to', () => {
    const issues = issuesOf({ ...minimal, onEmptyApprover: 'fallback' });
    expect(issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });

  // The designer renders the property form from this JSON schema, so a member
  // that never reaches it is a member no author can pick.
  it('publishes the fourth member and the sibling key on the JSON schema the designer reads', () => {
    const js = getApprovalNodeConfigJsonSchema() as any;
    expect(js.properties.onEmptyApprovers.enum).toEqual(
      ['admin_rescue', 'fail', 'auto_approve', 'fallback'],
    );
    expect(js.properties.fallbackApprovers).toBeDefined();
    expect(js.properties.fallbackApprovers.type).toBe('array');
    expect(js.additionalProperties).toBe(false);
  });

  it("documents the sibling key on the policy's own description", () => {
    const doc = ApprovalNodeConfigSchema.shape.onEmptyApprovers.description ?? '';
    expect(doc).toContain('fallbackApprovers');
    expect(doc).toContain("'fallback'");
  });
});

describe('ApprovalEscalationSchema', () => {
  it('defaults action to notify and requires a positive timeout', () => {
    const result = ApprovalEscalationSchema.parse({ enabled: true, timeoutHours: 24 });
    expect(result.action).toBe('notify');
    expect(result.notifySubmitter).toBe(true);
    expect(() => ApprovalEscalationSchema.parse({ enabled: true, timeoutHours: 0 })).toThrow();
  });

  // #12278 (maintainer ruling 2026-08-27): the feature switch is whether an
  // escalation block exists at all; within a block carrying timeoutHours,
  // escalation is ON unless explicitly turned off. Declared in
  // DEFAULT_CHANGES_BY_MAJOR (17) — this pin is what keeps the fingerprint honest.
  it('defaults enabled to true — a block carrying timeoutHours is live unless explicitly off', () => {
    const omitted = ApprovalEscalationSchema.parse({ timeoutHours: 24 });
    expect(omitted.enabled).toBe(true);
    const explicit = ApprovalEscalationSchema.parse({ enabled: false, timeoutHours: 24 });
    expect(explicit.enabled).toBe(false);
    // No escalation block at all stays ABSENT on the node config — "no block"
    // and "block declared off" remain two distinguishable states post-parse.
    const noBlock = ApprovalNodeConfigSchema.parse({ approvers: [{ type: 'user', value: 'u1' }] });
    expect(noBlock.escalation).toBeUndefined();
  });
});

/**
 * `normalizeDecisionOutputs` is the ONE reader of the bare-key | typed-object
 * union — the runtime whitelists from it, and the request row surfaces its
 * output to the decision UI. Anything it drops is invisible to both sides,
 * which is how `required` has to be pinned here and not only at the service.
 */
describe('normalizeDecisionOutputs', () => {
  it('lifts bare keys into the typed form', () => {
    expect(normalizeDecisionOutputs(['next_reviewers', 'note'])).toEqual([
      { key: 'next_reviewers' },
      { key: 'note' },
    ]);
  });

  it('carries the widget hints and the required flag through, for the decision dialog to render and enforce', () => {
    expect(normalizeDecisionOutputs([
      { key: 'positions', label: 'Co-signers', type: 'position', multiple: true, required: true },
    ])).toEqual([
      { key: 'positions', label: 'Co-signers', type: 'position', multiple: true, required: true },
    ]);
  });

  it('omits the falsy flags rather than spelling them out', () => {
    // The normalized shape is what the request row ships to every client, so
    // an absent flag must stay absent instead of becoming `required: false`.
    expect(normalizeDecisionOutputs([{ key: 'note', multiple: false, required: false }]))
      .toEqual([{ key: 'note' }]);
  });

  it('drops entries with no usable key, and non-arrays entirely', () => {
    expect(normalizeDecisionOutputs(['', { key: '' }, { label: 'no key' }, 42])).toEqual([]);
    expect(normalizeDecisionOutputs(undefined)).toEqual([]);
    expect(normalizeDecisionOutputs('next_reviewers')).toEqual([]);
  });
});

// #4001 step 3 — the four approval authoring schemas are `.strict()`: an
// undeclared key used to be dropped by zod's default `.strip`, so an approval
// gate shipped that quietly ignored part of its declared behavior. Approval is
// a v17-new surface, tightened before stored volume exists. The published JSON
// schema now carries additionalProperties:false into the Studio form AND
// registerFlow()'s per-node config validation (#4027/#4040) — asserted below.
describe('unknown keys are rejected, not stripped', () => {
  const unknownKeyIssue = (schema: { safeParse: (v: unknown) => any }, value: unknown) => {
    const result = schema.safeParse(value);
    expect(result.success).toBe(false);
    return result.error!.issues.find((i: { code: string }) => i.code === 'unrecognized_keys');
  };
  const minimalConfig = { approvers: [{ type: 'manager' as const }] };

  describe('ApprovalNodeConfigSchema', () => {
    it('rejects an undeclared key instead of silently dropping it', () => {
      expect(unknownKeyIssue(ApprovalNodeConfigSchema, { ...minimalConfig, notAKey: 1 })!.message)
        .toContain('`notAKey`');
    });

    it('carries the ADR-0019 re-home guidance for process-era keys', () => {
      for (const key of ['steps', 'entryCriteria', 'onApprove', 'onReject', 'rejectionBehavior']) {
        const message = unknownKeyIssue(ApprovalNodeConfigSchema, { ...minimalConfig, [key]: [] })!.message;
        expect(message, `\`${key}\` should carry ADR-0019 guidance`).toContain('ADR-00');
        expect(message).toContain(`\`${key}\``);
      }
    });

    it('points behavior/threshold synonyms at the canonical keys', () => {
      expect(unknownKeyIssue(ApprovalNodeConfigSchema, { ...minimalConfig, mode: 'unanimous' })!.message)
        .toContain('`mode` → `behavior`');
      expect(unknownKeyIssue(ApprovalNodeConfigSchema, { ...minimalConfig, quorum: 2 })!.message)
        .toContain('`quorum` → `minApprovals`');
    });
  });

  describe('ApprovalNodeApproverSchema', () => {
    it('points org/resolveAs synonyms at the canonical keys', () => {
      expect(unknownKeyIssue(ApprovalNodeApproverSchema, { type: 'position', value: 'cfo', org: '$root' })!.message)
        .toContain('`org` → `organization`');
      expect(unknownKeyIssue(ApprovalNodeApproverSchema, { type: 'expression', value: 'vars.x', expandAs: 'user' })!.message)
        .toContain('`expandAs` → `resolveAs`');
    });
  });

  describe('ApprovalEscalationSchema', () => {
    it('points timeout/target synonyms at the canonical keys', () => {
      expect(unknownKeyIssue(ApprovalEscalationSchema, { timeoutHours: 4, timeout: 4 })!.message)
        .toContain('`timeout` → `timeoutHours`');
      expect(unknownKeyIssue(ApprovalEscalationSchema, { timeoutHours: 4, target: 'ops' })!.message)
        .toContain('`target` → `escalateTo`');
    });
  });

  describe('DecisionOutputDefSchema', () => {
    it('points name/widget synonyms at the canonical keys', () => {
      expect(unknownKeyIssue(DecisionOutputDefSchema, { key: 'k', name: 'k' })!.message)
        .toContain('`name` → `key`');
      expect(unknownKeyIssue(DecisionOutputDefSchema, { key: 'k', widget: 'user' })!.message)
        .toContain('`widget` → `type`');
    });

    /**
     * #4525: `required` is the one decision-output key the RUNTIME enforces —
     * `ApprovalService.decide()` refuses an approve whose required outputs are
     * blank. The spec has declared it since objectui#2955, but nothing at the
     * schema level pinned it: the schema is `.strict()`, so dropping the key
     * would turn every author's `required: true` into an unknown-key rejection,
     * and the only guard against that was `authorable-surface.json` — a
     * REGENERATED baseline, which a `gen:schema` run silently rewrites. These
     * cases fail loudly instead, which is what "declared = enforced" needs on
     * the declaring side.
     */
    it('accepts `required` — the key the runtime enforces', () => {
      expect(DecisionOutputDefSchema.parse({ key: 'next_reviewers', required: true }))
        .toEqual({ key: 'next_reviewers', required: true });
      expect(DecisionOutputDefSchema.parse({ key: 'note', required: false }))
        .toEqual({ key: 'note', required: false });
    });

    it('leaves `required` optional — an unflagged output stays unflagged', () => {
      // Absent must stay absent rather than defaulting to `false`: the parsed
      // shape is what `normalizeDecisionOutputs` ships to every decision UI.
      expect(DecisionOutputDefSchema.parse({ key: 'note' })).toEqual({ key: 'note' });
    });

    it('rejects a non-boolean `required` instead of coercing it', () => {
      // A truthy string is exactly how an AI-authored flow would spell it; the
      // runtime compares `d.required === true`, so a coerced 'true' would
      // declare a constraint the server then never enforces.
      expect(() => DecisionOutputDefSchema.parse({ key: 'note', required: 'true' })).toThrow();
      expect(() => DecisionOutputDefSchema.parse({ key: 'note', required: 1 })).toThrow();
    });
  });

  it('publishes additionalProperties:false through the JSON schema (Studio + registerFlow)', () => {
    const js = getApprovalNodeConfigJsonSchema() as {
      additionalProperties?: boolean;
      properties?: { approvers?: { items?: { additionalProperties?: boolean } } };
    };
    expect(js.additionalProperties).toBe(false);
    expect(js.properties?.approvers?.items?.additionalProperties).toBe(false);
  });
});

/**
 * [#46496] Who may take a waiting request back. The runtime half is pinned in
 * `plugin-approvals` (`record-editor-recall-46496.integration.test.ts`).
 */
describe('ApprovalNodeConfig.recallBy', () => {
  const BASE = { approvers: [{ type: 'position', value: 'finance_manager' }] };
  const flowWith = (node: Record<string, unknown>) => ({
    name: 'order_approval', label: 'Order approval', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', ...node },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'review', target: 'rejected', label: 'reject' },
    ],
  });

  it.each(['submitter', 'record_editors'])("'%s' parses, on the config and inside a flow", (value) => {
    const config = { ...BASE, recallBy: value };
    expect(ApprovalNodeConfigSchema.parse(config).recallBy).toBe(value);
    expect(FlowSchema.safeParse(flowWith({ config })).success).toBe(true);
  });

  it('omitted, it is the submitter', () => {
    expect(ApprovalNodeConfigSchema.parse(BASE).recallBy).toBe('submitter');
  });

  it.each(['everyone', true, null, ['record_editors']])('refuses %j at its own path', (value) => {
    const result = ApprovalNodeConfigSchema.safeParse({ ...BASE, recallBy: value });
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['recallBy']);
  });

  it('belongs to the step config: beside it on the node it is refused', () => {
    const result = FlowSchema.safeParse(flowWith({ config: BASE, recallBy: 'record_editors' }));
    expect(result.error?.issues.map((i) => [i.code, i.path.join('.')])).toEqual([['unrecognized_keys', 'nodes.1']]);
  });

  it('the designer is offered both values and the default, and is told what the wider one brings', () => {
    const js = getApprovalNodeConfigJsonSchema() as {
      properties: Record<string, { enum?: string[]; default?: unknown; description?: string }>;
      required?: string[];
    };
    expect(js.properties.recallBy).toMatchObject({ enum: ['submitter', 'record_editors'], default: 'submitter' });
    expect(js.required ?? []).not.toContain('recallBy');
    const help = js.properties.recallBy!.description!;
    expect(help).toContain('an administrator, who always can');
    expect(help).toContain('everyone in the organization');
    expect(help).toContain('also in fields the colleague may not change');
    expect(help).toContain('one sent back for changes stays with its submitter');
  });
});
