// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AccountExtension } from './account.extension.js';
import { OrganizationExtension } from './organization.extension.js';
import { UserExtension } from './user.extension.js';

export { AccountExtension, OrganizationExtension, UserExtension };

export const allObjectExtensions = [AccountExtension, UserExtension, OrganizationExtension];
