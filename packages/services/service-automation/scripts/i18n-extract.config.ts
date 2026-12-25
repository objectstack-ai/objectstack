// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time only config for `os i18n extract` (ADR-0029 D8). Not deployed.
 * This package owns the i18n extraction for the objects its plugin registers;
 * the `translations` baseline is its OWN generated bundles, so re-running the
 * command below keeps every hand-translated string.
 *
 *   os i18n extract packages/services/service-automation/scripts/i18n-extract.config.ts \
 *     --locales=zh-CN,ja-JP,es-ES,zh-Hant,ar,fr,pt-BR,ru,de,ko --fill=default --objects-only --no-metadata-forms \
 *     --source-hashes \
 *     --out=packages/services/service-automation/src/translations
 *
 * The `source-hashes` flag also writes `<locale>.source-hashes.generated.ts`,
 * the record of which leaves are still a copy of the English source. It is
 * named here WITHOUT its leading dashes on purpose: `flagsFromDocstring`
 * (scripts/i18n-bundle-surface.mjs) reads every flag spelled in this comment,
 * and the command block is the one place that decides.
 */

import { defineStack, type ObjectStackDefinition } from '@objectstack/spec';
import { SysAutomationRun } from '../src/sys-automation-run.object.js';
import { SysConnectorConnection } from '../src/sys-connector-connection.object.js';
import { SysConnectorCredential } from '../src/sys-connector-credential.object.js';
import { SysFlowCredential } from '../src/sys-flow-credential.object.js';
import { SysFlowDispatch } from '../src/sys-flow-dispatch.object.js';
import { SysSyncRun } from '../src/sys-sync-run.object.js';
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

/**
 * The annotation is load-bearing: without it the declaration emitter expands
 * `defineStack`'s return type and cannot name some of its parts (TS2883).
 */
const config: ObjectStackDefinition = defineStack({
  objects: [SysConnectorConnection, SysConnectorCredential, SysFlowCredential, SysAutomationRun, SysFlowDispatch, SysSyncRun] as any,
  translations: [
    { en: { objects: enObjects } },
    { 'zh-CN': { objects: zhCNObjects } },
    { 'ja-JP': { objects: jaJPObjects } },
    { 'es-ES': { objects: esESObjects } },
    { 'zh-Hant': { objects: zhHantObjects } },
    { 'ar': { objects: arObjects } },
    { 'fr': { objects: frObjects } },
    { 'pt-BR': { objects: ptBRObjects } },
    { 'ru': { objects: ruObjects } },
    { 'de': { objects: deObjects } },
    { 'ko': { objects: koObjects } },
  ],
});

export default config;
