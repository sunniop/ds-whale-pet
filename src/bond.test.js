const assert = require('node:assert/strict');
const {createBond} = require('./bond');
let now = new Date(2026,0,1,12).getTime();
const cfg = {};
const boot = () => createBond(()=>structuredClone(cfg),v=>Object.assign(cfg,structuredClone(v)),()=>now);
let b = boot();
b.earn('say'); b.earn('say'); assert.equal(b.state().score,1);
b = boot(); b.earn('say'); assert.equal(b.state().score,1);
for(let i=0;i<6;i++){now+=31000;b.earn('pat');}
assert.equal(b.state().score,20); assert.equal(b.state().level,2);
now+=86400000;b.earn('ai');assert.equal(b.state().today,4);
now+=10*86400000;b=boot();assert.equal(b.state().score,21);
b=boot();assert.equal(b.state().score,21);
b.remember('小鱼',false);assert.equal(b.prompt(),'');
b.remember('小鱼',true);b=boot();assert(b.prompt().includes('小鱼'));
b.remember('',true);assert.equal(boot().prompt(),'');
for(let i=0;i<100;i++){now+=86400000;b.earn('poke');}
assert.equal(b.state().score,100);assert.equal(b.state().level,5);
assert(b.state().log.length<=50);
const {cmpVersion} = require('./updater');
assert(cmpVersion('1.5.0','1.4.18')>0);
assert(cmpVersion('1.5.0','1.5.0-preview.2')>0);
assert(cmpVersion('1.5.0-preview.10','1.5.0-preview.2')>0);
assert.equal(cmpVersion('1.5.0','1.5.0+build'),0);
const gift = createBond(()=>({}),()=>{},()=>now);
gift.earn('gift'); gift.earn('gift'); gift.earn('pat');
assert.equal(gift.state().score,10);
assert(!JSON.stringify(gift.state()).includes('whaleMemory'));
console.log('PASS');
