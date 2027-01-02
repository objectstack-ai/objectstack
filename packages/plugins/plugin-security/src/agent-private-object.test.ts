// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * When the refusal of an assistant may say that the object is private: only
 * where the person could do the same and the ceiling alone closes it. The
 * sentence itself is the catalog's (`operation-message.ts`); the whole road, from
 * a real token to the tool's answer, is the dogfood file
 * `private-object-assistant-reason-48389`.
 */

import { describe, it, expect } from 'vitest';
import type { PermissionSet } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator.js';
import { closedByAgentCeilingAlone } from './agent-private-object.js';
import { securityDefaultPermissionSets } from './manifest.js';

const evaluator = new PermissionEvaluator();
const shipped = (name: string) => securityDefaultPermissionSets.filter((set) => set.name === name);
const READ_CEILING = shipped('mcp_agent_data_read');
const WRITE_CEILING = shipped('mcp_agent_data_write');
const RESTRICTED = shipped('mcp_agent_restricted');
const held = (objects: Record<string, Record<string, boolean>>) => [{ name: 'held', label: 'held', objects } as unknown as PermissionSet];
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const HOLDER = held({ leave: CRUD });
const READER = held({ leave: { allowRead: true } });
const MEMBER = held({ room: CRUD, '*': CRUD });

const ask = (over: Partial<Parameters<typeof closedByAgentCeilingAlone>[1]> = {}) => closedByAgentCeilingAlone(evaluator, {
  operation: 'find', object: 'leave', isPrivate: true, readCapabilities: [], permissionSets: WRITE_CEILING, delegatorSets: HOLDER, ...over,
});

describe('closedByAgentCeilingAlone', () => {
  it('the shipped ceilings are the subject', () => {
    expect([READ_CEILING, WRITE_CEILING, RESTRICTED].map((sets) => sets.length)).toEqual([1, 1, 1]);
  });

  it.each(['find', 'findOne', 'count', 'aggregate', 'insert', 'update', 'delete'])('%s: the person could, the ceiling cannot', (operation) => {
    expect(evaluator.checkObjectPermission(operation, 'leave', WRITE_CEILING, { isPrivate: true }), 'precondition').toBe(false);
    expect(ask({ operation })).toBe(true);
  });

  it('a person with View and Modify All, who holds no grant by name', () => {
    expect(ask({ delegatorSets: held({ '*': { ...CRUD, viewAllRecords: true, modifyAllRecords: true } }) })).toBe(true);
  });

  it.each<[string, Parameters<typeof ask>[0]]>([
    ['the person may not read it', { delegatorSets: MEMBER }],
    ['the person holds nothing', { delegatorSets: [] }],
    ['the person may read it and not do this', { delegatorSets: READER, operation: 'update' }],
    ['the person may create and not read', { delegatorSets: held({ leave: { allowCreate: true } }), operation: 'insert' }],
    ['the object is not private', { isPrivate: false }],
    ['the caller is the person, or an API key', { permissionSets: HOLDER, delegatorSets: null }],
    ['an account that acts for a person with sets of its own', { permissionSets: [...WRITE_CEILING, ...held({ room: CRUD })] }],
    ['no set resolved for the assistant', { permissionSets: [] }],
    ['a read-only connection asks to write', { permissionSets: READ_CEILING, operation: 'update' }],
    ['a connection with no data scope', { permissionSets: RESTRICTED }],
    ['reading the object needs a capability too', { readCapabilities: ['payroll'] }],
  ])('not where %s', (_title, over) => {
    expect(ask(over)).toBe(false);
  });
});
