// The workspace page as the plugin serves it, read back from the runtime embedded
// in bundle/server.mjs. Tests, the demo and screenshot provenance use this
// instead of a second committed copy of the page.
import fs from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';

export function bundledRuntime(server = new URL('./bundle/server.mjs', import.meta.url)) {
  const source = fs.readFileSync(server, 'utf8');
  const match = /new PluginRuntime\("([A-Za-z0-9+/=]+)"\)/.exec(source);
  if (!match) throw Error('No embedded runtime in ' + server);
  return JSON.parse(brotliDecompressSync(Buffer.from(match[1], 'base64')));
}

export const bundledApp = server => bundledRuntime(server).app;

// `node app-html.mjs > app.html` writes the page for inspection.
if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  process.stdout.write(bundledApp());
}
