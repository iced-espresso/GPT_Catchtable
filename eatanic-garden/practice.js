(() => {
  const now = new Date(Date.now() + 9 * 3600000);
  const months = [0, 1].map(
    (i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 10)),
  );
  const visit = months[1].toISOString().slice(0, 10);
  document.body.dataset.visit = visit;
  const stage = document.querySelector('#stage'),
    book = document.querySelector('#book');
  let month = 0,
    day = 0,
    party = 1,
    slot = '',
    chosen = false;
  function b(label, fn) {
    const el = document.createElement('button');
    el.textContent = label;
    el.onclick = fn;
    return el;
  }
  function wrap(tag, txt) {
    const e = document.createElement(tag);
    e.textContent = txt;
    return e;
  }
  function monthName(d) {
    return d.getUTCFullYear() + '년 ' + (d.getUTCMonth() + 1) + '월';
  }
  function form() {
    stage.replaceChildren();
    stage.setAttribute('role', 'dialog');
    stage.setAttribute('aria-label', '예약 선택');
    const date = months[month],
      header = wrap('header', '');
    header.append(wrap('strong', monthName(date)));
    if (!month)
      header.append(
        b('다음 달', () => {
          month = 1;
          day = 0;
          form();
        }),
      );
    const grid = wrap('div', '');
    grid.className = 'grid';
    for (let i = 1; i <= 28; i++) {
      const btn = b('' + i, () => {
        day = i;
        form();
      });
      btn.setAttribute('aria-label', monthName(date) + ' ' + i + '일');
      btn.setAttribute('aria-selected', String(i === day));
      grid.append(btn);
    }
    const persons = wrap('div', '');
    persons.className = 'options';
    for (const n of [1, 2, 3]) {
      const el = b(n + '명', () => {
        party = n;
        form();
      });
      el.setAttribute('aria-pressed', String(party === n));
      persons.append(el);
    }
    stage.append(header, grid, wrap('h3', '인원'), persons, wrap('h3', '예약 가능 시간'));
    if (month === 1 && day === 10 && party === 2) {
      const sold = b('18:00', () => {});
      sold.disabled = true;
      stage.append(
        sold,
        b('오후 6:30', () => {
          slot = '18:30';
          review();
        }),
      );
    } else if (day) {
      stage.append(wrap('p', '예약 가능한 시간이 없습니다'));
    }
  }
  function review() {
    stage.replaceChildren(
      wrap('h2', '예약 정보 확인'),
      wrap('p', '이타닉 가든'),
      wrap('p', monthName(months[1]) + ' ' + day + '일 · ' + party + '명 · ' + slot),
      wrap('p', '총 결제 금액 0원'),
      b('예약 확정하기', () => {
        if (chosen) return;
        chosen = true;
        stage.replaceChildren(
          wrap('h2', '예약이 확정되었습니다'),
          wrap('p', '이타닉 가든'),
          wrap('p', monthName(months[1]) + ' ' + day + '일 · ' + party + '명 · ' + slot),
          wrap('p', '모의 예약입니다.'),
        );
      }),
    );
  }
  book.onclick = () => {
    book.hidden = true;
    form();
  };
})();
