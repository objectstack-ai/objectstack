// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `sys_queue_member.queue` names its queue through the console's `queue-ref`
 * widget: the queue-member form offers the queues by label and stores the
 * machine name, and the list and the record page name the stored queue by its
 * label. The widget is a display hint only, so the column is exactly the text
 * name it was: same type, same width, required as before, and a stored value
 * is the machine name the ownership-queue service matches on.
 */

import { describe, it, expect } from 'vitest';
import { FieldSchema } from '@objectstack/spec/data';
import { SysQueueMember } from './sys-queue-member.object.js';

const QUEUE = (SysQueueMember as { fields: Record<string, any> }).fields.queue;

describe('sys_queue_member.queue — a queue picked by label, stored by name', () => {
  it('declares the `queue-ref` widget on a plain text column', () => {
    expect(QUEUE).toMatchObject({ type: 'text', widget: 'queue-ref', required: true, maxLength: 100 });
    // No sibling feeds the widget its kind: `recipient_type` on this object is
    // the MEMBER's kind, and the queue field must not depend on it.
    expect(QUEUE.dependsOn).toBeUndefined();
  });

  it('parses as a field declaration', () => {
    const parsed = FieldSchema.safeParse(QUEUE);
    expect(parsed.success, JSON.stringify(parsed.success ? [] : parsed.error.issues)).toBe(true);
  });
});
