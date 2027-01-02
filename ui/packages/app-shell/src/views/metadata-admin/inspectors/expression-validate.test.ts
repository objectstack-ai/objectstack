import { describe, it, expect } from 'vitest';
import { tFormat } from '../i18n';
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

  it('reads a brace inside quoted text or a comment as text', () => {
    for (const source of [
      "notes == '{x}'",
      'notes == "{ x }"',
      "notes == 'it\\'s {x}'",
      "notes == '{a.b}'",
      "notes.contains('{name}') || amount > 1",
      'amount > 1 // {record.status}',
    ]) {
      expect(validateExpressionClient('predicate', source), source).toBeNull();
      expect(validateExpressionClient('value', source), source).toBeNull();
    }
    expect(validateExpressionClient('value', "'{x}'")).toBeNull();
  });

  it('still flags a quoted brace that was meant as a reference, in the reader\'s language', () => {
    for (const locale of ['en-US', 'zh-CN']) {
      for (const [source, ref] of [
        ["'{record.status}' == 'open'", 'record.status'],
        ["'{x} {record.status}' == notes", 'record.status'],
        ["notes == '{x}' && '{ vars.total }' == '4'", 'vars.total'],
        // The condition names nothing outside its texts, so it can never change.
        ["'{status}' == 'open'", 'status'],
        ["'{lead.status}' == 'open'", 'lead.status'],
        // A brace outside the text, beside one inside it.
        ["notes == '{x}' && {record.rating} >= 4", 'record.rating'],
      ]) {
        expect(validateExpressionClient('predicate', source, locale)?.message, source)
          .toBe(tFormat('engine.flowExpr.braceInCondition', locale, { ref }));
      }
    }
    expect(validateExpressionClient('value', "'{record.status}'")?.message).toContain('record.status');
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
