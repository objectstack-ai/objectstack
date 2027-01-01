// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a server's publish would refuse of a syncable package, asked of the
 * files alone.
 *
 * `checkDocuments` holds a package to `defineStack`. A publish holds each item
 * to more: the author-time rules of `@objectstack/lint` that carry the
 * `runtime-publish` surface, and what its save door judges by itself. The
 * rules are asked here as that gate asks them, by the type of the item they
 * are about, so what is refused here is what a push would be refused for.
 *
 * Only `os validate` asks. A server knows more than the files, such as a field
 * that another package added to an object of this one, so a push leaves the
 * verdict to it.
 */

import { AUTHORING_RULES, runtimeAuthoringRulesFor, type AuthoringFinding, type AuthoringRuleContext } from '@objectstack/lint';
import { stackFilterJudge } from '../utils/authoring-filter-judge.js';
import { engineSummaryReadRefusal } from '../utils/authoring-summary-judge.js';
import { resolveJsxGateManifest } from '../utils/sdui-manifest.js';
import { builtStack, type PackageSource, type SourceDocument } from './package-source.js';
import { PACKAGE_INDEX_FILE, type Finding } from './source-file.js';
import { SYNCED_TYPES } from './synced-types.js';

type Rec = Record<string, unknown>;

/** What the server's save door judges by itself, so these rules carry no runtime surface: the code of an html page, and a public address that another form holds. */
const SAVE_DOOR_RULES = { page: 'validateJsxPages', form: 'validateFormPublicAddresses' };

/** A field names an object that is not in the stack. Where the package declares dependencies, it may be one of theirs. */
const UNKNOWN_OBJECT = 'object-reference-unknown';

const OTHER_PACKAGE = "If it is an object of another package, name that package in the `dependencies` of this package's manifest";

/** What the publish of these documents would be refused for, by file and line. They have passed `checkPackageSource`. */
export async function publishRefusals(source: PackageSource, projectRoot: string): Promise<Finding[]> {
  const docs = [...source.docs.values()];
  const stack = await builtStack(source.manifest.value, docs);
  const { sduiManifest } = resolveJsxGateManifest(stack, projectRoot);
  const judge: AuthoringRuleContext = { sduiManifest, judgeFilter: stackFilterJudge(stack), summaryReadRefusal: engineSummaryReadRefusal };
  const reaches = Object.keys((source.manifest.value.dependencies ?? {}) as Rec).length > 0;

  const out = new Map<string, Finding>();
  const take = (type: string, found: readonly AuthoringFinding[]): void => {
    for (const finding of found) {
      if (finding.severity !== 'error' || (reaches && finding.rule === UNKNOWN_OBJECT)) continue;
      const { doc, path } = placeOf(finding, stack, docs);
      if (doc && doc.type !== type) continue;
      const written = {
        ...(doc ? { file: doc.file, line: doc.lineOf(path) } : { file: PACKAGE_INDEX_FILE }),
        message: [finding.message, finding.hint, finding.rule === UNKNOWN_OBJECT && OTHER_PACKAGE].filter((text): text is string => !!text).map((text) => (/[.!?`]$/.test(text) ? text : `${text}.`)).join(' '),
      };
      out.set(JSON.stringify(written), written);
    }
  };
  for (const type of new Set(docs.map((doc) => doc.type))) {
    for (const rule of runtimeAuthoringRulesFor(type)) take(type, rule.run(stack, { ...judge, runtimeWriteType: type }));
  }
  for (const [type, name] of Object.entries(SAVE_DOOR_RULES)) take(type, AUTHORING_RULES.find((rule) => rule.name === name)!.run(stack, judge));
  return [...out.values()];
}

/** The document a finding is about, and the place in it. A rule names it by position in the stack, by name, or in prose. */
function placeOf({ path, where }: AuthoringFinding, stack: Rec, docs: readonly SourceDocument[]): { doc?: SourceDocument; path: Array<string | number> } {
  const steps = (path.match(/[^.[\]]+/g) ?? []).map((step) => (/^\d+$/.test(step) ? Number(step) : step));
  const type = SYNCED_TYPES.find(({ folder }) => folder === steps[0])?.type;
  if (type === undefined) {
    const named = docs.find((doc) => [path, where].some((text) => text.includes(`'${doc.name}'`) || text.includes(`"${doc.name}"`)));
    return { ...(named ? { doc: named } : {}), path: [] };
  }
  const ofType = docs.filter((doc) => doc.type === type);
  const doc = typeof steps[1] === 'number' ? ofType[steps[1]] : ofType.find(({ name }) => name === steps[1]);
  // `defineStack` also puts an action under its object, where no file wrote it.
  if (doc?.type === 'object' && steps[2] === 'actions' && typeof steps[3] === 'number') {
    const under = (stack.objects as Rec[]).find(({ name }) => name === doc.name)?.actions as Rec[] | undefined;
    const action = docs.find(({ type: of, name }) => of === 'action' && name === under?.[steps[3] as number]?.name);
    if (action) return { doc: action, path: steps.slice(4) };
  }
  return { ...(doc ? { doc } : {}), path: steps.slice(type === 'translation' ? 3 : 2) };
}
