// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39706 — a record share names the sharing rule behind a rule
 * grant by its label, not its raw `source_id`.
 *
 * `source_id` holds an organization rule's `sys_sharing_rule` row id or a
 * declared rule's NAME (a declared rule has no row), so the declaration is a
 * read face on the text column, `widget: 'sharing-rule-ref'`, which the console
 * resolves over both stores. Pinned here: the column stays a plain text column
 * (no pointer pair, no stored label copy), and both lists that show a rule
 * grant carry it.
 */

import { describe, expect, it } from 'vitest';
import { SysRecordShare } from './objects/sys-record-share.object.js';

const fields = SysRecordShare.fields as Record<string, Record<string, unknown>>;
const views = SysRecordShare.listViews as Record<string, { columns?: string[] }>;

describe('#39706 — sys_record_share.source_id is drawn as the rule it names', () => {
  it('declares the `sharing-rule-ref` read face on a plain text column', () => {
    const sourceId = fields.source_id;
    expect(sourceId.type).toBe('text');
    expect(sourceId.widget).toBe('sharing-rule-ref');
    // The face reads `source`: declared so every list fetches it.
    expect(sourceId.dependsOn).toEqual(['source']);
    // A display hint only: not the id half of a pointer pair.
    expect(sourceId.referenceVia).toBeUndefined();
  });

  it('shows the rule beside its source in the All list, and keeps it in Rule Grants', () => {
    const all = views.all_shares.columns ?? [];
    expect(all).toContain('source_id');
    expect(all.indexOf('source_id')).toBe(all.indexOf('source') + 1);
    expect(views.rule_grants.columns).toContain('source_id');
  });

  it('#40741: the column header names the rule, not an id (the cell shows the rule)', () => {
    // `granted_by` already owns "Granted By" (the user behind a manual grant).
    expect(fields.source_id.label).toBe('Granted Via');
    expect(fields.granted_by.label).toBe('Granted By');
  });

  it('names the rule on a phone-width card too: source_id follows source in highlightFields', () => {
    const highlights = (SysRecordShare.highlightFields ?? []) as string[];
    expect(highlights).toContain('source_id');
    expect(highlights.indexOf('source_id')).toBe(highlights.indexOf('source') + 1);
  });

  it('control: the other text columns keep their own faces', () => {
    expect(fields.object_name.widget).toBe('object-ref');
    expect(fields.recipient_id.widget).toBe('recipient-picker');
    expect(fields.reason.widget).toBeUndefined();
  });
});
