// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { OwnTextsUnread } from '../../OwnTextsUnread.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import type { useAccessTexts } from './studioAccessTexts.js';

/** The line over the name and description of a set or position: the language they are in, or why they take no edit (objectstack#47973). */
export function StudioAccessTextsNote({ name, texts }: { name: string; texts: ReturnType<typeof useAccessTexts> }): React.ReactElement | null {
  const locale = useMetadataLocale();
  if (texts.unread) return <OwnTextsUnread name={name} texts={texts} locale={locale} />;
  if (!texts.note) return null;
  return (
    <p role="note" className="text-2xs leading-snug text-muted-foreground" data-testid="studio-access-text-language-note">
      {texts.note}
    </p>
  );
}
