// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SecurityTranslations — i18n bundle owned by this plugin (ADR-0029 D8).
 *
 * Object label/field/view/action translations for the sys_* objects this
 * plugin owns. Loaded at runtime via the plugin's `kernel:ready` hook
 * (`i18n.loadTranslations`). Regenerate with `os i18n extract` against
 * `scripts/i18n-extract.config.ts`.
 */

import type { TranslationBundle, TranslationData } from '@objectstack/spec/system';
import { withSourceFallback } from '@objectstack/platform-objects/apps';
import { enObjects } from './en.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { zhCNGeneratedSourceHashes } from './zh-CN.source-hashes.generated.js';
import { jaJPGeneratedSourceHashes } from './ja-JP.source-hashes.generated.js';
import { esESGeneratedSourceHashes } from './es-ES.source-hashes.generated.js';
import { zhHantGeneratedSourceHashes } from './zh-Hant.source-hashes.generated.js';
import { arGeneratedSourceHashes } from './ar.source-hashes.generated.js';
import { frGeneratedSourceHashes } from './fr.source-hashes.generated.js';
import { ptBRGeneratedSourceHashes } from './pt-BR.source-hashes.generated.js';
import { ruGeneratedSourceHashes } from './ru.source-hashes.generated.js';
import { deGeneratedSourceHashes } from './de.source-hashes.generated.js';
import { koGeneratedSourceHashes } from './ko.source-hashes.generated.js';
import {
  zhCNPermissionSets,
  jaJPPermissionSets,
  esESPermissionSets,
  zhHantPermissionSets,
  arPermissionSets,
  frPermissionSets,
  ptBRPermissionSets,
  ruPermissionSets,
  dePermissionSets,
  koPermissionSets,
} from './permission-sets.js';
import {
  zhCNBuiltinPositions,
  jaJPBuiltinPositions,
  esESBuiltinPositions,
  zhHantBuiltinPositions,
  arBuiltinPositions,
  frBuiltinPositions,
  ptBRBuiltinPositions,
  ruBuiltinPositions,
  deBuiltinPositions,
  koBuiltinPositions,
} from './builtin-positions.js';
import {
  enUpgradeReportTopicMessages,
  zhCNUpgradeReportTopicMessages,
  jaJPUpgradeReportTopicMessages,
  esESUpgradeReportTopicMessages,
  zhHantUpgradeReportTopicMessages,
  arUpgradeReportTopicMessages,
  frUpgradeReportTopicMessages,
  ptBRUpgradeReportTopicMessages,
  ruUpgradeReportTopicMessages,
  deUpgradeReportTopicMessages,
  koUpgradeReportTopicMessages,
} from './upgrade-report-topics.js';
import {
  enAccessVocabularyMessages,
  zhCNAccessVocabularyMessages,
  jaJPAccessVocabularyMessages,
  esESAccessVocabularyMessages,
  zhHantAccessVocabularyMessages,
  arAccessVocabularyMessages,
  frAccessVocabularyMessages,
  ptBRAccessVocabularyMessages,
  ruAccessVocabularyMessages,
  deAccessVocabularyMessages,
  koAccessVocabularyMessages,
} from './access-vocabulary.js';

/**
 * ## The provenance companions are READ here, not merely recorded
 *
 * `os i18n extract --source-hashes` writes `<locale>.source-hashes.generated.ts`
 * beside these bundles (maintainer ruling #12069 Option A, commit 09b4f4e4e). A record
 * says: "this locale's leaf at that path is still a byte copy of THAT source
 * revision". Recording alone changes nothing a user sees — the substitution is
 * what {@link withSourceFallback} does, and until it was wired here this set
 * recorded the drift and went on serving the superseded draft.
 *
 * That gap was invisible by construction: a leaf revised in ONE locale is
 * reported by `findStaleFills`, and every gate stays green — `check:i18n`
 * compares key sets, `check:i18n-coverage` counts a stale leaf as translated,
 * and `check:i18n-stale-fill` needs two locales holding the same stale bytes
 * before it can testify. So the only reader-visible consequence was the wrong
 * string on the page.
 *
 * `recorded` (3rd argument) stays `undefined` on purpose: it judges the
 * HAND-AUTHORED sections (`apps` / `dashboards` / `pages`), which this set does
 * not have — its bundles are entirely generated. The companion goes in the 4th
 * slot, which judges the generated ones. This is the shape
 * `@objectstack/platform-objects`'s own `metadata-translations/index.ts` uses.
 *
 * ⛔ Do not drop the 4th argument to quiet a staleness report. Serving the
 * superseded draft is the bug; `check:i18n-stale-fill`'s UNSERVED PROVENANCE
 * verdict fails the build if a committed companion stops being consulted here.
 */
