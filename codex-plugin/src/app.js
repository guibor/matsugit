import {App, applyDocumentTheme, applyHostStyleVariables} from '@modelcontextprotocol/ext-apps';
import {hostResultData, sourceText} from './host-results.mjs';
import {readPreviewChunks} from './preview-transfer.mjs';
import {sessionConnection} from './session-connection.mjs';
import {cursorHost, inlineEditorHeight} from './host-view.mjs';
import {version} from '../package.json';
import {OpenAIExtensions} from '@openai/mcp-extensions/app';
import {EditorView, basicSetup} from 'codemirror';
import {keymap} from '@codemirror/view';
import {markdown} from '@codemirror/lang-markdown';
import {GFM} from '@lezer/markdown';
import {foldEffect, unfoldEffect, foldedRanges} from '@codemirror/language';
import {undo, redo, undoDepth, redoDepth, isolateHistory} from '@codemirror/commands';
import {EditorState, Compartment, Transaction, ChangeSet} from '@codemirror/state';
import {gallery} from './gallery.mjs';
import {draftSearch} from './find-panel.mjs';
import {openSearchPanel} from '@codemirror/search';
import {share} from './share.mjs';
import {slideRail} from './slide-rail.mjs';
import {textChanges, savedEditHistory, planExternalEdit, wholeFileReview} from './external-edits.mjs';
import {incomingTransition} from './incoming-transition.mjs';
import {checkPanel} from './check-panel.mjs';
import {consistency, scanDeck} from './deck-check.mjs';
import {rendererFinding, setupProblem} from './check.mjs';
import {createElement, SlidersHorizontal, Ellipsis, FileText, FolderOpen, Save, Download, Undo2, Redo2, RefreshCw, PanelsTopLeft, Columns2, Rows2, Settings2, Plus, History, RotateCcw, Trash2, X, Braces, Presentation, ChevronLeft, ChevronRight, ArrowLeft, Minimize2, Maximize2, Copy, Table2, Check, LoaderCircle, GitCompareArrows, Pencil} from 'lucide';
import {previewHtml, previewBuffer} from './preview.js';
import {phraseAction, compareLayouts, editRenderedSlide, editRenderedText, numberEditor} from './reading-tools.mjs';
import {designTip} from './layout-ranking.mjs';
import {previewOrigins, mappedRange, textEcho} from './preview-text.mjs';
import {slidePeek, compareVersions} from './slide-peek.mjs';
import {structure, headingTargets} from './structure.mjs';
import {presentationHeadings} from './section-actions.mjs';
import {columnCaret} from './column-targets.mjs';
import {authoringExtensions, recipeCatalogue, compactMarkup, slideSeparators} from './authoring.mjs';
import {installRoleHelp} from './role-help.mjs';
import {delivery} from './delivery.js';
import {visualExtensions, visualMode} from './visual.mjs';
import {formatContext} from './format-context.mjs';
import {preservePassage} from './editor-position.mjs';
import {slideSpacing, layoutControl} from './layout-edit.mjs';
import {plainTyping} from './prose-edit.mjs';
import {tableDialog} from './table-dialog.js';
import {setOutlineDepth, outlineKeys} from './outline.mjs';
import {updateThemePicker} from './theme-picker.mjs';
import {mergeResult} from './merge-result.mjs';
import {mergeDialog} from './merge-dialog.mjs';
import {saveStatus, paintSaveStatus, changeNotice} from './save-status.mjs';
import {changeReview} from './change-review.mjs';
import {publicationStatus} from './publication-status.mjs';
import {storyView} from './story.mjs';
import {slideAgent} from './slide-agent.mjs';
import {storyAgent} from './story-agent.mjs';
import {slideAgentSender} from './slide-agent-request.mjs';
import {textAgent} from './text-agent.mjs';
import {audiencePicker} from './audience-picker.mjs';
import {fileDownloads} from './download.mjs';
import {setupCheck} from './setup-check.mjs';
import {historyPanel} from './history-panel.mjs';
import {browserButton} from './browser-button.mjs';
import {openWorkspaceLink} from './open-link.mjs';

const $ = id => document.getElementById(id);
const app = new App({name: 'matsugit', version});
const extensions = new OpenAIExtensions(app);
const demo = window.MATSUGIT_DEMO;
const nativeDocument = window.matsugitNativeDocument;
const downloadFile = fileDownloads(demo ? null : app);
const state = {name: 'Untitled.md', base: '', etag: null, writable: false, conflict: false,
  path:null, autosave:false, editorMode:'raw', storyPreview:false, storyMode:'overview', storySize:'large',
  session: null, uri: null, revision: 0, renderedRevision: -1, rendering: false,
  format: 'document', layout: 'split', rendered: null, saving: false, loading: false, pendingRender: false,
  bases: {}, revisions: {}, forceFull: false,
  positions: {document: {hash: '', scroll: 0}, slides: {hash: '', scroll: 0}}};
let debounce, loadSequence = 0, previewSequence = 0, readSequence = 0, disposeUpdates, previewUrl;
let coldSeed = null;
let previewToken = '', followingPreview = false, followTimer, origin = 'source', outlineRevision = -1, outline;
let sourceInput = 0;
let pendingPatch, displayedBase, frameReadyTimer, frameOverdue=false;
let recoveryId, recoveryGeneration = 0, recoveryTimer, recoveryPending = false, recoveryPromise, recoveryCandidate;
let recoveryRetryAfter = 0;
let restoredPosition = false;
let presentation = null;
let tables;
let story;
let check;
let fitBase = null, fitFindings = new Map(), typeTips = new Map(), activeScan;
let rail;
let publication;
let refreshRequested = false, refreshFrame, copying = false, feedbackTimer;
let incomingDocument = null;
let noticeMessage = '';
let lastModelContext = '', contextTimer, currentHostContext = {}, changingDisplayMode = false;
let mergeAttempt = null;
const savedHistory = savedEditHistory();
// True once the undo history holds a change that replaced most of the document.
let wholesaleHistory = false;
const mergeReview = mergeDialog();
const externalReview = changeReview();
let externalChange = null;
let themeCatalog = {}, themeSequence = 0;
async function refreshThemes() {
  if (demo) return;
  const sequence = ++themeSequence, documentSequence = loadSequence;
  $('theme').setAttribute('aria-busy', 'true');
  try {
    const catalog = await call('matsugit_themes', state.session ? {session: state.session} : {});
    if (sequence !== themeSequence || documentSequence !== loadSequence) return;
    themeCatalog = catalog;
    updateThemePicker($('theme'), catalog);
    $('theme').title = 'Installed themes; default follows this document\'s configuration';
  } catch (error) {
    if (sequence === themeSequence && documentSequence === loadSequence)
      $('theme').title = `Theme discovery failed: ${error.message}. Refresh to retry.`;
  } finally {
    if (sequence === themeSequence) $('theme').setAttribute('aria-busy', 'false');
  }
}
const actionTimers = new Map();
function actionFeedback(id, phase, message) {
  if (id === 'refresh') refreshFrame = undefined;
  const button = $(id);
  clearTimeout(actionTimers.get(id));
  button.dataset.feedback = phase;
  button.setAttribute('aria-busy', String(phase === 'busy'));
  button.replaceChildren(createElement(phase === 'busy' ? LoaderCircle : phase === 'done' ? Check : phase === 'error' ? X : id === 'copy-path' ? Copy : RefreshCw));
  if (message) {
    clearTimeout(feedbackTimer);
    $('action-feedback').textContent = message;
    $('action-feedback').hidden = false;
    feedbackTimer = setTimeout(() => { $('action-feedback').hidden = true; }, 4000);
  }
  if (phase === 'done' || phase === 'error') actionTimers.set(id, setTimeout(() => actionFeedback(id, ''), 2500));
}
let textDoc, textValue;
const text = () => {
  const doc = editor.state.doc;
  if (doc !== textDoc) { textDoc = doc; textValue = doc.toString(); }
  return textValue;
};
const dirty = () => text() !== state.base || !!nativeDocument?.dirty;
function paintNotice() {
  const receipt = changeNotice(state, dirty());
  const message = noticeMessage || (incomingDocument ? 'Another document is waiting. Your current draft is retained.' : receipt?.detail || state.standingNotice || '');
  // The open Check list already says why the preview stopped; do not repeat it.
  $('notice').hidden = !message || (!!state.renderError && message === state.renderNotice && !$('check-panel').hidden);
  $('notice').dataset.kind = state.conflict ? 'review' : 'info';
  $('notice-title').hidden = !receipt;
  $('notice-title').textContent = receipt?.title || '';
  $('notice-text').textContent = message;
  $('tour-edit').hidden = !message || message !== state.standingNotice || !state.tourTitle;
  $('notice-check').hidden = !state.renderError || noticeMessage !== state.renderNotice;
  $('notice-setup').hidden = !state.setupIssue || message !== state.renderNotice;
  // The file vanished from disk: offer the two ways to keep the text.
  const missing = state.fileMissing && !!state.session;
  $('notice-recreate').hidden = !missing; $('notice-download').hidden = !missing;
  $('notice-recreate').disabled = state.saving || state.loading || state.merging || state.delivering || tables?.pending();
  $('reload').hidden = !state.conflict && !state.incomingReady && !incomingDocument && !(state.fileReceipt && externalChange);
  const pendingReview = !!state.conflict || !!state.incomingReady || !!incomingDocument;
  $('reload').textContent = state.conflict ? 'Resolve changes' : pendingReview ? 'Compare changes' : 'View applied changes';
  $('reload').classList.toggle('notice-primary', !!state.conflict);
  $('accept-update').hidden = !state.incomingReady || !!state.conflict;
  $('accept-update').textContent = state.accepting ? 'Checking update...' : dirty() ? 'Combine changes' : 'Accept update';
  $('accept-update').classList.add('notice-primary');
  $('accept-update').disabled = state.accepting || state.loading || state.saving || state.merging || state.delivering || tables?.pending();
  $('reload').disabled = state.loading || state.saving || state.merging || state.delivering || tables?.pending();
  $('reload').title = state.conflict ? 'Compare your draft with the saved file before writing' : pendingReview ? 'Compare before accepting' : 'These changes are already in your draft. Inspect or adjust them; no further acceptance is required.';
  $('notice-save').hidden = !state.fileReceipt || state.conflict || state.incomingReady || !dirty();
  $('notice-save').disabled = $('save').disabled;
  $('notice-dismiss').hidden = !state.fileReceipt || state.conflict || state.incomingReady || !!incomingDocument;
}
const notice = (message = '') => {
  noticeMessage = message;
  if (/^The file is no longer at /.test(message)) state.fileMissing = true;
  paintNotice();
};
// The header already shows the file state; the footer keeps it for screen readers only.
const status = message => { $('status').textContent = message; $('status').dataset.duplicate = String(['Saved to file', 'Unsaved draft', 'Local draft'].includes(message)); };
const editability = new Compartment();
const setup = new Compartment();
const editable = value => [EditorState.readOnly.of(!value), EditorView.editable.of(value)];
const editor = new EditorView({parent: $('editor'), extensions: [draftSearch, setup.of(basicSetup), markdown({extensions:GFM}), EditorView.lineWrapping,
  authoringExtensions({isOrg: () => state.name.toLowerCase().endsWith('.org'), enabled: () => !demo && !state.loading, onError: notice,
    reference:(from,to)=>layouts.open({from,to})}),
  visualExtensions({isOrg:()=>state.name.toLowerCase().endsWith('.org'), enabled:()=>!demo&&!state.loading, onError:notice,
    protected:message=>formatTools.protect(message),
    numbers:series=>numberEditor({editor,series,enabled:editing}),
    linkHeading:range=>layouts.open(range),
    phrase:(action,range)=>action==='ask'?askSelection(range):phraseAction({editor,action,range,enabled:editing,notice,
      ask:(node,prompt)=>agentSlide.open(node,prompt)}),
    open:(range,placement)=>tables.open(range,null,placement),preview:source=>tables.preview(source),detach:root=>tables.detach(root)}),
  keymap.of([{key:'Alt-.',run:()=>{tables.atSelection();return true;}}]),
  outlineKeys(() => state.name.toLowerCase().endsWith('.org')),
  editability.of(editable(!demo)),
  EditorView.contentAttributes.of({'aria-label': 'Markdown source'}),
  EditorView.domEventHandlers({focus: () => { sourceInput = Date.now(); }}),
  EditorView.updateListener.of(update => {
    const proseOnly = update.docChanged && !state.loading && !isOrg() && update.transactions.every(plainTyping);
    if ((update.docChanged && !proseOnly) || update.transactions.some(tr => tr.effects.some(e => e.is(foldEffect) || e.is(unfoldEffect)))) {
      for (const button of document.querySelectorAll('[data-depth]'))
        button.setAttribute('aria-pressed', String(button.dataset.depth === '0' && !foldedRanges(update.state).size));
    }
    if (update.docChanged && !state.loading) {
      tables?.sourceChanged();
      echoTyping(update);
      state.revision++; nativeDocument?.edit(text()); refreshControls(true, proseOnly); scheduleRender();
    }
    if (update.docChanged) check?.schedule();
    // Undoing such a change would also take back whatever another writer put
    // inside the replaced range, so external changes then rebase the history.
    for (const tr of update.transactions) if (tr.docChanged && !state.loading && tr.annotation(Transaction.addToHistory) !== false)
      tr.changes.iterChangedRanges((from, to) => { if (to - from > 40 && to - from >= tr.startState.doc.length / 2) wholesaleHistory = true; });
    if (update.docChanged && !state.loading) scheduleAutosave();
    if ((update.docChanged || update.selectionSet) && !state.loading) { scheduleRecovery(); if (!proseOnly) refreshSpacing(); }
    if ((update.selectionSet || update.docChanged) && !state.loading && !followingPreview) {
      origin = 'source'; clearTimeout(followTimer); followTimer = setTimeout(followSource, 180);
      sourceInput = Date.now();
    }
    const line = update.state.doc.lineAt(update.state.selection.main.head);
    $('location').textContent = `Ln ${line.number}, Col ${update.state.selection.main.head - line.from + 1}`;
    story?.update(update);
    if (proseOnly) rail?.typed(update);
    else if (update.selectionSet && !update.docChanged) rail?.moved();
  }),
]});
installRoleHelp($('editor'), $('role-help'));
for (const [id, icon] of Object.entries({'brand-icon': FileText, 'empty-icon': PanelsTopLeft,
  open: FolderOpen, save: Save, download: Download, undo: Undo2, redo: Redo2, refresh: RefreshCw, insert: Plus,
  recover: History, 'close-recovery': X, 'compact-markup': Braces, present: Presentation,
  'present-previous': ChevronLeft, 'present-next': ChevronRight, 'present-exit': ArrowLeft,
  'copy-path':Copy, 'edit-table':Table2, 'external-review':GitCompareArrows, 'notice-dismiss':X})) $(id).append(createElement(icon));
