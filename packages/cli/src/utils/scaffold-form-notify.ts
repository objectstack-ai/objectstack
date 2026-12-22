// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os g form NAME --notify`: the flow that tells someone about each new
 * submission, written beside the form (ruling D on #40329).
 *
 * ## What it writes, and what it does not
 *
 * A public form's submission arrives with no owner. Who owns it is the
 * organization's choice, made in Setup > Assignment Rules, so the scaffold
 * writes no assignment rule and no user id: a user id is a row of one
 * organization's data, which a package's files cannot name, and the platform's
 * own lint reports an assignment rule that names one.
 *
 * What it writes is the telling half, which a package can carry: a
 * `record-after-create` flow on the form's object whose one `notify` step
 * addresses the record's owner when it has one, else the organization's owners
 * (`role:owner`). So the first submission reaches an inbox before anyone has
 * opened Setup, and once a rule there picks an owner, the owner is told
 * instead. The start condition skips a record its own creator owns: a signed-in
 * person who files a record is not told about it.
 *
 * The flow is an ordinary `flows` item: its file lands in the `flow`
 * generator's own directory under the name the registry's `flow` pattern
 * gives it, and its barrel line is appended to that directory's `index.ts`,
 * exactly as `os g flow` registers one. A record-change start node needs the
 * stack to require `automation` and `triggers`; the command reports a stack
 * missing either the way it does for `os g flow`.
 *
 * Pure halves ({@link planFormNotifyFlow}, {@link renderFormNotifyFlow},
 * {@link notifyFlagRefusal}, {@link formNextStepLines}) and the halves that
 * write or print ({@link writeFormNotifyFlow}, {@link reportFormNextStep}).
 */

import fs from 'node:fs';
import path from 'node:path';
import chalk from 'chalk';
import { CLI_ALIAS, printInfo } from './format.js';
import { makeDirectorySync } from './make-directory.js';
import { barrelExportsBinding, relativeModuleSpecifier } from './scaffold-wiring.js';

/** The generator type `--notify` belongs to. */
export const NOTIFY_FLAG_TYPE = 'form';

/** The bound object, as the `form` generator resolved it. */
export interface FormNotifyObject {
  name: string;
  label?: string;
  displayField?: string;
}

/** Everything one `--notify` run writes, computed before anything is written. */
export interface FormNotifyPlan {
  /** The flow's machine name. */
  flowName: string;
  /** The flow's directory, relative to the project (the `flow` generator's). */
  dir: string;
  /** `dir` joined with the file name, as the command prints it. */
  label: string;
  filePath: string;
  indexPath: string;
  binding: string;
  exportLine: string;
  content: string;
  /** Capability tokens the stack must require for the flow to run. */
  requires: readonly string[];
}

/** A TypeScript single-quoted string literal for `value`. */
function tsString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`;
}

/** The CEL that picks who is told: the owner when there is one, else the organization's owners. */
export const FORM_NOTIFY_RECIPIENT_CEL = "isBlank(record.owner_id) ? 'role:owner' : record.owner_id";

/**
 * The start condition: a record nobody owns yet, or one owned by someone other
 * than the person who created it. A record its own creator owns tells nobody.
 */
export const FORM_NOTIFY_CONDITION_CEL = 'isBlank(record.owner_id) || record.owner_id != record.created_by';

/** The source of the flow file. */
export function renderFormNotifyFlow(args: {
  binding: string;
  flowName: string;
  formName: string;
  object: FormNotifyObject;
  requires: readonly string[];
}): string {
  const { binding, flowName, formName, object, requires } = args;
  const label = object.label || object.name;
  const titled = object.displayField ? `: {{ record.${object.displayField} }}` : '';
  return `import { defineFlow } from '@objectstack/spec';

/**
 * Tells someone each time a ${tsString(object.name)} record is created, so a
 * submission of the form ${tsString(formName)} is never left unseen.
 *
 * Who is told: the record's owner when it has one, else the organization's
 * owners ('role:owner'). A public submission arrives with no owner; choose who
 * owns it in Setup > Assignment Rules, with a rule on ${tsString(object.name)}, and
 * from then on that person is told instead. A record whose own creator owns it
 * tells nobody.
 *
 * It starts on a record change, so the stack that carries it must declare
 * requires: [${requires.map((t) => `'${t}'`).join(', ')}].
 */
export const ${binding} = defineFlow({
  name: ${tsString(flowName)},
  label: ${tsString(`Tell someone about a new ${label}`)},
  type: 'autolaunched',
  // Armed: the start node below fires it. Set 'obsolete' to switch it off.
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On create',
      config: {
        objectName: ${tsString(object.name)},
        triggerType: 'record-after-create',
        // Nobody owns it yet, or it is owned by someone other than its creator.
        condition: ${tsString(FORM_NOTIFY_CONDITION_CEL)},
      },
    },
    {
      id: 'tell_owner',
      type: 'notify',
      label: 'Tell the owner',
      config: {
        topic: ${tsString(`${object.name}.created`)},
        // The owner when there is one, else the organization's owners.
        recipients: [{ dialect: 'cel', source: ${tsString(FORM_NOTIFY_RECIPIENT_CEL)} }],
        channels: ['inbox'],
        title: ${tsString(`New ${label}${titled}`)},
        message: ${tsString(`A new ${label} was submitted.`)},
        actionUrl: ${tsString(`/${object.name}/{{ record.id }}`)},
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'tell_owner' },
    { id: 'e2', source: 'tell_owner', target: 'end' },
  ],
});
`;
}

/** Compute what `--notify` writes. Pure: it reads and writes nothing. */
export function planFormNotifyFlow(args: {
  cwd: string;
  dir: string;
  fileName: string;
  flowName: string;
  binding: string;
  formName: string;
  object: FormNotifyObject;
  requires: readonly string[];
}): FormNotifyPlan {
  const { cwd, dir, fileName, flowName, binding, formName, object, requires } = args;
  const filePath = path.join(cwd, dir, fileName);
  return {
    flowName,
    dir,
    label: path.join(dir, fileName),
    filePath,
    indexPath: path.join(path.dirname(filePath), 'index.ts'),
    binding,
    exportLine: `export { ${binding} } from '${relativeModuleSpecifier(fileName)}';`,
    content: renderFormNotifyFlow({ binding, flowName, formName, object, requires }),
    requires,
  };
}

/**
 * The refusal for `--notify` on a type that writes no form, or `undefined`. A
 * flag the command would drop is refused, not ignored, as `--object` and
 * `--flow` are.
 */
export function notifyFlagRefusal(type: string, notify: boolean | undefined): { headline: string; lines: string[] } | undefined {
  if (!notify || type === NOTIFY_FLAG_TYPE) return undefined;
  return {
    headline: `\`${CLI_ALIAS} g ${type}\` takes no --notify`,
    lines: [
      `--notify writes the flow that tells someone about a new submission of a form, so only \`${CLI_ALIAS} g form\` reads it.`,
      'Nothing was written.',
    ],
  };
}

