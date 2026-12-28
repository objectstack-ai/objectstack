// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { dirname } from 'node:path';
import { Args, Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { runItem, type ItemRunReport, type ItemRunRequest } from '@objectstack/verify';
import { placesInMap } from '../utils/body-maps.js';
import { loadConfig, resolveConfigPath } from '../utils/config.js';
import { parseFlowJsonFlag } from '../utils/flow-json-flag.js';
import { emitJson, errorCodeFields, isExitSignal, isReportedError, printErrorToStderr } from '../utils/format.js';
import { reserveStdoutForJson, writeStdoutDirect } from '../utils/json-stdout.js';
import { loadProjectEnvFiles } from '../utils/schema-migrate.js';

/** A place a body failed at, with the source file and line where the bundler's map knows them. */
type Failure = ItemRunReport['failures'][number] & { source?: string[] };
type Report = Omit<ItemRunReport, 'failures'> & { failures: Failure[] };

const VERDICT: Record<ItemRunReport['verdict'], string> = {
  completed: chalk.green('✓ completed'),
  refused: chalk.yellow('✗ refused'),
  failed: chalk.red('✗ failed'),
  not_run: chalk.yellow('– did not run'),
};

const MARK: Record<string, string> = { insert: '+', update: '~', delete: '-' };
/** What the platform fills in on every record. */
const STAMPS: ReadonlySet<string> = new Set(['id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'owner_id', 'organization_id']);
const MAX_VALUES = 300;

const withoutStamps = (value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !STAMPS.has(key)))
    : value;

function inline(value: unknown): string {
  if (value === undefined) return '';
  const text = JSON.stringify(value);
  return ` ${text.length > MAX_VALUES ? `${text.slice(0, MAX_VALUES)}…` : text}`;
}

/** What is about to be reported, in one line: a delete says so before anything else. */
function heading({ kind, name, object, as, record }: Report): string {
  const target = `${object ?? ''}${record?.id ? ` ${record.id}` : ''}`;
  if (kind === 'job') return `job ${name}, as ${as}`;
  if (kind === 'action') return `action ${name}${target ? ` on ${target}` : ''}, as ${as}`;
  const verb = { insert: 'an insert into', update: 'an update of', delete: 'a DELETE of' }[record!.operation!];
  return `hook ${name}, by ${verb} ${target}, as ${as}`;
}

function format(report: Report): string {
  const lines = [heading(report)];
  for (const { item, level, message, data } of report.log) {
    const from = item === `${report.kind} '${report.name}'` ? '' : `${item} `;
    lines.push(chalk.dim(`  ${level.padEnd(5)} `) + `${from}${message}${inline(data)}`);
  }
  const platform = new Map<string, number>();
  for (const { object, operation, ids, where, data, outcome, code } of report.writes) {
    if (object.startsWith('sys_') && outcome === 'written') {
      platform.set(object, (platform.get(object) ?? 0) + 1);
      continue;
    }
    lines.push(
      `  ${outcome === 'written' ? (MARK[operation] ?? ' ') : chalk.yellow('✗')} ${operation} ${object}` +
        `${ids.length > 0 ? ` ${ids.join(', ')}` : inline(where)}${inline(withoutStamps(data))}` +
        (outcome === 'refused' ? chalk.yellow(` refused${code ? ` ${code}` : ''}`) : ''),
    );
  }
  if (platform.size > 0) {
    lines.push(chalk.dim(`  writes to platform objects: ${[...platform].map(([object, count]) => `${object} ${count}`).join(', ')} (--json has them)`));
  }
  lines.push(`${VERDICT[report.verdict]} in ${report.durationMs} ms`);
  if (report.error) {
    const { code, status, message } = report.error;
    const answer = [code, status].filter((part) => part !== undefined).join(' ');
    lines.push(`  ${answer ? `${answer}: ` : ''}${message}`);
  }
  for (const { item, at, source, sourceLine } of report.failures) {
    if (!at) continue;
    lines.push(`  at ${source?.length ? source[0] : at}${source?.length ? ` (${item})` : ''}${sourceLine ? `: ${sourceLine}` : ''}`);
    source?.slice(1).forEach((place) => lines.push(`     called from ${place}`));
  }
  const result = report.kind === 'hook' ? withoutStamps(report.result) : report.result;
  if (result !== undefined) lines.push(`  result ${JSON.stringify(result, null, 2).replace(/\n/g, '\n  ')}`);
  for (const note of report.notes) lines.push(chalk.dim(`  note: ${note}`));
  return `${lines.join('\n')}\n`;
}

/** A record is named by its id, or by a filter written as a JSON object. */
const recordOf = (raw: string | undefined): ItemRunRequest['record'] =>
  raw?.trimStart().startsWith('{') ? parseFlowJsonFlag('--record', raw) : raw;

export default class Run extends Command {
  static override description =
    'Run one hook, action or job of the app once, on a new in-memory database with the app\'s seed data, and print its result, its refusal or error, its `ctx.log` lines and what it wrote. It reads the source, so no build is needed, and it changes no database: everything is gone when it ends. A hook runs through the write that fires it, an action through its HTTP route, a job as its schedule starts it. Exits 1 when the item was refused, failed or did not run';

  static override examples = [
    `$ os run hook showcase_guard_task_reopen --record '{"title":"Audit current IA"}' --input '{"done":false}'`,
    `$ os run hook showcase_stamp_inquiry_defaults --input '{"name":"Ada","email":"ada@example.com"}'`,
    `$ os run action showcase_mark_done --record '{"title":"Build homepage"}'`,
    '$ os run job showcase_health_sweep --json',
  ];

  static override args = {
    kind: Args.string({ description: 'What to run', options: ['hook', 'action', 'job'], required: true }),
    name: Args.string({ description: 'Its name, or OBJECT.NAME when more than one object has it', required: true }),
  };

  static override flags = {
    input: Flags.string({
      char: 'i',
      description: 'JSON object: the field values of the write that fires a hook, or the parameters of an action. A reference takes an id, or a JSON object of field values that one record has',
    }),
    record: Flags.string({
      char: 'r',
      description:
        'The record: its id, or a JSON object of field values that one record has. For a hook, a record with --input is updated, a record without --input is DELETED, and no record at all is an insert',
    }),
    as: Flags.string({
      description: 'Email of the user to run as: an account the app declares in `demoStaff` (default: the development admin). A job runs as the system',
    }),
    app: Flags.string({ char: 'a', description: 'Path to the app config (defaults to ./objectstack.config.{ts,js,mjs})' }),
    json: Flags.boolean({ description: 'Print the report as JSON', default: false }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Run);
    // The report alone goes to standard output; what the boot prints does not.
    reserveStdoutForJson();
    // The app's own warnings at the start are for `os dev`, unless they are asked for.
    process.env.OS_LOG_LEVEL ??= 'error';
    try {
      const report = await this.runOnce(args as Pick<ItemRunRequest, 'kind' | 'name'>, flags);
      if (flags.json) await emitJson(report);
      else await writeStdoutDirect(format(report));
      this.exit(report.verdict === 'completed' ? 0 : 1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) await emitJson({ error: error.message, ...errorCodeFields(error) });
      else if (!isReportedError(error)) printErrorToStderr(error.message || String(error));
      this.exit(1);
    }
  }

  private async runOnce(
    { kind, name }: Pick<ItemRunRequest, 'kind' | 'name'>,
    flags: { input?: string; record?: string; as?: string; app?: string },
  ): Promise<Report> {
    const input = parseFlowJsonFlag('--input', flags.input);
    const record = recordOf(flags.record);
    const configPath = resolveConfigPath(flags.app);
    loadProjectEnvFiles(dirname(configPath), { dev: true });
    const { config, absolutePath, handlerBundling } = await loadConfig(configPath);
    if (handlerBundling.refusals.length > 0) {
      throw new Error(handlerBundling.refusals.map(({ message }) => message).join('\n'));
    }
    const report = await runItem(config, { kind, name, input, record, as: flags.as, hostRoot: dirname(absolutePath) });
    const mapOf = (checksum: string | undefined): string | undefined =>
      checksum && handlerBundling.bundled.find((body) => body.checksum.startsWith(checksum))?.map;
    return {
      ...report,
      failures: report.failures.map((failure) => {
        const map = mapOf(failure.checksum);
        return map && failure.at ? { ...failure, source: placesInMap(failure.at, map) } : failure;
      }),
    };
  }
}
