const { readFileSync }=require('node:fs');
const { join }=require('node:path');
const assert=require('node:assert/strict');
const test=require('node:test');
const html=readFileSync(join(__dirname,'../index.html'),'utf8');
const [refresh,app]=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]);
const m={exports:{}};
new Function('module',refresh)(m);
const legacy=app.match(/function calculate.*(?=\nconst \$=)/)[0];
const newCode=app.slice(app.indexOf('const WsMagic ='),app.indexOf('const refreshDefaults'));
const {WsMagic,magicBranches,evaluateDamage}=new Function('WsRefresh',legacy+'\n'+newCode+'\nreturn {WsMagic,magicBranches,evaluateDamage};')(m.exports);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12, a+' != '+b);
const start={deck:4,deckCX:1,level:3,clock:6,waiting:10,waitingCX:0,clockCX:0,hits:[1],withRefresh:false};

test('4-card deck, 1 CX, and 2 stock: absorption exactly 1/3',()=>{
  const b=WsMagic.distribution(4,1,2,0);
  assert.deepEqual(b,[{absorbed:0,deckCX:1,p:2/3},{absorbed:1,deckCX:0,p:1/3}]);
  assert.equal(WsMagic.sample(b,0).absorbed,0);
  assert.equal(WsMagic.sample(b,2/3).absorbed,1);
  assert.equal(WsMagic.sample(b,0.999999).absorbed,1);
});
test('stock is mixed along with its original CX',()=>{
  const b=WsMagic.distribution(4,1,2,1);
  assert.deepEqual(b,[{absorbed:0,deckCX:2,p:6/15},{absorbed:1,deckCX:1,p:8/15},{absorbed:2,deckCX:0,p:1/15}]);
});
test('0 stock exactly matches legacy and refresh results',()=>{
  for(const withRefresh of [false,true]){
    const board={...start,withRefresh};
    const a=evaluateDamage(board);
    const b=WsMagic.aggregate(magicBranches(board,0,0),deckCX=>evaluateDamage({...board,deckCX}));
    assert.deepEqual(b,a);
    assert.equal(board.deckCX,1);
  }
});
test('comparison aggregates branches: 75% to 83 1/3% in both modes',()=>{
  for(const withRefresh of [false,true]){
    const board=Object.freeze({...start,withRefresh});
    const after=WsMagic.aggregate(magicBranches(board,2,0),deckCX=>evaluateDamage({...board,deckCX}));
    near(evaluateDamage(board).kill,.75);
    near(after.kill,5/6);
    near(after.dist[3],1/6);
    near(after.dist[4],5/6);
    near(after.unknown,0);
  }
});
test('legacy uncalculated mass is aggregated with no renormalization',()=>{
  const board={...start,level:0,clock:0,hits:[2,3]};
  const after=WsMagic.aggregate(magicBranches(board,2,0),deckCX=>evaluateDamage({...board,deckCX}));
  near(after.unknown,5/6);
  near(after.dist[0],1/6);
  near(after.dist.reduce((a,b)=>a+b,0)+after.unknown,1);
});
test('invalid inputs and impossible refresh allocations are rejected',()=>{
  for(const args of [[4,5,2,0],[4,1,2,3],[49,0,2,0],[8,8,1,1],[4,1,0.5,0],[4,1,1,NaN]])
    assert.throws(()=>WsMagic.distribution(...args),RangeError);
  assert.throws(()=>magicBranches({...start,withRefresh:true,waiting:37},2,0),RangeError);
  assert.throws(()=>magicBranches({...start,withRefresh:true,waitingCX:7},2,1),RangeError);
});
test('all legal hypergeometric populations conserve total probability',()=>{
  for(let n=1;n<=50;n++)for(let s=0;s<=50-n;s++)for(let c=0;c<=Math.min(8,n);c++)
    for(let k=0;k<=Math.min(8-c,s);k++){
      const b=WsMagic.distribution(n,c,s,k);
      near(b.reduce((p,r)=>p+r.p,0),1);
      for(const r of b) assert.ok(r.deckCX>=0&&r.deckCX<=n&&r.absorbed<=s&&r.p>0);
    }
});
