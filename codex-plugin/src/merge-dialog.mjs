import {createElement, ChevronLeft, ChevronRight} from 'lucide';
import {mergeResult} from './merge-result.mjs';

export function mergeDialog() {
  const $ = id => document.getElementById(id), dialog = $('merge-dialog');
  let plan, conflicts = [], choices = [], position = 0, apply, busy = false, cancel, applied = false, options = {};
  // close is queued. Rechecking may already have opened a newer review.
  dialog.addEventListener('close', () => { if (!dialog.open && !applied) cancel?.(); });
  $('merge-previous').replaceChildren(createElement(ChevronLeft));
  $('merge-next').replaceChildren(createElement(ChevronRight));
  function controls() {
    const remaining = conflicts.length - choices.filter(value => typeof value === 'string').length;
    $('merge-count').textContent = conflicts.length ? `Passage ${position + 1} of ${conflicts.length} (${remaining} to review)` : 'No overlapping edits';
    $('merge-apply').disabled = busy || remaining > 0;
    $('merge-all').hidden = conflicts.length < 2;
    $('merge-all').disabled = busy || !remaining;
    $('merge-previous').disabled = busy || position === 0;
    $('merge-next').disabled = busy || position >= conflicts.length - 1;
    for (const id of ['merge-mine', 'merge-file', 'merge-both', 'merge-cancel', 'merge-recheck', 'merge-versions']) $(id).disabled = busy;
    $('merge-result').readOnly = busy;
    $('merge-preview').hidden = remaining > 0;
    if (!remaining) $('merge-complete').value = mergeResult(plan, choices);
  }
  function show() {
    const conflict = conflicts[position];
    $('merge-conflict').hidden = !conflict;
    if (conflict) {
      $('merge-line').textContent = `Base line ${conflict.line}`;
      $('merge-base').value = conflict.base;
      $('merge-local').value = conflict.local;
      $('merge-incoming').value = conflict.incoming;
      $('merge-result').value = choices[position] ?? conflict.local;
    }
    controls();
  }
  function choose(value) { choices[position] = value; $('merge-result').value = value; controls(); }
  $('merge-mine').onclick = () => choose(conflicts[position].local);
  $('merge-file').onclick = () => choose(conflicts[position].incoming);
  $('merge-all').onclick = () => {
    choices = conflicts.map((part, i) => choices[i] ?? part.incoming);
    $('merge-preview').open = true;
    show();
  };
  $('merge-both').onclick = () => {
    const {local, incoming} = conflicts[position];
    choose(local + (local && incoming && !local.endsWith('\n') ? '\n' : '') + incoming);
  };
  $('merge-result').oninput = () => { choices[position] = $('merge-result').value; controls(); };
  $('merge-previous').onclick = () => { position--; show(); };
  $('merge-next').onclick = () => { position++; show(); };
  $('merge-cancel').onclick = () => dialog.close();
  $('merge-recheck').onclick = () => { const recheck = options.recheck; dialog.close(); void recheck?.(); };
  $('merge-versions').onclick = () => { const versions = options.versions; dialog.close(); void versions?.(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('keydown', event => {
    if (event.altKey && ['ArrowLeft','ArrowRight'].includes(event.key)) {
      event.preventDefault(); $(event.key === 'ArrowLeft' ? 'merge-previous' : 'merge-next').click();
    }
  });
  $('merge-apply').onclick = async () => {
    busy = true; controls(); $('merge-status').textContent = options.progress || 'Backing up your draft and checking the file version...';
    try { await apply(mergeResult(plan, choices)); applied = true; dialog.close(); }
    catch (error) { $('merge-status').textContent = error.message; $('merge-recheck').hidden = !options.recheck; }
    finally { busy = false; controls(); }
  };
  return {open(value, onApply, onCancel, settings = {}) {
    options = settings;
    cancel = onCancel; applied = false;
    plan = value; conflicts = plan.segments.filter(segment => !('text' in segment));
    choices = []; position = 0; apply = onApply;
    $('merge-title').textContent = options.title || (options.save ? 'Review before saving' : 'Review changes');
    $('merge-apply').textContent = options.applyLabel || (options.save ? 'Save reviewed file' : 'Use reviewed draft');
    $('merge-local-label').textContent = options.localLabel || 'Your draft';
    $('merge-incoming-label').textContent = options.incomingLabel || 'Saved file (changed elsewhere)';
    $('merge-file').textContent = options.incomingChoice || 'Keep file edit';
    $('merge-context').hidden = !options.context;
    $('merge-context').textContent = options.context || '';
    $('merge-recheck').hidden = true;
    $('merge-options').hidden = !options.versions; $('merge-options').open = false;
    $('merge-status').textContent = options.status || (options.save ? 'No file has been written. Your draft stays available if you close this review.' : 'Changes apply to the draft only. The file is not saved.');
    $('merge-preview').open = !conflicts.length;
    show(); dialog.showModal();
  }, isOpen: () => dialog.open};
}
