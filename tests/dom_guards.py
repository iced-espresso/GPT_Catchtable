"""Exercise DOM evidence boundaries in an isolated Chromium document with no network."""
import os
from pathlib import Path
from shutil import which

from playwright.sync_api import sync_playwright


if __name__ == '__main__':
    with sync_playwright() as runner:
        browser = runner.chromium.launch(
            executable_path=os.getenv('CHROMIUM_EXECUTABLE') or which('chromium'),
            headless=True,
            args=['--no-sandbox', '--disable-dev-shm-usage'],
        )
        page = browser.new_page()
        page.set_content('<main><h1>테스트 식당</h1><div role="dialog" id="picker"></div></main>')
        page.add_script_tag(path=str(Path(__file__).resolve().parents[1] / 'eatanic-garden' / 'dom.js'))
        checks = page.evaluate("""() => {
          const root = document.querySelector('#picker');
          const U = ReservationUI;
          const cfg = { visit:'2027-01-08', people:1, shopName:'테스트 식당', times:[] };
          const during = html => { root.innerHTML = html; };
          const checks = {};
          during('<p>추천 2027년 1월 8일 · 1명</p><button>2027년 1월 8일 · 1명</button>');
          checks.recommendation_is_not_selection = !U.summary(root,cfg);
          during('<p>선택한 날짜 2027년 1월 8일 · 1명</p><button aria-pressed=true>2명</button>');
          checks.explicit_party_contradiction = !U.summary(root,cfg);
          during('<h3>2027년 2월</h3><button>이전 달</button>');
          checks.backward_month = !!U.calendar(root,cfg.visit,new Date('2027-01-01Z')).prev;
          during('<div style="opacity:0"><button aria-label="2027-01-08">8</button></div>');
          checks.invisible_day = !U.calendar(root,cfg.visit,new Date('2027-01-01Z')).day;
          during('<section aria-label="전체 예약 가능 시간"><button disabled>18:00</button><button disabled>19:00</button></section>');
          checks.all_visible_times_disabled = !!U.unavailable(root,cfg);
          root.querySelector('button').disabled = false;
          checks.partial_capacity = !U.unavailable(root,cfg);
          checks.explicit_full_list = !!U.unavailable(root,{...cfg,times:['20:00']});
          root.querySelector('section').setAttribute('aria-label','예약 가능 시간');
          checks.partial_list = !U.unavailable(root,{...cfg,times:['20:00']});
          during('<section aria-label="2027-01-09 · 1명 예약 가능 시간"><button>18:00</button></section>');
          checks.other_date_inventory = !U.slot(root,[],cfg);
          root.querySelector('section').setAttribute('aria-label','2027-01-08 · 1명 예약 가능 시간');
          checks.fresh_dated_inventory = U.resultsMatch(root,U.slot(root,[],cfg).el,cfg);
          during('<section><h3>다른 매장 추천</h3><button>18:00</button></section>');
          checks.other_merchant_inventory = !U.slot(root,[],cfg);
          checks.per_person_total = U.totalDue('총 결제 금액 30,000원 (1인당)') === null;
          checks.per_person_deposit = U.totalDue('1인당 총 예약금 30,000원') === null;
          checks.additional_fee = U.totalDue('총 결제 금액 0원 · 30,000원 추가 결제') === null;
          return checks;
        }""")
        for name, passed in checks.items():
            assert passed, name
        print(f'{len(checks)} browser DOM guard checks passed.')
        browser.close()
