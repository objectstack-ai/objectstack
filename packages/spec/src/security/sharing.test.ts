import { describe, it, expect } from 'vitest';
import {
  SharingRuleSchema,
  SharingRuleType,
  ShareRecipientType,
  SharingRuleExpandAs,
  SharingLevel,
  OWDModel,
  type SharingRule,
} from './sharing.zod';
import { FieldSchema } from '../data/field.zod';

describe('SharingRuleType', () => {
  it('should accept the enforced rule type', () => {
    expect(() => SharingRuleType.parse('criteria')).not.toThrow();
  });

  it('should reject retired/invalid sharing rule types', () => {
    // `owner` was retired from the authoring surface (live-membership-dependent,
    // never enforced by the static materialiser — ADR-0078).
    expect(() => SharingRuleType.parse('owner')).toThrow();
    expect(() => SharingRuleType.parse('automatic')).toThrow();
    expect(() => SharingRuleType.parse('manual')).toThrow();
    expect(() => SharingRuleType.parse('guest')).toThrow();
    expect(() => SharingRuleType.parse('public')).toThrow();
    expect(() => SharingRuleType.parse('')).toThrow();
  });
});

describe('ShareRecipientType', () => {
  it('accepts exactly the authorable recipients', () => {
    // `field` (#14103) is authorable from this release; its per-record executor
    // is the services half (#15072) — see the `field` describe block below.
    // `queue` was reserved until ADR-0142 D7 re-admitted it with its expander.
    const authorable = ['user', 'team', 'position', 'unit_and_subordinates', 'business_unit', 'field', 'queue'];
    authorable.forEach((t) => {
      expect(() => ShareRecipientType.parse(t)).not.toThrow();
    });
  });

  it('rejects the retired `group` (renamed → team) and `guest` recipients', () => {
    expect(() => ShareRecipientType.parse('group')).toThrow();
    expect(() => ShareRecipientType.parse('guest')).toThrow();
  });
});

describe('SharingLevel', () => {
  it('should accept valid sharing levels', () => {
    const validLevels = ['read', 'edit'];

    validLevels.forEach(level => {
      expect(() => SharingLevel.parse(level)).not.toThrow();
    });
  });

  it('should reject invalid sharing levels', () => {
    expect(() => SharingLevel.parse('write')).toThrow();
    expect(() => SharingLevel.parse('delete')).toThrow();
  });

  it("rejects the retired 'full' level", () => {
    // [#3865] `full` was declared "Full Access (Transfer, Share, Delete)" but
    // no code path granted any of those verbs — both gates matched
    // `edit`/`full` alike, so it was byte-equivalent to `edit` while telling
    // admins otherwise. Declared-but-unenforced (ADR-0078 / ADR-0049), same
    // reason `queue` and `guest` are rejected above. Its conversion
    // (`sharing-rule-access-level-full-to-edit`) left the load path at 18, so
    // this rejection is what an author meets at every door — and it is the
    // upgrade prescription naming `edit` and the release, never zod's bare
    // "expected one of".
    const refused = SharingLevel.safeParse('full');
    expect(refused.success).toBe(false);
    expect(refused.error!.issues).toHaveLength(1);
    expect(refused.error!.issues[0]!.code).toBe('invalid_value');
    const message = refused.error!.issues[0]!.message;
    expect(message).toContain("`accessLevel: 'full'` was removed in @objectstack/spec 18");
    expect(message).toContain("Use `accessLevel: 'edit'`");
    expect(message).not.toMatch(/Expected one of/);
  });
});

describe('OWDModel', () => {
  it('should accept valid OWD models', () => {
    const validModels = ['private', 'public_read', 'public_read_write'];

    validModels.forEach(model => {
      expect(() => OWDModel.parse(model)).not.toThrow();
    });
  });

  it('should reject invalid OWD models', () => {
    expect(() => OWDModel.parse('public')).toThrow();
    expect(() => OWDModel.parse('public_write')).toThrow();
    expect(() => OWDModel.parse('')).toThrow();
  });
});

