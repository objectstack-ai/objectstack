// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN (#16541) — what `os generate <type> <name>` would write must PARSE, and
 * the check that decides it is the one the command actually runs.
 *
 * ## The defect
 *
 * `generate.ts` ran NO name validation at all — no `validateProjectName`, no
 * sanitiser — so its accepted set was strictly wider than `os create`'s, and
 * the name went into a binding position untouched:
 *
 *     os generate object foo.bar          exit 0
 *     src/objects/foo.bar.object.ts   ->  const foo.bar = ObjectSchema.create({
 *     src/objects/index.ts            ->  export { default as foo.bar } from './foo.bar.object';
 *
 * One name, TWO broken files, and a command that reported success. The blast
 * radius is 14 emission sites across 7 generators plus the barrel the command
 * rewrites, which is why the refusal lives at the single point where the name
 * has finished being derived rather than at each site.
 *
 * ## ⛔ What this pin deliberately does NOT assert
 *
 * It does not assert any charset, and it does not assert a MAPPING from a name
 * to a repaired identifier. `os create`'s sibling pin
 * (`create-plugin-identifier-parses.test.ts`, #15892) does assert a mapping,
 * because a maintainer ruling gave it one. No such ruling exists for
 * `os generate`, whose starting point (no gate at all) differs from
 * `create`'s (an npm-charset gate) — so the only property pinned here is the
 * one that needs no adjudication: the command must not exit 0 having written
 * TypeScript the compiler cannot parse. A future ruling may ADD a sanitiser or
 * a gate on top; it must not turn this file green by making the refusal quiet.
 *
 * ## Why the roster is derived
 *
 * `GENERATOR_SCAFFOLD_TARGETS` is built from `GENERATORS` itself, so a
 * generator added tomorrow is measured by this file on the day it lands rather
 * than the day someone remembers to extend a list. The barrel line is rebuilt
 * from `metadataFileName` for the same reason.
 *
 * ## The controls, and why there are three
 *
 * A parse check that resolves nothing reports zero diagnostics and reads
 * exactly like a pass, so a green here is only worth something if the same
 * instrument can be made to fail:
 *
 *   - CONTROL — `order-line` must produce ZERO failures for every generator,
 *     and must emit its binding, `OrderLine` plus the type's suffix
 *     (`scaffoldBinding`). This half is what a fix that narrowed
 *     acceptance too far would break, and a parse-only assertion would not
 *     notice.
 *   - CANARY — `foo.bar`, the card's measured name, must produce a failure for
 *     every generator AND for the barrel line. This is the reading that proves
 *     the harness is wired to real bytes.
 *   - DISCRIMINATOR — `field`. A rule written about identifier CHARACTERS
 *     passes it everywhere (every character is a letter), and so does a rule
 *     written about reserved words. Neither is right: the object scaffold
 *     binds it as `Field`, the builder it also imports, and a module that
 *     declares one name twice does not parse, while the view scaffold binds
 *     `FieldViews` and parses. `class`, refused here while the bindings were
 *     camelCase, now binds `Class` and parses everywhere: no reserved word
 *     starts upper-case.
 */

import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GENERATOR_SCAFFOLD_TARGETS, barrelExportLine, barrelModuleSpecifier, scaffoldBinding } from '../src/commands/generate.js';
import { metadataFileName } from '../src/utils/metadata-file-name.js';
import { findEmissionParseFailures } from '../src/utils/emitted-source-parses.js';
import { probeBindings } from './helpers/scaffold-bindings.js';

/**
 * `toSnakeCase` as `generate.ts` spells it. Restated rather than exported
 * because exporting it would widen the command module's public surface for a
 * test's convenience; it is three characters of regex and it is pinned by the
 * filename assertion below, which fails if the two ever disagree.
 */
function toSnakeCase(str: string): string {
  return str.replace(/[-]/g, '_').replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, '');
}

/**
 * The two emissions one `os generate <type> <name>` produces, built the way
 * the command builds them.
 */
function emissionsFor(type: string, generate: (name: string) => string, name: string) {
  const fileName = metadataFileName(type, toSnakeCase(name));
  if (fileName === null) throw new Error(`no file naming convention for type: ${type}`);
  const moduleSpecifier = barrelModuleSpecifier(fileName);
  return {
    fileName,
    scaffold: { label: fileName, source: generate(name) },
    // The line the command appends, from the command's own builder: the
    // scaffold's binding, re-exported by name.
    barrel: {
      label: 'index.ts',
      source: barrelExportLine(type, name, moduleSpecifier).line,
    },
  };
}

// [#21325] A binding scaffold (`view`, `action`, `flow`, `app`) renders against
// references resolved off the project's stack, and throws without them. What
// this file judges is the NAME in identifier positions, so each is handed the
// probe stack's bindings (`helpers/scaffold-bindings.ts`), which only ever
// land inside string literals.
const ROSTER = GENERATOR_SCAFFOLD_TARGETS.map((t) => ({
  type: t.type,
  generate: (name: string) => t.generate(name, undefined, probeBindings(t)),
}));

describe('[#16541] the roster this pin runs over is derived from GENERATORS', () => {
  it('covers the seven scaffolding subcommands, and any added later', () => {
    // Not a frozen list: the assertion is that the derived roster is non-empty
    // and that today's known types are IN it, so a new generator arrives
    // measured rather than unmeasured.
    const types = ROSTER.map((t) => t.type);
    for (const known of ['object', 'view', 'action', 'flow', 'dashboard', 'app', 'skill']) {
      expect(types).toContain(known);
    }
    expect(types.length).toBeGreaterThanOrEqual(7);
  });
});

describe('[#16541] CONTROL — an ordinary name still emits, and still parses', () => {
  it.each(ROSTER)('$type emits parseable TypeScript for `order-line`', async ({ type, generate }) => {
    const { scaffold, barrel } = emissionsFor(type, generate, 'order-line');
    expect(await findEmissionParseFailures([scaffold, barrel])).toEqual([]);
  });

  it.each(ROSTER)('$type derives the PascalCase `OrderLine…`, exported by name and re-exported by it', ({ type, generate }) => {
    const { scaffold, barrel } = emissionsFor(type, generate, 'order-line');
    const binding = scaffoldBinding(type, 'order-line');
    expect(binding).toMatch(/^OrderLine[A-Za-z]*$/);
    expect(scaffold.source).toContain(`export const ${binding}`);
    expect(scaffold.source).not.toMatch(/^export default /m);
    expect(barrel.source).toMatch(new RegExp(`^export \\{ ${binding} \\} from `));
  });

  it.each(ROSTER)('$type leaves the written filename as the registry derives it', ({ type, generate }) => {
    const { fileName } = emissionsFor(type, generate, 'order-line');
    expect(fileName).toContain('order_line');
  });
});

describe('[#16541] CANARY — the card`s measured name is refused, at both emissions', () => {
  it.each(ROSTER)('$type refuses `foo.bar`', async ({ type, generate }) => {
    const { scaffold, barrel } = emissionsFor(type, generate, 'foo.bar');
    const failures = await findEmissionParseFailures([scaffold, barrel]);
    // Both files, not one: a barrel-only or scaffold-only reading would leave
    // half the defect standing.
    expect(failures.map((f) => f.label)).toEqual([scaffold.label, 'index.ts']);
    for (const failure of failures) {
      expect(failure.diagnostics.length, `${type} ${failure.label}`).toBeGreaterThan(0);
    }
  });

  it('reports the exact pre-fix bytes the card measured as broken', async () => {
    const object = ROSTER.find((t) => t.type === 'object');
    if (!object) throw new Error('the `object` generator is gone');
    const { scaffold } = emissionsFor('object', object.generate, 'foo.bar');
    expect(scaffold.source).toContain('export const Foo.bar = ObjectSchema.create({');
    const failures = await findEmissionParseFailures([scaffold]);
    expect(failures).toHaveLength(1);
    expect(failures[0].diagnostics.length).toBeGreaterThan(0);
  });
});

describe('[#16541] DISCRIMINATOR — the verdict comes from the emitted module, not from a charset', () => {
  /**
   * `field` is every-character-legal and no reserved word. What the emitted
   * bytes do with it is measured here rather than asserted from a word list:
   * the object scaffold binds `Field`, the name of the builder it imports, and
   * a module declaring one name twice does not parse; the view scaffold binds
   * `FieldViews` and parses.
   */
  it('`field` is refused where its binding redeclares an import', async () => {
    const object = ROSTER.find((t) => t.type === 'object');
    if (!object) throw new Error('the `object` generator is gone');
    const { scaffold } = emissionsFor('object', object.generate, 'field');
    expect(scaffold.source).toContain("import { ObjectSchema, Field } from '@objectstack/spec/data';");
    expect(scaffold.source).toContain('export const Field =');
    const failures = await findEmissionParseFailures([scaffold]);
    expect(failures.map((f) => f.label)).toEqual([scaffold.label]);
    expect(failures[0].diagnostics.some((d) => d.includes("'Field'"))).toBe(true);
  });

  it('`field` is accepted where the generator appends a suffix to it', async () => {
    const view = ROSTER.find((t) => t.type === 'view');
    if (!view) throw new Error('the `view` generator is gone');
    const { scaffold } = emissionsFor('view', view.generate, 'field');
    expect(scaffold.source).toContain('export const FieldViews:');
    expect(await findEmissionParseFailures([scaffold])).toEqual([]);
  });

  it.each(ROSTER)('$type: `class`, a reserved word, binds a PascalCase name that parses', async ({ type, generate }) => {
    const { scaffold, barrel } = emissionsFor(type, generate, 'class');
    expect(scaffold.source).toContain(`export const ${scaffoldBinding(type, 'class')}`);
    expect(await findEmissionParseFailures([scaffold, barrel])).toEqual([]);
  });
});

describe('[#16541] the check answers about BYTES, so it also sees breakage off the identifier', () => {
  /**
   * A rule about identifier characters would pass both of these: neither name
   * damages the identifier. They damage the string literal and the doc comment
   * the same name is ALSO interpolated into, and the result is the same defect
   * — `exit 0` on a file that is not TypeScript.
   */
  it.each([
    { name: "a'b", why: 'a quote closes the emitted string literal early' },
    { name: 'a*/b', why: 'a comment terminator closes the emitted doc comment early' },
  ])('refuses `$name` ($why)', async ({ name }) => {
    const object = ROSTER.find((t) => t.type === 'object');
    if (!object) throw new Error('the `object` generator is gone');
    const { scaffold } = emissionsFor('object', object.generate, name);
    expect(await findEmissionParseFailures([scaffold])).not.toEqual([]);
  });
});

describe('the barrel line resolves under Node ESM (`moduleResolution: "NodeNext"`)', () => {
  /**
   * The starter's barrels name every module with its `.js` extension
   * (`export { Company } from './company.object.js'`), and so does the line
   * `os g` appends beside them. `NodeNext` — the resolution Node's own ESM
   * loader implies — refuses an extensionless relative specifier;
   * `bundler`, the starter's own setting, accepts either, which is how an
   * extensionless generated line used to pass the starter's typecheck while
   * breaking the same project under `NodeNext`.
   *
   * Measured with the compiler over a real two-file program on disk: the
   * appended line, and a stand-in module at the written filename exporting the
   * binding by name, as the scaffold does, so the only question the
   * program can answer wrongly is whether the specifier resolves. The scaffold
   * itself is not compiled here — it imports `@objectstack/spec`, which a
   * temporary directory cannot resolve, and its parse is pinned above.
   */
  async function nodeNextDiagnostics(fileName: string, binding: string, barrelLine: string): Promise<string[]> {
    const { default: ts } = await import('typescript');
    const dir = mkdtempSync(join(tmpdir(), 'os-g-barrel-nodenext-'));
    try {
      writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ type: 'module' })}\n`);
      writeFileSync(join(dir, fileName), `export const ${binding} = {};\n`);
      writeFileSync(join(dir, 'index.ts'), `${barrelLine}\n`);
      const program = ts.createProgram([join(dir, 'index.ts')], {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        target: ts.ScriptTarget.ES2022,
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
      });
      return ts.getPreEmitDiagnostics(program).map((d) => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it.each(ROSTER)('$type: the line names the written file with `.js`', ({ type, generate }) => {
    const { fileName, barrel } = emissionsFor(type, generate, 'order_line');
    expect(barrel.source).toMatch(new RegExp(`from '\\./${fileName.replace(/\.ts$/, '').replace(/\./g, '\\.')}\\.js';$`));
  });

  it.each(ROSTER)('$type: the line typechecks under NodeNext', async ({ type, generate }) => {
    const { fileName, barrel } = emissionsFor(type, generate, 'order_line');
    expect(await nodeNextDiagnostics(fileName, scaffoldBinding(type, 'order_line'), barrel.source)).toEqual([]);
  });

  it('CONTROL: the extensionless spelling this command used to write does not resolve', async () => {
    // Without this a program that resolved nothing would read as a pass. The
    // code is not pinned: TypeScript 5 (the starter's range) answers TS2835,
    // the 6.x this repository compiles with answers TS2307 — both name the
    // specifier that did not resolve, and that is what is asserted.
    const object = ROSTER.find((t) => t.type === 'object');
    if (!object) throw new Error('the `object` generator is gone');
    const { fileName } = emissionsFor('object', object.generate, 'order_line');
    const bareSpecifier = `./${fileName.replace(/\.ts$/, '')}`;
    const bare = barrelExportLine('object', 'order_line', bareSpecifier).line;
    const diagnostics = await nodeNextDiagnostics(fileName, scaffoldBinding('object', 'order_line'), bare);
    expect(diagnostics.some((d) => d.includes(`'${bareSpecifier}'`)), diagnostics.join('\n')).toBe(true);
  });
});
