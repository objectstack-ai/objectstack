// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Translation bundles (`validate-translation-references.ts`, `validate-translatable-sections.ts`) ──

/** How a bundle key is read at all (the two reference ids write it out). */
const TRANSLATION_LOOKUP =
  'The resolver never walks a bundle: it derives each key from the metadata it is rendering — an ' +
  'object\'s field, a view\'s `name`, an option\'s stored `value` — and looks that key up. A key ' +
  'the metadata never derives is read by nothing, and the string it was written for renders in ' +
  'the source locale while every neighbouring label resolves, so the app looks translated and ' +
  'the one hole reads as a styling quirk rather than a missing translation.';

export const TRANSLATION_TARGET_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'translation-target-unknown',
  covers: 'what each translation key may name, and why it gates',
  paragraphs: [
    TRANSLATION_LOOKUP,
    'An error, not a warning: an orphan key is not inert, it is misleading. Grepping its id ' +
      'returns a confident-looking hit in every locale — to a reviewer and to an AI author alike — ' +
      'long after the field, view, section or navigation entry it was written for was deleted. The ' +
      'forward half of the same parity, a declared surface with no translation, already fails, so ' +
      'the two halves gate alike.',
    'The verdict names the nearest declared name when one is close ("Did you mean"), and the fix ' +
      'line names the remedy only, without listing what is declared; what each key may name follows.',
    'Under `objects.OBJECT` (an object this stack, or a sibling package of the same artifact, ' +
      'defines): `fields.FIELD` a declared field, fields an `objectExtensions` entry of the same ' +
      'artifact adds included (a system column, `_id`, `name` and `space` are never reported); `_views.VIEW` a view\'s `name`, not its label — the runtime keys a nameless ' +
      'default `list` `default`, never `list`; `_sections.KEY` a ' +
      '`fieldGroups[].key`, a named form-view section or a named `record:details` section — a ' +
      'section is translatable only through a stable name; `_tabs.TAB` a filter-preset tab that a ' +
      'page over the object declares in `interfaceConfig.userFilters.tabs` (a list view\'s own ' +
      '`tabs` has no renderer); `_validations.RULE` a rule in the object\'s `validations[]`, whose ' +
      '`message` otherwise stays in its source locale beside platform refusals in the caller\'s ' +
      'locale; `_actions.ACTION` an action of that object or a `stack.actions` entry bound to it.',
    '`globalActions.ACTION` an object-less action: an action bound to an object is read from ' +
      '`objects.OBJECT._actions.ACTION` and never from `globalActions`. `apps.APP` an app this ' +
      'stack declares or contributes into, and `apps.APP.navigation.ID` a navigation item `id` it ' +
      'declares or contributes; under an app this stack only contributes into ' +
      '(`manifest.navigationContributions`), the contributed ids alone, because the app\'s own ' +
      'entries are declared and translated by the package that owns it. A platform app a stock ' +
      'runtime serves (`setup`, `account`) resolves too and its navigation ids are not judged: the ' +
      'runtime applies the key over the served app, whose items come from the plugins the ' +
      'deployment composes. `dashboards.DASH` a ' +
      'dashboard, `.widgets.ID` a widget `id` on it, and `.actions.URL` a header action\'s ' +
      '`actionUrl`, not its label. `picklists.LIST` a picklist\'s `name` that a package of this ' +
      'stack declares. `positions.NAME` a position\'s `name` that a package of this stack ' +
      'declares, or an audience anchor (`everyone`, `guest`); `permissions.NAME` a permission ' +
      'set\'s `name` that a package of this stack declares; `capabilities.NAME` a capability\'s `name` that ' +
      'a package of this stack declares; `sharingRules.NAME` a sharing rule\'s `name` that ' +
      'a package of this stack declares; `queues.NAME` a queue\'s `name` that ' +
      'a package of this stack declares; `knowledgeSources.NAME` a knowledge source\'s `name` that ' +
      'a package of this stack declares. `reports.NAME` a report\'s `name` that ' +
      'a package of this stack declares. `books.BOOK` a doc book\'s `name` that a package of this ' +
      'stack declares, or a package id (its implicit book), and `.groups.KEY` a group `key` that ' +
      'book declares, not its label. `mappings.MAPPING` an import mapping\'s `name` that a ' +
      'package of this stack declares.',
    // The terminal toast keys are held to `FLOW_TERMINAL_MESSAGE_KEYS` by the rule's test.
    '`flows.FLOW` a flow\'s machine `name`; `.successMessage` / `.errorMessage` a toast the flow ' +
      'itself authors (a bundle cannot add one); `.screens.NODE` the `id` of a `type: \'screen\'` ' +
      'node at any depth, loop, parallel and try/catch regions included; `.screens.NODE.description` ' +
      'a screen that authors `config.description`; `.screens.NODE.fields.FIELD` a ' +
      '`config.fields[].name` on that screen — an OBJECT-FORM screen (`config.objectName`) declares ' +
      'none, and its input labels live under `objects.OBJECT.fields`; `.refusals.NODE` the `id` of ' +
      'an `end` node declaring `outcome: \'refused\'`.',
    'Under an action entry: `params.PARAM` a declared param `name`; `outcomeMessages.OUTCOME` an ' +
      'outcome the action\'s own `outcomeMessages` declares; `resultDialog.title`, `.description` ' +
      'and `.acknowledge` an action that declares a `resultDialog` at all; ' +
      '`resultDialog.fields.PATH` the literal `path` of a declared dialog field, dots included; ' +
      '`preflight.fields.PATH` the literal `path` of a declared preflight field, dots included; ' +
      '`resultDialog.columns.PATH.COLUMN` and `preflight.columns.PATH.COLUMN` a `format: \'table\'` ' +
      'field\'s literal `path`, then the literal `path` of one of its `columns`. A ' +
      'bundle translates what the action declares and cannot add an outcome or a dialog.',
    'Not judged: a platform object in the registry, an object this stack only extends through ' +
      '`objectExtensions[]`, and a picklist it only extends through `picklistExtensions[]` — the ' +
      'owner\'s declaration is not visible from here, so the whole subtree ' +
      'is skipped (a platform-prefixed name that no platform package, official plugin or cloud ' +
      'runtime object registers is reported on the object key alone). `messages`, ' +
      '`validationMessages`, `settings`, `settingsCommon` and `metadataForms` ' +
      'are keyed by code and by the platform, with no universe to resolve against, and a misspelled ' +
      'leaf attribute (`labl:`) is a schema-shape question.',
  ],
};

