import {tsvParseRows} from 'd3-dsv';
import {isolateHistory} from '@codemirror/commands';
import {structure} from './structure.mjs';
import {columnGroups} from './column-targets.mjs';
import {layoutControl,layoutEditAllowed} from './layout-edit.mjs';

// Spreadsheet cells are data, never Markdown instructions, local image
// paths, raw HTML or shortcodes. Leave irregular input to ordinary paste.
function literal(cell) {
  return cell.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/[\\|`*_\[\]~{}$^]/g,'\\$&').replace(/\r?\n|\r/g,'<br>');
}
export function spreadsheet(text) {
  if (!text || text.length>256000 || !text.includes('\t') || !/[\r\n]/.test(text)) return;
  // d3-dsv tolerates unterminated quotes. Only convert complete cells.
  if ((text.match(/"/g)?.length || 0)%2) return;
  const rows=tsvParseRows(text);
  const n=rows[0]?.length;
  if (rows.length<2 || rows.length>500 || n<2 || n>32 || rows.length*n>5000 ||
      rows.some(row=>row.length!==n) || rows[0].some(cell=>!cell.trim())) return;
  const row=cells=>'| '+cells.map(literal).join(' | ')+' |';
  return [row(rows[0]),row(Array(n).fill('---')),...rows.slice(1).map(row)].join('\n');
}

function outsideSpecials(parsed,from,to) {
  return !parsed.literals.some(b=>b.from<=to && b.to>from) &&
    !parsed.unfinished.some(b=>b.from<=to) &&
    !parsed.blocks.some(b=>b.from<=to && b.to>=from &&
      !['columns','column','comparison','row','rows'].includes(b.role));
}

export function pasteTable(state,text) {
  const {doc,selection}=state, {head,empty}=selection.main;
  const line=doc.lineAt(head);
  if (!empty || selection.ranges.length!==1 || line.text.trim()) return;
  const table=spreadsheet(text);
  if (!table || !outsideSpecials(structure(doc.toString()),line.from,line.to)) return;
  const above=line.number>1 && doc.line(line.number-1).text.trim();
  const insert=(above?'\n':'')+table+'\n';
  return {changes:{from:line.from,to:line.to,insert},selection:{anchor:line.from+insert.length}};
}

export function numberSeries(state) {
  const {from,to}=state.selection.main, {doc}=state;
  if (from===to || state.selection.ranges.length!==1 || to-from>900 || doc.lineAt(from).from!==from) return;
  let end=to;
  if (doc.sliceString(to-1,to)==='\n') end--;
  if (doc.lineAt(end).to!==end) return;
  const values=doc.sliceString(from,end).split(/\r?\n|,\s+|;\s*/);
  if (values.length<2 || values.length>4) return;
  // Labels become heading text. Don't flatten links, quotes or inline
  // formatting into new headings, or consume an existing slide boundary.
  if (values.some(v=>/^\s*(?:[-*+]\s+)?(?:[>#|]|\d+[.)]\s)/u.test(v) ||
      /[[\]{}|\\\x60]|\*\*|__|~~/u.test(v))) return;
  const parts=values.map(value=>/^\s*(?:[-*+]\s+)?(?:([^:\n]{1,80}):\s*)?([-+~<>]?\s*[$%]?\d[\d.,]*(?:\s*[%\p{L}$]+)?)\s*$/u.exec(value));
  if (parts.some(p=>!p)) return;
  const parsed=structure(doc.toString());
  if (!outsideSpecials(parsed,from,end) || parsed.blocks.some(b=>b.from<end && b.to>from) ||
      parsed.headings.some(h=>h.from<end && h.to>from)) return;
  return {from,to:end,items:parts.map(m=>({label:m[1]?.trim()||'',value:m[2].trim()}))};
}

export function numberChange(series,labels) {
  if (labels.length!==series.items.length || labels.some(s=>!s.trim() || /[\r\n]/.test(s)))
    throw Error('Give each number a short label.');
  const body=series.items.map(({value},i)=>'#### '+literal(labels[i].trim())+'\n**'+literal(value)+'**').join('\n\n');
  return {from:series.from,to:series.to,insert:':::: metrics\n'+body+'\n::::'};
}

// Only move whole prose paragraphs between siblings. Leave both fences
// and headings exactly where they were and keep the source column usable.
export function paragraphMove(state) {
  const {doc,selection}=state,{from,to}=selection.main;
  if (selection.ranges.length!==1 || from===to) return;
  const source=doc.toString(), parsed=structure(source);
  if (!outsideSpecials(parsed,from,to)) return;
  for (const group of columnGroups(parsed)) {
    const index=group.parts.findIndex(p=>p.from<=from && p.end>to);
    if (index<0) continue;
    const part=group.parts[index];
    let first=doc.lineAt(from),last=doc.lineAt(to);
    const prose=s=>s.trim() && !/^\s*(?:[#|>`~:]|<|[-+*]\s|\d+[.)]\s|---|===)/.test(s);
    while (first.number>1 && first.from>part.from && prose(doc.line(first.number-1).text))
      first=doc.line(first.number-1);
    while (last.to+1<part.end && prose(doc.line(last.number+1).text))
      last=doc.line(last.number+1);
    const content=source.slice(first.from,last.to);
    if (!content.split('\n').every(prose) || !outsideSpecials(parsed,first.from,last.to) ||
        !source.slice(part.from,first.from).trim() && !source.slice(last.to,part.end).trim()) return;
    return {doc,parts:group.parts,index,from:first.from,to:last.to,content};
  }
}

export function moveToColumn(move,index) {
  const {parts,doc,from,to,content}=move, target=parts[index];
  if (!target || move.index===index) return;
  const strip=doc.sliceString(target.from,target.end).trimEnd();
  const at=target.from+strip.length;
  const insert=(strip?'\n\n':'')+content;
  const removal={from,to,insert:''};
  const changes=[removal,{from:at,to:at,insert}].sort((a,b)=>a.from-b.from);
  if (!layoutEditAllowed(doc.toString(),changes)) return;
  const head=at+insert.length-(at>to?removal.to-from:0);
  return {changes,selection:{anchor:head-content.length,head}};
}

export function applyBlock(view,edit) {
  if (!edit || view.state.readOnly) return false;
  view.dispatch({...edit,scrollIntoView:true,userEvent:'input.block',
    annotations:[layoutControl.of(true),isolateHistory.of('full')]});
  view.focus();
  return true;
}
