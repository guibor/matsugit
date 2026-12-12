import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendLayout} from '../src/layout-ranking.mjs';

const option=(variant,overrides={})=>({variant,report:{measured:true,available:true,scale:1,imbalance:0,...overrides}});
test('layout ranking preserves intentional ties and rejects hidden or broken content',()=>{
  assert.equal(recommendLayout([option('standard'),option('tight')],'tight'),'tight');
  assert.equal(recommendLayout([option('standard',{overflow:true}),option('ff-details'),option('ff-simplify'),
    option('tight',{broken:true}),option('ff-recompose',{measured:false})],'standard'),undefined);
  assert.equal(recommendLayout([option('standard',{scale:.88}),option('ff-recompose')],'standard'),'ff-recompose');
  assert.equal(recommendLayout([option('standard',{issue:'broken word'}),option('tight',{scale:.92})],'standard'),'tight');
});
