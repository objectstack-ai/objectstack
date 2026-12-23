// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The generated draft is emitted in the ONE authorised `*.object.ts` shape.
 *
 * Director-seat ruling, decision batch #122 item 1, maintainer 「同意」
 * 2026-09-12, verbatim:
 *
 * > `ObjectSchema.create({ … })` is the one authorised shape for a
 * > `.object.ts` … The factory parses the object against `ObjectSchema` when
 * > the file is evaluated, so an error surfaces where it was written; the typed
 * > literal defers everything to a build the author may never run.
 *
 * `renderObjectSource` wrote the other one — `const X: ServiceObject = { … }`
 * behind an `import type`, closed by `export default X`. Its own docblock calls
 * the output a `*.object.ts`, and `os datasource introspect --out
 * objects/x.object.ts` tells the author to commit it under that suffix, so the
 * bytes really do land where the ruling governs.
 *
 * ## Why this file is not one `toContain` line
 *
 * The failure mode a shape assertion invites is a generator that emits the
 * right-LOOKING call around a definition the factory refuses — the defect moved
 * one layer down, with every string assertion still green. Both halves are
 * therefore pinned separately, and they measure different things:
 *
 *  1. **the form** — the value import, the named export bound to
 *     `ObjectSchema.create(`, and the ABSENCE of the refused annotated-literal
 *     form. A shape pin that only asserts the new spelling cannot say the old
 *     one left.
 *  2. **the round-trip** — the emitted module body is EVALUATED with the real
 *     `ObjectSchema` from `@objectstack/spec/data`, which is the same factory
 *     call the committed file makes on the author's machine. Nothing is
 *     re-spelled here: if `create()` would throw in the author's file, it throws
 *     in this test.
 *
 * ## Why the evaluation instrument carries its own negative control
 *
 * An evaluation harness that silently stopped running the factory — a transform
 * that no longer matched, an import that resolved to a stub — would report
 * every draft as valid forever. The last block feeds it a source with one
 * unknown top-level key spliced in and requires it to throw. A round-trip that
 * cannot fail is not a measurement.
 */

import { describe, it, expect } from 'vitest';
import ts from 'typescript';
// Paid at collection: the source under test loads this driver from inside a
// function, which would otherwise fall in a case's own clock.
import '@objectstack/driver-sql';
import type { IntrospectedSchema } from '@objectstack/spec/contracts';
import { ObjectSchema } from '@objectstack/spec/data';
import {
  ExternalDatasourceService,
  type DatasourceLike,
} from '../external-datasource-service.js';

function remoteSchema(): IntrospectedSchema {
  return {
    dialect: 'postgres',
    introspectedAt: '2026-09-23T00:00:00.000Z',
    tables: {
      'mart.customers': {
        name: 'mart.customers',
        indexes: [],
        columns: [
          { name: 'id', type: 'text', nullable: false, primaryKey: true },
          { name: 'name', type: 'varchar(255)', nullable: true, primaryKey: false },
          { name: 'signed_up_at', type: 'timestamptz', nullable: true, primaryKey: false },
        ],
      },
    },
  };
}

function serviceWith(namespace?: string): ExternalDatasourceService {
  return new ExternalDatasourceService({
    introspect: async () => remoteSchema(),
    getDatasource: async (name): Promise<DatasourceLike> => ({ name, schemaMode: 'external' }),
    getObject: async () => undefined,
    listObjects: async () => [],
    getNamespace: () => namespace,
  });
}

const draftFor = (namespace?: string) =>
  serviceWith(namespace).generateObjectDraft('warehouse', 'customers');

/**
 * Evaluate the emitted module body and return what its single export is bound
 * to — i.e. run the author's own `ObjectSchema.create(…)` call.
 *
 * The transform is asserted rather than assumed: a silently non-matching
 * `replace` would hand `new Function` a body with no `return` in it, which
 * evaluates to `undefined` and throws nothing at all.
 */
function evaluateEmittedModule(source: string): unknown {
  const body = source
    .split('\n')
    .filter((line) => !line.startsWith('import '))
    .join('\n')
    .replace(/^export const [A-Za-z_$][\w$]* = /m, 'return ');
  expect(body, 'the emitted module has no single named export to evaluate').toContain(
    'return ObjectSchema.create(',
  );
  return new Function('ObjectSchema', body)(ObjectSchema) as unknown;
}

