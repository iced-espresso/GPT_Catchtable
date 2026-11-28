const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const site = 'https://app.catchtable.co.kr';
const url = site + '/ct/shop/test-shop';
const route = '/ct/shop/test-shop';
function worker() {
  let handle, record;
  const listen = { addListener() {} };
  const context = vm.createContext({ URL, chrome: {
    runtime: { id: 'test', getURL: p => 'chrome-extension://test/' + p,
      onMessage: { addListener(fn) { handle = fn; } }, onInstalled: listen },
    tabs: { onRemoved: listen }, action: { onClicked: listen },
    storage: { session: {
      async get() { return { run: structuredClone(record) }; },
      async set({ run }) { record = structuredClone(run); },
      async remove() { record = undefined; },
    } },
  } });
  for (const file of ['route.js', 'background.js']) {
    vm.runInContext(readFileSync(join(__dirname, '../eatanic-garden', file), 'utf8'), context);
  }
  const send = (op, data = {}, sender = {}) => new Promise(resolve => {
    handle({ op, ...data }, { id: 'test', tab: { id: 1 }, frameId: 0, documentId: 'first', url, ...sender }, resolve);
  });
  const cfg = { shopPath: route, at: Date.now(), auto: true, clockOffsetMs: 0, candidates: [
    { visit: '2028-01-07', people: 2 }, { visit: '2028-01-08', people: 1 }
  ] };
  return { send, cfg };
}

test('competing tabs cannot arm, select, advance or confirm the same run twice', async () => {
  const { cfg, send } = worker();
  const contenders = await Promise.all([send('arm', { cfg }), send('arm', { cfg }, { tab: { id: 2 } })]);
  assert.equal(contenders.filter(r => !r.error).length, 1);
  assert.ok((await send('checkout', { time: '18:00', index: 0 }, { tab: { id: 2 } })).error);
  const slots = await Promise.all([0, 1].map(() => send('checkout', { time: '18:00', index: 0 })));
  assert.equal(slots.filter(r => !r.error).length, 1);
  const finals = await Promise.all([0, 1].map(() => send('advance', { step: 'submitted' })));
  assert.equal(finals.filter(r => !r.error).length, 1);
  assert.ok((await send('candidate', { index: 1, rejected: true })).error);
  assert.ok((await send('advance', { step: 'refused' })).error);
});

test('restore on the checkout review, exclude other shops and history, retain manual confirmation', async () => {
  const { cfg, send } = worker();
  cfg.auto = false;
  assert.ok(!(await send('arm', { cfg })).error);
  await send('checkout', { time: '18:00', index: 0 });
  for (const path of ['/ct/shop/wrong-shop', '/ct/mypage', '/ct/reservation/history', '/ct/booking/15']) {
    assert.equal((await send('resume', {}, { documentId: 'unrelated', url: site + path })).cfg, undefined);
  }
  const review = { documentId: 'review', url: site + '/ct/review' };
  assert.equal((await send('resume', {}, review)).cfg.auto, false);
  assert.ok((await send('advance', { step: 'submitted' }, review)).error);
});

test('a refusal must be recorded before a slot can be abandoned; restore remaining order after reload', async () => {
  const { cfg, send } = worker();
  await send('arm', { cfg });
  await send('checkout', { time: '18:00', index: 0 });
  assert.ok((await send('candidate', { index: 1, rejected: true })).error);
  await send('advance', { step: 'refused' });
  const next = await send('candidate', { index: 1, rejected: true });
  assert.equal(next.cfg.people, 1);
  assert.equal(next.cfg.visit, cfg.candidates[1].visit);
  assert.equal(next.cfg.index, 1);
  await send('beforeReload');
  const newDoc = { documentId: 'rerender' };
  assert.equal((await send('resume', {}, newDoc)).cfg.index, 1);
  assert.ok((await send('beforeReload', {}, newDoc)).error);
  assert.ok((await send('checkout', { time: '18:00', index: 0 }, newDoc)).error);
  assert.ok(!(await send('checkout', { time: '18:00', index: 1 }, newDoc)).error);
});

test('manual reload during countdown leaves the new document unarmed and free to start', async () => {
  const { cfg, send } = worker();
  cfg.at += 600_000;
  await send('arm', { cfg });
  const reload = { documentId: 'manual-reload' };
  assert.equal((await send('resume', {}, reload)).cfg, undefined);
  assert.ok((await send('checkout', { time: '18:00', index: 0 }, reload)).error);
  assert.ok(!(await send('arm', { cfg }, reload)).error);
});
