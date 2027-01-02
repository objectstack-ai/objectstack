// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The setup the `lab` app supplies (`app.setup` of `../lab_questions.json`):
 * its people and its March, made through the app's own HTTP doors, and a key
 * for each person. It prints no key and no password.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const { baseUrl, admin, people, answerFile } = JSON.parse(readFileSync(0, 'utf8'));

/** One signed-in browser of the app. */
function session() {
  const jar = new Map();
  const send = async (method, path, body) => {
    const res = await fetch(baseUrl + path, {
      method,
      headers: { accept: 'application/json', 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    for (const c of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(c);
      jar.set(name, value);
    }
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success === false) throw new Error(`${method} ${path}: ${res.status} ${answer?.error?.message ?? answer?.error ?? ''}`);
    return answer;
  };
  return { send, signIn: (email, password) => send('POST', '/api/v1/auth/sign-in/email', { email, password }) };
}

const boss = session();
await boss.signIn(admin.email, admin.password);
const organization_id = (await boss.send('GET', '/api/v1/auth/get-session')).session.activeOrganizationId;

const answer = { people: {} };
for (const id of people) {
  const email = `${id}@lab.test`;
  const [first, own] = [`First-${randomBytes(9).toString('hex')}`, `Own-${randomBytes(9).toString('hex')}`];
  const { data } = await boss.send('POST', '/api/v1/auth/admin/create-user', { email, password: first, name: id, role: 'user' });
  await boss.send('POST', '/api/v1/data/sys_user_permission_set', { user_id: data.user.id, permission_set: id === 'lab_lead' ? 'lab_lead' : 'lab_technician', organization_id, valid_until: '2099-01-01T00:00:00.000Z', reason: 'The people of the lab' });
  const person = session();
  await person.signIn(email, first);
  await person.send('POST', '/api/v1/auth/change-password', { currentPassword: first, newPassword: own, revokeOtherSessions: false }); // a new user has to, before anything else
  await person.signIn(email, own);
  answer.people[id] = { apiKey: (await person.send('POST', '/api/v1/keys', { name: 'questions' })).data.key };
}

const run = (name, bench, processed_on, samples, rejected, consumables) => boss.send('POST', '/api/v1/data/lab_run', { name, bench, processed_on, samples, rejected, consumables });
await run('February', 'A', '2026-02-27', 1100, false, 700000);
await run('March A', 'A', '2026-03-12', 1188, false, 800000);
await run('March B', 'B', '2026-03-18', 96, false, 15000);
await run('March A, rejected', 'A', '2026-03-20', 17, true, 0);
await boss.send('POST', '/api/v1/data/lab_report', { name: 'March 2026', pass_rate: 0.852 });
await boss.send('POST', '/api/v1/data/lab_calibration', { name: 'Centrifuge', calibrated_by: 'Ada Moreau', calibrated_on: '2026-03-09' });

writeFileSync(answerFile, JSON.stringify(answer));
