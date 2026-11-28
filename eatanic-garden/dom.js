// Only rendered labels and ordinary page controls are inspected.
const ReservationUI = (() => {
  const semantic =
    'button, a[href], input[type=radio], [role=button], [role=option], [role=radio], [role=gridcell], [role=tab], label[for]';
  const textTags = 'button,a,span,div,p,li,td,th,label,h1,h2,h3,h4,strong,time,[aria-label],[role]';
  const normalize = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const text = (e) => normalize(e.innerText ?? e.textContent);
  const labels = (e) => [
    ...new Set([e.getAttribute('aria-label'), text(e), e.title].map(normalize).filter(Boolean)),
  ];
  const visible = (e) =>
    e.isConnected &&
    e.getClientRects().length > 0 &&
    !e.closest('[hidden],[inert],[aria-hidden=true]') &&
    (typeof e.checkVisibility === 'function'
      ? e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      : getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).opacity !== '0');
  const blocked =
    /예약\s*(?:불가|마감)|매진|마감|빈자리\s*알림|대기\s*신청|선택\s*불가|휴무|준비\s*중/;
  const disabled = (e) =>
    !!e.closest(
      ':disabled,[aria-disabled=true],[inert],[data-disabled=true],.disabled,.soldout,.sold-out',
    ) || getComputedStyle(e).pointerEvents === 'none';
  const selectedState =
    ':checked,[aria-checked=true],[aria-pressed=true],[aria-selected=true],[data-selected=true],[data-state=checked],[data-state=selected],.selected,.is-selected';
  function marked(el) {
    if (el.matches(selectedState)) return true;
    if (el.matches('label') && el.control?.checked) return true;
    return !!el.querySelector('input[type=radio]:checked,input[type=checkbox]:checked');
  }
  function control(e) {
    const explicit = e.closest(semantic);
    if (explicit) return explicit;
    // A few mobile web controls are styled clickable divs.
    for (let n = e; n && n !== document.body; n = n.parentElement) {
      if (
        (n.tabIndex >= 0 ||
          n.hasAttribute('onclick') ||
          getComputedStyle(n).cursor === 'pointer') &&
        n.getBoundingClientRect().height <= 150 &&
        text(n).length < 100
      ) {
        if (
          n.parentElement &&
          getComputedStyle(n.parentElement).cursor === 'pointer' &&
          text(n.parentElement) === text(n) &&
          n.parentElement.getBoundingClientRect().height <= 150
        )
          continue;
        return n;
      }
    }
    return null;
  }
  function candidates(root, match, includeUnavailable = false) {
    const found = new Set();
    for (const e of root.querySelectorAll(textTags)) {
      if (e.childElementCount > 12 || !labels(e).some(match) || !visible(e)) continue;
      const c = control(e);
      if (
        !c ||
        !root.contains(c) ||
        !visible(c) ||
        (!includeUnavailable && (disabled(c) || blocked.test(labels(c).join(' '))))
      )
        continue;
      if (labels(c).some(match)) found.add(c);
    }
    return [...found];
  }
  function unique(items, kind) {
    if (items.length > 1) throw Error(kind + ' 후보가 여러 개입니다. 화면에서 직접 선택해 주세요.');
    return items[0] || null;
  }
  function normDay(s) {
    return normalize(s)
      .replace(/\s*\(?[일월화수목금토](?:요일)?\)?$/, '')
      .trim();
  }
  function fullDay(s) {
    const found = normDay(s).match(
      /^(\d{4})\s*(?:년|[./-])\s*(\d{1,2})\s*(?:월|[./-])\s*(\d{1,2})\s*(?:일|\.)?$/,
    );
    return found ? found.slice(1).map(Number).join('-') : '';
  }
  const soldLabel = /예약\s*(?:마감|불가)|매진|마감|휴무|만석|선택\s*불가/;
  const unavailableControl = (e) => e.matches(':disabled,[aria-disabled=true],[data-disabled=true]') ||
    !!e.closest('.soldout,.sold-out') || soldLabel.test(labels(e).join(' '));
  const dateLabel = (s) => fullDay(s.replace(/\s*[·(\[]?\s*(?:예약\s*(?:불가|마감)|매진|마감|휴무|만석)\s*[)\]]?$/, ''));
  function monthValue(s, base) {
    const m = normalize(s).match(/^(?:(\d{4})\s*(?:년|[.-])\s*)?(\d{1,2})\s*월?\.?$/);
    if (!m || (!m[1] && !s.includes('월')) || +m[2] < 1 || +m[2] > 12) return null;
    const year = m[1] ? +m[1] : base.getUTCFullYear() + (+m[2] < base.getUTCMonth() + 1 ? 1 : 0);
    return year * 12 + +m[2] - 1;
  }
  function monthHeaders(root, base) {
    return [
      ...root.querySelectorAll('span,div,p,strong,b,h1,h2,h3,h4,button,caption,legend,time'),
    ].filter((e) => {
      if (e.childElementCount > 3 || monthValue(text(e), base) === null || !visible(e))
        return false;
      return ![...e.children].some((ch) => text(ch) === text(e));
    });
  }
  function pane(base) {
    const dialogs = [
      ...document.querySelectorAll('dialog[open],[role=dialog],[aria-modal=true]'),
    ].filter(visible);
    if (dialogs.length) return dialogs[dialogs.length - 1];
    // A drawer without dialog semantics must actually contain calendar and party controls.
    for (const h of monthHeaders(document, base)) {
      for (let n = h.parentElement; n && n !== document.body; n = n.parentElement) {
        if (n.id === 'root' || n.tagName === 'MAIN') break;
        if (
          n.querySelectorAll('button,[role=button],[role=gridcell],td').length >= 7 &&
          candidates(n, (s) => /^\d+\s*(?:명|인)$/.test(s)).length
        )
          return n;
      }
    }
    return null;
  }
  function calendar(root, iso, base) {
    const [year, month, day] = iso.split('-').map(Number);
    const target = year * 12 + month - 1,
      key = [year, month, day].join('-');
    const direct = candidates(root, (s) => dateLabel(s) === key, true);
    if (direct.length) {
      const el = unique(direct, '방문 날짜');
      if (unavailableControl(el)) return { unavailable: el };
      return disabled(el) || blocked.test(labels(el).join(' ')) ? {} : { day: el };
    }
    const headers = monthHeaders(root, base);
    const matching = headers.filter((e) => monthValue(text(e), base) === target);
    if (matching.length === 1) {
      // Scope bare day numbers to their month. Repeated day numbers are ambiguous.
      for (
        let grid = matching[0].parentElement;
        grid && root.contains(grid);
        grid = grid.parentElement
      ) {
        if (headers.some((h) => h !== matching[0] && grid.contains(h))) break;
        const cells = [...grid.querySelectorAll(textTags)].filter(
          (e) =>
            !e.childElementCount && visible(e) && /^(?:[1-9]|[12]\d|3[01])(?:일)?$/.test(text(e)),
        );
        if (new Set(cells.map(text)).size < 7) continue;
        const targetCells = cells.filter((e) => parseInt(text(e), 10) === day);
        if (targetCells.length !== 1) return {};
        const cell = targetCells[0],
          c = control(cell);
        // Check for neighboring-month cells even if their matching in-month cell is hidden.
        // An explicit date label from a different month always wins over a bare numeral.
        if (
          !c ||
          !grid.contains(c) ||
          !visible(c) ||
          labels(c).some((s) => dateLabel(s) && dateLabel(s) !== key)
        )
          return {};
        if (
          !labels(c).some(
            (s) => normDay(s) === String(day) || s === day + '일' || fullDay(s) === key,
          )
        )
          return {};
        if (unavailableControl(c)) return { unavailable: c };
        return disabled(c) || blocked.test(labels(c).join(' ')) ? {} : { day: c };
      }
      return {};
    }
    if (
      headers.length &&
      !matching.length &&
      headers.every((h) => monthValue(text(h), base) < target)
    ) {
      return {
        next: unique(
          candidates(root, (s) =>
            /^(?:다음\s*(?:달|월|개월)|next\s*month|익월)(?:\s*(?:보기|이동))?$/i.test(s),
          ),
          '다음 달',
        ),
        month: text(headers[headers.length - 1]),
      };
    }
    if (headers.length && headers.every((h) => monthValue(text(h), base) > target)) {
      return {
        prev: unique(candidates(root, (s) =>
          /^(?:이전\s*(?:달|월|개월)|지난\s*달|전월|previous\s*month)(?:\s*(?:보기|이동))?$/i.test(s)), '이전 달'),
        month: text(headers[0]),
      };
    }
    return {};
  }
  function clock(s) {
    const m = normalize(s).match(
      /^(?:(오전|오후|AM|PM)\s*)?(\d{1,2})(?::(\d{2})|\s*시(?:\s*(\d{1,2})\s*분)?)$/i,
    );
    if (!m) return null;
    let h = +m[2];
    const minute = +(m[3] || m[4] || 0);
    if (minute > 59 || h > 23 || (m[1] && (h < 1 || h > 12))) return null;
    if (m[1]) h = (h % 12) + (/오후|PM/i.test(m[1]) ? 12 : 0);
    return String(h).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }
  function summary(root, cfg) {
    // A date/party printed in a recommendation card does not identify the current selection.
    const isSelection = /선택한\s*(?:조건|날짜|일시|예약|방문)|선택\s*(?:조건|일시|정보)|현재\s*(?:선택|예약\s*조건)/;
    const [y, m, d] = cfg.visit.split('-').map(Number);
    const when = new RegExp(
      '(?:^|[^\\d])(?:' +
        y +
        '\\s*(?:년|[./-])\\s*)?0?' +
        m +
        '\\s*(?:월|[./-])\\s*0?' +
        d +
        '(?:일|(?=[^\\d]|$))',
    );
    const party = new RegExp('(?:^|[^\\d])' + cfg.people + '\\s*(?:명|인)(?=$|[^가-힣])');
    for (const el of root.querySelectorAll(textTags)) {
      if (el.childElementCount > 3 || !visible(el)) continue;
      for (const s of labels(el)) {
        if (
          s.length > 52 ||
          !when.test(s) ||
          !party.test(s) ||
          /예약\s*가능일|마감|오픈|영업시간|리뷰/.test(s)
        )
          continue;
        if (
          (s.match(/\d+\s*(?:명|인)/g) || []).length !== 1 ||
          (s.match(/\d+\s*월/g) || []).length > 1
        )
          continue;
        const year = s.match(/(\d{4})\s*(?:년|[./-])/);
        if (year && +year[1] !== y) continue;
        // A list of independent options is never evidence of the active selection.
        if (!isSelection.test(s) && !isSelection.test(normalize(el.getAttribute('aria-label'))) &&
            !isSelection.test(normalize(el.closest('[role=group],[role=status],section')?.getAttribute('aria-label')))) continue;
        if (el.closest(semantic) || el.querySelector(semantic) || /(?:부터|까지|~)/.test(s)) continue;
        const selected = [...root.querySelectorAll('[aria-selected=true],[aria-pressed=true],[aria-checked=true],:checked,[data-selected=true]')].filter(visible);
        const target = [y, m, d].join('-');
        const conflict = selected.some((control) => labels(control).some((label) => {
          const date = dateLabel(label), count = label.match(/^(\d+)\s*(?:인|명)$/);
          return (date && date !== target) || (count && Number(count[1]) !== cfg.people);
        }));
        return !conflict;
      }
    }
    return false;
  }
  function shopName() {
    const headings = [...document.querySelectorAll('h1')].filter(visible);
    const elements = headings.length ? headings : [...document.querySelectorAll('[itemprop=name]')].filter(visible);
    const names = elements.map(text);
    const uniqueNames = [...new Set(names.filter((name) => name && name.length <= 100))];
    return uniqueNames.length === 1 ? uniqueNames[0] : '';
  }
  function matchesShop(cfg) {
    return !!cfg.shopName && shopName() === normalize(cfg.shopName);
  }
  function shopLabel(root, cfg) {
    const name = normalize(cfg.shopName);
    if (!name) return false;
    return [...root.querySelectorAll(textTags)].some((e) =>
      e.childElementCount < 4 && normalize(e.textContent) === name && visible(e) && text(e) === name);
  }
  function opener(cfg = {}) {
    if (!matchesShop(cfg)) return null;
    return unique(
      candidates(document, (s) => /^예약\s*하기$/.test(s)),
      '예약하기',
    );
  }
  function preopen(root) {
    const locked = /^(?:아직\s*)?(?:예약\s*)?(?:오픈\s*전|열리기\s*전|시작\s*전|오픈\s*예정)(?:입니다|이에요)?[.!]?\s*$|^(?:아직\s*)?예약이?\s*(?:아직\s*)?열리지\s*않았(?:습니다|어요)[.!]?$/;
    return [...root.querySelectorAll(textTags)].some((e) => {
      if (e.childElementCount > 2) return false;
      const label = normalize(e.getAttribute('aria-label'));
      if (!locked.test(label) && !locked.test(normalize(e.textContent))) return false;
      return visible(e) && (locked.test(label) || locked.test(text(e)));
    });
  }
  function party(root, n) {
    return unique(
      candidates(root, (s) => [n + '명', n + '인'].includes(s.split(/\s+/).join(''))),
      '인원',
    );
  }
  function partyUnavailable(root, n) {
    const items = candidates(root, (s) => new RegExp('^' + n + '\\s*(?:명|인)(?:\\s*(?:매진|마감|예약 불가))?$').test(s), true);
    return items.length === 1 && unavailableControl(items[0]) ? items[0] : null;
  }
  const isLoadingText = /^(?:로딩|조회|불러오는|확인)\s*중(?:입니다)?[.…]*$/;
  function exactMessage(root, pattern) {
    return [...root.querySelectorAll(textTags)].find((e) =>
      !e.childElementCount && pattern.test(normalize(e.textContent)) && visible(e) && pattern.test(text(e))) || null;
  }
  function loading(root) {
    return [...root.querySelectorAll('[aria-busy=true],[role=progressbar]'), root].some((el) =>
      el.matches('[aria-busy=true],[role=progressbar]') && visible(el)) || !!exactMessage(root, isLoadingText);
  }
  // Only simple, available times on the rendered picker. Unknown packages or price-bearing variants never match.
  const seatNames = ['홀', '바', '테이블', '카운터', '소파'];
  const seatWord = '(?:' + seatNames.join('|') + ')(?:\\s*(?:좌석|석))?';
  const seatPrefix = new RegExp('^' + seatWord + '\\s+');
  const seatSuffix = new RegExp('\\s+(?:' + seatWord + '|\\d+\\s*석\\s*남음)$');
  const standardSeat = new RegExp('^' + seatWord + '$');
  const premium = /[₩￦]|[\d,]+\s*원|추가\s*(?:금|요금|비용)|최소\s*주문|프리미엄|패키지|코스|선결제|유료/;
  function slotTime(s) {
    const label = s.replace(/\s+(?:매진|마감|예약\s*불가)$/, '').replace(seatPrefix, '').replace(seatSuffix, '');
    return clock(label);
  }
  function otherInventory(root, el) {
    // Calendars sometimes advertise dates or other restaurants alongside the booking picker.
    for (let group = el.parentElement; group && group !== root; group = group.parentElement) {
      const heading = group.querySelector(':scope > h2,:scope > h3,:scope > h4,:scope > legend');
      const title = normalize(group.getAttribute('aria-label')) + ' ' + (heading ? text(heading) : '');
      if (/추천|다른\s*(?:식당|매장|날짜)|주변\s*매장|예약\s*내역|방문\s*기록|영업\s*시간/.test(title)) return true;
    }
    return false;
  }
  function slotControls(root, times, includeUnavailable = true) {
    return candidates(root, (s) => {
      const t = slotTime(s);
      return t && (!times.length || times.includes(t));
    }, includeUnavailable).filter((el) => {
      const values = labels(el);
      if (otherInventory(root, el) || values.some((s) => premium.test(s))) return false;
      const recognized = new Set(values.map(slotTime).filter(Boolean));
      return recognized.size === 1;
    });
  }
  function slot(root, times, cfg) {
    const controls = slotControls(root, times, false).filter((el) => !cfg || resultsContext(root, el, cfg) !== false);
    const parsed = controls.map((el) => ({ el, time: labels(el).map(slotTime).find(Boolean) }));
    if (!times.length) return parsed[0] || null;
    for (const t of times) {
      const first = parsed.find((item) => item.time === t);
      if (first) return first;
    }
    return null;
  }
  function resultsContext(root, el, cfg) {
    if (!el || !root.contains(el)) return null;
    const date = cfg.visit.split('-').map(Number).join('-');
    // Only the inventory's own heading or accessible label can disambiguate a reused time.
    for (let group = el.parentElement; group && group !== root; group = group.parentElement) {
      if (group.querySelector('[role=gridcell],td,[aria-selected],[aria-pressed]') ||
          candidates(group, (t) => /^\d+\s*(?:명|인)$/.test(t), true).length) return null;
      const head = group.querySelector(':scope > h2,:scope > h3,:scope > h4,:scope > legend');
      const values = [group.getAttribute('aria-label'), head && visible(head) && text(head)].filter(Boolean);
      let scoped = null;
      for (const label of values) {
        if (!/예약\s*가능(?:한)?\s*시간|시간(?:대)?\s*선택|조회\s*결과/.test(label)) continue;
        const days = [...label.matchAll(/(\d{4})\s*(?:년|[./-])\s*(\d{1,2})\s*(?:월|[./-])\s*(\d{1,2})\s*일?/g)];
        const parties = [...label.matchAll(/(\d+)\s*(?:명|인)(?=$|\s|[·,|])/g)];
        if (days.some((day) => day.slice(1).map(Number).join('-') !== date) ||
            parties.some((party) => Number(party[1]) !== cfg.people)) return false;
        if (days.length === 1 && parties.length === 1) scoped = true;
      }
      if (scoped) return true;
    }
    return null;
  }
  const resultsMatch = (root, el, cfg) => resultsContext(root, el, cfg) === true;
  function unavailable(root, cfg) {
    const exhausted = /^(?:(?:선택한|해당)\s*(?:날짜|일자)(?:에|에는|의)?\s*)?(?:(?:예약|선택)\s*가능한\s*(?:시간(?:대)?|좌석|자리)(?:이|가)?\s*없(?:습니다|어요)|(?:모든|전체)\s*(?:시간(?:대)?|좌석)(?:이|가)?\s*(?:매진|마감)(?:되었습니다|됐습니다)?)[.!]?$/;
    const message = exactMessage(root, exhausted);
    if (message && !otherInventory(root, message) && resultsContext(root, message, cfg) !== false) return message;
    const timeTitle = /^(?:전체\s*)?(?:예약\s*)?(?:가능(?:한)?\s*)?(?:전체\s*)?시간(?:대)?(?:\s*선택)?$/;
    for (const region of root.querySelectorAll('section,fieldset,[role=group],[role=region]')) {
      if (!visible(region) || loading(region)) continue;
      const name = normalize(region.getAttribute('aria-label')) ||
        normalize(region.querySelector(':scope > h2,:scope > h3,:scope > h4,:scope > legend')?.textContent);
      if (!timeTitle.test(name)) continue;
      const options = slotControls(region, []);
      if (!options.length) continue;
      // Collapsed lists and time tabs may have additional seats outside this view.
      if (region.querySelector('[role=tab],details:not([open]),[aria-expanded=false]') ||
          /더\s*보기|다음\s*시간/.test(text(region))) continue;
      if (!cfg.times.length && options.every(unavailableControl)) return options[0];
      // A time absent from a partial list is not evidence of rejection.
      if (cfg.times.length && name.includes('전체') &&
          options.every(el => unavailableControl(el) || labels(el).every(s => !cfg.times.includes(slotTime(s)))))
        return options[0];
    }
    if (!cfg.times.length) return null;
    const all = slotControls(root, cfg.times);
    const matches = (el, t) => labels(el).some((s) => slotTime(s) === t);
    return cfg.times.every((t) => all.some((el) => matches(el, t)) &&
      all.filter((el) => matches(el, t)).every(unavailableControl)) ? all[0] : null;
  }
  function rejection(root, cfg, time) {
    if (!shopLabel(root, cfg) || !reviewText(text(root), cfg, time)) return null;
    return exactMessage(root, /^(?:(?:선택한|해당)\s*(?:시간(?:대)?|좌석|자리)(?:이|가|는)?\s*(?:이미\s*)?(?:매진|마감|예약\s*마감)(?:되었습니다|됐습니다)|(?:이미\s*)?다른\s*(?:고객|사용자)(?:이|가)\s*(?:먼저\s*)?예약했습니다)[.!]?$/);
  }
  function seat(root) {
    const heading = exactMessage(root, /^(?:좌석|좌석\s*(?:유형|종류|타입))\s*선택$/);
    if (!heading) return null;
    for (let group = heading.parentElement; group && root.contains(group); group = group.parentElement) {
      const items = candidates(group, (s) => standardSeat.test(s))
        .filter((el) => labels(el).every((s) => standardSeat.test(s)));
      if (!items.length) continue;
      // Fees inside a separate, clearly priced seat button do not apply to a plain seat.
      // Any unassociated surcharge in this group keeps the choice manual.
      const prices = [...group.querySelectorAll(textTags)].filter((node) =>
        !node.childElementCount && visible(node) && premium.test(text(node)));
      if (prices.some((node) => !node.closest(semantic)) || items.some(marked)) return null;
      if (!prices.length && premium.test(text(group))) return null;
      return items[0];
    }
    return null;
  }
  function click(e) {
    if (!e || !visible(e) || disabled(e))
      throw Error('버튼 상태가 바뀌었습니다. 화면을 확인해 주세요.');
    e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const r = e.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2;
    const top = document.elementFromPoint(x, y);
    if (!top || (top !== e && !e.contains(top)))
      throw Error('버튼 위에 다른 창이 있습니다. 화면을 확인해 주세요.');
    e.click();
  }
  function totalDue(s) {
    const amounts = [];
    if (/(?:추가\s*(?:금액|요금|결제|비용)|(?:별도|현장)\s*결제)/.test(s)) return null;
    if (/[\d,]+\s*원\s*(?:부터|이상|~|～|–|—)/.test(s)) return null;
    const line =
      /(?:총\s*(?:결제\s*(?:예정\s*)?금액|결제액|예약금|결제)|최종\s*결제\s*(?:금액|예정액)|결제할\s*금액|지금\s*결제할\s*금액)\s*[:：]?\s*(?:₩\s*)?((?:\d{1,3}(?:,\d{3})+|\d+))\s*원/g;
    for (const m of s.matchAll(line)) amounts.push(Number(m[1].replace(/,/g, '')));
    if (amounts.includes(0) && [...s.matchAll(/([\d,]+)\s*원/g)].some((m) => Number(m[1].replace(/,/g, '')) > 0)) return null;
    if (/(?:1\s*인당|인원당|인당|(?:1\s*인|한\s*명)\s*(?:기준|요금|총|금액|예약금|결제))/.test(s)) return null;
    const free = /(?:예약금|보증금)\s*[:：]?\s*(?:없음|없습니다|없이\s*예약|무료)/.test(s);
    if (free) {
      const otherPrice = [...s.matchAll(/([\d,]+)\s*원/g)].some(
        (m) => Number(m[1].replace(/,/g, '')) > 0,
      );
      if (otherPrice) return null;
      amounts.push(0);
    }
    return amounts.length && new Set(amounts).size === 1 && Number.isSafeInteger(amounts[0])
      ? amounts[0]
      : null;
  }
  function reviewText(s, cfg, time) {
    if (cfg.shopName ? !normalize(s).includes(normalize(cfg.shopName)) :
        !/이타닉\s*가든|Eatanic\s*Garden/i.test(s)) return false;
    const [y, m, d] = cfg.visit.split('-').map(Number);
    const currentYear = new Date((cfg.at ?? Date.now()) + 9 * 3600000).getUTCFullYear();
    const dates = [
      ...s.matchAll(
        /(?:^|[^\d])(?:(\d{4})\s*(?:년|[./-])\s*)?(\d{1,2})\s*(?:월|[./-])\s*(\d{1,2})\s*(?:일)?(?=$|[^\d])/g,
      ),
    ];
    if (!dates.length || !dates.every((v) => (v[1] ? +v[1] === y : y === currentYear) && +v[2] === m && +v[3] === d))
      return false;
    const people = [...s.matchAll(/(?:^|[^\d])(\d{1,2})\s*(?:명|인)(?=$|[^가-힣])/g)];
    const times = [...s.matchAll(/(?<![\d:])(?:(오전|오후|am|pm)\s*)?\d{1,2}:\d{2}(?![\d:])/gi)];
    return (
      people.length &&
      people.every((v) => +v[1] === cfg.people) &&
      times.length &&
      times.every((v) => clock(v[0]) === time)
    );
  }
  function checkout(cfg, time) {
    const finalLabel = (s) =>
      /^(?:(?:[\d,]+\s*원|예약금)\s*)?(?:예약\s*(?:확정(?:하기)?|완료하기|하기)|결제(?:하고\s*예약)?하기)$/.test(
        s,
      );
    const nextLabel = (s) => /^(다음|다음\s*단계|예약\s*정보\s*입력|결제\s*단계로)$/.test(s);
    const dialogs = [
      ...document.querySelectorAll('dialog[open],[role=dialog],[aria-modal=true]'),
    ].filter(visible);
    const area = dialogs.at(-1) || document.body;
    const doneText = /^(?:예약(?:이)?\s*(?:확정|완료)(?:되었습니다|됐습니다|되었어요|됐어요)|예약\s*번호\s*[:：]\s*[A-Za-z0-9-]+)[.!]?$/;
    const areaText = text(area);
    if (exactMessage(area, doneText) && shopLabel(area, cfg) && reviewText(areaText, cfg, time)) return { done: true };
    if (loading(area)) return {};
    const refused = rejection(area, cfg, time);
    if (refused) {
      const actions = dialogs.length ? candidates(area, (s) => /^(?:닫기|확인|다른 날짜 선택)$/.test(s)) : [];
      const safe = actions.filter((el) => el instanceof HTMLButtonElement &&
        (!el.form || el.type === 'button') && labels(el).every((s) => /^(?:닫기|확인|다른 날짜 선택)$/.test(s)));
      return { rejected: refused, dismiss: safe.length === 1 ? safe[0] : null };
    }
    if (shopLabel(area, cfg) && reviewText(areaText, cfg, time)) {
      const option = seat(area);
      if (option) return { seat: option };
    }
    const finals = candidates(area, finalLabel),
      nexts = candidates(area, nextLabel);
    for (const [kind, items] of [
      ['final', finals],
      ['next', nexts],
    ]) {
      if (items.length !== 1) continue;
      const el = items[0];
      if (labels(el).some((s) => !(kind === 'next' ? nextLabel(s) : finalLabel(s)))) continue;
      // Use the entire review so a sibling subtotal, different date, or second guest count
      // cannot be hidden by the layout of the button's immediate parent.
      const scope = dialogs.length ? area : el.closest('main,[role=main],form,article');
      if (!scope || !shopLabel(scope, cfg) || !reviewText(areaText, cfg, time) ||
          !reviewText(text(scope), cfg, time) || scope.querySelectorAll('[role=gridcell],td').length >= 14)
        continue;
      if (kind === 'next') return { next: el };
      const amount = totalDue(areaText);
      if (amount === null || amount !== totalDue(text(scope))) continue;
      const buttonPrices = labels(el).flatMap((s) => [...s.matchAll(/([\d,]+)\s*원/g)]);
      if (buttonPrices.some((m) => Number(m[1].replace(/,/g, '')) !== amount)) continue;
      return { final: el, amount };
    }
    return {};
  }

  return {
    checkout,
    reviewText,
    totalDue,
    clock,
    pane,
    calendar,
    summary,
    opener,
    preopen,
    party,
    slot,
    slotControls,
    loading,
    shopName,
    matchesShop,
    shopLabel,
    unavailable,
    resultsMatch,
    resultsContext,
    partyUnavailable,
    seat,
    rejection,
    click,
    marked,
    text,
  };
})();
