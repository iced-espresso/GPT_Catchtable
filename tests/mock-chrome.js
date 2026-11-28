(() => {
  const handlers=[];
  window.chrome=window.chrome || {};
  const doc=Math.random().toString(36);
  chrome.runtime={id:'offline',getURL:n=>'chrome-extension://offline/'+n,
    onMessage:{addListener:f=>handlers.push(f)},sendMessage:m=>new Promise((ok,fail)=>{
      let delivered=false;
      for(const h of handlers){const async=h(m,{id:'offline',tab:{id:1},frameId:0,documentId:doc,url:location.href},ok);if(async){delivered=true;break;}}
      if(!delivered)fail(Error('no handler'));
    })};
  chrome.storage={session:{
    get:async k=>({[k]:JSON.parse(sessionStorage.getItem('test-'+k)||'null')}),
    set:async v=>Object.entries(v).forEach(([k,x])=>sessionStorage.setItem('test-'+k,JSON.stringify(x))),
    remove:async k=>sessionStorage.removeItem('test-'+k)
  }};
  chrome.tabs={onRemoved:{addListener(){}},create:async()=>{}};
  chrome.action={onClicked:{addListener(){}}};
})();
