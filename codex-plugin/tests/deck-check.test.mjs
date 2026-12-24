import test from 'node:test';
import assert from 'node:assert/strict';
import {consistency} from '../src/deck-check.mjs';

test('compare type only within enough comparable measured layouts',()=>{
  const reports=[30,30,29,25,26].map((bodySize,id)=>({id, family:'list',design:{bodySize}}));
  reports[4].family='table';
  const tips=consistency(reports);
  assert.deepEqual([...tips.keys()],[3]);
  assert.match(tips.get(3),/25 px.*29 px/);
  assert.equal(consistency(reports.slice(1)).size,0);
  assert.equal(consistency(reports.map(r=>({...r,overflow:r.id===3}))).size,0);
});
