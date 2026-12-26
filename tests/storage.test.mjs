import assert from 'node:assert/strict';
import test from 'node:test';
import {deviceOverview, deviceDetail, fleetPanel} from '../web/devices.js';

function host() {
  const system={id:'os', title:'System', kind:'system', path:'/', used_bytes:21, total_bytes:100, free_bytes:77};
  const usb={id:'backup',title:'Data <svg>',kind:'external',path:'/media/drive',used_bytes:0,total_bytes:200,free_bytes:196};
  return {id:'host',title:'Station',kind:'Host',connection:'local',telemetry:{
    observation:{quality:'fresh'},cpu_percent:17,gpus:[{percent:35}],memory:{used_bytes:61,total_bytes:100},
    disk:{path:'/',used_bytes:8,total_bytes:100},storage_volumes:[usb, system],
  }};
}
const detail = device => deviceDetail(device,{tasks:[]},0);
const gauges = html => [...html.matchAll(/class="mini-gauge ([^"]+)"/g)].map(m=>m[1]);

test('Four readings in both host card sizes, no hardware controls on a scheduler', () => {
  const target=host(), scheduler={...target,kind:'Slurm',id:'cluster'};
  const cards = [target,scheduler];
  for (const html of [deviceOverview({devices:cards}),fleetPanel(cards)]) {
    assert.deepEqual(gauges(html), ['cpu','gpu','ram','storage']);
    assert.match(html,/存储 21%/);
    assert.doesNotMatch(html,/<select/);
  }
  assert.doesNotMatch(detail(scheduler),/data-storage-device|resource-board[^>]*资源监视器/);
  assert.match(detail(target),/可用 77 B/);
});

test('Pinned volume follows its ID across reordering and never substitutes a different disk', t => {
  globalThis.workweftStorage={get:id=>id==='host'?'backup':''};
  t.after(()=>delete globalThis.workweftStorage);
  const device=host();
  device.telemetry.storage_volumes.reverse();
  const html=detail(device);
  assert.match(html,/value="backup" selected/);
  assert.match(html,/Data &lt;svg&gt;/);
  assert.doesNotMatch(html,/Data <svg>/);
  assert.match(html,/可用 196 B/);
  assert.match(fleetPanel([device]),/存储 0%/);
  assert.match(detail({...device,id:'other'}),/可用 77 B/);
  device.telemetry.storage_volumes.pop();
  assert.match(detail(device),/固定盘暂不可用/);
  assert.doesNotMatch(detail(device),/可用 77 B/);
  assert.match(fleetPanel([device]),/存储 —/);
  delete device.telemetry.storage_volumes;
  assert.match(fleetPanel([device]),/存储 —/);
});

test('Old snapshots retain disk, missing and expired data are never rendered as zero capacity', () => {
  const device=host();
  delete device.telemetry.storage_volumes;
  assert.match(fleetPanel([device]),/存储 8%/);
  device.telemetry.observation.quality='stale';
  assert.match(fleetPanel([device]),/存储 —/);
  assert.match(detail(device),/上次采样/);
  delete device.telemetry.disk;
  assert.doesNotMatch(detail(device),/NaN|undefined|Infinity/);
  assert.match(detail(device),/暂无存储读数/);
});

test('Auto prefers a verified internal disk, duplicate names remain distinguishable', () => {
  const device=host();
  const [external,system]=device.telemetry.storage_volumes;
  const internal={...system,id:'internal',title:'Data',kind:'internal',path:'/data',used_bytes:41};
  device.telemetry.storage_volumes=[external,internal,{...internal,id:'second',path:'/data-2'}];
  assert.match(fleetPanel([device]),/存储 41%/);
  const html=detail(device);
  assert.match(html,/自动 · 内置盘/);
  assert.ok(html.includes('固定 · 内置盘 · Data (/data)') && html.includes('固定 · 内置盘 · Data (/data-2)'));
  device.connection='error';
  assert.match(fleetPanel([device]),/存储 — · 上次采样/);
  device.telemetry.storage_volumes=[external];
  delete device.telemetry.disk;
  assert.match(detail(device),/暂无存储读数/);
});
