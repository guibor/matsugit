import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {bundledApp} from '../app-html.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
test('portable, Codex compatibility and workspace release versions agree', () => {
  const manifests = ['plugin.json', '.codex-plugin/plugin.json', '.cursor-plugin/plugin.json', '.claude-plugin/plugin.json', 'codex-plugin/package.json', 'vscode-extension/package.json']
    .map(name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')));
  assert.equal(new Set(manifests.map(manifest => manifest.version)).size, 1);
});
test('built plugin initializes and exposes the app, file handler and versioned file operations', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'matsugit-protocol-'));
  const file = path.join(directory, 'deck.md');
  const launch = path.join(directory, 'removed-launch');
  fs.mkdirSync(launch);
  fs.writeFileSync(file, '# Original\n');
  const client = new Client({name: 'matsugit-test', version: '1.0.0'});
  const publication = path.join(directory, 'publication');
  const transport = new StdioClientTransport({command: process.execPath, args: [path.join(root, 'codex-plugin/bundle/server.mjs')], cwd:launch, stderr: 'pipe',
    env: {...process.env, MATSUGIT_PUBLICATION_STATE: publication,
      MATSUGIT_CONFIG:path.join(directory,'absent.json'), MATSUGIT_THEMES_DIR:path.join(directory,'shared-themes')}});
  let stderr = ''; transport.stderr?.on('data', part => stderr += part);
  client.onerror = error => { stderr += String(error); };
  try {
    await client.connect(transport);
    fs.rmdirSync(launch);
    assert.equal(client.getServerVersion().version,
      JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8')).version);
    const {tools} = await client.listTools();
    const review = args => client.callTool({name:'matsugit_story_review',arguments:args});
    const propose = (ticket,plan) => client.callTool({name:'matsugit_propose_story',arguments:{ticket,plan}});
    const {ticket} = (await review({})).structuredContent;
    const plan = {reason:'Lead with evidence',slides:[{slide:2},{slide:1}]};
    assert.equal((await review({ticket})).structuredContent.plan,null);
    assert.equal((await propose(ticket,plan)).structuredContent.applied,false);
    assert.deepEqual((await review({ticket})).structuredContent.plan,plan);
    assert.equal((await propose(ticket,plan)).isError,true);
    assert.equal((await propose('01234567-89ab-4cde-8fab-0123456789ab',plan)).isError,true);
    const token=(await review({kind:'text'})).structuredContent.ticket;
    const suggestions={reason:'Fewer words',options:[{text:'Try this.'}]};
    const respond = key=>client.callTool({name:'matsugit_propose_text',arguments:{ticket:key,plan:suggestions}});
    assert.equal((await propose(token,plan)).isError,true);
    assert.equal((await review({ticket:token})).isError,true);
    assert.equal((await respond(ticket)).isError,true);
    assert.equal((await respond(token)).structuredContent.applied,false);
    assert.deepEqual((await review({ticket:token,kind:'text'})).structuredContent.plan,suggestions);
    assert.equal((await respond(token)).isError,true);
    assert.equal(fs.readFileSync(file,'utf8'),'# Original\n');
    const doctor = await client.callTool({name:'matsugit_doctor',arguments:{}});
    assert.equal(doctor.structuredContent.workspace_version,client.getServerVersion().version);
    assert.equal(typeof doctor.structuredContent.runtime_host,'string');
    const linkTool = tools.find(tool => tool.name === 'matsugit_links');
    assert.equal(linkTool.annotations.readOnlyHint, true);
    assert.equal(linkTool.annotations.openWorldHint, false);
    fs.mkdirSync(publication);
    const receipt = path.join(publication, createHash('sha256').update(fs.realpathSync(file)).digest('hex') + '.json');
    const recorded = JSON.stringify({version: 1, provider: 'gitlab', project_url: 'https://git.example.invalid/team/docs',
      branch: 'main', source_path: 'matsugit-site/demo/source.md', site_url: 'https://team.example.invalid/docs',
      revision: 'a'.repeat(40), stage: 'pushed'});
    fs.writeFileSync(receipt, recorded);
    const linked = await client.callTool({name: 'matsugit_links', arguments: {path: file}});
    assert.equal(linked.isError, undefined, JSON.stringify(linked));
    assert.equal(linked.structuredContent.links.slides, 'https://team.example.invalid/docs/demo/slides.html');
    assert.equal(fs.readFileSync(receipt, 'utf8'), recorded);
    const handler = tools.find(tool => tool.name === 'matsugit_file');
    assert.deepEqual(handler._meta['openai/ui'].entrypoints[0].extensions, ['.md', '.markdown', '.qmd', '.org']);
    assert.deepEqual(tools.find(tool => tool.name === 'matsugit_save')._meta.ui.visibility, ['app']);
    assert.deepEqual(tools.find(tool => tool.name === 'matsugit_preview_cancel')._meta.ui.visibility, ['app']);
    const localExport = tools.find(tool => tool.name === 'matsugit_export_save');
    assert.deepEqual(localExport._meta.ui.visibility, ['app']);
    assert.deepEqual(localExport.annotations, {readOnlyHint:false, destructiveHint:false, openWorldHint:false});
    const app = await client.readResource({uri: 'ui://matsugit/workspace-v1'});
    assert.match(app.contents[0].text, /Markdown/);
    assert.equal(app.contents[0].text, bundledApp());
    assert.match(app.contents[0].text, /<title>matsugit<\/title>/);
    assert.equal(app.contents[0].mimeType, 'text/html;profile=mcp-app');
    const opened = await client.callTool({name: 'matsugit_open', arguments: {path: file, layout: 'split', format: 'slides', editor: 'visual'}});
    assert.equal(opened.isError, undefined, JSON.stringify(opened));
    assert.equal(opened._meta.source, '# Original\n');
    assert.equal(opened.structuredContent.text, undefined);
    assert.equal(opened.structuredContent.format, 'slides');
    assert.equal(opened.structuredContent.layout, 'split');
    assert.equal(opened.structuredContent.editor, 'visual');
    const reconnect = tools.find(tool => tool.name === 'matsugit_reconnect');
    assert.deepEqual(reconnect._meta.ui.visibility, ['app']);
    assert.equal(reconnect._meta.ui.resourceUri, undefined);
    assert.equal(reconnect.annotations.readOnlyHint, true);
    const rebound = await client.callTool({name:'matsugit_reconnect', arguments:{path:file}});
    assert.equal(rebound.structuredContent.session, opened.structuredContent.session);
    assert.equal(rebound.structuredContent.text, undefined);
    assert.equal(rebound.structuredContent.path, fs.realpathSync(file));
    const story = await client.callTool({name:'matsugit_workspace',arguments:{layout:'story'}});
    assert.equal(story.isError,undefined,JSON.stringify(story));
    assert.equal(story.structuredContent.layout,'story');
    const {session, etag} = opened.structuredContent;
    const merge = await client.callTool({name:'matsugit_merge', arguments:{base:'A\n\nB\n', local:'Mine\n\nB\n', incoming:'A\n\nFile\n'}});
    assert.equal(merge.isError, undefined, JSON.stringify(merge));
    assert.equal(merge.structuredContent.merge.conflicts, 0);
    assert.equal(merge.structuredContent.merge.segments.map(s=>s.text).join(''), 'Mine\n\nFile\n');
    assert.deepEqual(tools.find(tool=>tool.name==='matsugit_merge')._meta.ui.visibility,['app']);
    assert.equal(fs.readFileSync(file,'utf8'), '# Original\n');
    fs.mkdirSync(path.join(directory, 'themes', 'alpha'), {recursive: true});
    fs.mkdirSync(path.join(directory, 'themes', 'beta'), {recursive: true});
    for (const name of ['alpha', 'beta']) fs.writeFileSync(path.join(directory, 'themes', name, 'theme.json'), '{"extends":"default"}');
    fs.writeFileSync(path.join(directory, 'matsugit.json'), JSON.stringify({theme: 'alpha', themes_dir: 'themes'}));
    const catalog = await client.callTool({name: 'matsugit_themes', arguments: {session}});
    assert.equal(catalog.isError, undefined, JSON.stringify(catalog));
    assert.equal(catalog.structuredContent.default, 'alpha');
    assert.deepEqual(catalog.structuredContent.themes, ['alpha', 'beta', 'default']);
    assert.equal(catalog.structuredContent.details.alpha.origin, 'project');
    assert.equal((await client.callTool({name: 'matsugit_themes', arguments: {session: 'expired'}})).isError, true);
    assert.deepEqual(tools.find(tool => tool.name === 'matsugit_themes')._meta.ui.visibility, ['app']);
    assert.equal(tools.find(tool => tool.name === 'matsugit_themes').annotations.readOnlyHint, true);
    const copied = await client.callTool({name:'matsugit_path',arguments:{session}});
    assert.equal(copied.structuredContent.path,fs.realpathSync(file));
    const hostThemes = await client.callTool({name: 'matsugit_themes', arguments: {}, _meta: {'openai/resource': {path: file}}});
    assert.deepEqual(hostThemes.structuredContent, catalog.structuredContent);
    assert.equal((await client.callTool({name:'matsugit_path',arguments:{}})).structuredContent.path,null);
    assert.equal((await client.callTool({name:'matsugit_path',arguments:{session:'not-opened'}})).isError,true);
    for (const name of ['matsugit_path','matsugit_table'])
      assert.deepEqual(tools.find(tool=>tool.name===name)._meta.ui.visibility,['app']);
    const saved = await client.callTool({name: 'matsugit_save', arguments: {session, etag, text: '# Saved\n'}});
    assert.equal(saved.structuredContent.outcome, 'saved');
    const stale = await client.callTool({name: 'matsugit_save', arguments: {session, etag, text: '# Stale\n'}});
    assert.equal(stale.structuredContent.outcome, 'conflict');
    assert.equal(fs.readFileSync(file, 'utf8'), '# Saved\n');
    const invalid = await client.callTool({name: 'matsugit_open', arguments: {path: '../bad.md'}});
    assert.equal(invalid.isError, true);
  } catch (error) {
    throw new Error(`${error.message}\n${stderr}`, {cause: error});
  } finally {
    await client.close(); fs.rmSync(directory, {recursive: true, force: true});
  }
  assert.doesNotMatch(stderr, /SyntaxError|ERR_MODULE/);
});
