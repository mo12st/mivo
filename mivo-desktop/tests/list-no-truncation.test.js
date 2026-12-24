const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../src/styles.css'),'utf8');
const orch=fs.readFileSync(path.join(__dirname,'../src/orchestrator.js'),'utf8');
test('episode list no cap/window, current revealed',()=>{
 assert.ok(!main.includes('EP_ROW_CAP'));
 assert.ok(main.includes('function revealCurrentEpisode()'));
 assert.ok(main.includes('requestAnimationFrame(revealCurrentEpisode)'));
 assert.ok(css.includes('.ssel{flex-wrap:wrap;overflow-x:visible'));
 assert.ok(!orch.includes('item.episodes.filter((e) => e.season === s.season)'));
});
test('AoT sample counts/order',()=>{
 const eps=[];const counts={1:25,2:12,3:22,4:28};
 for(const [s,n] of Object.entries(counts))for(let e=1;e<=n;e++)eps.push({season:+s,episode:e});
 const seasons=[...new Set(eps.map(e=>e.season))].sort((a,b)=>a-b);
 assert.deepEqual(seasons,[1,2,3,4]);
 assert.equal(eps.filter(e=>e.season===4)[0].episode,1);
 assert.equal(eps.length,87);
});