$('insert').append('Add');
$('present').append('Present');
$('present-exit').append('Exit presentation');
$('more').append(createElement(Ellipsis));
$('view-options').append(createElement(SlidersHorizontal));
$('split-view').append(createElement(Columns2), createElement(Rows2));
$('preview-options').append(createElement(Settings2));
function previewOptions(open) {
  $('preview-options').setAttribute('aria-expanded', String(open));
}
$('preview-options').onclick = () => previewOptions($('preview-options').getAttribute('aria-expanded') !== 'true');
document.addEventListener('pointerdown', event => {
  if (!event.target.closest?.('.render-actions')) previewOptions(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('preview-options').getAttribute('aria-expanded') === 'true') {
    previewOptions(false); $('preview-options').focus();
  }
});
$('view-options').onclick = () => {
  const open = $('source-pane').dataset.options !== 'true';
  $('source-pane').dataset.options = String(open); $('view-options').setAttribute('aria-pressed', String(open));
};
function moreMenu(open) {
  $('more-panel').hidden = !open; $('more').setAttribute('aria-expanded', String(open));
}
$('more').onclick = () => moreMenu($('more-panel').hidden);
$('more-panel').addEventListener('click', event => { if (event.target.closest('button,a')) moreMenu(false); });
document.addEventListener('click', event => {
  const link = event.target.closest?.('.share-open,#more-published a,#share-link,#browser-link,#publication-site,#publication-pipeline');
  if (!link) return;
  const output = link.closest('#share-dialog') ? $('share-copy-status')
    : link.closest('#browser-dialog') ? $('browser-status')
    : link.closest('#publication-dialog') ? $('publication-progress') : null;
  void openWorkspaceLink(event, link, app, window.openai, message => {
    if (output) output.textContent = message;
    else notice(message);
  });
});
document.addEventListener('pointerdown', event => { if (!$('more-wrap').contains(event.target)) moreMenu(false); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('more-panel').hidden) { moreMenu(false); $('more').focus(); } });
const setupDiagnostics = setupCheck({call, workspaceVersion:version});
const confirmBrowser = browserButton({call, save,
  current:() => ({...state, dirty:dirty(), pendingTable:tables?.pending()})});
$('setup-check').onclick = () => { moreMenu(false); setupDiagnostics.open($('more')); };
$('notice-setup').onclick = () => setupDiagnostics.open($('notice-setup'));
// Autosave: write the draft to its file shortly after typing stops. It uses
// the same version-checked Save, so a newer file is never overwritten; it
// waits while a table edit, merge, review or share is in progress.
let autosaveTimer;
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  if (demo || !state.autosave || state.restorePending || !state.writable || !state.etag) return;
  autosaveTimer = setTimeout(async () => {
    if (!state.autosave || state.restorePending || state.conflict || !dirty()) return;
    if (state.loading || state.saving || state.merging || state.delivering || state.incomingReady || state.externalPending || tables.pending()) { scheduleAutosave(); return; }
    await save({review: false, auto: true});
  }, 1500);
}
$('autosave').onchange = () => { state.autosave = $('autosave').checked; refreshControls(); scheduleAutosave(); scheduleRecovery(); };
$('workspace-version').textContent = version;
$('workspace-version').title = `matsugit workspace ${version}`;
tables=tableDialog({editor,state,call,changed:()=>{scheduleRecovery();if(tables)refreshControls();},notice,downloadFile,enabled:()=>!demo&&!state.loading});
const agentSlide = slideAgent({
  snapshot:()=>({...state,text:text(),generation:loadSequence}),
  enabled:()=>!demo&&!state.loading&&!state.merging&&!state.saving&&!state.delivering&&!tables.pending(),
  save, read:resourceRead, notice,
  path:async()=>state.path || (await call('matsugit_path',state.session?{session:state.session}:{})).path,
  sender:()=>slideAgentSender(app,extensions),
});
const peek = slidePeek({call, snapshot:() => ({text:text(), name:state.name, session:state.session,
  revision:state.revision, theme:$('theme').value.trim(),
  html:state.revisions.slides === state.revision ? state.rendered?.slides : null})});
const compareSnapshots=options=>compareVersions({call,...options,snapshot:()=>({
  name:state.name,session:state.session,text:text(),theme:$('theme').value.trim()})});
storyAgent({call, compareSnapshots, read:resourceRead, notice, sender:()=>slideAgentSender(app,extensions),
  snapshot:()=>({key:JSON.stringify([loadSequence,state.session,state.uri,state.name]),text:text(),etag:state.etag,
    saved:state.base,org:state.name?.toLowerCase().endsWith('.org'),
    ready:!!state.etag && !demo && !state.loading && !state.saving && !state.merging && !state.conflict &&
      !state.incomingReady && !tables.pending() && !state.delivering && state.writable}),
  apply:changes=>editor.dispatch({changes,annotations:isolateHistory.of('full')})});
story=storyView({editor,state,notice,changed:scheduleRecovery,
  previewSlide:node=>{
    sourceOutline();
    const target=outline.presentation.find(h=>h.from===node.from);
    if (target) peek.open(target);
  }, browseSlides:at=>{
    editor.dispatch({selection:{anchor:at}}); layouts.open(null,'slide');
  },
  askAgent:node=>agentSlide.open(node),
  enabled:()=>!demo&&!state.loading&&!state.merging&&!state.saving&&!tables.pending(),
  sourceView:from=>{
    changeLayout('source');
    const effects=[EditorView.scrollIntoView(from,{y:'center'})];
    foldedRanges(editor.state).between(0,editor.state.doc.length,(start,end)=>{
      if (from > start && from <= end) effects.push(unfoldEffect.of({from:start,to:end}));
    });
    editor.dispatch({selection:{anchor:from},effects});editor.focus();
  }});
// Show a source position, opening the editor if a preview-only view hides it.
function showSource(from) {
  if (state.layout === 'story' || state.layout === 'render') changeLayout('split');
  const effects = [EditorView.scrollIntoView(from, {y: 'center'})];
  foldedRanges(editor.state).between(0, editor.state.doc.length, (start, end) => {
    if (from > start && from <= end) effects.push(unfoldEffect.of({from: start, to: end}));
  });
  editor.dispatch({selection: {anchor: from}, effects}); editor.focus();
}
const isOrg = () => state.name.toLowerCase().endsWith('.org');
const editing = () => !demo && !state.loading && !state.merging && !state.saving && !tables.pending();
const audiences=audiencePicker({editor,isOrg,notice,format:()=>state.format,
  enabled:()=>editing() && !isOrg() && !state.delivering && !state.incomingReady && !state.conflict,
  preview:options=>peek.open({label:options.audience},options)});
const askSelection=textAgent({editor,call,notice,sender:()=>slideAgentSender(app,extensions),
  compare:options=>compareSnapshots({...options,format:state.format}),
  identity:()=>JSON.stringify([loadSequence,state.session,state.etag,state.revision]),
  enabled:()=>editing() && !state.delivering && !state.incomingReady && !state.conflict && !state.externalPending});
rail = slideRail({root: $('slide-rail'), text, isOrg,
  position: () => editor.state.selection.main.head,
  jump: from => {
    if (state.loading) return;
    if (state.layout === 'story') changeLayout('split');
    editor.dispatch({selection: {anchor: from}, effects: EditorView.scrollIntoView(from, {y: 'start', yMargin: 8})});
    followSource(true);
    if (state.layout !== 'render') editor.focus();
  }});
check = checkPanel({editor, isOrg, enabled: editing, format: () => state.format, renderError: () => state.renderError,
  previewSplit:(node,draft)=>peek.open({...node,label:'Proposed split: '+node.label},{draft}),
  compare:from=>compareLayouts({editor,from,enabled:editing,notice,
    html:state.revisions.slides===state.revision ? state.rendered?.slides : null}),
  renderedFindings: () => state.revisions.slides === state.revision && fitBase === state.bases.slides ? [...fitFindings.values()] : [],
  show: showSource, toggled: paintNotice, changed: list => rail.findings(list),
  askAgent: (slide, suggestion) => agentSlide.open(slide, suggestion)});
const layouts = gallery({editor, recipes: recipeCatalogue, isOrg, enabled: editing, notice, format:()=>state.format,
  reveal: () => { if (state.layout === 'story' || state.layout === 'render') changeLayout('split'); }});
const formatTools=formatContext({root:$('format-context'),editor,enabled:editing,format:()=>state.format,
  actions:()=>layouts.open(null,'actions'),
  editPhrase:(action,range)=>phraseAction({editor,action,range,enabled:editing,notice})});
$('notice-check').onclick = () => check.open();
$('notice-download').onclick = () => download();
$('notice-recreate').onclick = async () => {
  if ($('notice-recreate').disabled || !state.fileMissing || !state.session) return;
  const value = text(), sequence = loadSequence;
  readSequence++;
  state.saving = true; refreshControls(); status('Saving');
  try {
    const result = await call('matsugit_save', {session: state.session, text: value, etag: state.etag || 'missing', recreate: true});
    if (sequence !== loadSequence) return;
    if (result.outcome !== 'saved') throw Error('A file appeared at that place in the meantime. Nothing was replaced; your text is still here.');
    state.base = value; state.etag = result.etag; state.saveError = null; state.lastSavedAt = Date.now();
    state.conflict = false; state.fileMissing = false; state.readOnly = false;
    state.ancestor = null; state.reviewWhole = false; state.ambiguousExternal = false;
    externalChange = null; state.fileReceipt = null; mergeAttempt = null; savedHistory.clear();
    notice('Saved the document back to ' + state.path + '.');
  } catch (error) { if (sequence === loadSequence) { state.saveError = error.message; notice(error.message); } }
  finally { if (sequence === loadSequence) {
    readSequence++; state.saving = false; refreshControls(); scheduleRecovery(); await flushRecovery(); scheduleAutosave();
  } }
};
$('story-preview').onchange=()=>{
  state.storyPreview=$('story-preview').checked;
  changeLayout('story');
};
$('edit-table').onclick=()=>tables.atSelection();
function changeEditorMode(mode) {
  state.editorMode=state.name.toLowerCase().endsWith('.org')?'raw':mode;
  for(const button of document.querySelectorAll('[data-editor]')) {
    button.setAttribute('aria-pressed',String(button.dataset.editor===state.editorMode));
    button.disabled=button.dataset.editor==='visual' && state.name.toLowerCase().endsWith('.org');
    button.title=button.disabled?'Visual prose editing is available for Markdown; Org source is preserved':'';
  }
  const visual=state.editorMode==='visual';
  preservePassage(editor, () => {
    $('source-pane').dataset.mode=state.editorMode;
    $('compact-markup').setAttribute('aria-pressed',String(visual));
    editor.dispatch({effects:[visualMode.of(visual),compactMarkup.of(visual)]});
  });
  refreshSpacing(); scheduleRecovery();
}
function refreshSpacing() {
  $('audience-story').hidden=demo||isOrg();
  const visual=state.editorMode==='visual' && !isOrg();
  if (visual || state.format==='slides') sourceOutline();
  formatTools.refresh(visual ? outline : null);
  $('slide-spacing').closest('label').hidden = state.format !== 'slides';
  if (state.format !== 'slides') return;
  const spacing = isOrg() ? null : slideSpacing(text(), editor.state.selection.main.head, undefined, outline);
  $('slide-spacing').disabled = !spacing || demo || state.loading;
  $('slide-spacing').value = spacing?.active ? 'compact' : 'normal';
}
$('slide-spacing').onchange = () => {
  const change = slideSpacing(text(),editor.state.selection.main.head,$('slide-spacing').value === 'compact');
  if (change && !isOrg() && !state.loading) editor.dispatch({changes:change,userEvent:'input',annotations:layoutControl.of(true)});
};
for(const button of document.querySelectorAll('[data-editor]')) button.onclick=()=>{
  changeEditorMode(button.dataset.editor);
  editor.focus();
};
$('slide-separators').onchange = () => {
  editor.dispatch({effects: slideSeparators.of($('slide-separators').checked)});
  scheduleRecovery();
};
$('copy-path').onclick=async()=>{
  if (copying) return;
  copying = true; actionFeedback('copy-path', 'busy'); refreshControls();
  try {
    let path=state.path;
    if(!path && (state.session || state.uri)) path=(await call('matsugit_path',state.session?{session:state.session}:{})).path;
    if(!path)throw Error('The host has not provided a local path for this document.');
    try { await navigator.clipboard.writeText(path); }
    catch {
      const input=document.createElement('textarea');input.value=path;input.style.position='fixed';input.style.opacity='0';document.body.append(input);input.select();
      const copied=document.execCommand('copy');input.remove();
      if(!copied)throw Error('Clipboard access was blocked. Document path: '+path);
    }
    status('Document path copied'); actionFeedback('copy-path', 'done', 'Document path copied');
  } catch(error){notice(error.message); actionFeedback('copy-path', 'error', 'Could not copy path');}
  finally { copying = false; refreshControls(); }
};
$('compact-markup').onclick = () => {
  const compact = $('compact-markup').getAttribute('aria-pressed') !== 'true';
  $('compact-markup').setAttribute('aria-pressed', String(compact));
  editor.dispatch({effects:compactMarkup.of(compact)});
};

async function rawCall(name, args) {
  const response = await app.callServerTool({name, arguments: args});
  return hostResultData(response);
}
// The plugin process can restart under an open panel (an update, a host that
// reloads its servers). Its sessions are then gone. Reconnect to the same file
// once and carry on: the draft, its base and version stay as they are, so the
// usual version checks decide what happens next. Never switches to another file.
const connectedCall = sessionConnection({request:rawCall,
  current:() => ({sequence:loadSequence, path:state.path, session:state.session}),
  bind:opened => {
    state.session = opened.session;
    state.bases = {}; state.forceFull = true;
    if (noticeMessage.includes('Workspace expired')) notice();
    scheduleRecovery();
    // A read-only preview may have failed before the polling read reconnected.
    // Restart it once after a confirmed new session, even with Auto disabled.
    if (state.renderError && !state.rendering) {
      clearTimeout(debounce); debounce = setTimeout(() => render(), 0);
    }
  }});
