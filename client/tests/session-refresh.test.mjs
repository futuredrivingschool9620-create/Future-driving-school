import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';

function storage() {
  const map = new Map();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  };
}

test('cookie recovery, overlapping refreshes, temporary outages and revocation', async t => {
  // The browser diagnostic sampler is unrelated to session recovery.
  t.mock.method(globalThis, 'setInterval', () => 0);
  globalThis.window = {
    location: { protocol: 'file:', hash: '#/' },
    localStorage: storage(), sessionStorage: storage(),
  };
  globalThis.fetch = async () => Response.json({});
  let refreshStatus = 200;
  let refreshCalls = 0;
  let expectedBearer = 'initial';
  const refreshBodies = [];
  axios.defaults.adapter = async config => {
    const reject = status => { throw Object.assign(new Error('HTTP ' + status), {
      config, response: { status },
    }); };
    if (config.url.endsWith('/auth/refresh')) {
      assert.equal(config.withCredentials, true);
      refreshCalls++;
      refreshBodies.push(JSON.parse(config.data).refreshToken);
      await new Promise(resolve => setImmediate(resolve));
      if (refreshStatus !== 200) reject(refreshStatus);
      expectedBearer = 'access-' + refreshCalls;
      return { data: { accessToken: expectedBearer, refreshToken: 'refresh-' + refreshCalls } };
    }
    if (config.headers.Authorization !== 'Bearer ' + expectedBearer) reject(401);
    return { data: { username: 'test' } };
  };

  const api = await import('../src/lib/api.ts');
  let expiries = 0;
  api.onSessionExpired(() => expiries++);
  const [profile] = await Promise.all([api.authApi.getProfile(), api.authApi.refresh()]);
  assert.equal(profile.username, 'test');
  assert.equal(refreshCalls, 1);
  assert.equal(refreshBodies[0], null);

  api.invalidateClientCache();
  expectedBearer = 'expired';
  refreshStatus = 503;
  await assert.rejects(api.authApi.getProfile(), error => api.isTransientFailure(error));
  assert.equal(api.getRefreshToken(), 'refresh-1');
  assert.equal(expiries, 0);
  refreshStatus = 200;
  await api.authApi.getProfile();
  assert.equal(api.getRefreshToken(), 'refresh-3');

  api.invalidateClientCache();
  expectedBearer = 'revoked';
  refreshStatus = 401;
  await assert.rejects(api.authApi.getProfile());
  assert.equal(expiries, 1);
  assert.equal(api.getRefreshToken(), null);
  assert.equal(api.getAccessToken(), null);
});
