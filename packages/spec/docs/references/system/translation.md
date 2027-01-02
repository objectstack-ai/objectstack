# Translation schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/translation.zod.ts`

## TypeScript Usage

```typescript
import { ActionResultDialogTranslationSchema, CoverageBreakdownEntrySchema, FieldTranslationSchema, LocaleSchema, ObjectTranslationDataSchema, PlatformTranslationBundleSchema, PlatformTranslationDataSchema, ServedTranslationDataSchema, TranslationBundleSchema, TranslationConfigSchema, TranslationCoverageResultSchema, TranslationDataSchema, TranslationDiffItemSchema, TranslationDiffStatusSchema, TranslationItemSchema } from '@objectstack/spec/system';
import type { ActionResultDialogTranslation, CoverageBreakdownEntry, FieldTranslation, Locale, ObjectTranslationData, PlatformTranslationBundle, PlatformTranslationData, ServedTranslationData, TranslationBundle, TranslationConfig, TranslationCoverageResult, TranslationData, TranslationDiffItem, TranslationDiffStatus, TranslationItem } from '@objectstack/spec/system';

// Validate data
const result = ActionResultDialogTranslationSchema.parse(data);
```

---

## ActionResultDialogTranslation

Translations for an action result dialog

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | optional | Translated result dialog title |
| **description** | `string` | optional | Translated result dialog description |
| **acknowledge** | `string` | optional | Translated acknowledge button label |
| **fields** | `Record<string, string>` | optional | Result field labels keyed by the literal field path declared in the action metadata (keys may contain dots) |
| **columns** | `Record<string, Record<string, string>>` | optional | Table column header labels: keyed by the literal path of a `format: 'table'` field, then by the literal path of one of its `columns[]` (keys may contain dots) |


---

## CoverageBreakdownEntry

Coverage breakdown for a single translation group

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **group** | `string` | ✅ | Translation group category |
| **totalKeys** | `integer` | ✅ | Total keys in this group |
| **translatedKeys** | `integer` | ✅ | Translated keys in this group |
| **coveragePercent** | `number` | ✅ | Coverage percentage for this group |


---

## FieldTranslation

