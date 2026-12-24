import {parser} from '@lezer/markdown';
import {structure} from './structure.mjs';
import {headingText} from './prose-edit.mjs';

// The preview is a sandbox, not an editor. It can identify visible words but
// may never send a range or replacement to write into a document.
function plainLine(value) {
  if (!value || value.length > 1200 || value !== value.trim() ||
      /[\r\n|{}<>\x00-\x1f\\]/.test(value) || /^(:{3}|[+*#-]\s|---|===)/.test(value)) return false;
  const node = parser.parse(value).topNode.firstChild;
  return node?.name === 'Paragraph' && !node.nextSibling && !node.firstChild;
}

function safeLocation(source,from) {
  const parsed = structure(source);
  return !parsed.literals.some(r => from >= r.from && from < r.to) &&
      ![...parsed.blocks,...parsed.unfinished].some(b => from > b.from && from < b.to &&
        !['columns','column','rows','row','claim','takeaway','comparison','decision','timeline','metrics'].includes(b.role));
}

// Build this from the renderer HTML in the parent, never from postMessage
// coordinates. A slot identifies a source unit, not permission to edit it.
export function previewOrigins(parsed) {
  const bySlot = new Map(), byLine = new Map();
  for (const el of parsed.querySelectorAll('[data-ff-origin],[data-ff-heading]')) {
    if (el.matches('section') && el.querySelector(':scope > [data-ff-heading]')) continue;
    const value=el.dataset.ffOrigin || el.dataset.ffHeading;
    const slot=el.dataset.ffPreview || 'ffh-'+value;
    if (!/^[1-9]\d*:\d+$/.test(value) || !/^ff[ph]-\d+(?::0)?$/.test(slot)) continue;
    const [row,column]=value.split(':').map(Number);
    if (bySlot.has(slot)) { bySlot.set(slot,null); continue; }
    bySlot.set(slot,{row,column});
    if (!column) {
      if (!byLine.has(row)) byLine.set(row,[]);
      byLine.get(row).push(slot);
    }
  }
  return {bySlot,byLine};
}

export function mappedRange(doc, origin, label) {
  if (!origin || typeof label!=='string' || !plainLine(label)) return;
  const {row,column}=origin;
  if (!Number.isSafeInteger(row) || row<1 || row>doc.lines || !Number.isSafeInteger(column) || column<0) return;
  const line=doc.line(row), source=doc.toString();
  if (!safeLocation(source,line.from)) return;
  let from=line.from, to=line.to, role='Text';
  if (column) {
    if (!/^ {0,3}\|.*\|\s*$/.test(line.text) || /\\\||`/.test(line.text)) return;
    const pipes=[...line.text.matchAll(/\|/g)];
    if (!pipes[column]) return;
    from+=pipes[column-1].index+1;
    to=line.from+pipes[column].index;
    role='Table cell';
  } else {
    const heading=headingText(line);
    if (heading) {
      ({from,to}=heading);
      role='Heading';
    } else {
      from+=/^ {0,3}(?:(?:[-+*>]|\d+[.)])\s+)?/.exec(line.text)[0].length;
    }
  }
  const raw=source.slice(from,to);
  from+=raw.length-raw.trimStart().length;
  to-=raw.length-raw.trimEnd().length;
  const marks=/^(\*\*|\*|__|_)(.+)\1$/.exec(source.slice(from,to));
  if (marks) { from+=marks[1].length; to-=marks[1].length; }
  if (source.slice(from,to)!==label) return;
  return {from,to,label,role,marks:marks?.[1]};
}

export function previewTextRange(source, label) {
  if (typeof label !== 'string' || !plainLine(label)) return;
  const from = source.indexOf(label), to = from + label.length;
  if (from < 0 || source.indexOf(label, from+1) >= 0) return;
  const start = source.lastIndexOf('\n', from-1)+1;
  if (!/^ {0,3}(?:(?:[-+*]|\d+[.)]|###)\s+)?$/.test(source.slice(start,from)) ||
      !/^[ \t]*(?:\r?\n|$)/.test(source.slice(to)) || !safeLocation(source,from)) return;
  return {from,to,label};
}

export function previewTextChange(range, value) {
  const insert = value.trim();
  if (!plainLine(insert) || (range.marks && insert.includes(range.marks[0])) ||
      (range.role==='Heading' && /\s#+$/.test(insert)) ||
      (range.role==='Table cell' && /^:?-+:?$/.test(insert)))
    throw Error('Use the editor for formatting or multiple lines.');
  if (insert === range.label) return null;
  return {from:range.from,to:range.to,insert};
}

// An echo is temporary. It is neither a rendered revision nor a patch base.
// Repeated typing can update one line until the renderer catches up.
export function textEcho(update, previous, origins) {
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
  const title=headingText(old);
  const prefix=title ? title.from-old.from : /^ {0,3}(?:(?:[-+*>]|\d+[.)])\s+)?/.exec(old.text)[0].length;
  const suffix=title ? old.to-title.to : 0;
  if (from<old.from+prefix || to>old.to-suffix) return;
  const original=previous?.original ?? old.text.slice(prefix,old.length-suffix).trimEnd();
  const value=line.text.slice(prefix,line.length-suffix).trimEnd();
  const slots=previous?.slots ?? origins?.byLine.get(old.number);
  if (!plainLine(value)) return;
  if (!previous && (slots?.length ?
    !mappedRange(before,origins.bySlot.get(slots[0]),original) :
    !previewTextRange(before.toString(),original))) return;
  return {doc:after,line:line.from,original,value,slots};
}