describe('the emitted draft carries the authorised `ObjectSchema.create` shape', () => {
  it('imports the factory as a VALUE and binds a single named export to its call', async () => {
    const draft = await draftFor('wh');

    expect(draft.source).toContain("import { ObjectSchema } from '@objectstack/spec/data';");
    expect(draft.source).toContain('export const wh_customers = ObjectSchema.create({');
    // The call is closed as a call, not as a bare object literal.
    expect(draft.source.trimEnd().endsWith('});')).toBe(true);
  });

  it('carries the shape on the no-namespace path too, TODO block and all', async () => {
    const draft = await draftFor(undefined);

    // The TODO block renders ABOVE the import; the shape must survive it.
    expect(draft.source).toContain('TODO(namespace)');
    expect(draft.source).toContain("import { ObjectSchema } from '@objectstack/spec/data';");
    expect(draft.source).toContain('export const customers = ObjectSchema.create({');
  });

  it('emits a value import — an `import type` would be elided and the file would throw', async () => {
    const draft = await draftFor('wh');
    expect(draft.source).not.toContain('import type');
  });
});

describe('the refused annotated-literal form is absent, by name', () => {
  it.each([
    ['the `ServiceObject` type annotation', ': ServiceObject = {'],
    ['the type-only spec import', "import type { ServiceObject } from '@objectstack/spec/data';"],
    ['the unexported `const` binding', 'const wh_customers: ServiceObject'],
    ['the default export that closed it', 'export default'],
  ])('%s is gone', async (_label, refused) => {
    const draft = await draftFor('wh');
    expect(draft.source).not.toContain(refused);
  });

  it('names no `ServiceObject` type at all outside the preserved remote-key note', async () => {
    const draft = await draftFor('wh');
    const mentions = draft.source
      .split('\n')
      .filter((l) => l.includes('ServiceObject'))
      .map((l) => l.trim());

    // The one survivor is the remote-primary-key tombstone, which explains a
    // SPEC type rather than describing this file's shape.
    expect(mentions).toEqual([
      "// Preserved as a COMMENT because 'ServiceObject' has no authorable key for a",
    ]);
  });
});

describe('round-trip — the factory call inside the emitted file accepts the draft', () => {
  it('evaluates without throwing and yields the definition the draft reports', async () => {
    const draft = await draftFor('wh');
    const evaluated = evaluateEmittedModule(draft.source) as Record<string, unknown>;

    expect(evaluated.name).toBe('wh_customers');
    expect(evaluated.label).toBe('Customers');
    expect(evaluated.datasource).toBe('warehouse');
    expect(evaluated.sharingModel).toBe('private');
    expect(Object.keys(evaluated.fields as Record<string, unknown>)).toEqual([
      'id',
      'name',
      'signed_up_at',
    ]);
    // `writable` is NOT emitted by the renderer — it is the schema default,
    // applied because the evaluated file really parsed. Spelled out rather than
    // loosened to `toMatchObject`: this key is the cheapest standing evidence
    // that the factory ran instead of an object literal being handed back.
    expect(evaluated.external).toEqual({
      remoteSchema: 'mart',
      remoteName: 'customers',
      writable: false,
    });
  });

  it('round-trips the no-namespace draft too — the TODO comment is inert to the factory', async () => {
    const draft = await draftFor(undefined);
    const evaluated = evaluateEmittedModule(draft.source) as Record<string, unknown>;
    expect(evaluated.name).toBe('customers');
  });

  it('agrees with the structured definition the same draft carries', async () => {
    const draft = await draftFor('wh');
    const evaluated = evaluateEmittedModule(draft.source);
    // `create()` parses, so the comparison is against the parsed definition —
    // the rendered file and `draft.definition` must describe one object.
    expect(evaluated).toEqual(ObjectSchema.parse(draft.definition));
  });

  it('NEGATIVE CONTROL — the evaluation really runs the factory', async () => {
    const draft = await draftFor('wh');
    const poisoned = draft.source.replace(
      "  name: 'wh_customers',",
      "  name: 'wh_customers',\n  workflows: [],",
    );
    expect(poisoned).not.toBe(draft.source);

    expect(() => evaluateEmittedModule(poisoned)).toThrow(/workflows/);
  });
});

