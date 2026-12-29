/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from "react"
import { DirectionProvider } from "@radix-ui/react-direction"
import { useObjectTranslation } from "@object-ui/i18n"

/**
 * Tells the Radix primitives which way the page reads
 * (objectstack-ai/objectstack#43897).
 *
 * `I18nProvider` puts the language's direction on `<html dir>`, which is what
 * CSS reads. Radix does not read the page: Select, Tabs, the menus, RadioGroup,
 * ToggleGroup, Slider and ScrollArea take their direction from Radix's own
 * context, answer `ltr` with none mounted, and write it on their element. So in
 * Arabic a select kept its value on the left, a record's tabs and everything
 * inside them read left to right, and the arrow keys moved the wrong way.
 *
 * The direction is the i18n provider's own value, never a second source: mount
 * this once, right inside `I18nProvider`, and a language change reaches the
 * open page without a reload. Outside an `I18nProvider` it answers `ltr`, as
 * Radix does.
 */
export function TextDirectionProvider({ children }: { children?: React.ReactNode }): React.ReactElement {
  const { direction } = useObjectTranslation()
  return <DirectionProvider dir={direction}>{children}</DirectionProvider>
}
