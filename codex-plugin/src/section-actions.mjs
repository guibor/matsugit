import {structure, frontmatterLength} from './structure.mjs';

// Edit the attribute list, not the title or body. Quoted attribute values
// (including ones which happen to mention a class) are indivisible tokens.
export function headingClass(source, heading, name) {
  let line = source.slice(heading.from, heading.to).replace(/\r?\n(?:=+|-+)[ \t]*$/, '');
  line = line.replace(/(?:[ \t]+#+)?[ \t]*$/, '');
  const end = heading.from + line.length;
  const attrs = /[ \t]+\{((?:[^{}"'\\]|\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')*)\}$/.exec(line);
  const token = '.' + name;
  if (!attrs) return {active:false, change:{from:end, to:end, insert:' {' + token + '}'}};
  const tokens = [...attrs[1].matchAll(/(?:[^\s"']|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')+/g)];
  const found = tokens.find(t => t[0] === token);
  if (!found) return {active:false, change:{from:end-1, to:end-1, insert:' ' + token}};
  const start = end - 1 - attrs[1].length;
  const left = attrs[1].slice(0,found.index).replace(/[ \t]+$/, '');
  return {active:true, change:tokens.length === 1 ? {from:heading.from+attrs.index,to:end,insert:''}
    : {from:start + left.length,to:start + found.index + token.length,insert:''}};
}

function foldDefault(source) {
  const length = frontmatterLength(source), yaml = source.slice(0,length);
  const key = 'document-collapsible';
  const lines = [...yaml.matchAll(/^document-collapsible[ \t]*:[ \t]*(true|false)(?=[ \t]*(?:#.*)?\r?$)/gm)];
  if (lines.length === 1) {
    const m = lines[0], active = m[1] === 'true', to = m.index+m[0].length;
    return {active,change:{from:to-m[1].length,to,insert:String(!active)}};
  }
  // Leave unusual, user-authored YAML alone.
  if (lines.length || /^['"]?document-collapsible['"]?\s*:/m.test(yaml) ||
      (!length && /^\uFEFF?\s*---\s*(?:\n|$)/.test(source))) return null;
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  const from = length ? /^\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n/.exec(yaml)[0].length : source.startsWith('\uFEFF') ? 1 : 0;
  return {active:false, change:{from,to:from,insert:length ? key + ': true' + nl
    : ['---',key + ': true','---',''].join(nl)}};
}

export function sectionActions(source, position, parsed = structure(source)) {
  const trail = [], actions = [];
  for (const h of parsed.headings) {
    if (h.from > position) break;
    if (!h.topLevel || parsed.blocks.some(b => b.from < h.from && h.from < b.to)) continue;
    while (trail.length && trail.at(-1).level >= h.level) trail.pop();
    trail.push(h);
  }
  const slide = trail.find(h => h.level === 2);
  if (slide) {
    const {active,change} = headingClass(source,slide,'skip-slide');
    actions.push({name:active?'show-slide':'hide-slide',title:active?'Show in presentation':'Hide from presentation',
      detail:slide.label, change, heading:slide});
    for (const [cls,off,on,disable,enable] of [
      ['hide-title','hide-title','show-title','Hide slide title','Show slide title'],
      ['hide-claim','hide-claim','show-claim','Hide slide claim','Show slide claim'],
      ['tight','compact-slide','standard-spacing','Use compact slide spacing','Use standard slide spacing'],
    ]) {
      const flag = headingClass(source,slide,cls);
      actions.push({name:flag.active ? on : off,title:flag.active ? enable : disable,
        detail:slide.label,change:flag.change,heading:slide});
    }
  }
  const h = trail.at(-1), all = foldDefault(source);
  if (h && h.level > 1 && !all?.active && !trail.slice(0,-1).some(p=>headingClass(source,p,'collapsible').active)) {
    const {active,change} = headingClass(source,h,'collapsible');
    actions.push({name:active?'unfold-section':'fold-section',title:active?'Remove section folding':'Make section collapsible',
      detail:h.label,change,heading:h});
  }
  if (all) actions.push({name:all.active?'unfold-document':'fold-document',
    title:all.active?'Fold marked sections only':'Make all sections collapsible',detail:'Reading document',change:all.change});
  return actions;
}

export function presentationHeadings(source, parsed) {
  if (!source.includes('.skip-slide')) return parsed.headings;
  let hidden = false;
  const counts = new Map(), result = [];
  for (const h of parsed.headings) {
    if (h.topLevel && h.level <= 2 && !parsed.blocks.some(b=>b.from<h.from && h.from<b.to))
      hidden = h.level === 2 && headingClass(source,h,'skip-slide').active;
    if (hidden) continue;
    const key = h.level+':'+h.key, occurrence = counts.get(key) || 0;
    counts.set(key,occurrence+1); result.push({...h,occurrence});
  }
  return result;
}
