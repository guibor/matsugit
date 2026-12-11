import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkDeck, findingsForFormat} from '../src/check.mjs';
const source=readFileSync(new URL('../../skills/matsugit/assets/matrix-clinic.md',import.meta.url),'utf8');
test('row split is slide-only and excludes already split or explicitly sized tables',()=>{
  assert.ok(!checkDeck(source).some(f=>f.splitTable));
  const plain=source.replace('::: {.content-table split-after="2"}\n','').replace('\n:::\n\n## Decide','\n\n## Decide');
  const split=t=>checkDeck(t).find(f=>f.splitTable);
  const f=split(plain); assert.equal(f.splitTable.rows,4);
  assert.equal(plain.slice(f.splitTable.from,f.splitTable.from+12),'| Capability');
  assert.deepEqual(findingsForFormat([f],'document'),[]);
  assert.ok(!split(source.replace('.content-table split-after="2"','.data-table')));
  assert.ok(!split(plain.replace('|---|---|---|','|----|---------|------|')));
});
