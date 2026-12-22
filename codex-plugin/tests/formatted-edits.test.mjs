import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {markdown} from '@codemirror/lang-markdown';
import {GFM} from '@lezer/markdown';
import {editingNote,formattedChange,headingLabel,inlineAt,styleChange,textStyle} from '../src/formatted-edits.mjs';
import {proseFormatEdit} from '../src/prose-edit.mjs';
import {frontmatterLength, structure} from '../src/structure.mjs';

const stateAt=(doc,anchor,head=anchor)=>EditorState.create({doc,selection:{anchor,head},extensions:[markdown({extensions:GFM})]});
function change(doc,from,to,insert='',selection=[from,to]) {
  const state=stateAt(doc,...selection);
  const plan=formattedChange(state,{from,to,insert},frontmatterLength(doc),
    structure(doc).blocks.filter(b=>b.syntax==='callout'));
  if (plan.blocked) return null;
  return state.update({changes:plan.change}).newDoc.toString();
}

test('replace a rendered title, even when the browser includes its hidden edges',()=>{
  assert.equal(change('## {#id}',3,3,'New'),'## New {#id}');
  for (let n=1;n<=6;n++) {
    const prefix='#'.repeat(n)+' ';
    for (const suffix of ['',' {#stable}',' {#stable .tight .collapsible}',' ###',' {.tight} ##']) {
      const line=prefix+'Title'+suffix, doc=line+'\nBody';
      for (const start of [0,prefix.length]) for (const end of [prefix.length+5,line.length,line.length+1])
        assert.equal(change(doc,start,end,'New'),prefix+'New'+suffix+'\nBody');
      assert.equal(change(doc,0,prefix.length,'',[prefix.length]),null);
      if (suffix) assert.equal(change(doc,prefix.length+5,line.length,'',[prefix.length+5]),null);
    }
  }
});

test('a single-line selection cannot detach a title from its anchor or consume the next paragraph',()=>{
  const suffix=' {#anchor .tight}', body='\nOther';
  for (const label of ['Name','**Bold**','[A link](#ref)','First **bold**','*Title* end']) {
    const line='## '+label+suffix, base=stateAt(line+body,0);
    for (let from=0; from<=line.length; from++) for (let to=from; to<=line.length; to++) {
      const state=base.update({selection:{anchor:from,head:to}}).state;
      for (const insert of ['', 'Q', '\n']) {
        if (!insert && from===to) continue;
        const plan=formattedChange(state,{from,to,insert});
        if (plan.blocked) continue;
        const next=state.update({changes:plan.change}).newDoc.toString();
        assert.ok(next.endsWith(body) && next.split('#anchor').length===2 &&
          next.split('\n').some(s=>s.startsWith('## ') && s.endsWith(suffix)),
          JSON.stringify({line,from,to,insert,next}));
      }
    }
  }
});

test('change a heading level without dropping attributes or changing a standalone paragraph',()=>{
  function restyle(doc,level) {
    const state=stateAt(doc,doc.indexOf('Plan'));
    const change=styleChange(textStyle(state,structure(doc),frontmatterLength(doc)),level);
    return change && state.update({changes:change}).newDoc.toString();
  }
  assert.equal(restyle('## Plan {#id .tight}',3),'### Plan {#id .tight}');
  assert.equal(restyle('## Plan {#id .tight}',0),null);
  assert.equal(restyle('## - Plan',0),null);
  assert.equal(restyle('## Plan',0),'Plan');
  assert.equal(restyle('One.\n\nPlan',2),'One.\n\n## Plan');
  for (const doc of ['---\ntitle: Plan\n---','- Plan','Part of\nPlan','Plan\nwraps','~~~\nPlan\n~~~',
                     '| Plan |\n|---|\n|1|','::: takeaway\nPlan\n:::','::: takeaway\nPlan'])
    assert.equal(restyle(doc,2),null,doc);
});

test('Enter and multi-line paste leave the ID on the original heading',()=>{
  const doc='## Draft plan {#one .tight}\nA sentence.';
  assert.equal(change(doc,13,14,'\n',[13]),'## Draft plan {#one .tight}\n\nA sentence.');
  assert.equal(change(doc,8,9,'\n'),'## Draft {#one .tight}\nplan\nA sentence.');
  assert.equal(change(doc,3,3,'\n'),'\n'+doc);
  assert.equal(change(doc,3,13,'First\nSecond'),'## First {#one .tight}\nSecond\nA sentence.');
  assert.equal(change(doc,0,0,'Another line.\n\n'),'Another line.\n\n'+doc);
});

test('rename selects only the words inside a styled or linked title',()=>{
  for (const text of ['**Name**','_Name_','[Name](#detail)','**[Name](#detail)**','[**Name**](#detail)',
                      '[Name]{.hover-note title="Notes"}']) {
    const title='## '+text+' {#anchor}', doc=title+'\n\nMore text.';
    const i=doc.indexOf('Name'), state=stateAt(doc,i);
    assert.deepEqual(headingLabel(state,state.doc.line(1)),{from:i,to:i+4},text);
    for (const [from,to] of [[i,i+4],[0,title.length],[0,title.length+1]])
      assert.equal(change(doc,from,to,'Plan'),doc.replace('Name','Plan'),text);
    assert.equal(change(doc,i+4,i+4,'\n'),title+'\n\n\nMore text.',text);
    assert.equal(change(doc,3+text.length,title.length+1),null,text);
  }
});

