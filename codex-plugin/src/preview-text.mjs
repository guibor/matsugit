import {parser} from '@lezer/markdown';
import {structure} from './structure.mjs';

// The preview is a sandbox, not an editor. It can identify visible words but
// may never send a range or replacement to write into a document.
function plainLine(value) {
  if (!value || value.length > 1200 || value !== value.trim() ||
      /[\r\n|{}<>\x00-\x1f\\]/.test(value) || /^(:{3}|[+*#-]\s|---|===)/.test(value)) return false;
  const node = parser.parse(value).topNode.firstChild;
  return node?.name === 'Paragraph' && !node.nextSibling && !node.firstChild;
}

export function previewTextRange(source, label) {
  if (typeof label !== 'string' || !plainLine(label)) return;
  const from = source.indexOf(label), to = from + label.length;
  if (from < 0 || source.indexOf(label, from+1) >= 0) return;
  const start = source.lastIndexOf('\n', from-1)+1;
  if (!/^ {0,3}(?:(?:[-+*]|\d+[.)]|###)\s+)?$/.test(source.slice(start,from)) ||
      !/^[ \t]*(?:\r?\n|$)/.test(source.slice(to))) return;
  const parsed = structure(source);
  if (parsed.literals.some(r => from >= r.from && from < r.to) ||
      [...parsed.blocks,...parsed.unfinished].some(b => from > b.from && from < b.to &&
        !['columns','column','rows','row','claim','takeaway','comparison','decision','timeline','metrics'].includes(b.role))) return;
  return {from,to,label};
}

export function previewTextChange(range, value) {
  const insert = value.trim();
  if (!plainLine(insert)) throw Error('Use the editor for formatting or multiple lines.');
  if (insert === range.label) return null;
  return {from:range.from,to:range.to,insert};
}

// An echo is temporary. It is neither a rendered revision nor a patch base.
// Repeated typing can update one line until the renderer catches up.
export function textEcho(update, previous) {
  if (!update.transactions.every(tr => tr.isUserEvent('input') || tr.isUserEvent('delete'))) return;
  const before=update.startState.doc, after=update.state.doc;
  if (previous && previous.doc!==before) return;
  let change, count=0;
  update.changes.iterChangedRanges((from,to,start,end)=>{change={from,to,start,end};count++;});
  if (count!==1) return;
  const {from,to,start,end}=change;
  const old=before.lineAt(from), line=after.lineAt(start);
  if (old.from!==line.from || to>old.to || end>line.to || line.length>1200 ||
      (previous && previous.line!==old.from)) return;
  const prefix=/^ {0,3}(?:(?:[-+*]|\d+[.)])\s+)?/.exec(old.text)[0];
  if (!line.text.startsWith(prefix) || from<old.from+prefix.length) return;
  const original=previous?.original ?? old.text.slice(prefix.length).trimEnd();
  const value=line.text.slice(prefix.length).trimEnd();
  if (!plainLine(value) || (!previous && !previewTextRange(before.toString(),original))) return;
  return {doc:after,line:line.from,original,value};
}
