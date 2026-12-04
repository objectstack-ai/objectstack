// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time only config for `os i18n extract` (ADR-0029 D8). Not deployed.
 * The plugin owns the i18n extraction for the objects it owns; the
 * `translations` baseline is this plugin's OWN generated bundles so re-running
 * `--merge` preserves every hand-translated string. (Initial zh-CN/ja-JP/es-ES
 * strings were seeded from @objectstack/platform-objects.)
 *
 *   os i18n extract packages/plugins/plugin-approvals/scripts/i18n-extract.config.ts \
 *     --locales=zh-CN,ja-JP,es-ES,zh-Hant,ar,fr,pt-BR,ru,de,ko --fill=default --objects-only --no-metadata-forms \
 *     --source-hashes \
 *     --out=packages/plugins/plugin-approvals/src/translations
 *
 * The `source-hashes` flag on the command above also emits
 * `<locale>.source-hashes.generated.ts` — the provenance companion from
 * maintainer ruling #12069 Option A (#11671), rolled out to every bundle set by
 * #12559. Without it every generated leaf here is LEGACY-TRUSTED: a leaf filled
 * from the source and then left behind when the source was revised is
 * indistinguishable BY VALUE from a real translation, so it publishes a
 * superseded draft under a green `check:i18n` forever, and
 * `check:i18n-stale-fill` cannot see it either unless two locales happen to
 * hold the same stale bytes.
 *
 * A record is written only for a leaf that IS currently a byte copy of the
 * CURRENT source, so the companion arrives 0-stale by construction and only
 * ever reports drift accruing afterwards. Records count the leaves currently
 * RECORDABLE, never the leaves covered — a table with few entries, or with none
 * at all where a locale is fully translated, is the instrument armed, and an
 * entry appears by itself on the first extract after a leaf becomes a fill.
 *
 * The flag is named in prose WITHOUT its leading dashes on purpose:
 * `flagsFromDocstring` (scripts/i18n-bundle-surface.mjs) harvests every
 * recognised flag spelling out of this whole comment, so a second spelling
 * would keep the opt-in switched on after someone deleted it from the command
 * block — the one place that decides.
 *
 * `--no-metadata-forms` because the Studio metadata-form baseline is owned by
 * `@objectstack/platform-objects` — this plugin translates only the objects it
 * owns, so it must not commit a second copy. Add `--check` to run the same
 * command as a drift gate.
 *
 * `pages` declares the record page this plugin ships
 * (`sys_approval_request_detail`). The command above writes the objects
 * sub-tree only, so the page's one bundle key — its page-level `label` — is
 * HAND-AUTHORED in `src/translations/pages.ts`, the way
 * `@objectstack/platform-objects` carries its own record pages' labels, and
 * that section rides in the `translations` baseline below. Declaring the page
 * here is what puts its label in the coverage ratchet's population, counted
 * against that section: a page left out of this config is a label no gate
 * looks at.
 */

import { defineStack, type ObjectStackDefinition } from '@objectstack/spec';
import { SysApprovalRequest } from '../src/sys-approval-request.object.js';
import { SysApprovalAction } from '../src/sys-approval-action.object.js';
import { SysApprovalDelegation } from '../src/sys-approval-delegation.object.js';
import { SysApprovalApprover } from '../src/sys-approval-approver.object.js';
import { SysApprovalToken } from '../src/sys-approval-token.object.js';
import { SysApprovalRequestDetailPage } from '../src/sys-approval-request.page.js';
import { enObjects } from '../src/translations/en.objects.generated.js';
import { zhCNObjects } from '../src/translations/zh-CN.objects.generated.js';
import { jaJPObjects } from '../src/translations/ja-JP.objects.generated.js';
import { esESObjects } from '../src/translations/es-ES.objects.generated.js';
import { zhHantObjects } from '../src/translations/zh-Hant.objects.generated.js';
import { arObjects } from '../src/translations/ar.objects.generated.js';
import { frObjects } from '../src/translations/fr.objects.generated.js';
import { ptBRObjects } from '../src/translations/pt-BR.objects.generated.js';
import { ruObjects } from '../src/translations/ru.objects.generated.js';
import { deObjects } from '../src/translations/de.objects.generated.js';
import { koObjects } from '../src/translations/ko.objects.generated.js';
import { approvalsPageTranslations } from '../src/translations/pages.js';

/**
 * The annotation is load-bearing, not decoration (#10868). `defineStack`
 * already RETURNS `ObjectStackDefinition`, but that type is
 * `z.input<typeof ObjectStackDefinitionSchema>` — a generic instantiation the
 * declaration emitter does not preserve as an alias, so an un-annotated
 * `export default` is emitted as the STRUCTURAL expansion instead. That
 * expansion mentions `FormFieldInput` / `NavigationItemInput` /
 * `StateNodeConfig`, which the root `@objectstack/spec` entry does not
 * re-export, so tsc falls back to naming them through the file that physically
 * declares them — a hash-named internal dist chunk it cannot address through
 * the package's `exports` map (TS2883, "likely not portable"). Naming the
 * public root-entry type here is what the diagnostic asks for and costs no
 * precision: the annotated type is the function's own return type.
 */
const config: ObjectStackDefinition = defineStack({
  // Every object this plugin registers is listed, the two engine-owned index
  // tables included: their rows surface by label in Setup (the audit log names
  // the object a write touched), so a missing entry shows an English label in
  // every other locale.
  objects: [
    SysApprovalRequest,
    SysApprovalAction,
    SysApprovalDelegation,
    SysApprovalApprover,
    SysApprovalToken,
  ] as any,
  pages: [SysApprovalRequestDetailPage],
  translations: [
    { en: { objects: enObjects, pages: approvalsPageTranslations.en } },
    { 'zh-CN': { objects: zhCNObjects, pages: approvalsPageTranslations['zh-CN'] } },
    { 'ja-JP': { objects: jaJPObjects, pages: approvalsPageTranslations['ja-JP'] } },
    { 'es-ES': { objects: esESObjects, pages: approvalsPageTranslations['es-ES'] } },
    { 'zh-Hant': { objects: zhHantObjects, pages: approvalsPageTranslations['zh-Hant'] } },
    { ar: { objects: arObjects, pages: approvalsPageTranslations['ar'] } },
    { fr: { objects: frObjects, pages: approvalsPageTranslations['fr'] } },
    { 'pt-BR': { objects: ptBRObjects, pages: approvalsPageTranslations['pt-BR'] } },
    { ru: { objects: ruObjects, pages: approvalsPageTranslations['ru'] } },
    { de: { objects: deObjects, pages: approvalsPageTranslations['de'] } },
    { ko: { objects: koObjects, pages: approvalsPageTranslations['ko'] } },
  ],
});

export default config;
