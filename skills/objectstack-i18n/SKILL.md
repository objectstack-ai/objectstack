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
  version: "19.0.0-next.2"
  domain: i18n
  tags: i18n, translation, locale, l10n, bundle, coverage
---

# Internationalization — ObjectStack I18n Protocol

## First checks

1. **Read first**: the stack's `i18n` block and `translations`, the declared names a key
   must match, and the contract for any shape,
   `node_modules/@objectstack/spec/src/system/translation.zod.ts`
   ([references/_index.md](./references/_index.md)). Never recall a key.
2. **Which language is which.** `defaultLocale` is what a user who has not chosen gets;
   `sourceLocale` (optional, defaults to it) is the language inline labels are written in,
   read by `os lint`, `os i18n check`, `os i18n extract` and label serving;
   `supportedLocales` are BCP-47 codes (`ja-JP`); `fallbackLocale` serves a missing
   translation. An app authored in English for Chinese users declares
   `defaultLocale: 'zh-CN', sourceLocale: 'en'`, not an English `defaultLocale`.
3. **Verify**: `os i18n check` lists missing keys per locale (`--locales=zh-CN`; CI:
   `--strict --threshold=95`); `os validate` refuses a key naming nothing the metadata
   declares (`translation-target-unknown`).

## A bundle

One `TranslationData` per locale, assembled by `defineTranslationBundle` and registered on
the stack; nothing loads a directory.

<!-- os:check -->
```typescript
import { defineStack, defineTranslationBundle } from '@objectstack/spec';
import type { TranslationData } from '@objectstack/spec/system';

const zhCN: TranslationData = {
  objects: {
    task: {
      label: '任务',
      pluralLabel: '任务',
      fields: { status: { label: '状态', options: { in_progress: '进行中' } } },
      _actions: { todo_complete: { label: '完成' } },
    },
  },
  messages: { 'welcome.user': '欢迎，{{userName}}！' },
};
const en: TranslationData = { messages: { 'welcome.user': 'Welcome, {{userName}}!' } };
export const TodoTranslations = defineTranslationBundle({ en, 'zh-CN': zhCN });

export default defineStack({
  i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'], fallbackLocale: 'en' },
  translations: [TodoTranslations],
});
```

With no redeploy, the same groups plus a required `locale` are a **`translation` metadata
item**, in Studio or the metadata API: author with `defineTranslation`
(`TranslationItemSchema`). It loads at boot and on every publish, layered over the file
bundles; delete it and the shipped value returns.

## Key map

`{path}`, `{column_path}` and `{list}` are the declared string as ONE key, dots included
(`'error.message'`, `'event.related_to'`), its value a plain string.

```text
objects.{object}: label, pluralLabel, description
  fields.{field}: label, help, placeholder, options.{value}, inlineTitle, relatedListTitle
  _views.{view}: label, description, title, emptyState.{title,message},
    submitBehavior.{title,message}, bulkActions.{def}
  _actions.{action}: label, description, confirmText, submitText, cancelText,
    successMessage, disabledReason, params.{param}(.options.{value}),
    outcomeMessages.{outcome}, resultDialog.{title,description,acknowledge},
    resultDialog.fields.{path}, resultDialog.columns.{path}.{column_path},
    preflight.fields.{path}, preflight.columns.{path}.{column_path},
    refusals.{CODE}.message, refusals.{CODE}.reasons.{reason}.message, texts.{key}.message
  _sections.{section}: label, description, fields.{field}.{label,placeholder,helpText}
  _tabs.{tab}.label, _relatedLists.{list}.label
  _milestones.{field}.{value}.summary, _validations.{rule}.message
globalActions.{action}: the _actions keys (an action with no objectName)
apps.{app}: label, description, navigation.{id}.label
picklists.{picklist}: label, options.{value}
reports, positions, datasets, permissions (as the stack's permissions[]):
  {name}.label, {name}.description
reports.{report}.blocks.{block_name}.label
datasets.{dataset}.{dimensions,measures}.{member}
books.{book}: label, description, groups.{group_key}.label
mappings.{mapping}.label, packages.{manifest.id}: name, description
pages.{page}.components.{tabs_id}.items.{value}.label
flows.{flow}: approvals.{node_id}.label, screens.{node_id}.title, nodes.{node_id}.label,
  records.{node_id}.fields.{field}
hooks.{hook}: texts.{key}.message, and refusals as under _actions
messages: flat dotted ids ('common.save'); dashboards, metadataForms, settingsCommon
```

