// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What makes an exported app a package a customer can install and try: the
 * listing text and facet it is shown with, and the sample data it arrives
 * with. The exporter adds these to the app's `source/` AFTER the run is
 * scored, so the AI's build is never graded on them, and it never writes
 * them into the run's own project.
 *
 *  - `objectstack.manifest.json` gains the card's listing text and facet
 *    ({@link listingManifest}): `displayName` and `description` are the
 *    card's English title and one-sentence requirement (`prompt.short`), the
 *    Chinese pair goes under `translations.zh`, and `businessFunctions` is the
 *    card's own list, primary first. `os package publish` reads all four off
 *    this file.
 *  - `src/sample-data.json` ({@link SAMPLE_DATA_FILE}) holds the card's seed
 *    rows as stack `data:` datasets ({@link sampleDataOf}): one per object,
 *    the object named with the app's namespace, keyed on the card's row id
 *    (`externalId: 'id'`), each row as the card states it. A lookup value
 *    names a row id of the same load, which the platform's seed loader
 *    resolves; it orders the objects itself. This is the shape a package's
 *    `data[]` has, which both the managed install (`seedSampleData`) and the
 *    unmanaged install's seed copy read.
 *  - `objectstack.config.ts` reads that file into its `data:`
 *    ({@link withSampleData}): one import line and one property, spliced
 *    into the default-exported `defineStack({ … })` literal, or, when that
 *    literal already lists its own `data: [ … ]` (the `blank` scaffold's
 *    sample rows), one spread item appended to that list; every other byte
 *    as the AI wrote it.
 *
 * A user-handle field (`run.userHandleFields`, `account.owner` = `u_sam`) is
 * left out of every row: its value stands for a user of the run's own
 * environment, which an installer's environment does not have, and a faithful
 * build models it as a user lookup that refuses the text. The field stays
 * unset on the installed rows.
 *
 * The package installs as an editable copy, a marketplace trial: the
 * config's `manifest` gains `installModes: ['unmanaged']`
 * ({@link withInstallModes}), and the listing manifest `solutionType:
 * 'template'`, which `os package publish` accepts only beside that install
 * mode. A build that carries code `plugins` is refused here, because
 * `defineStack` refuses `installModes: ['unmanaged']` beside them (an
 * unmanaged copy has no metadata form for code); a build carrying an item an
 * unmanaged copy cannot hold (a `capability`) never reaches the export, since
 * the run's template half installs the build unmanaged first and the door
 * refuses it (`pass.ts`).
 */

import type { LoadedScenario } from '../loader.js';
import { scenarioNamespace } from '../schema.js';
import { SAMPLE_DATA_BINDING, SAMPLE_DATA_FILE, SAMPLE_DATA_SPECIFIER } from './contract.js';
import { declaredInstallModes, defaultStackLiteral, parseConfig, propertyName, stackManifestLiteral, type Ts } from './stack-config.js';

export { SAMPLE_DATA_BINDING, SAMPLE_DATA_FILE, SAMPLE_DATA_SPECIFIER };

/** One stack `data:` dataset, as `src/sample-data.json` holds it. */
export interface SampleDataset {
  object: string;
  externalId: 'id';
  records: Array<Record<string, unknown>>;
}

/** The trial package's additions could not be written: one reason each, printed with the export's refusal. */
export class TrialPackageRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrialPackageRefusal';
  }
}

/**
 * The card's seed rows as stack `data:` datasets, in the card's object order:
 * each object named `<namespace>_<object>`, keyed on `id`, every row as the
 * card states it except its user-handle fields (left out, see the module
 * header). `omitted` names each `object.field` left out.
 */
export function sampleDataOf(card: LoadedScenario['card']): { datasets: SampleDataset[]; omitted: string[] } {
  const ns = scenarioNamespace(card);
  const handles = new Set((card.run.userHandleFields ?? []).map((h) => `${h.object}.${h.field}`));
  const omitted = new Set<string>();
  const datasets: SampleDataset[] = [];
  for (const [object, rows] of Object.entries(card.run.seed)) {
    if (rows.length === 0) continue;
    const records = rows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        if (handles.has(`${object}.${k}`)) omitted.add(`${object}.${k}`);
        else out[k] = v;
      }
      return out;
    });
    datasets.push({ object: object.startsWith(`${ns}_`) ? object : `${ns}_${object}`, externalId: 'id', records });
  }
  return { datasets, omitted: [...omitted].sort() };
}

/**
 * The project's `objectstack.manifest.json` (its text, or `undefined` when the
 * project has none) with the card's listing text and facet set, and the
 * solution type ({@link TRIAL_SOLUTION_TYPE}), as the bytes to write. Every
 * other key is kept as it was; the five written keys replace whatever the
 * build had there. A text that is not a JSON object is refused.
 */