/** What a write did, and how to take it back. */
export interface FormNotifyWrite {
  written: string[];
  undo(): void;
}

/**
 * Write the flow file and its barrel line. The caller has already checked that
 * the file does not exist. `undo` puts the directory back as it was.
 */
export async function writeFormNotifyFlow(plan: FormNotifyPlan): Promise<FormNotifyWrite> {
  const written: string[] = [];
  const createdDir = makeDirectorySync(path.dirname(plan.filePath));
  let barrelBefore: string | null = null;
  let barrelWritten = false;
  const undo = () => {
    fs.rmSync(plan.filePath, { force: true });
    if (barrelWritten) {
      if (barrelBefore === null) fs.rmSync(plan.indexPath, { force: true });
      else fs.writeFileSync(plan.indexPath, barrelBefore);
    }
    if (createdDir) fs.rmSync(createdDir, { recursive: true, force: true });
  };
  fs.writeFileSync(plan.filePath, plan.content);
  written.push(`Created ${plan.label}`);
  if (fs.existsSync(plan.indexPath)) {
    barrelBefore = fs.readFileSync(plan.indexPath, 'utf-8');
    if (!(await barrelExportsBinding(barrelBefore, plan.binding))) {
      fs.appendFileSync(plan.indexPath, plan.exportLine + '\n');
      barrelWritten = true;
      written.push(`Updated ${plan.dir}/index.ts with export`);
    }
  } else {
    fs.writeFileSync(plan.indexPath, plan.exportLine + '\n');
    barrelWritten = true;
    written.push(`Created ${plan.dir}/index.ts`);
  }
  return { written, undo };
}

/**
 * The next step after `os g form`: where the owner of a submission is chosen,
 * and who is told until then. Uncoloured, one string per line.
 */
export function formNextStepLines(objectName: string, flowName: string | undefined): string[] {
  const lines = [
    `Next: choose who owns each submission in Setup > Assignment Rules, with a rule on '${objectName}'.`,
  ];
  if (flowName) {
    lines.push(`Until a rule picks an owner, the flow '${flowName}' tells the organization's owners; then it tells the owner.`);
  } else {
    lines.push(`A rule tells nobody: \`${CLI_ALIAS} g form NAME --notify\` also writes the flow that tells them.`);
  }
  return lines;
}

/** Print {@link formNextStepLines}. */
export function reportFormNextStep(objectName: string, flowName: string | undefined): void {
  const [first, ...rest] = formNextStepLines(objectName, flowName);
  printInfo(first);
  for (const line of rest) console.log(chalk.dim(`    ${line}`));
  console.log('');
}
