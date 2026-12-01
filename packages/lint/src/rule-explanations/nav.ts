// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── App navigation (`validate-nav-access.ts`, `validate-nav-object-servability.ts`, `validate-nav-target-refs.ts`) ──

/**
 * Why an object nav entry's grant and its servability are two findings (both
 * object-entry ids write it out).
 */
const NAV_INDEPENDENT_CONDITIONS =
  'Whether anyone is GRANTED read on a nav entry\'s object (`nav-object-ungranted`) and whether the ' +
  'object can SERVE a list at all (`nav-object-unservable`) are independent conditions, so each has ' +
  'its own finding: no permission on the entry or the object makes an API-disabled object listable, ' +
  'and an object that serves lists still refuses a caller no permission set grants read. Gating the ' +
  'entry with `requiredPermissions` or `visible` answers neither: those gate whether the entry is ' +
  'shown, not the object\'s grant or its `enable` block.';

export const NAV_OBJECT_UNGRANTED_EXPLANATION: RuleExplanation = {
  rule: 'nav-object-ungranted',
  covers: 'which grants count, and why it only warns',
  paragraphs: [
    'Navigation and permissions are separate metadata, each valid on its own, so an app can put an ' +
      'object in its navigation that no permission set grants read on. The entry renders, and ' +
      'opening it fails permission-denied for every principal except one holding the platform\'s ' +
      'built-in wildcard admin set: it works when you browse as an administrator and breaks for the ' +
      'users the app ships permission sets for.',
    // The read bits and the walked containers are held to the rule by its test.
    'Read is judged through the stack\'s access matrix (ADR-0090 D6), folded across `allowRead`, ' +
      '`viewAllRecords` and `modifyAllRecords`; a wildcard grant (`objects: { \'*\': { allowRead: ' +
      'true } }`, the shape the platform\'s own admin set uses) covers every object. Walked: every ' +
      '`type: \'object\'` entry of each app\'s `navigation` and each area\'s `navigation`, nested ' +
      '`children` included. An object several entries expose is reported once.',
    NAV_INDEPENDENT_CONDITIONS,
    'A warning, not an error: a grant can legitimately live outside this stack — a permission set ' +
      'another installed package ships, a platform default, or an org-level assignment made after ' +
      'install. Not judged: a platform-provided object (`sys_user`, …), whose package ships its own ' +
      'permission sets; an object this stack does not define, whose grants are not this stack\'s to ' +
      'make; and a stack that declares no permission sets at all, whose permissions are managed ' +
      'elsewhere.',
  ],
};

export const NAV_OBJECT_UNSERVABLE_EXPLANATION: RuleExplanation = {
  rule: 'nav-object-unservable',
  covers: 'why the entry cannot serve a list to anyone',
  paragraphs: [
    'An object nav entry opens a list of the object it names, and that object\'s own `enable` block ' +
      'decides whether the REST surface answers a `list` at all: `enable.apiEnabled: false` answers ' +
      '404 `OBJECT_API_DISABLED`, and an `enable.apiMethods` whitelist that does not grant `list` (an ' +
      'empty one denies everything) answers 405 `OBJECT_API_METHOD_NOT_ALLOWED`. `apiEnabled` is ' +
      'judged first, whatever the whitelist says. Both are pure functions of `enable` ' +
      '(`canServeApiOperation` in `@objectstack/spec/data`) with no user and no request in them, so ' +
      'the entry is dead for every user, platform administrators included.',
    'The server prunes such an entry from the served `/meta` payload, so a user never sees a menu ' +
      'row that cannot work, and without this rule the author would watch the entry vanish from the ' +
      'running app with no signal anywhere. The verdict names the `enable` key that condemns the ' +
      'entry, because the fix may belong at either end: remove the entry, or make the object ' +
      'listable, unless it is API-disabled on purpose (several platform objects hold credential ' +
      'material), in which case the entry is the mistake.',
    NAV_INDEPENDENT_CONDITIONS,
    // The walked containers are held to the rule by its test.
    'An error, unlike `nav-object-ungranted`: `enable` is declared on the object, in this stack, and ' +
      'only objects this stack declares are judged, so when the rule fires it has read the whole of ' +
      'the evidence. Walked: every `type: \'object\'` entry of each app\'s `navigation` and each ' +
      'area\'s `items` and `navigation`, nested `children` included. Not judged: an object this stack ' +
      'does not declare (its `enable` block is not visible from here), an interpolated target ' +
      '(`${…}`), whether the object exists at all, and an entry of any other type.',
  ],
};

export const NAV_TARGET_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'nav-target-unresolved',
  covers: 'which check this stands in for, and why it only warns',
  paragraphs: [
    // The three entry types and their collections are held to the rule by its test.
    'A `page`, `report` or `dashboard` nav entry names its target in `pageName`, `reportName` or ' +
      '`dashboardName`, resolved against the stack\'s `pages`, `reports` or `dashboards`. ' +
      '`defineStack`\'s own cross-reference check validates the same three, but each only when its ' +
      'collection is non-empty (`pageNames.size > 0`, `reportNames.size > 0`, ' +
      '`dashboardNames.size > 0`), so a stack that declares none of a kind has that check switched ' +
      'off: precisely the state of a stack where the target was never written. When the collection ' +
      'is non-empty, `defineStack` refuses the name first; this rule is what speaks when that check ' +
      'switched itself off, and the verdict says so.',
    'The entry renders in the sidebar and resolves to nothing when clicked. A warning, not an ' +
      'error: an object name resolves against a curated registry of platform objects, but no such ' +
      'registry exists for pages, reports or dashboards, so "unresolved" cannot be told apart from ' +
      '"provided by a package this stack cannot see". If another package provides the target, the ' +
      'warning is expected.',
    'Walked: each app\'s `navigation` and each area\'s `items` and `navigation`, nested `children` ' +
      'included; an interpolated target (`${…}`) resolves at render time and is skipped. Not ' +
      'judged: an `action` entry (`action-name-undefined` owns it), a `component` entry (an ' +
      'unregistered one renders its own named diagnostic at run time), a `url` entry (external by ' +
      'definition) and an `object` entry (`defineStack` refuses an unknown one unless it carries ' +
      '`requiresObject`).',
  ],
};