export const TRANSLATION_OPTION_KEY_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'translation-option-key-unknown',
  covers: 'how option translations are keyed',
  paragraphs: [
    TRANSLATION_LOOKUP,
    'An option translation is keyed by the option\'s stored `value` — read as text, so `1` for a ' +
      'number value and `true` for a boolean — never by its display label and never by a variant ' +
      'spelling (`direct_mail`, not `Direct Mail` or `direct-mail`). A key that matches an ' +
      'option\'s label is reported with the value to rename it to; any other key with the nearest ' +
      'declared value.',
    'Judged on four surfaces, each against the one option list its resolver walks: an object ' +
      'field\'s `options`; an action param\'s inline `options` (a param that references a `field` ' +
      'and declares no inline list takes the field\'s list when the dialog renders, so its keys are ' +
      'not judged); a flow screen field\'s own `options`; and a picklist\'s `options` together with ' +
      'those its `picklistExtensions[]` entries add, which every field referencing the list ' +
      'inherits. A map under something that declares no options at all is read by nothing.',
    'A warning, where `translation-target-unknown` is an error: a mis-keyed option names ' +
      'something real, so its fix is a rename, not a deletion.',
  ],
};

export const TRANSLATION_PACKAGE_KEY_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'translation-package-key-unknown',
  covers: 'what a `packages` translation key may name',
  paragraphs: [
    'A package\'s display name and description are translated under `packages.ID.name` and ' +
      '`.description`, and the console looks the row up by the package\'s `manifest.id` wherever it ' +
      'lists packages (Setup\'s package list, Studio\'s package switcher). A key that is a ' +
      'well-formed id but names no package is read by nothing: the package keeps its source-locale ' +
      'name, and `i18n/missing-package` reports the real id with no hint that its row sits under ' +
      'another key.',
    'A key resolves when it is the stack\'s own `manifest.id` or the `manifest.id` of a package ' +
      'composed into the same artifact (`packages[]`). A key under `com.objectstack.` names one of ' +
      'the platform\'s own packages, which Setup lists beside the stack\'s and translates through the ' +
      'same key, so it is never reported. The verdict names the closest declared id when one is ' +
      'close.',
    'A warning, where `translation-target-unknown` is an error: the served translation document ' +
      'merges the rows of every installed package, so a row for a package installed beside this one ' +
      '(a marketplace app, another team\'s package) is read, and nothing visible to these commands ' +
      'tells it from a typo. Not judged: a stack that declares no package id, and a `translation` ' +
      'item saved through the metadata API, whose snapshot carries no manifest to resolve against.',
  ],
};

