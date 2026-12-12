// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The task and note objects opt their records into the AI read tools, so a
 * member's agent answers "which of my tasks are overdue?" from `sys_task`.
 *
 * What an agent is served is decided by the gates every read runs (each
 * object's private sharing, the assignee rule, field security), not by this
 * declaration; those are pinned end to end over the live `/mcp` transport in
 * `@objectstack/dogfood`'s `task-note-read-over-mcp.dogfood.test.ts`, with the
 * primary-record pointer's raw pair and the write refusals. This file pins the
 * declaration and what it leaves as it was.
 */

import { describe, expect, it } from 'vitest';
import { ObjectSchema, isAiReadExposed } from '@objectstack/spec/data';
import { SysTask } from './sys-task.object.js';
import { SysNote } from './sys-note.object.js';

describe('sys_task and sys_note AI read declaration', () => {
  for (const object of [SysTask, SysNote]) {
    describe(object.name, () => {
      it('declares AI read exposure, read through the one reading the MCP bridges ask', () => {
        expect(object.enable?.aiReadable).toBe(true);
        expect(isAiReadExposed(object)).toBe(true);
      });

      it('parses with the key: the declaration is spec-legal, not a key the object schema drops', () => {
        const parsed = ObjectSchema.safeParse(object);
        expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
        expect(parsed.success && parsed.data.enable?.aiReadable).toBe(true);
      });

      it('changes no write surface and no row access: the API methods, sharing model and attachments stay as they were', () => {
        // No MCP write tool admits a `sys_*` object whatever its `enable`
        // block says; the generic data API surface is not narrowed or widened.
        expect(object.enable?.apiMethods).toBeUndefined();
        expect(object.sharingModel).toBe('private');
        expect(object.enable?.files).toBe(true);
      });
    });
  }
});
