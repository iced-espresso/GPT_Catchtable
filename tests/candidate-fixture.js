// Offline shop surface. Only user-visible controls drive changes and record attempts.
const stage = document.querySelector('#stage');
const mode = location.search.slice(1);
const month = new Date();
month.setUTCDate(1);
month.setUTCMonth(month.getUTCMonth() + 1);
const prefix = month.toISOString().slice(0, 7);
const dates = [10, 11, 12].map(n => prefix + '-' + n);
const heading = month.getUTCFullYear() + '년 ' + (month.getUTCMonth() + 1) + '월';
const events = [];
let day = 0;
let people = 2;
let generation = 0;
const button = (name, fn) => {
  const el = document.createElement('button');
  el.textContent = name;
  el.onclick = fn;
  return el;
};
function log(value) {
  events.push(value);
}
function setDate(i) {
  day = i;
  log('day:' + i);
  selection();
}
function setParty(n) {
  people = n;
  log('party:' + n);
  selection();
}
function populate() {
  const slots = document.querySelector('#slots');
  slots.removeAttribute('aria-busy');
  slots.setAttribute('role', 'region');
  slots.setAttribute('aria-label', dates[day] + ' · ' + people + '명 예약 가능 시간');
  slots.replaceChildren();
  const soldOut = mode === 'exhausted' || (mode === 'ordered' && day === 0);
  if (soldOut) {
    const empty = document.createElement('p');
    empty.textContent = '예약 가능한 시간이 없습니다';
    slots.append(empty);
  } else {
    const el = button('18:30', () => {
      log('slot:' + day + '/' + people);
      if (mode === 'pending') return;
      if (mode === 'contested' && day === 0) {
        stage.innerHTML = '<h2>예약 마감</h2><p>테스트 식당</p><p id="detail"></p><p>선택한 좌석이 이미 마감되었습니다.</p>';
        stage.querySelector('#detail').textContent = detail();
        stage.append(button('확인', () => { log('dismiss'); calendar(); }));
        return;
      }
      if (mode === 'seats' || mode === 'priced-seat') chooseSeat();
      else review();
    });
    slots.append(el);
  }
}
function selection() {
  const epoch = ++generation;
  for (const [i, el] of [...document.querySelectorAll('#days button')].entries()) {
    el.setAttribute('aria-selected', String(i === day));
  }
  for (const el of document.querySelectorAll('#party button')) {
    el.setAttribute('aria-pressed', String(el.textContent === people + '명'));
  }
  const slots = document.querySelector('#slots');
  if (mode === 'stale-clone' && events.length) {
    slots.replaceChildren(button('17:45', () => log('STALE-CLONE')));
    setTimeout(() => { if (epoch === generation) populate(); }, 220);
  } else if (mode === 'stale' && events.length) {
    slots.setAttribute('aria-busy', 'true');
    setTimeout(() => { if (epoch === generation) populate(); }, 500);
  } else populate();
}
function calendar() {
  stage.innerHTML = '<h2>예약 선택</h2><header><strong></strong></header><div id="days"></div><h3>인원</h3><div id="party"></div><section><h3>예약 가능 시간</h3><div id="slots"></div></section>';
  stage.querySelector('strong').textContent = heading;
  dates.forEach((iso, i) => {
    const el = button(String(10 + i), () => setDate(i));
    el.setAttribute('aria-label', iso);
    stage.querySelector('#days').append(el);
  });
  for (const n of [1, 2]) stage.querySelector('#party').append(button(n + '명', () => setParty(n)));
  selection();
  if (mode === 'stale-clone') {
    document.querySelector('#slots').replaceChildren(button('17:45', () => log('STALE-CLONE')));
  }
  if (mode === 'stale') {
    document.querySelector('#slots').replaceChildren(button('18:30', () => log('STALE')));
  }
}
function detail() {
  return heading + ' ' + (10+day) + '일 · ' + people + '명 · 18:30';
}
function chooseSeat() {
  stage.innerHTML = '<h2>좌석 선택</h2><p>테스트 식당</p><p id="detail"></p><div id="seats"></div>';
  document.querySelector('#detail').textContent = detail();
  const group = stage.querySelector('#seats');
  if (mode === 'priced-seat') group.append(button('룸 (추가금 50,000원)', () => log('PAID-SEAT')));
  else for (const seat of ['홀', '바']) group.append(button(seat, () => { log('seat:' + seat); review(); }));
}
function review() {
  stage.innerHTML = '<h2>예약 정보 확인</h2><p>테스트 식당</p><p id="detail"></p><p>총 결제 금액 0원</p>';
  document.querySelector('#detail').textContent = detail();
  if (mode === 'informational-title') stage.querySelector('h2').textContent = '예약 확정 안내';
  const form = document.createElement('section');
  form.append(...stage.childNodes);
  stage.append(form);
  if (mode === 'conflicting-total') {
    const total = document.createElement('p');
    total.textContent = '최종 결제 금액 120,000원';
    stage.append(total);
  }
  form.append(button('예약 확정하기', () => {
    log('final:' + day + '/' + people);
    if (mode === 'pending-final') return;
    stage.innerHTML = '<h2>예약이 확정되었습니다</h2><p>테스트 식당</p><p id="detail"></p>';
    document.querySelector('#detail').textContent = detail();
  }));
}
window.fixture = {events, dates};
calendar();
