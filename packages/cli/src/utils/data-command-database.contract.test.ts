// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47190] No command that boots the schema stack names the primary database
 * alone: it takes the name from `reportedDatabase` / `printReportedDatabase`
 * (`./declared-default-database.ts`), which answer with the declared default
 * datasource where the deployment's objects are there and the primary is only
 * the fallback SQLite file.
 *
 * The family is read off the source tree, so a new command is in it on the day
 * it lands. A command that works on the primary's own handle says so in
 * {@link PRIMARY_ONLY}, with the reason; a row that no longer holds is red too.
 *
 * [#47247] The same walk holds that each of them connects that datasource: the
 * boot does it for every caller, and one that must not says so in
 * {@link OPT_OUTS}, with the reason.
 *
 * What the commands print on a real server:
 * `schema-migration-lock.data-commands-declared-default-database.integration.test.ts`;
 * what they read and write there:
 * `schema-migration-lock.declared-datasource-commands.integration.test.ts`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMMANDS = join(SRC, 'commands');

/** Commands whose rows are read and written on the primary's own handle, whatever the declared default is. */
const PRIMARY_ONLY: Record<string, string> = {
  'migrate/duplicates.ts': 'its probes run on the engine\'s default driver, the primary, not where the engine keeps the objects',
  'migrate/multi-value-columns.ts': 'it reads and repairs the columns the primary driver reports',
  'migrate/organization-ownership.ts': 'the ceremony reads and writes on `stack.driver`, the primary',
};

/** Modules whose boot connects no declared datasource (`composeDeclaredDatasources: false`), and why. */
const OPT_OUTS: Record<string, string> = {
  'commands/migrate/organization-ownership.ts': 'the ceremony reads and writes on `stack.driver`, and drops columns by the drift of the drivers its boot planned',
};

/** The names a command can reach the primary's own description by. */
const PRIMARY_NAMES = new Set(['dbLabel', 'describeDatabase', 'describeDriverConnection']);

/** The askings that answer with the database the rows are in; `databaseOf` names it per driver (`unmapped-columns`). */
const ASKINGS = new Set(['reportedDatabase', 'printReportedDatabase', 'databaseOf']);

interface Reading {
  boots: boolean;
  /** Reads of {@link PRIMARY_NAMES}, as `name:line`. */
  primary: string[];
  /** Uses of {@link ASKINGS}. */
  reported: number;
  /** Does it print a `Database:` line or emit a `database` key? */
  names: boolean;
}

/** One file, read as syntax: a comment or a string never counts as a read. */
function readSource(text: string): Reading {
  const file = ts.createSourceFile('command.ts', text, ts.ScriptTarget.Latest, true);
  const found: Reading = { boots: false, primary: [], reported: 0, names: false };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node)) {
      if (node.text === 'bootSchemaStack') found.boots = true;
      if (PRIMARY_NAMES.has(node.text)) found.primary.push(`${node.text}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      if (ASKINGS.has(node.text)) found.reported += 1;
    }
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'database') found.names = true;
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) && /^\s*Database(:|$)/.test(node.text)) found.names = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) yield path;
  }
}

const family = new Map(
  [...sources(COMMANDS)]
    .map((path) => [relative(COMMANDS, path).replace(/\\/g, '/'), readSource(readFileSync(path, 'utf8'))] as const)
    .filter(([, reading]) => reading.boots),
);

describe('the commands that boot the schema stack name the database they read and change', () => {
  it('the walk finds the family', () => {
    expect([...family.keys()]).toEqual(expect.arrayContaining([
      'audit/verify.ts', 'migrate/apply.ts', 'migrate/blank-single-values.ts', 'migrate/stored-references/bind.ts',
      'plugin/trust/add.ts', 'storage/orphans.ts',
    ]));
  });

  it('none reads the name of the primary alone', () => {
    const alone = [...family].filter(([name, r]) => r.primary.length > 0 && !(name in PRIMARY_ONLY));
    expect(
      Object.fromEntries(alone.map(([name, r]) => [name, r.primary])),
      'print with printReportedDatabase(stack), and give --json reportedDatabase(stack).database',
    ).toEqual({});
  });

  it('each one that names a database asks for the one the rows are in', () => {
    const silent = [...family].filter(([name, r]) => r.names && r.reported === 0 && !(name in PRIMARY_ONLY));
    expect(silent.map(([name]) => name)).toEqual([]);
  });

  it('each exception still names the primary, and nothing else', () => {
    for (const name of Object.keys(PRIMARY_ONLY)) {
      expect({ name, primary: (family.get(name)?.primary.length ?? 0) > 0, reported: family.get(name)?.reported })
        .toEqual({ name, primary: true, reported: 0 });
    }
  });

  it('the reading tells the two apart, and does not count a comment', () => {
    const boot = 'const stack = await bootSchemaStack({});';
    expect(readSource(`${boot} /** stack.dbLabel */ printReportedDatabase(stack); emitJson({ database: reportedDatabase(stack).database });`))
      .toEqual({ boots: true, primary: [], reported: 2, names: true });
    expect(readSource(`${boot}\nconst { dbLabel } = stack;\nprintInfo(\`Database: \${dbLabel}\`);`))
      .toEqual({ boots: true, primary: ['dbLabel:2', 'dbLabel:3'], reported: 0, names: true });
    expect(readSource(`${boot} printKV('  Database', stack['x']);`)).toMatchObject({ names: true, reported: 0 });
  });
});

/** Every value `composeDeclaredDatasources` is given in one file, as source text. */
function optionValues(text: string): string[] {
  const file = ts.createSourceFile('module.ts', text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'composeDeclaredDatasources') found.push(node.initializer.getText());
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'composeDeclaredDatasources') found.push(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('[#47247] every command that boots the schema stack connects the declared default datasource', () => {
  const given = new Map(
    [...sources(SRC)]
      .map((path) => [relative(SRC, path).replace(/\\/g, '/'), optionValues(readFileSync(path, 'utf8'))] as const)
      .filter(([, values]) => values.length > 0),
  );

  it('the boot connects it for a caller that says nothing', () => {
    const file = ts.createSourceFile('boot.ts', readFileSync(join(SRC, 'utils/schema-migrate.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
    const conditions: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isIfStatement(node) && node.thenStatement.getText().includes('new DeclaredDatasourceConnectionPlugin(')) {
        conditions.push(node.expression.getText());
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(conditions).toHaveLength(1);
    expect(conditions[0]).toContain('opts.composeDeclaredDatasources !== false');
  });

  it('a caller that opts out has a row with its reason, and no row is left over', () => {
    const out = [...given].filter(([, values]) => values.includes('false')).map(([name]) => name);
    expect(out.sort()).toEqual(Object.keys(OPT_OUTS).sort());
  });

  it('no caller decides it at run time, out of this reading', () => {
    expect([...given].filter(([, values]) => values.some((value) => value !== 'true' && value !== 'false'))).toEqual([]);
    expect(optionValues('boot({ composeDeclaredDatasources: false }); boot({ composeDeclaredDatasources });'))
      .toEqual(['false', 'composeDeclaredDatasources']);
  });
});
