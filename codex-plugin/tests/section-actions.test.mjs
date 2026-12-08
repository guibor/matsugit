import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sectionActions,presentationHeadings} from '../src/section-actions.mjs';
import {structure} from '../src/structure.mjs';

const apply=(text,c)=>text.slice(0,c.from)+c.insert+text.slice(c.to);
const action=(text,needle,name)=>sectionActions(text,text.indexOf(needle)).find(a=>a.name===name);
test('hide and restore the same slide without changing IDs, quoted attributes or body',()=>{
  const src='## Detail {#anchor data-note="not .skip-slide"} ##\n\nA\n\n---\n\nB\n\n## Detail\n\nC\n';
  const next=apply(src,action(src,'A','hide-slide').change);
  assert.match(next,/data-note="not .skip-slide" .skip-slide}/);
  assert.equal(apply(next,action(next,'B','show-slide').change),src);
  assert.deepEqual(presentationHeadings(next,structure(next)).map(h=>[h.label,h.occurrence]),[['Detail',0]]);
  assert.equal(action('# Root\n','Root','hide-slide'),undefined);
});
test('folding cannot apply to a title and inherits from marked sections',()=>{
  const src='# Root\n\n## Parent\n\n### Child\n\n## Sibling';
  assert.equal(action(src,'Root','fold-section'),undefined);
  const marked=apply(src,action(src,'Parent','fold-section').change);
  assert.equal(action(marked,'Child','fold-section'),undefined);
  assert.ok(action(marked,'Sibling','fold-section'));
  assert.equal(apply(marked,action(marked,'Parent','unfold-section').change),src);
  const yaml='---\ntitle: Keep\ndocument-collapsible: false # preserve\n---\n'+src;
  const all=apply(yaml,action(yaml,'Parent','fold-document').change);
  assert.equal(action(all,'Child','fold-section'),undefined);
  assert.equal(apply(all,action(all,'Child','unfold-document').change),yaml);
});