export const TRANSLATION_SECTION_NAME_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'translation-section-name-missing',
  covers: 'why a section with no name cannot be translated',
  paragraphs: [
    'A section heading is translated through `objects.OBJECT._sections.NAME.label`, and every ' +
      'renderer keys the heading off `section.name` (form, modal form and `record:details` alike), ' +
      'so a section with a `label` and no `name` has no key a bundle can carry: its heading renders ' +
      'the authored label in EVERY locale.',
    'No other gate sees it. The object is translated, so every neighbouring label resolves and ' +
      'the hole is invisible; `translation-target-unknown` has no key to report as an orphan; and ' +
      'the i18n coverage report walks `sections[].name`, so a nameless section contributes nothing ' +
      'to walk and coverage reads complete.',
    'Why the renderer does not fall back to a key slugified from the label: that would fossilise ' +
      'a second contract (`_sections.SLUG_OF_LABEL`) beside the declared one, and the slug would ' +
      'move the day anyone edits the heading text. The defect is at the producer, so this rule is ' +
      'where the producer hears about it. For the same reason the name the `fix:` line suggests is a ' +
      'suggestion to write down, never a key derived from the label: the renderers look the heading ' +
      'up by name only, so renaming the heading later cannot break the lookup.',
    'A warning: the section is real and renders, and only its heading stays in the source locale. ' +
      'Judged only on an object that some `stack.translations` bundle carries a node for (a ' +
      'monolingual stack owes nobody a section name), and only on the array form of `sections`: a ' +
      'name-keyed map supplies the name from its key, and a `fieldGroups` section is keyed by ' +
      '`fieldGroups[].key`. Surfaces: a `forms:` item\'s `sections`, a view container\'s own ' +
      '`sections` and every `listViews.*` sub-container, on stack views and on views embedded in an ' +
      'object, and `record:details` sections anywhere in a page\'s component tree.',
  ],
};

export const DATASET_TRANSLATION_DESCRIPTION_TOO_LONG_EXPLANATION: RuleExplanation = {
  rule: 'dataset-translation-description-too-long',
  covers: 'how long a translated member description may be',
  paragraphs: [
    'A dataset member (a measure or a dimension) says in `description` what it is in business terms, in one or ' +
      'two sentences: at most 500 characters in each language. The dataset schema holds the description as written to ' +
      'that, and this rule holds its translations to the same, at ' +
      '`datasets.DATASET.dimensions.MEMBER.description` and `datasets.DATASET.measures.MEMBER.description`.',
    'A longer translation is not served. Readers of that language get the next language of the fallback chain, or ' +
      'the description as written, so the translation somebody wrote is shown to nobody while the app looks translated.',
    'The fix is a shorter text. What the dataset as a whole covers belongs in the dataset\'s own description, ' +
      '`datasets.DATASET.description`, which has no such limit. A bundle that is already published keeps loading; ' +
      'its next validate, build or save is refused.',
  ],
};

export const DATASET_TRANSLATION_LABEL_IS_SYNONYM_EXPLANATION: RuleExplanation = {
  rule: 'dataset-translation-label-is-synonym',
  covers: 'a translated member label another member answers to',
  paragraphs: [
    'A dataset member (a measure or a dimension) may list `synonyms`, the words people use for it in a question. ' +
      'Within one dataset a word answers to one member, so the dataset schema refuses a synonym that is another ' +
      'member\'s name, label or synonym. This rule holds a translated label to the same, at ' +
      '`datasets.DATASET.dimensions.MEMBER.label` and `datasets.DATASET.measures.MEMBER.label`. Two words are the ' +
      'same once case, width, spacing, `_` and `-` are folded.',
    'Such a label is not served. Readers of that language get the next language of the fallback chain, or the label ' +
      'as written.',
    'The fix is another word for the label, or to remove the synonym from the other member. The label is judged where ' +
      'the dataset is known: one that another package declares is judged at the publish of the translation. A ' +
      'synonym added to a dataset later is reported at the save of the dataset, as a warning ' +
      '(`dataset-synonym-hides-translated-label`).',
  ],
};

export const DATASET_SYNONYM_HIDES_TRANSLATED_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'dataset-synonym-hides-translated-label',
  covers: 'a new synonym that is a member\'s translated label',
  paragraphs: [
    'Within one dataset a word answers to one member. When a dataset is saved or published with a synonym that is ' +
      'already the translated label of another of its members, that translation is no longer shown: readers of the ' +
      'language get the next language of the fallback chain, or the label as written. Two words are the same once ' +
      'case, width, spacing, `_` and `-` are folded.',
    'The finding names the languages, the synonym and both members. It is a warning on the response of the save, and ' +
      'the dataset keeps answering in every language. It is judged against the translations the environment serves, ' +
      'of its packages and its own, so the commands do not report it: there ' +
      '`dataset-translation-label-is-synonym` refuses the clash in the project\'s own bundles.',
    'The fix is to remove the synonym, or to translate the other member\'s label with another word.',
  ],
};
