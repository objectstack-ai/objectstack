// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MailboxTranslations — i18n bundle owned by this service plugin
 * (ADR-0029 D8).
 *
 * Object label/field/view/action translations for sys_mailbox,
 * sys_mail_message and sys_mail_association, the objects this plugin owns.
 * Loaded at runtime via the plugin's `kernel:ready` hook
 * (`i18n.loadTranslations`). Regenerate with `os i18n extract` against
 * `scripts/i18n-extract.config.ts`.
 */

import type { TranslationBundle, TranslationData } from '@objectstack/spec/system';
import { withSourceFallback } from '@objectstack/platform-objects/apps';
import { MAILBOX_SYNC_JOB } from '../mailbox-sync-job.js';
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

const MAILBOX_SYNC_JOB_NAME = `jobName_${MAILBOX_SYNC_JOB}`;

/**
 * What Setup's Job Runs list calls the job this plugin schedules (#45905):
 * HAND-AUTHORED, under `jobName_` and the job's stored name
 * (`MAILBOX_SYNC_JOB`), which the console's `job-ref` cell looks up.
 */
const jobNames = {
  en: { [MAILBOX_SYNC_JOB_NAME]: 'Fetch mail from the mailboxes' },
  'zh-CN': { [MAILBOX_SYNC_JOB_NAME]: '从邮箱收取邮件' },
  'ja-JP': { [MAILBOX_SYNC_JOB_NAME]: 'メールボックスからメールを受信' },
  'es-ES': { [MAILBOX_SYNC_JOB_NAME]: 'Recibir el correo de los buzones' },
  'zh-Hant': { [MAILBOX_SYNC_JOB_NAME]: '從郵件信箱收取郵件' },
  ar: { [MAILBOX_SYNC_JOB_NAME]: 'جلب الرسائل من صناديق البريد' },
  fr: { [MAILBOX_SYNC_JOB_NAME]: 'Relever les boîtes aux lettres' },
  'pt-BR': { [MAILBOX_SYNC_JOB_NAME]: 'Buscar e-mails das caixas de correio' },
  ru: { [MAILBOX_SYNC_JOB_NAME]: 'Получение писем из ящиков' },
  de: { [MAILBOX_SYNC_JOB_NAME]: 'E-Mails aus den Postfächern abrufen' },
  ko: { [MAILBOX_SYNC_JOB_NAME]: '메일함에서 메일 가져오기' },
} satisfies Record<string, NonNullable<TranslationData['messages']>>;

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
const enSource: TranslationData = { objects: enObjects, messages: jobNames.en };

export const MailboxTranslations: TranslationBundle = {
  en: enSource,
  'zh-CN': withSourceFallback({ objects: zhCNObjects, messages: jobNames['zh-CN'] }, enSource, undefined, zhCNGeneratedSourceHashes),
  'ja-JP': withSourceFallback({ objects: jaJPObjects, messages: jobNames['ja-JP'] }, enSource, undefined, jaJPGeneratedSourceHashes),
  'es-ES': withSourceFallback({ objects: esESObjects, messages: jobNames['es-ES'] }, enSource, undefined, esESGeneratedSourceHashes),
  'zh-Hant': withSourceFallback({ objects: zhHantObjects, messages: jobNames['zh-Hant'] }, enSource, undefined, zhHantGeneratedSourceHashes),
  'ar': withSourceFallback({ objects: arObjects, messages: jobNames.ar }, enSource, undefined, arGeneratedSourceHashes),
  'fr': withSourceFallback({ objects: frObjects, messages: jobNames.fr }, enSource, undefined, frGeneratedSourceHashes),
  'pt-BR': withSourceFallback({ objects: ptBRObjects, messages: jobNames['pt-BR'] }, enSource, undefined, ptBRGeneratedSourceHashes),
  'ru': withSourceFallback({ objects: ruObjects, messages: jobNames.ru }, enSource, undefined, ruGeneratedSourceHashes),
  'de': withSourceFallback({ objects: deObjects, messages: jobNames.de }, enSource, undefined, deGeneratedSourceHashes),
  'ko': withSourceFallback({ objects: koObjects, messages: jobNames.ko }, enSource, undefined, koGeneratedSourceHashes),
};