const enSource: TranslationData = { objects: enObjects };

/**
 * The built-in permission sets' translations (`permissions`) and the built-in
 * positions' (`positions`) are hand-authored beside the generated objects
 * (`permission-sets.ts` says why). They sit outside `withSourceFallback`'s
 * inputs: `enSource` carries neither group, so no leaf of theirs is judged
 * stale. The upgrade reports' topic texts (`messages`,
 * `upgrade-report-topics.ts`) are hand-authored the same way, in every locale
 * including `en`, whose entries are the descriptors' own fallbacks; so is
 * [#42617] the access vocabulary the access notice composes a cell and its
 * values from (`messages`, `access-vocabulary.ts`).
 */
export const SecurityTranslations: TranslationBundle = {
  en: { ...enSource, messages: { ...enUpgradeReportTopicMessages, ...enAccessVocabularyMessages } },
  'zh-CN': {
    ...withSourceFallback({ objects: zhCNObjects }, enSource, undefined, zhCNGeneratedSourceHashes),
    permissions: zhCNPermissionSets,
    positions: zhCNBuiltinPositions,
    messages: { ...zhCNUpgradeReportTopicMessages, ...zhCNAccessVocabularyMessages },
  },
  'ja-JP': {
    ...withSourceFallback({ objects: jaJPObjects }, enSource, undefined, jaJPGeneratedSourceHashes),
    permissions: jaJPPermissionSets,
    positions: jaJPBuiltinPositions,
    messages: { ...jaJPUpgradeReportTopicMessages, ...jaJPAccessVocabularyMessages },
  },
  'es-ES': {
    ...withSourceFallback({ objects: esESObjects }, enSource, undefined, esESGeneratedSourceHashes),
    permissions: esESPermissionSets,
    positions: esESBuiltinPositions,
    messages: { ...esESUpgradeReportTopicMessages, ...esESAccessVocabularyMessages },
  },
  'zh-Hant': {
    ...withSourceFallback({ objects: zhHantObjects }, enSource, undefined, zhHantGeneratedSourceHashes),
    permissions: zhHantPermissionSets,
    positions: zhHantBuiltinPositions,
    messages: { ...zhHantUpgradeReportTopicMessages, ...zhHantAccessVocabularyMessages },
  },
  'ar': {
    ...withSourceFallback({ objects: arObjects }, enSource, undefined, arGeneratedSourceHashes),
    permissions: arPermissionSets,
    positions: arBuiltinPositions,
    messages: { ...arUpgradeReportTopicMessages, ...arAccessVocabularyMessages },
  },
  'fr': {
    ...withSourceFallback({ objects: frObjects }, enSource, undefined, frGeneratedSourceHashes),
    permissions: frPermissionSets,
    positions: frBuiltinPositions,
    messages: { ...frUpgradeReportTopicMessages, ...frAccessVocabularyMessages },
  },
  'pt-BR': {
    ...withSourceFallback({ objects: ptBRObjects }, enSource, undefined, ptBRGeneratedSourceHashes),
    permissions: ptBRPermissionSets,
    positions: ptBRBuiltinPositions,
    messages: { ...ptBRUpgradeReportTopicMessages, ...ptBRAccessVocabularyMessages },
  },
  'ru': {
    ...withSourceFallback({ objects: ruObjects }, enSource, undefined, ruGeneratedSourceHashes),
    permissions: ruPermissionSets,
    positions: ruBuiltinPositions,
    messages: { ...ruUpgradeReportTopicMessages, ...ruAccessVocabularyMessages },
  },
  'de': {
    ...withSourceFallback({ objects: deObjects }, enSource, undefined, deGeneratedSourceHashes),
    permissions: dePermissionSets,
    positions: deBuiltinPositions,
    messages: { ...deUpgradeReportTopicMessages, ...deAccessVocabularyMessages },
  },
  'ko': {
    ...withSourceFallback({ objects: koObjects }, enSource, undefined, koGeneratedSourceHashes),
    permissions: koPermissionSets,
    positions: koBuiltinPositions,
    messages: { ...koUpgradeReportTopicMessages, ...koAccessVocabularyMessages },
  },
};