async function call(name, args) { return connectedCall(name, args); }
function refreshControls(typing = false, proseOnly = false) {
  if (!activeScan && fitBase !== null &&
      (state.revisions.slides !== state.revision || state.bases.slides !== fitBase)) {
    fitBase = null; fitFindings.clear(); typeTips.clear();
    $('check-slides-status').textContent = '';
  }
  paintPreviewFreshness();
  $('browser-open').disabled = !!demo || !state.path || !state.etag || state.loading || state.saving || state.merging;
  story?.refresh();
  publication?.update();
  $('history-open').disabled = !!demo || state.loading || state.saving || state.merging || state.delivering;
  $('external-review').disabled = !externalChange || state.loading || state.saving || state.merging || tables.pending();
  if (!proseOnly) {
    const headings = sourceOutline();
    const maxDepth = headings.reduce((max,h) => Math.max(max,h.level), 0);
    for (const button of document.querySelectorAll('[data-depth]')) {
      const depth = Number(button.dataset.depth);
      button.hidden = depth > maxDepth;
      button.disabled = state.loading || (depth > 0 && !headings.some(h => h.level <= depth));
    }
  }
  $('edit-table').disabled=demo || state.loading;
  // A button that cannot do anything right now is disabled, and says why.
  $('undo').disabled = !!demo || state.loading || !undoDepth(editor.state);
  $('redo').disabled = !!demo || state.loading || !redoDepth(editor.state);
  $('undo').title = $('undo').disabled ? 'Undo (nothing to undo)' : 'Undo'; $('redo').title = $('redo').disabled ? 'Redo (nothing to redo)' : 'Redo';
  for(const button of document.querySelectorAll('.ff-visual-table>div:first-child>button')) button.disabled=demo || state.loading;
  $('copy-path').disabled=copying || (!state.path&&!state.uri&&!state.session);
  $('copy-path').title=state.path?'Copy document path: '+state.path:'Copy document path';
  $('present').title = state.format === 'slides' ? 'Present slides' : 'Present document';
  $('present').setAttribute('aria-label', $('present').title);
  $('dirty').hidden = !dirty();
  paintSaveStatus($('save-state'), saveStatus(state, dirty(), tables.pending()));
  $('save').disabled = !!demo || state.loading || state.saving || state.merging || state.delivering || !!state.incomingReady || tables.pending() || !state.writable || !state.etag || (!state.conflict && !dirty());
  $('save').title = state.incomingReady ? 'Accept or review the incoming update first' : tables.pending() ? 'Apply table edits to the draft first' : state.conflict ? 'Review changes before saving' : 'Save file';
  $('save').setAttribute('aria-label', $('save').title);
  $('refresh').disabled = !!demo || state.loading || state.refreshing || state.saving || state.merging;
  $('refresh').title = state.rendering ? 'Queue latest preview' : 'Refresh from file (Shift: rebuild preview)';
  $('refresh').setAttribute('aria-label', $('refresh').title);
  // A published source is always called source.md; its folder is its name.
  const folder = /^source\.(md|org)$/.test(state.name) && state.path ? state.path.split(/[\\/]/).at(-2) + '/' : '';
  $('filename').textContent = folder + state.name;
  $('filename').title = state.path || state.name;
  paintNotice();
  if (!state.rendering && !state.saving) status(state.conflict ? 'Review changes' : state.incomingReady ? 'Update ready'
    : state.rendered && state.renderedRevision !== state.revision ? 'Preview out of date'
    : dirty() ? 'Unsaved draft' : demo ? 'Read-only design preview' : state.etag ? 'Saved to file' : 'Local draft');
  // Send the latest revision once per burst. Saving and changing files still
  // report immediately, and the next notification always reads current state.
  if (typing === true) contextTimer ??= setTimeout(updateModelContext, 120);
  else updateModelContext();
}
for (const button of document.querySelectorAll('[data-depth]')) button.onclick = () => {
  setOutlineDepth(editor, Number(button.dataset.depth), state.name.toLowerCase().endsWith('.org'));
  for (const other of document.querySelectorAll('[data-depth]')) other.setAttribute('aria-pressed', String(other === button));
};
function replaceText(value, {baseline = false} = {}) {
  const selection = editor.state.selection.main;
  const wasLoading = state.loading;
  state.loading = true;
  // A new file baseline starts a new undo history. Never map old undo entries
  // through a whole-file disk replacement, or join it with the user's typing.
  if (baseline) { editor.dispatch({effects: setup.reconfigure([])}); wholesaleHistory = false; }
  editor.dispatch({changes: {from: 0, to: editor.state.doc.length, insert: value},
    annotations: [isolateHistory.of('full'), Transaction.addToHistory.of(!baseline)],
    selection: {anchor: Math.min(selection.anchor, value.length), head: Math.min(selection.head, value.length)}});
  if (baseline) editor.dispatch({effects: setup.reconfigure(basicSetup)});
  state.loading = wasLoading;
  state.revision++;
}
function sourceOutline() {
  if (outlineRevision !== state.revision) {
    const source = text(), org = state.name.toLowerCase().endsWith('.org');
    const parsed = structure(source,org);
    outline = {...parsed, presentation:org ? parsed.headings : presentationHeadings(source,parsed)};
    outlineRevision = state.revision;
  }
  return state.format === 'slides' ? outline.presentation : outline.headings;
}
function followSource(explicit = false) {
  if ((!explicit && (!$('sync').checked || origin !== 'source')) || !state.rendered) return;
  $('preview').contentWindow?.postMessage({matsugitPreview: previewToken,
    targets: headingTargets(sourceOutline(), editor.state.selection.main.head)}, '*');
}
function changeLayout(layout) {
  if (layout !== 'story') story?.finish();
  state.layout = layout;
  const writing = layout === 'source' || layout === 'split';
  $('app').dataset.mode = writing ? 'write' : layout === 'story' ? 'story' : 'read';
  $('workspace').dataset.layout = layout;
  $('workspace').dataset.storyPreview = String(state.storyPreview);
  $('app').dataset.storyFocused = String(layout === 'story' && !state.storyPreview);
  $('story-pane').hidden = layout !== 'story';
  $('story-preview').checked = !!state.storyPreview;
  story?.refresh();
  for (const button of document.querySelectorAll('button[data-layout]')) {
    button.setAttribute('aria-pressed', String(button.dataset.layout === 'source' ? writing : button.dataset.layout === layout));
    if (button.dataset.layout === 'source') button.title = layout === 'split' ? 'Write without the preview' : 'Write and edit the content';
  }
  $('split-view').title = layout === 'split' ? 'Hide preview and keep writing' : 'Show editor and preview together';
  editor.requestMeasure(); updateModelContext();
  scheduleRecovery();
  if (!demo && !state.loading && previewVisible() && state.renderedRevision !== state.revision) render();
}
function previewVisible() { return state.layout !== 'source' && (state.layout !== 'story' || state.storyPreview); }
// A frame can finish loading while Write or Story has it hidden. Reveal may
// retain the minimum scale even after the pane returns to its original size.
let previewHidden = false;
new ResizeObserver(([{contentRect}]) => {
  const hidden = !contentRect.width || !contentRect.height;
  if (previewHidden && !hidden && state.format === 'slides') {
    $('preview').contentWindow?.postMessage({matsugitPreview:previewToken, relayout:true}, '*');
  }
  previewHidden = hidden;
}).observe($('preview'));
function previewCurrent() {
  return !!displayedBase && displayedBase === state.bases[state.format] && state.renderedRevision === state.revision;
}
function finishRefreshFrame() {
  if (!refreshFrame || refreshFrame !== previewToken) return;
  if (previewCurrent()) actionFeedback('refresh', 'done', 'Preview refreshed');
  else if (frameOverdue) actionFeedback('refresh', 'error', 'Preview did not open');
  else actionFeedback('refresh', '');
}
let echo, origins, buffer;
function hasPreview(format=state.format) {
  return !!state.rendered && Object.hasOwn(state.rendered,format);
}
function indexPreview(parsed) {
  origins = !demo && !isOrg() ? previewOrigins(parsed) : undefined;
}
function postEcho() {
  if (!displayedBase) return;
  $('preview').contentWindow?.postMessage({matsugitPreview:previewToken,base:displayedBase,
    echo:echo ? {original:echo.original,value:echo.value,slots:echo.slots} : null},'*');
}
function echoTyping(update) {
  // A frame can already be visible while its ready event is in transit.
  // Keep the latest local line for this frame only, without confirming it.
  const base=state.bases[state.format];
  const canEcho = update && base && previewToken && previewVisible() && !presentation && !demo && !isOrg() &&
    $('auto').checked && !state.conflict && !state.incomingReady &&
    (state.renderedRevision===state.revision || (echo?.base===base && echo.token===previewToken));
  const next = canEcho && textEcho(update,echo,origins);
  if (!next && !echo) return;
  echo = next ? {...next,base,token:previewToken} : undefined;
  if (base===displayedBase) postEcho();
}
const previewPencil = $('edit-preview-text');
previewPencil.append(createElement(Pencil));
let pencilTimer;
function hidePencil() {
  clearTimeout(pencilTimer);
  previewPencil.hidden = true;
  previewPencil.onclick = null;
}
function offerPreviewEdit(target) {
  clearTimeout(pencilTimer);
  if (!target) {
    pencilTimer = setTimeout(hidePencil, 320);
    return;
  }
  hidePencil();
  const sequence = loadSequence;
  const enabled = () => sequence === loadSequence && !presentation && !isOrg() && editing() &&
    !state.conflict && !state.incomingReady && !state.delivering && previewVisible() &&
    previewCurrent() && target.base === displayedBase;
  if (!enabled() || ![target.left,target.top,target.bottom].every(Number.isFinite)) return;
  const range = mappedRange(editor.state.doc,origins?.bySlot.get(target.id),target.text);
  if (!range) return;
  const frame = $('preview');
  const top = frame.offsetTop + Math.max(0, target.top);
  const left = frame.offsetLeft + target.left;
  if (target.bottom <= 0 || target.top >= frame.clientHeight || target.left >= frame.clientWidth) return;
  previewPencil.style.top = Math.max(1,Math.min(top-4,frame.clientHeight-28))+'px';
  previewPencil.style.left = Math.max(1,left-32)+'px';
  previewPencil.hidden = false;
  previewPencil.onclick = () => {
    const rect = previewPencil.getBoundingClientRect();
    hidePencil();
    if (enabled()) editRenderedText({editor,range,enabled,rect});
  };
  if (target.open===true && ['Table cell','Heading'].includes(range.role) && !document.querySelector('dialog[open]')) previewPencil.click();
}
previewPencil.onpointerenter = () => clearTimeout(pencilTimer);
previewPencil.onpointerleave = hidePencil;
$('preview-pane').onpointerleave = hidePencil;
function paintPreviewFreshness() {
  if (echo && (echo.token!==previewToken || echo.base!==state.bases[state.format] || !$('auto').checked || state.conflict || state.incomingReady ||
      (!state.rendering && (state.renderError || state.setupIssue)))) echoTyping();
  if (!previewCurrent()) hidePencil();
  const banner=$('preview-stale'), show=!demo && hasPreview() && !previewCurrent();
  banner.hidden=!show;
  if (!show) return;
  const failed=!state.rendering && (state.renderError || state.setupIssue);
  const paused=!state.rendering && !$('auto').checked && state.renderedRevision!==state.revision;
  const message=failed ? "Preview couldn't update. Showing the previous version." :
    paused ? 'Live preview is off. Your latest edits are not shown.' :
    frameOverdue ? "Preview hasn't opened yet." : 'Updating preview. Your latest edits may not be shown yet.';
  if ($('preview-message').textContent!==message) $('preview-message').textContent=message;
  $('preview-update').hidden=!(paused || failed || frameOverdue);
}
function showPreview(rebuild = false) {
  if (!hasPreview()) return;
  if (refreshFrame) actionFeedback('refresh', '');
  const frame = $('preview');
  // A separate opaque-origin frame runs Reveal/Mermaid, never the editor's bridge.
  // A real blob URL lets Reveal change fragments without navigating to the app itself.
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewToken = crypto.randomUUID();
  displayedBase = null;
  clearTimeout(frameReadyTimer); frameOverdue=false;
  frameReadyTimer=setTimeout(()=>{frameOverdue=true;paintPreviewFreshness();finishRefreshFrame();},15000);
  paintPreviewFreshness();
  let position=state.positions[state.format];
  position = {...position, offerBrowser: !$('browser-open').hidden && !!state.path && !demo,
    editText: !demo && !isOrg()};
  if (rebuild && state.format==='slides' && $('sync').checked && origin==='source' && !presentation && !restoredPosition) {
    const targets=headingTargets(sourceOutline(),editor.state.selection.main.head);
    if (targets.length) position={...position,editTargets:targets};
  }
  previewUrl = URL.createObjectURL(new Blob([previewHtml(state.rendered[state.format], state.format, position, previewToken, state.bases[state.format],indexPreview)], {type: 'text/html'}));
  frame.src = previewUrl + (position.editTargets ? '' : position.hash);
  frame.title = state.format === 'slides' ? 'Slide preview' : 'Document preview';
  $('empty').hidden = true;
}
function changeFormat(format) {
  if (format === state.format && hasPreview(format)) return;
  if (format !== state.format) {
    // A failed slide render says nothing about a cached or pending document.
    if (noticeMessage === state.renderNotice) noticeMessage = '';
    state.renderError = null; state.renderNotice = null; state.setupIssue = false;
    $('preview-stale').hidden = true;
  }
  state.format = format;
  refreshSpacing();
  check?.refresh();
  paintNotice();
  state.renderedRevision = state.revisions[format] ?? -1;
  for (const button of document.querySelectorAll('[data-format]')) button.setAttribute('aria-pressed', String(button.dataset.format === format));
  if (hasPreview(format)) showPreview();
  else {
    $('preview').src = 'about:blank';
    $('empty-label').textContent = format==='slides' ? 'Preparing slides' : 'Preparing document';
    $('empty').hidden = false;
  }
  if (!demo && !state.loading && state.renderedRevision !== state.revision) render();
  refreshControls(); updateModelContext();
  scheduleRecovery();
}
function presentationMessage(extra = {}) {
  if (presentation) echoTyping();
  hidePencil();
  $('preview').contentWindow?.postMessage({matsugitPreview: previewToken, presenting: !!presentation, ...extra}, '*');
}
function exitPresentation() {
  if (!presentation) return;
  const previous = presentation; presentation = null;
  presentationMessage();
  document.body.classList.remove('presenting');
  $('presentation-controls').hidden = true;
  $('sync').checked = previous.sync;
  changeFormat(previous.format); changeLayout(previous.layout);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('present').focus();
}
$('present').onclick = () => {
  if (presentation || state.loading) return;
  presentation = {format: state.format, layout: state.layout, sync: $('sync').checked};
  $('sync').checked = false;
  document.body.classList.add('presenting');
  $('presentation-controls').hidden = false;
  for (const [id, label] of [['present-previous', 'Previous'], ['present-next', 'Next']]) {
    $(id).title = label + (state.format === 'slides' ? ' slide' : ' page');
    $(id).setAttribute('aria-label', $(id).title);
  }
  $('present-position').textContent = state.format === 'slides' ? String((state.positions.slides.h || 0) + 1) : '';
  state.loading = true;
  changeLayout('render');
  state.loading = false;
  if (!demo && state.renderedRevision !== state.revision) render();
  presentationMessage(); $('preview').focus();
  // Embedded hosts may forbid fullscreen; the content-only view still works.
  document.documentElement.requestFullscreen?.().catch(() => {});
};
$('present-exit').onclick = exitPresentation;
$('present-previous').onclick = () => presentationMessage({presentNavigate: 'prev'});
$('present-next').onclick = () => presentationMessage({presentNavigate: 'next'});
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) exitPresentation();
});
document.addEventListener('keydown', event => {
  if (!presentation) return;
  const direction = {ArrowLeft:'prev', ArrowUp:'prev', PageUp:'prev', ArrowRight:'next', ArrowDown:'next', PageDown:'next', ' ':'next'}[event.key];
  if (event.key === 'Escape') { event.preventDefault(); exitPresentation(); }
  else if (direction) { event.preventDefault(); presentationMessage({presentNavigate: direction}); }
});
for (const button of document.querySelectorAll('button[data-layout]')) button.onclick = () =>
  changeLayout(button.dataset.layout === 'split' && state.layout === 'split' ? 'source' : button.dataset.layout);
