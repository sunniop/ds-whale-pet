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
console.log('PASS');
