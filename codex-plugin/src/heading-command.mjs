import {syntaxTree} from '@codemirror/language';
import {structure} from './structure.mjs';

// Return the typed command range, separately from any space used to launch it.
// Keep literal paths, URLs, inline code, and heading attributes ordinary text.
export function headingCommand(state, pos, parsed) {
  const line = state.doc.lineAt(pos), offset = pos - line.from;
  const prefix = line.text.slice(0,offset), tail = line.text.slice(offset);
  const match = /\/[\w-]*$/.exec(prefix);
  if (!match || (tail && !/^[ \t]/.test(tail))) return null;
  const left = prefix.slice(0,match.index);
  if (/[^\s]*[/:][^\s]*$/.test(left)) return null;
  const from = line.from + match.index;
  parsed ??= structure(state.doc.toString());
  const heading = parsed.headings.find(h=>h.topLevel && h.from<=from && pos<=h.to);
  if (!heading || parsed.blocks.some(b=>b.from<heading.from && heading.from<b.to) ||
      parsed.unfinished.some(b=>b.from<heading.from) || /^[ \t]*[=-]+[ \t]*$/.test(line.text)) return null;
  for (let node=syntaxTree(state).resolveInner(from,1); node; node=node.parent)
    if (['InlineCode','Link','Image','URL','Autolink','HTMLTag','Escape'].includes(node.name)) return null;
  if (left.lastIndexOf('{') > left.lastIndexOf('}')) return null;
  // At the start of an ATX title, keep the space required by Markdown.
  const afterMark = /^ {0,3}#{1,6}[ \t]+$/.test(left);
  const removeFrom = from - Number(!afterMark && /[ \t]$/.test(left));
  const removeTo = pos + Number((afterMark || !left) && /^[ \t]/.test(tail));
  return {from,removeFrom,removeTo};
}
