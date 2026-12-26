import assert from 'node:assert/strict';
import test from 'node:test';
import {fleetPlacement} from '../web/layout.js';
import {taskMenu} from '../web/format.js';

test('Task length, available area, text scale and layout preferences choose a safe position',()=>{
  const view={width:1300,height:109,clusters:2,hosts:4};
  for(const height of [109,265,397])assert.equal(fleetPlacement({...view,height}),'below');
  assert.equal(fleetPlacement({...view,height:902}),'side');
  assert.equal(fleetPlacement({...view,height:902,width:700}),'below');
  assert.equal(fleetPlacement({...view,height:590,rem:20}),'below');
  assert.equal(fleetPlacement({...view,height:902,rail:'hidden'}),'hidden');
  assert.equal(fleetPlacement({...view,height:902,rail:'below'}),'below');
  assert.equal(fleetPlacement({...view,height:902,wide:true}),'below');
  assert.equal(fleetPlacement({...view,height:902,hosts:0,clusters:0}),'hidden');
});

test('Task navigation is scoped, current-first, safe with text, and counts actual destinations',()=>{
  const tasks=Array.from({length:5},(_,i)=>({id:'project-'+i,title:'Task '+i,project_id:i===4?'b':'a'}));
  const current=tasks[4];
  current.title='<button>Title & more</button>';
  const html=taskMenu(tasks,current,{a:'A',b:'B'});
  assert.equal(html.match(/<section>/g)?.length,2);
  assert.equal(html.match(/href="#\//g)?.length,5);
  assert.equal(html.match(/aria-current="page"/g)?.length,1);
  assert.ok(html.indexOf('href="#/project-4"') < html.indexOf('href="#/project-1"'));
  assert.match(html,/&lt;button&gt;Title &amp; more/);
  assert.doesNotMatch(html,/task-peers/);
  assert.doesNotMatch(html,/<select/);
  assert.match(taskMenu(tasks.slice(0,2),tasks[0]),/tasknav/);
  assert.equal(taskMenu([current],current),'');
});