test('keep spaces and line breaks outside hidden markup, and identify the explanation field',()=>{
  for (const text of ['**word**','*word*','[word](#target)','**[word](#target)**','[**word**](#target)',
                      '[word](#target "Notes"){.evidence}','[word]{.hover-note title="Notes"}']) {
    const doc='One '+text+' left.', i=doc.indexOf('word');
    for (const space of text.includes('[')?['\n']:[' ','\n']) {
      assert.equal(change(doc,i,i,space),'One '+space+text+' left.',text);
      assert.equal(change(doc,i+4,i+4,space),'One '+text+space+' left.',text);
    }
    assert.equal(editingNote(stateAt(doc,i)),false);
    if (!text.includes('Notes')) continue;
    const j=doc.indexOf('Notes');
    assert.equal(editingNote(stateAt(doc,j,j+5)),true);
    assert.equal(change(doc,j,j+5,'New text'),doc.replace('Notes','New text'));
    assert.equal(change(doc,j,j+5,'Two\nlines'),null);
    assert.equal(change(doc,i,i+4),'One  left.');
  }
});

test('editing a phrase word by word neither reveals emphasis marks nor ends a link',()=>{
  const doc='One **first last** left.';
  assert.equal(change(doc,6,11),'One  **last** left.');
  assert.equal(change(doc,12,16),'One **first**  left.');
  const link='See [first](#here).';
  assert.equal(change(link,10,10,' '),'See [first ](#here).');
  assert.equal(change('See [first ](#here).',11,11,'steps'),'See [first steps](#here).');
});

test('no join across a title, even from another line; complete sections remain removable',()=>{
  const doc='Prior.\n## Title {#ref}\nBody\n\n## Next\nTail';
  const start=doc.indexOf('##'), body=doc.indexOf('Body'), next=doc.indexOf('## Next');
  assert.equal(change(doc,start-1,start),null);
  assert.equal(change(doc,3,start+4),null);
  assert.equal(change(doc,3,body+2),null);
  assert.equal(change(doc,body-1,body,'',[body]),null);
  assert.equal(change(doc,start,next),'Prior.\n## Next\nTail');
  assert.equal(change(doc,0,doc.length,'New'),'New');
  assert.equal(change(doc,body+5,next),'Prior.\n## Title {#ref}\nBody\n## Next\nTail');
});

test('do not apply heading protection to syntax examples or settings',()=>{
  for (const doc of ['---\n## Label\n---\n','~~~text\n## Label\n~~~\n']) {
    const from=doc.indexOf('##');
    assert.equal(change(doc,from,from+3),doc.replace('## ',''));
  }
});

test('quoted takeaway markers survive joins, paste and whole-line replacement',()=>{
  const doc='Body\n\n> [!TAKEAWAY]\n> First\n> Second\n\nEnd';
  const marker=doc.indexOf('>'), a=doc.indexOf('First'), b=doc.indexOf('Second');
  assert.equal(change(doc,a-2,a,'',[a]),null);
  assert.equal(change(doc,a-3,a-2,'',[a-3]),null);
  assert.equal(change(doc,marker,a-3),null);
  assert.equal(change(doc,a-2,b-2,'New'),doc.replace('First','New'));
  assert.equal(change(doc,a,a+5,'A\nB'),doc.replace('First','A\n> B'));
  assert.equal(change(doc,a,a+5,'A\n> B'),doc.replace('First','A\n> B'));
  for (const [from,to,selection] of [[b-2,b,b],[b-3,b-2,b-3],[b-3,b,b]])
    assert.equal(change(doc,from,to,'',[selection]),doc.replace('First\n> Second','FirstSecond'));
  assert.equal(change(doc,marker,b+6),'Body\n\n\n\nEnd');
  assert.equal(change('> A quote',0,2,'',[2]),'A quote');
});

test('replace link text, guard destinations, remove empty styles and preserve neighbouring prose',()=>{
  const doc='See [trial](https://example.org "Notes") today.';
  const end=doc.indexOf(' today.');
  assert.equal(change(doc,5,10,'results'),doc.replace('trial','results'));
  assert.equal(change(doc,10,end),null);
  assert.equal(change(doc,4,5),null);
  assert.equal(change(doc,5,10),'See  today.');
  assert.equal(change(doc,10,10,'\n'),doc.replace(' today.','\n today.'));
  assert.equal(change(doc,7,7,'\n'),null);
  assert.equal(inlineAt(stateAt(doc,6))[0].type,'Link');
  for (const marked of ['**x**','_x_','~~x~~','\x60x\x60','**[x](#end)**','[**x**](#end)']) {
    const text='One '+marked+' two', x=text.indexOf('x');
    assert.equal(change(text,x,x+1),'One  two',text);
    assert.equal(change(text,x,x+1,'y'),text.replace('x','y'),text);
  }
});

test('toolbar and shortcut remove the style of a multi-word phrase as one edit',()=>{
  const state=stateAt('This **takes time** to do',10);
  const tr=state.update(proseFormatEdit(state,'**'));
  assert.equal(tr.newDoc.toString(),'This takes time to do');
  assert.equal(tr.newSelection.main.head,8);
  assert.equal(proseFormatEdit(stateAt('See [the plan](#plan)',7),'**'),false);
});
