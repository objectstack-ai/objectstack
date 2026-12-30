// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A syncable package's folder and an environment holding it, for the sync tests. */
// The sync sources import these dynamically; loaded here, at collection, and not inside a case's time limit.
import '@objectstack/spec';
import '@objectstack/spec/automation';
import '@objectstack/spec/kernel';
import '@objectstack/spec/system';
import { documentsOf, itemKey, itemsOf, type StoredItem, type StoredItems } from './documents.js';
import { readPackageSource, type FolderFiles } from './package-source.js';
import { sourceReader } from './source-file.js';

export const ID = 'com.acme.leave';
export const reader = await sourceReader();

export const FILES: Record<string, string> = {
  'index.ts': `import { defineStack } from '@objectstack/spec';
import * as objects from './objects/index.js';
import * as views from './views/index.js';
import * as apps from './apps/index.js';
import * as translations from './translations/index.js';

const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);

export default defineStack({
  manifest: {
    id: 'com.acme.leave',
    namespace: 'leave',
    version: '1.0.0', // raised by hand
    type: 'app',
    name: 'Leave',
    syncable: true,
  },
  objects: exportsOf(objects),
  views: exportsOf(views),
  apps: exportsOf(apps),
  translations: Object.values(translations),
});
`,
  'objects/index.ts': `export { LeaveRequest } from './leave_request.object.js';
export { LeaveType } from './leave_type.object.js';
`,
  'objects/leave_request.object.ts': `import { ObjectSchema, Field } from '@objectstack/spec/data';

/** One person's request for time off. */
export const LeaveRequest = ObjectSchema.create({
  name: 'leave_request',
  label: 'Leave request',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Title', required: true }),
    // Half days count as 0.5, so this is not an integer.
    days: Field.number({ label: 'Days', scale: 1 }),
    leave_type: Field.lookup('leave_type', { label: 'Type' }),
    status: Field.select({
      label: 'Status',
      options: [
        { label: 'Draft', value: 'draft', default: true },
        { label: 'Approved', value: 'approved' }, // set by the manager
      ],
    }),
  },
});
`,
  'objects/leave_type.object.ts': `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const LeaveType = ObjectSchema.create({
  name: 'leave_type',
  label: 'Leave type',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
  },
});
`,
  'views/index.ts': `export { LeaveRequestViews } from './leave_request.view.js';
`,
  'views/leave_request.view.ts': `import * as UI from '@objectstack/spec/ui';

export const LeaveRequestViews: UI.View = {
  object: 'leave_request',
  listViews: {
    all: {
      type: 'grid',
      label: 'All requests',
      data: { provider: 'object', object: 'leave_request' },
      columns: [
        { field: 'name', width: 240 },
        // Days sits beside the title on purpose.
        { field: 'days' },
      ],
    },
    approved: {
      type: 'grid',
      label: 'Approved',
      data: { provider: 'object', object: 'leave_request' },
      columns: [{ field: 'name' }],
      filter: [{ field: 'status', operator: 'equals', value: 'approved' }],
    },
  },
};
`,
  'apps/index.ts': `export { LeaveApp } from './leave_app.app.js';
`,
  'apps/leave_app.app.ts': `import * as UI from '@objectstack/spec/ui';

export const LeaveApp: UI.App = {
  name: 'leave_app',
  label: 'Leave',
  navigation: [
    { id: 'nav_requests', type: 'object', objectName: 'leave_request', label: 'Requests' },
  ],
};
`,
  'translations/index.ts': `export { ZhHans } from './zh-Hans.translation.js';
`,
  'translations/zh-Hans.translation.ts': `import { defineTranslationBundle } from '@objectstack/spec/system';

export const ZhHans = defineTranslationBundle({
  'zh-Hans': {
    apps: { leave_app: { label: '请假' } }, // 菜单里的名字
  },
});
`,
};

/** {@link FILES} with some files replaced, added or (null) left out. */
export function folderWith(changes: Record<string, string | null | ((text: string) => string)> = {}): FolderFiles {
  const files = new Map(Object.entries(FILES));
  for (const [rel, change] of Object.entries(changes)) {
    if (change === null) files.delete(rel);
    else files.set(rel, typeof change === 'string' ? change : change(files.get(rel)!));
  }
  return files;
}

/** Replaces text that must be there. */
export const swap = (from: string, to: string) => (text: string): string => {
  if (!text.includes(from)) throw new Error(`The fixture does not hold ${from}`);
  return text.replace(from, to);
};

/** What an environment holds after the folder was pushed into it. */
export function storedFrom(files: FolderFiles): StoredItems {
  const items: StoredItems = new Map();
  for (const doc of readPackageSource(reader, ID, files).docs.values()) {
    for (const item of itemsOf(doc, 'leave', new Map())) items.set(itemKey(item), stored(item));
  }
  return items;
}

let saves = 0;
export const stored = (item: Pick<StoredItem, 'type' | 'name' | 'body'>): StoredItem => ({ ...structuredClone(item), version: `v${++saves}` });

/** The items with one of them saved again. */
export function saved(items: StoredItems, key: string, change: (body: any) => void): StoredItems {
  const next = structuredClone(items.get(key)!);
  change(next.body);
  return new Map(items).set(key, stored(next));
}

/** The documents a folder and an environment hold, by key, for a comparison. */
export const docsOfFolder = (files: FolderFiles): Record<string, unknown> =>
  Object.fromEntries([...readPackageSource(reader, ID, files).docs].map(([key, doc]) => [key, doc.value]).sort());
export const docsOfItems = (items: StoredItems, files: FolderFiles): Record<string, unknown> =>
  Object.fromEntries([...documentsOf(items, readPackageSource(reader, ID, files).docs).docs].map(([key, doc]) => [key, doc.value]).sort());
