---
name: objectstack-i18n
description: >
  Translate an ObjectStack app, in a project or through MCP: object and field
  labels, select options, view, navigation and dashboard text, automation
  messages; add a locale, and find and fill missing keys (`os i18n check`). Use
  when adding a language, relabelling for a locale, or editing
  `*.translation.ts` or a `translation` metadata item. Not for i18n libraries
  outside ObjectStack bundles, or `@object-ui/*` component strings (objectui).
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x (Zod v4 schemas)
metadata:
  author: objectstack-ai
  version: "19.0.0"
  domain: i18n
  tags: i18n, translation, locale, l10n, bundle, coverage
---

# ObjectStack i18n

## First checks

1. **Read first**: the stack's `i18n` block and `translations`, the declared names a key
   must match, and the contract, `node_modules/@objectstack/spec/src/system/translation.zod.ts`
   ([references/_index.md](./references/_index.md)). Never recall a key.
2. **Which language is which.** `defaultLocale` is what a user who has not chosen gets;
   `sourceLocale` (defaults to it) is the language inline labels are written in,
   read by `os lint`, `os i18n check`, `os i18n extract` and label serving;
   write a table language's tag (`zh-Hans`, `ja`; `zh-CN` is a read alias).
   `fallbackLocale` serves a missing translation only in a package declaring `i18n`;
   with no block, untranslated text reads as authored. English-authored for Chinese
   users: `defaultLocale: 'zh-Hans', sourceLocale: 'en'`.
3. **Verify**: `os i18n check` lists missing keys per locale (`--locales=zh-Hans`; CI:
   `--strict --threshold=95`); `os validate` refuses a key naming nothing the metadata
   declares, except a platform app's (`translation-target-unknown`).

## A bundle

Nothing loads a directory.

<!-- os:check -->
```typescript
import { defineStack, defineTranslationBundle } from '@objectstack/spec';
import type { TranslationData } from '@objectstack/spec/system';

const zh: TranslationData = {
  objects: {
    task: {
      label: '任务',
      fields: { status: { label: '状态', options: { in_progress: '进行中' } } },
      _actions: { todo_complete: { label: '完成' } },
    },
  },
  messages: { 'welcome.user': '欢迎，{{userName}}！' },
};
const en: TranslationData = { messages: { 'welcome.user': 'Welcome, {{userName}}!' } };
export const TodoTranslations = defineTranslationBundle({ en, 'zh-Hans': zh });

export default defineStack({
  i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-Hans'], fallbackLocale: 'en' },
  translations: [TodoTranslations],
});
```

With no redeploy, the same groups plus a required `locale` are a **`translation` metadata
item**, in Studio or the metadata API: author with `defineTranslation`
(`TranslationItemSchema`). It loads at boot and on every publish, over the file
bundles; delete it and the shipped value returns.

## Key map

`{path}`, `{column_path}`, `{list}` and `{form}` are the declared string as one key, dots
included; `fields.{path}` and `{column_path}` hold plain strings.

```text
objects.{object}: label, pluralLabel, description
  fields.{field}: label, help, placeholder, nullLabel, options.{value}
  _views.{view}: label, description, emptyState.{title,message},
    bulkActions.{bulkActionDefs_name}
  _actions.{action}: label, description, confirmText, submitText, cancelText,
    successMessage, disabledReason, params.{param}(.options.{value}),
    outcomeMessages.{outcome}, notices.{notice}.{title,body},
    resultDialog.{title,description,acknowledge},
    resultDialog.fields.{path}, resultDialog.columns.{path}.{column_path},
    preflight.fields.{path}, preflight.columns.{path}.{column_path},
    refusals.{CODE}.message, refusals.{CODE}.reasons.{reason}.message, texts.{key}.message
  _sections.{section}: label, description, fields.{field}.{label,placeholder,helpText}
  _tabs.{tab}.label, _relatedLists.{list}.label
  _milestones.{field}.{value}.summary, _validations.{rule}.message
globalActions.{action}: the _actions keys (an action with no objectName)
apps.{app}: label, description, navigation.{id}.{label,keywords[]} (at least one)
picklists.{picklist}: label, description, options.{value} (options required, {} if none)
reports, positions, datasets, permissions (as the stack's permissions[]),
queues (the stack's queues[], not a sys_queue row):
  {name}.label, {name}.description
reports.{report}.blocks.{block_name}.label
datasets.{dataset}.{dimensions,measures}.{member}
books.{book}: label, description, groups.{group_key}.label
mappings.{mapping}.label, packages.{manifest.id}: name, description
pages.{page}.components.{tabs_id}.items.{value}.label
forms.{form}: label, description, title, submitBehavior.{title,message},
  sections.{section}: the _sections keys
flows.{flow}: label, successMessage, errorMessage, {approvals,nodes}.{node_id}.label,
  approvals.{node_id}.groups.{group}, {notices,refusals}.{node_id}.message,
  records.{node_id}.fields.{field}
  screens.{node_id}: title, description,
    fields.{field}.{label,placeholder,inlineHelpText,options.{value}}
hooks.{hook}: texts.{key}.message, and refusals as under _actions
messages: flat dotted ids; dashboards, metadataForms, settingsCommon
```

