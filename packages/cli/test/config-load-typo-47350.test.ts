// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two typos a first object file gets are answered with the file, the line
 * and the right name (#47350): a mistyped helper (`Field.txet`) and a mistyped
 * field type (`type: 'selcet'`).
 *
 * The first used to read `Field2.txet is not a function`: no place, and a name
 * the author never wrote. The second pointed at the object, not the field, and
 * listed every type without saying which one was near.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { loadConfig } from '../src/utils/config';
import { linkSpec } from './helpers/define-stack-fixture.js';

/** Two object modules, so that the bundle repeats the `Field` import and renames one. */
const CONFIG = `import { defineStack } from '@objectstack/spec';
import { Person } from './src/objects/person.object';
import { Company } from './src/objects/company.object';

export default defineStack({
  manifest: { id: 'com.example.typo', namespace: 'typo', version: '0.1.0', type: 'app', name: 'Typo' },
  objects: [Person, Company],
});
`;

const PERSON = `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Person = ObjectSchema.create({
  name: 'typo_person',
  label: 'Person',
  sharingModel: 'private',
  fields: { name: Field.text({ label: 'Name' }) },
});
`;

const company = (fields: string, extra = '', imports = 'ObjectSchema, Field') => `import { ${imports} } from '@objectstack/spec/data';
${extra}
export const Company = ObjectSchema.create({
  name: 'typo_company',
  label: 'Company',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Name' }),
${fields}
  },
});
`;

let root = '';
let count = 0;

/** The message of the load of a project whose company module is `text`, and that module's lines. */
async function refusal(text: string): Promise<{ message: string; at: (needle: string) => string; cause: unknown }> {
  const dir = join(root, `p${++count}`);
  const files = {
    'objectstack.config.ts': CONFIG,
    'src/objects/person.object.ts': PERSON,
    'src/objects/company.object.ts': text,
    'package.json': JSON.stringify({ name: 'typo', version: '0.0.0', private: true, type: 'module' }),
  };
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  linkSpec(dir);
  const file = relative(process.cwd(), join(dir, 'src/objects/company.object.ts'));
  const shown = file.startsWith('..') ? join(dir, 'src/objects/company.object.ts') : file;
  const at = (needle: string) => {
    const before = text.slice(0, text.indexOf(needle)).split('\n');
    return `${shown}:${before.length}:${before[before.length - 1].length + 1}`;
  };
  try {
    await loadConfig(join(dir, 'objectstack.config.ts'));
  } catch (error) {
    return { message: (error as Error).message, at, cause: (error as Error).cause };
  }
  throw new Error('expected the config to be refused');
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-config-load-typo-'));
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('a helper that does not exist', { timeout: 60_000 }, () => {
  it('is named as the author wrote it, with its place and the nearest helper', async () => {
    const { message, at, cause } = await refusal(company(`    size: Field.txet({ label: 'Size' }),`));
    expect(message).toBe(`${at('txet')} · Field.txet is not a function. Did you mean 'Field.text'?`);
    // The case is the reported one: the bundle's own name for the import differs.
    expect((cause as Error).message).toMatch(/^Field\d+\.txet is not a function$/);
  });

  it('is found under a renamed import and by the other name of a type', async () => {
    const text = company(`    size: F.dropdown({ label: 'Size' }),`, '', 'ObjectSchema, Field, Field as F');
    const { message, at } = await refusal(text);
    expect(message).toBe(`${at('dropdown')} · F.dropdown is not a function. Did you mean 'F.select'?`);
  });

  it('of an export that does not list its members is located, with no suggestion', async () => {
    const { message, at } = await refusal(company('').replace('ObjectSchema.create', 'ObjectSchema.craete'));
    expect(message).toBe(`${at('craete')} · ObjectSchema.craete is not a function.`);
  });

  it('of the app\'s own object is located, with no suggestion', async () => {
    const { message, at } = await refusal(company(`    size: own.txet(),`, 'const own: any = { text: () => 1 };'));
    expect(message).toBe(`${at('txet')} · own.txet is not a function.`);
  });
});

describe('a field type that does not exist', { timeout: 60_000 }, () => {
  it('is located at the `type` and answered with the nearest type, the list after it', async () => {
    const { message, at } = await refusal(company(`    size: {\n      label: 'Size',\n      type: 'selcet',\n    },`));
    expect(message.startsWith(`${at("'selcet'")} · Validation failed (1 issue):`)).toBe(true);
    expect(message).toContain("✗ fields.size.type: Unknown field type 'selcet'. Did you mean 'select'? Valid types: text, textarea,");
  });

  it('with no near match still lists every type', async () => {
    const { message, at } = await refusal(company(`    size: { label: 'Size', type: 'qqqqqqqqqq' },`));
    expect(message.startsWith(at("'qqqqqqqqqq'"))).toBe(true);
    expect(message).toContain("Unknown field type 'qqqqqqqqqq'. Valid types: text, textarea,");
    expect(message).toContain('vector');
  });

  it('is found in the argument of a field helper', async () => {
    const { message, at } = await refusal(company(`    size: Field.text({ label: 'Size', type: 'nubmer' as any }),`));
    expect(message.startsWith(at("'nubmer'"))).toBe(true);
    expect(message).toContain("Did you mean 'number'?");
  });

  it('beside another issue keeps the place of the call and names its own line', async () => {
    const text = company(`    size: { label: 'Size', type: 'selcet' },\n    kind: { label: 'Kind', type: 'txet' },`);
    const { message, at } = await refusal(text);
    expect(message.startsWith(`${at('create(')} · Validation failed (2 issues):`)).toBe(true);
    expect(message).toContain("fields.size.type: Unknown field type 'selcet' (line 9). Did you mean 'select'?");
    expect(message).toContain("fields.kind.type: Unknown field type 'txet' (line 10). Did you mean 'text'?");
  });

  it('that the source does not spell there keeps the schema\'s own words and the place of the call', async () => {
    const text = company(`    size: { label: 'Size', type: 'text', ...shared },`, "const shared: any = { type: 'selcet' };");
    const { message, at } = await refusal(text);
    expect(message.startsWith(`${at('create(')} · Validation failed (1 issue):`)).toBe(true);
    expect(message).toMatch(/✗ fields\.size\.type: Invalid option: expected one of "text"/);
  });
});
