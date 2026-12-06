// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's ask-AI slot: under the greeting, above the today
 * section, the full width of the page.
 *
 * Today it holds the retired home's 「Ask AI」 button (`HomeAiActions`, its
 * gates unchanged: drawn only where an ask agent is deployed, and not for a
 * maker the build agent serves), which opens the console's right-side drawer
 * in place (objectstack#34608), through the top bar's own entry
 * (`useAskAiEntry`). The ask-AI box replaces this module's body; the page
 * mounts the slot and owns nothing inside it.
 *
 * @module
 */

import { useObjectTranslation } from '@object-ui/i18n';
import { useAskAiEntry } from '../../layout/AssistantTopBarButton.js';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { HomeAiActions, useHomeAiAvailability } from '../home/HomePage.js';

export function WorkbenchAskSlot() {
  const { t } = useObjectTranslation();
  const askAi = useAskAiEntry();
  const { askAvailable, buildAvailable } = useHomeAiAvailability();
  const canAuthorMetadata = useCanAuthorMetadata();
  return (
    <section data-testid="workbench-ask-slot" data-workbench-slot="ask-ai" className="empty:hidden">
      <HomeAiActions
        askAvailable={askAvailable}
        buildAvailable={buildAvailable}
        canAuthorMetadata={canAuthorMetadata}
        openAssistant={(agent) => askAi({ agent })}
        t={t}
      />
    </section>
  );
}
