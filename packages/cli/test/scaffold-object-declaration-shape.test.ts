// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN — every door this package opens onto a `*.object.ts` writes the ONE
 * authorised declaration shape, and they all write the SAME one.
 *
 * ## The ruling
 *
 * Ruling 5644350230 (director seat, decision batch #122 item 1) made
 * `ObjectSchema.create({ … })` the one authorised shape for a `*.object.ts`.
 * The factory parses the declaration against `ObjectSchema` when the file is
 * evaluated, so a mistake surfaces where it was written; a
 * `Data.ServiceObject`-annotated literal defers every check to a build the
 * author may never run. `os init` (both object-bearing `TEMPLATES`) and
 * `os generate object` were the outliers: `create-objectstack`'s starter,
 * `schema-design.mdx` ("Every object definition follows this pattern") and the
 * in-repo object files already stood on the factory.
 *
 * ## Why parity is a pin and not a comment
 *
 * `generate.ts`'s object generator declares that it emits what the `os init`
 * templates emit, so "the two doors an author can arrive through agree". That
 * sentence held the `sharingModel` VALUE for years while both doors kept a
 * declaration SHAPE nobody compared. A shape moved at one door and not the
 * other is the exact drift this file turns red on.
 *
 * ## What is read, and with what
 *
 * The TypeScript parser, over the exact bytes each emitter returns — the same
 * instrument `emitted-source-parses.ts` uses, and for the same reason: a regex
 * over the source is a second opinion about the grammar. The file's shape is
 * reduced to a signature:
 *
 *   - how `ObjectSchema` is imported from `@objectstack/spec/data` — a VALUE
 *     import is load-bearing, because `import type` is erased at compile time
 *     and the emitted module would throw on its first evaluation;
 *   - each top-level declaration: whether it carries a type annotation, and
 *     what its initializer is;
 *   - (#32393, parity only) whether that declaration is exported by name, and
 *     how the `fields` entries are written — `Field.*` builders or raw
 *     `{ type }` literals. Neither is part of the ruled shape, so neither is a
 *     finding on its own; both are in the signature the doors must share;
 *   - what the file default-exports: nothing. Both barrels (`os init`'s
 *     `src/objects/index.ts` and the line `os generate` appends) re-export
 *     the declared binding BY NAME, the way every starter file is exported
 *     (maintainer ruling 7690621767: PascalCase named exports, no default),
 *     so the binding must be exported by name and the file must carry no
 *     default export.
 *
 * ## The controls
 *
 * A reader that cannot tell the two shapes apart would pass every emitter.
 * So the pre-ruling annotated literal is read by the same function and must
 * be refused, and a type-only factory import must be refused too — each
 * proves one half of the judgement can go red.
 */

import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { TEMPLATES, sanitizeNamespace } from '../src/commands/init.js';
import { GENERATOR_SCAFFOLD_TARGETS } from '../src/commands/generate.js';

const SPEC_DATA = '@objectstack/spec/data';

/** The declaration shape of one emitted `*.object.ts`, binding names abstracted. */
interface DeclarationShape {
  /** `ObjectSchema` from `@objectstack/spec/data`: a value import, a type-only one, or none. */
  factoryImport: 'value' | 'type-only' | 'absent';
  /**
   * Every top-level `const`/`let`/`var` declarator, in source order: whether
   * the statement exports it by name, and (#32393) how the `fields` entries of
   * an `ObjectSchema.create({ … })` argument are written — `Field.*` for a
   * builder call, else the node kind — each spelling once, sorted.
   */
  declarations: Array<{ binding: string; annotated: boolean; initializer: string; exported: boolean; fields: string[] }>;
  /** What `export default` names: `binding` when it is the declared binding, else the node kind. */
  defaultExport: string | null;
}

function readShape(source: string): DeclarationShape {
  const file = ts.createSourceFile('emitted.object.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let factoryImport: DeclarationShape['factoryImport'] = 'absent';
  const declarations: DeclarationShape['declarations'] = [];
  let defaultExport: string | null = null;
  let defaultName: string | null = null;

  for (const stmt of file.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const spec = ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : '';
      const bindings = stmt.importClause?.namedBindings;
      if (spec !== SPEC_DATA || !bindings || !ts.isNamedImports(bindings)) continue;
      const named = bindings.elements.find((e) => (e.propertyName ?? e.name).text === 'ObjectSchema');
      if (!named) continue;
      factoryImport = stmt.importClause!.isTypeOnly || named.isTypeOnly ? 'type-only' : 'value';
    } else if (ts.isVariableStatement(stmt)) {
      const exported = ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
      for (const decl of stmt.declarationList.declarations) {
        const init = decl.initializer;
        let initializer = init ? ts.SyntaxKind[init.kind] : 'none';
        const fields = new Set<string>();
        if (init && ts.isCallExpression(init)) {
          const callee = init.expression.getText(file).replace(/\s+/g, '');
          const arg = init.arguments.length === 1 && ts.isObjectLiteralExpression(init.arguments[0]);
          initializer = `${callee}(${arg ? '{…}' : '?'})`;
          const fieldsProp = arg
            ? (init.arguments[0] as ts.ObjectLiteralExpression).properties.find(
              (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(file) === 'fields')
            : undefined;
          if (fieldsProp && ts.isObjectLiteralExpression(fieldsProp.initializer)) {
            for (const p of fieldsProp.initializer.properties) {
              const value = ts.isPropertyAssignment(p) ? p.initializer : undefined;
              fields.add(
                value && ts.isCallExpression(value) && /^Field\.\w+$/.test(value.expression.getText(file))
                  ? 'Field.*'
                  : ts.SyntaxKind[(value ?? p).kind],
              );
            }
          }
        }
        declarations.push({
          binding: decl.name.getText(file),
          annotated: decl.type !== undefined,
          initializer,
          exported,
          fields: [...fields].sort(),
        });
      }
    } else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      defaultName = ts.isIdentifier(stmt.expression) ? stmt.expression.text : null;
      defaultExport = defaultName ?? ts.SyntaxKind[stmt.expression.kind];
    }
  }
  if (defaultName !== null && declarations.some((d) => d.binding === defaultName)) defaultExport = 'binding';
  return { factoryImport, declarations, defaultExport };
}

/** Every way `shape` departs from the authorised declaration. Empty = conforming. */
function shapeFindings(shape: DeclarationShape): string[] {
  const findings: string[] = [];
  if (shape.factoryImport !== 'value') {
    findings.push(`\`ObjectSchema\` is not value-imported from '${SPEC_DATA}' (${shape.factoryImport})`);
  }
  if (shape.declarations.length !== 1) {
    findings.push(`expected exactly one top-level declaration, found ${shape.declarations.length}`);
  }
  for (const d of shape.declarations) {
    if (d.initializer !== 'ObjectSchema.create({…})') {
      findings.push(`\`${d.binding}\` is initialised by ${d.initializer}, not ObjectSchema.create({…})`);
    }
    if (d.annotated) findings.push(`\`${d.binding}\` carries a type annotation`);
  }
  for (const d of shape.declarations) {
    if (!d.exported) findings.push(`\`${d.binding}\` is not exported by name`);
  }
  if (shape.defaultExport !== null) {
    findings.push(`the file default-exports ${shape.defaultExport}; the declared binding is exported by name only`);
  }
  return findings;
}

/**
 * The shape with binding names dropped, so two doors compare on shape alone.
 * Whether the binding is exported by name and how its fields are written are
 * part of it (#32393): `os generate object` moved to `Field.*` builders and a
 * named export while the `os init` templates kept raw `{ type }` literals and
 * a default-only export, and a signature without those two read the doors as
 * one shape throughout.
 */
function signature(shape: DeclarationShape): string {
  return JSON.stringify({
    factoryImport: shape.factoryImport,
    declarations: shape.declarations.map(({ annotated, initializer, exported, fields }) =>
      ({ annotated, initializer, exported, fields })),
    defaultExport: shape.defaultExport,
  });
}

// ── The roster: derived, both halves ─────────────────────────────────────

const PROJECT_NAME = 'my-app';
const namespace = sanitizeNamespace(PROJECT_NAME);

const INIT_DOORS = Object.entries(TEMPLATES).flatMap(([key, template]) =>
  Object.entries(template.srcFiles ?? {})
    .filter(([file]) => file.endsWith('.object.ts'))
    .map(([file, render]) => ({ door: `os init -t ${key} → ${file}`, source: render(PROJECT_NAME, namespace) })),
);

const GENERATE_DOORS = GENERATOR_SCAFFOLD_TARGETS
  .filter((g) => g.type === 'object')
  .map((g) => ({ door: `os generate ${g.type} order_line`, source: g.generate('order_line') }));

const DOORS = [...INIT_DOORS, ...GENERATE_DOORS];

describe('the roster is derived and covers both commands', () => {
  it('reads every `os init` object template and the `os generate object` emitter', () => {
    // `app` and `plugin` each emit one object file today; a template added
    // tomorrow joins the roster by being in `TEMPLATES`, not by being listed.
    expect(INIT_DOORS.length).toBeGreaterThanOrEqual(2);
    expect(GENERATE_DOORS).toHaveLength(1);
  });
});

describe('every door writes `ObjectSchema.create({ … })`', () => {
  it.each(DOORS)('$door', ({ source }) => {
    expect(shapeFindings(readShape(source))).toEqual([]);
  });
});

describe('`os init` and `os generate object` write the SAME declaration shape', () => {
  it('one signature across every door', () => {
    const signatures = new Map(DOORS.map((d) => [d.door, signature(readShape(d.source))]));
    expect(new Set(signatures.values()).size, JSON.stringify(Object.fromEntries(signatures), null, 2)).toBe(1);
  });
});

describe('controls — the reader can refuse each half', () => {
  it('refuses the pre-ruling `Data.ServiceObject`-annotated literal', () => {
    const legacy = [
      "import * as Data from '@objectstack/spec/data';",
      '',
      'const myAppItem: Data.ServiceObject = {',
      "  name: 'my_app_item',",
      '  fields: {},',
      '};',
      '',
      'export default myAppItem;',
      '',
    ].join('\n');
    const findings = shapeFindings(readShape(legacy));
    expect(findings).toContain('`ObjectSchema` is not value-imported from \'@objectstack/spec/data\' (absent)');
    expect(findings).toContain('`myAppItem` is initialised by ObjectLiteralExpression, not ObjectSchema.create({…})');
    expect(findings).toContain('`myAppItem` carries a type annotation');
  });

  it('refuses a type-only factory import, which is erased before the module runs', () => {
    const typeOnly = [
      "import type { ObjectSchema } from '@objectstack/spec/data';",
      '',
      "export const MyAppItem = ObjectSchema.create({ name: 'my_app_item', fields: {} });",
      '',
    ].join('\n');
    expect(shapeFindings(readShape(typeOnly))).toEqual([
      '`ObjectSchema` is not value-imported from \'@objectstack/spec/data\' (type-only)',
    ]);
  });

  it('[#32393] the signature tells a raw `{ type }` field and a default-only export apart, each alone', () => {
    const generated = signature(readShape(GENERATE_DOORS[0].source));
    // `named`: the binding exported by name and nothing else, the ruled shape;
    // otherwise the camelCase declaration with a default export these doors
    // wrote before ruling 7690621767.
    const objectFile = (opts: { named: boolean; builder: boolean }) => [
      `import { ObjectSchema${opts.builder ? ', Field' : ''} } from '@objectstack/spec/data';`,
      '',
      `${opts.named ? 'export const MyAppItem' : 'const myAppItem'} = ObjectSchema.create({`,
      "  name: 'my_app_item',",
      `  fields: { name: ${opts.builder ? "Field.text({ label: 'Name' })" : "{ type: 'text', label: 'Name' }"} },`,
      "  sharingModel: 'private',",
      '});',
      '',
      ...(opts.named ? [] : ['export default myAppItem;', '']),
    ].join('\n');
    // A raw `{ type }` field is still the ruled declaration; only the parity
    // signature tells it apart.
    expect(shapeFindings(readShape(objectFile({ named: true, builder: false })))).toEqual([]);
    expect(shapeFindings(readShape(objectFile({ named: true, builder: true })))).toEqual([]);
    // A default-only export is a finding of its own.
    for (const builder of [false, true]) {
      expect(shapeFindings(readShape(objectFile({ named: false, builder })))).toEqual([
        '`myAppItem` is not exported by name',
        'the file default-exports binding; the declared binding is exported by name only',
      ]);
    }
    expect(signature(readShape(objectFile({ named: false, builder: false })))).not.toBe(generated);
    expect(signature(readShape(objectFile({ named: true, builder: false })))).not.toBe(generated);
    expect(signature(readShape(objectFile({ named: false, builder: true })))).not.toBe(generated);
    expect(signature(readShape(objectFile({ named: true, builder: true })))).toBe(generated);
  });
});
