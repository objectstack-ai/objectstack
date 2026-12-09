// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta` — group ④ counts the notices proven absent, zero
 * included, and says why a question it could not answer left its notice on
 * the list (`utils/migrate-meta-relevance.ts`).
 *
 * The input is the platform's Starter app (`examples/app-starter`, the one
 * source of the scaffold's Starter template), loaded the way the command
 * loads it (`loadConfig(…, { authoredSource: true })`, then the map → array
 * pass only) and replayed through the command's own chain
 * (`applyMetaMigrationsToPackages`). That app lists no `plugins:` and
 * no `agents`, so the chain proves `agents` absent and its protocol-19 notice
 * leaves ③. It declares one knowledge source (its help articles), so the
 * knowledge notice stays listed; the same template with that source removed
 * proves `knowledgeSources` absent too. The same stack with a plugin listed —
 * the shape the 18.6.0 template had, three connector plugins — proves nothing
 * absent, and ④ prints the zero count and the reason instead.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectStackDefinitionSchema, normalizeStackInput } from '@objectstack/spec';
import { MIGRATION_MAJORS, type MigrationChainResult } from '@objectstack/spec/migrations';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import { loadConfig } from '../../utils/config.js';
import { applyMetaMigrationsToPackages, printMigrationReport, type MigrationReport } from './meta.js';
import { NONE_PROVEN_ABSENT_LINE } from '../../utils/migrate-meta-relevance.js';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const HERE = dirname(fileURLToPath(import.meta.url));
const STARTER_CONFIG = resolve(HERE, '../../../../../examples/app-starter/objectstack.config.ts');

/** Where the chain ends by default — derived, so the file survives the next major. */
const TERMINUS = Math.max(PROTOCOL_MAJOR, ...MIGRATION_MAJORS);

const AGENT_ENTRY = '19:agent-model-provider-retired';
const KNOWLEDGE_ENTRY = '19:knowledge-source-publish-refuses-missing-references-and-gated-objects';

/** ④'s count line when some notices were proven absent — the line `meta.report-order.test.ts` pins. */
const ABSENT_COUNT_RE = /^ {2}(\d+) more manual change\(s\) not listed: their surfaces are absent from this stack /;
const UNANSWERED_RE = /^ {4}(\d+) of the manual change\(s\) listed above ask whether this stack declares their surface, and this run could not prove it absent: it cannot read (.+)\.$/;
const PLUGIN_REASON_RE = /^ {4}A plugin, or a platform plugin a `tiers` preset loads, can register metadata at boot /;

class ConnectorLikePlugin {
  name = 'com.example.connector';
}

let printed: string[] = [];

