// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `referenceNameVisible` reference into a table whose row name the table's
 * own read alone serves (`OWN_READ_NAME_OBJECTS`, `@objectstack/spec/kernel`)
 * is an ADVISORY at author time: the run time names a refused row of such a
 * table by the floor `Record #<id>`, and the finding says so where the key is
 * declared. The declaration loads, builds and saves.
 */

import { describe, expect, it } from 'vitest';
import { OWN_READ_NAME_OBJECTS, STORED_METADATA_BODY_OBJECTS } from '@objectstack/spec/kernel';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';

const carrier = (target: string, field: Record<string, unknown> = { referenceNameVisible: true }, type = 'lookup') => ({
  name: 'probe_carrier',
  label: 'Probe Carrier',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    entry: { type, label: 'Entry', reference: target, ...field },
  },
});

const WHERE = "object 'probe_carrier' · field 'entry' referenceNameVisible";
const atKey = <T extends { where: string }>(found: readonly T[]): T[] => found.filter((f) => f.where === WHERE);
const dump = (r: unknown) => JSON.stringify(r, null, 2);

const TABLES = [...OWN_READ_NAME_OBJECTS].filter((table) => !STORED_METADATA_BODY_OBJECTS.has(table));

describe('a referenceNameVisible reference into a table whose name its own read alone serves', () => {
  it('the tables asked here are the set without the stored metadata tables, whose reference is refused outright', () => {
    expect(TABLES.sort()).toEqual([
      'sys_activity', 'sys_attachment', 'sys_attachment_version', 'sys_channel_user_link',
      'sys_comment', 'sys_comment_reaction', 'sys_email', 'sys_inbox_message',
      'sys_mail_association', 'sys_mail_message', 'sys_user_device',
    ]);
  });

  for (const target of TABLES) {
    it(`'${target}': one warning naming the field, the table and what a refused reader is shown`, () => {
      const found = atKey(validateStackExpressions({ objects: [carrier(target)] }));
      expect(found, dump(found)).toHaveLength(1);
      expect(found[0].severity).toBe('warning');
      expect(found[0].message).toContain('`entry` declares `referenceNameVisible`');
      expect(found[0].message).toContain(`names '${target}'`);
      expect(found[0].message).toContain('`Record #<id>`');
    });

    it(`'${target}': \`os validate\` and \`os build\` report it as a warning and no error, and the object save door lets it through with the same advisory`, () => {
      const stack = { objects: [carrier(target)] };
      for (const command of ['validate', 'build'] as const) {
        const found = atKey(runAuthoringRules(command, { normalized: stack, parsed: stack }));
        expect(found, `${command}: ${dump(found)}`).toHaveLength(1);
        expect(found[0].severity, command).toBe('warning');
      }
      const result = runRuntimeAuthoringRules({ type: 'object', item: carrier(target), context: { objects: [] } });
      expect(atKey(result.errors), dump(result)).toEqual([]);
      expect(atKey(result.advisories).map((f) => f.severity), dump(result)).toEqual(['warning']);
    });
  }

  it('a `user` field whose authored reference names such a table is told the same', () => {
    expect(atKey(validateStackExpressions({ objects: [carrier('sys_activity', { referenceNameVisible: true }, 'user')] }))).toHaveLength(1);
  });

  it('CONTROL the same reference without the key, or with it off, has no finding', () => {
    for (const field of [{}, { referenceNameVisible: false }]) {
      expect(atKey(validateStackExpressions({ objects: [carrier('sys_activity', field)] })), dump(field)).toEqual([]);
    }
  });

  it('CONTROL the key on a table outside the set has no finding', () => {
    for (const target of ['sys_user', 'sys_audit_log', 'sys_notification', 'sys_approval_request', 'probe_carrier']) {
      expect(atKey(validateStackExpressions({ objects: [carrier(target)] })), target).toEqual([]);
    }
  });

  it('a stored metadata table keeps its one finding: the refusal of the reference, and no second one for the key', () => {
    for (const target of STORED_METADATA_BODY_OBJECTS) {
      const found = validateStackExpressions({ objects: [carrier(target)] }).filter((f) => f.where.includes("field 'entry'"));
      expect(found.map((f) => f.severity), target).toEqual(['error']);
    }
  });
});
