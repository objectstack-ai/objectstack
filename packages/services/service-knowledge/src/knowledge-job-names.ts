// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Setup's Job Runs list calls the reconcile job (#45905), in the shipped
 * languages. HAND-AUTHORED.
 *
 * The id is `jobName_` and the stored name of the job. The console's `job-ref`
 * cell looks a stored job name up under that id in the reader's language, so
 * the stored name stays as it is.
 */

import type { PluginContext } from '@objectstack/core';
import type { II18nService } from '@objectstack/spec/contracts';
import { RECONCILE_JOB } from './knowledge-build.js';

/** The reconcile job's name, by locale. */
export const RECONCILE_JOB_LABELS: Readonly<Record<string, string>> = {
  en: 'Update the knowledge indexes',
  'zh-CN': '更新知识库索引',
  'ja-JP': 'ナレッジインデックスの更新',
  'es-ES': 'Actualizar los índices de conocimiento',
  'zh-Hant': '更新知識庫索引',
  ar: 'تحديث فهارس المعرفة',
  fr: 'Mettre à jour les index de connaissances',
  'pt-BR': 'Atualizar os índices de conhecimento',
  ru: 'Обновление индексов знаний',
  de: 'Wissensindizes aktualisieren',
  ko: '지식 인덱스 업데이트',
};

/** Load the job's name into the i18n service at `kernel:ready`; without that service the list shows the stored name. */
export function contributeKnowledgeJobNames(ctx: PluginContext): void {
  ctx.hook('kernel:ready', async () => {
    try {
      const i18n = ctx.getService<II18nService>('i18n');
      if (typeof i18n?.loadTranslations !== 'function') return;
      for (const [locale, label] of Object.entries(RECONCILE_JOB_LABELS)) {
        i18n.loadTranslations(locale, { messages: { [`jobName_${RECONCILE_JOB}`]: label } });
      }
    } catch { /* i18n optional */ }
  });
}
