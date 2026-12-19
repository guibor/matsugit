import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewTextChange,previewTextRange} from '../src/preview-text.mjs';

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
