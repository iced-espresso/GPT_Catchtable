if (typeof importScripts === 'function') importScripts('route.js');
const shop = 'https://app.catchtable.co.kr/ct/shop/eatanicgarden';
const origin = new URL(shop).origin;
const practice = chrome.runtime.getURL('practice.html');
function shopPath(url) {
  if (url === practice) return new URL(practice).pathname;
  if (!url) return '';
  const parsed = new URL(url);
  const path = parsed.pathname.replace(/\/$/, '');
  return parsed.origin === origin && /^\/ct\/shop\/[^/]+$/.test(path) ? path : '';
}
function boundShop(url, run) {
  return shopPath(url) === run.cfg.shopPath && (url === practice) === run.practice;
}
function allowedCheckout(url, run) {
  if (boundShop(url, run)) return true;
  if (run.practice || !url) return false;
  return ReservationRoutes.checkout(url);
}
let pending = Promise.resolve();
function serial(fn) {
  const job = pending.then(fn);
  pending = job.catch(() => {});
  return job;
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return;
  if (sender.documentLifecycle && sender.documentLifecycle !== 'active') return;
  const tab = sender.tab.id, doc = sender.documentId, url = sender.url;
  if (msg.op === 'prepare') {
    reply({});
    return;
  }
  serial(async () => {
    const { run } = await chrome.storage.session.get('run');
    const owner = run && run.tab === tab && run.doc === doc;
    const now = Date.now();
    if (msg.op === 'practice') {
      if (shopPath(url)) await chrome.tabs.create({ url: practice });
      return {};
    }
    if (msg.op === 'release') {
      if (owner) await chrome.storage.session.remove('run');
      return {};
    }
    if (msg.op === 'arm') {
      const cfg = msg.cfg;
      if (!shopPath(url) || cfg.shopPath !== shopPath(url)) throw Error('선택한 매장 주소가 변경됐습니다.');
      const localAt = cfg.at - (cfg.clockOffsetMs || 0);
      if (!Number.isFinite(localAt) || localAt < now - 3000)
        throw Error('오픈 시각을 다시 입력해 주세요.');
      if (run && run.expires > now)
        throw Error('다른 탭 또는 이 탭에서 이미 대기 중입니다. 기존 대기를 먼저 중지해 주세요.');
      await chrome.storage.session.set({ run: {
        tab, doc, expires: localAt + 120000, cfg: { ...cfg, index: 0 },
        practice: url === practice, phase: 'running', reloaded: false, checkout: null,
      } });
      return {};
    }
    if (msg.op === 'resume') {
      if (!run || run.tab !== tab || run.expires <= now || owner) return {};
      const canRecover = run.phase === 'checkout' ? allowedCheckout(url, run)
        : run.phase === 'reload' && boundShop(url, run) && now - run.reloadAt < 45000;
      if (!canRecover) {
        // A manual navigation ended an unsubmitted pre-selection run. Release that
        // document's lock without starting its countdown early in the new document.
        if (run.phase === 'running') await chrome.storage.session.remove('run');
        return {};
      }
      await chrome.storage.session.set({ run: { ...run, doc, phase: run.checkout ? 'checkout' : 'running' } });
      return { cfg: run.cfg, checkout: run.checkout };
    }
    if (!owner || run.expires <= now) throw Error('이 탭의 예약 대기가 종료됐습니다.');
    if (msg.op === 'advance') {
      if (!run.cfg.auto || run.phase !== 'checkout' || !allowedCheckout(url, run)) throw Error('확정 대기가 해제되었습니다.');
      if (!['seat', 'next', 'submitted', 'refused', 'dismiss'].includes(msg.step)) throw Error('지원하지 않는 단계입니다.');
      if (run.checkout.submitted || run.checkout[msg.step] ||
          (msg.step === 'dismiss') !== !!run.checkout.refused)
        throw Error('이 단계는 이미 한 번 눌렀습니다. 예약 내역을 확인해 주세요.');
      await chrome.storage.session.set({ run: { ...run, checkout: { ...run.checkout, [msg.step]: true } } });
      return {};
    }
    if (!boundShop(url, run)) throw Error('다른 매장으로 이동했습니다.');
    if (msg.op === 'cancelReload' && run.phase === 'reload') {
      await chrome.storage.session.set({ run: { ...run, phase: 'running' } });
      return {};
    }
    if (msg.op === 'candidate') {
      const index = run.cfg.index + 1;
      if (msg.index !== index || !run.cfg.candidates[index] ||
          !(run.phase === 'running' || (run.phase === 'checkout' && msg.rejected && run.checkout.refused && !run.checkout.submitted)))
        throw Error('현재 후보의 예약 상태를 확인해 주세요.');
      const cfg = { ...run.cfg, ...run.cfg.candidates[index], index };
      await chrome.storage.session.set({ run: { ...run, cfg, phase: 'running', checkout: null } });
      return { cfg };
    }
    if (run.phase !== 'running') throw Error('대기 상태가 변경됐습니다. 현재 화면을 확인해 주세요.');
    if (msg.op === 'beforeReload') {
      if (run.reloaded) throw Error('새로고침 기회를 이미 사용했습니다.');
      await chrome.storage.session.set({ run: { ...run, phase: 'reload', reloaded: true, reloadAt: now } });
    } else if (msg.op === 'checkout') {
      if (msg.index !== run.cfg.index) throw Error('대기 중인 후보가 변경됐습니다.');
      await chrome.storage.session.set({ run: { ...run, phase: 'checkout',
        checkout: { time: msg.time, seat: false, next: false, submitted: false } } });
    } else throw Error('지원하지 않는 동작입니다.');
    return {};
  }).then(reply, (e) => reply({ error: e.message }));
  return true;
});
chrome.tabs.onRemoved.addListener((tab) =>
  serial(async () => {
    const { run } = await chrome.storage.session.get('run');
    if (run?.tab === tab) await chrome.storage.session.remove('run');
  }),
);
chrome.action.onClicked.addListener(async (tab) => {
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { op: 'show' });
    if (r?.ok) return;
  } catch {}
  await chrome.tabs.create({ url: shop });
});
chrome.runtime.onInstalled?.addListener((details) => {
  if (details.reason === 'install') chrome.tabs.create({ url: practice });
});