for (const button of document.querySelectorAll('button[data-format]')) button.onclick = () => changeFormat(button.dataset.format);
function recordFit(fit,sourceSlide) {
    if (fitBase !== fit.base) {
      fitBase = fit.base; fitFindings = new Map(); typeTips = new Map();
      $('check-slides-status').textContent='';
    }
    const matches = sourceOutline().filter(h => h.key === fit.heading?.key);
    const heading = matches[fit.heading?.occurrence || 0] || matches[0];
    const from = heading?.from ?? 0;
    const number = sourceSlide.findIndex(h => h.from === from) + 1;
    if (fit.overflow || fit.overlap || fit.broken) fitFindings.set(fit.id, {
      code:'rendered-fit', severity:'problem', slide:number || null,
      splittable:fit.overflow && !fit.broken && !!number,
      title:fit.title, from, line:editor.state.doc.lineAt(from).number,
      message:fit.broken ? 'An image failed to load.' : fit.overflow ? "Content doesn't fit." : 'Slide content overlaps.',
      how:fit.broken ? 'Check the image file and its path before sharing.' : 'Shorten the content or choose a manual slide break. Nothing has been changed; exporting now may retain this layout problem.',
    });
    else if (fit.readingIssue) fitFindings.set(fit.id, {
      code:'rendered-fit', severity:'tip', slide:number || null,
      title:fit.title, from, line:editor.state.doc.lineAt(from).number,
      message:'Check exhibit readability.', how:fit.readingIssue,
    });
    else if (number && typeTips.has(fit.id)) fitFindings.set(fit.id, {
      code:'rendered-fit', severity:'tip', slide:number, title:fit.title, from,
      line:editor.state.doc.lineAt(from).number, splittable:true,
      message:'Text is smaller than on similar slides.', how:typeTips.get(fit.id),
    });
    else if (number && designTip(fit.design)) fitFindings.set(fit.id, {
      code:'rendered-fit', severity:'tip', slide:number,
      title:fit.title, from, line:editor.state.doc.lineAt(from).number,
      message:'Review slide spacing.', how:designTip(fit.design),
    });
    else fitFindings.delete(fit.id);
}
const slideHeadings=()=>structure(text(), isOrg()).headings.filter(h=>h.level===2);
$('check-slides').onclick=async()=>{
  const button=$('check-slides'), status=$('check-slides-status');
  if(activeScan) {
    activeScan=null;button.textContent='Check all slides';status.textContent='Check cancelled.';return;
  }
  if (state.format!=='slides' || !hasPreview('slides') || state.revisions.slides!==state.revision || state.rendering) {
    status.textContent='Refresh the slide preview first.';return;
  }
  const token=activeScan={}, base=state.bases.slides, owner=loadSequence;
  const current=()=>token===activeScan && loadSequence===owner && !$('check-panel').hidden &&
    state.format==='slides' && state.bases.slides===base && state.revisions.slides===state.revision;
  button.textContent='Cancel check'; status.textContent='Measuring slides...';
  try {
    const {reports,total}=await scanDeck(state.rendered.slides,current,(done,n)=>{
      status.textContent='Checking slide '+done+' of '+n+'...';
    });
    if(!current()) return;
    const headings=slideHeadings();
    fitBase=base; typeTips=consistency(reports);
    for(const fit of reports) recordFit({...fit,base},headings);
    status.textContent='Measured '+reports.length+' of '+total+' slides.'+
      (reports.length<total?' Some content was not ready.':'');
    check.refresh();
  } catch(error) {
    if(token===activeScan) status.textContent=error.message;
  } finally {
    if(token===activeScan) {activeScan=null; button.textContent='Check all slides';}
  }
};
window.addEventListener('message', event => {
  if (event.source !== $('preview').contentWindow || event.data?.matsugitPreview !== previewToken) return;
  if (Object.hasOwn(event.data,'previewText')) { offerPreviewEdit(event.data.previewText); return; }
  if (event.data.videoBrowser === true) { confirmBrowser(); return; }
  const fit = event.data.matsugitFit;
  if (fit && state.format === 'slides' && fit.base === state.bases.slides && state.revisions.slides === state.revision) {
    recordFit(fit,slideHeadings());
    check.refresh();
  }
  if (event.data.presentExit) { exitPresentation(); return; }
  const edit=event.data.editSlide;
  if (edit?.heading?.level===2 && !presentation && !isOrg() && state.format==='slides') {
    const sequence=loadSequence;
    const enabled=()=>editing() && !state.conflict && !state.incomingReady && !state.delivering &&
      sequence===loadSequence && previewCurrent() && edit.base===displayedBase;
    const heading=sourceOutline().filter(h=>h.level===2 && h.key===edit.heading.key)[edit.heading.occurrence];
    if (enabled() && heading) editRenderedSlide({editor,from:heading.from,enabled,notice,html:state.rendered.slides});
    else notice('Refresh Slides before editing this title.');
    return;
  }
  const column = event.data.editColumn;
  if (column && !presentation && state.format==='slides' && !isOrg() && editing() &&
      previewCurrent() && column.base===displayedBase) {
    sourceOutline();
    const at=columnCaret(editor.state.doc,{...outline,headings:outline.presentation},column);
    if (at!==null) showSource(at);
    return;
  }
  const wanted = event.data.matsugitEdit;
  if (wanted && !presentation && wanted.heading && typeof wanted.text === 'string') {
    // Find the double-clicked words inside the slide they were shown on.
    const outline = sourceOutline(), matches = outline.filter(h => h.key === wanted.heading.key && h.level === wanted.heading.level);
    const heading = matches[wanted.heading.occurrence] || matches[0];
    if (heading) {
      const next = outline.find(h => h.from > heading.from && h.level <= Math.min(2, heading.level));
      const body = text().slice(heading.from, next ? next.from : undefined), words = wanted.text.split(' ').filter(Boolean);
      let at = -1;
      for (const count of [8, 5, 3, 2, 1]) if (at < 0 && words.length >= Math.min(count, 1)) at = body.indexOf(words.slice(0, count).join(' '));
      showSource(heading.from + Math.max(0, at));
    }
    return;
  }
  if (event.data.patched && pendingPatch?.id === event.data.patched) {
    pendingPatch.finish(event.data.patchError, event.data.remount === true); pendingPatch = null;
  }
  if (event.data.matsugitReady) {
    if (event.data.base && event.data.base === state.bases[state.format]) {
      displayedBase=event.data.base; clearTimeout(frameReadyTimer); frameOverdue=false;
      finishRefreshFrame();
    }
    paintPreviewFreshness(); updateModelContext();
    if (!restoredPosition) followSource(); restoredPosition = false; presentationMessage();
    if (echo && echo.base===displayedBase && echo.token===previewToken) postEcho();
  }
  if (['slides', 'document'].includes(event.data?.matsugitFormat)) changeFormat(event.data.matsugitFormat);
  const position = event.data?.matsugitPosition;
  if (position && ['slides', 'document'].includes(position.format)
      && typeof position.hash === 'string' && position.hash.length < 1024
      && (!position.hash || position.hash.startsWith('#')) && Number.isFinite(position.scroll)) {
    state.positions[position.format] = {hash: position.hash, scroll: Math.max(0, position.scroll),
      h: Number.isInteger(position.h) && position.h >= 0 ? position.h : 0,
      v: Number.isInteger(position.v) && position.v >= 0 ? position.v : 0,
      slideId: typeof position.slideId === 'string' && position.slideId.length < 512 ? position.slideId : ''};
    if (position.format === 'slides') $('present-position').textContent = String((position.h || 0) + 1);
    scheduleRecovery();
    if (position.userNavigation && position.heading
        && Number.isFinite(position.inputTime) && position.inputTime >= sourceInput) {
      const target = position.heading;
      const matches = sourceOutline().filter(h => h.key === target.key && h.level === target.level);
      const heading = matches[target.occurrence] || matches[0];
      if (heading) {
        if ($('sync').checked) {
          origin = 'preview'; followingPreview = true;
          editor.dispatch({selection: {anchor: heading.from}, effects: EditorView.scrollIntoView(heading.from, {y: 'start'})});
          followingPreview = false;
        }
        rail.previewMoved(heading.from);
      }
    }
  }
});
function scheduleRender() {
  clearTimeout(debounce);
  if (!demo && previewVisible() && $('auto').checked)
    debounce = setTimeout(() => render(false), state.bases[state.format] ? 75 : 350);
}
async function render(manual = true) {
  if (demo || state.loading) return;
  clearTimeout(debounce);
  if (state.rendering) {
    state.pendingRender ||= manual;
    if (manual) status('Latest preview queued');
    return;
  }
  const revision = state.revision, sequence = ++previewSequence;
  const format = state.format;
  const session = state.session;
  const owner = session ? {session} : {};
  const sameView = () => sequence === previewSequence && format === state.format;
  const current = () => sameView() && revision === state.revision;
  const cancel = job => call('matsugit_preview_cancel', {job, ...owner}).catch(() => {});
  state.pendingRender = false;
  state.rendering = true; refreshControls(); status('Preparing preview');
  actionFeedback('refresh', 'busy');
  let completed = false;
  try {
    const seed = !state.forceFull && coldSeed?.format === format && !hasPreview(format) ? coldSeed : null;
    const base = state.forceFull ? undefined : seed?.job || state.bases[format];
    const cold = !hasPreview(format);
    const reopen = cold && !state.forceFull && !base;
    const wanted = () => current() || (cold && sameView() && state.session === session);
    state.forceFull = false;
    const initial = await call('matsugit_preview', {text: text(), name: state.name, format, base, wait:true,
      theme: $('theme').value.trim(), ...(reopen ? {reopen:true} : {}), ...owner});
    let job = initial;
    while (job.state === 'rendering') {
      if (!wanted()) { await cancel(initial.job); return; }
      status(job.phase || 'Rendering');
      if (!hasPreview(format)) $('empty-label').textContent = job.phase || 'Rendering';
      if (!job.waitSupported) await new Promise(resolve => setTimeout(resolve, base ? 100 : 350));
      if (!wanted()) { await cancel(initial.job); return; }
      job = await call('matsugit_preview_status', {job: initial.job, wait:true, ...owner});
    }
    if (!wanted()) return;
    if (job.state !== 'ready') throw Error(job.error || 'Preview failed.');
    status('Loading preview');
    const result = job.patch ?? await readPreviewChunks(offset =>
      call('matsugit_preview_chunk', {job: initial.job, format, offset, ...owner}), job, wanted);
    // Typing during the first render must not restart Quarto or flash the
    // old draft. Keep only a patch base; it is never a displayed revision.
    if (result !== null && cold && wanted() && !current() && job.kind === 'full') {
      coldSeed = {format, job: job.job, html: result};
      return;
    }
    if (result !== null && current()) {
      const rebuilding=hasPreview(format) || !!seed;
      if (!state.rendered) buffer=previewBuffer();
      let remount = job.kind !== 'patch';
      if (job.kind === 'patch') {
        try {
          if (job.base !== (seed?.job || state.bases[format])) throw Error('Preview base expired');
          const {changes} = JSON.parse(result);
          remount = displayedBase !== job.base || await new Promise((resolve, reject) => {
            const timer = setTimeout(() => { pendingPatch = null; reject(Error('Preview did not acknowledge update')); }, 3000);
            pendingPatch = {id: job.job, finish: (error, replace) => { clearTimeout(timer); error ? reject(Error(error)) : resolve(replace); }};
            $('preview').contentWindow.postMessage({matsugitPreview: previewToken,
              patch: {base: job.base, next: job.job, changes}}, '*');
          });
          // Even if the source changed during the acknowledgement, the iframe
          // now has this base. Retain it so the next patch uses the correct DOM.
          if (sequence !== previewSequence || format !== state.format) return;
          if (seed) buffer.replace(format,seed.html);
          buffer.patch(format,changes,indexPreview);
          if (!remount) displayedBase=job.job;
        } catch (error) {
          if (sequence === previewSequence) { state.forceFull = true; state.pendingRender = true; }
          return;
        }
      } else {
        buffer.replace(format,result);
      }
      state.rendered=buffer.html;
      state.bases[format] = job.job; state.revisions[format] = revision;
      coldSeed = null;
      state.renderedRevision = revision;
      state.lastRefresh = {kind: job.kind, changed: job.changed, format, reused: !!job.reused};
      if (remount) showPreview(rebuilding);
      state.resolvedTheme = job.theme;
      state.resolvedThemeInfo = job.themeInfo;
      if (job.themeInfo) $('theme').title = `Rendered theme: ${job.themeInfo.name}; ${job.themeInfo.origin}: ${job.themeInfo.path}`;
      if (!themeCatalog.default && !$('theme').value && job.theme) {
        themeCatalog.default = job.theme;
        updateThemePicker($('theme'), themeCatalog);
      }
      state.setupIssue = false; state.renderError = null; paintPreviewFreshness(); check.refresh();
      if (!state.conflict) notice();
      completed = true;
    }
  } catch (error) {
    if (current()) {
      if (session && state.session !== session) {
        // The old backend's render job is gone. Rebuild the same snapshot;
        // never retry an export or publication through this preview path.
        state.forceFull = true; state.pendingRender = true;
        return;
      }
      // A missing tool on this computer: say what to install. It is not a deck
      // problem, so Check and its "to fix" count stay out of it.
      const setup = setupProblem(error.message);
      state.setupIssue = !!setup;
      if (setup) {
        state.renderError = null; state.renderNotice = setup.title + ' ' + setup.how;
        notice(state.renderNotice); check.refresh();
        $('empty-label').textContent = setup.short; $('preview-stale').hidden = !hasPreview(format);
        if (refreshRequested) { refreshRequested = false; actionFeedback('refresh', 'error', setup.short); }
        return;
      }
      // Say it in slide words, keep the last good preview visibly marked as old,
      // and point at the list that explains where the problem is.
      state.renderError = error.message;
      state.renderNotice = "The preview can't update yet. " + (check.refresh().find(item => item.severity === 'problem')?.message || error.message);
      notice(state.renderNotice); $('empty-label').textContent = 'Preview unavailable';
      $('preview-stale').hidden = !hasPreview(format);
      if (refreshRequested) { refreshRequested = false; actionFeedback('refresh', 'error', 'Preview failed'); }
    }
  } finally {
    if (sequence === previewSequence) {
      state.rendering = false; refreshControls();
      if (completed && !state.pendingRender && current() && refreshRequested) {
        // A complete HTML response isn't visible until this exact frame is ready.
        refreshRequested = false;
        refreshFrame = previewToken;
        if (previewCurrent()) finishRefreshFrame();
      } else if (!state.pendingRender && $('refresh').dataset.feedback === 'busy') actionFeedback('refresh', '');
      if (state.pendingRender) { state.pendingRender = false; debounce = setTimeout(() => render(), 0); }
      else if (revision !== state.revision || format !== state.format) scheduleRender();
    }
  }
}
async function resourceRead({uri = state.uri, session = state.session} = {}) {
  if (nativeDocument) return nativeDocument.read();
  if (uri) {
    const bridge = extensions.resources;
    const response = bridge ? await bridge.read({uri, representation: 'text'}) : await app.readServerResource({uri});
    const item = response.contents?.find(item => item.uri === uri);
    if (!item || (!('text' in item) && !('blob' in item))) throw Error('The host could not supply the selected file. Open the local Markdown file with matsugit_open.');
    const value = 'text' in item ? item.text : new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(atob(item.blob), char => char.charCodeAt(0)));
    return {text: value, etag: item.openaiMetadata?.etag, writable: !!bridge && item.openaiMetadata?.writable === true};
  }
  const result = await call('matsugit_read', {session});
  return {...result, text: sourceText(result)};
}
let activeReload = null;
async function reload(force = false, manual = false, expectedEtag = null, accept = false) {
  const revision = state.revision, sequence = loadSequence;
  while (activeReload) {
    if (!manual && !force) return false;
    await activeReload;
    if (revision !== state.revision || sequence !== loadSequence) {
      notice('The draft changed while refreshing. Nothing was replaced; review the current versions.');
      return false;
    }
  }
  const pending = reloadNow(force,manual,expectedEtag,accept);
  activeReload = pending;
  if (accept) { state.accepting = true; refreshControls(); }
  try { return await pending; }
  finally {
    if (activeReload === pending) activeReload = null;
    if (accept) { state.accepting = false; refreshControls(); }
  }
}
async function reloadNow(force = false, manual = false, expectedEtag = null, accept = false) {
  if ((!state.uri && !state.session) || state.loading || state.saving || state.merging || (state.refreshing && !manual)) return false;
  if (!manual && (mergeReview.isOpen() || externalReview.isOpen() || $('incoming-dialog').open)) return false;
  const sequence = loadSequence;
  const read = ++readSequence;
  const revision = state.revision, table = JSON.stringify(tables.snapshot());
  try {
    const data = await resourceRead();
    if (sequence !== loadSequence || read !== readSequence || state.saving) return false;
    const reappeared = state.fileMissing;
    state.fileMissing = false;
    if (reappeared && !force && data.text !== text()) {
      externalChange = {base:state.base, local:text(), incoming:data.text, data, appliedText:null};
      state.conflict = true; state.reviewWhole = true; state.ancestor = state.base;
      notice('A file appeared at the original path. Review it before replacing either version.');
      refreshControls(); return false;
    }
    if (!force && state.conflict && state.reviewWhole) { refreshControls(); return false; }
    if (reappeared) { state.saveError = null; notice(); refreshControls(); }
    // Writability can change while the file is open (chmod, a checkout, a sync client).
    if (typeof data.readOnly === 'boolean' && data.readOnly !== !!state.readOnly) {
      state.readOnly = data.readOnly;
      if (!data.readOnly && /read-only on disk/.test(state.saveError || '')) { state.saveError = null; notice(); scheduleAutosave(); }
      refreshControls();
    }
    if ((force || accept) && expectedEtag !== null && data.etag !== expectedEtag) {
      if (accept) {
        state.incomingReady = {etag:data.etag,agent:!!data.agentBases?.includes(state.etag)};
        externalChange = {base:state.base,local:text(),incoming:data.text,data,appliedText:null};
      }
      notice('The incoming file changed again. Nothing was replaced; review the new version first.');
      refreshControls();
      return false;
    }
    if (force && (state.revision !== revision || JSON.stringify(tables.snapshot()) !== table)) {
      notice('Your draft changed while reading the file. Nothing was replaced; review the versions again.');
      return false;
    }
    if (!force && data.etag === state.etag) {
      if (state.incomingReady || state.externalPending) { state.incomingReady = null; state.externalPending = null; notice(); refreshControls(); }
      if (!state.conflict) nativeDocument?.resume(text());
      return !state.conflict;
    }
    const autoAgent = !force && !accept && incomingTransition({currentEtag:state.etag,
      incomingEtag:data.etag, agentBases:data.agentBases,
      blocked:state.conflict || state.delivering || state.restorePending || wholesaleHistory
        || !!redoDepth(editor.state) || tables.pending() || !!incomingDocument
        || $('incoming-dialog').open || mergeReview.isOpen() || externalReview.isOpen()}) === 'reconcile-agent';
    // Unknown writers still need acceptance. Verified agents may only enter the
    // guarded merge path below, including when the author has not saved.
    if (!force && !accept && !autoAgent && data.etag !== state.etag && data.text !== text()) {
      if (state.conflict && externalChange?.data.etag === data.etag) return false;
      if (state.incomingReady?.etag === data.etag) return false;
      if (externalChange?.data.etag !== data.etag) {
        externalChange = {base:state.base,local:text(),incoming:data.text,data,appliedText:null};
        state.conflict = false; state.ancestor = null; state.ambiguousExternal = false; mergeAttempt = null;
      }
      state.incomingReady = {etag:data.etag,agent:!!data.agentBases?.includes(state.etag)};
      notice(); refreshControls(); return false;
    }
    if (data.etag !== state.etag) {
      await checkpoint('draft',text());
      if (sequence !== loadSequence || read !== readSequence || state.saving || revision !== state.revision || table !== JSON.stringify(tables.snapshot())) return false;
      await checkpoint('external',data.text);
      if (sequence !== loadSequence || read !== readSequence || state.saving || revision !== state.revision || table !== JSON.stringify(tables.snapshot())) return false;
    }
    if (!force && data.text !== state.base && externalChange?.data.etag !== data.etag) {
      externalChange = {base:state.base, local:text(), incoming:data.text, data, appliedText:null};
    }
    if (accept && !dirty() && !tables.pending()) {
      const snapshot = mergeSnapshot();
      state.merging = true; refreshControls();
      try { await applyExternal(data,data.text,snapshot,savedHistory.versions); }
      finally { state.merging = false; refreshControls(); }
      return true;
    }
    if ((autoAgent || state.conflict || dirty() || savedHistory.pending || tables.pending() || undoDepth(editor.state) || redoDepth(editor.state)) && data.text !== text() && !force) {
      // Acceptance permits combining independent edits, never guessing overlaps.
      const key = `${state.revision}:${data.etag}`;
      const settled = (accept || !redoDepth(editor.state)) && !tables.pending() && !incomingDocument
        && !$('incoming-dialog').open && !mergeReview.isOpen() && !externalReview.isOpen();
      if (!settled) {
        state.externalPending = tables.pending() ? 'Finish the table edit to combine the incoming file changes.'
          : redoDepth(editor.state) ? 'An update is waiting while Redo is available. Finish editing or review the versions before saving.'
          : 'Finish the open review to combine the incoming file changes.';
        mergeAttempt = null; notice();
      } else if (mergeAttempt === key) { notice(); }
      else {
        state.externalPending = null;
        mergeAttempt = key;
        const snapshot = mergeSnapshot();
        state.merging = true; refreshControls();
        let retry = false, reviewAgent = false;
        try {
          const decision = await planExternalEdit({base:snapshot.base, local:snapshot.text, incoming:data.text,
            history:nativeDocument && data.dirty ? {incomplete:false,versions:[]} : savedHistory,
            checkedBase:!!data.agentBases?.includes(state.etag), merge:async (base, local, incoming) => {
              checkMergeSnapshot(snapshot);
              return (await call('matsugit_merge', {base, local, incoming})).merge;
            }});
          checkMergeSnapshot(snapshot);
          if (decision.review) {
            state.incomingReady = null;
            state.ancestor = decision.base; state.reviewWhole = !!decision.whole;
            state.ambiguousExternal = !!decision.ambiguous; state.conflict = true; notice();
            reviewAgent = autoAgent;
          } else await applyExternal(data, decision.text, snapshot, decision.versions, {agent:autoAgent});
        } catch(error) {
          // Typing during the merge is not a conflict: try again in a moment.
          if (sequence === loadSequence && (state.revision !== snapshot.revision || error.retryExternal)) { mergeAttempt = null; retry = true; }
          else if (sequence === loadSequence) { state.conflict = true; notice(`Draft retained. ${error.message}`); }
        }
        finally { state.merging = false; }
        if (retry) setTimeout(() => reload(), 500);
        else if (reviewAgent) await reviewForSave();
      }
    } else {
      if (force) savedHistory.clear();
      state.incomingReady = null;
      state.externalPending = null;
      state.base = data.text; state.etag = data.etag; state.writable = data.writable;
      state.saveError = null; state.lastSavedAt = null;
      state.conflict = false; state.ancestor = null; state.reviewWhole = false; state.ambiguousExternal = false;
      if (data.text !== text()) { tables.reset(); replaceText(data.text, {baseline:true}); state.fileReceipt = 'updated'; }
      if (externalChange?.data.etag === data.etag) externalChange.appliedText = data.text;
      notice(); scheduleRender();
      scheduleRecovery();
    }
    refreshControls();
    if (!state.conflict && !state.externalPending) nativeDocument?.resume(text());
    return !state.conflict && !state.externalPending;
  } catch (error) {
    if (sequence === loadSequence && read === readSequence) { notice(error.message); refreshControls(); }
    return false;
  }
}
function mergeSnapshot() {
  return {sequence:loadSequence, revision:state.revision, text:text(), base:state.base,
    mergeBase:state.ancestor ?? state.base, reviewWhole:state.reviewWhole, view:viewState()};
}
function checkMergeSnapshot(snapshot) {
  if (snapshot.sequence !== loadSequence || snapshot.revision !== state.revision || snapshot.base !== state.base
      || JSON.stringify(snapshot.view.tableDraft) !== JSON.stringify(tables.snapshot()) || incomingDocument)
    throw Error('The draft changed. Nothing was replaced; review the versions again.');
  if (tables.pending()) throw Error('Apply or cancel the table edit before merging.');
}
async function applyMerged(data, merged, snapshot, receipt = 'reviewed') {
  checkMergeSnapshot(snapshot);
  if (!data.etag) throw Error('The host did not provide a file version; cannot safely apply this merge.');
  if (new TextEncoder().encode(merged).length > 2 * 1024 * 1024) throw Error('Merged draft exceeds the 2 MiB editor limit.');
  const copy = await call('matsugit_recovery_begin', {...recoveryScope(), name:state.name});
  await call('matsugit_recovery_checkpoint', {...recoveryScope(), id:copy.id, generation:0,
    text:snapshot.text, base:snapshot.base, view:snapshot.view});
  const latest = await resourceRead();
  checkMergeSnapshot(snapshot);
  if (latest.etag !== data.etag || latest.text !== data.text)
    throw Error('The file changed again. Draft retained; reopen Review changes for the latest version.');
  // The combined text is what the author chose. Undo must not cross it: going
  // back to either side would silently drop what the other side contributed,
  // including lines the author explicitly kept. The pre-merge draft is in
  // recovery (checkpointed above) if it is ever needed.
  const selection = editor.state.selection.main;
  replaceText(merged, {baseline:true});
  editor.dispatch({selection: {anchor: Math.min(selection.anchor, merged.length), head: Math.min(selection.head, merged.length)}});
  state.base = latest.text; state.etag = latest.etag; state.writable = latest.writable;
  state.saveError = null; state.lastSavedAt = null;
  if (externalChange?.data.etag === data.etag) externalChange.appliedText = merged;
  state.conflict = false; state.incomingReady = null; state.externalPending = null; state.ancestor = null; state.reviewWhole = false; state.ambiguousExternal = false; savedHistory.clear();
  state.fileReceipt = receipt;
  nativeDocument?.resume(merged);
  notice();
  scheduleRecovery(); scheduleRender(); refreshControls();
}
// Bring another writer's change into the open editor as small edits, so the
// cursor stays put and typing continues. Automatic scoped edits get their own
// undo step; accepted ordinary file updates preserve author-only undo.
// `merged` includes the author's unsaved text. Only normal Save/autosave may
// persist that difference from the incoming file.
async function applyExternal(data, merged, snapshot, history, {agent = false} = {}) {
  checkMergeSnapshot(snapshot);
  if (!data.etag) throw Error('The host did not provide a file version; cannot safely combine the changes.');
  if (new TextEncoder().encode(merged).length > 2 * 1024 * 1024) throw Error('Combined draft exceeds the 2 MiB editor limit.');
  if (snapshot.text !== data.text && (snapshot.text !== snapshot.base || savedHistory.pending)) {
    const copy = await call('matsugit_recovery_begin', {...recoveryScope(), name:state.name});
    await call('matsugit_recovery_checkpoint', {...recoveryScope(), id:copy.id, generation:0,
      text:snapshot.text, base:snapshot.base, view:snapshot.view});
  }
  const latest = await resourceRead();
  checkMergeSnapshot(snapshot);
  if (latest.etag !== data.etag || latest.text !== data.text)
    throw Object.assign(Error('The file changed again; checking the latest version.'), {retryExternal:true});
  const changes = textChanges(text(), merged);
  if (changes.length && !wholesaleHistory && !redoDepth(editor.state)) {
    // Verified automatic edits are one isolated, undoable step. Ordinary file
    // updates retain the existing author-only undo behaviour.
    const wasLoading = state.loading;
    state.loading = true;
    try {
      editor.dispatch({changes, annotations: agent
        ? [Transaction.addToHistory.of(true), isolateHistory.of('full')]
        : Transaction.addToHistory.of(false)});
    } finally { state.loading = wasLoading; }
    state.revision++;
  } else if (changes.length) {
    // Rebase undo onto the incoming file, as one step for the author's part,
    // so Undo can never erase the other writer's change. Keep the cursor.
    const moved = ChangeSet.of(changes, editor.state.doc.length), selection = editor.state.selection.main;
    const anchor = moved.mapPos(selection.anchor), head = moved.mapPos(selection.head);
    replaceText(latest.text, {baseline:true});
    if (merged !== latest.text) replaceText(merged);
    editor.dispatch({selection: {anchor: Math.min(anchor, merged.length), head: Math.min(head, merged.length)}});
  }
  state.base = latest.text; state.etag = latest.etag; state.writable = latest.writable;
  state.saveError = null; state.lastSavedAt = null; state.conflict = false; state.incomingReady = null; state.externalPending = null; state.ancestor = null;
  state.reviewWhole = false; state.ambiguousExternal = false;
  savedHistory.rebase(history);
  if (externalChange?.data.etag === data.etag) externalChange.appliedText = merged;
  state.fileReceipt = agent ? 'agent-merged' : merged === latest.text ? 'updated' : 'merged';
  nativeDocument?.resume(merged);
  notice();
  scheduleRecovery(); scheduleRender(); refreshControls(); check?.schedule(); scheduleAutosave();
}
async function refresh(forceFull = false) {
  if ($('refresh').disabled) return;
  void refreshThemes();
  const sequence = loadSequence;
  state.refreshing = true; refreshControls();
  actionFeedback('refresh', 'busy', 'Checking for file changes');
  status('Checking for file changes');
  const ready = !state.uri && !state.session || await reload(false, true);
  state.refreshing = false; refreshControls();
  if (sequence !== loadSequence) { actionFeedback('refresh', ''); return; }
  if (!ready) {
    actionFeedback('refresh', state.incomingReady ? 'done' : 'error', state.incomingReady ? 'File update ready to review' : state.conflict ? 'Review changes: your draft is retained' : 'Could not refresh from file');
    return;
  }
  state.forceFull ||= forceFull;
  refreshRequested = true;
  await render();
}
async function save({review = true, auto = false} = {}) {
  if (auto && state.restorePending) return false;
  if (state.incomingReady) { notice(); return false; }
  if ($('save').disabled) return false;
  if (state.externalPending) {
    if (auto) return false;
    if (!await reload()) { if (review) await reviewForSave(); return false; }
  }
  if (state.conflict) { if (review) await reviewForSave(); return false; }
  if (nativeDocument) {
    try { nativeDocument.edit(text()); await nativeDocument.flush(); }
    catch (error) { notice(error.message); return false; }
  }
  const value = text(), sequence = loadSequence;
  readSequence++;
  state.saving = true; refreshControls(); status('Saving');
  try {
    if (state.uri) await checkpoint('before-save',state.base);
    const result = nativeDocument ? await nativeDocument.save({text:value,etag:state.etag})
      : state.uri ? await extensions.resources.write(state.uri, {text: value, ifMatch: state.etag})
      : await call('matsugit_save', {session: state.session, text: value, etag: state.etag});
    if (sequence !== loadSequence) return false;
    if (result.outcome === 'saved') {
      if (state.base !== value) savedHistory.remember(state.base);
      state.ancestor = null;
      state.base = value; state.etag = result.etag; state.conflict = false; state.externalPending = null; state.saveError = null; state.lastSavedAt = Date.now();
      state.restorePending = false;
      if (!auto || state.fileReceipt !== 'merged') state.fileReceipt = null;
      publication?.saved();
      if (externalChange) externalChange.data = {text:value,etag:result.etag,writable:state.writable};
      let historyWarning = result.historyWarning;
      if (state.uri) { try { await checkpoint('saved',value); } catch (error) { historyWarning = 'Saved, but history failed: ' + error.message; } }
      notice(historyWarning || '');
      return true;
    }
    else if (result.outcome === 'conflict') {
      // Another writer got there first. Nothing was written; offer their revision.
      if (!auto) state.saveError = 'The file changed again before saving. Your draft is retained; review the latest version.';
      setTimeout(() => reload(), 0);
    }
    else if (result.outcome === 'read-only') {
      state.readOnly = true;
      throw Error('This file is read-only on disk, so it was not saved. Your text is safe in this window. Make the file writable, then save again.');
    } else throw Error(result.outcome === 'too-large' ? 'The file exceeds the host write limit.' : 'The host did not save the file.');
  } catch (error) { if (sequence === loadSequence) { state.saveError = error.message; notice(error.message); } }
  finally { if (sequence === loadSequence) { readSequence++; state.saving = false; refreshControls(); scheduleRecovery(); await flushRecovery(); } }
  if (review && sequence === loadSequence && state.conflict) await reviewForSave();
  return false;
}
function offerIncoming(data) {
  incomingDocument = data;
  notice('An incoming document was not opened because you have a draft. Review the versions or keep editing.');
}
function applyOpenView(data) {
  if (['source', 'render', 'split', 'story'].includes(data.layout)) changeLayout(data.layout);
  if (['document', 'slides'].includes(data.format)) changeFormat(data.format);
  if (['raw', 'visual'].includes(data.editor)) changeEditorMode(data.editor);
  if (typeof data.autosave === 'boolean') { state.autosave = data.autosave; $('autosave').checked = data.autosave; }
}
async function load(data, {acceptRevision = null} = {}) {
  if (state.saving || state.merging) { notice('Wait for the current save or merge before opening another document.'); return; }
  if ((dirty() || tables.pending() || undoDepth(editor.state) || redoDepth(editor.state)) && acceptRevision !== state.revision) { offerIncoming(data); return; }
  const before = state.revision, table = JSON.stringify(tables.snapshot()), previousLoad = loadSequence;
  await flushRecovery();
  if (previousLoad !== loadSequence) return;
  if (before !== state.revision || table !== JSON.stringify(tables.snapshot())) { offerIncoming(data); return; }
  incomingDocument = null;
  mergeAttempt = null; savedHistory.clear(); state.ancestor = null; state.reviewWhole = false; state.ambiguousExternal = false;
  externalChange = null; state.fileMissing = false;
  state.restorePending = false;
  state.historyError = null;
  noticeMessage = '';
  peek.close(); story.reset();
  tables.reset();
  const suppliedRecovery = data.recovery, requestedView = data;
  const sequence = ++loadSequence;
  refreshRequested = false; actionFeedback('refresh', '');
  readSequence++;
  state.loading = true;
  recoveryId = null; recoveryGeneration = 0; recoveryPending = false; recoveryCandidate = null;
  recoveryRetryAfter = 0;
  clearTimeout(recoveryTimer); $('recovery-banner').hidden = true; $('recovery-status').textContent = '';
  editor.dispatch({effects: editability.reconfigure(editable(false))});
  origin = 'source'; outlineRevision = -1;
  clearTimeout(debounce); previewSequence++; state.rendering = false; coldSeed = null;
  buffer = origins = echo = undefined;
  clearTimeout(frameReadyTimer); frameOverdue=false; displayedBase=null; previewToken='';
  disposeUpdates?.(); disposeUpdates = null;
  if (state.uri) extensions.resources?.unsubscribe({uri: state.uri}).catch(() => {});
  Object.assign(state, {uri: data.file?.resourceUri || null, session: data.session || null,
    name: data.file?.name || data.name || 'Untitled.md', path:data.path || null, conflict: false, incomingReady:null, externalPending:null, rendered: null, renderedRevision: -1,
    resolvedTheme: null, etag: null, writable: false, pendingRender: false, saving: false, saveError:null, lastSavedAt:null, fileReceipt:null,
    bases: {}, revisions: {}, forceFull: false,
    positions: {document: {hash: '', scroll: 0}, slides: {hash: '', scroll: 0}}});
  themeCatalog = {}; themeSequence++;
  updateThemePicker($('theme'), themeCatalog, ''); $('theme').title = 'Theme';
  state.setupIssue = false; state.renderError = null; state.renderNotice = null; $('preview-stale').hidden = true;
  // Newcomers meet formatted text first. Org stays in source; an explicit
  // open option or a restored session still chooses its own mode below.
  changeEditorMode('visual');
  changeLayout(['source', 'render', 'split', 'story'].includes(data.layout) ? data.layout : 'split');
  changeFormat(['document', 'slides'].includes(data.format) ? data.format : 'document');
  $('empty').hidden = false; $('empty-label').textContent = 'Preparing preview'; $('preview').src = 'about:blank';
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  try {
    if (state.uri) {
      data = await resourceRead();
    } else if (state.session && typeof data.source !== 'string' && typeof data.text !== 'string') {
      data = await resourceRead();
    }
    if (sequence !== loadSequence) return;
    const source = sourceText(data);
    if (new TextEncoder().encode(source).length > 2 * 1024 * 1024 || source.includes('\0')) throw Error('Invalid source or document exceeds the 2 MiB editor limit.');
    state.base = source; state.etag = data.etag; state.readOnly = !!data.readOnly;
    nativeDocument?.bind(source, !!data.dirty);
    // These stores are independent. Begin recording this exact opened version
    // while drawing the editor, then wait for both before accepting input.
    const opened = checkpoint('opened',source).catch(error=>{
      if (sequence === loadSequence) state.historyError = error.message;
    });
    state.writable = !!data.writable; replaceText(state.base, {baseline:true});
    // Start at the first heading, not inside the settings at the top: the
    // formatted view then shows them as one quiet line, and Follow shows a slide.
    // A restored view (below) still puts the cursor back where it was.
    // Just below the first slide's title and claim, so no heading shows its marks.
    const headings = structure(source, state.name.toLowerCase().endsWith('.org')).headings;
    const slide = headings.find(h => h.level === 2) || headings[0], claim = slide && headings[headings.indexOf(slide) + 1];
    let start = !slide ? 0 : claim?.level === 3 && !source.slice(slide.to, claim.from).trim() ? claim.to : slide.to;
    // Land on the first sentence under the title, so the first screen shows formatted
    // text rather than the marks of the line being edited. A block or list there keeps
    // its label: the cursor then stays at the end of the title line instead.
    const body = /^(?:[ \t]*\r?\n)*/.exec(source.slice(start))[0].length;
    if (slide && /^[^\s:>|#`*+\-<![{\d]/.test(source.slice(start + body, start + body + 1))) start += body;
    editor.dispatch({selection: {anchor: Math.min(start, source.length)}});
    if (!demo) {
      try {
        const recovered = await call('matsugit_recovery_begin', {...recoveryScope(), name: state.name,workspaceView:true});
        if (sequence !== loadSequence) return;
        recoveryId = recovered.id;
        const candidate = suppliedRecovery || recovered.candidate;
        if (candidate && !suppliedRecovery) {
          applyView(candidate.view);
          if ((candidate.text !== candidate.base && candidate.text !== state.base) || candidate.view?.tableDraft) {
            recoveryCandidate = candidate;
            $('recovery-message').textContent = `Unsaved recovery copy from ${new Date(candidate.updated).toLocaleString()}`;
            $('recovery-banner').hidden = false;
          }
        }
      } catch (error) { recoveryFailure(error); }
      if (sequence !== loadSequence) return;
      await opened;
      if (sequence !== loadSequence) return;
    }
    // Restoring an existing copy must not depend on creating another backup.
    if (suppliedRecovery) applyRecovery(suppliedRecovery);
    else applyOpenView(requestedView);
    state.loading = false;
    editor.dispatch({effects: editability.reconfigure(editable(!demo))});
    // Opened with no file (the app launcher): say plainly that this copy is for
    // trying things, and how to get one that is kept.
    // It stays whenever no other notice is showing, so a finished render keeps it.
    state.standingNotice = !state.writable && !state.session && !state.uri && !demo
      ? 'This is a scratch copy to try things in; it is not saved. To keep a deck, ask in the chat: "Show me how matsugit works" for a sample of your own, or "Turn my notes into a deck".' : '';
    state.tourTitle = state.standingNotice && source.includes('\n## Change this title and watch the slide\n');
    notice(state.writable && !state.etag ? 'The host supplied no file version. Saving is disabled to protect concurrent edits.' : '');
    if (state.historyError) notice('History is unavailable: ' + state.historyError);
    if (state.conflict) notice('Recovered draft differs from the saved file. Both versions are retained for review.');
    else if (suppliedRecovery) notice(state.writable ? 'Recovered local draft. The source file was not changed.' : 'Recovered local copy. Download to keep it; the original file is unavailable here.');
    if (state.uri && extensions.resources) {
      disposeUpdates = extensions.resources.addUpdateHandler(({params}) => { if (params.uri === state.uri && !state.delivering) reload(); });
      extensions.resources.subscribe({uri: state.uri}).catch(() => {});
    }
    refreshControls();
    // Do not replace the latest recovery with the file before a pending choice.
    if (!recoveryCandidate) scheduleRecovery();
    if (demo) { state.rendered = demo.rendered; showPreview(); }
    else { void refreshThemes(); if (state.layout !== 'story' || state.storyPreview) await render(); }
  } catch (error) {
    if (sequence === loadSequence) {
      state.loading = false;
      editor.dispatch({effects: editability.reconfigure(editable(!demo))});
      notice(error.message); refreshControls(); status('Cannot open document');
    }
  }
}
// The reviewed publication moved this file. Keep working on it at its new
// path: same draft, undo history and view; only the file identity changes.
async function follow(workspace) {
  disposeUpdates?.(); disposeUpdates = null;
  if (state.uri) extensions.resources?.unsubscribe({uri: state.uri}).catch(() => {});
  await flushRecovery();
  Object.assign(state, {uri: null, session: workspace.session, name: workspace.name, path: workspace.path,
    base: workspace.text, etag: workspace.etag, writable: true, conflict: false, saveError: null, fileReceipt: null});
  externalChange = null; state.fileMissing = false; mergeAttempt = null; readSequence++;
  try {
    recoveryId = (await call('matsugit_recovery_begin', {...recoveryScope(), name: state.name,workspaceView:true})).id;
    recoveryGeneration = 0;
  } catch (error) { recoveryFailure(error); }
  refreshControls(); scheduleRecovery(); void refreshThemes();
  if (workspace.historyWarning) notice(workspace.historyWarning);
}
async function download() {
  status('Sending download...');
  try { status(await downloadFile({name:state.name,blob:new Blob([text()],{type:'text/plain;charset=utf-8'})})); }
  catch (error) { status('Download not completed'); notice(error.message); }
}
function recoveryScope() {
  return {...(state.session ? {session: state.session} : {}), ...(state.uri ? {resourceUri: state.uri} : {})};
}
async function checkpoint(reason, value = text()) {
  if (demo || (!state.session && !state.uri)) return;
  await call('matsugit_history_record',{...recoveryScope(),text:value,reason});
}
function viewState() {
  const style = document.documentElement.style;
  return {layout: state.layout, storyPreview:state.storyPreview, storyMode:state.storyMode, storySize:state.storySize, format: state.format, theme: $('theme').value, auto: $('auto').checked, sync: $('sync').checked,
    editorMode:state.editorMode,autosave:state.autosave,restorePending:state.restorePending,slideSeparators:$('slide-separators').checked,tableDraft:tables.snapshot(),
    anchor: editor.state.selection.main.anchor, head: editor.state.selection.main.head, editorScroll: editor.scrollDOM.scrollTop,
    width: parseFloat(style.getPropertyValue('--source-size')) || 50, height: parseFloat(style.getPropertyValue('--source-height')) || 50,
    positions: state.positions};
}
function applyView(view) {
  if (!view) return;
  const loading = state.loading; state.loading = true;
  updateThemePicker($('theme'), themeCatalog, view.theme || ''); $('auto').checked = view.auto !== false; $('sync').checked = view.sync !== false;
  state.storyPreview = view.storyPreview === true;
  state.storyMode = view.storyMode === 'walkthrough' ? 'walkthrough' : 'overview';
  state.storySize = view.storySize === 'compact' ? 'compact' : 'large';
  changeLayout(view.layout); changeFormat(view.format);
  changeEditorMode(view.editorMode==='visual'?'visual':'raw');
  if (typeof view.autosave === 'boolean') { state.autosave = view.autosave; $('autosave').checked = view.autosave; }
  state.restorePending = view.restorePending === true;
  $('slide-separators').checked = view.slideSeparators === true;
  editor.dispatch({effects: slideSeparators.of($('slide-separators').checked)});
  state.positions = view.positions; restoredPosition = true; origin = 'preview';
  document.documentElement.style.setProperty('--source-size', view.width + '%');
  document.documentElement.style.setProperty('--source-height', view.height + '%');
  $('divider').setAttribute('aria-valuenow', String(innerWidth <= 700 ? view.height : view.width));
  editor.dispatch({selection: {anchor: Math.min(view.anchor, text().length), head: Math.min(view.head, text().length)}});
  editor.requestMeasure({read: () => null, write: () => { editor.scrollDOM.scrollTop = view.editorScroll; }});
  state.loading = loading;
}
function applyRecovery(record) {
  const current = state.base;
  replaceText(record.text);
  state.conflict = state.writable && current !== record.base && current !== record.text;
  state.base = current === record.text ? current : record.base;
  applyView(record.view); recoveryCandidate = null; $('recovery-banner').hidden = true;
  if(record.view?.tableDraft)setTimeout(()=>tables.restore(record.view.tableDraft),0);
}
function recoveryFailure(error) {
  if (error.message.includes('Recovery storage is full')) recoveryRetryAfter = Date.now() + 30000;
  $('recovery-status').textContent = 'Draft backup unavailable';
  $('recovery-status').title = error.message; $('recovery-status').dataset.error = 'true';
}
function scheduleRecovery() {
  if (demo || state.loading || !recoveryId) return;
  if (recoveryCandidate && !dirty()) return;
  recoveryPending = true;
  if (Date.now() >= recoveryRetryAfter) $('recovery-status').textContent = 'Backing up draft...';
  clearTimeout(recoveryTimer); recoveryTimer = setTimeout(flushRecovery, Math.max(600,recoveryRetryAfter-Date.now()));
}
async function flushRecovery() {
  clearTimeout(recoveryTimer);
  if (recoveryPromise) { await recoveryPromise; if (recoveryPending) return flushRecovery(); return; }
  if (demo || state.loading || !recoveryId || !recoveryPending) return;
  const id = recoveryId, sequence = loadSequence;
  recoveryPending = false;
  const snapshot = {id, generation: ++recoveryGeneration, ...recoveryScope(), text: text(), base: state.base, view: viewState()};
  recoveryPromise = (async () => {
    try {
      let result;
      try { result = await call('matsugit_recovery_checkpoint', snapshot); }
      catch (error) {
        if (error.message !== 'Recovery workspace expired; reopen recovery before continuing.'
            || sequence !== loadSequence || recoveryId !== id) throw error;
        const fresh = await call('matsugit_recovery_begin', {...recoveryScope(), name:state.name,workspaceView:true});
        if (sequence !== loadSequence || recoveryId !== id) return;
        recoveryId = fresh.id; recoveryGeneration = 0;
        result = await call('matsugit_recovery_checkpoint', {...snapshot, ...recoveryScope(),
          id:recoveryId, generation:++recoveryGeneration});
      }
      if (sequence !== loadSequence) return;
      $('recovery-status').dataset.error = 'false';
      recoveryRetryAfter = 0;
      $('recovery-status').textContent = recoveryPending ? 'Backing up draft...' : result.savedOnDisk ? 'Saved to file' : 'Draft backed up';
      $('recovery-status').title = result.savedOnDisk ? 'The file already contains this text. No extra recovery copy needed.' : `Private recovery copy: ${new Date(result.updated).toLocaleString()}. Original file not saved.`;
    } catch (error) { if (sequence === loadSequence) recoveryFailure(error); }
  })();
  try { await recoveryPromise; } finally { recoveryPromise = null; }
}
async function recoveryPicker() {
  await flushRecovery();
  const container = $('recovery-items'); container.replaceChildren();
  if (!$('recovery-dialog').open) $('recovery-dialog').showModal();
  try {
    const result = await call('matsugit_recovery_list', recoveryScope());
    if (!result.items.length) container.textContent = 'No recovery copies.';
    if (result.unreadable) { const warning = document.createElement('p'); warning.textContent = `${result.unreadable} unreadable copies retained on disk.`; container.append(warning); }
    for (const item of result.items) {
      const row = document.createElement('div'); row.className = 'recovery-entry';
      const label = document.createElement('div'); label.className = 'recovery-label'; label.textContent = item.name;
      const detail = document.createElement('small'); detail.textContent = `${item.dirty ? 'Unsaved draft' : 'Saved workspace'} | ${new Date(item.updated).toLocaleString()}`;
      label.append(detail);
      if (item.owner) { const owner = document.createElement('small'); owner.textContent = item.owner; label.append(owner); }
      const restore = document.createElement('button'); restore.title = restore.ariaLabel = 'Restore ' + item.name; restore.append(createElement(RotateCcw));
      restore.onclick = async () => {
        try {
          const result = await call('matsugit_recovery_restore', {...recoveryScope(), id: item.id});
          $('recovery-dialog').close();
          if (state.uri) await restoreCopy(result.recovery);
          else await load({...result.workspace, recovery: result.recovery});
        } catch (error) { notice(error.message); }
      };
      const remove = document.createElement('button'); remove.title = remove.ariaLabel = 'Delete recovery copy'; remove.append(createElement(Trash2));
      remove.onclick = async () => {
        if (!confirm(`Delete the recovery copy of ${item.name}? The original file will not be changed.`)) return;
        try {
          await call('matsugit_recovery_forget', {...recoveryScope(), id: item.id, token: item.token});
          if (item.id === recoveryId) { recoveryId = null; recoveryPending = false; $('recovery-status').textContent = 'Recovery paused'; }
          await recoveryPicker();
        } catch (error) { notice(error.message); }
      };
      row.append(label, restore, remove); container.append(row);
    }
  } catch (error) { container.textContent = error.message; }
}
$('recover').onclick = recoveryPicker;
$('close-recovery').onclick = () => $('recovery-dialog').close();
async function restoreCopy(record) {
  if (!record || state.loading || state.saving) return;
  if (dirty() && !confirm('Replace the current draft with this recovery copy?')) return;
  const revision = state.revision, table = JSON.stringify(tables.snapshot()), before = loadSequence;
  await flushRecovery();
  if (before !== loadSequence || revision !== state.revision || table !== JSON.stringify(tables.snapshot())) {
    notice('The draft changed during recovery. Nothing was replaced.'); return;
  }
  const sequence = loadSequence;
  state.loading = true; readSequence++;
  editor.dispatch({effects: editability.reconfigure(editable(false))});
  // Re-read disk before restoring so a change during the offer cannot bypass Save checks.
  try {
    if (state.uri || state.session) {
      const current = await resourceRead();
      if (sequence !== loadSequence) return;
      state.base = current.text; state.etag = current.etag; state.writable = current.writable;
    }
    applyRecovery(record);
  } catch (error) { notice(error.message); return; }
  finally {
    if (sequence === loadSequence) {
      state.loading = false; editor.dispatch({effects: editability.reconfigure(editable(!demo))});
    }
  }
  notice(state.conflict ? 'Recovered draft differs from the saved file. Both versions are retained for review.' : 'Recovered local draft. The source file was not changed.');
  scheduleRecovery(); refreshControls(); await flushRecovery(); render();
}
$('restore-draft').onclick = async () => {
  if (!recoveryCandidate) return;
  try {
    const result = await call('matsugit_recovery_restore', {...recoveryScope(), id: recoveryCandidate.id});
    await restoreCopy(result.recovery);
  } catch (error) { notice(error.message); }
};
$('dismiss-recovery').onclick = () => { recoveryCandidate = null; $('recovery-banner').hidden = true; scheduleRecovery(); };
editor.scrollDOM.addEventListener('scroll', scheduleRecovery, {passive: true});
document.addEventListener('visibilitychange', () => { if (document.hidden) flushRecovery(); });
window.addEventListener('pagehide', flushRecovery);
setInterval(() => { if (recoveryPending) flushRecovery(); }, 2000);
function updateModelContext() {
  clearTimeout(contextTimer); contextTimer = undefined;
  if (demo || !app.getHostContext() || cursorHost(app.getHostContext(), app.getHostVersion())) return;
  // Cursor turns passive context updates into composer edits and can steal focus.
  // Explicit slide AI requests send their own context and remain available.
  const structuredContent = {
    file: state.name, layout: state.layout, format: state.format, dirty: dirty(), revision: state.revision,
    conflict: state.conflict, previewCurrent: previewCurrent(),
  };
  const next = JSON.stringify(structuredContent);
  if (next === lastModelContext) return;
  lastModelContext = next;
  app.updateModelContext({structuredContent}).catch(() => {
    if (lastModelContext === next) lastModelContext = '';
  });
}
function hostContext(context) {
  currentHostContext = {...currentHostContext, ...context};
  context = currentHostContext;
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  for (const side of ['top','bottom','left','right']) document.documentElement.style.setProperty(`--safe-${side}`, `${context?.safeAreaInsets?.[side] || 0}px`);
  const height = inlineEditorHeight(context);
  document.documentElement.dataset.displayMode = context.displayMode || '';
  if (height !== null) document.documentElement.style.setProperty('--inline-editor-height', `${height}px`);
  else document.documentElement.style.removeProperty('--inline-editor-height');
  const modes = context.availableDisplayModes || [];
  const expanded = context.displayMode === 'fullscreen';
  const button = $('expand-workspace');
  button.hidden = !modes.includes(expanded ? 'inline' : 'fullscreen');
  button.title = expanded ? 'Exit expanded workspace' : 'Expand workspace';
  button.setAttribute('aria-label', button.title);
  button.replaceChildren(createElement(expanded ? Minimize2 : Maximize2));
  const host = app.getHostVersion();
  $('browser-open').hidden = host?.name === 'matsugit in the browser';
  $('workspace-version').title = `matsugit workspace ${version}; ${host?.name || context.userAgent || 'host'} ${host?.version || ''}; ${context.displayMode || 'default'} view`;
  editor.requestMeasure();
}
$('expand-workspace').onclick = async () => {
  if (changingDisplayMode) return;
  changingDisplayMode = true;
  $('expand-workspace').disabled = true;
  try {
    const mode = currentHostContext.displayMode === 'fullscreen' ? 'inline' : 'fullscreen';
    if (!currentHostContext.availableDisplayModes?.includes(mode)) return;
    const result = await app.requestDisplayMode({mode});
    hostContext({displayMode:result.mode});
    if (result.mode !== mode) notice('The editor host kept the current workspace size.');
  } catch (error) { notice('Could not resize the workspace: ' + error.message); }
  finally { changingDisplayMode = false; $('expand-workspace').disabled = false; }
};
$('save').onclick = () => save();
$('notice-save').onclick = () => save();
$('accept-update').onclick = async () => {
  const incoming = state.incomingReady;
  if (!incoming || $('accept-update').disabled) return;
  const accepted = await reload(false,true,incoming.etag,true);
  if (!accepted && state.conflict) await reviewForSave();
  else if (accepted && ['source','split'].includes(state.layout)
      && [document.body,$('accept-update')].includes(document.activeElement)) editor.focus();
};
$('notice-dismiss').onclick = () => { state.fileReceipt = null; notice(); };
const tourEdit = document.createElement('button');
tourEdit.id = 'tour-edit'; tourEdit.textContent = 'Edit first title'; tourEdit.hidden = true;
$('notice-check').before(tourEdit);
tourEdit.onclick = () => {
  const title = 'Change this title and watch the slide', start = text().indexOf('\n## ' + title + '\n');
  if (start >= 0 && state.tourTitle) {
    changeLayout('split');
    editor.dispatch({selection:{anchor:start + 4, head:start + 4 + title.length},
      effects:EditorView.scrollIntoView(start + 4, {y:'center'})});
    editor.focus();
  }
  state.tourTitle = false; paintNotice();
};
let sharing;
publication = publicationStatus({call,state,hasUnsaved:()=>dirty() || tables.pending() || !!state.incomingReady,demo,painted:(label,busy)=>sharing?.painted(label,busy)});
const delivering = delivery({call, state, text, audiences, theme:() => $('theme').value.trim(), notice, download, downloadFile, demo, reload, load, follow,
  hasUnsaved:() => dirty() || tables.pending() || !!state.incomingReady, refreshControls, publication, mergeReview});
sharing = share({call, state, text, dirty: () => dirty() || tables.pending() || !!state.incomingReady, save: () => save({review: false}), ...delivering,
  mergeReview, publication, reload, notice, demo,compareSnapshots});
publication.update();
const changes = historyPanel({call,scope:recoveryScope,publication:()=>publication,
  compareSnapshots:options=>compareSnapshots({...options,format:state.format}),
  snapshot:()=>({...mergeSnapshot(),org:state.name.toLowerCase().endsWith('.org'),dirty:dirty() || tables.pending(),
    connected:!!state.etag,conflict:state.conflict,incoming:!!state.incomingReady,external:!!externalChange || !!incomingDocument || state.conflict}),
  recover:recoveryPicker,review:()=>incomingDocument ? reviewIncoming() : state.conflict ? reviewForSave() : reviewAllChanges(),
  apply:async (value,snapshot) => {
    if (state.saving || state.loading || state.merging || state.delivering) throw Error('Wait for the current operation before restoring.');
    checkMergeSnapshot(snapshot);
    state.merging = true; refreshControls();
    try {
      await checkpoint('before-restore',snapshot.text);
      checkMergeSnapshot(snapshot);
      const latest = await resourceRead();
      checkMergeSnapshot(snapshot);
      if (latest.etag !== state.etag) throw Error('The file changed while History was open. Refresh and review it before restoring.');
      if (new TextEncoder().encode(value).length > 2*1024*1024) throw Error('Restored draft exceeds 2 MiB.');
      state.restorePending = true; clearTimeout(autosaveTimer);
      const scroll = editor.scrollDOM.scrollTop;
      replaceText(value); editor.scrollDOM.scrollTop = scroll;
      state.fileReceipt = null;
      notice('Restored to your draft. The file is unchanged. Undo reverses this; Save writes it.');
      scheduleRecovery(); scheduleRender();
    } finally { state.merging = false; refreshControls(); }
  }});
$('history-open').onclick = () => changes.open();
$('insert').onclick = () => layouts.open();
$('find-draft').onclick = () => {
  if (state.layout === 'render' || state.layout === 'story') changeLayout('split');
  openSearchPanel(editor);
};
$('undo').onclick = () => undo(editor); $('redo').onclick = () => redo(editor);
$('refresh').onclick = event => refresh(event.shiftKey);
$('preview-update').onclick = () => {
  if (frameOverdue && state.renderedRevision===state.revision) showPreview();
  else render();
};
$('auto').onchange = () => { paintPreviewFreshness(); scheduleRender(); scheduleRecovery(); };
$('sync').onchange = () => { if ($('sync').checked) { origin = 'source'; followSource(); } scheduleRecovery(); };
$('theme').onchange = () => { state.revision++; refreshControls(); scheduleRender(); scheduleRecovery(); };
$('reload').onclick = () => incomingDocument ? reviewIncoming() : state.conflict ? reviewForSave() : reviewAllChanges();
$('external-review').onclick = reviewAllChanges;
$('incoming-review').onclick = () => { $('incoming-dialog').close(); void reviewAllChanges(); };
async function resolvePlan(plan) {
  if (!plan.conflicts) return mergeResult(plan);
  return new Promise((resolve, reject) => mergeReview.open(plan, resolve,
    () => reject(Error('Merge canceled; draft retained.'))));
}
async function reviewForSave() {
  if (state.loading || state.saving || state.merging || state.delivering || incomingDocument) return;
  if (tables.pending()) { notice('Your table draft is retained. Apply or close the table edit before reviewing file changes.'); return; }
  const snapshot = mergeSnapshot();
  state.merging = true; refreshControls();
  try {
    const data = await resourceRead();
    const computed = await call('matsugit_merge', {base:snapshot.mergeBase, local:snapshot.text, incoming:data.text});
    const merge = snapshot.reviewWhole ? wholeFileReview(computed.merge, snapshot.base, snapshot.text, data.text) : computed.merge;
    checkMergeSnapshot(snapshot);
    if (!externalChange || externalChange.data.etag !== data.etag)
      externalChange = {base:snapshot.base, local:snapshot.text, incoming:data.text, data, appliedText:null};
    let prepared = null;
    mergeReview.open(merge, async candidate => {
      if (state.loading || state.saving || state.merging || state.delivering) throw Error('Wait for the current operation.');
      if (prepared) {
        if (state.revision !== prepared.revision || state.etag !== prepared.etag || text() !== prepared.text || state.conflict)
          throw Error('The versions changed after review. Your draft is retained; review the latest file.');
      }
      if (!prepared || text() !== candidate) {
        state.merging = true; refreshControls();
        try {
          await applyMerged(data, candidate, prepared ? mergeSnapshot() : snapshot);
          prepared = {revision:state.revision, etag:state.etag, text:candidate};
        } finally { state.merging = false; refreshControls(); }
      }
      // A failed write leaves the reviewed result in the draft for retry, never
      // re-applies an older snapshot over subsequent typing or another file edit.
      if (!dirty() && !state.conflict) { state.fileReceipt = null; notice(); return; }
      if (!await save({review:false})) throw Error(state.conflict
        ? 'The file changed again before saving. Your reviewed draft is retained; review the latest file.'
        : `Reviewed draft retained, not saved. ${state.saveError || 'Save is unavailable.'}`);
    }, undefined, {save:true, context:`File: ${state.path || state.name}\n${state.ambiguousExternal ? 'The file may come from an older version. Check the proposed result; nothing has been combined yet.\n' : ''}Only the reviewed version will be saved. Git publication is unchanged.`, recheck:reviewForSave, versions:reviewIncoming});
  } catch (error) { notice(error.message); }
  finally { state.merging = false; refreshControls(); }
}
async function reviewAllChanges() {
  if (!externalChange || state.saving || state.merging || tables.pending()) return;
  const record = externalChange, snapshot = mergeSnapshot();
  try {
    const {merge} = await call('matsugit_merge', {base:record.base, local:record.local, incoming:record.incoming});
    checkMergeSnapshot(snapshot);
    externalReview.open(merge, record.base, state.name.endsWith('.org'), async selected => {
      checkMergeSnapshot(snapshot);
      const original = await call('matsugit_merge', {base:record.base, local:record.local, incoming:selected});
      const desired = await resolvePlan(original.merge);
      // Reversing a previously auto-merged hunk must retain subsequent typing.
      const rebased = await call('matsugit_merge', {base:record.appliedText ?? record.local,
        local:snapshot.text, incoming:desired});
      const candidate = await resolvePlan(rebased.merge);
      checkMergeSnapshot(snapshot);
      return candidate;
    }, async candidate => {
      if (state.saving || state.merging) throw Error('Wait for the current operation.');
      state.merging = true; refreshControls();
      try {
        await applyMerged(record.data, candidate, snapshot);
        externalChange = null;
      } finally { state.merging = false; refreshControls(); }
    }, record.appliedText !== null);
  } catch (error) { notice(error.message); }
}
let reviewedIncoming;
async function reviewIncoming() {
  const sequence = loadSequence, requested = incomingDocument;
  try {
    const data = requested?.file?.resourceUri ? await resourceRead({uri:requested.file.resourceUri})
      : requested ? {text:requested.source ?? requested.text ?? ''} : await resourceRead();
    if (sequence !== loadSequence || requested !== incomingDocument) return;
    reviewedIncoming = {requested, data, sequence};
    $('incoming-status').textContent = '';
    $('incoming-local').value = text(); $('incoming-file').value = data.text;
    $('incoming-name').textContent = requested?.name || requested?.file?.name || state.name;
    $('incoming-merge').disabled = !!requested || tables.pending();
    $('incoming-review').disabled = !!requested || tables.pending();
    if (!requested && externalChange?.data.etag !== data.etag)
      externalChange = {base:state.base, local:text(), incoming:data.text, data, appliedText:null};
    $('incoming-merge').title = requested ? 'Different documents do not have a shared merge base' : tables.pending() ? 'Apply or cancel the table edit before merging' : 'Merge changes from the last shared version';
    $('incoming-dialog').showModal();
  } catch(error) { notice(error.message); }
}
$('incoming-keep').onclick = () => $('incoming-dialog').close();
$('incoming-download').onclick = download;
$('incoming-merge').onclick = async () => {
  const choice = reviewedIncoming, snapshot = mergeSnapshot();
  if (!choice || choice.requested || choice.sequence !== loadSequence || state.merging) return;
  state.merging = true; refreshControls(); $('incoming-merge').disabled = true;
  $('incoming-status').textContent = 'Comparing changes...';
  try {
    checkMergeSnapshot(snapshot);
    const computed = await call('matsugit_merge', {base:snapshot.mergeBase, local:snapshot.text, incoming:choice.data.text});
    const merge = snapshot.reviewWhole ? wholeFileReview(computed.merge, snapshot.base, snapshot.text, choice.data.text) : computed.merge;
    checkMergeSnapshot(snapshot);
    $('incoming-dialog').close();
    mergeReview.open(merge, async merged => {
      if (state.saving || state.merging) throw Error('Wait for the current operation.');
      state.merging = true; refreshControls();
      try { await applyMerged(choice.data, merged, snapshot); }
      finally { state.merging = false; refreshControls(); }
    });
  } catch(error) { $('incoming-status').textContent = error.message; }
  finally { state.merging = false; $('incoming-merge').disabled = false; refreshControls(); }
};
$('incoming-use').onclick = async () => {
  const choice = reviewedIncoming;
  if (!choice || choice.sequence !== loadSequence || state.saving || state.loading) return;
  const revision = state.revision, snapshot = {text:text(), base:state.base, view:viewState()};
  $('incoming-use').disabled = true;
  try {
    // Retain a separate recovery copy: normal checkpointing must not overwrite
    // the draft the user explicitly replaced while resolving this conflict.
    const copy = await call('matsugit_recovery_begin', {...recoveryScope(), name:state.name});
    await call('matsugit_recovery_checkpoint', {...recoveryScope(), id:copy.id, generation:0, ...snapshot});
    if (choice.sequence !== loadSequence || revision !== state.revision || JSON.stringify(snapshot.view.tableDraft) !== JSON.stringify(tables.snapshot())) {
      $('incoming-status').textContent = 'The draft changed during backup. Nothing was replaced; review it again.'; return;
    }
    if (choice.requested) await load(choice.requested, {acceptRevision:revision});
    else if (!await reload(true, true, choice.data.etag)) {
      $('incoming-status').textContent = $('notice-text').textContent; return;
    }
    $('incoming-dialog').close();
  } catch(error) { $('incoming-status').textContent = 'Draft retained: could not save a safety copy. '+error.message; }
  finally { $('incoming-use').disabled = false; }
};
$('open').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0]; if (!file) return;
  if (file.size > 2 * 1024 * 1024) return notice('Document exceeds the 2 MiB editor limit.');
  await load({name: file.name, text: await file.text(), writable: false});
  notice('Imported browser copy. Download source to save; relative assets require opening the repository file with matsugit_open.');
};
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if($('table-dialog').open)$('table-apply').click();else save();
  }
});
window.addEventListener('beforeunload', event => { flushRecovery(); if ((dirty() || tables.pending()) && !demo) { event.preventDefault(); event.returnValue = ''; } });
function resize(value) {
  const percent = Math.max(20, Math.min(80, value));
  document.documentElement.style.setProperty(innerWidth <= 700 ? '--source-height' : '--source-size', percent + '%');
  $('divider').setAttribute('aria-valuenow', String(Math.round(percent))); editor.requestMeasure();
  scheduleRecovery();
}
$('divider').onpointerdown = event => { $('divider').setPointerCapture(event.pointerId); };
$('divider').onpointermove = event => {
  if (!$('divider').hasPointerCapture(event.pointerId)) return;
  const bounds = $('workspace').getBoundingClientRect();
  resize(innerWidth <= 700 ? (event.clientY - bounds.top) / bounds.height * 100 : (event.clientX - bounds.left) / bounds.width * 100);
};
$('divider').onkeydown = event => {
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) { event.preventDefault(); resize(Number($('divider').getAttribute('aria-valuenow')) + (['ArrowLeft','ArrowUp'].includes(event.key) ? -5 : 5)); }
};
function dividerOrientation() { $('divider').setAttribute('aria-orientation', innerWidth <= 700 ? 'horizontal' : 'vertical'); }
window.addEventListener('resize', dividerOrientation); dividerOrientation();
document.modelContext?.registerTool({name: 'matsugit_get_source', description: 'Read the current workspace draft, including unsaved edits.',
  inputSchema: {type: 'object', properties: {}}, annotations: {readOnlyHint: true},
  async execute() { return JSON.stringify({name: state.name, text: text(), revision: state.revision, dirty: dirty()}); }});
