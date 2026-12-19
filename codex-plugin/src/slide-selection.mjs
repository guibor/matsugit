import {createElement, ListChecks, X} from 'lucide';
import {headingClass} from './section-actions.mjs';
import {structure} from './structure.mjs';

// Selections are the existing Markdown visibility flags, never a second deck.
// Positions distinguish duplicate titles. Continuations follow their H2.
export function slideChoices(source, model) {
  const end = structure(source).exportEnd?.from ?? Infinity;
  return model.slides.filter(slide => slide.from < end).map(slide => {
    const {active, change} = headingClass(source, slide, 'skip-slide');
    return {slide, visible: !active, change};
  });
}

export function visibilityChange(choices, selected) {
  if (!choices.some(choice => selected.has(choice.slide.from))) return null;
  const changed = choices.filter(choice => choice.visible !== selected.has(choice.slide.from));
  if (!changed.length) return null;
  return {changes: changed.map(choice => choice.change), anchor: changed[0].slide.from};
}

const $ = id => document.getElementById(id);
export function slideSelection({editor, state, enabled, apply, notice, finish}) {
  const dialog = $('slide-selection'), list = $('slide-choices'), open = $('story-selection');
  let snapshot, owner, choices = [], selected;
  open.prepend(createElement(ListChecks));
  $('slide-selection-close').append(createElement(X));
  $('slide-selection-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    list.replaceChildren();
    snapshot = selected = null;
    choices = [];
  });
  function refresh() {
    $('slide-choice-count').textContent = selected.size + ' of ' + choices.length;
    $('slide-choice-apply').disabled = !visibilityChange(choices, selected);
  }
  function setAll(visible) {
    selected.clear();
    if (visible) for (const choice of choices) selected.add(choice.slide.from);
    for (const input of list.querySelectorAll('input')) input.checked = visible;
    refresh();
  }
  $('slide-choice-all').onclick = () => setAll(true);
  $('slide-choice-none').onclick = () => setAll(false);
  $('slide-selection-form').onsubmit = event => {
    event.preventDefault();
    if (snapshot !== editor.state.doc || owner !== (state.session || state.uri) || !enabled()) {
      dialog.close();
      notice('The draft changed. Choose slides again to review the new outline.');
      return;
    }
    const result = visibilityChange(choices, selected);
    if (!result) return;
    const summary = selected.size + ' of ' + choices.length + ' slides selected. The document keeps all sections.';
    dialog.close();
    apply(result, summary);
  };
  return (source, model, org) => {
    const items = org ? [] : slideChoices(source, model);
    const count = items.filter(choice => choice.visible).length;
    const total = org ? model.slides.length : items.length;
    const empty = (org ? model.slides : items.map(choice => choice.slide)).filter(slide => slide.empty).length;
    $('story-count').textContent = (count < total && !org ? count + ' of ' : '') + total
      + (total === 1 ? ' slide' : ' slides') + (empty ? ' / ' + empty + ' empty' : '');
    open.disabled = !items.length || !enabled();
    open.onclick = () => {
      finish();
      if (!enabled() || source !== editor.state.doc.toString()) return;
      snapshot = editor.state.doc;
      owner = state.session || state.uri;
      choices = items;
      selected = new Set();
      list.replaceChildren();
      let section;
      for (const {slide, visible} of choices) {
        if (slide.parent && section !== slide.parent) {
          section = slide.parent;
          const group = document.createElement('strong');
          group.textContent = section.label;
          list.append(group);
        }
        const label = document.createElement('label'), input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = visible;
        if (visible) selected.add(slide.from);
        input.onchange = () => {
          if (input.checked) selected.add(slide.from);
          else selected.delete(slide.from);
          refresh();
        };
        const number = document.createElement('span');
        number.textContent = slide.number;
        const name = document.createElement('span');
        name.textContent = slide.label || 'Untitled slide';
        label.append(input, number, name);
        list.append(label);
      }
      refresh();
      dialog.showModal();
      list.querySelector('input')?.focus();
    };
  };
}
