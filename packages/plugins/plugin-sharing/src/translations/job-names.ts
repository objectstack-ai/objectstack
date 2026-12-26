// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Setup's Job Runs list calls the job this plugin schedules (#45905), in
 * the shipped languages. HAND-AUTHORED.
 *
 * The id is `jobName_` and the stored name of the job. The console's `job-ref`
 * cell looks a stored job name up under that id in the reader's language, so
 * the stored name stays as it is for the log, the notice about a failing job
 * and the administrator guide.
 */

import type { TranslationData } from '@objectstack/spec/system';
import { PASSED_DATES_JOB_NAME } from '../passed-date-recompute.js';
import type { SharingLocale } from './pages.js';

const NAME = `jobName_${PASSED_DATES_JOB_NAME}`;

export const sharingJobNames: Readonly<Record<SharingLocale, NonNullable<TranslationData['messages']>>> = {
  en: { [NAME]: 'Update access after dates pass' },
  'zh-CN': { [NAME]: '日期过后更新访问权限' },
  'ja-JP': { [NAME]: '日付の経過後にアクセス権を更新' },
  'es-ES': { [NAME]: 'Actualizar acceso al vencer fechas' },
  'zh-Hant': { [NAME]: '日期過後更新存取權限' },
  ar: { [NAME]: 'تحديث الوصول بعد انقضاء تاريخ' },
  fr: { [NAME]: 'Actualiser l’accès après échéance' },
  'pt-BR': { [NAME]: 'Atualizar acesso ao vencerem datas' },
  ru: { [NAME]: 'Обновление доступа по датам' },
  de: { [NAME]: 'Zugriff nach Fristende aktualisieren' },
  ko: { [NAME]: '날짜가 지난 뒤 액세스 업데이트' },
};