document.modelContext?.registerTool({name: 'matsugit_replace_source', description: 'Replace the workspace draft only when its revision matches. Does not save or publish.',
  inputSchema: {type: 'object', properties: {text: {type: 'string'}, revision: {type: 'integer'}}, required: ['text','revision']},
  async execute(args) {
    if (demo || state.loading || args.revision !== state.revision) throw Error('Draft changed or is loading; read the current revision first.');
    if (new TextEncoder().encode(args.text).length > 2 * 1024 * 1024) throw Error('Document exceeds 2 MiB.');
    editor.dispatch({changes: {from: 0, to: editor.state.doc.length, insert: args.text}, annotations:isolateHistory.of('full')});
    return JSON.stringify({revision: state.revision, saved: false});
  }});
// Expose only the editor model to the isolated local UI test harness.
window.matsugitWorkspace = {editor, state, load, render, save, reload, flushRecovery, tables};
nativeDocument?.attach({refresh:refreshControls,error:notice,reconcile:() => reload()});
async function boot() {
if (demo) {
  await load(demo);
  for (const id of ['open','save','undo','redo','refresh','auto','theme','insert','recover','setup-check']) $(id).disabled = true;
} else {
  app.addEventListener('toolinput', ({arguments: args}) => {
    if (args?.file && args.file.resourceUri !== state.uri) load(args);
  });
  app.ontoolresult = async result => {
    try {
      const data = hostResultData(result);
      if (data.file && data.file.resourceUri === state.uri) return;
      if (data.session && data.session === state.session) { await reload(); applyOpenView(data); return; }
      if (!data.file && !data.session && !(data.name && (typeof data.source === 'string' || typeof data.text === 'string'))) return;
      await load(data);
    } catch (error) { notice(error.message); status('Could not open document'); }
  };
  app.addEventListener('hostcontextchanged', hostContext);
  try { await app.connect(); hostContext(app.getHostContext()); }
  catch (error) { notice(error.message); status('Host connection unavailable'); }
  setInterval(() => { if ((state.session || state.uri) && !state.delivering) reload(); }, 1000);
}
}
boot().catch(error => { notice(error.message); status('Workspace unavailable'); });
