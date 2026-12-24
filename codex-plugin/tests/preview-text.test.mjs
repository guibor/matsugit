import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Text} from '@codemirror/state';
import {previewTextChange,previewTextRange,mappedRange} from '../src/preview-text.mjs';

test('a verified region edits only the intended repeated text, not its grammar',()=>{
  const doc=Text.of(['## Intro {#stable}', 'Repeat.', '', 'Repeat.', '| **Lee** | Lee |', '::: notes', 'Repeat.', ':::']);
  for (const [row,column,label,expected] of [[1,0,'Intro','## Kim {#stable}'],[4,0,'Repeat.','Kim'],
      [5,1,'Lee','| **Kim** | Lee |'],[5,2,'Lee','| **Lee** | Kim |']]) {
    const range=mappedRange(doc,{row,column},label);
    const {from,to,insert}=previewTextChange(range,'Kim');
    const result=doc.replace(from,to,Text.of([insert]));
    assert.equal(result.line(row).text,expected);
    assert.equal(result.line(2).text,'Repeat.');
  }
  for (const [row,column,label] of [[4,0,'Other'],[4,1,'Repeat.'],[7,0,'Repeat.'],[1,0,'#stable'],[5,3,'Lee']])
    assert.equal(mappedRange(doc,{row,column},label),undefined);
});

test('preview edits identify one exact plain line, never the rendered offset', () => {
  for (const prefix of ['', '### ', '- ', '1. ']) {
    const before='## Review {#stable}\n\n'+prefix, after='\n\nOther text.';
    const source=before+'Schedule the trial.'+after;
    const range=previewTextRange(source,'Schedule the trial.');
    assert.equal(range.from,before.length);
    const change=previewTextChange(range,'Repeat the trial.');
    assert.equal(source.slice(0,change.from)+change.insert+source.slice(change.to),before+'Repeat the trial.'+after);
    assert.equal(previewTextChange(range,range.label),null);
    for (const value of ['','### Slide',':::','New\nline','<a>','*emphasis*','[link](url)','---','1. List'])
      assert.throws(()=>previewTextChange(range,value));
  }
});

test('preview edits do not guess between copies or operate on hidden or rich content', () => {
  for (const source of ['Same\n\nSame', '### Same {#id}', 'Not the Same','**Same**','Same words.',
    '~~~\nSame\n~~~','---\ntitle: |\n  Same\n---','::: notes\nSame\n:::',
    '::: agent-comment\nSame\n:::','::: chart\nSame\n:::','| Same |']) {
    assert.equal(previewTextRange(source,'Same'),undefined,source);
  }
});
