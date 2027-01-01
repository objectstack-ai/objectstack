// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Setup's job lists call the jobs this plugin schedules (#45905, #47393), in
 * the shipped languages. HAND-AUTHORED.
 *
 * The id is `jobName_` and the stored name of the job. The console's `job-ref`
 * cell looks a stored job name up under that id in the reader's language, so
 * the stored name stays as it is for the log, the notice about a failing job
 * and the administrator guide.
 */

import type { TranslationData } from '@objectstack/spec/system';
import { PASSED_DATES_JOB_NAME } from '../passed-date-recompute.js';
import { UNIT_ROW_UPKEEP_JOB_NAME } from '../unit-row-upgrade.js';
import type { SharingLocale } from './pages.js';

const PASSED_DATES = `jobName_${PASSED_DATES_JOB_NAME}`;
/** The pass that keeps the rows shared with a business unit in step with its members. */
const UNIT_ROWS = `jobName_${UNIT_ROW_UPKEEP_JOB_NAME}`;

export const sharingJobNames: Readonly<Record<SharingLocale, NonNullable<TranslationData['messages']>>> = {
  en: { [PASSED_DATES]: 'Update access after dates pass', [UNIT_ROWS]: 'Update sharing with business units' },
  'zh-CN': { [PASSED_DATES]: '日期过后更新访问权限', [UNIT_ROWS]: '更新共享给业务单元的权限' },
  'ja-JP': { [PASSED_DATES]: '日付の経過後にアクセス権を更新', [UNIT_ROWS]: 'ビジネスユニットへの共有を更新' },
  'es-ES': { [PASSED_DATES]: 'Actualizar acceso al vencer fechas', [UNIT_ROWS]: 'Actualizar uso compartido con unidades de negocio' },
  'zh-Hant': { [PASSED_DATES]: '日期過後更新存取權限', [UNIT_ROWS]: '更新共用給業務單位的權限' },
  ar: { [PASSED_DATES]: 'تحديث الوصول بعد انقضاء تاريخ', [UNIT_ROWS]: 'تحديث المشاركة مع وحدات الأعمال' },
  fr: { [PASSED_DATES]: 'Actualiser l’accès après échéance', [UNIT_ROWS]: 'Actualiser le partage avec les unités commerciales' },
  'pt-BR': { [PASSED_DATES]: 'Atualizar acesso ao vencerem datas', [UNIT_ROWS]: 'Atualizar compartilhamento com unidades de negócios' },
  ru: { [PASSED_DATES]: 'Обновление доступа по датам', [UNIT_ROWS]: 'Обновление общего доступа для подразделений' },
  de: { [PASSED_DATES]: 'Zugriff nach Fristende aktualisieren', [UNIT_ROWS]: 'Freigaben für Geschäftseinheiten aktualisieren' },
  ko: { [PASSED_DATES]: '날짜가 지난 뒤 액세스 업데이트', [UNIT_ROWS]: '사업부 공유 업데이트' },
};