- `inlineTitle` (the grid a `master_detail` field draws on its parent's form) and
  `relatedListTitle` (its related list on the parent's record page) are keys of the CHILD
  object, where the field lives: `objects.crm_opportunity_line_item.fields.opportunity.inlineTitle`.
  Untranslated, the authored text shows, never the child's plural label.
- `_views.{view}.title` is a form's own heading. `_sections` `fields` is that form's
  override: `helpText` there, `help` under `fields.{field}`.
- `columns` is a sibling of `fields`: a `format: 'table'` field's `path`, then a column's.
  `preflight` holds `fields` and `columns` only, no `title`.
- `_relatedLists.{list}` is on the parent, for a `relatedLists` entry that authors a `label`;
  one without has no key and shows the child field's `relatedListTitle`, else its plural label.
- A report block is keyed by its `name`
  (`reports.showcase_task_overview.blocks.open_block.label`); a `books` group by its stable
  `key`, never its position (`books.crm_manual.groups.getting_started.label`); its pages
  localize through `doc.translations`.
- A flow step is keyed under `approvals` (approval), `screens` (screen) or `nodes` (any
  other). `os i18n check` asks for a technical step (`script`, `http`, `connector_action`,
  `assignment`, `boundary_event`, `*_record`) only where a decision's branch leads to it.

## Traps

1. **An option key is the stored `value`, never the label.** For
   `{ value: 'direct_mail', label: 'Direct Mail' }` write `options: { direct_mail: '直邮' }`;
   `'Direct Mail'` and `'direct-mail'` resolve to nothing and only warn.
2. **Double braces only.** `t()` fills `{{variable}}`; a single-brace `{variable}` passes
   through as written (a milestone `summary` keeps its `{field}` tokens). No ICU
   MessageFormat: pick the plural form in code before `t()`.
3. **`os i18n extract --locales=ja-JP --out=./src/translations` writes `objects` /
   `globalActions` only** (`--objects-only` defaults on) while `os i18n check` asks for
   every group: pass `--no-objects-only`, and author `messages` by hand.
4. **Coverage is not freshness.** A renamed label leaves `os i18n check` at 100% while a
   committed `*.generated.ts` goes stale; `os i18n extract … --out=… --check` writes nothing
   and names each stale file.
5. **A generated module exports an `objects` subtree, not a `TranslationData`**: wrap it,
   and pass `withSourceFallback` (`@objectstack/platform-objects/apps`) the `--source-hashes`
   companion 4th, or a leaf whose source moved serves the superseded fill under a green check.
   With `enSource = { objects: enObjects }`:
   `defineTranslationBundle({ en: enSource, 'zh-CN': withSourceFallback({ objects: zhCNObjects }, enSource, undefined, zhCNGeneratedSourceHashes) })`.
   A plugin that owns its objects loads its bundle from its own `kernel:ready` hook,
   `i18n.loadTranslations(locale, data)` (deep-merge), not on the stack.
6. **Text the server writes is in the organization's language, never the caller's**: a
   `ctx.text` sentence (`texts`) and a flow field marked `{ dialect: 'template', source }`
   (`records`) use the Localization setting if set, else `i18n.defaultLocale`.
7. **An app-authored refusal has no `en` floor.** A `refusals` sentence answers in the
   caller's locale, negotiated over the locales the app's bundles hold, else as declared. Its
   translation keeps the `{{ name }}` holes; the runtime fills them after picking it.

## Where to go

| Need | Open |
|:-|:-|
| A key or shape not above | `translation.zod.ts`: `.describe()` text, refusal guidance |
| `II18nService`; no adapter ships its optional `getFieldLabels`, `getCoverage`, `suggestTranslations` | `@objectstack/spec/contracts` |
| Locale resolution, routes, coverage shapes | https://objectstack.ai/docs/protocol/kernel/i18n-standard |
| What a key names; boot | **objectstack-data** (objects, fields, hooks), **objectstack-ui** (views, apps, actions), **objectstack-automation** (flows); **objectstack-platform** |
