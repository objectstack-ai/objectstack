// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0161, the dated note of 2026-11-29 under K1, "Refused when it is
// written"] Each `source.expand.follow` member names a field whose record a
// hit brings, one hop. A member that is not a `lookup` / `master_detail`
// field, whose target cannot be read, or whose target the record tools serve
// to no caller (an object the API does not serve for `get`, a system object
// without `enable.aiReadable`) brings nothing for every caller. The knowledge
// service's save door refuses it for a source written through the metadata
// API; this file pins the same verdict for `os validate` and the runtime
// publish gate, which judge the sources a package ships or code registers.

import { describe, expect, it } from 'vitest';
import {
  KNOWLEDGE_SOURCE_FIELD_UNKNOWN,
  KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING,
  validateKnowledgeSource,
} from './validate-knowledge-source.js';
import { KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING as FROM_BARREL } from './index.js';
import { explainRule } from './rule-explanations.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const objects = [
  { name: 'account', fields: { name: { type: 'text' } } },
  { name: 'tag', fields: { label: { type: 'text' } } },
  { name: 'ledger', enable: { apiEnabled: false }, fields: { name: { type: 'text' } } },
  { name: 'archive', enable: { apiMethods: ['list'] }, fields: { name: { type: 'text' } } },
  { name: 'sys_vault', fields: { name: { type: 'text' } } },
  { name: 'sys_board', enable: { aiReadable: true }, fields: { name: { type: 'text' } } },
  {
    name: 'note',
    fields: {
      subject: { type: 'text' },
      body: { type: 'markdown' },
      status: { type: 'text' },
      owner: { type: 'user' },
      account: { type: 'lookup', reference: 'account' },
      parent: { type: 'master_detail', reference: 'account' },
      tags: { type: 'lookup', reference: 'tag', multiple: true },
      board: { type: 'lookup', reference: 'sys_board' },
      vault: { type: 'lookup', reference: 'sys_vault' },
      ledger: { type: 'lookup', reference: 'ledger' },
      archive: { type: 'lookup', reference: 'archive' },
      elsewhere: { type: 'lookup', reference: 'crm_lead' },
      dangling: { type: 'lookup' },
    },
  },
];

/** A source over `note` that follows `follow`; `metadataFields` lists every member unless given. */
const noteSource = (follow: string[] | undefined, metadataFields?: string[]) => ({
  name: 'note_kb',
  label: 'Note KB',
  source: {
    kind: 'object',
    object: 'note',
    content: ['subject', 'body'],
    metadataFields: metadataFields ?? [...(follow ?? [])],
    ...(follow === undefined ? {} : { expand: { follow } }),
  },
});

const RULE = KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING;

/** `os validate`'s verdict: the CLI command's own registry entry over the stack. */
const atValidate = (source: Record<string, unknown>) => {
  const stack = { objects, knowledgeSources: [source] };
  return runAuthoringRules('validate', { parsed: stack, normalized: stack }).filter((f) =>
    f.rule.startsWith('knowledge-source-'),
  );
};

/** The runtime publish door's verdict on one source written against `objects`. */
const atPublish = (source: Record<string, unknown>) =>
  runRuntimeAuthoringRules({ type: 'knowledge_source', item: source, context: { objects } });

/** [what, member, words the message must carry, words the hint must carry] */
const REFUSED: ReadonlyArray<[string, string, string, string]> = [
  [
    'a text field',
    'status',
    "names 'status', a `text` field of object 'note': a hop brings the record a lookup or master_detail field points at",
    "Name a lookup or master_detail field of 'note', also listed in `metadataFields`",
  ],
  [
    'a user field',
    'owner',
    "names 'owner', a `user` field of object 'note': a hop brings the record a lookup or master_detail field points at, so the member would bring nothing (a `user` field names a person, and is not followed)",
    "remove 'owner' from `expand.follow`",
  ],
  [
    'a lookup with no readable target',
    'dangling',
    "names 'dangling', a `lookup` field of object 'note' whose target object cannot be read (it declares no `reference`)",
    "Declare the field's `reference`",
  ],
  [
    'a lookup to an object the API does not serve (apiEnabled false)',
    'ledger',
    "names 'ledger', a field that points at 'ledger', which the API does not serve for `get`",
    "Serve 'ledger' for `get`",
  ],
  [
    'a lookup to an object whose apiMethods list does not grant get',
    'archive',
    "names 'archive', a field that points at 'archive', which the API does not serve for `get`",
    "Serve 'archive' for `get`",
  ],
  [
    'a lookup to a system object without enable.aiReadable',
    'vault',
    "names 'vault', a field that points at 'sys_vault', a system object that does not opt into AI reads (`enable.aiReadable: true`), so the record tools serve its records to no caller",
    'Follow a lookup to a business object, or to a system object whose definition declares `enable.aiReadable: true`',
  ],
];

