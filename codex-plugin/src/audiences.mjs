import {frontmatterLength} from './structure.mjs';
import {destinations} from './section-reference.mjs';

const validName=/^[a-z][a-z0-9-]{0,39}$/;
const validId=/^[A-Za-z][A-Za-z0-9_.-]{0,95}$/;
const unsupported='Edit the custom matsugit-views YAML in Markdown. Nothing changed.';

// The picker owns only simple flow lists. Leave arbitrary YAML, comments,
// aliases and differently indented lists untouched rather than serializing them.
export function audienceSettings(source) {
  const end=frontmatterLength(source), yaml=source.slice(0,end);
  const eol=source.includes('\r\n')?'\r\n':'\n';
  if (!end && /^\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n/.test(source)) throw Error('Close the document settings before adding a view.');
  const keys=[...yaml.matchAll(/^['"]?matsugit-views['"]?[ \t]*:.*$/gm)];
  if (keys.length>1 || keys.length && !/^matsugit-views:[ \t]*$/.test(keys[0][0])) throw Error(unsupported);
  const views=new Map();
  const from=keys[0]?.index ?? (end ? /^\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n/.exec(yaml)[0].length : Number(source.startsWith('\uFEFF')));
  let to=from;
  if (keys.length) {
    to=yaml.indexOf('\n',from)+1;
    while (to<end && /[ \t]/.test(yaml[to])) {
      const lineEnd=yaml.indexOf('\n',to);
      const row=/^  ([a-z][a-z0-9-]{0,39}):[ \t]*\[([^\[\]\n]*)\]\s*$/.exec(yaml.slice(to,lineEnd));
      if (!row || lineEnd<0 || views.has(row[1])) throw Error(unsupported);
      const ids=new Set();
      const sections=row[2].split(',').map(part=>{
        const ref=part.trim().replace(/^(["'])(.*)\1$/,'$2');
        const id=ref.replace(/\/(brief|compact)$/,'');
        if (!validId.test(id) || ids.has(id)) throw Error(unsupported);
        ids.add(id);
        return {id,brief:ref.endsWith('/brief'),...(ref.endsWith('/compact')?{compact:true}:{})};
      });
      views.set(row[1],sections);
      to=lineEnd+1;
    }
    if (!views.size || /^(?:[ \t]*#.*\r?\n|[ \t]*\r?\n)+[ \t]+\S/.test(yaml.slice(to))) throw Error(unsupported);
  }
  return {from,to,views,eol,header:!!end};
}

export function audienceRows(source) {
  const taken=new Set(Array.from(source.matchAll(/#([\p{L}\p{N}_.:-]+)/gu),m=>m[1]));
  for(const refs of audienceSettings(source).views.values()) for(const ref of refs) taken.add(ref.id);
  const used=new Set();
  return destinations(source).map(h=>{
    const line=source.slice(h.from,h.to), attrs=/\s+\{([^{}]*)\}\s*$/.exec(line);
    const existing=/(?:^|\s)#([^\s}]+)/.exec(attrs?.[1] || '')?.[1];
    if (existing && used.has(existing)) throw Error('Two headings use #'+existing+'. Give them unique IDs.');
    let id=existing;
    if (!existing) {
      const base='section-'+(h.key.replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,72)||'item');
      id=base;
      for(let n=2;taken.has(id);n++) id=base+'-'+n;
      taken.add(id);
    }
    used.add(id);
    const end=h.to-(/\s+#+\s*$|\s+$/.exec(line)?.[0].length||0);
    const change=existing?null:attrs?{from:h.from+attrs.index+attrs[0].indexOf('{')+1,insert:'#'+id+' '}
      : {from:end, insert:' {#'+id+'}'};
    return {id,label:h.label,change,existing:!!existing};
  });
}

export function audienceEdits(source,name,selection) {
  if (!validName.test(name) || /^(true|false|yes|no|null|on|off)$/.test(name))
    throw Error('Use a short name such as leadership or sales-team.');
  const {from,to,views,eol,header}=audienceSettings(source);
  const changes=[];
  if (selection===null) {
    if (!views.delete(name)) throw Error('Choose a saved view to remove.');
  } else {
    if (!selection.length || selection.length>200) throw Error('Choose 1 to 200 sections.');
    const rows=new Map(audienceRows(source).map(r=>[r.id,r]));
    const values=selection.map(({id,brief,compact})=>{
      const row=rows.get(id);
      if (!row || !validId.test(id)) throw Error('Choose sections with unique simple heading IDs.');
      rows.delete(id);
      if (row.change) changes.push(row.change);
      return {id,brief:!!brief,compact:!!compact};
    });
    views.set(name,values);
  }
  let insert='';
  if (views.size) {
    const rows=Array.from(views,([key,refs])=>'  '+key+': ['+refs.map(r=>JSON.stringify(r.id+(r.brief?'/brief':r.compact?'/compact':''))).join(', ')+']');
    insert=['matsugit-views:',...rows,''].join(eol);
    if (!header) insert='---'+eol+insert+'---'+eol+eol;
  }
  changes.unshift({from,to,insert});
  return changes.sort((a,b)=>a.from-b.from);
}
