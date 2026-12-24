import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {audienceEdits,audienceRows,audienceSettings} from '../src/audiences.mjs';

const edit=(source,view,items)=>EditorState.create({doc:source}).update({changes:audienceEdits(source,view,items)}).newDoc.toString();
const text='## Decision {.tight}\n\nOne\n\n## Result {#res}\n\nTwo\n\n## Decision\n\nThree\n\n<!-- matsugit:export-end -->\n\n## Private\n';
test('ordered views use stable heading IDs, not titles or positions, and never change bodies',()=>{
  const rows=audienceRows(text);
  assert.deepEqual(rows.map(r=>r.id),['section-decision','res','section-decision-2']);
  const next=edit(text,'leads',[{id:'res',brief:true},rows[0]]);
  assert.match(next,/## Decision \{#section-decision \.tight\}/);
  assert.ok(next.endsWith('## Decision\n\nThree\n\n<!-- matsugit:export-end -->\n\n## Private\n'));
  const entries=audienceSettings(next).views;
  assert.deepEqual(entries.get('leads'),[{id:'res',brief:true},{id:'section-decision',brief:false}]);
  const second=edit(next,'team',[rows[1]]);
  assert.equal(audienceSettings(second).views.size,2);
  const compact=edit(next,'sales',[{id:'res',compact:true}]);
  assert.equal(audienceSettings(compact).views.get('sales')[0].compact,true);
  assert.equal(edit(compact,'sales',null),next);
  assert.equal(edit(second,'team',null),next);
  assert.ok(!edit(next,'leads',null).includes('matsugit-views:'));
  assert.equal(audienceRows(next.replace('#section-decision ',''))[0].id,'section-decision-2');
});
test('leave unusual YAML alone and reject ambiguous destinations',()=>{
  const metadata='---\ntitle: Trial # keep this\nauthor: [Team]\n---\n';
  assert.ok(edit(metadata+text,'work',[{id:'res'}]).includes(metadata.slice(4)));
  for(const yaml of ['matsugit-views: {}','matsugit-views:\n  team:\n    - first','matsugit-views:\n  team: [res] # keep']) {
    assert.throws(()=>edit('---\n'+yaml+'\n---\n'+text,'work',[{id:'res'}]));
  }
  for(const key of ['','bad/view','../copy','bad\nkey']) assert.throws(()=>edit(text,key,[{id:'res'}]));
  assert.throws(()=>edit(text,'team',[{id:'unknown'}]));
  assert.throws(()=>edit(text,'team',[{id:'res'},{id:'res'}]));
  assert.throws(()=>edit('## Copy {#res}\n\n'+text,'team',[{id:'res'}]));
});
