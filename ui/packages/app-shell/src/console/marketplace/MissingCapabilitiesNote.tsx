// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AlertTriangle } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import type { MissingCapabilities } from './missingCapabilities.js';

/**
 * What of an installed app does not work because this server does not run a
 * service it requires, and who can change that (objectstack#48202). Drawn as a
 * caution inside an install result, whose install succeeded. The services keep
 * the names whoever runs the server types. Nothing when there is none.
 */
export function MissingCapabilitiesNote({ missing }: { missing: MissingCapabilities | undefined }) {
  const { t } = useObjectTranslation();
  if (!missing) return null;
  const k = 'marketplace.install.missingServices';
  const { restart, turnOn, notInEdition } = missing;
  const off = [...restart, ...turnOn];
  const lines = [
    ...(off.includes('automation') ? [t(`${k}.flows`)] : off.includes('triggers') ? [t(`${k}.flowStarts`)] : []),
    ...(off.includes('approvals') ? [t(`${k}.approvals`)] : []),
    ...(restart.length > 0 ? [t(`${k}.restart`, { names: restart.join(', ') })] : []),
    ...(restart.some((name) => name === 'automation' || name === 'triggers') ? [t(`${k}.scheduled`)] : []),
    ...(turnOn.length > 0 ? [t(`${k}.turnOn`, { names: turnOn.join(', ') })] : []),
    ...(notInEdition.length > 0 ? [t(`${k}.notInEdition`, { names: notInEdition.join(', ') })] : []),
  ];
  return (
    <div
      role="alert"
      data-testid="missing-capabilities"
      className="mt-2 flex items-start gap-2 whitespace-normal rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-subtle-foreground"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{t(`${k}.title`)}</p>
        {lines.map((line) => <p key={line} className="break-words">{line}</p>)}
      </div>
    </div>
  );
}
