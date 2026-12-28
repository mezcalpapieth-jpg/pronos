import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMvpAccessCookie } from './mvp-access-gate.js';
import { canUseAccount } from './points-accounts.js';
import { createSessionToken, readSession } from './session.js';

const ENV = {
  VERCEL_ENV: 'production',
  POINTS_ACCOUNTS_OPEN: undefined,
  POINTS_ADMIN_USERNAMES: 'mezcal',
  POINTS_SESSION_SECRET: 'test-session-secret-123',
  MVP_ACCESS_PASSWORD: 'test-mvp-password',
};

function withEnv(patch, fn) {
  const env = { ...ENV, ...patch };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const apply = values => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(env);
  try { return fn(); } finally { apply(previous); }
}

const requestFor = (username, extra = '') => ({
  headers: { cookie: `pronos_points_session=${createSessionToken({ suborgId: 'sub_1', username })}${extra}` },
});

test('while accounts are closed only admins keep a working session', () => {
  withEnv({}, () => {
    assert.equal(readSession(requestFor('ana')), null);
    assert.equal(readSession(requestFor(null)), null);
    assert.equal(readSession(requestFor('Mezcal')).username, 'Mezcal');
  });
});

test('the password-protected MVP keeps its login', () => {
  withEnv({}, () => {
    const cookie = buildMvpAccessCookie().split(';')[0];
    assert.equal(readSession(requestFor('ana', `; ${cookie}`)).username, 'ana');
    assert.equal(canUseAccount({ headers: { cookie: 'pronos_mvp_access=9999999999.forged' } }, 'ana'), false);
  });
});

test('accounts reopen with one setting', () => {
  withEnv({ POINTS_ACCOUNTS_OPEN: 'true' }, () => {
    assert.equal(readSession(requestFor('ana')).username, 'ana');
  });
});
