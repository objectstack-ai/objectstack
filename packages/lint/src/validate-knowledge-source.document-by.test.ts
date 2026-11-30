// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0161 K4] `source.documentBy`, a knowledge source's document unit, must
// be a single-valued parent link of the indexed object. The knowledge service's
// save door refuses any other field for a source written through the metadata
// API; this file pins the same verdict for `os validate` and the runtime
// publish gate, which judge the sources a package ships or code registers.

import { describe, expect, it } from 'vitest';
import {
  KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK,
  KNOWLEDGE_SOURCE_FIELD_UNKNOWN,
  validateKnowledgeSource,
} from './validate-knowledge-source.js';
import { KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK as FROM_BARREL } from './index.js';
import { explainRule } from './rule-explanations.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const objects = [
  { name: 'policy', fields: { title: { type: 'text' } } },
  {
    name: 'policy_clause',
    fields: {
      body: { type: 'markdown' },
      clause_hash: { type: 'text' },
      policy: { type: 'lookup', reference: 'policy' },
      master_policy: { type: 'master_detail', reference: 'policy' },
      reviewer: { type: 'user' },
      hidden_policy: { type: 'lookup', reference: 'policy', internal: true },
      vault_key: { type: 'secret' },
      policies: { type: 'lookup', reference: 'policy', multiple: true },
      dangling: { type: 'lookup' },
    },
  },
];

/** A source over `policy_clause` whose document unit is `documentBy`, listed in `metadataFields`. */
const clauseSource = (documentBy: string | undefined, metadataFields: string[] = documentBy ? [documentBy] : []) => ({
  name: 'policy_kb',
  label: 'Policy KB',
  source: {
    kind: 'object',
    object: 'policy_clause',
    content: ['body'],
    metadataFields,
    ...(documentBy === undefined ? {} : { documentBy }),
  },
});

const DOC_RULE = KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK;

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

/** [what, documentBy, words the message must carry, words the hint must carry] */
const REFUSED: ReadonlyArray<[string, string, string, string]> = [
  ['a text field', 'clause_hash', 'a `text` field', 'lookup or master_detail'],
  ['a user field', 'reviewer', 'a user field names a person', 'lookup or master_detail'],
  ['an internal lookup', 'hidden_policy', 'a credential or internal field', 'neither credential-class nor internal'],
  ['a credential-class field', 'vault_key', 'a credential or internal field', 'neither credential-class nor internal'],
  ['a multiple lookup', 'policies', '`multiple: true`', 'not `multiple`'],
  ['a lookup with no readable target', 'dangling', 'target object cannot be read', "Declare the field's `reference`"],
  ['a system column the platform adds', 'owner_id', 'does not declare', 'lookup or master_detail'],
];

describe('validateKnowledgeSource: source.documentBy (os validate)', () => {
  for (const [what, documentBy, inMessage, inHint] of REFUSED) {
    it(`refuses ${what} as the document unit, naming the field and the fix`, () => {
      const findings = atValidate(clauseSource(documentBy)).filter((f) => f.rule === DOC_RULE);
      expect(findings.map((f) => [f.severity, f.path, f.where])).toEqual([
        ['error', 'knowledgeSources[0].source.documentBy', 'knowledge source "policy_kb"'],
      ]);
      expect(findings[0]!.message).toContain(`\`source.documentBy\` names '${documentBy}'`);
      expect(findings[0]!.message).toContain(inMessage);
      expect(findings[0]!.hint).toContain(inHint);
      expect(findings[0]!.hint).toContain('remove `documentBy`');
    });
  }

  it('CONTROL: a lookup and a master_detail to the parent are admitted', () => {
    expect(atValidate(clauseSource('policy'))).toEqual([]);
    expect(atValidate(clauseSource('master_policy'))).toEqual([]);
  });

  it('CONTROL: a source without documentBy is judged as before', () => {
    expect(atValidate(clauseSource(undefined, ['clause_hash']))).toEqual([]);
  });

  it('a documentBy that metadataFields does not list is left to the parse, which names that fix', () => {
    const findings = atValidate(clauseSource('clause_hash', ['policy']));
    expect(findings.filter((f) => f.rule === DOC_RULE)).toEqual([]);
  });

  it('a member the object does not have is reported once, as an unknown field', () => {
    const findings = atValidate(clauseSource('polcy'));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [KNOWLEDGE_SOURCE_FIELD_UNKNOWN, 'knowledgeSources[0].source.metadataFields[0]'],
    ]);
  });

  it('an object with no readable field map is not judged', () => {
    const stack = {
      objects: [{ name: 'policy_clause' }],
      knowledgeSources: [clauseSource('clause_hash')],
    };
    expect(validateKnowledgeSource(stack).filter((f) => f.rule === DOC_RULE)).toEqual([]);
  });

  it('a fields array is read like a field map', () => {
    const stack = {
      objects: [
        {
          name: 'policy_clause',
          fields: [
            { name: 'body', type: 'markdown' },
            { name: 'clause_hash', type: 'text' },
            { name: 'policy', type: 'lookup', reference: 'policy' },
          ],
        },
      ],
      knowledgeSources: [clauseSource('clause_hash'), clauseSource('policy')],
    };
    expect(validateKnowledgeSource(stack).map((f) => [f.rule, f.path])).toEqual([
      [DOC_RULE, 'knowledgeSources[0].source.documentBy'],
    ]);
  });
});

describe('validateKnowledgeSource: source.documentBy (runtime publish door)', () => {
  it('refuses the publish with the words os validate prints', () => {
    const source = clauseSource('clause_hash');
    const verdict = atPublish(source);
    expect(verdict.rulesRun).toContain('validateKnowledgeSource');
    const refused = verdict.errors.filter((f) => f.rule === DOC_RULE);
    expect(refused).toHaveLength(1);
    const face = (f: { rule: string; severity: string; where: string; message: string; hint?: string }) => ({
      rule: f.rule,
      severity: f.severity,
      where: f.where,
      message: f.message,
      hint: f.hint,
    });
    expect(refused.map(face)).toEqual(atValidate(source).filter((f) => f.rule === DOC_RULE).map(face));
  });

  it('CONTROL: a single-valued parent link publishes with nothing to report', () => {
    const verdict = atPublish(clauseSource('policy'));
    expect(verdict.errors).toEqual([]);
    expect(verdict.advisories.filter((f) => f.rule.startsWith('knowledge-source-'))).toEqual([]);
  });
});

describe('the document-unit rule id is published and explained', () => {
  it('the root barrel re-exports it', () => {
    expect(FROM_BARREL).toBe('knowledge-source-document-by-not-parent-link');
  });

  it('os explain answers it', () => {
    const entry = explainRule(DOC_RULE);
    expect(entry?.rule).toBe(DOC_RULE);
    expect(entry?.paragraphs.join(' ')).toContain('single-valued parent link');
  });
});
