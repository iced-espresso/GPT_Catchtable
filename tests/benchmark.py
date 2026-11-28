from pathlib import Path
from statistics import median
from urllib.parse import urlsplit
from tempfile import TemporaryDirectory
import json, os
from playwright.sync_api import sync_playwright, expect

root = Path('eatanic-garden').resolve()
shop = 'https://app.catchtable.co.kr/ct/shop/eatanicgarden'
measure = """
  window.saveMark = function(key, stamp=Date.now()) {
    const marks = JSON.parse(sessionStorage.getItem('marks') || '{}');
    (marks[key] ||= []).push(stamp);
    sessionStorage.setItem('marks', JSON.stringify(marks));
  };
  if (performance.getEntriesByType('navigation')[0]?.type === 'reload') saveMark('reload',performance.timeOrigin);
  document.addEventListener('click',ev => {
    const b = ev.target.closest?.('button');
    if (!b || !sessionStorage.getItem('deadline')) return;
    if (b.id==='book') saveMark('book');
    if (b.textContent==='오후 6:30') {
      if (Date.now()-Number(sessionStorage.getItem('deadline'))>500) {
        saveMark('miss'); ev.stopImmediatePropagation(); return;
      }
      saveMark('slot');
    }
    if (b.textContent==='예약 확정하기') saveMark('final');
  },true);
"""
with sync_playwright() as pw, TemporaryDirectory() as profile:
    real = os.environ.get('TEST_FULL_CHROME')
    executable = real or os.environ.get('CHROMIUM_EXECUTABLE')
    flags = ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']
    if real:
        flags+=['--disable-extensions-except='+str(root),'--load-extension='+str(root)]
    ctx = pw.chromium.launch_persistent_context(profile,executable_path=executable,headless=True,args=flags,
        ignore_default_args=['--disable-extensions'],viewport={'width':1440,'height':900})
    ctx.add_init_script(script=measure)
    if not real: ctx.add_init_script(path='tests/mock-chrome.js')
    page = ctx.pages[0]; errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    fixture = (root/'practice.html').read_text(encoding='utf-8')
    # The real case relies on packaged content scripts running at document_start.
    scripts = json.loads((root / 'manifest.json').read_text())['content_scripts'][0]['js']
    for name in scripts:
        fixture = fixture.replace('<script src="' + name + '"></script>', '')
    if not real:
        tags = ''.join('<script src="' + name + '"></script>' for name in ['background.js', *scripts])
        fixture = fixture.replace('<body>', tags + '<body>')
    def serve(route):
        u=urlsplit(route.request.url)
        assert u.hostname=='app.catchtable.co.kr',u
        name=Path(u.path).name
        if name=='eatanicgarden':
            route.fulfill(content_type='text/html; charset=utf-8',body=fixture)
        elif name in ['background.js','practice.js','practice.css', *scripts]:
            route.fulfill(content_type='text/css' if name.endswith('css') else 'application/javascript; charset=utf-8',body=(root/name).read_text(encoding='utf-8'))
        else: route.abort()
    ctx.route('**/*',serve)
    results={}
    slot_reactions=[]
    for mode in ['shop','static','selected','closed-after-click','async-calendar','live-no-reload','delayed-slot']:
        records=[]
        for i in range(8 if mode in ['shop','static','selected'] else 2):
            page.goto(shop);page.bring_to_front();page.locator('#start').wait_for()
            page.evaluate("sessionStorage.removeItem('deadline'); sessionStorage.removeItem('marks')")
            visit=page.locator('body').get_attribute('data-visit')
            page.locator('#visit').fill(visit);page.locator('#times').fill('18:00, 18:30')
            page.locator('#auto').check()
            if mode in ['static','live-no-reload']:
                page.locator('#book').evaluate("(b)=>{b.disabled=true;b.textContent='예약 오픈 전';}")
            if mode=='closed-after-click':
                page.locator('#book').evaluate("""b=>b.addEventListener('click',e=>{
                  e.stopImmediatePropagation();b.disabled=true;b.textContent='예약 오픈 전'}, {capture:true,once:true})""")
            if mode=='async-calendar':
                page.locator('#book').evaluate("b=>{const open=b.onclick;b.onclick=()=>setTimeout(open,55);}")
            if mode in ['selected','delayed-slot']:
                page.locator('#book').click()
                page.get_by_role('button',name='다음 달').click()
                page.locator('[aria-label$=" 10일"]').click()
                page.get_by_role('button',name='2명',exact=True).click()
            if mode=='live-no-reload': page.locator('#reload').uncheck()
            target=page.evaluate("""mode=>{
              const t=Math.ceil((Date.now()+430)/1000)*1000;
              sessionStorage.setItem('deadline',t);
              if (mode === 'delayed-slot') {
                const slot = [...document.querySelectorAll('#stage button')].find(b => b.textContent === '오후 6:30');
                const parent = slot.parentElement;
                slot.remove();
                setTimeout(() => { saveMark('ready'); parent.append(slot); }, t-Date.now()+150);
              }
              if(mode==='live-no-reload')setTimeout(()=>{const b=document.querySelector('#book'); b.textContent='예약하기';b.disabled=false;},t-Date.now()+20);
              return {ms:t,txt:new Date(t+9*3600000).toISOString().slice(0,19)};
            }""",mode)
            page.locator('#opens').fill(target['txt'].removesuffix(':00') if len(target['txt'])==19 and target['txt'].endswith(':00') else target['txt']);page.locator('#start').click()
            expect(page.locator('#status')).to_contain_text('예약 완료 표시',timeout=7000)
            marks=page.evaluate("JSON.parse(sessionStorage.getItem('marks'))")
            assert 'miss' not in marks, marks
            assert len(marks['slot'])==len(marks['final'])==1,marks
            assert len(marks.get('reload',[]))==(1 if mode in ['static','closed-after-click'] else 0),marks
            if mode == 'delayed-slot':
                slot_reactions.append(marks['slot'][0] - marks['ready'][0])
            first=min(t for name,times in marks.items() if name != 'ready' for t in times)
            d=[round(t-target['ms'],1) for t in [first,marks['slot'][0],marks['final'][0]]]
            assert 0<=d[0]<=d[1]<=d[2]<500,(mode,d)
            records.append(d)
        results[mode]=records
        print(mode,'n=',len(records),'min/median/max of first action, slot, confirm:',
              [(min(v),median(v),max(v)) for v in zip(*records)],flush=True)
    print('Delayed slot ready-to-click (ms):', slot_reactions, flush=True)
    assert all(0 <= d for d in slot_reactions)
    assert not errors, errors
    print(json.dumps(results),flush=True)
    ctx.close()