/**
 * Every value a draft takes from the remote database, or from its caller, is an
 * escaped literal in the emitted file, and none ends a comment.
 *
 * Judged on the file as a whole, by the TypeScript parser, never by looking for
 * one escape: whatever the names hold, the file is the import and one export
 * bound to `ObjectSchema.create({ … })`, the call's only argument is made of
 * literals alone, and those literals' values are the draft's own definition.
 * Parsed and never evaluated, because the factory refuses some of these names
 * and the rule is about the text it is handed.
 */
describe('names from the remote database are data in the emitted file', () => {
  /** The value of a node made of object literals and string literals; anything else is refused. */
  function literalValue(node: ts.Expression): unknown {
    if (ts.isStringLiteral(node)) return node.text;
    if (!ts.isObjectLiteralExpression(node)) throw new Error(`not a literal: ${ts.SyntaxKind[node.kind]}`);
    return Object.fromEntries(
      node.properties.map((p) => {
        if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
          throw new Error(`not a plain property: ${ts.SyntaxKind[p.kind]}`);
        }
        return [p.name.text, literalValue(p.initializer)];
      }),
    );
  }

  /** The object literal the emitted file hands the factory, once the file is that call and nothing else. */
  function parseEmittedModule(source: string): unknown {
    const { diagnostics } = ts.transpileModule(source, { reportDiagnostics: true });
    expect(diagnostics?.map((d) => d.messageText)).toEqual([]);

    const file = ts.createSourceFile('draft.object.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const [imported, exported, ...rest] = file.statements;
    if (!imported || !ts.isImportDeclaration(imported) || !exported || !ts.isVariableStatement(exported) || rest.length > 0) {
      throw new Error('the emitted file is not one import and one export');
    }
    const { declarations } = exported.declarationList;
    expect(declarations).toHaveLength(1);
    const call = declarations[0]!.initializer as ts.CallExpression;
    expect(ts.isCallExpression(call) && call.expression.getText(file)).toBe('ObjectSchema.create');
    expect(call.arguments).toHaveLength(1);
    return literalValue(call.arguments[0]!);
  }

  /** A draft in which every name the renderer writes carries `mark`. */
  function markedDraft(mark: string, namespace?: string) {
    const table = `sales${mark}orders`;
    const foreignKey = `buyer${mark}id`;
    const schema = {
      dialect: 'postgres',
      introspectedAt: '2026-12-22T00:00:00.000Z',
      tables: {
        [table]: {
          name: `mart${mark}east.${table}`,
          indexes: [],
          columns: [
            { name: `order${mark}key`, type: 'text', nullable: false, primaryKey: true },
            { name: foreignKey, type: `custom${mark}type`, nullable: true, primaryKey: false },
            { name: `Order${mark}Key`, type: 'text', nullable: true, primaryKey: false },
            { name: 'renamed', type: 'text', nullable: false, primaryKey: true },
          ],
          navigationProperties: [
            { name: `unbound${mark}nav`, referentialConstraints: [] },
            { name: `buyer${mark}nav`, targetEntitySet: `buyers${mark}set`, referentialConstraints: [] },
          ],
        },
      },
    } as unknown as IntrospectedSchema;
    return new ExternalDatasourceService({
      introspect: async () => schema,
      getDatasource: async (name): Promise<DatasourceLike> => ({ name, schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      getNamespace: () => namespace,
    }).generateObjectDraft(`ware${mark}house`, table, { rename: { renamed: `local${mark}name` } });
  }

  const EVERY_MARK = "'\"`\\${x}\n\r\u2028\u2029*//*//}})\u0000\u202e\ud800";
  const MARKS: Array<[label: string, mark: string]> = [
    ['a single quote', "'"],
    ['a double quote', '"'],
    ['a backtick', '`'],
    ['a backslash', '\\'],
    ['a backslash before a quote', "\\'"],
    ['a template placeholder', '${x}'],
    ['a line feed', '\n'],
    ['a carriage return', '\r'],
    ['a line separator', '\u2028'],
    ['a paragraph separator', '\u2029'],
    ['a block comment end', '*/'],
    ['a block comment start', '/*'],
    ['a line comment start', '//'],
    ['closing brackets', '}})'],
    ['a null character', '\u0000'],
    ['a bidirectional control', '\u202e'],
    ['a lone surrogate', '\ud800'],
    ['all of them', EVERY_MARK],
  ];

  it.each(MARKS)('one object literal equal to the definition, for names holding %s', async (_label, mark) => {
    for (const namespace of [undefined, 'wh', `w${mark}h`]) {
      const draft = await markedDraft(mark, namespace);
      expect(parseEmittedModule(draft.source)).toEqual(draft.definition);
      // The names really reached the draft, so the equality above is about them.
      expect(draft.definition.external).toMatchObject({
        remoteSchema: `mart${mark}east`,
        remoteName: `sales${mark}orders`,
      });
    }
  });

  it('writes no control character, separator or lone surrogate into the file', async () => {
    const { source } = await markedDraft(EVERY_MARK);
    expect(source.split('\n').join('')).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}]/u);
  });

  it('keeps each name readable in the review comments', async () => {
    const { source } = await markedDraft("'");
    expect(source).toContain("// REVIEW: buyer'nav (navigation → buyers'set): navigation left out of the draft:");
    expect(source).toContain("// Remote primary key: order_key, local'name");
  });

  it('CONTROL: the parser refuses a file that carries a second statement', async () => {
    const draft = await draftFor('wh');
    expect(() => parseEmittedModule(`${draft.source}\nObjectSchema;\n`)).toThrow();
  });

  it('writes an ordinary draft byte for byte as before', async () => {
    const service = new ExternalDatasourceService({
      introspect: async () =>
        ({
          dialect: 'postgres',
          introspectedAt: '2026-12-22T00:00:00.000Z',
          tables: {
            orders: {
              name: 'mart.fact_orders',
              indexes: [],
              columns: [
                { name: 'id', type: 'text', nullable: false, primaryKey: true },
                { name: 'OrderTotal', type: 'numeric', nullable: true, primaryKey: false },
                { name: '客户', type: 'geometry', nullable: true, primaryKey: false },
              ],
            },
          },
        }) as unknown as IntrospectedSchema,
      getDatasource: async (name): Promise<DatasourceLike> => ({ name, schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
    });
    const { source } = await service.generateObjectDraft('warehouse', 'fact_orders', { rename: { 客户: 'customerName' } });
    expect(source).toBe(ORDINARY);
  });
});

/** The whole file the ordinary draft above renders to. */
const ORDINARY = `// Generated by \`os datasource introspect\` (ADR-0015). Review before committing.
// TODO(namespace): no package namespace could be resolved for this
// datasource, so this object name is UNPREFIXED. If the stack you commit
// this into declares 'manifest.namespace', rename it to
// '<namespace>_fact_orders' — 'defineStack()' refuses an
// unprefixed object name (ADR-0028).
import { ObjectSchema } from '@objectstack/spec/data';

export const fact_orders = ObjectSchema.create({
  name: 'fact_orders',
  label: 'Fact Orders',
  datasource: 'warehouse',
  external: { remoteSchema: 'mart', remoteName: 'fact_orders', columnMap: { 'OrderTotal': 'order_total', '客户': 'customerName' } },
  // Remote primary key: id
  // Preserved as a COMMENT because 'ServiceObject' has no authorable key for a
  // federated object's remote primary key: 'fields.<f>.primaryKey' is
  // not part of the field schema, so emitting it produced a draft that neither
  // 'tsc' nor 'ObjectSchema' accepted. Nothing below reads this line.
  // It names the column(s) THIS DRAFT WAS GIVEN as the key. For a COMPOSITE key
  // a driver's introspection can report only the first column, so treat the list as a
  // lower bound and check it against the remote table before relying on it.
  fields: {
    id: { type: 'text', label: 'Id' },
    order_total: { type: 'number', label: 'Order Total' },
    customerName: { type: 'text', label: 'CustomerName' }, // REVIEW: unrecognised remote type — defaulted to 'text', verify
  },
  // Org-wide default (OWD): who can see records they do NOT own. ADR-0090 D1
  // requires this to be an authored decision rather than an accident — the
  // \`security-owd-unset\` author-time rule refuses an object without it, so a
  // draft that omitted it could not compile. 'private' is the rule's own
  // recommended default: owner + explicit shares. Widen it deliberately.
  sharingModel: 'private',
});
`;
