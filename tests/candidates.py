"""Exercise the extension in Chromium with offline shop fixtures (optionally real MV3)."""
import json
import os
from pathlib import Path
from shutil import which
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ROOT / 'eatanic-garden'
URL = 'https://app.catchtable.co.kr/ct/shop/verification-only'
FIXTURE = '<!doctype html><meta charset=utf-8><main><h1>테스트 식당</h1><section id=stage role=dialog aria-label="예약 선택"></section></main><script src="/fixture.js"></script>'
SCRIPT = Path(__file__).with_name('candidate-fixture.js').read_text()


def run():
    with TemporaryDirectory() as profile, sync_playwright() as playwright:
        real = os.getenv('TEST_FULL_CHROME')
        flags = ['--no-sandbox', '--disable-dev-shm-usage']
        if real:
            flags += ['--disable-extensions-except=' + str(EXTENSION), '--load-extension=' + str(EXTENSION)]
        ctx = playwright.chromium.launch_persistent_context(
            profile, executable_path=real or os.getenv('CHROMIUM_EXECUTABLE') or which('chromium'),
            headless=True, ignore_default_args=['--disable-extensions'], args=flags,
            viewport={'width': 1440, 'height': 900})
        fixture = FIXTURE
        scripts = ['background.js', *json.loads((EXTENSION / 'manifest.json').read_text())['content_scripts'][0]['js']]
        if not real:
            ctx.add_init_script(path=str(Path(__file__).with_name('mock-chrome.js')))
            fixture += ''.join('<script src="/' + name + '"></script>' for name in scripts)
        unexpected = []

        def serve(route):
            url = urlsplit(route.request.url)
            if url.hostname == 'app.catchtable.co.kr' and route.request.method == 'GET':
                if url.path == '/ct/shop/verification-only':
                    return route.fulfill(content_type='text/html; charset=utf-8', body=fixture)
                if not real and url.path[1:] in scripts:
                    return route.fulfill(content_type='application/javascript', body=(EXTENSION / url.path[1:]).read_text())
                if url.path == '/fixture.js':
                    return route.fulfill(content_type='application/javascript', body=SCRIPT)
            unexpected.append((route.request.method, url.path))
            return route.abort()

        ctx.route('**/*', serve)
        page = ctx.new_page()
        page.bring_to_front()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        passed = 0

        def scenario(name, choices, expected, complete=True):
            nonlocal passed
            page.goto(URL + '?' + name)
            page.bring_to_front()
            dates = page.evaluate('fixture.dates')
            first, *other = choices
            page.locator('#visit').fill(dates[first[0]])
            page.locator('#people').fill(str(first[1]))
            page.locator('#times').fill('')  # Any visible time
            page.locator('#candidates').fill('\n'.join(dates[i] + ', ' + str(n) for i, n in other))
            page.locator('#auto').check()
            page.locator('#reload').uncheck()
            page.locator('#start').click()
            try:
                if complete:
                    expect(page.locator('#start')).to_be_enabled(timeout=5000)
                else:
                    page.wait_for_timeout(1100)
                actual = page.evaluate('fixture.events')
                assert actual == expected, (name, actual, expected, page.locator('#status').inner_text())
                if not complete and page.locator('#stop').is_enabled():
                    page.locator('#stop').click()
                    expect(page.locator('#start')).to_be_enabled()
            except Exception:
                print('Scenario:', name, 'events:', page.evaluate('fixture.events'),
                      'status:', page.locator('#status').inner_text(), flush=True)
                raise
            passed += 1
            print('PASS', name, expected, flush=True)

        scenario('ordered', [(0, 2), (1, 1), (2, 2)], ['day:1', 'party:1', 'slot:1/1', 'final:1/1'])
        scenario('exhausted', [(0, 2), (1, 2), (2, 2)], ['day:1', 'day:2'])
        scenario('contested', [(0, 2), (1, 2), (2, 2)], ['slot:0/2', 'dismiss', 'day:1', 'slot:1/2', 'final:1/2'])
        scenario('seats', [(0, 2), (1, 1)], ['slot:0/2', 'seat:홀', 'final:0/2'])
        scenario('priced-seat', [(0, 2), (1, 1)], ['slot:0/2'], complete=False)
        scenario('stale', [(1, 1), (2, 2)], ['day:1', 'party:1', 'slot:1/1', 'final:1/1'])
        scenario('stale-clone', [(1, 1), (2, 2)], ['day:1', 'party:1', 'slot:1/1', 'final:1/1'])
        scenario('pending', [(0, 2), (1, 1)], ['slot:0/2'], complete=False)
        scenario('informational-title', [(0, 2)], ['slot:0/2', 'final:0/2'])
        scenario('conflicting-total', [(0, 2), (1, 1)], ['slot:0/2'], complete=False)
        scenario('pending-final', [(0, 2), (1, 1)], ['slot:0/2', 'final:0/2'], complete=False)
        assert not unexpected, unexpected
        assert not errors, errors
        print(f'{passed} offline Chromium extension scenarios passed. No unexpected requests.')
        ctx.close()


if __name__ == '__main__':
    run()
