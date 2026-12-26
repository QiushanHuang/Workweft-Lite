// Chrome regression: measure *inside* the device area as well as the page.
// Uses a temporary copy of the synthetic demo and a temporary local service.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workweft-rail-'));
const input=path.join(dir,'active.json');
const sample=JSON.parse(fs.readFileSync(path.join(root,'examples/demo.json')));
const localTask=(index,count)=>({id:'check-'+index,title:index?'Review '+index:'Review · four items on one line',
  groups:[{id:'items',title:'Review items',items:Array.from({length:count},(_,j)=>({
    id:'step-'+j,title:'Review '+(j+1),done:Number(j!==count-1),target:1
  }))}]});
sample.tasks.unshift(...Array.from({length:6},(_,index)=>localTask(index,index===1?1:4)));
sample.devices.push({kind:'Slurm',title:'Queue · B',id:'pool-b',running_jobs:18,queued:188},
  {kind:'Host',title:'Studio with a long display name · West',id:'west-b',connection:'local'});
const write=()=>{
  fs.writeFileSync(input+'.next',JSON.stringify(sample));
  fs.renameSync(input+'.next',input);
};
let browser,child;
async function verify(page){
  await page.waitForFunction(()=>['side','below'].includes(document.querySelector('.layout')?.dataset.fleetLayout));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))));
  const result=await page.evaluate(()=>{
    const deck=document.querySelector('#fleet .fleet-deck');
    const cards=[...deck.querySelectorAll('a.device-card')];
    const bounds=deck.getBoundingClientRect();
    const group=document.querySelector('.groups').getBoundingClientRect();
    const visible=el=>{
      const r=el.getBoundingClientRect();
      return r.width>0&&r.height>0&&r.top>=bounds.top-1&&r.bottom<=bounds.bottom+1
        &&r.left>=bounds.left-1&&r.right<=bounds.right+1;
    };
    const overlaps=Math.min(group.bottom,bounds.bottom)>Math.max(group.top,bounds.top)+2 &&
      Math.min(group.right,bounds.right)>Math.max(group.left,bounds.left)+2;
    return {visible:cards.filter(visible).length,overflow:Math.max(document.documentElement.scrollWidth-innerWidth,
      deck.scrollHeight-deck.clientHeight,deck.scrollWidth-deck.clientWidth),overlaps,
      position:document.querySelector('.layout').dataset.fleetLayout};
  });
  assert.equal(result.visible,sample.devices.length,JSON.stringify(result));
  assert(result.overflow<=1);assert(!result.overlaps);
  return result.position;
}
async function test(){
  write();
  child=spawn(process.env.PYTHON||'python3',['-I','-B','-S','-u','task_monitor.py','serve','--input',input,
    '--state',path.join(dir,'state'),'--port','0'],{cwd:root,stdio:['ignore','pipe','inherit']});
  const base=await Promise.race([once(child.stdout,'data').then(([msg])=>String(msg).trim()),
    once(child,'exit').then(()=>{throw Error('Local fixture failed to start')})]);
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||undefined});
  const p=await browser.newPage({viewport:{width:1341,height:820},reducedMotion:'reduce'});
  p.setDefaultTimeout(6500);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base+'#/check-0');
  await p.waitForSelector('.group');
  for(const width of [1341,1100,1099,768,520,390,320]){
    await p.setViewportSize({width,height:width===1100?470:810});
    for(const scale of ['normal','larger']){
      await p.evaluate(v=>document.documentElement.dataset.textScale=v,scale);
      assert.equal(await verify(p),'below');
    }
  }
  console.log('14 short task layouts keep every device inside its panel');
  await p.setViewportSize({width:1341,height:840});
  await p.evaluate(()=>document.documentElement.dataset.textScale='normal');
  await p.click('[data-task-picker]');
  const menu=p.locator('#ww-task-menu');
  await menu.locator('input').fill('Review 3');
  assert.equal(await menu.locator('a:visible').count(),1);
  sample.devices[0].title='Refreshing queue';
  write();
  await p.evaluate(()=>document.querySelector('#refresh-now').click());
  await p.locator('#fleet .dc-name').filter({hasText:'Refreshing queue'}).waitFor();
  assert.equal(await menu.locator('input').inputValue(),'Review 3');
  await p.keyboard.press('Enter');
  await p.waitForURL(/#\/check-3$/);
  await p.click('[data-task-picker]');
  await p.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  assert(await p.evaluate(()=>document.activeElement.matches('[data-task-picker]')));
  const chosen='#fleet .device-card[data-id=east]';
  await p.focus(chosen);
  await p.evaluate(q=>window.firstDevice=document.querySelector(q),chosen);
  sample.devices[1].telemetry.cpu_percent=42;
  write();
  await p.evaluate(()=>document.querySelector('#refresh-now').click());
  await p.waitForFunction(q=>document.querySelector(q+' .cpu')?.textContent.includes('42%'),chosen);
  assert(await p.evaluate(()=>document.activeElement===window.firstDevice));
  sample.devices.reverse();write();
  await p.evaluate(()=>document.querySelector('#refresh-now').click());
  await p.waitForFunction(()=>document.querySelector('#fleet .device-card')?.dataset.id==='pool-b');
  assert(await p.evaluate(()=>document.activeElement?.dataset.id==='east'));
  await p.click(chosen);
  await p.waitForURL(/#devices\/east$/);
  await p.waitForSelector('[data-storage-device=east]');
  console.log('Task search, arrow controls, refresh and host focus passed across reorder');
  await p.goto(base+'#/render');
  await p.waitForSelector('table.matrix');
  await p.setViewportSize({width:1600,height:980});
  assert.equal(await verify(p),'side');
  for(const side of ['left','below','hidden','right']){
    await p.evaluate(value=>document.documentElement.dataset.rail=value,side);
    if(side==='hidden')await p.locator('#fleet').waitFor({state:'hidden'});
    else assert.equal(await verify(p),side==='below'?'below':'side');
  }
  await p.goto(base+'split/?mode=right#/check-0');
  const sub=p.frameLocator('.pane iframe').first();
  await sub.locator('.groups').waitFor();
  const pane=p.frames().find(f=>f.url().includes('#/check-0'));
  assert.equal(await verify(pane),'below');
  const divider=p.locator('.divider[data-axis=x]').first();
  const r=await divider.boundingBox();
  await p.mouse.move(r.x+4,r.y+40);await p.mouse.down();
  await p.mouse.move(405,r.y+40,{steps:10});await p.mouse.up();
  assert.equal(await verify(pane),'below');
  assert.deepEqual(errors,[]);
  console.log('Long boards, position preferences and dragged panes passed');
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  await browser?.close();
  if(child?.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit').catch(()=>{});}
  fs.rmSync(dir,{recursive:true,force:true});
});