- `apps.setup` and `apps.account` translate the platform apps a stock runtime serves.
  Their `navigation.{id}` ids come from the deployment's plugins: read them from the
  served app.
- A child table's titles are keys of the PARENT object: the field group placing it
  (`relatedList`) heads its grid, at `_sections.{group}.label`. The child's
  `fields.{field}.inlineTitle` / `.relatedListTitle` are retired:
  `os migrate meta --from 19.0` moves each string to the parent's key.
- A form's `sections` are read before `_sections`, key by key.
- `columns` is a sibling of `fields`: a `format: 'table'` field's `path`, then a column's
  (`columns: { rows: { email: '邮箱', 'error.message': '原因' } }`).
  `preflight`: no `title`.
- `_relatedLists.{list}` is on the parent, for a `relatedLists` entry that authors a `label`;
  one without has no key and shows the child's plural label.
- A book's pages localize through `doc.translations`.
- A flow step is keyed under `approvals`, `screens`, or else `nodes`.
  `os i18n check` asks for a technical step (`script`, `http`, `connector_action`,
  `assignment`, `boundary_event`, `*_record`) only where a decision's branch leads to it.
- An approval's `groups.{group}` is a `group` on its `approvers` or `fallbackApprovers`;
  the groups an `expression` approver forms by `resolveAs` have no key.

## Traps

1. **An option key is the stored `value`, never the label.** For
   `value: 'direct_mail'` the key `'Direct Mail'` resolves to nothing, only warns.
2. **Double braces only.** `t()` fills `{{variable}}`; a single `{variable}` stays as
   written (a milestone `summary` keeps its `{field}` tokens). No ICU MessageFormat: pick
   the plural form in code before `t()`.
3. **`os i18n extract --locales=ja --out=./src/translations` writes `objects` /
   `globalActions` only** while `os i18n check` asks for every group: pass
   `--no-objects-only` and author `messages` by hand.
4. **Coverage is not freshness.** A renamed label leaves `os i18n check` at 100% while a committed
   `*.generated.ts` goes stale; `os i18n extract … --out=… --check` only names stale files.
5. **A generated module exports an `objects` subtree, not a `TranslationData`**: wrap it,
   and pass `withSourceFallback` (`@objectstack/platform-objects/apps`) the `--source-hashes`
   companion 4th, or a leaf whose source moved serves the old fill under a green check.
   With `enSource = { objects: enObjects }`:
   `defineTranslationBundle({ en: enSource, 'zh-Hans': withSourceFallback({ objects: zhHansObjects }, enSource, undefined, zhHansGeneratedSourceHashes) })`.
   A plugin that owns its objects loads its bundle from its `kernel:ready` hook,
   `i18n.loadTranslations(locale, data)`, not on the stack.
6. **Text the server writes is in the organization's language, never the caller's**: a
   `ctx.text` sentence (`texts`) and a flow field marked `{ dialect: 'template', source }`
   (`records`) use the Localization setting, else `i18n.defaultLocale`.
7. **An app-authored refusal has no `en` floor.** A `refusals` sentence answers in the
   caller's locale, negotiated over the locales the app's bundles hold, else as declared. Its
   translation keeps the `{{ name }}` holes; the runtime fills them after picking it.

## Where to go

| Need | Open |
|:-|:-|
| A key or shape not above | `translation.zod.ts`: `.describe()` text, refusals |
| `II18nService` (no adapter ships `getFieldLabels`, `getCoverage`, `suggestTranslations`) | `@objectstack/spec/contracts` |
| Locale resolution and fallback | https://objectstack.ai/docs/protocol/kernel/i18n-standard |
| What a key names; boot | **objectstack-data** (and hooks), **objectstack-ui** (and actions), **objectstack-automation**; **objectstack-platform** |
