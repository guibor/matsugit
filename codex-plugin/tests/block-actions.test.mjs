import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {spreadsheet, pasteTable, paragraphMove, moveToColumn, numberSeries, numberChange} from '../src/block-actions.mjs';

const at=(doc,part)=>EditorState.create({doc,selection:{anchor:doc.indexOf(part),head:doc.indexOf(part)+part.length}});

test('only rectangular sheets on a blank line become inert Markdown data',()=>{
  const cells='Stage\tDetail\r\nA\t"Line 1\nLine 2"\r\nB\t![](secret.png) | <x>\r\n';
  const text=spreadsheet(cells);
  assert.equal(text,'| Stage | Detail |\n| --- | --- |\n| A | Line 1<br>Line 2 |\n| B | !\\[\\](secret.png) \\| &lt;x&gt; |');
  for(const invalid of ['A\tB','A\tB\nC','a,b\nc,d','A\tB\nC\t"unfinished'])
    assert.equal(spreadsheet(invalid),undefined);
  for(const doc of ['## H','```\n\n```','---\n\n---','::: notes\n\n:::']) {
    assert.equal(pasteTable(EditorState.create({doc,selection:{anchor:doc.indexOf('\n')+1}}),cells),undefined);
  }
  const state=EditorState.create({doc:'## H\n\nOther',selection:{anchor:5}});
  assert.equal(state.update(pasteTable(state,cells)).newDoc.toString(),'## H\n\n'+text+'\n\nOther');
});

test('number transformations keep the measured values, request missing labels and reject partial selections',()=>{
  const input='Monday: 10%\nTuesday: 15%\nFriday: 12%';
  const s=at('## Trend\n\n'+input,input);
  const series=numberSeries(s);
  const result=s.update({changes:numberChange(series,series.items.map(m=>m.label))}).newDoc.toString();
  assert.match(result,/#### Tuesday\n\*\*15%\*\*/);
  assert.equal(numberSeries(at('Note 10%, 12%, 15%','10%, 12%, 15%')),undefined);
  assert.throws(()=>numberChange(series,['Mon','','Fri']));
  assert.equal(numberSeries(at('10%, 12%, 15%','10%, 12%, 15%')).items.length,3);
  for(const text of ['## January: 10%\n## April: 12%', '> Pace: 10%\n> Range: 12%',
      '[Plan](#plan): 10%\nActual: 12%', '**Plan**: 10%\nActual: 12%']) {
    assert.equal(numberSeries(at(text,text)),undefined);
  }
  assert.equal(numberSeries(at('- Planned: 20\n- Actual: 15','- Planned: 20\n- Actual: 15')).items.length,2);
});

test('move a paragraph both ways without damage to implicit or explicit column boundaries',()=>{
  for (const doc of [
    ':::: columns\n#### Left\n\nProof.\n\n#### Right\n\nMore.\n::::',
    ':::: columns\n::: column\n#### Left\n\nProof.\n:::\n::: column\n#### Right\n\nMore.\n:::\n::::',
  ]) for(const [phrase,index] of [['Proof.',1],['More.',0]]) {
    const s=at(doc,phrase), edit=moveToColumn(paragraphMove(s),index);
    const result=s.update(edit).newDoc.toString();
    assert.equal(result.slice(edit.selection.anchor,edit.selection.head),phrase);
    assert.equal(result.split(phrase).length,2);
    assert.equal(result.indexOf(phrase)>result.indexOf('#### Right'),!!index);
    assert.deepEqual(result.match(/^[:#].*$/gm),doc.match(/^[:#].*$/gm));
  }
});
