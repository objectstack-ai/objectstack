// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The project that the film about `os push` and `os pull` starts a server from. The app itself is the
// syncable package in packages/com.acme.repair, which reaches the server with `os push` and never from here.
import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: { id: 'com.acme.workshop', namespace: 'workshop', version: '1.0.0', type: 'app', name: 'Workshop', engines: { protocol: '^19' } },
});
