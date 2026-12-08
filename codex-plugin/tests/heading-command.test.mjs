import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {markdown} from '@codemirror/lang-markdown';
import {headingCommand} from '../src/heading-command.mjs';

function tryCommand(marked) {
  const pos=marked.indexOf('|'), doc=marked.replace('|','');
  const state=EditorState.create({doc,extensions:markdown()});
  const range=headingCommand(state,pos);
  return range && [doc.slice(range.from,pos),doc.slice(0,range.removeFrom)+doc.slice(range.removeTo)];
}
test('heading commands consume the token, not the Markdown heading or its attributes',()=>{
  for (const [typed,expected] of [
    ['## Review/hide-slide|','## Review'],
    ['## /hide-slide| Review','## Review'],
    ['## A /hide-slide| longer review','## A longer review'],
    ['## Review /hide-slide| {#id .ruled} ###','## Review {#id .ruled} ###'],
    ['## Review {#id} /hide-slide|','## Review {#id}'],
    ['Section /hide-slide|\n-------','Section\n-------']
  ]) assert.deepEqual(tryCommand(typed),['/hide-slide',expected]);
});
test('body text, literal headings, links and attribute strings do not open heading commands',()=>{
  for (const typed of ['Some text /hide|','\x60\x60\x60md\n## Not a title /hide|\n\x60\x60\x60',
    '## See https://example.org/hide|','## See [the link](https://host/hide|)',
    '## See \x60/hidden| code\x60','## Heading {title="try /hide| here"}',
    '::: columns\n## Example /hide|\n:::','---\ntitle: Example /hide|\n---'])
    assert.equal(tryCommand(typed),null,typed);
});
