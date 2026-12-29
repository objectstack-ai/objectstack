/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { ResizableSchema } from '@object-ui/types';
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle
} from '../../custom/resizable';
import { renderChildren } from '../../lib/utils';

/**
 * A `resizable` panel's `defaultSize` / `minSize` / `maxSize` are authored as
 * percentages of the group (0-100, `ResizablePanel` in `@object-ui/types`).
 * react-resizable-panels v4 reads a bare NUMBER as pixels, so the number is
 * handed over as a `%` string: `defaultSize: 40` is 40 % of the group, not a
 * 40 px sliver. A string that already carries its unit ('240px', '30%') passes
 * through unchanged. The stored metadata keeps the number.
 */
const panelPercent = (size: unknown): string | undefined => {
  if (typeof size === 'number') return Number.isFinite(size) ? `${size}%` : undefined;
  return typeof size === 'string' && size.trim() !== '' ? size : undefined;
};

ComponentRegistry.register('resizable', 
  ({ schema, className, ...props }: { schema: ResizableSchema; className?: string; [key: string]: unknown }) => {
    const panels = Array.isArray(schema.panels) ? schema.panels : [];
    return (
      <ResizablePanelGroup
          /* `schema.direction` → `orientation` is a deliberate boundary
             translation, not a leftover from the react-resizable-panels v3→v4
             rename (#3025). `direction` is ObjectUI's own public authoring
             vocabulary and appears in stored view metadata, so renaming it to
             match the library's prop would break every saved `resizable`
             schema. Keep the two names distinct and translate here. */
          orientation={(schema.direction || 'horizontal') as "horizontal" | "vertical"}
          className={className} 
          {...props}
          style={{ minHeight: schema.minHeight || '200px' }}
      >
        {panels.map((panel: any, index: number) => (
          <React.Fragment key={index}>
               <ResizablePanel
                 defaultSize={panelPercent(panel.defaultSize)}
                 minSize={panelPercent(panel.minSize)}
                 maxSize={panelPercent(panel.maxSize)}
               >
                  {renderChildren(panel.content)}
               </ResizablePanel>
               {index < panels.length - 1 && <ResizableHandle withHandle={schema.withHandle} />}
          </React.Fragment>
        ))}
      </ResizablePanelGroup>
    );
  },
  {
    namespace: 'ui',
    label: 'Resizable Panel Group',
    inputs: [
      { name: 'direction', type: 'enum', enum: ['horizontal', 'vertical'] },
      { name: 'minHeight', type: 'string' },
      { name: 'withHandle', type: 'boolean' },
      { 
        name: 'panels', 
        type: 'array', 
        description: 'Array of { defaultSize, minSize, maxSize, content }'
      },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      direction: 'horizontal',
      minHeight: '200px',
      withHandle: true,
      panels: [
        { defaultSize: 50, content: [{ type: 'div', className: 'p-4', children: [{ type: 'text', content: 'Panel 1' }] }] },
        { defaultSize: 50, content: [{ type: 'div', className: 'p-4', children: [{ type: 'text', content: 'Panel 2' }] }] }
      ],
      className: 'rounded-lg border'
    }
  }
);
