// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { t, type SupportedLocale } from './metadata-admin/i18n.js';
import { textsUnreadSentence, type useHeldEdits } from './ownItemTexts.js';
import { StudioRefusalStrip } from './studio-design/StudioRefusalStrip.js';

/** Why the names of an item take no edit, its stored translations not being read, and a way to read them again (objectstack#47973). */
export function OwnTextsUnread({
  name,
  texts,
  locale,
  className,
}: {
  name: string;
  texts: Pick<ReturnType<typeof useHeldEdits>, 'unread' | 'retry'>;
  locale: SupportedLocale;
  className?: string;
}): React.ReactElement {
  return (
    <div className={cn('space-y-2', className)} data-testid="own-texts-unread">
      <StudioRefusalStrip refusal={{ message: textsUnreadSentence(name, texts.unread, locale) }} locale={locale} className="px-3 py-2 text-xs" />
      <Button variant="outline" size="sm" onClick={texts.retry} data-testid="own-texts-retry">
        {t('engine.studio.translationTable.retry', locale)}
      </Button>
    </div>
  );
}
