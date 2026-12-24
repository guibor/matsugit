import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {OpenAIExtensions} from '@openai/mcp-extensions/server';
import {getResourcePath, OpenAIFileEntrypointInputSchema} from '@openai/mcp-extensions';
import {z} from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {version} from '../package.json';
// The guided sample deck: one source, shared with `matsugit template tour`.
import tourDeck from '../../matsugit/templates/tour.md';
import {WorkspaceStore, MAX_SOURCE, checkedPath, checkedText, readSource, readDocument, saveDocument} from './store.mjs';
import {checkDeck, checkSummary} from './check.mjs';
import {PluginRuntime} from './runtime.mjs';
import {RecoveryStore} from './recovery.mjs';
import {WorkspaceActions} from './actions.mjs';
import {TableTools} from './tables.mjs';
import {MergeService} from './merge-service.mjs';
import {clientOf, wantsBrowser, openInBrowser, browserResult} from './browser-launch.mjs';
import {AgentEdits, MAX_SLIDE} from './agent-edits.mjs';
import {SetupDiagnostics} from './diagnostics.mjs';
import {Checkpoints} from './checkpoints.mjs';

const uri = 'ui://matsugit/workspace-v1';
const runtime = new PluginRuntime(__MATSUGIT_RUNTIME__);
const store = new WorkspaceStore(() => runtime.root());
const recovery = new RecoveryStore();
const checkpoints = new Checkpoints(() => runtime.root());
async function savedWithHistory(file, text, etag, options, reason = 'saved') {
  const before = readDocument(file);
  if (before.etag !== etag) return {outcome:'conflict', etag:before.etag};
  await checkpoints.run('record', file, {text:before.text, reason:'before-save'});
  const saved = saveDocument(file,text,etag,options);
  if (saved.outcome === 'saved') {
    if (reason === 'agent-edit') store.recordAgentWrite(file,etag,saved.etag);
    try { await checkpoints.run('record', file, {text,reason}); }
    catch (error) { saved.historyWarning = 'File saved, but history could not record this version: ' + error.message; }
  }
  return saved;
}
const agentEdits = new AgentEdits({save:(file,text,etag) => savedWithHistory(file,text,etag,undefined,'agent-edit')});
const diagnostics = new SetupDiagnostics(() => runtime.root());
const actions = new WorkspaceActions(runtime, store, undefined,
  (owner,destination) => checkpoints.run('relocate',owner,{destination}));
const tables = new TableTools(runtime);
const merges = new MergeService(() => path.join(runtime.root(), 'codex-plugin/merge-worker.cjs'));
const recoveryOwner = (args, context) => args.session || args.resourceUri
  ? store.recoveryOwner(args.session, getResourcePath(context.mcpReq?._meta)) : null;