export function listingManifest(text: string | undefined, card: LoadedScenario['card']): string {
  let m: Record<string, unknown> = {};
  if (text !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new TrialPackageRefusal(`objectstack.manifest.json is not JSON, so the listing text cannot be added: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TrialPackageRefusal('objectstack.manifest.json is not a JSON object, so the listing text cannot be added');
    m = parsed as Record<string, unknown>;
  }
  const short = card.prompt.short;
  const zh = { displayName: card.title.zh, ...(short.zh ? { description: short.zh } : {}) };
  const translations = m.translations !== null && typeof m.translations === 'object' && !Array.isArray(m.translations) ? (m.translations as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {
    ...m,
    displayName: card.title.en,
    ...(short.en ? { description: short.en } : {}),
    businessFunctions: [...card.businessFunctions],
    solutionType: TRIAL_SOLUTION_TYPE,
    translations: { ...translations, zh },
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** The listing's solution type: a template, which installs as the customer's own editable copy. */
export const TRIAL_SOLUTION_TYPE = 'template';

/** The install modes the config's `manifest` is given: the unmanaged copy a trial installs as. */
export const TRIAL_INSTALL_MODES = ['unmanaged'] as const;

const CONFIG_FILE = 'objectstack.config.ts';
const LISTING_FILE = 'objectstack.manifest.json';

/**
 * The authored source (`source.ts`, relative path → bytes) as the trial
 * package: the listing manifest written, the sample data file added and read
 * into the config, and the config's `manifest` given the unmanaged install
 * mode. `objects` are the object names the run's build declares (its
 * `dist/objectstack.json`): a dataset for an object the build lacks would
 * make `defineStack` refuse the source, so it is refused here instead; so is
 * a build whose `plugins` (`built.plugins`, the count its artifact carries)
 * is not empty. Throws {@link TrialPackageRefusal}.
 */
export async function trialPackageSource(
  files: ReadonlyMap<string, Buffer>,
  card: LoadedScenario['card'],
  objects: ReadonlySet<string>,
  built: { plugins?: number } = {},
): Promise<{ files: Map<string, Buffer>; omitted: string[] }> {
  const config = files.get(CONFIG_FILE);
  if (config === undefined) throw new TrialPackageRefusal(`the source holds no ${CONFIG_FILE}`);
  if ((built.plugins ?? 0) > 0) {
    throw new TrialPackageRefusal(
      `the build carries ${built.plugins} code \`plugins\` item(s), and \`defineStack\` refuses \`installModes: ['unmanaged']\` beside code, which an unmanaged copy cannot hold: the app cannot be a trial package`,
    );
  }
  if (files.has(SAMPLE_DATA_FILE)) throw new TrialPackageRefusal(`the build already wrote ${SAMPLE_DATA_FILE}, the file the sample data is written to`);
  const { datasets, omitted } = sampleDataOf(card);
  if (datasets.length === 0) throw new TrialPackageRefusal('the card has no seed rows, so the package would arrive with no sample data');
  const absent = datasets.map((d) => d.object).filter((o) => !objects.has(o));
  if (absent.length > 0) throw new TrialPackageRefusal(`the build declares no object ${absent.map((o) => `\`${o}\``).join(', ')}, which the sample data loads into`);
  const mod = (await import('typescript')) as Ts & { default?: Ts };
  const ts = mod.default ?? mod;
  const out = new Map(files);
  out.set(CONFIG_FILE, Buffer.from(withInstallModes(ts, withSampleData(ts, config.toString('utf8')))));
  out.set(LISTING_FILE, Buffer.from(listingManifest(files.get(LISTING_FILE)?.toString('utf8'), card)));
  out.set(SAMPLE_DATA_FILE, Buffer.from(`${JSON.stringify(datasets, null, 2)}\n`));
  return { files: new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), omitted };
}

/**
 * `objectstack.config.ts` with the sample data read into the stack: the import
 * line `import BINDING from './src/sample-data.json';` after the file's last
 * import, and `data: BINDING,` as the first property of the object literal the
 * default export hands `defineStack`. Every other byte is kept.
 *
 * A literal that already declares `data:` as a list written in place keeps
 * it, and the card's rows are spread in after its last item: the `blank`
 * scaffold's `data: [articles]` becomes `data: [articles, ...BINDING]`, so the
 * package arrives with the scaffold's rows the build kept and the card's seed
 * rows, both loaded by the same install.
 *
 * Refused, each with its reason, when the edit cannot be proved safe: the
 * default export is not `defineStack({ … })` with an object literal; that
 * literal spreads another value (which may carry a `data:`), declares `data`
 * more than once, or declares it as anything but an array literal (a
 * shorthand `data`, a binding, a call), whose items cannot be read as
 * written; or the binding name is already used in the file.
 */
export function withSampleData(ts: Ts, source: string): string {
  const file = parseConfig(ts, source);
  const literal = defaultStackLiteral(ts, file);
  if (!literal) {
    throw new TrialPackageRefusal(
      'objectstack.config.ts does not default-export `defineStack({ … })` with an object literal, so the sample data cannot be added to its `data:`',
    );
  }
  const declared: import('typescript').ObjectLiteralElementLike[] = [];
  for (const p of literal.properties) {
    if (ts.isSpreadAssignment(p)) throw new TrialPackageRefusal('objectstack.config.ts spreads a value into `defineStack({ … })`, which may declare `data:` already, so the sample data is not added');
    if (propertyName(ts, p) === 'data') declared.push(p);
  }
  if (declared.length > 1) throw new TrialPackageRefusal('objectstack.config.ts declares `data:` more than once in `defineStack({ … })`, so the card\'s seed rows are not added as the sample data');
  const existing = declared[0];
  const list = existing && ts.isPropertyAssignment(existing) && ts.isArrayLiteralExpression(existing.initializer) ? existing.initializer : undefined;
  if (existing && !list) {
    throw new TrialPackageRefusal(
      'objectstack.config.ts already declares `data:` as something other than a list written in place (`data: [ … ]`), so its items cannot be read and the card\'s seed rows are not added as the sample data',
    );
  }
  let used = false;
  const visit = (n: import('typescript').Node): void => {
    if (ts.isIdentifier(n) && n.text === SAMPLE_DATA_BINDING) used = true;
    if (!used) ts.forEachChild(n, visit);
  };
  visit(file);
  if (used) throw new TrialPackageRefusal(`objectstack.config.ts already uses the name \`${SAMPLE_DATA_BINDING}\`, which the sample-data import takes`);

  const imports = file.statements.filter(ts.isImportDeclaration);
  const importLine = `import ${SAMPLE_DATA_BINDING} from '${SAMPLE_DATA_SPECIFIER}';`;
  const brace = literal.getStart(file) + 1;
  const last = list?.elements[list.elements.length - 1];
  const edits: Array<{ at: number; text: string }> = [
    !list
      ? { at: brace, text: `\n  // The card's seed rows, the sample data an install loads (added by the gallery export).\n  data: ${SAMPLE_DATA_BINDING},` }
      : last
        ? { at: last.getEnd(), text: `, ...${SAMPLE_DATA_BINDING}` }
        : { at: list.getStart(file) + 1, text: `...${SAMPLE_DATA_BINDING}` },
    imports.length > 0 ? { at: imports[imports.length - 1]!.getEnd(), text: `\n${importLine}` } : { at: 0, text: `${importLine}\n` },
  ];
  let out = source;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/**
 * `objectstack.config.ts` with the config's `manifest` given the unmanaged
 * install mode: `installModes: ['unmanaged'],` as the first property of the
 * `manifest:` object literal, every other byte kept. A manifest that already
 * declares install modes including `unmanaged` is left as it is.
 *
 * Refused, each with its reason, when the edit cannot be proved safe: the
 * manifest cannot be read as written ({@link stackManifestLiteral}), it
 * spreads a value, or it declares `installModes` that are not a list of
 * string literals or leave `unmanaged` out (the AI's own choice of how its
 * app installs, which the export never overrides).
 */
export function withInstallModes(ts: Ts, source: string): string {
  const declared = declaredInstallModes(ts, source);
  if ('refusal' in declared) throw new TrialPackageRefusal(`${declared.refusal}, so the unmanaged install mode cannot be added`);
  if (declared.declared) {
    if (declared.modes.includes('unmanaged')) return source;
    throw new TrialPackageRefusal(
      `\`manifest.installModes\` in objectstack.config.ts is [${declared.modes.map((m) => `'${m}'`).join(', ')}], without 'unmanaged': the app does not install as the editable copy a trial package is`,
    );
  }
  const manifest = stackManifestLiteral(ts, parseConfig(ts, source));
  if ('refusal' in manifest) throw new TrialPackageRefusal(manifest.refusal); // read once above; kept for the type
  const at = manifest.literal.getStart() + 1;
  const text = `\n    // A trial package installs as the customer's own editable copy (added by the gallery export).\n    installModes: [${TRIAL_INSTALL_MODES.map((m) => `'${m}'`).join(', ')}],`;
  return source.slice(0, at) + text + source.slice(at);
}