describe('validateKnowledgeSource: source.expand.follow members (os validate)', () => {
  for (const [what, member, inMessage, inHint] of REFUSED) {
    it(`refuses ${what}, naming the member and the fix`, () => {
      const findings = atValidate(noteSource([member]));
      expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
        [RULE, 'error', 'knowledgeSources[0].source.expand.follow[0]', 'knowledge source "note_kb"'],
      ]);
      expect(findings[0]!.message).toMatch(/^`source\.expand\.follow\[0\]` names /);
      expect(findings[0]!.message).toContain(inMessage);
      expect(findings[0]!.message).toContain('the member would bring nothing');
      expect(findings[0]!.hint).toContain(inHint);
    });
  }

  it('CONTROL: a lookup, a master_detail, a multiple lookup and a lookup to an AI-readable system object are admitted', () => {
    expect(atValidate(noteSource(['account', 'parent', 'tags', 'board']))).toEqual([]);
  });

  it('CONTROL: a source without follow is judged as before', () => {
    expect(atValidate(noteSource(undefined, ['status', 'owner', 'vault']))).toEqual([]);
  });

  it('a target the stack does not hold is not judged on its gates (its definition is not in hand)', () => {
    expect(atValidate(noteSource(['elsewhere']))).toEqual([]);
  });

  it('reports each refused member at its own index, and only those', () => {
    const findings = atValidate(noteSource(['account', 'status', 'board', 'vault']));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [RULE, 'knowledgeSources[0].source.expand.follow[1]'],
      [RULE, 'knowledgeSources[0].source.expand.follow[3]'],
    ]);
  });

  it('a member metadataFields does not list is left to the parse, which names that fix', () => {
    expect(atValidate(noteSource(['status'], ['account']))).toEqual([]);
  });

  it('a member the object does not have is reported once, as an unknown field', () => {
    const findings = atValidate(noteSource(['acount']));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [KNOWLEDGE_SOURCE_FIELD_UNKNOWN, 'knowledgeSources[0].source.metadataFields[0]'],
    ]);
  });

  it('a fields array is read like a field map', () => {
    const stack = {
      objects: [
        { name: 'account', fields: [{ name: 'name', type: 'text' }] },
        {
          name: 'note',
          fields: [
            { name: 'subject', type: 'text' },
            { name: 'body', type: 'markdown' },
            { name: 'status', type: 'text' },
            { name: 'account', type: 'lookup', reference: 'account' },
          ],
        },
      ],
      knowledgeSources: [noteSource(['account', 'status'])],
    };
    expect(validateKnowledgeSource(stack).map((f) => [f.rule, f.path])).toEqual([
      [RULE, 'knowledgeSources[0].source.expand.follow[1]'],
    ]);
  });
});

describe('validateKnowledgeSource: source.expand.follow members (runtime publish door)', () => {
  it('refuses the publish with the words os validate prints', () => {
    const source = noteSource(['vault']);
    const verdict = atPublish(source);
    expect(verdict.rulesRun).toContain('validateKnowledgeSource');
    const refused = verdict.errors.filter((f) => f.rule === RULE);
    expect(refused).toHaveLength(1);
    const face = (f: { rule: string; severity: string; where: string; message: string; hint?: string }) => ({
      rule: f.rule,
      severity: f.severity,
      where: f.where,
      message: f.message,
      hint: f.hint,
    });
    expect(refused.map(face)).toEqual(atValidate(source).filter((f) => f.rule === RULE).map(face));
  });

  it('CONTROL: members that can bring a record publish with nothing to report', () => {
    const verdict = atPublish(noteSource(['account', 'board']));
    expect(verdict.errors).toEqual([]);
    expect(verdict.advisories.filter((f) => f.rule.startsWith('knowledge-source-'))).toEqual([]);
  });
});

describe('the expand.follow rule id is published and explained', () => {
  it('the root barrel re-exports it', () => {
    expect(FROM_BARREL).toBe('knowledge-source-follow-brings-nothing');
  });

  it('os explain answers it', () => {
    const entry = explainRule(RULE);
    expect(entry?.rule).toBe(RULE);
    expect(entry?.paragraphs.join(' ')).toContain('brings nothing for every caller');
  });
});
