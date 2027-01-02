// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48407] Which private objects an assistant's ceiling set covers: a business
 * object, for the bits the set carries; a system object never. An ordinary
 * set's plain wildcard covers neither (ADR-0066 D2).
 */

import { describe, expect, it } from 'vitest';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { MCP_AGENT_PERMISSION_SETS } from '@objectstack/spec/ai';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { isDelegatedAgent, markAgentCeilings } from './agent-ceiling-private-object.js';
import { PermissionEvaluator } from './permission-evaluator.js';

const DECLARED: Record<string, unknown> = { leave: { name: 'leave' }, platform_log: { name: 'platform_log', isSystem: true }, sys_feed: { name: 'sys_feed' } };
const evaluator = new PermissionEvaluator((name) => DECLARED[name]);
const CRUD = ['find', 'insert', 'update', 'delete'] as const;
const granted = (set: PermissionSet, object: string, by = evaluator) =>
  [...CRUD, 'transfer', 'export'].filter((op) => by.checkObjectPermission(op, object, [set], { isPrivate: true }));

const shipped = (name: string) => defaultPermissionSets.find((s) => s.name === name)!;
/** The set as it is resolved for an agent acting on behalf of a person. */
const ceilingOf = (name: string) => markAgentCeilings([shipped(name)])[0]!;

const BUSINESS: Record<string, string[]> = { mcp_agent_data_read: ['find'], mcp_agent_data_write: [...CRUD], mcp_agent_restricted: [] };

describe('a ceiling set on a private object', () => {
  it.each(MCP_AGENT_PERMISSION_SETS)('%s', (name) => {
    const set = ceilingOf(name);
    expect(granted(set, 'leave'), 'a business object').toEqual(BUSINESS[name]);
    expect(granted(set, 'sys_feed'), 'a system object by name').toEqual([]);
    expect(granted(set, 'platform_log'), 'a system object by declaration').toEqual([]);
    expect(evaluator.getDeclaredScope('read', 'leave', [set], { isPrivate: true }), 'no depth of its own').toBeUndefined();
  });

  it.each(MCP_AGENT_PERMISSION_SETS)('%s covers no private object whose definition cannot be read', (name) => {
    const set = ceilingOf(name);
    expect(granted(set, 'unknown'), 'not registered').toEqual([]);
    expect(granted(set, 'leave', new PermissionEvaluator(() => null)), 'registered, and not readable now').toEqual([]);
    expect(granted(set, 'leave', new PermissionEvaluator()), 'nothing to read it with').toEqual([]);
  });

  it.each(MCP_AGENT_PERMISSION_SETS)('%s: the private-object rule applies to agent principals only', (name) => {
    ceilingOf(name);
    expect(granted(shipped(name), 'leave'), 'resolved for any other request').toEqual([]);
    expect(ceilingOf(name), 'one copy for each set').toBe(ceilingOf(name));
    expect(isDelegatedAgent({ principalKind: 'agent', onBehalfOf: { userId: 'u1' } })).toBe(true);
    for (const context of [{ principalKind: 'human', userId: 'u1' }, { principalKind: 'agent' }, { onBehalfOf: { userId: 'u1' } }, undefined]) expect(isDelegatedAgent(context)).toBe(false);
  });

  it('an ordinary set\'s plain wildcard still covers no private object', () => {
    const set = PermissionSetSchema.parse({ name: 'everything', label: 'Everything', objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } } });
    for (const object of Object.keys(DECLARED)) expect(granted(set, object), object).toEqual([]);
  });
});
