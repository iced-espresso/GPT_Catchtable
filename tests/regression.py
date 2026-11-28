from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import json, os

folder=Path('eatanic-garden').resolve()
fixture = (folder / 'practice.html').read_text(encoding='utf-8')
scripts = ['background.js', *(json.loads((folder / 'manifest.json').read_text())['content_scripts'][0]['js'])]
tags = ''.join('<script src="' + name + '"></script>' for name in scripts)
for name in scripts:
    fixture = fixture.replace('<script src="' + name + '"></script>', '')
html = fixture.replace('<body>', tags + '<body>')
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'])
    ctx=browser.new_context(viewport={'width':1440,'height':900})
    ctx.add_init_script(path='tests/mock-chrome.js')
    final_label="총 결제 금액 0원"
    events=[]
    def serve(route):
        from urllib.parse import urlsplit
        req=urlsplit(route.request.url)
        if req.hostname!='app.catchtable.co.kr': return route.abort()
        name=Path(req.path).name
        if name=='review':
            return route.fulfill(content_type='text/html; charset=utf-8',body='''<!doctype html><meta charset="utf-8"><main><h2>예약 정보</h2><p>이타닉 가든</p><p id="selected"></p><p>총 결제 금액 0원</p><button id="final">예약 확정하기</button></main><script>document.getElementById("selected").textContent=sessionStorage.getItem("chosen")+" · 2명 · 오후 6:30";document.getElementById("final").onclick=()=>{sessionStorage.setItem("submits",String(1+Number(sessionStorage.getItem("submits")||0)));location.reload()};</script>'''+tags)

        if name=='eatanicgarden': return route.fulfill(content_type='text/html; charset=utf-8',body=html)
        if name in scripts + ['practice.js', 'practice.css']:
            return route.fulfill(content_type='text/css; charset=utf-8' if name.endswith('css') else 'application/javascript; charset=utf-8',body=(folder/name).read_text(encoding='utf-8').replace('총 결제 금액 0원',final_label) if name=='practice.js' else (folder/name).read_text(encoding='utf-8'))
        route.abort()
    ctx.route('**/*',serve)
    p=ctx.new_page()
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    url='https://app.catchtable.co.kr/ct/shop/eatanicgarden'
    def setup():
        p.goto(url)
        p.locator('#start').wait_for()
        visit=p.locator('body').get_attribute('data-visit')
        p.locator('#visit').fill(visit)
        p.locator('#times').fill('18:00, 18:30')
        p.locator('#auto').check()
    def check(s): print('PASS',s,flush=True)
    setup()
    p.locator('#check').click()
    expect(p.locator('#status')).to_contain_text('찾았습니다')
    p.locator('#start').click()
    try: expect(p.locator('#status')).to_contain_text('예약 완료 표시', timeout=10000)
    except Exception:
        print('stage:',p.locator('#stage').inner_text(),'status:',p.locator('#status').text_content(),'errors:',errors); raise
    assert p.locator('#stage').inner_text().count('18:30')==1
    check('shop -> next month -> target day -> 2 people -> second choice -> zero-cost confirmation')
    setup()
    # Configure a modest paid reservation; simulate a different visible amount on the review stage.
    final_label='총 결제 금액 120,000원'
    setup()
    p.locator('#cap').fill('50000'); p.locator('#start').click()
    expect(p.locator('#status')).to_contain_text('한도를 넘습니다',timeout=10000)
    expect(p.get_by_role('button',name='예약 확정하기')).to_be_visible()
    check('120,000 won total blocked by 50,000 won cap')
    setup()
    final_label='1인 예약금 60,000원'
    setup()
    p.locator('#cap').fill('300000'); p.locator('#start').click()
    expect(p.get_by_role('button',name='예약 확정하기')).to_be_visible(timeout=8000)
    p.wait_for_timeout(850)
    assert not p.locator('#stage').inner_text().startswith('예약이 확정')
    p.locator('#stop').click()
    check('per-person price cannot authorize a payment')
    setup()
    final_label='총 결제 금액 0원'
    setup()
    p.evaluate("""() => {document.addEventListener('click',e=>{if(e.target.id==='book')window.clickedAt=Date.now()},true);}""")
    target=p.evaluate("""() => {const t=Math.ceil((Date.now()+2400)/1000)*1000;return {ms:t,local:new Date(t+9*3600000).toISOString().slice(0,19)}}""")
    p.locator('#opens').fill(target['local'].removesuffix(':00') if len(target['local'])==19 and target['local'].endswith(':00') else target['local']); p.locator('#start').click()
    expect(p.locator('#status')).to_contain_text('오픈까지')
    assert not p.evaluate('window.clickedAt')
    expect(p.locator('#status')).to_contain_text('예약 완료 표시',timeout=12000)
    delta=p.evaluate('window.clickedAt')-target['ms']
    assert 0<=delta<250
    check('scheduled first click at target + %d ms (local fixture only)'%delta)
    setup()
    final_label='총 결제 금액 50,000원'; setup()
    p.locator('#cap').fill('50000')
    p.locator('#start').click()
    expect(p.locator('#status')).to_contain_text('예약 완료 표시',timeout=8000)
    check('paid confirmation within total cap')
    setup()
    p.evaluate("""() => {const e=document.createElement('h2');e.textContent='접속 대기 중';document.body.append(e)}""")
    p.locator('#start').click()
    expect(p.locator('#status')).to_contain_text('접속 대기')
    expect(p.locator('#book')).to_be_visible()
    check('queue prevents any reservation action')
    setup()
    future=p.evaluate("new Date(Date.now()+9*3600000+5000).toISOString().slice(0,19)")
    p.locator('#opens').fill(future.removesuffix(':00') if len(future)==19 and future.endswith(':00') else future);p.locator('#start').click()
    expect(p.locator('#status')).to_contain_text('오픈까지')
    p.locator('#stop').click()
    expect(p.locator('#status')).to_have_text('중지했습니다.')
    check('armed timer can be cancelled')
    # Test reload recovery and ensure that at most one browser refresh occurs.
    final_label='총 결제 금액 0원';setup()
    requests=[]
    p.on('request',lambda req:requests.append(req.url) if req.is_navigation_request() else None)
    p.locator('#book').evaluate("b=>{b.disabled=true;b.textContent='예약 오픈 전'}")
    p.locator('#start').click()
    expect(p.locator('#status')).to_contain_text('예약 완료 표시',timeout=9000)
    assert requests.count(url)==1, requests
    check('one fallback reload restores conditions, then completes reservation')
    # Confirm that a changed merchant or visit date cannot pass final verification.
    cfg={'visit':'2027-01-08','people':2,'shopName':'이타닉 가든'}
    result=p.evaluate("""cfg => {
      const base='이타닉 가든 2027년 1월 8일 · 2명 · 오후 6:00 총 결제 금액 100,000원';
      const r=s=>!!ReservationUI.reviewText(s,cfg,'18:00');
      return [r(base), r(base.replace('1월 8일','1월 9일')), r(base.replace('이타닉 가든','다른 레스토랑')),r(base.replace('2명','3명')),
        r(base.replace('6:00','6:30')), ReservationUI.totalDue('예약금 없음 · 30,000원 추가 결제'),ReservationUI.totalDue('총 결제 금액 120,000원 최종 결제 금액 160,000원')];}""",cfg)
    assert result==[True,False,False,False,False,None,None], result
    check('merchant, date, time, party and ambiguous amount guards')

    setup()
    p.evaluate("""() => {sessionStorage.setItem('chosen',document.body.dataset.visit);document.addEventListener('click',e=>{if(e.target.textContent==='오후 6:30'){e.stopImmediatePropagation();location.assign('/ct/review')}},true)}""")
    p.locator('#start').click()
    p.wait_for_function("sessionStorage.getItem('submits')==='1'",timeout=9000)
    expect(p.locator('#status')).to_contain_text('확정 버튼을 한 번 눌렀습니다',timeout=8000)
    p.wait_for_timeout(800)
    assert p.evaluate("sessionStorage.getItem('submits')")=='1'
    check('same-site checkout navigation and reload cannot submit the same booking twice')

    p.locator('#stop').click()
    expect(p.locator('#start')).to_be_enabled()

    # A navigation may win the race with releasing a time-only run.
    # Seed the ledger exactly at that boundary and load a payable review in a new document.
    setup()
    p.evaluate("""() => {
      const visit = document.body.dataset.visit;
      sessionStorage.setItem('chosen', visit);
      sessionStorage.setItem('submits','0');
      const cfg = {visit, people:2, candidates:[{visit,people:2}], index:0, at:Date.now(), cap:0,
        times:['18:30'], auto:false, refresh:false, clockOffsetMs:0, shopName:'이타닉 가든',
        shopPath:'/ct/shop/eatanicgarden'};
      sessionStorage.setItem('test-run',JSON.stringify({tab:1,doc:'previous-document',cfg,expires:Date.now()+120000,
        practice:false,phase:'checkout',checkout:{time:'18:30', submitted:false,next:false,seat:false}}));
    }""")
    p.goto('https://app.catchtable.co.kr/ct/review')
    expect(p.locator('#final')).to_be_visible()
    expect(p.locator('#status')).to_contain_text('직접 확정')
    assert p.evaluate("sessionStorage.getItem('submits')") == '0'
    check('manual mode cannot submit a pending checkout when navigation wins the release race')

    setup()
    requests.clear()
    p.locator('#book').evaluate('(b)=>b.hidden=true')
    p.locator('#start').click()
    p.wait_for_timeout(700)
    assert not requests, requests
    expect(p.locator('#stop')).to_be_enabled()
    p.locator('#stop').click()
    check('unknown shop state waits without reloading')

    print('JS errors:',errors,flush=True)
    assert not errors
    browser.close()
