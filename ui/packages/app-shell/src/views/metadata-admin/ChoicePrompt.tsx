// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useObjectTranslation } from '@object-ui/i18n';
import { t, type SupportedLocale } from './i18n.js';

/**
 * The prompt of an empty choice. Studio's catalogue has English and Simplified
 * Chinese; a session in any other language reads the console pack's word.
 */
export function ChoicePrompt({ locale }: { locale: SupportedLocale | string }) {
  const { t: pack } = useObjectTranslation();
  const own = t('engine.form.selectEllipsis', locale);
  return <>{locale === 'zh-CN' ? own : pack('common.select', { defaultValue: own })}</>;
}
