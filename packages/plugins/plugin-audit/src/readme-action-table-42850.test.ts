// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42850] The package README lists the ledger's actions and says the list is
 * the whole enum. It said so while it left out values added after it was
 * written, so the claim is held to the enum here: a value the table does not
 * list, or lists and the enum does not take, is named by this test.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { SysAuditLog } from './objects/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The first cell of every row of the README table headed `| `action` | Written by | On |`. */
function documentedActions(): string[] {
  const readme = readFileSync(resolve(HERE, '../README.md'), 'utf8');
  const lines = readme.split('\n');
  const head = lines.findIndex((line) => line.startsWith('| `action` | Written by |'));
  expect(head).toBeGreaterThan(-1);
  const body = lines.slice(head + 2);
  const end = body.findIndex((line) => !line.startsWith('|'));
  return body.slice(0, end).map((line) => /^\| `([a-z_]+)` \|/.exec(line)?.[1] ?? line);
}

describe('[#42850] the README table of ledger actions is the enum', () => {
  it('lists every value of sys_audit_log.action, each once, and no other', () => {
    const options = (SysAuditLog.fields as Record<string, { options?: Array<{ value: string }> }>).action?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    expect(documentedActions().sort()).toEqual(options.map((option) => option.value).sort());
  });
});
