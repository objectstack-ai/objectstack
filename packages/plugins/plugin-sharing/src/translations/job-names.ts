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
  en: { [NAME]: 'Update access after a date has passed' },
  'zh-CN': { [NAME]: '日期过后更新访问权限' },
  'ja-JP': { [NAME]: '日付の経過後にアクセス権を更新' },
  'es-ES': { [NAME]: 'Actualizar el acceso cuando ha pasado una fecha' },
  'zh-Hant': { [NAME]: '日期過後更新存取權限' },
  ar: { [NAME]: 'تحديث الوصول بعد انقضاء تاريخ' },
  fr: { [NAME]: 'Mettre à jour l’accès une fois une date passée' },
  'pt-BR': { [NAME]: 'Atualizar o acesso depois que uma data passa' },
  ru: { [NAME]: 'Обновление доступа после наступления даты' },
  de: { [NAME]: 'Zugriff nach Ablauf eines Datums aktualisieren' },
  ko: { [NAME]: '날짜가 지난 뒤 액세스 업데이트' },
};
