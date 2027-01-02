import { describe, it, expect } from 'vitest';
import { tFormat } from '../i18n';
import { flowExpressionProblems } from '../previews/flow-expr-problems';
import { validateExpressionClient } from './expression-validate';

describe('validateExpressionClient (ADR-0032 author-time)', () => {
  it('accepts a clean bare-CEL predicate', () => {
    expect(validateExpressionClient('predicate', 'record.rating >= 4')).toBeNull();
  });

  it('accepts an empty / absent value', () => {
    expect(validateExpressionClient('predicate', '')).toBeNull();
    expect(validateExpressionClient('predicate', null)).toBeNull();
    expect(validateExpressionClient('predicate', undefined)).toBeNull();
  });

  it('flags the #1491 brace-in-CEL mistake with a corrective message', () => {
    const issue = validateExpressionClient('predicate', '{record.rating} >= 4');
    expect(issue).not.toBeNull();
    expect(issue!.message).toMatch(/map literal/);
    expect(issue!.message).toContain('record.rating');
  });

  it('reads an Expression envelope, not just a string', () => {
    expect(validateExpressionClient('predicate', { dialect: 'cel', source: '{x} > 1' })).not.toBeNull();
    expect(validateExpressionClient('predicate', { dialect: 'cel', source: 'x > 1' })).toBeNull();
  });

  it('flags unbalanced parentheses', () => {
    expect(validateExpressionClient('predicate', '(record.a > 1')!.message).toMatch(/parenthes/i);
  });

  it('reads a bracket inside quoted text or a comment as text', () => {
    for (const source of [
      "notes == '('",
      'notes == "]"',
      "notes == 'it\\'s ('",
      'notes == "say \\") twice"',
      "notes == r'\\('",
      'notes == """a " ["""',
      "(notes == ')') || tags[0] == '['",
      'amount > 1 // (',
    ]) {
      expect(validateExpressionClient('predicate', source), source).toBeNull();
      expect(validateExpressionClient('value', source), source).toBeNull();
    }
  });

  it('still names a bracket that is missing beside quoted text, in the reader\'s language', () => {
    for (const locale of ['en-US', 'zh-CN']) {
      for (const role of ['predicate', 'value'] as const) {
        for (const source of ["(notes == ')'", "notes == '(')", "size(notes == '('"]) {
          expect(validateExpressionClient(role, source, locale)?.message, source)
            .toBe(tFormat('engine.flowExpr.unbalancedParens', locale, { source }));
        }
        const source = "tags[0 == ']'";
        expect(validateExpressionClient(role, source, locale)?.message)
          .toBe(tFormat('engine.flowExpr.unbalancedBrackets', locale, { source }));
      }
    }
  });

  it('a text that is never closed is the parser\'s refusal, not a bracket', () => {
    expect(validateExpressionClient('predicate', "notes == '(")!.message).toMatch(/^invalid CEL predicate: /);
  });

  it('the Problems panel agrees, for a start condition and an edge', () => {
    const problems = (condition: string) => flowExpressionProblems({
      nodes: [
        { id: 'start', type: 'start', config: { condition } },
        { id: 'end', type: 'end' },
      ],
      edges: [{ id: 'e', source: 'start', target: 'end', condition }],
    });
    expect(problems("notes == '('")).toEqual([]);
    expect(problems("(notes == '('").map((p) => p.target.kind)).toEqual(['node', 'edge']);
  });

  it('flags a predicate that is not CEL: a dangling operator, in the words the publish refusal uses', () => {
    for (const source of ['record.name ==', "record.status == 'open' &&"]) {
      const issue = validateExpressionClient('predicate', source);
      expect(issue, source).not.toBeNull();
      expect(issue!.message).toMatch(/^invalid CEL predicate: /);
    }
    expect(validateExpressionClient('predicate', { dialect: 'cel', source: 'record.name ==' })).not.toBeNull();
    expect(validateExpressionClient('predicate', "record.status == 'open'")).toBeNull();
  });

  it('the value role keeps the shape checks only', () => {
    expect(validateExpressionClient('value', 'record.name ==')).toBeNull();
  });

  it('templates: flags single-brace and suggests {{ }}', () => {
    const issue = validateExpressionClient('template', 'Hi {record.name}');
    expect(issue).not.toBeNull();
    expect(issue!.message).toMatch(/\{\{ record\.name \}\}|double braces/);
  });

  it('templates: accepts {{ path }}', () => {
    expect(validateExpressionClient('template', 'Hi {{ record.name }}')).toBeNull();
  });
});