beforeEach(() => {
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    printed.push(args.map(String).join(' '));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The Starter app's stack as the command reads it: authored source, map → array only. */
async function starterStack(): Promise<Record<string, unknown>> {
  const { config } = await loadConfig(STARTER_CONFIG, { authoredSource: true });
  return normalizeStackInput(config as Record<string, unknown>, { convert: false });
}

/** Replay `--from 18` the way the command does and print the human report; `amend` edits the result. */
function report(
  stack: Record<string, unknown>,
  amend: (r: MigrationChainResult) => MigrationChainResult = (r) => r,
): { result: MigrationChainResult; lines: string[] } {
  const result = amend(applyMetaMigrationsToPackages(stack, 18, TERMINUS));
  const parsed = ObjectStackDefinitionSchema.safeParse(result.stack);
  const migrationReport: MigrationReport = {
    result,
    normalized: stack,
    schemaValid: parsed.success,
    refusals: parsed.success ? [] : parsed.error.issues,
    dataMigrations: [],
    step: false,
    all: false,
    elapsed: '1ms',
  };
  vi.mocked(console.log).mockClear();
  printed = [];
  printMigrationReport(migrationReport);
  return { result, lines: stripVTControlCharacters(printed.join('\n')).split('\n') };
}

const ids = (todos: MigrationChainResult['todos']) => todos.map((t) => `${t.toMajor}:${t.id}`);

/** The Starter app without its help-article knowledge source. */
async function starterStackWithoutKnowledge(): Promise<Record<string, unknown>> {
  const { knowledgeSources: _declared, ...rest } = await starterStack();
  return rest;
}

describe('the Starter app proves agents absent and keeps its knowledge source listed (ACCEPTANCE)', () => {
  it('lists no `plugins:` and no agents: the agent notice leaves ③ and ④ counts it; the knowledge notice stays', async () => {
    const stack = await starterStack();
    expect(stack.plugins).toBeUndefined();
    expect((stack.knowledgeSources as unknown[] | undefined)?.length).toBe(1);
    const { result, lines } = report(stack);
    expect(ids(result.absentTodos)).toContain(AGENT_ENTRY);
    expect(ids(result.absentTodos)).not.toContain(KNOWLEDGE_ENTRY);
    expect(result.unanswered).toBeUndefined();

    const count = lines.find((l) => ABSENT_COUNT_RE.test(l));
    expect(count, 'the count line').toBeDefined();
    expect(Number(ABSENT_COUNT_RE.exec(count!)![1])).toBe(result.absentTodos.length);
    expect(lines.filter((l) => UNANSWERED_RE.test(l))).toEqual([]);
    // The scope line names both sources the proof does not read.
    const scope = lines.filter((l) => l.startsWith('    Absent is proven over the stack this run loaded; '));
    expect(scope).toHaveLength(1);
    expect(scope[0]).toContain('metadata a deployment stores');
    expect(scope[0]).toContain('`onEnable`');
    for (const t of result.absentTodos.filter((u) => `${u.toMajor}:${u.id}` === AGENT_ENTRY)) {
      expect(lines, `${t.id} is counted, not listed`).not.toContain(`    ⚠ [protocol ${t.toMajor}] ${t.surface} → ${t.replacement}`);
    }
    const knowledge = result.todos.filter((u) => `${u.toMajor}:${u.id}` === KNOWLEDGE_ENTRY);
    expect(knowledge).toHaveLength(1);
    expect(lines, 'the knowledge notice is listed').toContain(
      `    ⚠ [protocol ${knowledge[0]!.toMajor}] ${knowledge[0]!.surface} → ${knowledge[0]!.replacement}`,
    );
  });

  it('the template without its knowledge source proves both absent (control)', async () => {
    const { result } = report(await starterStackWithoutKnowledge());
    expect(ids(result.absentTodos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    expect(result.unanswered).toBeUndefined();
  });

  it('a template that declares an agent keeps its notice listed (control)', async () => {
    const stack = { ...(await starterStack()), agents: [{ name: 'helper', label: 'Helper' }] };
    const { result } = report(stack);
    expect(ids(result.absentTodos)).not.toContain(AGENT_ENTRY);
    expect(ids(result.absentTodos)).not.toContain(KNOWLEDGE_ENTRY);
  });
});

describe('④ prints the zero count, and why a question stayed open (PRINTER)', () => {
  it('the template with a plugin listed proves nothing absent: zero, the count of open questions, and why', async () => {
    const stack = { ...(await starterStackWithoutKnowledge()), plugins: [new ConnectorLikePlugin(), new ConnectorLikePlugin()] };
    const { result, lines } = report(stack);
    expect(result.absentTodos).toEqual([]);
    expect(ids(result.unanswered!.todos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));

    expect(lines.filter((l) => l === NONE_PROVEN_ABSENT_LINE)).toHaveLength(1);
    const open = lines.filter((l) => UNANSWERED_RE.test(l));
    expect(open).toHaveLength(1);
    const [, n, unread] = UNANSWERED_RE.exec(open[0]!)!;
    expect(Number(n)).toBe(result.unanswered!.todos.length);
    expect(unread).toBe('`plugins`');
    expect(lines.filter((l) => PLUGIN_REASON_RE.test(l))).toHaveLength(1);
    // Both notices are still listed in ③.
    for (const t of result.todos.filter((u) => [AGENT_ENTRY, KNOWLEDGE_ENTRY].includes(`${u.toMajor}:${u.id}`))) {
      expect(lines).toContain(`    ⚠ [protocol ${t.toMajor}] ${t.surface} → ${t.replacement}`);
    }
    // The order: ③'s header, then the zero count, then the reason.
    const semantic = lines.findIndex((l) => /^ {2}\d+ manual change\(s\) require your judgment:$/.test(l));
    const zero = lines.indexOf(NONE_PROVEN_ABSENT_LINE);
    expect(semantic).toBeGreaterThan(-1);
    expect(zero).toBeGreaterThan(semantic);
    expect(lines.findIndex((l) => UNANSWERED_RE.test(l))).toBe(zero + 1);
  });

  it('an unreadable key is named, with no plugin sentence', async () => {
    const stack = { ...(await starterStack()), agents: 'helper' };
    const { lines } = report(stack);
    const open = lines.filter((l) => UNANSWERED_RE.test(l));
    expect(open).toHaveLength(1);
    expect(UNANSWERED_RE.exec(open[0]!)![2]).toBe('`agents`');
    expect(lines.filter((l) => PLUGIN_REASON_RE.test(l))).toEqual([]);
  });

  it('prints no zero count when no crossed entry asks a question', async () => {
    const { lines } = report(await starterStack(), (r) => ({
      ...r,
      todos: r.todos.map(({ relevantWhen: _question, ...rest }) => rest),
      absentTodos: [],
    }));
    expect(lines.filter((l) => l === NONE_PROVEN_ABSENT_LINE)).toEqual([]);
  });
});
