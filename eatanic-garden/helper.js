(() => {
  'use strict';
  const U = ReservationUI;
  const clock = ReservationClock;
  const practice = location.href === chrome.runtime.getURL('practice.html');
  const origin = 'https://app.catchtable.co.kr';
  const path = () => location.pathname.replace(/\/$/, '');
  const shopRoute = () => location.origin === origin && /^\/ct\/shop\/[^/]+$/.test(path());
  const inShop = (cfg) => (practice || shopRoute()) && (!cfg || cfg.shopPath === path());
  const checkoutRoute = (cfg) => cfg && ReservationRoutes.checkout(location.href);
  let mountedPath;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const kstDay = (t) => new Date(t + 9 * 3600000).toISOString().slice(0, 10);
  const busy =
    /접속\s*대기\s*(중|인원|순번)|대기\s*순번|대기열에|요청이\s*(너무\s*)?많|비정상적인\s*접근|사람인지\s*확인|자동\s*입력\s*방지|로봇이\s*아닙니다|보안\s*문자\s*입력|verify you are human|too many requests/i;
  let panel,
    ui,
    active,
    initBusy = false;

  async function send(op, cfg, more = {}) {
    const r = await chrome.runtime.sendMessage({ op, cfg, ...more });
    if (r?.error) throw Error(r.error);
    return r || {};
  }
  function status(s) {
    if (ui) ui.querySelector('#status').textContent = s;
  }
  function buttons(on) {
    if (!ui) return;
    ui.querySelector('fieldset').disabled = on;
    ui.querySelector('#start').disabled = on;
    ui.querySelector('#stop').disabled = !on;
    ui.querySelector('#check').disabled = on;
    ui.querySelector('#sync').disabled = on;
  }
  function validate() {
    const val = (id) => ui.querySelector('#' + id).value.trim();
    const shopName = val('shopName') || U.shopName();
    if (path() !== mountedPath || !shopName || !inShop() || !U.matchesShop({ shopName, shopPath: path() }))
      throw Error('매장 화면의 상호와 입력한 매장 이름이 일치하는지 확인해 주세요.');
    const now = clock.now();
    const open = val('opens');
    const at = open ? Date.parse(open + '+09:00') : now;
    if (!Number.isFinite(at) || (open && at <= now))
      throw Error('한국 시각으로 미래의 오픈 일시를 입력하거나, 지금 시작하려면 비워 주세요.');
    const lines = val('candidates').split(/\r?\n/).map(row => row.trim()).filter(Boolean);
    const candidates = [{ visit: val('visit'), people: Number(val('people')) }];
    for (const [i, line] of lines.entries()) {
      const match = /^(\d{4}-\d{2}-\d{2})(?:\s*[,，]\s*|\s+)(\d{1,2})명?$/.exec(line);
      if (!match) throw Error('추가 후보 ' + (i + 1) + '행을 YYYY-MM-DD, 인원 형식으로 입력해 주세요.');
      candidates.push({ visit: match[1], people: Number(match[2]) });
    }
    const seen = new Set();
    for (const [i, candidate] of candidates.entries()) {
      const { visit, people } = candidate;
      const date = Date.parse(visit + 'T00:00:00Z');
      if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== visit || visit < kstDay(at))
        throw Error('후보 ' + (i + 1) + '의 방문일을 오픈일 이후 또는 당일의 실제 날짜로 입력해 주세요.');
      if (!Number.isInteger(people) || people < 1 || people > 20)
        throw Error('후보 ' + (i + 1) + '의 인원은 1~20명으로 입력해 주세요.');
      const key = visit + '/' + people;
      if (seen.has(key)) throw Error('날짜와 인원이 같은 후보가 중복되었습니다.');
      seen.add(key);
    }
    const times = val('times') ? val('times').split(/[,，\n]+/).map(t => U.clock(t.trim())) : [];
    if (times.some(t => !t)) throw Error('선호 시간을 18:00, 18:30 형식으로 입력해 주세요.');
    const auto = ui.querySelector('#auto').checked;
    const rawCap = val('cap'),
      cap = Number(rawCap);
    if (auto && (!/^\d+$/.test(rawCap) || !Number.isSafeInteger(cap) || cap < 0))
      throw Error('자동 확정에 사용할 총 예약금 한도를 원 단위로 입력해 주세요.');
    return {
      at,
      ...candidates[0],
      index: 0,
      candidates,
      shopPath: path(),
      shopName,
      clockOffsetMs: clock.offsetMs,
      auto,
      cap,
      times: [...new Set(times)],
      refresh: ui.querySelector('#reload').checked,
    };
  }
  function display(cfg) {
    const set = (id, v) => (ui.querySelector('#' + id).value = v);
    set('opens', new Date(cfg.at + 9 * 3600000).toISOString().slice(0, 19));
    set('shopName', cfg.shopName);
    set('visit', cfg.candidates[0].visit);
    set('people', cfg.candidates[0].people);
    set('candidates', cfg.candidates.slice(1).map(c => c.visit + ', ' + c.people).join('\n'));
    set('times', cfg.times.join(', '));
    ui.querySelector('#reload').checked = cfg.refresh;
    ui.querySelector('#auto').checked = cfg.auto;
    set('cap', cfg.cap);
  }
  async function finish(s, msg) {
    if (s !== active || s.ending) return;
    s.ending = true;
    status(msg);
    try {
      await send('release');
    } catch {
      status(msg + ' · 대기 해제 응답을 확인하지 못했습니다.');
    } finally {
      if (active === s) {
        active = null;
        buttons(false);
      }
    }
  }
  function changeOrTimeout(ms) {
    return new Promise((resolve) => {
      const observer = new MutationObserver(end);
      const timer = setTimeout(end, ms);
      function end() {
        clearTimeout(timer);
        observer.disconnect();
        resolve();
      }
      observer.observe(document.body, {
        subtree: true, childList: true, characterData: true, attributes: true,
      });
    });
  }
  async function drive(cfg, resumed = false, checkout = null) {
    const s = { cfg, checkout, ending: false };
    active = s;
    buttons(true);
    let index = cfg.index || 0;
    const base = new Date(kstDay(cfg.at) + 'T00:00:00Z');
    const until = cfg.at + 120000;
    const now = ReservationClock.now;
    let opened = false, refreshed = resumed, tappedDay = false, tappedParty = false, tappedSeat = false;
    const months = new Set();
    let staleSlotLabels = new Set(), staleSoldLabel = '', staleDay = false, staleParty = false;
    let priorReview = {};
    const fingerprint = (el) => el ? [U.text(el), el.getAttribute('aria-label'), el.title].join('|') : '';
    function clearPreviousInventory() {
      staleSlotLabels.clear();
      staleSoldLabel = '';
      staleDay = staleParty = false;
    }
    const describe = () => (index + 1) + '/' + cfg.candidates.length + ' · ' + cfg.visit + ' · ' + cfg.people + '명';
    const onRoute = () => inShop(cfg) || (!!s.checkout && checkoutRoute(cfg));
    function checkPage() {
      if (active !== s || s.ending) throw Error('중지했습니다.');
      if (!onRoute()) throw Error('예약을 시작한 매장 또는 예약 절차를 벗어났습니다.');
      if (document.hidden) throw Error('탭이 백그라운드에 있습니다. 현재 화면에서 직접 진행해 주세요.');
      if (busy.test(document.body.innerText))
        throw Error('사이트에 접속 대기 또는 요청 제한 안내가 표시되었습니다. 해당 안내를 따라 주세요.');
      if (now() >= until) throw Error('대기 시간이 끝났습니다. 예약 내역을 확인해 주세요.');
    }
    const wake = () => changeOrTimeout(now() - cfg.at < 500 ? 24 : 500);
    function rememberInventory(root) {
      // A selected-day highlight may change before the site's old time buttons are replaced.
      // A button or sold-out notice already visible for the previous choice is ambiguous.
      staleSlotLabels = new Set(U.slotControls(root, cfg.times, false).map(fingerprint));
      staleSoldLabel = fingerprint(U.unavailable(root, cfg));
      staleDay = !!U.calendar(root, cfg.visit, base).unavailable;
      staleParty = !!U.partyUnavailable(root, cfg.people);
    }
    function selected(root) {
      const cal = U.calendar(root, cfg.visit, base), p = U.party(root, cfg.people);
      const summary = U.summary(root, cfg);
      const isSelected = (el) => {
        if (!el) return summary;
        if (U.marked(el)) return true;
        // Explicit false states take precedence over a textual summary.
        if (el.matches('[aria-selected=false],[aria-pressed=false],[aria-checked=false],[data-selected=false]')) return false;
        return summary;
      };
      return { cal, p, dayOK: isSelected(cal.day), partyOK: isSelected(p) };
    }
    async function nextCandidate(rejected = false) {
      if (index + 1 >= cfg.candidates.length) {
        await finish(s, '모든 후보가 마감되어 예약 시도를 마쳤습니다.');
        return false;
      }
      clearPreviousInventory();
      const r = await send('candidate', undefined, { index: index + 1, rejected });
      checkPage();
      cfg = r.cfg;
      s.cfg = cfg;
      index = cfg.index;
      s.checkout = null;
      priorReview = {};
      tappedDay = tappedParty = tappedSeat = false;
      months.clear();
      status(describe() + ' 후보를 확인합니다.');
      return true;
    }
    async function advance(c, step, review) {
      await send('advance', undefined, { step });
      checkPage();
      const fresh = U.checkout(cfg, c.time);
      const kind = step === 'submitted' ? 'final' : step;
      if (fresh[kind] !== review[kind] || (step === 'dismiss' && fresh.rejected !== review.rejected) ||
          (step === 'submitted' && fresh.amount !== review.amount))
        throw Error('예약 정보가 바뀌었습니다. 화면에서 확인해 주세요.');
      c[step] = true;
      U.click(fresh[kind]);
    }
    try {
      let prepared = false;
      while (!resumed && now() < cfg.at) {
        if (active !== s || s.ending) return;
        if (!inShop(cfg)) throw Error('예약을 시작한 매장을 벗어났습니다.');
        const left = cfg.at - now();
        status('오픈까지 ' + Math.ceil(left / 1000).toLocaleString() + '초 · ' + describe());
        if (!prepared && left <= 2000) {
          prepared = true;
          void send('prepare').catch(() => {});
        }
        await wait(Math.max(1, Math.min(450, cfg.at - now())));
      }
      while (active === s && !s.ending) {
        checkPage();
        if (s.checkout) {
          const c = s.checkout;
          if (!cfg.auto) {
            await finish(s, c.time + ' 선택 이후에는 화면에서 직접 확정해 주세요.');
            return;
          }
          const review = U.checkout(cfg, c.time);
          if (review.done) {
            await finish(s, '예약 완료 표시를 확인했습니다. ' + describe() + ' · ' + c.time);
            return;
          }
          if (c.submitted) {
            status('확정 버튼을 한 번 눌렀습니다. 예약 결과나 인증 안내를 기다립니다.');
          } else if (c.refused || (review.rejected && review.rejected !== priorReview.rejected)) {
            if (!c.refused) {
              await send('advance', undefined, { step: 'refused' });
              checkPage();
              c.refused = true;
              continue;
            }
            if (index + 1 >= cfg.candidates.length) {
              await finish(s, '모든 후보가 마감되어 예약 시도를 마쳤습니다.');
              return;
            }
            if (review.dismiss && !c.dismiss) {
              await advance(c, 'dismiss', review);
              continue;
            }
            const root = inShop(cfg) && U.matchesShop(cfg) && U.pane(base);
            const calendar = root && U.calendar(root, cfg.visit, base);
            if (root && !U.loading(root) && (calendar.day || calendar.unavailable || calendar.month || U.party(root, cfg.people))) {
              if (!await nextCandidate(true)) return;
              continue;
            }
            status('선택한 시간이 마감되었습니다. 같은 매장 예약 달력으로 돌아오면 다음 후보를 확인합니다.');
          } else if (review.final && review.final !== priorReview.final) {
            if (review.amount > cfg.cap)
              throw Error('총 결제액 ' + review.amount.toLocaleString() + '원이 지정 한도를 넘습니다. 자동 확정을 중지했습니다.');
            await advance(c, 'submitted', review);
            continue;
          } else if (review.seat && !c.seat && review.seat !== priorReview.seat) {
            await advance(c, 'seat', review);
            continue;
          } else if (review.next && !c.next && review.next !== priorReview.next) {
            await advance(c, 'next', review);
            continue;
          } else {
            status(describe() + ' · ' + c.time + ' 선택 후 결과를 기다립니다. 동의·인증이 표시되면 직접 진행해 주세요.');
          }
          await wake();
          continue;
        }
        if (!inShop(cfg) || !U.matchesShop(cfg)) {
          status('선택한 매장 이름이 표시되기를 기다립니다.');
          await wake();
          continue;
        }
        const root = U.pane(base);
        if (root && U.loading(root)) {
          // Wait for the visible loading cycle to finish before using the new results.
          clearPreviousInventory();
          await wake();
          continue;
        }
        const open = !root && !opened && U.opener(cfg);
        if (open) {
          opened = true;
          U.click(open);
          continue;
        }
        if (U.preopen(root || document)) {
          if (cfg.refresh && !refreshed) {
            refreshed = true;
            await send('beforeReload');
            checkPage();
            if (U.matchesShop(cfg) && U.preopen(U.pane(base) || document)) {
              location.reload();
              return;
            }
            await send('cancelReload');
            continue;
          }
          status('예약 오픈 전 표시가 바뀌기를 기다립니다.');
          await wake();
          continue;
        }
        if (!root) {
          status('예약 달력이 열리기를 기다립니다.');
          await wake();
          continue;
        }
        const { cal, p, dayOK, partyOK } = selected(root);
        if (dayOK && partyOK) {
          const slot = U.slot(root, cfg.times, cfg);
          const freshSlot = (el) => !staleSlotLabels.has(fingerprint(el)) || U.resultsMatch(root, el, cfg);
          if (slot && freshSlot(slot.el)) {
            priorReview = U.checkout(cfg, slot.time);
            if (priorReview.done || priorReview.final || priorReview.rejected)
              throw Error('이미 예약 결과 또는 확정 화면이 표시되어 있습니다. 현재 예약을 확인해 주세요.');
            await send('checkout', undefined, { time: slot.time, index });
            checkPage();
            const live = U.pane(base) === root && U.matchesShop(cfg) && !U.loading(root) &&
              !U.preopen(root) && U.slot(root, cfg.times, cfg);
            const selection = live && selected(root);
            if (live?.el !== slot.el || live.time !== slot.time || !freshSlot(live.el) || !selection.dayOK || !selection.partyOK)
              throw Error('날짜·인원 또는 좌석 표시가 변경되었습니다. 화면을 확인해 주세요.');
            s.checkout = { time: live.time, next: false, submitted: false, seat: false };
            U.click(live.el);
            if (!cfg.auto) {
              await finish(s, live.time + ' 시간 버튼을 눌렀습니다. 다음 화면에서 직접 확정해 주세요.');
              return;
            }
            continue;
          }
          const seat = !slot && !tappedSeat && U.seat(root);
          if (seat) {
            tappedSeat = true;
            rememberInventory(root);
            U.click(seat);
            continue;
          }
          const sold = !slot && U.unavailable(root, cfg);
          const soldContext = sold && U.resultsContext(root, sold, cfg);
          if (sold && soldContext !== false && (fingerprint(sold) !== staleSoldLabel || soldContext === true)) {
            if (!await nextCandidate()) return;
            continue;
          }
        } else if ((cal.unavailable && partyOK && !staleDay) || (U.partyUnavailable(root, cfg.people) && dayOK && !staleParty)) {
          if (!await nextCandidate()) return;
          continue;
        } else if (!dayOK && (cal.prev || cal.next) && !months.has(cal.month) && months.size < 12) {
          months.add(cal.month);
          rememberInventory(root);
          U.click(cal.prev || cal.next);
          continue;
        } else if (!dayOK && cal.day && !tappedDay) {
          tappedDay = true;
          rememberInventory(root);
          U.click(cal.day);
          continue;
        } else if (!partyOK && p && !tappedParty && (dayOK || cal.unavailable || !cal.day)) {
          tappedParty = true;
          rememberInventory(root);
          U.click(p);
          continue;
        }
        status(describe() + ' · 날짜·인원·시간의 선택 가능 여부를 기다립니다.');
        await wake();
      }
    } catch (e) {
      await finish(s, e.message);
    }
  }

  function mount(recovered = null) {
    mountedPath = path();
    panel = document.createElement('div');
    panel.id = 'eatanic-local-helper';
    panel.style.cssText = 'all:initial;position:fixed;right:12px;top:12px;z-index:2147483647;';
    document.documentElement.append(panel);
    ui = panel.attachShadow({ mode: 'open' });
    ui.innerHTML =
      '<style>' +
      ':host{color-scheme:light;font-family:system-ui,sans-serif}*{box-sizing:border-box}details{background:#fffefa;color:#172c25;width:min(322px,calc(100vw - 24px));border:1px solid #a9bcb2;border-radius:12px;box-shadow:0 5px 22px #12271b27;font:14px/1.4 system-ui,sans-serif;max-height:94vh;overflow:auto}details:not([open]){width:auto}summary{cursor:pointer;font-weight:700;padding:11px 14px}section{padding:0 14px 12px}fieldset{border:0;padding:0;margin:0}label{display:block;margin:7px 0}input,textarea{width:100%;font:inherit;color:#16251f;background:white;border:1px solid #b6c3bc;border-radius:5px;padding:6px}textarea{resize:vertical}input[type=checkbox]{width:auto}button{font:inherit;cursor:pointer;border:1px solid #b6c3bc;border-radius:6px;background:white;padding:6px 9px;color:#172c25}button:disabled{opacity:.45;cursor:default}#start{background:#245645;color:white}.row{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}#status{white-space:pre-wrap;margin:10px 0 0;color:#184a36}small{display:block;color:#52635b}</style>' +
      '<details open><summary>캐치테이블 예약 도우미</summary><section><fieldset>' +
      '<label>매장 이름<input id="shopName" placeholder="화면에 표시된 상호"></label>' +
      '<label>예약 오픈 일시 · 한국 시각<input id="opens" type="datetime-local" step="1"></label><small>비워 두면 지금 시작합니다.</small><button id="sync" type="button">서버 시각 확인</button><small id="clockInfo">PC 시계 기준</small>' +
      '<label>첫 번째 후보 · 방문일<input id="visit" type="date"></label><label>예약 인원<input id="people" type="number" min="1" max="20" value="2"></label>' +
      '<label>추가 후보 · 위에서부터 순서대로<textarea id="candidates" rows="3" placeholder="2027-01-10, 1&#10;2027-01-11, 2"></textarea></label><small>한 줄에 방문일, 인원을 입력하세요. 같은 날도 인원이 다르면 별도 후보입니다.</small>' +
      '<label>선호 시간 · 비우면 가능한 시간<input id="times" placeholder="18:00, 18:30"></label>' +
      '<label><input id="reload" type="checkbox" checked> 정각에 열리지 않으면 즉시 새로고침 1회</label>' +
      '<label><input id="auto" type="checkbox" checked> 조건 일치 시 예약·결제 자동 확정</label><label>일행 전체 결제 한도 (원)<input id="cap" type="number" min="0" step="1" value="0"></label></fieldset>' +
      '<div class="row"><button id="check">화면 점검</button><button id="start">시작</button><button id="stop" disabled>중지</button></div>' +
      '<div class="row"><button id="practice">연습 화면 열기</button></div><p id="status" role="status">희망 방문일과 시간대를 입력해 주세요.</p>' +
      '</section></details>';
    const currentUI = ui;
    const nameInput = ui.querySelector('#shopName');
    nameInput.value = U.shopName();
    nameInput.addEventListener('focus', () => {
      if (!nameInput.value) nameInput.value = U.shopName();
    });
    const sync = ui.querySelector('#sync');
    sync.hidden = practice;
    sync.onclick = async () => {
      if (active || initBusy || !inShop()) return;
      initBusy = true;
      sync.disabled = true;
      ui.querySelector('#start').disabled = true;
      const info = ui.querySelector('#clockInfo');
      info.textContent = '현재 매장의 응답 시각을 확인하고 있습니다.';
      try {
        const { offsetMs, uncertaintyMs } = await clock.measure();
        info.textContent = 'PC 대비 ' + (offsetMs >= 0 ? '+' : '') + Math.round(offsetMs) +
          'ms 보정 · 추정 오차 ±' + Math.ceil(uncertaintyMs) + 'ms';
      } catch (e) {
        info.textContent = e.message;
      } finally {
        initBusy = false;
        if (ui === currentUI) {
          sync.disabled = false;
          ui.querySelector('#start').disabled = false;
        }
      }
    };
    ui.querySelector('#practice').onclick = () => send('practice').catch((e) => status(e.message));
    ui.querySelector('#check').onclick = () => {
      try {
        const base = new Date(kstDay(Date.now()) + 'T00:00:00Z'),
          root = U.pane(base);
        if (root) {
          const visit = ui.querySelector('#visit').value,
            people = Number(ui.querySelector('#people').value);
          const cal = visit && U.calendar(root, visit, base);
          status(
            [
              '예약 선택 창을 인식했습니다.',
              cal?.day
                ? '방문일 버튼을 찾았습니다.'
                : cal?.next
                  ? '다음 달 버튼을 찾았습니다.'
                  : '방문일 버튼이 아직 식별되지 않았습니다.',
              U.party(root, people)
                ? people + '명 버튼을 찾았습니다.'
                : '인원 버튼이 아직 식별되지 않았습니다.',
            ].join(' '),
          );
        } else
          status(
            U.opener({ shopName: nameInput.value.trim() || U.shopName(), shopPath: path() })
              ? '현재 매장의 예약하기 버튼을 찾았습니다.'
              : '매장 이름과 예약하기 버튼을 함께 읽지 못했습니다. 로그인 후 해당 매장 화면에서 다시 점검해 주세요.',
          );
      } catch (e) {
        status(e.message);
      }
    };
    ui.querySelector('#start').onclick = async () => {
      if (active || initBusy) return;
      initBusy = true;
      try {
        const cfg = validate();
        await send('arm', cfg);
        if (!inShop(cfg) || ui !== currentUI || !U.matchesShop(cfg)) {
          await send('release');
          throw Error('매장 화면이 변경되었습니다. 현재 매장을 확인하세요.');
        }
        void drive(cfg);
      } catch (e) {
        status(e.message);
      } finally {
        initBusy = false;
      }
    };
    ui.querySelector('#stop').onclick = () => {
      if (active) void finish(active, '중지했습니다.');
    };
    if (practice) {
      ui.querySelector('#practice').hidden = true;
      const visit = document.body.dataset.visit;
      ui.querySelector('#visit').value = visit;
      ui.querySelector('#people').value = '1';
      ui.querySelector('#candidates').value = visit + ', 2';
      ui.querySelector('#times').value = '18:00, 18:30';
      status('연습 화면입니다. 시작을 누르면 모의 좌석을 선택합니다.');
    }
    // A restored run owns this document before a new Start can be accepted.
    ui.querySelector('#start').disabled = true;
    (recovered ? Promise.resolve(recovered) : send('resume'))
      .then((r) => {
        if (currentUI !== ui) return;
        if (r.cfg && (inShop(r.cfg) || (r.checkout && checkoutRoute(r.cfg)))) {
          clock.restore(r.cfg.clockOffsetMs || 0);
          display(r.cfg);
          void drive(r.cfg, true, r.checkout);
        } else {
          ui.querySelector('#start').disabled = false;
        }
      })
      .catch((e) => status(e.message));
  }
  function route() {
    if (panel && path() !== mountedPath && !initBusy) {
      if (active?.checkout && (inShop(active.cfg) || checkoutRoute(active.cfg))) return;
      if (active) void finish(active, '매장 화면을 벗어나 중지했습니다.');
      panel.remove();
      panel = null;
      ui = null;
      clock.reset();
    }
    if (inShop() && !panel) mount();
  }
  chrome.runtime.onMessage.addListener((m, _, reply) => {
    if (m.op === 'show') {
      route();
      if (ui) ui.querySelector('details').open = true;
      reply({ ok: !!ui });
    }
  });
  function startPage() {
    if (inShop()) route();
    else
      send('resume')
        .then((r) => {
          if (r.cfg && r.checkout && !panel) mount(r);
        })
        .catch(() => {});
    // Detect SPA navigation. This timer only compares the current local URL.
    setInterval(route, 1000);
  }
  // A server-rendered button may exist before the site's scripts attach its click handler.
  // Resume after the page's DOM-ready handlers, without waiting for images or window.load.
  const navigation = performance.getEntriesByType('navigation')[0];
  if (document.readyState === 'loading' ||
      (document.readyState === 'interactive' && navigation?.domContentLoadedEventStart === 0)) {
    document.addEventListener('DOMContentLoaded', () => setTimeout(startPage, 0), { once: true });
  } else startPage();
})();
