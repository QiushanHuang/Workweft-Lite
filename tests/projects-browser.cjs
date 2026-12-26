// Test the public app against a disposable loopback service, no real data or network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'workweft-projects-'));
const screenshots=process.env.QA_PROJECT_SHOTS;
const failures=[];
let child,browser,page,base;
const wait=async(p,selector,text)=>p.locator(selector).filter({hasText:text}).first().waitFor();
const shot=async name=>{if(screenshots)await page.screenshot({path:path.join(screenshots,name+'.png'),animations:'disabled'});};
async function start(...args){
  child=spawn(process.env.PYTHON||'python3',['-I','-B','-S','-u','task_monitor.py','serve',
    '--port','0','--state',temp,...args],{cwd:root,stdio:['ignore','pipe','inherit']});
  base=await Promise.race([once(child.stdout,'data').then(([data])=>String(data).trim()),
    once(child,'exit').then(()=>{throw new Error('Test service could not start');})]);
}
async function stop(){
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit').catch(()=>{});}
}
async function selectProject(p,key){
  await p.selectOption('[data-project-select]',key);
  await p.waitForFunction(id=>document.querySelector('[data-project-select]')?.value===id,key);
}
async function ready(p,project,task){
  await p.waitForFunction(id=>document.querySelector('[data-project-select]')?.value===id,project);
  await wait(p,'[data-home-tasks] .ww-job',task);
}
async function form(p,kind,title,description=''){
  await p.click('[data-plan='+kind+']');
  await p.fill('.project-dialog [name=title]',title);
  await p.fill('.project-dialog textarea',description);
  if(kind==='add_task')await p.fill('.project-dialog [name=target]','7');
  await p.click('.project-dialog [type=submit]');
}
async function test(){
  await start();
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||undefined});
  const context=await browser.newContext({viewport:{width:1400,height:900},locale:'zh-CN'});
  context.setDefaultTimeout(7000);
  context.on('page',p=>p.on('pageerror',e=>failures.push(e.message)));
  await context.route('**/*',r=>{
    if(r.request().url().startsWith(base))return r.continue();
    failures.push('Unexpected external request');
    return r.abort();
  });
  page=await context.newPage();
  await page.goto(base+'#projects');
  await ready(page,'aurora','镜头渲染');
  assert.match(page.url(),/\?project=aurora#projects$/);
  await wait(page,'[data-project-list]','全部项目 · 2');
  await wait(page,'[data-ww-item=tasks] h2','Aurora');
  await wait(page,'[data-wb-host] a','项目对话');
  await page.click('[data-project-list]');
  await page.locator('[data-compare-project=workweft-lite]').waitFor();
  assert.equal(await page.locator('.project-row:has-text("合成演示")').count(),2);
  await shot('projects');
  for(const width of [320,390,768]){
    await page.setViewportSize({width,height:840});
    const inspect=()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    const initial=await inspect();
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.allSettled(document.getAnimations()
      .filter(a=>a.effect?.getComputedTiming().endTime<1000).map(a=>a.finished));});
    const final=await inspect();
    console.log(width+'px, overflow before/after layout: '+initial+'/'+final);
    assert.ok(initial<=1&&final<=1,'Project overflow '+width);
    if(width===390)await shot('mobile');
  }
  await page.setViewportSize({width:1400,height:900});
  await page.click('[data-compare-project=workweft-lite]');
  await page.waitForURL(url=>url.pathname==='/split/');
  const frames=page.locator('#canvas iframe');
  const first=frames.nth(0).contentFrame(),second=frames.nth(1).contentFrame();
  await wait(first,'.ww-job','镜头渲染');
  await wait(second,'.ww-job','UI 优化');
  assert.doesNotMatch(await second.locator('[data-home-tasks]').innerText(),/镜头渲染/);
  await shot('split-projects');
  await first.locator('[data-home-tasks] .ww-job').first().click();
  await second.locator('[data-home-tasks] .ww-job').first().click();
  await wait(first,'h1','镜头渲染');
  await wait(second,'h1','UI 优化');
  await Promise.all([first.locator('#refresh-now').click(),second.locator('#refresh-now').click()]);
  await page.waitForFunction(()=>location.hash.includes('project2=workweft-lite')&&location.hash.includes('p2=%2Fui'));
  const desk=page.url();
  await page.reload();
  await wait(first,'h1','镜头渲染');
  await wait(second,'h1','UI 优化');
  await second.locator('#crumbs a').first().click();
  await wait(second,'.ww-job','UI 优化');
  await second.locator('[data-project-select]').selectOption('aurora');
  await wait(second,'.ww-job','镜头渲染');
  await wait(first,'h1','镜头渲染');
  await page.waitForFunction(()=>location.hash.includes('project2=aurora'));
  await page.goto(desk);
  await wait(second,'h1','UI 优化');
  await page.selectOption('.desk-jump select','2');
  await page.click('#desk-exit');
  await page.waitForURL(url=>url.pathname==='/'&&url.searchParams.get('project')==='workweft-lite');
  await wait(page,'h1','UI 优化');
  await page.locator('#crumbs a').first().click();
  await ready(page,'workweft-lite','功能迁移');
  console.log('2 project summaries, responsive layout, separate split requests, shared deep link, one-pane switch and exit passed');
  await page.click('[data-b-action=create]');
  await page.click('[data-wg-choice=compute]');
  await page.fill('[data-b-name]','保持草稿');
  await page.selectOption('[data-project-select]','aurora');
  await page.locator('#split-warning').waitFor();
  assert.equal(await page.inputValue('[data-b-name]'),'保持草稿');
  assert.equal(await page.inputValue('[data-project-select]'),'workweft-lite');
  await page.click('#split-warning button');
  await page.click('[data-b-action=cancel]');
  await page.click('.wb-links a[href="#agents/chats"]');
  await wait(page,'[data-cx-list]','窄屏任务导航');
  await page.goto(base+'?project=workweft-lite#research/report/review');
  await wait(page.frameLocator('.reader iframe'),'article h1','界面与迁移');
  await page.goto(base+'?project=aurora#research/report/review');
  await wait(page.frameLocator('.reader iframe'),'article h1','四组镜头');
  await page.goto(base+'#projects/workweft-lite');
  await wait(page,'h1','Workweft Lite 开发');
  await page.click('#crumbs a');
  await ready(page,'workweft-lite','UI 优化');
  assert.match(await page.getAttribute('#markdown','href'),/project=workweft-lite/);
  await page.goto(base+'?project=workweft-lite#history');
  await wait(page,'.lite-task','交互草图');
  console.log('Unsaved board protection, project conversations, duplicate report IDs, legacy detail route and history passed');
  await page.goto(base+'?project=aurora#devices/east');
  const pin='select[data-storage-device=east]';
  await page.locator(pin).waitFor();
  const sibling=await context.newPage();
  await sibling.goto(base+'?project=aurora#devices/east');
  await sibling.click('[data-device-pause]');
  const rail=await context.newPage();
  await rail.goto(base+'?project=aurora#/render');
  await rail.locator('#fleet [data-id=east]').waitFor();
  await rail.locator('table.matrix a.cell').first().focus();
  await page.selectOption(pin,'archive');
  await rail.waitForFunction(()=>document.querySelector('#fleet [data-id=east]')?.getAttribute('aria-label').includes('存储 75%'));
  assert.ok(await rail.evaluate(()=>document.activeElement?.matches('table.matrix a.cell')));
  await sibling.waitForFunction(s=>document.querySelector(s)?.value==='archive',pin);
  await wait(sibling,'.storage-panel','75%');
  assert.equal(await sibling.locator('[data-device-pause][data-held=true]').count(),1);
  await page.reload();
  await page.waitForFunction(s=>document.querySelector(s)?.value==='archive',pin);
  await shot('storage');
  await page.selectOption(pin,'');
  await sibling.waitForFunction(s=>document.querySelector(s)?.value==='',pin);
  await rail.waitForFunction(()=>document.querySelector('#fleet [data-id=east]')?.getAttribute('aria-label').includes('系统盘'));
  await sibling.close();
  await rail.close();
  console.log('Storage selection, paused sibling/side rail sync, focus, refresh persistence and reset passed');
  await page.goto(base+'?project=aurora#projects');
  await ready(page,'aurora','镜头渲染');
  await form(page,'create_project','<本地设计>','这是本机规划');
  await page.waitForURL(url=>url.searchParams.get('project')?.startsWith('local-'));
  const local=new URL(page.url()).searchParams.get('project');
  await wait(page,'[data-project-list]','全部项目 · 3');
  await wait(page,'#snapshot-banner','本地规划');
  await form(page,'add_task','测试目标','保留说明');
  await wait(page,'h1','本地规划 · 测试目标');
  await wait(page,'.lite-summary','保留说明');
  await wait(page,'.lite-done','7');
  await page.click('[data-plan=set_progress]');
  await page.fill('.project-dialog [name=done]','4');
  await page.click('.project-dialog [type=submit]');
  await wait(page,'.lite-done','4 / 7');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}}));
  await page.click('[data-handoff]');
  const copy=await page.evaluate(()=>window.copied);
  assert.ok(copy.includes(local)&&copy.includes('测试目标')&&copy.includes('workweft://handoff'));
  assert.doesNotMatch(copy,/保留说明/);
  await page.click('#crumbs a');
  await ready(page,local,'测试目标');
  await wait(page,'[data-home-projects]','目标总数');
  assert.doesNotMatch(await page.innerText('[data-home-devices]'),/等待设备/);
  await shot('local-plan');
  await form(page,'add_task','测试目标');
  await wait(page,'.project-dialog [role=alert]','名称已存在');
  await page.click('[data-cancel-plan]');
  await selectProject(page,'workweft-lite');
  await ready(page,'workweft-lite','功能迁移');
  assert.doesNotMatch(await page.innerText('[data-home-tasks]'),/测试目标/);
  await form(page,'add_task','开发计划');
  await wait(page,'h1','本地规划 · 开发计划');
  await page.goto(base+'#projects');
  await ready(page,'workweft-lite','开发计划');
  await page.close();
  await stop();
  await start();
  page=await context.newPage();
  await page.goto(base+'#projects');
  await ready(page,'workweft-lite','开发计划');
  await selectProject(page,local);
  await ready(page,local,'测试目标');
  assert.doesNotMatch(await page.innerText('[data-home-tasks]'),/开发计划/);
  await wait(page,'[data-home-tasks] .ww-job','4 / 7');
  console.log('Local project, duplicate prevention, project ownership, manual progress, handoff scope, selection and restart passed');
  assert.deepEqual(failures,[]);
}
test().catch(async e=>{
  console.error(e.stack,failures.slice(0,4),page?.url());
  if(page&&!page.isClosed())await shot('failure').catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{
  await browser?.close();
  await stop();
  fs.rmSync(temp,{recursive:true,force:true});
});