const historyOwner = (args, context) => recoveryOwner(args,context) || (args.resourceUri ? 'resource:' + args.resourceUri : null);
const scope = {session: z.string().optional(), resourceUri: z.string().max(4096).optional()};
const readOnly = {readOnlyHint: true, destructiveHint: false, openWorldHint: false};
const audience=z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const viewOptions = {layout: z.enum(['source', 'render', 'split', 'story']).optional(), format: z.enum(['document', 'slides']).optional(), editor: z.enum(['raw', 'visual']).optional(), autosave: z.boolean().optional()};
const appOnly = {_meta: {ui: {visibility: ['app']}}};
const result = (data, meta) => ({content: [{type: 'text', text: JSON.stringify(data)}], structuredContent: data, ...(meta ? {_meta: meta} : {})});
// App-only tools need ordinary MCP payloads too: not every host forwards _meta.
const appResult = (data, meta) => result({...data, ...meta});
const guard = fn => async (...args) => {
  try { return await fn(...args); }
  catch (error) { return {isError: true, content: [{type: 'text', text: error.message}]}; }
};
serveStdio(() => {
  const server = new McpServer({name: 'matsugit', version});
  const proposals = new Map();
  function slot(ticket,kind) {
    const item = proposals.get(ticket);
    if (!item || item.kind!==kind || Date.now() >= item.expires) throw Error('This review expired or has a different scope. Start a new one.');
    return item;
  }
  server.registerTool('matsugit_story_review', {description:'Start or check a temporary story or text proposal. No document access or writes.', ...appOnly,
    inputSchema:z.object({ticket:z.string().uuid().optional(),kind:z.enum(['story','text']).optional()})}, guard(async ({ticket,kind='story'}) => {
    if (ticket) return result({plan:slot(ticket,kind).plan});
    for (const [id, item] of proposals) if (item.expires <= Date.now()) proposals.delete(id);
    if (proposals.size >= 32) proposals.delete(proposals.keys().next().value);
    const id = randomUUID();
    proposals.set(id, {kind,expires:Date.now()+30*60*1000, plan:null});
    return result({ticket:id});
  }));
  server.registerTool('matsugit_propose_story', {title:'Propose a revised story outline',
    description:'Return a proposal to the open Story review that supplied the ticket. Only the author can apply it. No document access, file writes or publication.',
    inputSchema:z.object({ticket:z.string().uuid(), plan:z.object({reason:z.string().min(1).max(2400),
      slides:z.array(z.object({slide:z.number().int().min(1).max(200),title:z.string().min(1).max(240).optional()})).min(1).max(200)})}),
    annotations:{destructiveHint:false,openWorldHint:false}}, guard(async ({ticket,plan}) => {
    const item = slot(ticket,'story');
    if (item.plan) throw Error('A proposal already exists for this request.');
    item.plan = plan;
    return result({received:true,applied:false});
  }));
  server.registerTool('matsugit_propose_text',{title:'Suggest changes to selected text',
    description:'Return one to three alternatives to the open text review that supplied the ticket. Only the author can apply one. No access to files or publication.',
    inputSchema:z.object({ticket:z.string().uuid(),plan:z.object({reason:z.string().min(1).max(1600),
      options:z.array(z.object({text:z.string().min(1).max(1800)})).max(3)})}),
    annotations:{destructiveHint:false,openWorldHint:false}},guard(async ({ticket,plan})=>{
    const item=slot(ticket,'text');
    if (item.plan) throw Error('A proposal already exists for this request.');
    item.plan=plan;
    return result({received:true,applied:false});
  }));
  server.registerTool('matsugit_doctor', {title:'Check matsugit setup',
    description:'Check local preview and editor prerequisites, with versions and concrete next steps. Read-only: no installs, network requests, login, document reads or settings changes.',
    inputSchema:z.object({}), annotations:readOnly}, guard(async () => result({...await diagnostics.run(),
      workspace_version:version, runtime_host:os.hostname(), runtime_platform:process.platform})));
  server.registerTool('matsugit_read_slide', {title:'Read a slide for a scoped edit',
    description:'Read one saved slide and obtain a short-lived edit snapshot. Use before matsugit_edit_slide. Slide numbers match Story, not continuation pages. Optional etag checks a previous workspace snapshot. Reads only the selected document; does not open a viewer or publish. Unsaved panel typing is not included.',
    inputSchema:z.object({path:z.string(), slide:z.number().int().positive(), etag:z.string().optional()}), annotations:readOnly},
    guard(async ({path:file,slide,etag}) => result(agentEdits.read(file,slide,etag))));
  server.registerTool('matsugit_edit_slide', {title:'Edit a slide with a version check',
    description:'Apply exact non-overlapping text replacements inside the slide returned by matsugit_read_slide. Requires that saved document revision to be unchanged. Each old passage must match once. Preserves all text outside the slide, rejects structural boundary changes. preview_only returns the proposed slide without writing. For a user-requested edit only; never publishes. Unsaved workspace edits still use the workspace conflict review.',
    inputSchema:z.object({edit_id:z.string().uuid(), edits:z.array(z.object({old:z.string().min(1).max(MAX_SLIDE), new:z.string().max(MAX_SLIDE)})).min(1).max(32), preview_only:z.boolean().optional()}),
    annotations:{readOnlyHint:false, destructiveHint:true, openWorldHint:false}},
    guard(async ({edit_id,edits,preview_only}) => result(await agentEdits.edit(edit_id,edits,preview_only))));
  server.registerTool('matsugit_merge', {description:'Compute a local three-way merge of workspace text. Never saves, publishes or executes document content.', ...appOnly,
    inputSchema:z.object({base:z.string().max(MAX_SOURCE), local:z.string().max(MAX_SOURCE), incoming:z.string().max(MAX_SOURCE)}), annotations:readOnly},
    guard(async args => appResult({computed:true}, {merge:await merges.plan(args)})));
  new OpenAIExtensions(server);
  server.registerTool('matsugit_table', {description:'Convert or validate a selected table locally. Does not save or publish.', ...appOnly,
    inputSchema:z.object({operation:z.enum(['open','check','serialize']), source:z.string().max(1024*1024),
      html:z.string().max(1024*1024).optional(), format:z.enum(['markdown','org']).optional()}), annotations:readOnly},
    guard(async args => appResult({converted:true}, await tables.run(args))));
  server.registerTool('matsugit_action', {description:'Explicit workspace export, target preview or confirmed publication. Publishing commits/pushes and may trigger existing CI.', ...appOnly,
    inputSchema:z.object({action:z.enum(['options','export','export-view','plan','publish','repositories','connect-repository','sync-plan','sync','exchange-plan','exchange','copy-plan','copy-apply','publication-status','share-status','document-update','check-live-files']), session:z.string().optional(), check:z.boolean().optional(),
      assets:z.array(z.string().max(4096)).max(100).optional(), message:z.string().min(1).max(500).optional(),
      provider:z.enum(['github','gitlab']).optional(), host:z.string().max(253).optional(), repository:z.string().max(512).optional(), page:z.number().int().min(1).max(1000).optional(),
      text:z.string().max(MAX_SOURCE).optional(), name:z.string().max(512).optional(), theme:z.string().max(80).optional(),
      target:z.string().max(80).optional(), build:z.enum(['ci','local']).optional(), format:z.enum(['html','zip','pptx','pdf']).optional(),
      view:z.enum(['document','slides']).optional(), audience:audience.optional(),
      sync_folder:z.boolean().optional(), replace:z.boolean().optional(), plan:z.string().optional(), deploy:z.boolean().optional(), move_source:z.boolean().optional()}),
    annotations:{readOnlyHint:false, destructiveHint:true, openWorldHint:true}},
    guard(async (args,context) => result(actions.start(args,getResourcePath(context.mcpReq?._meta)))));
  server.registerTool('matsugit_action_status', {description:'Read progress for this workspace operation.', ...appOnly,
    inputSchema:z.object({job:z.string(),session:z.string().optional()}),annotations:readOnly},
    guard(async ({job,session},context) => result(actions.status(job,session,getResourcePath(context.mcpReq?._meta)))));
  server.registerTool('matsugit_export_chunk', {description:'Download a bounded chunk of this workspace export.', ...appOnly,
    inputSchema:z.object({job:z.string(),session:z.string().optional(),offset:z.number().int().nonnegative()}),annotations:readOnly},
    guard(async ({job,session,offset},context) => {const {chunk,...data}=actions.chunk(job,offset,session,getResourcePath(context.mcpReq?._meta)); return appResult(data,{chunk});}));
  server.registerTool('matsugit_export_save', {description:'On explicit Save to Downloads, save this workspace\'s already-prepared export in the plugin machine\'s Downloads folder. Returns the real path and machine. Never overwrites existing files, uploads or publishes.', ...appOnly,
    inputSchema:z.object({job:z.string(),session:z.string().optional()}),
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
    guard(async ({job,session},context) => result(actions.saveExport(job,session,getResourcePath(context.mcpReq?._meta)))));
  server.registerResource('workspace', uri, {mimeType: 'text/html;profile=mcp-app'}, async () => ({contents: [{
    uri, mimeType: 'text/html;profile=mcp-app', text: runtime.app,
    _meta: {'openai/ui': {preferredDisplayMode: 'fullscreen', availableDisplayModes: ['fullscreen']},
      ui: {csp: {frameDomains: ['blob:'], resourceDomains: ['data:', 'blob:'], baseUriDomains: ['https://matsugit.invalid']}}},
  }]}));
  // Opened without a file (for example from the app launcher): show the guided
  // sample rather than an empty template, so the first look already does something.
  server.registerTool('matsugit_workspace', {title: 'matsugit', description: 'Open a scratch matsugit workspace showing the guided sample deck, with document and slide previews. Nothing is saved to a file. Does not publish. To give the user a sample they can keep, use matsugit_tour.',
    inputSchema: z.object(viewOptions), annotations: readOnly,
    _meta: {ui: {resourceUri: uri}, 'openai/ui': {entrypoints: [{type: 'global'}]}}},
    guard(async (options, context) => wantsBrowser(clientOf(server, context))
      ? result(browserResult(await openInBrowser(null, {view: options}), 'matsugit-tour.md'))
      : result({layout: 'split', format: 'slides', editor: 'visual', ...options, name: 'matsugit-tour.md', text: tourDeck, writable: false})));
  server.registerTool('matsugit_tour', {title: 'Show me how matsugit works',
    description: 'First-time users: create a short guided sample deck (matsugit-tour.md) in the given folder and open it beside the chat. The slides themselves explain what to try: edit a title and watch the slide, Add a layout, ask the agent for changes, Story, Check, Present, Share. Use when someone is new to matsugit, asks how it works or wants to try it without notes. An existing matsugit-tour.md there is opened as it is, never overwritten. Writes only that one file; never publishes.',
    inputSchema: z.object({directory: z.string().describe('Absolute path of the folder to put the sample in, usually the open project'), ...viewOptions}),
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false}, _meta: {ui: {resourceUri: uri}}},
    guard(async ({directory, ...options}, context) => {
      const file = store.tour(directory, tourDeck);
      if (wantsBrowser(clientOf(server, context))) return result({...browserResult(await openInBrowser(file, {view: options}), 'matsugit-tour.md'), tour: true});
      const data = store.open(file);
      const {text, ...summary} = data;
      return result({layout: 'split', format: 'slides', editor: 'visual', ...summary, ...options, tour: true}, {source: text});
    }));
  server.registerTool('matsugit_file', {title: 'Edit with matsugit', description: 'Open the host-selected Markdown or Org file in matsugit. Source writes are version-checked by the host.',
    inputSchema: OpenAIFileEntrypointInputSchema, annotations: readOnly,
    _meta: {ui: {resourceUri: uri, visibility: ['app']}, 'openai/ui': {entrypoints: [{type: 'file', extensions: ['.md', '.markdown', '.qmd', '.org']}]}}},
    async ({file}) => result({file}));
  server.registerTool('matsugit_open', {title: 'Open document in matsugit',
    description: 'Open a user-requested existing Markdown/Org file for editing and document/slides preview. Reads only the specified file. Never publishes.',
    inputSchema: z.object({path: z.string(), ...viewOptions}), annotations: readOnly, _meta: {ui: {resourceUri: uri}}},
    guard(async ({path: file, ...options}, context) => {
      const data = store.open(file); const {text, ...summary} = data;
      if (wantsBrowser(clientOf(server, context))) return result(browserResult(await openInBrowser(data.path, {view: options}), data.name));
      return result({...summary, ...options}, {source: text});
    }));
  server.registerTool('matsugit_browser', {title: 'Open matsugit in the browser',
    description: 'Open the matsugit workspace (the same editor with document and slide previews, Story, Check, Add, Share) in the user\'s default browser, for when this chat cannot show the matsugit panel or the user asks for a browser tab. Give an existing Markdown/Org file, or nothing for the sample deck. Private to this computer; stops five minutes after the tab closes. Returns the address to tell the user. Never publishes.',
    inputSchema: z.object({path: z.string().optional(), etag: z.string().optional(), ...viewOptions}),
    _meta: {ui: {visibility: ['app', 'model']}}, annotations: {readOnlyHint: true, destructiveHint: false, openWorldHint: false}},
    guard(async ({path: file, etag, ...options}) => {
      const data = file ? store.open(file) : null;
      if (etag !== undefined && (!data || data.etag !== etag))
        throw Error('The file changed before opening the browser. Accept or review its latest changes first; your draft is unchanged.');
      return result({...browserResult(await openInBrowser(data ? data.path : null, {view: options}), data ? data.name : 'matsugit-tour.md'), runtime_host:os.hostname()});
    }));
  server.registerTool('matsugit_reconnect', {description:'Reconnect an existing panel to the same local document after a plugin restart. Read-only; does not open a second panel, save or publish.', ...appOnly,
    inputSchema:z.object({path:z.string()}), annotations:readOnly},
    guard(async ({path:file}) => { const {text, ...data} = store.open(file); return result(data); }));
  server.registerTool('matsugit_check', {title: 'Check slides',
    description: 'Check a Markdown/Org deck for slide-structure problems and report each in plain language with its slide and line. Use after editing a deck and whenever a user asks what is wrong or why a slide looks off. Read-only: no rendering, saving or publishing. Structure only; a visual look at the slides is still needed.',
    inputSchema: z.object({path: z.string().optional(), text: z.string().max(MAX_SOURCE).optional(), format: z.enum(['markdown', 'org']).optional()}),
    annotations: readOnly},
    guard(async ({path: file, text, format}) => {
      if ((file === undefined) === (text === undefined)) throw Error('Give either the path of a document or its text.');
      const target = file === undefined ? null : checkedPath(file);
      const source = target ? readSource(target) : checkedText(text);
      // Offsets and edit operations are for the editor; agents get the words.
      const findings = checkDeck(source, target ? target.toLowerCase().endsWith('.org') : format === 'org')
        .map(({from, fix, ...finding}) => ({...finding, ...(fix ? {suggestedFix: fix.label} : {})}));
      return result({...checkSummary(findings), findings});
    }));
  server.registerTool('matsugit_links', {title: 'Where is this deck shared',
    description: 'For a Markdown/Org deck shared from this computer with matsugit, return the links to its slides and reading document on the project site and to its source on GitLab/GitHub, plus the last known site build state. Use when the user asks where a deck is published or wants to open it. Read-only and local: no network, no login; the state is as of the last check.',
    inputSchema: z.object({path: z.string()}), annotations: readOnly},
    guard(async ({path: file}) => {
      const receipt = await store.links(file);
      const {links = {}} = receipt;
      return result({shared: receipt.stage !== 'local', links,
        state: ({published: 'live', building: 'building', failed: 'build failed', pushed: 'sent, site state unknown', local: 'not shared from this computer'})[receipt.stage] || receipt.stage,
        checked_at: receipt.checked_at || null, pushed_at: receipt.pushed_at || null});
    }));
  server.registerTool('matsugit_read', {description: 'Refresh the document already opened in this workspace.', ...appOnly,
    inputSchema: z.object({session: z.string()}), annotations: readOnly},
    guard(async ({session}) => { const {text, ...data} = store.source(session); return appResult(data, {source: text}); }));
  server.registerTool('matsugit_path', {description:'Read the real local path of the already-open document, if supplied by the host.', ...appOnly,
    inputSchema:z.object({session:z.string().optional()}),annotations:readOnly},
    guard(async ({session},context)=>result({path:store.owner(session,getResourcePath(context.mcpReq?._meta))})));
  server.registerTool('matsugit_themes', {description:'List installed theme names and the opened document\'s default. No render, file writes or publication.', ...appOnly,
    inputSchema:z.object({session:z.string().optional()}),annotations:readOnly},
    guard(async ({session},context)=>result(await store.themes(session,getResourcePath(context.mcpReq?._meta)))));
  server.registerTool('matsugit_save', {description: 'Save explicit workspace edits only if the opened file still matches the expected version. Never force overwrites.', ...appOnly,
    inputSchema: z.object({session: z.string(), text: z.string().max(MAX_SOURCE), etag: z.string().min(1), recreate: z.boolean().optional()}),
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false}},
    guard(async ({session, text, etag, recreate}) => {
      // Recreating a missing source uses the existing reviewed recovery path.
      if (recreate) {
        await checkpoints.run('record', store.recoveryOwner(session), {text,reason:'before-save'});
        return result(store.save(session,text,etag,{recreate}));
      }
      return result(await savedWithHistory(store.owner(session),text,etag,{}));
    }));
  server.registerTool('matsugit_history_record', {description:'Keep a bounded private source checkpoint for this document. Never writes the source, copies attachments or publishes.', ...appOnly,
    inputSchema:z.object({...scope, text:z.string().max(MAX_SOURCE), reason:z.enum(['opened','before-save','saved','external','before-restore','draft'])}),
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
    guard(async (args,context) => result(await checkpoints.run('record',historyOwner(args,context),{text:args.text,reason:args.reason}))));
  server.registerTool('matsugit_history_list', {description:'List private source checkpoints for this document only. No network or source writes.', ...appOnly,
    inputSchema:z.object(scope), annotations:readOnly},
    guard(async (args,context) => {
      const owner = historyOwner(args,context), data = await checkpoints.run('list',owner);
      try { const git = await checkpoints.run('git-list',owner); data.items.push(...git.items); data.git = git.git; }
      catch { data.gitUnavailable = true; }
      data.items.sort((a,b) => b.created-a.created);
      return result(data);
    }));
  server.registerTool('matsugit_history_read', {description:'Read a selected source checkpoint for comparison or draft restore. Does not save or publish. Images and themes are not restored.', ...appOnly,
    inputSchema:z.object({...scope,id:z.string().regex(/^(?:[0-9]{1,18}|git:[a-f0-9]{40,64})$/)}), annotations:readOnly},
    guard(async (args,context) => result(await checkpoints.run(args.id.startsWith('git:') ? 'git-read' : 'read',historyOwner(args,context),{id:args.id}))));
  server.registerTool('matsugit_recovery_begin', {description: 'Prepare a private recovery copy for this viewer; does not save the document.', ...appOnly,
    inputSchema: z.object({...scope, name: z.string().max(512), workspaceView:z.boolean().optional()}), annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false}},
    guard(async (args, context) => {
      const data = recovery.begin({...args, owner: recoveryOwner(args, context)});
      return appResult({id: data.id}, {candidate: data.candidate});
    }));
  server.registerTool('matsugit_recovery_checkpoint', {description: 'Checkpoint workspace text and view settings in private local recovery storage. Never writes the original file or publishes.', ...appOnly,
    inputSchema: z.object({...scope, id: z.string(), generation: z.number().int().nonnegative(),
      text: z.string().max(MAX_SOURCE), base: z.string().max(MAX_SOURCE), view: z.record(z.string(), z.unknown())}),
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false}},
    guard(async (args, context) => result(recovery.checkpoint(args.id, args.generation, args, recoveryOwner(args, context)))));
  server.registerTool('matsugit_recovery_list', {description: 'List local recovery copies in the workspace recovery picker.', ...appOnly,
    inputSchema: z.object(scope), annotations: readOnly},
    guard(async (args, context) => {
      const owner = recoveryOwner(args, context);
      return appResult({}, recovery.list(owner || (args.resourceUri ? 'resource:' + args.resourceUri : undefined)));
    }));
  server.registerTool('matsugit_recovery_restore', {description: 'Read the recovery copy explicitly selected in the picker. Does not save or overwrite the source.', ...appOnly,
    inputSchema: z.object({...scope, id: z.string()}), annotations: readOnly},
    guard(async (args, context) => {
      const record = recovery.read(args.id), owner = recoveryOwner(args, context);
      if ((owner && owner !== record.owner) || (!owner && args.resourceUri && record.identity !== 'resource:' + args.resourceUri)) throw Error('Recovery copy belongs to another document.');
      let data = {name: record.name, text: '', writable: false};
      if (record.owner && !args.resourceUri) {
        try {
          if (checkedPath(record.owner) !== record.owner) throw Error('Path changed');
          data = store.open(record.owner);
        } catch { data.missingSource = true; }
      }
      return appResult({}, {workspace: data, recovery: record});
    }));
  server.registerTool('matsugit_recovery_forget', {description: 'Delete only the recovery copy explicitly confirmed in the picker, never its source document.', ...appOnly,
    inputSchema: z.object({...scope, id: z.string(), token: z.string()}),
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false}},
    guard(async (args, context) => {
      const record = recovery.read(args.id), owner = recoveryOwner(args, context);
      if ((owner && owner !== record.owner) || (!owner && args.resourceUri && record.identity !== 'resource:' + args.resourceUri)) throw Error('Recovery copy belongs to another document.');
      return result(recovery.forget(args.id, args.token));
    }));
  server.registerTool('matsugit_preview', {description: 'Render an unsaved snapshot locally with the existing matsugit engine. Creates temporary output only; does not save or publish.', ...appOnly,
    inputSchema: z.object({text: z.string().max(MAX_SOURCE), name: z.string().optional(), theme: z.string().optional(), session: z.string().optional(),
      format: z.enum(['document', 'slides']).optional(), base: z.string().optional(), reopen:z.boolean().optional(), audience:audience.optional(),
      wait:z.boolean().optional()}), annotations: readOnly},
    guard(async (args, context) => {
      const path = getResourcePath(context.mcpReq?._meta);
      const initial = store.start(args, path);
      return result(args.wait ? await store.ready(initial.job, args.session, path) : initial);
    }));
  server.registerTool('matsugit_preview_status', {description: 'Read render progress and completed preview for the opened document.', ...appOnly,
    inputSchema: z.object({job: z.string(), session: z.string().optional(), wait:z.boolean().optional()}), annotations: readOnly},
    guard(async ({job, session, wait}, context) => {
      const path = getResourcePath(context.mcpReq?._meta);
      return result(wait ? await store.ready(job, session, path) : store.status(job, session, path));
    }));
  server.registerTool('matsugit_preview_cancel', {description: 'Cancel only this workspace preview job. Does not change or save the source.', ...appOnly,
    inputSchema: z.object({job: z.string(), session: z.string().optional()}),
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false}},
    guard(async ({job, session}, context) => result(store.cancel(job, session, getResourcePath(context.mcpReq?._meta)))));
  server.registerTool('matsugit_preview_chunk', {description: 'Read a bounded part of a completed preview, only for this document.', ...appOnly,
    inputSchema: z.object({job: z.string(), format: z.enum(['document', 'slides']), offset: z.number().int().nonnegative(), session: z.string().optional()}), annotations: readOnly},
    guard(async ({job, format, offset, session}, context) => {
      const {chunk, ...data} = store.chunk(job, format, offset, session, getResourcePath(context.mcpReq?._meta));
      return appResult(data, {chunk});
    }));
  return server;
}, {onerror: error => console.error(error)});
process.once('SIGTERM', () => { store.close(); process.exit(0); });
process.once('SIGINT', () => { store.close(); process.exit(0); });
process.once('exit', () => { merges.close(); tables.close(); const idle = actions.close(); store.close(); if (idle) runtime.close(); });
