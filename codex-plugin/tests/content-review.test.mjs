import test from 'node:test';
import assert from 'node:assert/strict';
import {structure} from '../src/structure.mjs';
import {checkDeck} from '../src/check.mjs';
import {splitProposal} from '../src/content-review.mjs';

test('explicit requirement references check only one unambiguous status',()=>{
  const text='## Launch\n\nREQ-27 is approved.\n\n## Audit\n\n| Requirement | Status |\n|---|---|\n| [REQ-27](https://example.invalid/27) | In review |\n';
  const review=s=>checkDeck(s).filter(f=>f.code==='evidence-mismatch');
  assert.match(review(text)[0].message,/REQ-27.*approved.*In review/);
  for(const s of [text.replace('approved','in review'), text.replace('is approved','might be approved'),
      text.replace('Status','Customer status'),text+'| REQ-27 | Approved |\n'])
    assert.deepEqual(review(s),[]);
});

test('freshness compares the full numeric series, never an arbitrary later date',()=>{
  const rows='| Year | Pilots |\n|---|---|\n| 2024 | 3 |\n| 2025 | 6 |\n';
  const text='## Overview\n\n::: {.chart unit="sites"}\n'+rows+':::\n\n## Appendix\n\n'+rows+'| 2026 | 9 |\n';
  const review=s=>checkDeck(s).filter(f=>f.code==='evidence-mismatch');
  assert.match(review(text)[0].message,/ends in 2025.*2026/);
  for(const s of [text.replace('Pilots','Projects'),text.replace('2024 | 3','2024 | 8'),
      text.replace('## Appendix','::: notes')+'\n:::\n',text+'\n'+rows])
    assert.deepEqual(review(s),[]);
});

test('exact, unambiguous metric references can jump in both directions',()=>{
  const text='## Summary\n\nCoverage reached 95% in 2026.\n\n## Evidence\n\n| Year | Coverage |\n|---|---|\n| 2025 | 94% |\n| 2026 | 91% |\n';
  const review=s=>checkDeck(s).filter(f=>f.code==='evidence-mismatch');
  const [f]=review(text);
  assert.equal(f.from,text.indexOf('Coverage reached'));
  assert.equal(f.related,text.indexOf('| 2026'));
  assert.match(f.message,/95%.*91%/);
  for (const s of [text.replace('95%','91.0%'),text.replace(' in 2026',''),text.replace('95%','95 hours'),
       text+'| 2026 | 92% |\n',text.replace('## Evidence','::: notes')+'\n:::\n',
       text.replace('## Evidence','~~~')+'\n~~~\n',text.replace('## Evidence','::: agent-comment')+'\n:::\n'])
    assert.deepEqual(review(s),[]);
});

test('review multiple evidence rows and duplicate anchors without rewriting facts',()=>{
  const t='## Summary {#s}\n\nTime was 15 days.\n\n## Data {#s}\n\n| Metric | Actual | Target |\n|---|---|---|\n| Time | 10 days | 15 days |\n| Rate | 2% | 3% |\n';
  const issues=checkDeck(t);
  const fact=issues.find(x=>x.code==='evidence-mismatch');
  assert.equal(fact.related,t.indexOf('| Time |'));
  assert.equal(fact.fix,undefined);
  assert.equal(issues.find(x=>x.code==='duplicate-target').related,0);
});

test('split proposals preserve claims, notes, line endings and all original characters',()=>{
  const body='## Summary\n\n### Claim\n\n- A\n- B\n- C\n- D\n\n::: takeaway\nSo what\n:::\n\n::: notes\nNote\n:::\n';
  const proposal=s=>splitProposal(s,structure(s),s.indexOf('## Summary'));
  const s='---\nslide-layout: structured\n---\n\n'+body;
  for (const draft of [s,s.replaceAll('\n','\r\n')]) {
    const {change}=proposal(draft);
    assert.equal(change.from,draft.indexOf('- C'));
    assert.equal(change.insert,draft.includes('\r')?'\r\n---\r\n\r\n':'\n---\n\n');
  }
  assert.equal(proposal(s.replace('- A\n- B\n- C\n- D','First paragraph.\n\nNext paragraph.')).label,'Next paragraph.');
  for (const draft of [body,s.replace('- A','1. A'),s.replace('- B','  - B'),s.replace('- C','---\n\n- C'),
    s.replace('- A','::: columns\n- A'),s.replace('## Summary','## Summary {.skip-slide}'),s.replace('- B','| B |')])
    assert.equal(proposal(draft),undefined);
});
