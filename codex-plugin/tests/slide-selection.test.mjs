import {test} from 'node:test';
import assert from 'node:assert/strict';
import {storyModel} from '../src/story-model.mjs';
import {slideChoices, visibilityChange} from '../src/slide-selection.mjs';

test('selection preserves ids, continuation and working material', () => {
  const source = '# Team\n\n## Choice {#one .tight}\n\nFirst\n\n---\n\nMore\n\n'
    + '## Choice {#two .skip-slide}\n\nSecond\n\n:::: columns\n## Inside\n::::\n\n'
    + '<!-- matsugit:export-end -->\n\n## Private\n\nDraft\n';
  const choices = slideChoices(source, storyModel(source));
  assert.deepEqual(choices.map(c => [c.slide.label, c.visible]), [['Choice', true], ['Choice', false]]);
  const [one, two] = choices.map(c => c.slide.from);
  assert.equal(visibilityChange(choices, new Set()), null);
  assert.equal(visibilityChange(choices, new Set([one])), null);
  const {changes, anchor} = visibilityChange(choices, new Set([two]));
  assert.equal(anchor, one);
  const next = changes.reduceRight((s, c) => s.slice(0,c.from)+c.insert+s.slice(c.to), source);
  assert.equal(next, source.replace('{#one .tight}', '{#one .tight .skip-slide}').replace('{#two .skip-slide}', '{#two}'));
});
