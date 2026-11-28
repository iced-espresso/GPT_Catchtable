'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../eatanic-garden/clock.js'), 'utf8');
const start = Date.parse('2027-01-02T00:00:00Z');

function browser({ headers = {}, elapsed = 80, skew = 0, status = 200, onRequest } = {}) {
  let wall = start;
  let monotonic = 0;
  const calls = [];
  class ClockDate extends Date {
    static now() { return wall; }
  }
  const location = { origin: 'https://app.catchtable.co.kr', pathname: '/ct/shop/cafe' };
  const page = {
    location, setTimeout, clearTimeout, Date: ClockDate, AbortController,
    performance: { now: () => monotonic },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (onRequest) await onRequest(location);
      monotonic += elapsed;
      wall += elapsed + skew;
      return {
        ok: status >= 200 && status < 300,
        headers: new Headers({ date: new Date(start + 2000).toUTCString(), ...headers }),
      };
    },
  };
  vm.runInNewContext(source, page);
  return { clock: page.ReservationClock, calls, location, wall: () => wall };
}

test('manual preflight measures one HEAD and includes second quantization and transit uncertainty', async () => {
  const { clock, calls, wall } = browser();
  assert.equal(clock.now(), wall());
  assert.equal(calls.length, 0);
  const results = await Promise.all([clock.measure(), clock.measure()]);
  assert.equal(results[0], results[1]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://app.catchtable.co.kr/ct/shop/cafe');
  assert.equal(calls[0].options.method, 'HEAD');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(results[0].uncertaintyMs, 540);
  assert.equal(results[0].offsetMs, 2460);
  assert.equal(clock.now(), wall() + 2460);
});

test('a server second compatible with an accurate PC clock does not pull the trigger forward', async () => {
  const { clock, wall } = browser({ headers: { date: new Date(start).toUTCString() } });
  const result = await clock.measure();
  assert.equal(result.offsetMs, 0);
  assert.equal(result.uncertaintyMs, 1000);
  assert.equal(clock.now(), wall());
});

test('restores validated time correction without network after a reload', () => {
  const { clock, calls, wall } = browser();
  clock.restore(-1200);
  assert.equal(clock.now(), wall() - 1200);
  for (const unusable of [undefined, Infinity, '1200', 300001]) {
    clock.restore(unusable);
    assert.equal(clock.now(), wall());
  }
  assert.equal(calls.length, 0);
});

for (const [name, options] of Object.entries({
  cached: { headers: { age: '1' } },
  cachedWithoutAge: { headers: { 'x-cache': 'Hit from cloudfront' } },
  malformed: { headers: { date: 'Wed' } },
  farOff: { headers: { date: new Date(start + 3600000).toUTCString() } },
  slow: { elapsed: 1200 },
  osClockChanged: { skew: 1500 },
  requestFailed: { status: 429 },
  changedRoute: { onRequest(location) { location.pathname = '/ct/shop/other'; } },
})) {
  test(name + ' falls back to local clock and does not retry', async () => {
    const { clock, calls, wall } = browser(options);
    await assert.rejects(clock.measure());
    await assert.rejects(clock.measure());
    assert.equal(clock.now(), wall());
    assert.equal(calls.length, 1);
  });
}

test('reset discards a response still in flight', async () => {
  let release;
  const { clock, wall } = browser({ onRequest: () => new Promise(r => { release = r; }) });
  const pending = clock.measure();
  clock.reset();
  release();
  await assert.rejects(pending);
  assert.equal(clock.now(), wall());
});

test('does not contact other routes', async () => {
  const { clock, location, calls } = browser();
  location.pathname = '/ct/payment';
  await assert.rejects(clock.measure());
  assert.equal(calls.length, 0);
});
