/**
 * <EnvLockBadge> — small chip indicating the value is pinned by env.
 *
 * The chip and its fallback title are the settings page's own copy, so both
 * read `console.settingsView.*` in the session's language (objectui#12821).
 *
 * The title says WHO can change the value, for the person reading this page:
 *
 *  - An `env`-sourced value (`ResolvedSettingValue.source === 'env'`) is pinned
 *    by the deployment, which an organization's admin cannot change. Its title
 *    is the page's own sentence — the platform administrator pinned it — and
 *    never the served `lockedReason`, which names the environment variable
 *    (`Set via env: OS_…`) in English for the operator who set it. That reason
 *    stays in the settings API's answer, where an operator reads it
 *    (objectstack#39710).
 *  - Any other lock carries the reason a person stored with it
 *    (`locked_reason`), and that reason is shown as served.
 *
 * <InUseLockBadge> — the same chip on a value the server refuses to change
 * because it is in use (the default currency, objectstack#41037). The row's
 * note says where the page explains it, so the chip carries no title.
 */

import { Lock } from 'lucide-react';
import { Badge } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';

export interface EnvLockBadgeProps {
  /** The reason string carried in ResolvedSettingValue.lockedReason. */
  reason?: string;
  /** `ResolvedSettingValue.source` — `env` titles the chip with the page's own sentence. */
  source?: string;
  className?: string;
}

const LOCK_CHIP_CLASSES = 'gap-1 border-amber-300 bg-amber-50 text-amber-900';

export function InUseLockBadge() {
  const { t } = useObjectTranslation();
  return (
    <Badge variant="outline" className={LOCK_CHIP_CLASSES} data-testid="settings-in-use-lock-badge">
      <Lock className="h-3 w-3" />
      {t('console.settingsView.inUseLockBadge')}
    </Badge>
  );
}

export function EnvLockBadge({ reason, source, className }: EnvLockBadgeProps) {
  const { t } = useObjectTranslation();
  const served = source === 'env' ? undefined : reason;
  return (
    <Badge
      variant="outline"
      className={`${LOCK_CHIP_CLASSES} ${className ?? ''}`}
      title={served ?? t('console.settingsView.envLockBadgeTitle')}
    >
      <Lock className="h-3 w-3" />
      {t('console.settingsView.envLockBadge')}
    </Badge>
  );
}
