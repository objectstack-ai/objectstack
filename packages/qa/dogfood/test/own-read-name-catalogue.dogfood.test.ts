// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The set of tables whose row name is served by the table's own read alone
 * (`OWN_READ_NAME_OBJECTS`, `@objectstack/spec/kernel`), held against the
 * platform's catalogue on a booted stack.
 *
 * A table belongs to the set when its name holds a value of a record AND its
 * rows are served per reader by a rule of its own. The second half is what a
 * boot can answer: `hasObjectMiddleware(name)` says whether a rule is
 * registered for the table by name. So every catalogued platform table that
 * answers `true` here is a member of the set, or is named below as weighed,
 * with the name field that was weighed and the reason it holds no value of a
 * record. A table that gains such a rule, or changes its name field, fails
 * this file until it is weighed.
 *
 * The showcase boot with the audit plugin: the stack of this suite that
 * carries the most platform packages (approvals, automation, messaging,
 * mailbox, storage, audit).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { resolveDisplayField } from '@objectstack/spec/data';
import { OWN_READ_NAME_OBJECTS } from '@objectstack/spec/kernel';
import { PLATFORM_PROVIDED_OBJECT_NAMES } from '@objectstack/spec/system';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

/** Members that carry a rule by name on this boot: table → the name field the set's reasons give. */
const MEMBERS_BY_NAME: Record<string, string> = {
  sys_activity: 'summary',
  sys_attachment: 'file_name',
  sys_comment: 'body',
  sys_comment_reaction: 'emoji',
  sys_inbox_message: 'title',
  sys_mail_association: 'matched_address',
  sys_mail_message: 'subject',
  sys_metadata: 'name',
  sys_metadata_history: 'name',
};

/** Weighed and left out: table → [the name field weighed, why it holds no value of a record]. */
const WEIGHED: Record<string, [string, string]> = {
  sys_approval_action: ['display_title', 'the action word and the step label as authored'],
  sys_approval_approver: ['display_title', 'ids alone'],
  sys_approval_request: ['process_label', 'a flow label as authored'],
  sys_audit_log: ['action', 'a word of a closed list'],
  sys_automation_run: ['display_title', 'the flow name as authored and a node id'],
  sys_business_unit_member: ['display_title', 'a formula over a lookup, which the name read never serves for a refused row'],
  sys_jwks: ['id', 'an id'],
  sys_notification_receipt: ['state', 'a word of a closed list'],
  sys_platform_setting: ['key', 'a key the code chose'],
  sys_platform_setting_audit: ['id', 'an id'],
  sys_session: ['user_id', 'an id'],
  sys_setting: ['key', 'a key the code chose'],
  sys_setting_audit: ['id', 'an id'],
  sys_user: ['name', 'a person\'s name, the platform\'s label for that person wherever a user is referenced'],
  sys_user_position: ['display_title', 'a formula over a lookup, which the name read never serves for a refused row'],
};

describe('the own-read-name set against the platform catalogue', () => {
  let stack: VerifyStack;
  let ql: any;
  let withRule: string[] = [];

  beforeAll(async () => {
    stack = await bootShowcase({ extraPlugins: [new AuditPlugin()] });
    ql = await stack.kernel.getServiceAsync('objectql');
    withRule = [...PLATFORM_PROVIDED_OBJECT_NAMES].filter((name) => ql.hasObjectMiddleware(name)).sort();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('the boot answers: the engine can say which tables carry a rule by name, and the plugins\' own are among them', () => {
    expect(typeof ql.hasObjectMiddleware).toBe('function');
    expect(withRule).toEqual(expect.arrayContaining(['sys_activity', 'sys_approval_request', 'sys_attachment', 'sys_comment', 'sys_inbox_message', 'sys_mail_message']));
  });

  it('every catalogued table that carries a rule by name is a member of the set or is named as weighed', () => {
    const unweighed = withRule.filter((name) => !OWN_READ_NAME_OBJECTS.has(name) && !(name in WEIGHED));
    expect(unweighed, 'weigh each: add it to OWN_READ_NAME_OBJECTS, or to WEIGHED here and to the module\'s list, with its reason').toEqual([]);
  });

  it('the two lists are apart, and each row of them is a table this boot serves by a rule of its own', () => {
    expect(Object.keys(WEIGHED).filter((name) => OWN_READ_NAME_OBJECTS.has(name))).toEqual([]);
    expect(Object.keys(MEMBERS_BY_NAME).filter((name) => !OWN_READ_NAME_OBJECTS.has(name))).toEqual([]);
    expect([...Object.keys(MEMBERS_BY_NAME), ...Object.keys(WEIGHED)].filter((name) => !withRule.includes(name))).toEqual([]);
  });

  it('a member with no rule by name on this boot is in the set by its own reasons: sent mail, and no other', () => {
    expect([...OWN_READ_NAME_OBJECTS].filter((name) => !withRule.includes(name)).sort()).toEqual(['sys_email']);
  });

  it('each table is named by the field that was weighed', () => {
    const named = (name: string) => resolveDisplayField(ql.getSchema(name));
    for (const [name, field] of Object.entries(MEMBERS_BY_NAME)) expect(named(name), name).toBe(field);
    for (const [name, [field]] of Object.entries(WEIGHED)) expect(named(name), name).toBe(field);
  });
});
