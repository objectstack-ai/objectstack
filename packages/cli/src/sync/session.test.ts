// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D3] Which folders of `packages/` are syncable packages (#47249). */
import { afterAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncablePackages } from './session.js';
import { FILES } from './sync-46467.fixture.js';

const root = mkdtempSync(join(tmpdir(), 'os-syncable-packages-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const INDEX = FILES['index.ts']!;
const declaring = (line: string): string => INDEX.replace('syncable: true,', line);

it.each([
  ['on a line of its own', INDEX, true],
  ['on one line with the other keys', "export default defineStack({ manifest: { id: 'com.acme.leave', namespace: 'leave', syncable: true }, objects: exportsOf(objects) });\n", true],
  ['under a quoted name', declaring("'syncable': true,"), true],
  ['in a file with the marks of a merge conflict', declaring('syncable: true,').replace("    version: '1.0.0', // raised by hand\n", "<<<<<<< HEAD\n    version: '1.1.0',\n=======\n    version: '1.2.0',\n>>>>>>> main\n"), true],
  ['with the value false', declaring('syncable: false,'), false],
  ['in a comment', declaring('/*\n    syncable: true,\n    */ // syncable: true'), false],
  ['in a string', declaring("description: `\n    syncable: true,\n`,"), false],
  ['nowhere', declaring(''), false],
])('the key %s', (what, text, found) => {
  const project = join(root, what.replace(/\W+/g, '-'));
  mkdirSync(join(project, 'packages', 'com.acme.leave'), { recursive: true });
  writeFileSync(join(project, 'packages', 'com.acme.leave', 'index.ts'), text);
  expect(syncablePackages(project)).toEqual(found ? ['com.acme.leave'] : []);
});
