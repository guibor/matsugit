import {syntaxTree} from '@codemirror/language';
import {parser} from '@lezer/markdown';
import {editableHeading} from './prose-edit.mjs';
import {insertsLinesBefore} from './layout-edit.mjs';

// A span has two ranges: the Markdown construct, and its editable text.
// Only hide a pair when the parser identifies both ends unambiguously.
const markers = {StrongEmphasis:'EmphasisMark', Emphasis:'EmphasisMark',
  Strikethrough:'StrikethroughMark', InlineCode:'CodeMark', Link:'LinkMark'};
export function inlineSpan(node, doc) {
  const marker=markers[node.name];
  if (!marker || node.firstChild?.name!==marker || node.lastChild?.name!==marker) return null;
  const start=node.firstChild.to;
  let end=node.lastChild.from, to=node.to, url, note;
  if (node.name==='Link') {
    const [open,close,paren,last]=node.getChildren('LinkMark');
    url=node.getChild('URL');
    if (!close || open.from!==node.from) return null;
    // The workspace writes two Pandoc extensions that follow the Markdown
    // link. They travel with the label on Enter, delete, and undo.
    const tail=doc.sliceString(to,Math.min(to+2048,doc.lineAt(to).to));
    if (!url) {
      const explanation=/^\{\.hover-note title="((?:[^"\\]|\\.)*)"\}/.exec(tail);
      if (!explanation || paren || close.to!==node.to) return null;
      to+=explanation[0].length;
      note={from:to-2-explanation[1].length,to:to-2};
    } else {
      if (!last || last.to!==node.to || doc.sliceString(close.from,paren.to)!=='](') return null;
      const title=node.getChild('LinkTitle');
      if (tail.startsWith('{.evidence}')) {
        to+='{.evidence}'.length;
        if (title && doc.sliceString(title.from,title.from+1)==='"')
          note={from:title.from+1,to:title.to-1};
      }
    }
    if (note) note.text=doc.sliceString(note.from,note.to).replace(/\\(["\\])/g,'$1');
    end=close.from;
  }
  if (start>=end || doc.lineAt(node.from).number!==doc.lineAt(to).number) return null;
  return {from:node.from,to,start,end,type:node.name,url,note};
}

export function inlineAt(state, range=state.selection.main) {
  const tree=syntaxTree(state);
  const spans=[];
  for (let n=tree.resolveInner(range.head,range.head===range.to?-1:1); n; n=n.parent) {
    if (!markers[n.name]) continue;
    const span=inlineSpan(n,state.doc);
    if (span && span.start<=range.from && span.end>=range.to) spans.push(span);
  }
  return spans;
}

// The explanation can be selected by a snippet. For a hover note it
// belongs to a Pandoc attribute outside the parser's Link node.
export function editingNote(state) {
  const {from,to}=state.selection.main, line=state.doc.lineAt(from);
  if (to>line.to || !/\{\.(?:hover-note |evidence\})/.test(line.text)) return false;
  let found=false;
  syntaxTree(state).iterate({from:line.from,to:from,enter(ref) {
    if (ref.name!=='Link') return;
    const note=inlineSpan(ref.node,state.doc)?.note;
    if (note && from>=note.from && to<=note.to) found=true;
  }});
  return found;
}

// Renaming an entirely linked or styled heading should change only its
// words. Mixed titles still include all of their words in the selection.
export function headingLabel(state,line) {
  let range=editableHeading(state,line);
  if (!range) return null;
  syntaxTree(state).iterate({from:range.from,to:range.to,enter(ref) {
    if (ref.from!==range.from || !markers[ref.name]) return;
    const span=inlineSpan(ref.node,state.doc);
    if (span?.to===range.to) range={from:span.start,to:span.end};
  }});
  return range;
}

// A style change is deliberate. Only offer it for a standalone block; a
// list continuation or one line of a paragraph is not a separate block.
export function textStyle(state,outline,settingsEnd) {
  const {doc}=state, {from,to}=state.selection.main, line=doc.lineAt(from);
  if (state.readOnly || state.selection.ranges.length!==1 || to>line.to || line.from<settingsEnd ||
      outline.exportEnd?.from===line.from || /^\s|^[:|]/.test(line.text) ||
      outline.blocks.some(b=>b.from<=line.from && line.from<=b.to) ||
      outline.unfinished.some(b=>b.from<=line.from) ||
      outline.literals.some(b=>b.from<=line.from && line.from<b.to)) return null;
  let node=syntaxTree(state).resolveInner(line.from,1);
  if (!line.text && node.name==='Document') return {level:0,from:line.from,to:line.from};
  while (node.parent && node.parent.name!=='Document') node=node.parent;
  if (node.from!==line.from || node.to>line.to) return null;
  if (node.name==='Paragraph') return {level:0,from:line.from,to:line.from};
  const title=editableHeading(state,line);
  if (!title) return null;
  const level=title.from-line.from-1;
  const words=doc.sliceString(title.from,title.to);
  const keep=title.to!==line.to ? 'ID or heading options' :
    words && (parser.parse(words).topNode.firstChild?.name!=='Paragraph' || /^\s|^[:|]/.test(words))
      ? 'structured text' : '';
  return {level,from:line.from,to:title.from,keep};
}

export function styleChange(style,level) {
  if (!style || !Number.isInteger(level) || level<0 || level>6 ||
      level===style.level || (!level && style.keep)) return null;
  return {from:style.from,to:style.to,insert:level?'#'.repeat(level)+' ':''};
}

// A selection can start on the preceding line, not just on the title itself.
// Never join prose to a heading, or carry a stable ID down into the body.
function headingChange(state, change, frontmatter) {
  const {doc}=state;
  const {from,to,insert}=change;
  const first=doc.lineAt(from), last=doc.lineAt(to);
  if (first.from===last.from && first.from>=frontmatter) {
    const title=editableHeading(state,first);
    if (!title || insertsLinesBefore(change,first.from)) return {change};
    const a=Math.max(title.from,Math.min(title.to,from));
    const b=Math.max(title.from,Math.min(title.to,to));
    // Newline-and-indent consumes whitespace after the cursor, including
    // the separator immediately before a hidden ID. That is not a deletion.
    if (from!==to && a===b && !insert.includes('\n'))
      return {blocked:'Heading protected. Select the title to rename it.'};
    // An empty imported heading can have just one separating space, shared
    // by the prefix and the ID. Restore the second separator when typing.
    if (title.from===title.to && title.to<first.to && insert && !insert.includes('\n') &&
        !/^\s/.test(doc.sliceString(title.to,first.to)))
      return {change:{from:a,to:b,insert:insert+' '},cursor:a+insert.length};
    if (insert.includes('\n')) {
      if (a===b && a===title.from && a<title.to && insert==='\n')
        return {change:{from:first.from,to:first.from,insert},cursor:first.from};
      // Reinsert any trailing label text after the line break. The suffix
      // (including the ID, classes and closing hashes) stays on the first line.
      const split=insert.indexOf('\n');
      const next=insert.slice(0,split)+doc.sliceString(title.to,first.to)+insert.slice(split);
      return {change:{from:a,to:first.to,insert:next+doc.sliceString(b,title.to)},cursor:a+next.length};
    }
    if (insert && a===title.from && b===title.to && a!==b)
      return {change:{...headingLabel(state,first),insert}};
    return {change:a===from && b===to ? change : {from:a,to:b,insert}};
  }
  if (first.from===last.from) return {change};
  const start=first.from>=frontmatter && editableHeading(state,first);
  const end=last.from>=frontmatter && editableHeading(state,last);
  if (from===0 && to===doc.length) return {change};
  if (start && last.number===first.number+1 && to===last.from && from<=start.from &&
      !insert.includes('\n') && state.selection.main.from===from && state.selection.main.to===to) {
    // Triple-clicking a rendered line also selects its trailing newline.
    return {change:{...(insert ? headingLabel(state,first) : start),insert}};
  }
  const joinsBody=start && from!==first.from && (to!==last.from || last.text || insert || from<first.to);
  const eatsTitle=end && (to!==last.from || from!==first.from && !insert.endsWith('\n'));
  const crossesSections=last.number>first.number+1 && from!==first.from &&
    /^ {0,3}#{1,6}[ \t]/m.test(doc.sliceString(first.to,last.from));
  if (joinsBody || eatsTitle || crossesSections)
    return {blocked:'Heading protected. Select one section at a time.'};
  return {change};
}

function moveOutside(state,change) {
  const {from,to,insert}=change;
  if (!state.selection.main.empty || !insert || !/^\s+$/.test(insert) ||
      (from!==to && !/^[ \t]+$/.test(state.sliceDoc(from,to)))) return change;
  let pos=from;
  for (const span of inlineAt(state,{from,to:from,head:from})) {
    if (!insert.includes('\n') && (span.type==='Link' || span.type==='InlineCode')) continue;
    if (pos===span.start) pos=span.from;
    else if (pos===span.end) pos=span.to;
  }
  return pos===from ? change : {from:pos,to:pos,insert};
}

export function takeawayText(line,callouts) {
  const prefix=/^ {0,3}>[ \t]?/.exec(line.text);
  if (!prefix || !callouts.some(b=>line.from>b.startEnd && line.from<=b.to)) return null;
  return {from:line.from+prefix[0].length,to:line.to};
}

// A quoted takeaway has no closing fence. Losing one leading '>' silently
// moves the rest of the takeaway into the body. Keep joins inside the block.
function takeawayEdit(state,change,callouts) {
  const {from,to,insert}=change, {doc}=state;
  const block=callouts.find(b=>from<=b.to && to>=b.from && !(from<=b.from && to>=b.to));
  if (!block || insertsLinesBefore(change,block.from) ||
      (to===block.from && (insert.endsWith('\n') || (!insert && doc.lineAt(from).from===from)))) return change;
  const first=doc.lineAt(from), last=doc.lineAt(to);
  const a=takeawayText(first,callouts), b=takeawayText(last,callouts);
  if (!a || first.from<=block.startEnd) return null;
  if (from===first.from && to===first.to+1 && !insert.includes('\n') && !state.selection.main.empty)
    return {...a,insert};
  if (!b || last.from>block.to) return null;
  if (!insert && state.selection.main.empty) {
    // Let the native Markdown Enter command exit on trailing blank lines.
    if (first.from===from && first.to===to && !/\S/.test(doc.sliceString(a.from,a.to)) &&
        !/[^\s>]/.test(doc.sliceString(to,block.to))) return change;
    if (from===first.from && to===a.from)
      return from>block.startEnd+1 ? {from:from-1,to,insert} : null;
    if (from===first.to && to===last.from && last.number===first.number+1)
      return {from,to:b.from,insert};
  }
  if (from<a.from && to<=a.from && from!==to) return null;
  const quoted=insert.replace(/\n(?! {0,3}>)/g,'\n> ');
  return from>=a.from && to>=b.from && quoted===insert ? change :
    {from:Math.max(from,a.from),to:Math.max(to,b.from),insert:quoted};
}

export function formattedChange(state, requested, frontmatter=0,callouts=[]) {
  const change=takeawayEdit(state,moveOutside(state,requested),callouts);
  if (!change) return {blocked:'Takeaway protected. Edit the words inside it.'};
  const plan=headingChange(state,change,frontmatter);
  if (plan.blocked || change.from<frontmatter) return plan;
  const {doc}=state;
  const spans=[];
  syntaxTree(state).iterate({from:doc.lineAt(change.from).from,to:change.to,enter(ref) {
    if (['Image','FencedCode','CodeBlock','HTMLBlock','Table'].includes(ref.name)) return false;
    if (markers[ref.name]) {
      const span=inlineSpan(ref.node,doc);
      if (span) spans.push(span);
    }
  }});
  // Work inside out, so removing the last character of **[x](url)** also
  // removes the empty outer style, in the same undo step.
  for (const s of spans.reverse()) {
    const {from,to,insert}=plan.change;
    if (to<=s.from || from>=s.to) continue;
    if (s.note && from>=s.note.from && to<=s.note.to) {
      if (insert.includes('\n')) return {blocked:'Use one line for the explanation.'};
      if (/["\\]/.test(insert)) plan.change={from,to,insert:insert.replace(/["\\]/g,'\\$&')};
      continue;
    }
    if (from<=s.from && to>=s.to) {
      if (change.insert.includes('\n') && change.from>s.start && change.from<s.end)
        return {blocked:'Finish the formatted text before starting a new line.'};
      continue;
    }
    if (from<=s.start && to>=s.end && !insert) {
      plan.change={from:Math.min(from,s.from),to:Math.max(to,s.to),insert};
      continue;
    }
    if (from>=s.start && to<=s.end && !insert.includes('\n')) {
      // Deleting the first or last word can strand whitespace against
      // emphasis marks. Keep the space visible, outside the marks.
      if (!insert && from!==to && !['Link','InlineCode'].includes(s.type)) {
        if (from===s.start) {
          const gap=/^[ \t]+/.exec(doc.sliceString(to,s.end))?.[0];
          if (gap) {
            plan.change={from:s.from,to:to+gap.length,insert:gap+doc.sliceString(s.from,s.start)};
            plan.cursor=s.from;
          }
        } else if (to===s.end) {
          const gap=/[ \t]+$/.exec(doc.sliceString(s.start,from))?.[0];
          if (gap) plan.change={from:from-gap.length,to:s.to,insert:doc.sliceString(s.end,s.to)+gap};
        }
      }
      continue;
    }
    return {blocked:s.note?'Explanation protected. Use Edit explanation.':s.type==='Link'?
      'Link protected. Use Edit link.':'Formatting protected. Select just the words.'};
  }
  return plan;
}