describe('SharingRuleSchema', () => {
  it('should accept valid minimal sharing rule', () => {
    const rule: SharingRule = {
      name: 'sales_team_access',
      object: 'opportunity',
      type: 'criteria',
      condition: "stage = 'Open'",
      sharedWith: {
        type: 'team',
        value: 'team_sales',
      },
    };

    expect(() => SharingRuleSchema.parse(rule)).not.toThrow();
  });

  it('should validate rule name format (snake_case)', () => {
    expect(() => SharingRuleSchema.parse({
      name: 'valid_rule_name',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).not.toThrow();

    expect(() => SharingRuleSchema.parse({
      name: 'InvalidRule',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).toThrow();

    expect(() => SharingRuleSchema.parse({
      name: 'invalid-rule',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).toThrow();
  });

  it('should apply default values', () => {
    const rule = SharingRuleSchema.parse({
      name: 'test_rule',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    });

    expect(rule.active).toBe(true);
    expect(rule.type).toBe('criteria');
    expect(rule.accessLevel).toBe('read');
  });

  it('should accept sharing rule with all fields', () => {
    const rule = SharingRuleSchema.parse({
      name: 'full_sharing_rule',
      label: 'Full Sharing Rule',
      active: true,
      object: 'opportunity',
      type: 'criteria',
      condition: "stage = 'Closed Won' AND amount > 100000",
      accessLevel: 'edit',
      sharedWith: {
        type: 'team',
        value: 'team_executive',
      },
    });

    expect(rule.label).toBe('Full Sharing Rule');
    expect((rule.condition as any).source).toContain('Closed Won');
  });

  it('should accept every enforced recipient type', () => {
    const recipients: Array<SharingRule['sharedWith']> = [
      { type: 'user', value: 'user_jane' },
      { type: 'team', value: 'team_sales' },
      { type: 'position', value: 'sales_manager' },
      { type: 'unit_and_subordinates', value: 'bu_field_ops' },
      { type: 'business_unit', value: 'bu_finance' },
      { type: 'field', value: 'assignees' },
    ];

    recipients.forEach((sharedWith) => {
      const rule = SharingRuleSchema.parse({
        name: 'recipient_matrix_rule',
        object: 'account',
        type: 'criteria',
        condition: "status = 'Active'",
        sharedWith,
      });
      expect(rule.sharedWith.type).toBe(sharedWith.type);
    });
  });

  it('should reject the retired owner-based rule shape', () => {
    // Pre-ADR-0078 shape: validated but was silently skipped at seed time.
    // It no longer parses — a criteria rule is the enforced alternative.
    expect(() => SharingRuleSchema.parse({
      name: 'owner_hierarchy_rule',
      object: 'account',
      type: 'owner',
      ownedBy: {
        type: 'position',
        value: 'sales_rep',
      },
      accessLevel: 'read',
      sharedWith: {
        type: 'position',
        value: 'sales_manager',
      },
    })).toThrow();
  });

  it('should reject the retired guest recipient', () => {
    // Anonymous access is the public-form grant / share-link surface, not a
    // sharing-rule recipient.
    expect(() => SharingRuleSchema.parse({
      name: 'public_access',
      object: 'knowledge_article',
      type: 'criteria',
      condition: "is_published = true",
      accessLevel: 'read',
      sharedWith: {
        type: 'guest',
        value: 'guest_users',
      },
    })).toThrow();
  });

  it('should reject the retired group recipient (renamed → team)', () => {
    expect(() => SharingRuleSchema.parse({
      name: 'sales_team_access',
      object: 'opportunity',
      type: 'criteria',
      condition: "stage = 'Open'",
      sharedWith: {
        type: 'group',
        value: 'team_sales',
      },
    })).toThrow();
  });

  it('should accept different access levels', () => {
    const levels: Array<SharingRule['accessLevel']> = ['read', 'edit'];

    levels.forEach(level => {
      const rule = SharingRuleSchema.parse({
        name: 'test_rule',
        object: 'account',
        type: 'criteria',
        condition: "status = 'Active'",
        accessLevel: level,
        sharedWith: {
          type: 'team',
          value: 'team_id',
        },
      });
      expect(rule.accessLevel).toBe(level);
    });
  });

  it('should accept criteria sharing rule for manual approval workflows', () => {
    const rule = SharingRuleSchema.parse({
      name: 'manual_approval_share',
      object: 'opportunity',
      type: 'criteria',
      condition: "requires_approval = true",
      accessLevel: 'edit',
      sharedWith: {
        type: 'user',
        value: 'user_john_doe',
      },
    });

    expect(rule.type).toBe('criteria');
  });

  it('should accept inactive sharing rule', () => {
    const rule = SharingRuleSchema.parse({
      name: 'disabled_rule',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Inactive'",
      active: false,
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    });

    expect(rule.active).toBe(false);
  });

  it('should handle sales territory sharing', () => {
    const rule = SharingRuleSchema.parse({
      name: 'west_coast_territory',
      label: 'West Coast Territory Access',
      object: 'account',
      type: 'criteria',
      condition: "billing_state IN ('CA', 'OR', 'WA')",
      accessLevel: 'edit',
      sharedWith: {
        type: 'team',
        value: 'team_west_coast_sales',
      },
    });

    expect((rule.condition as any).source).toContain('CA');
  });

  it('should handle department-based sharing', () => {
    const rule = SharingRuleSchema.parse({
      name: 'finance_department_access',
      object: 'invoice',
      type: 'criteria',
      condition: "department = 'Finance'",
      accessLevel: 'edit',
      sharedWith: {
        type: 'business_unit',
        value: 'bu_finance',
      },
    });

    expect(rule.object).toBe('invoice');
  });

  it('should handle read-only sharing', () => {
    const rule = SharingRuleSchema.parse({
      name: 'readonly_access',
      object: 'contract',
      type: 'criteria',
      condition: "status = 'Executed'",
      accessLevel: 'read',
      sharedWith: {
        type: 'team',
        value: 'team_all_users',
      },
    });

    expect(rule.accessLevel).toBe('read');
  });

  it('should handle edit access sharing', () => {
    const rule = SharingRuleSchema.parse({
      name: 'edit_access',
      object: 'opportunity',
      type: 'criteria',
      condition: "stage != 'Closed Won'",
      accessLevel: 'edit',
      sharedWith: {
        type: 'team',
        value: 'team_sales_reps',
      },
    });

    expect(rule.accessLevel).toBe('edit');
  });

  it('should reject sharing rule without required fields', () => {
    expect(() => SharingRuleSchema.parse({
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).toThrow(); // Missing name

    expect(() => SharingRuleSchema.parse({
      name: 'test_rule',
      type: 'criteria',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).toThrow(); // Missing object

    expect(() => SharingRuleSchema.parse({
      name: 'test_rule',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
    })).toThrow(); // Missing sharedWith
  });

  it('should reject invalid sharing rule type', () => {
    expect(() => SharingRuleSchema.parse({
      name: 'test_rule',
      object: 'account',
      type: 'invalid_type',
      condition: "status = 'Active'",
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).toThrow();
  });

  it('should reject invalid access level', () => {
    expect(() => SharingRuleSchema.parse({
      name: 'test_rule',
      object: 'account',
      type: 'criteria',
      condition: "status = 'Active'",
      accessLevel: 'delete',
      sharedWith: {
        type: 'team',
        value: 'team_id',
      },
    })).toThrow();
  });
});

// #4001 step 2 — the authorable sharing rule is `.strict()` (the base shape's
// strictness and error map ride into the criteria extension): an undeclared
// key used to be dropped silently, so a share the author intended was never
// materialised — the same trap class this file's own history (#3896, #3865)
// keeps closing.
describe('unknown keys are rejected, not stripped', () => {
  const rule = {
    name: 'r', type: 'criteria' as const, object: 'task',
    condition: 'record.status == "open"',
    sharedWith: { type: 'position' as const, value: 'manager' },
  };
  const unknownKeyIssue = (value: unknown) => {
    const result = SharingRuleSchema.safeParse(value);
    expect(result.success).toBe(false);
    return result.error!.issues.find((i) => i.code === 'unrecognized_keys');
  };

  it('rejects an undeclared key instead of silently dropping it', () => {
    expect(unknownKeyIssue({ ...rule, notAKey: 1 })!.message).toContain('`notAKey`');
  });

  it('points the persisted-row `criteria` spelling at the authored `condition`', () => {
    expect(unknownKeyIssue({ ...rule, criteria: 'x' })!.message)
      .toContain('`criteria` → `condition`');
  });

  it('points access/level at accessLevel and recipient spellings at sharedWith', () => {
    expect(unknownKeyIssue({ ...rule, access: 'read' })!.message)
      .toContain('`access` → `accessLevel`');
    expect(unknownKeyIssue({ ...rule, recipient: {} })!.message)
      .toContain('`recipient` → `sharedWith`');
  });

  it('carries the removed owner-type rule guidance for `ownedBy`', () => {
    const message = unknownKeyIssue({ ...rule, ownedBy: 'team_east' })!.message;
    expect(message).toContain('`ownedBy`');
    expect(message).toContain('criteria');
  });

  it('rejects unknown keys inside sharedWith (strict recipient)', () => {
    const result = SharingRuleSchema.safeParse({
      ...rule,
      sharedWith: { type: 'position', value: 'manager', id: 'x' },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.code === 'unrecognized_keys');
    expect(issue!.message).toContain('`id` → `value`');
  });
});

// [#14103] The record-relative recipient — maintainer ruling 2026-09-02 (B):
// `ShareRecipientType` gains `field` and ONLY `field`; ⛔ no `manager` member.
// The schema does not know the object, so these pins assert the SHAPE: what
// parses, what is refused, and where the refusal points. The runtime semantics
// (per-record expansion, `multiple: true` honoured, empty column ⇒ nobody,
// re-materialisation on the record's own write) are the executor's, #15072.
describe("sharedWith.type: 'field' — the record-relative recipient", () => {
  const rule = (sharedWith: unknown) => ({
    name: 'assignees_can_read',
    object: 'duly_assignment',
    type: 'criteria' as const,
    condition: 'record.status == "open"',
    sharedWith,
  });
  /** The issue at exactly `path`, or undefined when the value parses or the path is clean. */
  const issueAt = (value: unknown, path: string[]) => {
    const result = SharingRuleSchema.safeParse(value);
    if (result.success) return undefined;
    return result.error.issues.find((i) => i.path.join('.') === path.join('.'));
  };

  it('accepts a `field` recipient naming a user-typed field on the record', () => {
    const parsed = SharingRuleSchema.parse(rule({ type: 'field', value: 'assignees' }));
    expect(parsed.sharedWith).toEqual({ type: 'field', value: 'assignees' });
  });

  it('accepts the same shape for a `multiple: true` user field — the schema pins the shape, the executor the fan-out', () => {
    // The object declaration and the rule are separate documents; the rule
    // cannot see that `assignees` is multi-valued. What the pair pins: a
    // multi-user column is authorable (FieldSchema) and a rule can name it
    // (SharingRuleSchema) — "every user it names" is #15072's contract.
    const column = FieldSchema.parse({ name: 'assignees', type: 'user', multiple: true });
    expect(column.multiple).toBe(true);
    const parsed = SharingRuleSchema.parse(rule({ type: 'field', value: column.name }));
    expect(parsed.sharedWith.value).toBe('assignees');
  });

  it("refuses `type: 'manager'` by name — the ruling's ⛔ made falsifiable", () => {
    const issue = issueAt(rule({ type: 'manager', value: 'x' }), ['sharedWith', 'type']);
    expect(issue).toBeDefined();
    expect(issue!.code).toBe('invalid_value');
    expect(issue!.path).toEqual(['sharedWith', 'type']);
    // First sentence: the enum's own refusal, listing what IS authorable. This
    // pin stays deliberately independent of the accept set (it does not assert
    // `"field"` is in the list — the positive control below does) so that
    // ablating the `field` member reds the accept pins and leaves this one green.
    const firstSentence = issue!.message.split('. ')[0];
    expect(firstSentence).toMatch(/^Invalid option: expected one of /);
    expect(firstSentence).not.toContain('"manager"');
  });

  it('positive control — the same rule with a `field` recipient parses clean', () => {
    // Proves the refusal above is the enum's verdict on `manager`, not an
    // artefact of the fixture around it: the manager IS reachable, as a user
    // field the application stores on the record.
    const result = SharingRuleSchema.safeParse(rule({ type: 'field', value: 'manager_user' }));
    expect(result.success).toBe(true);
  });

  it('refuses a `field` recipient whose `value` names no field (empty)', () => {
    // Measured before this member existed: `value` carried no constraint at all
    // (`{ type: 'user', value: '' }` parses). The refusal below is therefore
    // scoped to `field` — see the preservation pin at the end of this block.
    const issue = issueAt(rule({ type: 'field', value: '' }), ['sharedWith', 'value']);
    expect(issue).toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.path).toEqual(['sharedWith', 'value']);
    const firstSentence = issue!.message.split('. ')[0];
    expect(firstSentence).toBe(
      "`sharedWith.value` must name a user-typed field on the record when `type` is 'field' (got \"\")",
    );
  });

  it('refuses a dotted path — a graph walk spelled as a value is not a field name', () => {
    // `owner.manager_id` is the `manager` member by another spelling; the
    // recipient is READ from one column on the record, never walked from it.
    const issue = issueAt(rule({ type: 'field', value: 'owner.manager_id' }), ['sharedWith', 'value']);
    expect(issue).toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain('not a dotted path');
    expect(issue!.message).toContain("owner's manager");
  });

  it("preserves the other members' `value` contract — the refinement is scoped to `field`", () => {
    // Accept-set widening only: a rule that parsed before this member existed
    // parses identically after it. The bare-string `value` on the other members
    // is the pre-existing contract (measured: no length or shape constraint),
    // pinned here so the `field`-only refinement cannot quietly become global.
    expect(SharingRuleSchema.safeParse(rule({ type: 'user', value: '' })).success).toBe(true);
    expect(SharingRuleSchema.safeParse(rule({ type: 'team', value: 'Team.Sales' })).success).toBe(true);
  });
});

// [ADR-0169 D1, ADR-0172 D1] `expandAs` says that the named field holds a business unit.
describe('sharedWith.expandAs — the field names a business unit', () => {
  const rule = (sharedWith: unknown) => ({
    name: 'orders_with_their_unit',
    type: 'criteria' as const,
    object: 'crm_order',
    condition: "record.status != 'cancelled'",
    sharedWith,
  });
  const issuesOf = (sharedWith: unknown) => {
    const result = SharingRuleSchema.safeParse(rule(sharedWith));
    return result.success ? [] : result.error.issues;
  };

  it.each(['business_unit', 'unit_and_subordinates'] as const)('accepts `%s` beside a field and keeps it', (expandAs) => {
    const sharedWith = { type: 'field', value: 'owning_unit', expandAs };
    expect(SharingRuleSchema.parse(rule(sharedWith)).sharedWith).toEqual(sharedWith);
  });

  it('leaves a field that names users without the key', () => {
    expect(SharingRuleSchema.parse(rule({ type: 'field', value: 'assignees' })).sharedWith).not.toHaveProperty('expandAs');
  });

  it('accepts only recipient types that are served rule-wide under the same word', () => {
    expect(SharingRuleExpandAs.options).toEqual(['business_unit', 'unit_and_subordinates']);
    for (const word of SharingRuleExpandAs.options) expect(ShareRecipientType.options).toContain(word);
  });

  it.each(['team', 'position', 'parent_units', 'users', ''])('refuses the word %j', (expandAs) => {
    expect(issuesOf({ type: 'field', value: 'owning_unit', expandAs }).map((issue) => issue.path)).toEqual([['sharedWith', 'expandAs']]);
  });

  it.each(ShareRecipientType.options.filter((type) => type !== 'field'))('refuses the key beside type `%s`', (type) => {
    const [issue, ...others] = issuesOf({ type, value: 'some_name', expandAs: 'business_unit' });
    expect(others).toEqual([]);
    expect(issue!.path).toEqual(['sharedWith', 'expandAs']);
    expect(issue!.message).toContain(`belongs to \`type: 'field'\` alone (got type '${type}')`);
  });

  it('says of an id or a path that the value is the name of a business-unit field', () => {
    for (const value of ['', 'bu-7', 'account.owning_unit']) {
      const [issue] = issuesOf({ type: 'field', value, expandAs: 'business_unit' });
      expect(issue!.path).toEqual(['sharedWith', 'value']);
      expect(issue!.message).toContain('must name a business-unit field');
    }
  });

  it('points an author who writes the approver key `resolveAs` at this one', () => {
    const issues = issuesOf({ type: 'field', value: 'owning_unit', resolveAs: 'business_unit' });
    expect(issues.map((issue) => issue.message).join(' ')).toContain('The key here is `expandAs`');
  });
});

describe('sharedWith — `expandAs` and `withinRecordCompany` on one recipient', () => {
  it.each(ShareRecipientType.options)('no `%s` recipient takes both', (type) => {
    const result = SharingRuleSchema.safeParse({
      name: 'open_deals', object: 'deal', type: 'criteria', condition: "record.stage == 'open'",
      sharedWith: { type, value: 'some_name', expandAs: 'business_unit', withinRecordCompany: true },
    });
    const refused = [...(type === 'field' ? [] : ['expandAs']), ...(type === 'position' ? [] : ['withinRecordCompany'])];
    expect(result.error?.issues.map((issue) => issue.path)).toEqual(refused.map((key) => ['sharedWith', key]));
  });
});

describe('sharedWith.withinRecordCompany', () => {
  const rule = (sharedWith: Record<string, unknown>) => SharingRuleSchema.safeParse({
    name: 'open_deals', object: 'deal', type: 'criteria', condition: "record.stage == 'open'", sharedWith,
  });

  it('is accepted beside a position, and says nothing when it is not written', () => {
    expect(rule({ type: 'position', value: 'closer', withinRecordCompany: true }).data?.sharedWith)
      .toEqual({ type: 'position', value: 'closer', withinRecordCompany: true });
    expect(rule({ type: 'position', value: 'closer' }).data?.sharedWith).toEqual({ type: 'position', value: 'closer' });
  });

  it.each(['user', 'team', 'business_unit', 'unit_and_subordinates', 'queue', 'field'])('is refused beside `%s`, whatever it says', (type) => {
    for (const withinRecordCompany of [true, false]) {
      const refused = rule({ type, value: 'closer', withinRecordCompany });
      expect(refused.error?.issues.map(({ code, path }) => [code, path])).toEqual([['custom', ['sharedWith', 'withinRecordCompany']]]);
    }
    expect(rule({ type, value: 'closer' }).success).toBe(true);
  });
});
