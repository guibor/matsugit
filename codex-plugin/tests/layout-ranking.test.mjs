import test from 'node:test';
import assert from 'node:assert/strict';
import {designTip, explainChoice, layoutDescription, recommendLayout} from '../src/layout-ranking.mjs';

const option=(variant,overrides={})=>({variant,report:{measured:true,available:true,scale:1,imbalance:0,...overrides}});
test('layout ranking preserves intentional ties and rejects hidden or broken content',()=>{
  assert.equal(recommendLayout([option('standard'),option('tight')],'tight'),'tight');
  assert.equal(recommendLayout([option('standard',{overflow:true}),option('ff-details'),option('ff-simplify'),
    option('tight',{broken:true}),option('ff-recompose',{measured:false})],'standard'),undefined);
  assert.equal(recommendLayout([option('standard',{scale:.88}),option('ff-recompose')],'standard'),'ff-recompose');
  assert.equal(recommendLayout([option('standard',{issue:'broken word'}),option('tight',{scale:.92})],'standard'),'tight');
});
test('do not recommend a nominal fit that conceals text or has unreadable labels',()=>{
  assert.equal(recommendLayout([option('standard',{issue:'split label'}),option('tight',{concealed:1}),
    option('auto-layout',{scale:0})],'standard'),undefined);
  assert.equal(layoutDescription(option('tight',{concealed:2}).report),'2 details need a click');
  assert.equal(layoutDescription({available:true,measured:false}),'Could not measure this layout');
});
test('compare the measured size and line breaks, not just the fit scale',()=>{
  const wide={...option('standard',{design:{bodySize:23,longest:6,kind:'Bullet'}}),name:'Standard'};
  const small={...option('tight',{design:{bodySize:18,longest:2,kind:'Bullet'}}),name:'Compact'};
  const clear={...option('ff-recompose',{scale:.96,design:{bodySize:23,longest:3,kind:'Bullet'}}),name:'Two columns'};
  const options=[small,wide,clear];
  assert.equal(recommendLayout(options,'standard'),'ff-recompose');
  assert.match(explainChoice(options,'standard','ff-recompose'),/6 lines to 3/);
  assert.match(explainChoice(options,'tight','ff-recompose'),/23 px instead of 18 px/);
  assert.match(explainChoice(options,'ff-recompose','ff-recompose'),/^Keep Two columns/);
  assert.match(layoutDescription(clear.report),/longest bullet: 3 lines/);
});
test('suggestions have a threshold; slight differences and intentional white space stay quiet',()=>{
  assert.equal(designTip({longest:3,kind:'Paragraph',columns:[3,2],imbalance:.33}),'');
  assert.match(designTip({columns:[7,2],imbalance:.71}),/7 \/ 2 lines/);
  assert.match(designTip({shortEnd:'Takeaway'}),/Takeaway ends/);
  assert.equal(recommendLayout([option('standard',{imbalance:.9}),option('auto-layout',{imbalance:.1})],'standard'),'auto-layout');
});
