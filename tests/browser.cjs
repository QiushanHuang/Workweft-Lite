// Optional browser regression. Uses a disposable data source, state directory and port.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');

const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'workweft-browser-'));
const source=path.join(temp,'snapshot.json');
fs.copyFileSync(path.join(root,'examples/demo.json'),source);
const child=spawn(process.env.PYTHON||'python3',['-I','-B','-S','-u','task_monitor.py','serve',
  '--port','0','--input',source,'--state',temp], {cwd:root,stdio:['ignore','pipe','inherit']});
let browser,page;
const errors=[];
async function run(){
  const base=await Promise.race([once(child.stdout,'data').then(([c])=>String(c).trim()),
    once(child,'exit').then(()=>{throw new Error('Server failed to start');})]);
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||undefined});
  const context=await browser.newContext({viewport:{width:1390,height:850},locale:'zh-CN'});
  context.setDefaultTimeout(5000);
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.stack)));
  await context.route('**/*', r=>{
    if(r.request().url().startsWith(base))return r.continue();
    errors.push('Unexpected external request');
    return r.abort();
  });
  page=await context.newPage();
  const click=selector=>page.locator(selector).first().click();
  const visible=selector=>page.locator(selector).first().waitFor();
  const navigate=async hash=>{ await page.goto(base+hash,{waitUntil:'domcontentloaded'}); };
  await navigate('#projects');
  await visible('.ww-job');
  await click('[data-b-picker]');
  await click('[data-wg-choice="@charts"]');
  await visible('[data-wc-kind="trend"]');
  await click('[data-b-picker]');
  await click('[data-wg-choice=""]');
  await visible('.ww-job');
  await click('[data-b-action=create]');
  await click('[data-wg-choice=compute]');
  await page.fill('[data-b-name]','Review');
  await click('[data-b-action=inspect]');
  await click('[data-b-action=save]');
  await visible('[data-b-picker]');
  assert.match(await page.textContent('[data-b-picker]'),/Review/);
  await page.reload();
  await visible('[data-b-picker]');
  assert.match(await page.textContent('[data-b-picker]'),/Review/);
  await click('[data-b-picker]');
  await click('[data-wg-choice=""]');
  console.log('Board picker, visible template previews and persistence passed');

  await click('.ww-job');
  await visible('table.matrix');
  assert.equal(await page.locator('table.matrix a.cell').count(),120);
  await page.locator('table.matrix a.cell').first().focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(()=>document.activeElement.hash),'#/render/s0-A02');
  await click('a.cell.running');
  await visible('.job-panel tbody tr');
  await click('.job-panel a');
  await visible('.resource-board');
  await navigate('#devices/pool');
  await click('[data-queue-scope="queued"]');
  assert.equal(await page.locator('tr[data-queue-job]').count(),10);
  await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
  const top=await page.evaluate(()=>scrollY);
  const json=JSON.parse(fs.readFileSync(source,'utf8'));
  const publish=content=>{fs.writeFileSync(source+'.new',content);fs.renameSync(source+'.new',source);};
  json.captured_at='2026-06-14T08:31:10Z';
  publish(JSON.stringify(json));
  await page.evaluate(()=>document.querySelector('#refresh-now').click());
  await page.waitForFunction(()=>document.querySelector('#sample-time').textContent.includes('16:31:10'));
  assert.ok(Math.abs(top-await page.evaluate(()=>scrollY))<=2);
  assert.equal(await page.locator('tr[data-queue-job]').count(),10);
  publish('{');
  await click('#refresh-now');
  await visible('#snapshot-banner.is-error');
  assert.equal(await page.locator('tr[data-queue-job]').count(),10);
  publish(JSON.stringify(json));
  await click('#refresh-now');
  await page.locator('#snapshot-banner.is-error').waitFor({state:'hidden'});
  await click('[data-device-pause]');
  await visible('[data-device-pause][data-held=true]');
  await click('[data-device-pause]');
  console.log('Matrix navigation, job drill-down, queue filter and refresh recovery passed');

  await navigate('#research');
  await visible('.reader iframe');
  const frame=page.frameLocator('.reader iframe');
  await frame.locator('article > p').first().waitFor();
  await click('[data-focus-reader]');
  await visible('.reading-full');
  await click('[data-focus-reader]');
  await frame.locator('article > p').first().evaluate(el=>{
    const range=document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await frame.locator('button[data-kind=highlight]').first().click();
  await page.waitForFunction(async()=>{
    const notes=await (await fetch('/api/v1/annotations')).json();
    return notes.items.some(i=>i.kind==='highlight');
  });
  await click('#open-notes');
  await visible('#notes-list blockquote');
  await click('[data-new="memo"]');
  await page.fill('#notes-form textarea','Test memo');
  await click('#notes-form button[type=submit]');
  await visible('[data-note] p');
  const sibling=await context.newPage();
  await sibling.goto(base+'#library');
  await sibling.click('#open-notes');
  await sibling.locator('#notes-list').getByText('Test memo',{exact:true}).waitFor();
  await sibling.close();
  await click('[data-notes-close]');
  await navigate('#library');
  await visible('.catalog-aside');
  await page.fill('[data-filter-list]','调色');
  await click('.catalog-scroll a:not([hidden])');
  await frame.locator('article h1').filter({hasText:'调色记录'}).waitFor();
  console.log('Direct report, focus reading, highlighting, shared memo and library passed');

  await navigate('#agents/chats?thread=demo-scene');
  await visible('[data-cm=star]');
  await click('[data-cm=star]');
  await visible('[data-cm=star][aria-pressed=true]');
  await navigate('#agents/chats?view=marks');
  await visible('.act-page');
  await page.keyboard.press('Control+k');
  await page.fill('#find-input','job-001');
  await page.keyboard.press('Enter');
  await visible('.job-panel');
  await navigate('#history');
  await click('.lite-task');
  await visible('table.matrix');
  await click('#options-open');
  await click('[data-interval-preset="5s"]');
  assert.equal(await page.inputValue('#refresh-interval'),'5s');
  await click('[data-ww-tab=style]');
  await click('[data-choice=accent][data-value=plum]');
  await page.waitForFunction(()=>document.documentElement.dataset.accent==='plum');
  await click('[data-ww-close]');
  console.log('Conversation marks, keyboard search, history and preferences passed');

  await navigate('#/render');
  await click('#split-open');
  await click('[data-split=mix]');
  await page.waitForFunction(()=>document.querySelectorAll('#canvas iframe').length===3);
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('#canvas iframe')).every(f=>f.contentDocument?.body.dataset.view));
  await click('[data-action="rotate"]');
  await click('[data-action="equal"]');
  await click('#desk-exit');
  await page.waitForURL(url=>url.pathname==='/');
  console.log('Mixed split, orientation, equal sizes and exit passed');

  for(const width of [320,390,768,1400]){
    await page.setViewportSize({width,height:820});
    for(const [route,sel] of [['#projects','[data-b-picker]'],['#/render','.matrix'],['#devices','.fleet.expanded'],
      ['#devices/east','.resource-board'],['#research','.reader iframe'],['#agents/chats','.cx-page']]){
      await navigate(route);
      await visible(sel);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert.ok(overflow<=1,route+' overflows '+width+' by '+overflow);
      if(sel==='.matrix'){
        const fit=await page.locator('.matrix .cell strong').evaluateAll(els=>els.every(el=>
          el.scrollWidth<=el.clientWidth+1 && el.offsetHeight<=parseFloat(getComputedStyle(el).lineHeight)*1.2));
        assert.equal(fit,true,'Matrix count wrapped or clipped at '+width);
        if(width===390)assert.ok(await page.locator('.matrix-scroll').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      }
    }
  }
  assert.deepEqual(errors,[]);
  console.log('24 layouts, error collector and local-only requests passed');
}
run().catch(async e=>{
  console.error(String(e.stack).slice(0,1100),errors.slice(0,4));
  if(process.env.QA_SCREENSHOT && page)await page.screenshot({path:process.env.QA_SCREENSHOT}).catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit').catch(()=>{});}
  fs.rmSync(temp,{recursive:true,force:true});
});