Translation data for a single field

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated field label |
| **help** | `string` | optional | Translated help text |
| **placeholder** | `string` | optional | Translated placeholder text for form inputs |
| **nullLabel** | `string` | optional | Translated word shown where the value is null (overlays the field's authored `nullLabel`; a field that authors none gains none) |
| **options** | `Record<string, string>` | optional | Option value to translated label map |
| **inlineTitle** | `never` | optional | [REMOVED] `translation.objects.CHILD.fields.FIELD.inlineTitle` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the heading of the table a parent's form draws for a child is the label of the parent's field group that places it. Move the string to `objects.PARENT._sections.GROUP.label`. Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **relatedListTitle** | `never` | optional | [REMOVED] `translation.objects.CHILD.fields.FIELD.relatedListTitle` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — a related list's title is the label of the parent's `relatedLists` entry. Move the string to `objects.PARENT._relatedLists.LIST.label` (LIST is the child, or `CHILD.FIELD` when the child has several relationships to the parent). Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |


---

## Locale

BCP-47 Language Tag (e.g. en-US, zh-CN)

**Type:** `string`


---

## ObjectTranslationData

Translation data for a single object

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated singular label |
| **pluralLabel** | `string` | optional | Translated plural label |
| **description** | `string` | optional | Translated object description |
| **fields** | `Record<string, { label?: string; help?: string; placeholder?: string; nullLabel?: string; … }>` | optional | Field-level translations |
| **_views** | `Record<string, { label?: string; description?: string; emptyState?: object; bulkActions?: Record<string, object> }>` | optional | View translations keyed by view name |
| **_actions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Action translations keyed by action name |
| **_sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | Section translations keyed by section name |
| **_tabs** | `Record<string, { label?: string }>` | optional | Filter-preset tab translations keyed by tab name |
| **_relatedLists** | `Record<string, { label?: string }>` | optional | Record-page related list titles keyed by the relatedLists entry list name |
| **_validations** | `Record<string, { message?: string }>` | optional | Custom validation-rule messages keyed by rule name (`ValidationRuleSchema.name`) |
| **_milestones** | `Record<string, Record<string, { summary?: string }>>` | optional | Activity-milestone summary translations keyed by the watched field, then by the value the milestone fires on |

### Nested Shape: `ObjectTranslationData.fields[string]`

Translation data for a single field

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated field label |
| **help** | `string` | optional | Translated help text |
| **placeholder** | `string` | optional | Translated placeholder text for form inputs |
| **nullLabel** | `string` | optional | Translated word shown where the value is null (overlays the field's authored `nullLabel`; a field that authors none gains none) |
| **options** | `Record<string, string>` | optional | Option value to translated label map |
| **inlineTitle** | `never` | optional | [REMOVED] `translation.objects.CHILD.fields.FIELD.inlineTitle` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the heading of the table a parent's form draws for a child is the label of the parent's field group that places it. Move the string to `objects.PARENT._sections.GROUP.label`. Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **relatedListTitle** | `never` | optional | [REMOVED] `translation.objects.CHILD.fields.FIELD.relatedListTitle` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — a related list's title is the label of the parent's `relatedLists` entry. Move the string to `objects.PARENT._relatedLists.LIST.label` (LIST is the child, or `CHILD.FIELD` when the child has several relationships to the parent). Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |

### Nested Shape: `ObjectTranslationData._views[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated view label |
| **description** | `string` | optional | Translated view description |
| **title** | `never` | optional | [REMOVED] `translation.objects.OBJECT._views.KEY.title` was removed in @objectstack/spec 19.0.0 (ADR-0159 D8) — a form is a `form` item, and no view carries a heading. Move the string to `forms['OBJECT.KEY'].title`, the address the translator reads a form's heading from. Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **submitBehavior** | `never` | optional | [REMOVED] `translation.objects.OBJECT._views.KEY.submitBehavior` was removed in @objectstack/spec 19.0.0 (ADR-0159 D8) — a form is a `form` item, and no view has a thank-you panel. Move the `title` and `message` to `forms['OBJECT.KEY'].submitBehavior`, the address the translator reads a form's panel from. Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **emptyState** | `{ title?: string; message?: string }` | optional | Translated empty-state copy shown when the view has no rows |
| **bulkActions** | `Record<string, { label?: string; confirmText?: string; confirmLabel?: string; params?: Record<string, object> }>` | optional | Selection-bar translations keyed by bulk-action def name (`BulkActionDefSchema.name`) |

### Nested Shape: `ObjectTranslationData._actions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated action label |
| **description** | `string` | optional | Translated action description — the explanatory line under the title in the action's param dialog |
| **confirmText** | `string` | optional | Translated confirmation prompt |
| **successMessage** | `string` | optional | Translated success toast/message |
| **disabledReason** | `string` | optional | Translated reason a greyed action shows (hover title and accessible description) while its `disabled` predicate is TRUE |
| **submitText** | `string` | optional | Translated label of the submit button in the action's param dialog (the action must declare `params`) |
| **cancelText** | `string` | optional | Translated label of the dismiss button on the action's confirm or param dialog (the action must declare `confirmText` or `params`) |
| **outcomeMessages** | `Record<string, string>` | optional | Translated result copy per handler outcome, keyed by the snake_case outcome name the action's `outcomeMessages` declares |
| **notices** | `Record<string, { title?: string; body?: string }>` | optional | Translated notices the action's dialog draws, keyed by the snake_case notice name the action's `notices` declares |
| **params** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Action parameter translations keyed by parameter name |
| **resultDialog** | `{ title?: string; description?: string; acknowledge?: string; fields?: Record<string, string>; … }` | optional | Translations for the action result dialog |
| **preflight** | `{ fields?: Record<string, string>; columns?: Record<string, Record<string, string>> }` | optional | Translations for the action preflight panel |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the action's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the action's `texts` declares |

### Nested Shape: `ObjectTranslationData._sections[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated section label |
| **description** | `string` | optional | Translated section description |
| **fields** | `Record<string, { label?: string; placeholder?: string; helpText?: string }>` | optional | Form section entry translations keyed by the entry's `field` |

### Nested Shape: `ObjectTranslationData._tabs[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated tab label |

### Nested Shape: `ObjectTranslationData._relatedLists[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated related list title (overlays the relatedLists entry's own `label`) |

### Nested Shape: `ObjectTranslationData._validations[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **message** | `string` | optional | Translated rejection message — overlays the rule's authored `message` on every rejected write. The same `{{ }}` template the authored message is, over the same roots (`record`, `previous`; `VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS`): a single-brace `{…}` token, a hole over another root or field, and logic in a hole are refused at `objectstack validate`, `compile` and the publish gate. |

### Nested Shape: `ObjectTranslationData._milestones[string][string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **summary** | `string` | optional | Translated milestone summary template — the same `{field}` tokens as the milestone's authored `summary` |


---

## PlatformTranslationBundle

Map of locale codes to platform translation data

**Type:** `Record<string, { objects?: Record<string, object>; picklists?: Record<string, object>; apps?: Record<string, object>; messages?: Record<string, string>; … }>`


---

## PlatformTranslationData

Platform translation data — the per-app groups plus the platform-only `settings`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **objects** | `Record<string, { label?: string; pluralLabel?: string; description?: string; fields?: Record<string, object>; … }>` | optional | Object translations keyed by object name |
| **picklists** | `Record<string, { label?: string; description?: string; options: Record<string, string> }>` | optional | Picklist translations keyed by picklist name |
| **apps** | `Record<string, { label?: string; description?: string; navigation?: Record<string, object> }>` | optional | App translations keyed by app name |
| **messages** | `Record<string, string>` | optional | UI message translations keyed by message ID |
| **globalActions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Global action translations keyed by action name |
| **dashboards** | `Record<string, { label?: string; description?: string; actions?: Record<string, object>; widgets?: Record<string, object>; … }>` | optional | Dashboard translations keyed by dashboard name |
| **datasets** | `Record<string, { label?: string; description?: string; dimensions?: Record<string, object>; measures?: Record<string, object> }>` | optional | Analytics dataset translations keyed by dataset name |
| **reports** | `Record<string, { label?: string; description?: string; blocks?: Record<string, object> }>` | optional | Report translations keyed by report name |
| **pages** | `Record<string, { label?: string; description?: string; title?: string; subtitle?: string; … }>` | optional | Page translations keyed by page name |
| **forms** | `Record<string, { label?: string; description?: string; title?: string; submitBehavior?: object; … }>` | optional | Form translations keyed by form name (ADR-0159 D8) |
| **flows** | `Record<string, { label?: string; successMessage?: string; errorMessage?: string; screens?: Record<string, object>; … }>` | optional | Screen-flow translations keyed by flow name |
| **hooks** | `Record<string, { refusals?: Record<string, object>; texts?: Record<string, object> }>` | optional | Hook translations keyed by hook name |
| **positions** | `Record<string, { label?: string; description?: string }>` | optional | Position translations keyed by position name |
| **permissions** | `Record<string, { label?: string; description?: string }>` | optional | Permission-set translations keyed by permission-set name |
| **capabilities** | `Record<string, { label?: string; description?: string }>` | optional | Capability translations keyed by capability name |
| **sharingRules** | `Record<string, { label?: string; description?: string }>` | optional | Sharing-rule translations keyed by rule name |
| **queues** | `Record<string, { label?: string; description?: string }>` | optional | Ownership-queue translations keyed by queue name |
| **knowledgeSources** | `Record<string, { label?: string; description?: string }>` | optional | Knowledge-source translations keyed by source name |
| **books** | `Record<string, { label?: string; description?: string; groups?: Record<string, object> }>` | optional | Doc-book translations keyed by book name |
| **mappings** | `Record<string, { label?: string }>` | optional | Import-mapping translations keyed by mapping name |
| **packages** | `Record<string, { name?: string; description?: string }>` | optional | Package translations keyed by manifest id |
| **metadataForms** | `Record<string, { label?: string; description?: string; sections?: Record<string, object>; fields?: Record<string, object> }>` | optional | Translations for metadata-type configuration forms keyed by metadata type |
| **settingsCommon** | `{ sourceLabels?: object }` | optional | Cross-namespace Settings UI strings |
| **settings** | `Record<string, { title?: string; description?: string; groups?: Record<string, object>; keys?: Record<string, object>; … }>` | optional | Settings manifest translations keyed by namespace |

### Nested Shape: `PlatformTranslationData.objects[string]`

Translation data for a single object

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated singular label |
| **pluralLabel** | `string` | optional | Translated plural label |
| **description** | `string` | optional | Translated object description |
| **fields** | `Record<string, { label?: string; help?: string; placeholder?: string; nullLabel?: string; … }>` | optional | Field-level translations |
| **_views** | `Record<string, { label?: string; description?: string; emptyState?: object; bulkActions?: Record<string, object> }>` | optional | View translations keyed by view name |
| **_actions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Action translations keyed by action name |
| **_sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | Section translations keyed by section name |
| **_tabs** | `Record<string, { label?: string }>` | optional | Filter-preset tab translations keyed by tab name |
| **_relatedLists** | `Record<string, { label?: string }>` | optional | Record-page related list titles keyed by the relatedLists entry list name |
| **_validations** | `Record<string, { message?: string }>` | optional | Custom validation-rule messages keyed by rule name (`ValidationRuleSchema.name`) |
| **_milestones** | `Record<string, Record<string, { summary?: string }>>` | optional | Activity-milestone summary translations keyed by the watched field, then by the value the milestone fires on |

### Nested Shape: `PlatformTranslationData.picklists[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated picklist label |
| **description** | `string` | optional | Translated picklist description — what the list enumerates, shown to authors choosing one |
| **options** | `Record<string, string>` | ✅ | Option value to translated label map — inherited by every field that references the picklist |

### Nested Shape: `PlatformTranslationData.apps[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated app label |
| **description** | `string` | optional | Translated app description |
| **navigation** | `Record<string, { label?: string; keywords?: string[] }>` | optional | Navigation group translations keyed by group ID |

### Nested Shape: `PlatformTranslationData.globalActions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated action label |
| **description** | `string` | optional | Translated action description — the explanatory line under the title in the action's param dialog |
| **confirmText** | `string` | optional | Translated confirmation prompt |
| **successMessage** | `string` | optional | Translated success toast/message |
| **disabledReason** | `string` | optional | Translated reason a greyed action shows (hover title and accessible description) while its `disabled` predicate is TRUE |
| **submitText** | `string` | optional | Translated label of the submit button in the action's param dialog (the action must declare `params`) |
| **cancelText** | `string` | optional | Translated label of the dismiss button on the action's confirm or param dialog (the action must declare `confirmText` or `params`) |
| **outcomeMessages** | `Record<string, string>` | optional | Translated result copy per handler outcome, keyed by the snake_case outcome name the action's `outcomeMessages` declares |
| **notices** | `Record<string, { title?: string; body?: string }>` | optional | Translated notices the action's dialog draws, keyed by the snake_case notice name the action's `notices` declares |
| **params** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Action parameter translations keyed by parameter name |
| **resultDialog** | `{ title?: string; description?: string; acknowledge?: string; fields?: Record<string, string>; … }` | optional | Translations for the action result dialog |
| **preflight** | `{ fields?: Record<string, string>; columns?: Record<string, Record<string, string>> }` | optional | Translations for the action preflight panel |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the action's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the action's `texts` declares |

### Nested Shape: `PlatformTranslationData.dashboards[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dashboard title |
| **description** | `string` | optional | Translated dashboard description |
| **actions** | `Record<string, { label?: string }>` | optional | Header action label translations keyed by action url/key |
| **widgets** | `Record<string, { title?: string; description?: string; emptyState?: object }>` | optional | Widget translations keyed by widget id |
| **globalFilters** | `Record<string, { label?: string; options?: Record<string, string> }>` | optional | Global-filter translations keyed by the filter `name` (a filter that authors no `name` is keyed by its `field`) |

### Nested Shape: `PlatformTranslationData.datasets[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dataset label |
| **description** | `string` | optional | Translated dataset description |
| **dimensions** | `Record<string, { label?: string; description?: string }>` | optional | Dimension translations keyed by dimension name (`DatasetDimensionSchema.name`) |
| **measures** | `Record<string, { label?: string; description?: string }>` | optional | Measure translations keyed by measure name (`DatasetMeasureSchema.name`) |

### Nested Shape: `PlatformTranslationData.reports[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated report label — overlays the report's own `label` |
| **description** | `string` | optional | Translated report description — overlays the report's own `description` |
| **blocks** | `Record<string, { label?: string; description?: string }>` | optional | Joined report block translations keyed by block name |

### Nested Shape: `PlatformTranslationData.pages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated page label (nav / breadcrumb) |
| **description** | `string` | optional | Translated page description |
| **title** | `string` | optional | Translated `page:header` title. When omitted the header keeps its authored title; `label` stands in only where the header authors no title or its title restates the page label |
| **subtitle** | `string` | optional | Translated `page:header` subtitle |
| **components** | `Record<string, { title?: string; description?: string; label?: string; placeholder?: string; … }>` | optional | Per-component copy keyed by component id (`PageComponentSchema.id`) |

### Nested Shape: `PlatformTranslationData.forms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated form label |
| **description** | `string` | optional | Translated form description |
| **title** | `string` | optional | Translated form heading (overlays the form's `title`) |
| **submitBehavior** | `{ title?: string; message?: string }` | optional | Translated thank-you panel copy — overlays the form's `submitBehavior` `title` / `message` when its `kind` is `'thank-you'` |
| **sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | The form's own section copy keyed by section name; a key absent here reads `objects.OBJECT._sections.SECTION` |

### Nested Shape: `PlatformTranslationData.flows[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated flow label |
| **successMessage** | `string` | optional | Translated completion toast — a `{{ }}` template like the flow's own `successMessage`, picked by the engine in the run's locale and rendered in its place over the run's variables; only a flow that authors one is translated |
| **errorMessage** | `string` | optional | Translated failure toast — a `{{ }}` template like the flow's own `errorMessage`, picked by the engine in the run's locale and rendered in its place over the variables at the failure point; only a flow that authors one is translated |
| **screens** | `Record<string, { title?: string; description?: string; fields?: Record<string, object> }>` | optional | Screen translations keyed by screen node id (`FlowNode.id`, the client's `ScreenSpec.nodeId`) |
| **refusals** | `Record<string, { message?: string }>` | optional | Refusal translations keyed by the node id (`FlowNode.id`) of an `end` node declaring `outcome: 'refused'` |
| **approvals** | `Record<string, { label?: string; groups?: Record<string, string> }>` | optional | Approval-step translations keyed by the node id (`FlowNode.id`) of an `approval` node |
| **nodes** | `Record<string, { label?: string }>` | optional | Node-label translations keyed by node id (`FlowNode.id`) — every node other than an untitled `screen` or an `approval` |
| **notices** | `Record<string, { message?: string }>` | optional | Save-notice translations keyed by the node id (`FlowNode.id`) of a `save_notice` node |
| **records** | `Record<string, { fields?: Record<string, string> }>` | optional | Record-write text translations keyed by the node id (`FlowNode.id`) of a `create_record` / `update_record` node |

### Nested Shape: `PlatformTranslationData.hooks[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the hook's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the hook's `texts` declares |

### Nested Shape: `PlatformTranslationData.positions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated position label — overlays the position's own `label` |
| **description** | `string` | optional | Translated position description — overlays the position's own `description` |

### Nested Shape: `PlatformTranslationData.permissions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated permission-set label — overlays the set's own `label` |
| **description** | `string` | optional | Translated permission-set description — overlays the set's own `description` |

### Nested Shape: `PlatformTranslationData.capabilities[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated capability label — overlays the capability's own `label` |
| **description** | `string` | optional | Translated capability description — overlays the capability's own `description` |

### Nested Shape: `PlatformTranslationData.sharingRules[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated sharing-rule label — overlays the rule's own `label` |
| **description** | `string` | optional | Translated sharing-rule description — overlays the rule's own `description` |

### Nested Shape: `PlatformTranslationData.queues[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated queue label — overlays the queue's own `label` |
| **description** | `string` | optional | Translated queue description — overlays the queue's own `description` |

### Nested Shape: `PlatformTranslationData.knowledgeSources[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated knowledge-source label — overlays the source's own `label` |
| **description** | `string` | optional | Translated knowledge-source description — overlays the source's own `description` |

### Nested Shape: `PlatformTranslationData.books[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated book title — overlays the book's own `label` |
| **description** | `string` | optional | Translated book description — overlays the book's own `description` |
| **groups** | `Record<string, { label: string }>` | optional | Group (section) translations keyed by the group `key` |

### Nested Shape: `PlatformTranslationData.mappings[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated import mapping label — overlays the mapping's own `label` |

### Nested Shape: `PlatformTranslationData.packages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | optional | Translated package display name — overlays the manifest's own `name` |
| **description** | `string` | optional | Translated package description — overlays the manifest's own `description` |

### Nested Shape: `PlatformTranslationData.metadataForms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated metadata-type display label (overrides registry label) |
| **description** | `string` | optional | Translated metadata-type description |
| **sections** | `Record<string, { label?: string; description?: string }>` | optional | Section translations keyed by section.name |
| **fields** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Field translations keyed by field path (dot-notation for nested fields) |

### Nested Shape: `PlatformTranslationData.settingsCommon`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceLabels** | `{ env?: string; global?: string; tenant?: string; user?: string; … }` | optional | Source badge labels by resolution layer |

### Nested Shape: `PlatformTranslationData.settings[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | optional | Translated settings manifest title |
| **description** | `string` | optional | Translated settings manifest description |
| **groups** | `Record<string, { title?: string; description?: string }>` | optional | Group translations keyed by group key |
| **keys** | `Record<string, { label?: string; help?: string; placeholder?: string; options?: Record<string, string>; … }>` | optional | Per-setting field translations keyed by setting key |
| **actions** | `Record<string, { label?: string; confirmText?: string; successMessage?: string }>` | optional | Action button translations keyed by action id |
| **banners** | `Record<string, { title?: string; text?: string }>` | optional | Info banner translations keyed by the info_banner specifier id |


---

## ServedTranslationData

Served translation data — the platform groups the browser reads, without the server-resolved `metadataForms`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **objects** | `Record<string, { label?: string; pluralLabel?: string; description?: string; fields?: Record<string, object>; … }>` | optional | Object translations keyed by object name |
| **picklists** | `Record<string, { label?: string; description?: string; options: Record<string, string> }>` | optional | Picklist translations keyed by picklist name |
| **apps** | `Record<string, { label?: string; description?: string; navigation?: Record<string, object> }>` | optional | App translations keyed by app name |
| **messages** | `Record<string, string>` | optional | UI message translations keyed by message ID |
| **globalActions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Global action translations keyed by action name |
| **dashboards** | `Record<string, { label?: string; description?: string; actions?: Record<string, object>; widgets?: Record<string, object>; … }>` | optional | Dashboard translations keyed by dashboard name |
| **datasets** | `Record<string, { label?: string; description?: string; dimensions?: Record<string, object>; measures?: Record<string, object> }>` | optional | Analytics dataset translations keyed by dataset name |
| **reports** | `Record<string, { label?: string; description?: string; blocks?: Record<string, object> }>` | optional | Report translations keyed by report name |
| **pages** | `Record<string, { label?: string; description?: string; title?: string; subtitle?: string; … }>` | optional | Page translations keyed by page name |
| **forms** | `Record<string, { label?: string; description?: string; title?: string; submitBehavior?: object; … }>` | optional | Form translations keyed by form name (ADR-0159 D8) |
| **flows** | `Record<string, { label?: string; successMessage?: string; errorMessage?: string; screens?: Record<string, object>; … }>` | optional | Screen-flow translations keyed by flow name |
| **hooks** | `Record<string, { refusals?: Record<string, object>; texts?: Record<string, object> }>` | optional | Hook translations keyed by hook name |
| **positions** | `Record<string, { label?: string; description?: string }>` | optional | Position translations keyed by position name |
| **permissions** | `Record<string, { label?: string; description?: string }>` | optional | Permission-set translations keyed by permission-set name |
| **capabilities** | `Record<string, { label?: string; description?: string }>` | optional | Capability translations keyed by capability name |
| **sharingRules** | `Record<string, { label?: string; description?: string }>` | optional | Sharing-rule translations keyed by rule name |
| **queues** | `Record<string, { label?: string; description?: string }>` | optional | Ownership-queue translations keyed by queue name |
| **knowledgeSources** | `Record<string, { label?: string; description?: string }>` | optional | Knowledge-source translations keyed by source name |
| **books** | `Record<string, { label?: string; description?: string; groups?: Record<string, object> }>` | optional | Doc-book translations keyed by book name |
| **mappings** | `Record<string, { label?: string }>` | optional | Import-mapping translations keyed by mapping name |
| **packages** | `Record<string, { name?: string; description?: string }>` | optional | Package translations keyed by manifest id |
| **settingsCommon** | `{ sourceLabels?: object }` | optional | Cross-namespace Settings UI strings |
| **settings** | `Record<string, { title?: string; description?: string; groups?: Record<string, object>; keys?: Record<string, object>; … }>` | optional | Settings manifest translations keyed by namespace |

### Nested Shape: `ServedTranslationData.objects[string]`

Translation data for a single object

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated singular label |
| **pluralLabel** | `string` | optional | Translated plural label |
| **description** | `string` | optional | Translated object description |
| **fields** | `Record<string, { label?: string; help?: string; placeholder?: string; nullLabel?: string; … }>` | optional | Field-level translations |
| **_views** | `Record<string, { label?: string; description?: string; emptyState?: object; bulkActions?: Record<string, object> }>` | optional | View translations keyed by view name |
| **_actions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Action translations keyed by action name |
| **_sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | Section translations keyed by section name |
| **_tabs** | `Record<string, { label?: string }>` | optional | Filter-preset tab translations keyed by tab name |
| **_relatedLists** | `Record<string, { label?: string }>` | optional | Record-page related list titles keyed by the relatedLists entry list name |
| **_validations** | `Record<string, { message?: string }>` | optional | Custom validation-rule messages keyed by rule name (`ValidationRuleSchema.name`) |
| **_milestones** | `Record<string, Record<string, { summary?: string }>>` | optional | Activity-milestone summary translations keyed by the watched field, then by the value the milestone fires on |

### Nested Shape: `ServedTranslationData.picklists[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated picklist label |
| **description** | `string` | optional | Translated picklist description — what the list enumerates, shown to authors choosing one |
| **options** | `Record<string, string>` | ✅ | Option value to translated label map — inherited by every field that references the picklist |

### Nested Shape: `ServedTranslationData.apps[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated app label |
| **description** | `string` | optional | Translated app description |
| **navigation** | `Record<string, { label?: string; keywords?: string[] }>` | optional | Navigation group translations keyed by group ID |

### Nested Shape: `ServedTranslationData.globalActions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated action label |
| **description** | `string` | optional | Translated action description — the explanatory line under the title in the action's param dialog |
| **confirmText** | `string` | optional | Translated confirmation prompt |
| **successMessage** | `string` | optional | Translated success toast/message |
| **disabledReason** | `string` | optional | Translated reason a greyed action shows (hover title and accessible description) while its `disabled` predicate is TRUE |
| **submitText** | `string` | optional | Translated label of the submit button in the action's param dialog (the action must declare `params`) |
| **cancelText** | `string` | optional | Translated label of the dismiss button on the action's confirm or param dialog (the action must declare `confirmText` or `params`) |
| **outcomeMessages** | `Record<string, string>` | optional | Translated result copy per handler outcome, keyed by the snake_case outcome name the action's `outcomeMessages` declares |
| **notices** | `Record<string, { title?: string; body?: string }>` | optional | Translated notices the action's dialog draws, keyed by the snake_case notice name the action's `notices` declares |
| **params** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Action parameter translations keyed by parameter name |
| **resultDialog** | `{ title?: string; description?: string; acknowledge?: string; fields?: Record<string, string>; … }` | optional | Translations for the action result dialog |
| **preflight** | `{ fields?: Record<string, string>; columns?: Record<string, Record<string, string>> }` | optional | Translations for the action preflight panel |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the action's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the action's `texts` declares |

### Nested Shape: `ServedTranslationData.dashboards[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dashboard title |
| **description** | `string` | optional | Translated dashboard description |
| **actions** | `Record<string, { label?: string }>` | optional | Header action label translations keyed by action url/key |
| **widgets** | `Record<string, { title?: string; description?: string; emptyState?: object }>` | optional | Widget translations keyed by widget id |
| **globalFilters** | `Record<string, { label?: string; options?: Record<string, string> }>` | optional | Global-filter translations keyed by the filter `name` (a filter that authors no `name` is keyed by its `field`) |

### Nested Shape: `ServedTranslationData.datasets[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dataset label |
| **description** | `string` | optional | Translated dataset description |
| **dimensions** | `Record<string, { label?: string; description?: string }>` | optional | Dimension translations keyed by dimension name (`DatasetDimensionSchema.name`) |
| **measures** | `Record<string, { label?: string; description?: string }>` | optional | Measure translations keyed by measure name (`DatasetMeasureSchema.name`) |

### Nested Shape: `ServedTranslationData.reports[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated report label — overlays the report's own `label` |
| **description** | `string` | optional | Translated report description — overlays the report's own `description` |
| **blocks** | `Record<string, { label?: string; description?: string }>` | optional | Joined report block translations keyed by block name |

### Nested Shape: `ServedTranslationData.pages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated page label (nav / breadcrumb) |
| **description** | `string` | optional | Translated page description |
| **title** | `string` | optional | Translated `page:header` title. When omitted the header keeps its authored title; `label` stands in only where the header authors no title or its title restates the page label |
| **subtitle** | `string` | optional | Translated `page:header` subtitle |
| **components** | `Record<string, { title?: string; description?: string; label?: string; placeholder?: string; … }>` | optional | Per-component copy keyed by component id (`PageComponentSchema.id`) |

### Nested Shape: `ServedTranslationData.forms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated form label |
| **description** | `string` | optional | Translated form description |
| **title** | `string` | optional | Translated form heading (overlays the form's `title`) |
| **submitBehavior** | `{ title?: string; message?: string }` | optional | Translated thank-you panel copy — overlays the form's `submitBehavior` `title` / `message` when its `kind` is `'thank-you'` |
| **sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | The form's own section copy keyed by section name; a key absent here reads `objects.OBJECT._sections.SECTION` |

### Nested Shape: `ServedTranslationData.flows[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated flow label |
| **successMessage** | `string` | optional | Translated completion toast — a `{{ }}` template like the flow's own `successMessage`, picked by the engine in the run's locale and rendered in its place over the run's variables; only a flow that authors one is translated |
| **errorMessage** | `string` | optional | Translated failure toast — a `{{ }}` template like the flow's own `errorMessage`, picked by the engine in the run's locale and rendered in its place over the variables at the failure point; only a flow that authors one is translated |
| **screens** | `Record<string, { title?: string; description?: string; fields?: Record<string, object> }>` | optional | Screen translations keyed by screen node id (`FlowNode.id`, the client's `ScreenSpec.nodeId`) |
| **refusals** | `Record<string, { message?: string }>` | optional | Refusal translations keyed by the node id (`FlowNode.id`) of an `end` node declaring `outcome: 'refused'` |
| **approvals** | `Record<string, { label?: string; groups?: Record<string, string> }>` | optional | Approval-step translations keyed by the node id (`FlowNode.id`) of an `approval` node |
| **nodes** | `Record<string, { label?: string }>` | optional | Node-label translations keyed by node id (`FlowNode.id`) — every node other than an untitled `screen` or an `approval` |
| **notices** | `Record<string, { message?: string }>` | optional | Save-notice translations keyed by the node id (`FlowNode.id`) of a `save_notice` node |
| **records** | `Record<string, { fields?: Record<string, string> }>` | optional | Record-write text translations keyed by the node id (`FlowNode.id`) of a `create_record` / `update_record` node |

### Nested Shape: `ServedTranslationData.hooks[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the hook's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the hook's `texts` declares |

### Nested Shape: `ServedTranslationData.positions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated position label — overlays the position's own `label` |
| **description** | `string` | optional | Translated position description — overlays the position's own `description` |

### Nested Shape: `ServedTranslationData.permissions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated permission-set label — overlays the set's own `label` |
| **description** | `string` | optional | Translated permission-set description — overlays the set's own `description` |

### Nested Shape: `ServedTranslationData.capabilities[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated capability label — overlays the capability's own `label` |
| **description** | `string` | optional | Translated capability description — overlays the capability's own `description` |

### Nested Shape: `ServedTranslationData.sharingRules[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated sharing-rule label — overlays the rule's own `label` |
| **description** | `string` | optional | Translated sharing-rule description — overlays the rule's own `description` |

### Nested Shape: `ServedTranslationData.queues[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated queue label — overlays the queue's own `label` |
| **description** | `string` | optional | Translated queue description — overlays the queue's own `description` |

### Nested Shape: `ServedTranslationData.knowledgeSources[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated knowledge-source label — overlays the source's own `label` |
| **description** | `string` | optional | Translated knowledge-source description — overlays the source's own `description` |

### Nested Shape: `ServedTranslationData.books[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated book title — overlays the book's own `label` |
| **description** | `string` | optional | Translated book description — overlays the book's own `description` |
| **groups** | `Record<string, { label: string }>` | optional | Group (section) translations keyed by the group `key` |

### Nested Shape: `ServedTranslationData.mappings[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated import mapping label — overlays the mapping's own `label` |

### Nested Shape: `ServedTranslationData.packages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | optional | Translated package display name — overlays the manifest's own `name` |
| **description** | `string` | optional | Translated package description — overlays the manifest's own `description` |

### Nested Shape: `ServedTranslationData.settingsCommon`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceLabels** | `{ env?: string; global?: string; tenant?: string; user?: string; … }` | optional | Source badge labels by resolution layer |

### Nested Shape: `ServedTranslationData.settings[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | optional | Translated settings manifest title |
| **description** | `string` | optional | Translated settings manifest description |
| **groups** | `Record<string, { title?: string; description?: string }>` | optional | Group translations keyed by group key |
| **keys** | `Record<string, { label?: string; help?: string; placeholder?: string; options?: Record<string, string>; … }>` | optional | Per-setting field translations keyed by setting key |
| **actions** | `Record<string, { label?: string; confirmText?: string; successMessage?: string }>` | optional | Action button translations keyed by action id |
| **banners** | `Record<string, { title?: string; text?: string }>` | optional | Info banner translations keyed by the info_banner specifier id |


---

## TranslationBundle

Map of locale codes to per-app translation data

**Type:** `Record<string, { objects?: Record<string, object>; picklists?: Record<string, object>; apps?: Record<string, object>; messages?: Record<string, string>; … }>`


---

## TranslationConfig

Internationalization configuration

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **defaultLocale** | `string` | ✅ | Default locale (e.g., "en") |
| **supportedLocales** | `string[]` | ✅ | Supported BCP-47 locale codes |
| **fallbackLocale** | `string` | optional | Fallback locale code |
| **sourceLocale** | `string` | optional | Language the inline metadata text (a plain-string label) is written in, when it differs from defaultLocale (e.g. "en" for an English-authored app whose users default to "zh-CN"). Absent, it is defaultLocale. Read by os lint, os i18n check and os i18n extract as the source language; their --default-locale flag overrides it. The serving layer reads it as the authored label's language too: a request in this locale is answered from the inline text. |


---

## TranslationCoverageResult

Aggregated translation coverage result

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **locale** | `string` | ✅ | BCP-47 locale code |
| **objectName** | `string` | optional | Object name scope (omit for full bundle) |
| **totalKeys** | `integer` | ✅ | Total translatable keys from metadata |
| **translatedKeys** | `integer` | ✅ | Number of translated keys |
| **missingKeys** | `integer` | ✅ | Number of missing translations |
| **redundantKeys** | `integer` | ✅ | Number of redundant translations |
| **staleKeys** | `integer` | ✅ | Number of stale translations |
| **coveragePercent** | `number` | ✅ | Translation coverage percentage |
| **items** | `{ key: string; status: Enum<'missing' \| 'redundant' \| 'stale'>; objectName?: string; locale: string; … }[]` | ✅ | Detailed diff items |
| **breakdown** | `{ group: string; totalKeys: integer; translatedKeys: integer; coveragePercent: number }[]` | optional | Per-group coverage breakdown |

### Nested Shape: `TranslationCoverageResult.items[number]`

A single translation diff item

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **key** | `string` | ✅ | Dot-path translation key |
| **status** | `Enum<'missing' \| 'redundant' \| 'stale'>` | ✅ | Diff status of this translation key |
| **objectName** | `string` | optional | Associated object name (snake_case) |
| **locale** | `string` | ✅ | BCP-47 locale code |
| **sourceHash** | `string` | optional | Hash of source metadata for precise stale detection |
| **aiSuggested** | `string` | optional | AI-suggested translation for this key |
| **aiConfidence** | `number` | optional | AI suggestion confidence score (0–1) |

### Nested Shape: `TranslationCoverageResult.breakdown[number]`

Coverage breakdown for a single translation group

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **group** | `string` | ✅ | Translation group category |
| **totalKeys** | `integer` | ✅ | Total keys in this group |
| **translatedKeys** | `integer` | ✅ | Translated keys in this group |
| **coveragePercent** | `number` | ✅ | Coverage percentage for this group |


---

## TranslationData

Per-app translation data for objects, apps, and UI messages

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **objects** | `Record<string, { label?: string; pluralLabel?: string; description?: string; fields?: Record<string, object>; … }>` | optional | Object translations keyed by object name |
| **picklists** | `Record<string, { label?: string; description?: string; options: Record<string, string> }>` | optional | Picklist translations keyed by picklist name |
| **apps** | `Record<string, { label?: string; description?: string; navigation?: Record<string, object> }>` | optional | App translations keyed by app name |
| **messages** | `Record<string, string>` | optional | UI message translations keyed by message ID |
| **globalActions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Global action translations keyed by action name |
| **dashboards** | `Record<string, { label?: string; description?: string; actions?: Record<string, object>; widgets?: Record<string, object>; … }>` | optional | Dashboard translations keyed by dashboard name |
| **datasets** | `Record<string, { label?: string; description?: string; dimensions?: Record<string, object>; measures?: Record<string, object> }>` | optional | Analytics dataset translations keyed by dataset name |
| **reports** | `Record<string, { label?: string; description?: string; blocks?: Record<string, object> }>` | optional | Report translations keyed by report name |
| **pages** | `Record<string, { label?: string; description?: string; title?: string; subtitle?: string; … }>` | optional | Page translations keyed by page name |
| **forms** | `Record<string, { label?: string; description?: string; title?: string; submitBehavior?: object; … }>` | optional | Form translations keyed by form name (ADR-0159 D8) |
| **flows** | `Record<string, { label?: string; successMessage?: string; errorMessage?: string; screens?: Record<string, object>; … }>` | optional | Screen-flow translations keyed by flow name |
| **hooks** | `Record<string, { refusals?: Record<string, object>; texts?: Record<string, object> }>` | optional | Hook translations keyed by hook name |
| **positions** | `Record<string, { label?: string; description?: string }>` | optional | Position translations keyed by position name |
| **permissions** | `Record<string, { label?: string; description?: string }>` | optional | Permission-set translations keyed by permission-set name |
| **capabilities** | `Record<string, { label?: string; description?: string }>` | optional | Capability translations keyed by capability name |
| **sharingRules** | `Record<string, { label?: string; description?: string }>` | optional | Sharing-rule translations keyed by rule name |
| **queues** | `Record<string, { label?: string; description?: string }>` | optional | Ownership-queue translations keyed by queue name |
| **knowledgeSources** | `Record<string, { label?: string; description?: string }>` | optional | Knowledge-source translations keyed by source name |
| **books** | `Record<string, { label?: string; description?: string; groups?: Record<string, object> }>` | optional | Doc-book translations keyed by book name |
| **mappings** | `Record<string, { label?: string }>` | optional | Import-mapping translations keyed by mapping name |
| **packages** | `Record<string, { name?: string; description?: string }>` | optional | Package translations keyed by manifest id |
| **metadataForms** | `Record<string, { label?: string; description?: string; sections?: Record<string, object>; fields?: Record<string, object> }>` | optional | Translations for metadata-type configuration forms keyed by metadata type |
| **settingsCommon** | `{ sourceLabels?: object }` | optional | Cross-namespace Settings UI strings |

### Nested Shape: `TranslationData.objects[string]`

Translation data for a single object

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated singular label |
| **pluralLabel** | `string` | optional | Translated plural label |
| **description** | `string` | optional | Translated object description |
| **fields** | `Record<string, { label?: string; help?: string; placeholder?: string; nullLabel?: string; … }>` | optional | Field-level translations |
| **_views** | `Record<string, { label?: string; description?: string; emptyState?: object; bulkActions?: Record<string, object> }>` | optional | View translations keyed by view name |
| **_actions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Action translations keyed by action name |
| **_sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | Section translations keyed by section name |
| **_tabs** | `Record<string, { label?: string }>` | optional | Filter-preset tab translations keyed by tab name |
| **_relatedLists** | `Record<string, { label?: string }>` | optional | Record-page related list titles keyed by the relatedLists entry list name |
| **_validations** | `Record<string, { message?: string }>` | optional | Custom validation-rule messages keyed by rule name (`ValidationRuleSchema.name`) |
| **_milestones** | `Record<string, Record<string, { summary?: string }>>` | optional | Activity-milestone summary translations keyed by the watched field, then by the value the milestone fires on |

### Nested Shape: `TranslationData.picklists[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated picklist label |
| **description** | `string` | optional | Translated picklist description — what the list enumerates, shown to authors choosing one |
| **options** | `Record<string, string>` | ✅ | Option value to translated label map — inherited by every field that references the picklist |

### Nested Shape: `TranslationData.apps[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated app label |
| **description** | `string` | optional | Translated app description |
| **navigation** | `Record<string, { label?: string; keywords?: string[] }>` | optional | Navigation group translations keyed by group ID |

### Nested Shape: `TranslationData.globalActions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated action label |
| **description** | `string` | optional | Translated action description — the explanatory line under the title in the action's param dialog |
| **confirmText** | `string` | optional | Translated confirmation prompt |
| **successMessage** | `string` | optional | Translated success toast/message |
| **disabledReason** | `string` | optional | Translated reason a greyed action shows (hover title and accessible description) while its `disabled` predicate is TRUE |
| **submitText** | `string` | optional | Translated label of the submit button in the action's param dialog (the action must declare `params`) |
| **cancelText** | `string` | optional | Translated label of the dismiss button on the action's confirm or param dialog (the action must declare `confirmText` or `params`) |
| **outcomeMessages** | `Record<string, string>` | optional | Translated result copy per handler outcome, keyed by the snake_case outcome name the action's `outcomeMessages` declares |
| **notices** | `Record<string, { title?: string; body?: string }>` | optional | Translated notices the action's dialog draws, keyed by the snake_case notice name the action's `notices` declares |
| **params** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Action parameter translations keyed by parameter name |
| **resultDialog** | `{ title?: string; description?: string; acknowledge?: string; fields?: Record<string, string>; … }` | optional | Translations for the action result dialog |
| **preflight** | `{ fields?: Record<string, string>; columns?: Record<string, Record<string, string>> }` | optional | Translations for the action preflight panel |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the action's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the action's `texts` declares |

### Nested Shape: `TranslationData.dashboards[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dashboard title |
| **description** | `string` | optional | Translated dashboard description |
| **actions** | `Record<string, { label?: string }>` | optional | Header action label translations keyed by action url/key |
| **widgets** | `Record<string, { title?: string; description?: string; emptyState?: object }>` | optional | Widget translations keyed by widget id |
| **globalFilters** | `Record<string, { label?: string; options?: Record<string, string> }>` | optional | Global-filter translations keyed by the filter `name` (a filter that authors no `name` is keyed by its `field`) |

### Nested Shape: `TranslationData.datasets[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dataset label |
| **description** | `string` | optional | Translated dataset description |
| **dimensions** | `Record<string, { label?: string; description?: string }>` | optional | Dimension translations keyed by dimension name (`DatasetDimensionSchema.name`) |
| **measures** | `Record<string, { label?: string; description?: string }>` | optional | Measure translations keyed by measure name (`DatasetMeasureSchema.name`) |

### Nested Shape: `TranslationData.reports[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated report label — overlays the report's own `label` |
| **description** | `string` | optional | Translated report description — overlays the report's own `description` |
| **blocks** | `Record<string, { label?: string; description?: string }>` | optional | Joined report block translations keyed by block name |

### Nested Shape: `TranslationData.pages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated page label (nav / breadcrumb) |
| **description** | `string` | optional | Translated page description |
| **title** | `string` | optional | Translated `page:header` title. When omitted the header keeps its authored title; `label` stands in only where the header authors no title or its title restates the page label |
| **subtitle** | `string` | optional | Translated `page:header` subtitle |
| **components** | `Record<string, { title?: string; description?: string; label?: string; placeholder?: string; … }>` | optional | Per-component copy keyed by component id (`PageComponentSchema.id`) |

### Nested Shape: `TranslationData.forms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated form label |
| **description** | `string` | optional | Translated form description |
| **title** | `string` | optional | Translated form heading (overlays the form's `title`) |
| **submitBehavior** | `{ title?: string; message?: string }` | optional | Translated thank-you panel copy — overlays the form's `submitBehavior` `title` / `message` when its `kind` is `'thank-you'` |
| **sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | The form's own section copy keyed by section name; a key absent here reads `objects.OBJECT._sections.SECTION` |

### Nested Shape: `TranslationData.flows[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated flow label |
| **successMessage** | `string` | optional | Translated completion toast — a `{{ }}` template like the flow's own `successMessage`, picked by the engine in the run's locale and rendered in its place over the run's variables; only a flow that authors one is translated |
| **errorMessage** | `string` | optional | Translated failure toast — a `{{ }}` template like the flow's own `errorMessage`, picked by the engine in the run's locale and rendered in its place over the variables at the failure point; only a flow that authors one is translated |
| **screens** | `Record<string, { title?: string; description?: string; fields?: Record<string, object> }>` | optional | Screen translations keyed by screen node id (`FlowNode.id`, the client's `ScreenSpec.nodeId`) |
| **refusals** | `Record<string, { message?: string }>` | optional | Refusal translations keyed by the node id (`FlowNode.id`) of an `end` node declaring `outcome: 'refused'` |
| **approvals** | `Record<string, { label?: string; groups?: Record<string, string> }>` | optional | Approval-step translations keyed by the node id (`FlowNode.id`) of an `approval` node |
| **nodes** | `Record<string, { label?: string }>` | optional | Node-label translations keyed by node id (`FlowNode.id`) — every node other than an untitled `screen` or an `approval` |
| **notices** | `Record<string, { message?: string }>` | optional | Save-notice translations keyed by the node id (`FlowNode.id`) of a `save_notice` node |
| **records** | `Record<string, { fields?: Record<string, string> }>` | optional | Record-write text translations keyed by the node id (`FlowNode.id`) of a `create_record` / `update_record` node |

### Nested Shape: `TranslationData.hooks[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the hook's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the hook's `texts` declares |

### Nested Shape: `TranslationData.positions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated position label — overlays the position's own `label` |
| **description** | `string` | optional | Translated position description — overlays the position's own `description` |

### Nested Shape: `TranslationData.permissions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated permission-set label — overlays the set's own `label` |
| **description** | `string` | optional | Translated permission-set description — overlays the set's own `description` |

### Nested Shape: `TranslationData.capabilities[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated capability label — overlays the capability's own `label` |
| **description** | `string` | optional | Translated capability description — overlays the capability's own `description` |

### Nested Shape: `TranslationData.sharingRules[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated sharing-rule label — overlays the rule's own `label` |
| **description** | `string` | optional | Translated sharing-rule description — overlays the rule's own `description` |

### Nested Shape: `TranslationData.queues[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated queue label — overlays the queue's own `label` |
| **description** | `string` | optional | Translated queue description — overlays the queue's own `description` |

### Nested Shape: `TranslationData.knowledgeSources[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated knowledge-source label — overlays the source's own `label` |
| **description** | `string` | optional | Translated knowledge-source description — overlays the source's own `description` |

### Nested Shape: `TranslationData.books[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated book title — overlays the book's own `label` |
| **description** | `string` | optional | Translated book description — overlays the book's own `description` |
| **groups** | `Record<string, { label: string }>` | optional | Group (section) translations keyed by the group `key` |

### Nested Shape: `TranslationData.mappings[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated import mapping label — overlays the mapping's own `label` |

### Nested Shape: `TranslationData.packages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | optional | Translated package display name — overlays the manifest's own `name` |
| **description** | `string` | optional | Translated package description — overlays the manifest's own `description` |

### Nested Shape: `TranslationData.metadataForms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated metadata-type display label (overrides registry label) |
| **description** | `string` | optional | Translated metadata-type description |
| **sections** | `Record<string, { label?: string; description?: string }>` | optional | Section translations keyed by section.name |
| **fields** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Field translations keyed by field path (dot-notation for nested fields) |

### Nested Shape: `TranslationData.settingsCommon`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceLabels** | `{ env?: string; global?: string; tenant?: string; user?: string; … }` | optional | Source badge labels by resolution layer |


---

## TranslationDiffItem

A single translation diff item

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **key** | `string` | ✅ | Dot-path translation key |
| **status** | `Enum<'missing' \| 'redundant' \| 'stale'>` | ✅ | Diff status of this translation key |
| **objectName** | `string` | optional | Associated object name (snake_case) |
| **locale** | `string` | ✅ | BCP-47 locale code |
| **sourceHash** | `string` | optional | Hash of source metadata for precise stale detection |
| **aiSuggested** | `string` | optional | AI-suggested translation for this key |
| **aiConfidence** | `number` | optional | AI suggestion confidence score (0–1) |


---

## TranslationDiffStatus

Translation diff status: missing from bundle, redundant (no matching metadata), or stale (metadata changed)

### Allowed Values

* `missing`
* `redundant`
* `stale`


---

## TranslationItem

One locale of translations — the `translation` metadata type

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **objects** | `Record<string, { label?: string; pluralLabel?: string; description?: string; fields?: Record<string, object>; … }>` | optional | Object translations keyed by object name |
| **picklists** | `Record<string, { label?: string; description?: string; options: Record<string, string> }>` | optional | Picklist translations keyed by picklist name |
| **apps** | `Record<string, { label?: string; description?: string; navigation?: Record<string, object> }>` | optional | App translations keyed by app name |
| **messages** | `Record<string, string>` | optional | UI message translations keyed by message ID |
| **globalActions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Global action translations keyed by action name |
| **dashboards** | `Record<string, { label?: string; description?: string; actions?: Record<string, object>; widgets?: Record<string, object>; … }>` | optional | Dashboard translations keyed by dashboard name |
| **datasets** | `Record<string, { label?: string; description?: string; dimensions?: Record<string, object>; measures?: Record<string, object> }>` | optional | Analytics dataset translations keyed by dataset name |
| **reports** | `Record<string, { label?: string; description?: string; blocks?: Record<string, object> }>` | optional | Report translations keyed by report name |
| **pages** | `Record<string, { label?: string; description?: string; title?: string; subtitle?: string; … }>` | optional | Page translations keyed by page name |
| **forms** | `Record<string, { label?: string; description?: string; title?: string; submitBehavior?: object; … }>` | optional | Form translations keyed by form name (ADR-0159 D8) |
| **flows** | `Record<string, { label?: string; successMessage?: string; errorMessage?: string; screens?: Record<string, object>; … }>` | optional | Screen-flow translations keyed by flow name |
| **hooks** | `Record<string, { refusals?: Record<string, object>; texts?: Record<string, object> }>` | optional | Hook translations keyed by hook name |
| **positions** | `Record<string, { label?: string; description?: string }>` | optional | Position translations keyed by position name |
| **permissions** | `Record<string, { label?: string; description?: string }>` | optional | Permission-set translations keyed by permission-set name |
| **capabilities** | `Record<string, { label?: string; description?: string }>` | optional | Capability translations keyed by capability name |
| **sharingRules** | `Record<string, { label?: string; description?: string }>` | optional | Sharing-rule translations keyed by rule name |
| **queues** | `Record<string, { label?: string; description?: string }>` | optional | Ownership-queue translations keyed by queue name |
| **knowledgeSources** | `Record<string, { label?: string; description?: string }>` | optional | Knowledge-source translations keyed by source name |
| **books** | `Record<string, { label?: string; description?: string; groups?: Record<string, object> }>` | optional | Doc-book translations keyed by book name |
| **mappings** | `Record<string, { label?: string }>` | optional | Import-mapping translations keyed by mapping name |
| **packages** | `Record<string, { name?: string; description?: string }>` | optional | Package translations keyed by manifest id |
| **metadataForms** | `Record<string, { label?: string; description?: string; sections?: Record<string, object>; fields?: Record<string, object> }>` | optional | Translations for metadata-type configuration forms keyed by metadata type |
| **settingsCommon** | `{ sourceLabels?: object }` | optional | Cross-namespace Settings UI strings |
| **locale** | `string` | ✅ | BCP-47 locale this item translates (e.g. "zh-CN") |
| **name** | `string` | optional | Item name — snake_case like every metadata item (e.g. `zh_cn`); the BCP-47 tag goes in `locale` |
| **label** | `string` | optional | Human-readable label shown in metadata lists |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |
| **overrides** | `{ package: string; basedOn: string }` | optional | Override declaration (ADR-0146 D2): `{ package, basedOn }` — this item of "`<base>`.custom" replaces the base package's same-named item whole. `basedOn` is recorded and never gates; a base's upgrade plan reads it only as advice. |

### Nested Shape: `TranslationItem.objects[string]`

Translation data for a single object

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated singular label |
| **pluralLabel** | `string` | optional | Translated plural label |
| **description** | `string` | optional | Translated object description |
| **fields** | `Record<string, { label?: string; help?: string; placeholder?: string; nullLabel?: string; … }>` | optional | Field-level translations |
| **_views** | `Record<string, { label?: string; description?: string; emptyState?: object; bulkActions?: Record<string, object> }>` | optional | View translations keyed by view name |
| **_actions** | `Record<string, { label?: string; description?: string; confirmText?: string; successMessage?: string; … }>` | optional | Action translations keyed by action name |
| **_sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | Section translations keyed by section name |
| **_tabs** | `Record<string, { label?: string }>` | optional | Filter-preset tab translations keyed by tab name |
| **_relatedLists** | `Record<string, { label?: string }>` | optional | Record-page related list titles keyed by the relatedLists entry list name |
| **_validations** | `Record<string, { message?: string }>` | optional | Custom validation-rule messages keyed by rule name (`ValidationRuleSchema.name`) |
| **_milestones** | `Record<string, Record<string, { summary?: string }>>` | optional | Activity-milestone summary translations keyed by the watched field, then by the value the milestone fires on |

### Nested Shape: `TranslationItem.picklists[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated picklist label |
| **description** | `string` | optional | Translated picklist description — what the list enumerates, shown to authors choosing one |
| **options** | `Record<string, string>` | ✅ | Option value to translated label map — inherited by every field that references the picklist |

### Nested Shape: `TranslationItem.apps[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated app label |
| **description** | `string` | optional | Translated app description |
| **navigation** | `Record<string, { label?: string; keywords?: string[] }>` | optional | Navigation group translations keyed by group ID |

### Nested Shape: `TranslationItem.globalActions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated action label |
| **description** | `string` | optional | Translated action description — the explanatory line under the title in the action's param dialog |
| **confirmText** | `string` | optional | Translated confirmation prompt |
| **successMessage** | `string` | optional | Translated success toast/message |
| **disabledReason** | `string` | optional | Translated reason a greyed action shows (hover title and accessible description) while its `disabled` predicate is TRUE |
| **submitText** | `string` | optional | Translated label of the submit button in the action's param dialog (the action must declare `params`) |
| **cancelText** | `string` | optional | Translated label of the dismiss button on the action's confirm or param dialog (the action must declare `confirmText` or `params`) |
| **outcomeMessages** | `Record<string, string>` | optional | Translated result copy per handler outcome, keyed by the snake_case outcome name the action's `outcomeMessages` declares |
| **notices** | `Record<string, { title?: string; body?: string }>` | optional | Translated notices the action's dialog draws, keyed by the snake_case notice name the action's `notices` declares |
| **params** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Action parameter translations keyed by parameter name |
| **resultDialog** | `{ title?: string; description?: string; acknowledge?: string; fields?: Record<string, string>; … }` | optional | Translations for the action result dialog |
| **preflight** | `{ fields?: Record<string, string>; columns?: Record<string, Record<string, string>> }` | optional | Translations for the action preflight panel |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the action's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the action's `texts` declares |

### Nested Shape: `TranslationItem.dashboards[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dashboard title |
| **description** | `string` | optional | Translated dashboard description |
| **actions** | `Record<string, { label?: string }>` | optional | Header action label translations keyed by action url/key |
| **widgets** | `Record<string, { title?: string; description?: string; emptyState?: object }>` | optional | Widget translations keyed by widget id |
| **globalFilters** | `Record<string, { label?: string; options?: Record<string, string> }>` | optional | Global-filter translations keyed by the filter `name` (a filter that authors no `name` is keyed by its `field`) |

### Nested Shape: `TranslationItem.datasets[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated dataset label |
| **description** | `string` | optional | Translated dataset description |
| **dimensions** | `Record<string, { label?: string; description?: string }>` | optional | Dimension translations keyed by dimension name (`DatasetDimensionSchema.name`) |
| **measures** | `Record<string, { label?: string; description?: string }>` | optional | Measure translations keyed by measure name (`DatasetMeasureSchema.name`) |

### Nested Shape: `TranslationItem.reports[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated report label — overlays the report's own `label` |
| **description** | `string` | optional | Translated report description — overlays the report's own `description` |
| **blocks** | `Record<string, { label?: string; description?: string }>` | optional | Joined report block translations keyed by block name |

### Nested Shape: `TranslationItem.pages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated page label (nav / breadcrumb) |
| **description** | `string` | optional | Translated page description |
| **title** | `string` | optional | Translated `page:header` title. When omitted the header keeps its authored title; `label` stands in only where the header authors no title or its title restates the page label |
| **subtitle** | `string` | optional | Translated `page:header` subtitle |
| **components** | `Record<string, { title?: string; description?: string; label?: string; placeholder?: string; … }>` | optional | Per-component copy keyed by component id (`PageComponentSchema.id`) |

### Nested Shape: `TranslationItem.forms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated form label |
| **description** | `string` | optional | Translated form description |
| **title** | `string` | optional | Translated form heading (overlays the form's `title`) |
| **submitBehavior** | `{ title?: string; message?: string }` | optional | Translated thank-you panel copy — overlays the form's `submitBehavior` `title` / `message` when its `kind` is `'thank-you'` |
| **sections** | `Record<string, { label?: string; description?: string; fields?: Record<string, object> }>` | optional | The form's own section copy keyed by section name; a key absent here reads `objects.OBJECT._sections.SECTION` |

### Nested Shape: `TranslationItem.flows[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated flow label |
| **successMessage** | `string` | optional | Translated completion toast — a `{{ }}` template like the flow's own `successMessage`, picked by the engine in the run's locale and rendered in its place over the run's variables; only a flow that authors one is translated |
| **errorMessage** | `string` | optional | Translated failure toast — a `{{ }}` template like the flow's own `errorMessage`, picked by the engine in the run's locale and rendered in its place over the variables at the failure point; only a flow that authors one is translated |
| **screens** | `Record<string, { title?: string; description?: string; fields?: Record<string, object> }>` | optional | Screen translations keyed by screen node id (`FlowNode.id`, the client's `ScreenSpec.nodeId`) |
| **refusals** | `Record<string, { message?: string }>` | optional | Refusal translations keyed by the node id (`FlowNode.id`) of an `end` node declaring `outcome: 'refused'` |
| **approvals** | `Record<string, { label?: string; groups?: Record<string, string> }>` | optional | Approval-step translations keyed by the node id (`FlowNode.id`) of an `approval` node |
| **nodes** | `Record<string, { label?: string }>` | optional | Node-label translations keyed by node id (`FlowNode.id`) — every node other than an untitled `screen` or an `approval` |
| **notices** | `Record<string, { message?: string }>` | optional | Save-notice translations keyed by the node id (`FlowNode.id`) of a `save_notice` node |
| **records** | `Record<string, { fields?: Record<string, string> }>` | optional | Record-write text translations keyed by the node id (`FlowNode.id`) of a `create_record` / `update_record` node |

### Nested Shape: `TranslationItem.hooks[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **refusals** | `Record<string, { message?: string; reasons?: Record<string, object> }>` | optional | Refusal translations keyed by the code the hook's `refusals` declares |
| **texts** | `Record<string, { message?: string }>` | optional | Text translations keyed by the key the hook's `texts` declares |

### Nested Shape: `TranslationItem.positions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated position label — overlays the position's own `label` |
| **description** | `string` | optional | Translated position description — overlays the position's own `description` |

### Nested Shape: `TranslationItem.permissions[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated permission-set label — overlays the set's own `label` |
| **description** | `string` | optional | Translated permission-set description — overlays the set's own `description` |

### Nested Shape: `TranslationItem.capabilities[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated capability label — overlays the capability's own `label` |
| **description** | `string` | optional | Translated capability description — overlays the capability's own `description` |

### Nested Shape: `TranslationItem.sharingRules[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated sharing-rule label — overlays the rule's own `label` |
| **description** | `string` | optional | Translated sharing-rule description — overlays the rule's own `description` |

### Nested Shape: `TranslationItem.queues[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated queue label — overlays the queue's own `label` |
| **description** | `string` | optional | Translated queue description — overlays the queue's own `description` |

### Nested Shape: `TranslationItem.knowledgeSources[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated knowledge-source label — overlays the source's own `label` |
| **description** | `string` | optional | Translated knowledge-source description — overlays the source's own `description` |

### Nested Shape: `TranslationItem.books[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated book title — overlays the book's own `label` |
| **description** | `string` | optional | Translated book description — overlays the book's own `description` |
| **groups** | `Record<string, { label: string }>` | optional | Group (section) translations keyed by the group `key` |

### Nested Shape: `TranslationItem.mappings[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated import mapping label — overlays the mapping's own `label` |

### Nested Shape: `TranslationItem.packages[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | optional | Translated package display name — overlays the manifest's own `name` |
| **description** | `string` | optional | Translated package description — overlays the manifest's own `description` |

### Nested Shape: `TranslationItem.metadataForms[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | optional | Translated metadata-type display label (overrides registry label) |
| **description** | `string` | optional | Translated metadata-type description |
| **sections** | `Record<string, { label?: string; description?: string }>` | optional | Section translations keyed by section.name |
| **fields** | `Record<string, { label?: string; helpText?: string; placeholder?: string; options?: Record<string, string> }>` | optional | Field translations keyed by field path (dot-notation for nested fields) |

### Nested Shape: `TranslationItem.settingsCommon`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceLabels** | `{ env?: string; global?: string; tenant?: string; user?: string; … }` | optional | Source badge labels by resolution layer |

### Nested Shape: `TranslationItem.overrides`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | ✅ | The base package id whose same-named item this item replaces whole (e.g. "com.acme.crm"). Only an item of the base's paired "`<base>`.custom" package declares an override. |
| **basedOn** | `string` | ✅ | Recorded, never a gate: the base package's `manifest.version` this override was taken from (e.g. "3.2.0"), not a history version of the item. Nothing is refused, merged or rebased on it; it tells a person re-basing the override where it started. One reader, as advice: a base's upgrade plan lists an override whose `basedOn` is not the installed base version as stale, beside each override whose base item the upgrade changes (ADR-0146 D2, as amended). |


---

