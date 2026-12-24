// "What's working, what's not": a status chip and a list of plain-language
// findings with Show / Fix / Ask AI. Fixes edit the draft as one Undo step and
// never save; the check itself never renders or calls a model.
import {createElement, CircleCheck, TriangleAlert, Lightbulb, X} from 'lucide';
import {checkDeck, checkSummary, rendererFinding, findingsForFormat} from './check.mjs';
import {storyModel} from './story-model.mjs';
import {slideSpacing, layoutControl} from './layout-edit.mjs';
import {splitProposal} from './content-review.mjs';
import {structure} from './structure.mjs';

const $ = id => document.getElementById(id);

// Backticked words in messages are source the reader may need to type.
function prose(text) {
  const fragment = document.createDocumentFragment();
  text.split(/(`[^`]+`)/).forEach(part => {
    if (part.startsWith('`') && part.length > 2) { const code = document.createElement('code'); code.textContent = part.slice(1, -1); fragment.append(code); }
    else if (part) fragment.append(part);
  });
  return fragment;
}

export function checkPanel({editor, isOrg, enabled, renderError, format = () => 'slides', renderedFindings = () => [], show, compare, previewSplit, askAgent, toggled = () => {}, changed = () => {}}) {
  const chip = $('check-status'), panel = $('check-panel'), list = $('check-list'), feedback = $('check-feedback');
  let findings = [], timer, revision = null;
  $('check-close').append(createElement(X));
  const text = () => editor.state.doc.toString();
  function compute() {
    let found;
    const measured = renderedFindings();
    try { found = checkDeck(text(), isOrg(), measured); }
    catch (error) { found = [{code: 'check', severity: 'tip', slide: null, title: '', from: null, line: null,
      message: 'The check could not read this document.', how: error.message}]; }
    // The renderer is the authority. Show its message when the check has no
    // explanation of its own, so a failed preview is never left unexplained.
    found = findingsForFormat(found, format());
    const failure = renderError();
    if (failure && !found.some(item => item.severity === 'problem')) found.unshift(rendererFinding(failure));
    // A measured fit problem supersedes the approximate word-count tip.
    found = found.filter(item => item.code !== 'slide-dense' || !measured.some(fit => fit.from === item.from));
    found.push(...measured.map(f=>({...f})));
    if (!isOrg()) for (const finding of found) {
      if (!['rendered-fit','slide-dense'].includes(finding.code) || finding.from === null) continue;
      const spacing = slideSpacing(text(),finding.from);
      if (finding.code==='slide-dense' || finding.splittable)
        finding.split=splitProposal(revision,structure(revision),finding.from);
      if (spacing && !spacing.active) finding.fix = {label:'Try compact spacing', changes:[slideSpacing(text(),finding.from,true)]};
    }
    return findingsForFormat(found, format()).sort((a,b) => Number(b.severity === 'problem') - Number(a.severity === 'problem'));
  }
  function item(finding) {
    const row = document.createElement('li'), head = document.createElement('div'), body = document.createElement('p');
    const how = document.createElement('p'), actions = document.createElement('div');
    row.className = 'check-item'; row.dataset.severity = finding.severity; row.dataset.code = finding.code;
    head.className = 'check-where';
    const kind = document.createElement('span'); kind.className = 'check-kind'; kind.textContent = finding.severity === 'problem' ? 'To fix' : 'Tip';
    const place = finding.slide ? `${format() === 'document' ? 'Section' : 'Slide'} ${finding.slide}: ${finding.title}` : finding.title ? `Section: ${finding.title}`
      : finding.code === 'renderer' ? 'Preview' : 'Top of the file';
    head.append(kind, document.createTextNode(place + (finding.line ? `, line ${finding.line}` : '')));
    body.className = 'check-message'; body.append(prose(finding.message));
    how.className = 'check-how'; how.append(prose(finding.how || ''));
    actions.className = 'check-actions';
    const button = (label, title, run) => {
      const control = document.createElement('button'); control.type = 'button'; control.textContent = label; control.title = title;
      control.onclick = run; actions.append(control); return control;
    };
    if (finding.from !== null) button('Show', 'Go to this line', () => show(finding.from));
    if (Number.isInteger(finding.related)) {
      const label=finding.code==='duplicate-target'?'First heading':'Show evidence';
      button(label,'Go to the referenced line',()=>{ if (revision===text()) show(finding.related); else refresh(); });
    }
    if (compare && !isOrg() && format()==='slides' && ['rendered-fit','table-dense','slide-dense'].includes(finding.code))
      button('Compare slide layouts','Preview alternatives before making a change',()=>compare(finding.from));
    if (finding.split && previewSplit && format()==='slides') {
      const {change,heading,label}=finding.split, snapshot=revision;
      button('Preview split','Continue before: '+label,()=>{
        if (snapshot!==text()) { refresh(); return; }
        const preview=snapshot.slice(0,change.from)+change.insert+snapshot.slice(change.from);
        previewSplit(heading,preview);
        const caption=document.createElement('small');
        caption.textContent='Second slide starts with: '+label;
        actions.replaceChildren(caption);
        button('Insert break','Add the previewed break to this draft.',()=>{
          if (!enabled() || snapshot!==text()) { refresh(); return; }
          editor.dispatch({changes:change,userEvent:'input',annotations:layoutControl.of(true)});
          refresh(); feedback.textContent='Added a slide break. Undo restores the previous slide.';
        });
        button('Cancel','Keep one slide.',refresh);
      });
    }
    if (finding.splitTable) button('Preview row split', 'Choose where the table continues on a second slide.', () => {
      if (revision !== text()) { refresh(); return; }
      const snapshot = revision, plan = finding.splitTable, nl = snapshot.includes('\r\n')?'\r\n':'\n';
      const lines = snapshot.slice(plan.from,plan.to).split(/\r?\n/);
      const boundary = document.createElement('select'), preview = document.createElement('div');
      boundary.setAttribute('aria-label','Split after row');
      for (let i=1;i<plan.rows;i++) boundary.add(new Option('After row '+i+': '+lines[i+1].split('|')[1].trim(),String(i)));
      boundary.value=String(Math.ceil(plan.rows/2));
      function paint() {
        preview.replaceChildren();
        const cut=Number(boundary.value);
        for (const [i, subset] of [lines.slice(2,2+cut),lines.slice(2+cut)].entries()) {
          const section=document.createElement('details'), label=document.createElement('summary'), table=document.createElement('table');
          label.textContent='Slide '+(i+1)+': '+subset.length+' rows'; section.append(label,table);
          for (const line of [lines[0],...subset]) {
            const row=table.insertRow();
            for (const cell of line.trim().slice(1,-1).split('|')) row.insertCell().textContent=cell.trim();
          }
          preview.append(section);
        }
      }
      actions.classList.add('check-split'); actions.replaceChildren(boundary,preview); boundary.onchange=paint; paint(); boundary.focus();
      button('Apply split','Only the slides split; Undo restores the draft.',()=>{
        if (!enabled() || text()!==snapshot) { refresh(); return; }
        const opener='::: {.content-table split-after="'+boundary.value+'"}';
        const changes=plan.opener ? {...plan.opener,insert:opener} : [
          {from:plan.from,insert:(plan.from && !/\n\s*\n$/.test(snapshot.slice(0,plan.from)) ? nl : '')+opener+nl},
          {from:plan.to,insert:nl+':::'+nl}];
        editor.dispatch({changes,userEvent:'input',annotations:layoutControl.of(true)});
        refresh(); feedback.textContent='Slides split. The reading document still has one table.';
      });
      button('Cancel','Leave the table unchanged.',refresh);
    });
    if (finding.fix) button(finding.fix.label, 'Change the draft. Undo restores it; nothing is saved.', () => {
      if (!enabled()) { feedback.textContent = 'Wait for the current operation, then try again.'; return; }
      // Findings carry offsets into the text they were computed from.
      if (revision !== text()) { refresh(); feedback.textContent = 'The text changed. The list is up to date now; try again.'; return; }
      editor.dispatch({changes: finding.fix.changes, userEvent: 'input', scrollIntoView: true, annotations:layoutControl.of(true),
        selection: {anchor: Math.min(...finding.fix.changes.map(change => change.from))}});
      refresh();
      feedback.textContent = 'Changed in your draft. Undo restores it. Nothing was saved.';
    }).className = 'check-fix';
    if (finding.from !== null && askAgent) {
      const slide = storyModel(text(), isOrg()).slides.findLast(node => node.from <= finding.from);
      if (slide) button('Ask AI', 'Send this problem and the slide to the current chat', () => askAgent(slide,
        `Fix this on the slide, keeping my content and meaning: ${finding.message} ${finding.how || ''}`.replaceAll('`', '')));
    }
    row.append(head, body, ...(finding.how ? [how] : []), actions);
    return row;
  }
  function refresh() {
    clearTimeout(timer);
    revision = text(); findings = compute();
    const summary = checkSummary(findings);
    chip.dataset.kind = summary.problems ? 'problem' : summary.tips ? 'tip' : 'ok';
    $('check-icon').replaceChildren(createElement(summary.problems ? TriangleAlert : summary.tips ? Lightbulb : CircleCheck));
    $('check-label').textContent = !findings.length ? 'Check draft' : summary.label;
    const documentMode = format() === 'document';
    $('check-slides').hidden = documentMode;
    $('check-slides-status').hidden = documentMode;
    $('compare-layouts').hidden = documentMode || isOrg() || !compare;
    panel.setAttribute('aria-label', documentMode ? 'Document check' : 'Slide check');
    chip.title = summary.problems ? 'Open issues for this view.' : summary.tips ? 'Open suggestions for this view.' : documentMode ? 'No document problems found' : 'No problems found in the slide structure';
    $('check-summary').textContent = !findings.length ? documentMode ? 'No document structure problems found.' : 'No slide structure problems found. Fit is checked as each slide appears.'
      : [summary.problems && `${summary.problems} to fix`, summary.tips && `${summary.tips} ${summary.tips === 1 ? 'tip' : 'tips'}`].filter(Boolean).join(', ');
    if (!panel.hidden) list.replaceChildren(...findings.map(item));
    changed(findings);
    return findings;
  }
  function toggle(open = panel.hidden) {
    panel.hidden = !open; chip.setAttribute('aria-expanded', String(open)); feedback.textContent = '';
    if (open) refresh();
    editor.requestMeasure(); toggled();
  }
  chip.onclick = () => toggle();
  $('compare-layouts').onclick = ()=>compare(editor.state.selection.main.head);
  $('check-close').onclick = () => { toggle(false); chip.focus(); };
  refresh();
  return {
    // Typing must stay cheap: recompute after a pause, not on every key.
    schedule() { clearTimeout(timer); timer = setTimeout(refresh, 300); },
    refresh, open: () => toggle(true), findings: () => findings,
  };
}
