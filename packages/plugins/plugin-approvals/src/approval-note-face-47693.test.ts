// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';
import { SysApprovalAction } from './sys-approval-action.object.js';

/**
 * #47693: the service stores who stood in for whom, and whom an escalation
 * went to, by id. The note declares the console's face that names them, and
 * the sibling that face reads, so a list that shows the note fetches both.
 */
describe('#47693: the note of an approval action declares the note face', () => {
  it('a textarea with the face, which depends on the row\'s action', () => {
    const fields = SysApprovalAction.fields as Record<string, unknown>;
    expect(fields.comment).toMatchObject({ type: 'textarea', widget: 'approval-note', dependsOn: ['action'] });
    expect(fields.action).toBeDefined();
    expect(ObjectSchema.safeParse(SysApprovalAction).success).toBe(true);
  });
});
