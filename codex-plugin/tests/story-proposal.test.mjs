import {test} from 'node:test';
import assert from 'node:assert/strict';
import {storyOutline,storyRequest,prepareStory} from '../src/story-proposal.mjs';

const head = '---\ntitle: Secret metadata\n---\n# Decision\n';
const a = '## Choice {#a}\n### Earlier claim\n\nPrivate evidence A.\n\n';
const b = '## Choice {#b}\n### Later claim\n\nPrivate evidence B.\n\n';
const tail = '<!-- matsugit:export-end -->\n## Working material\n';
const text = head+a+b+tail;
test('story request contains the draft outline, not bodies, metadata or working material', () => {
  const {outline} = storyOutline(text);
  assert.deepEqual(outline.map(s => s.slide),[1,2]);
  const request = storyRequest(outline,'Lead with the decision','example');
  assert.match(request,/Later claim/); assert.doesNotMatch(request,/Private evidence|Secret metadata|Working material/);
});
test('only ordered subtrees and approved titles change, including duplicate titles and explicit ids', () => {
  const {changes} = prepareStory(text,false,{reason:'Start with the decision',slides:[{slide:2,title:'Decision'},{slide:1}]});
  const result = changes.reverse().reduce((s,c)=>s.slice(0,c.from)+c.insert+s.slice(c.to),text);
  assert.equal(result,head+b.replace('Choice','Decision')+a+tail);
});
test('missing slides, cross-section moves and structural titles are refused', () => {
  for (const slides of [[{slide:1}], [{slide:1},{slide:1}], [{slide:1,title:'One\n## Two'},{slide:2}]])
    assert.throws(()=>prepareStory(text,false,{reason:'Try',slides}));
  assert.throws(()=>prepareStory(head+a+'# Next\n'+b,false,{reason:'Move',slides:[{slide:2},{slide:1}]}),/sections/);
});
