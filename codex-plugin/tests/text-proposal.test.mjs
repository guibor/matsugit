import test from 'node:test';
import assert from 'node:assert/strict';
import {textScope,textOptions,textRequest,proposalChange} from '../src/text-proposal.mjs';

const range=(source,label)=>({from:source.indexOf(label),to:source.indexOf(label)+label.length,label});
const label='From order to delivery.', source='## Private heading {#first}\n\n'+label+'\n\nMore private information.\n';
const scope=textScope(source,range(source,label));
test('selection requests exclude other text and do not require a path or a save',()=>{
  for(const kind of ['shorten','challenge','evidence','alternatives','clarify','diagram']) {
    const message=textRequest(scope,kind,'','abc');
    assert.ok(message.includes(label));
    assert.ok(!/private/i.test(message));
    assert.match(message,/matsugit_propose_text/);
  }
  assert.throws(()=>textRequest(scope,'custom','',''));
  assert.throws(()=>textOptions({options:[{text:'x'}]}));
  assert.deepEqual(textOptions({options:[],reason:'No evidence.'}),[]);
});
test('plain suggestions replace only the selected range and cannot inject layout or executable markup',()=>{
  const next=proposalChange(source,scope,'shorten','Delivery.');
  assert.equal(source.slice(0,next.from)+next.insert+source.slice(next.to),source.replace(label,'Delivery.'));
  for (const invalid of ['# New slide','1. One','---','::: end','\n**strong**','<svg>', 'a\n\nb','![x](.env)','https://example.org']) {
    assert.throws(()=>proposalChange(source,scope,'custom',invalid));
  }
  assert.throws(()=>proposalChange('stale '+source,scope,'shorten','Delivery.'));
  for (const text of ['::: agent-comment\n'+label+'\n:::','```\n'+label+'\n```','::: notes\n'+label+'\n:::']) {
    assert.throws(()=>textScope(text,range(text,label)));
  }
  const heading=range(source,'Private heading');
  assert.equal(proposalChange(source,heading,'shorten','Short').insert,'Short');
});
test('a flow is constructed only from bounded plain labels on a standalone paragraph',()=>{
  assert.equal(proposalChange(source,scope,'diagram','Place order\nDelivery').insert,
    '```mermaid\nflowchart LR\n  step0["Place order"] --> step1["Delivery"]\n```');
  assert.throws(()=>proposalChange(source,range(source,'order'),'diagram','Place order\nDelivery'));
  for (const invalid of ['Only one','Step\n```','One\n"]; click B','a\nb\nc\nd\ne\nf\ng']) {
    assert.throws(()=>proposalChange(source,scope,'diagram',invalid));
  }
});
