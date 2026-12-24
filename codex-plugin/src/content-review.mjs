import {frontmatterLength} from './structure.mjs';

// Local, reproducible checks on explicit claims. Never infer a period,
// direction, or unit from surrounding paragraphs.
const scalar = /^([+-]?\d{1,12}(?:\.\d{1,6})?)(%| days?| hours?| minutes?| ms| seconds?| km| users?)$/i;
const field = s => s.trim().replace(/^\*\*(.*)\*\*$/, '$1');
const key = s => s.toLowerCase().trim().replace(/\s+/g,' ');
const cells = row => row.trim().slice(1,-1).split('|').map(field);
const period = /^(?:20\d\d(?: Q[1-4])?|Q[1-4] 20\d\d)$/;
const label = /^[\p{L}][\p{L}\p{N} -]{0,60}$/u;
const requirement = /^(?:[A-Z][A-Z0-9_]{1,24}-\d{1,12})$/;
const statuses = new Set(['draft', 'in review', 'approved', 'accepted', 'rejected', 'implemented',
  'verified', 'deprecated', 'blocked', 'pending', 'open', 'closed', 'supported', 'not supported']);
const reference = value=>value.replace(/^\[([A-Z\d_-]+)\]\([^)]+\)$/, '$1');

function freshness(tables, issues) {
  // Compare only a unique pair of tables with the same named series,
  // time scale and at least two identical consecutive observations.
  const groups = new Map();
  for (const {fields, rows, chart, line} of tables) {
    if (rows.length < 2 || !['year','period','date'].includes(key(fields[0]))) continue;
    const id = JSON.stringify(fields.map(key));
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push({rows,chart,line});
  }
  for (const pair of groups.values()) {
    if (pair.length!==2 || issues.length>=20) continue;
    const chart=pair.find(t=>t.chart), data=pair.find(t=>!t.chart);
    if (!chart || !data || chart.rows.length>=data.rows.length) continue;
    const dates=data.rows.map(r=>r.cells[0]);
    const scale=[/^20\d\d$/, /^20\d\d Q[1-4]$/, /^20\d\d-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?$/]
      .find(re=>dates.every(d=>re.test(d) && d.length===dates[0].length));
    if (!scale || dates.some((d,i)=>i && dates[i-1]>=d)) continue;
    const matches=chart.rows.every((row,i)=>row.cells.every((v,j)=>{
      const other=data.rows[i].cells[j];
      if (!j) return v===other;
      return /^-?\d+(?:\.\d+)?$/.test(v) && (v===other || v+chart.chart.attrs.unit===other);
    }));
    if (!matches) continue;
    issues.push({line:chart.line,other:data.rows.at(-1).line,
      message:'The chart ends in '+chart.rows.at(-1).cells[0]+'. The matching table continues to '+dates.at(-1)+'.'});
  }
}

export function evidenceReview(lines, charts=[]) {
  const records = new Map(), issues = [], claims = [], tables=[], requirements=new Map();
  const remember = (name,when,value,line) => {
    if (!label.test(name) || (when && !period.test(when)) || !scalar.test(value)) return;
    const id = key(name)+'|'+key(when);
    records.set(id,records.has(id) ? null : {line,value});
  };
  let header, start = -2;
  for (const line of lines) {
    const s = line.text.trim();
    if (s.startsWith('|') && s.endsWith('|') && s.length < 4096 && !s.includes('\\|')) {
      if (line.index !== start+1) header = null;
      start = line.index;
      const row = cells(s);
      if (!header) { header={fields:row,separator:false,line,rows:[]}; continue; }
      const fields = header.fields;
      if (fields.length !== row.length || fields.length > 12) { header=null; continue; }
      if (!header.separator) {
        if (row.every(token=>/^:?-{3,}:?$/.test(token))) {
          header.separator=true;
          if (charts.length && ['year','period','date'].includes(key(fields[0]))) {
            header.chart=charts.find(b=>line.from>=b.from && line.from<=b.to);
            tables.push(header);
          }
        }
        else header=null;
        continue;
      }
      const names = fields.map(key), column = k => row[names.indexOf(k)];
      if (new Set(names).size!==names.length) continue;
      if (header.rows.length<500) header.rows.push({cells:row,line});
      if (names.includes('status') && names.filter(n=>['id','requirement','requirement id'].includes(n)).length===1) {
        const id=reference(column('requirement id') ?? column('requirement') ?? column('id'));
        const value=column('status');
        if (requirement.test(id)) requirements.set(id,
          requirements.has(id) || !statuses.has(key(value)) ? null : {value,line});
      }
      if (names.includes('metric') && names.includes('actual') &&
          names.every(n=>['metric','period','year','actual','target'].includes(n))) {
        if (names.includes('period') && names.includes('year')) continue;
        const when = column('period') ?? column('year') ?? '';
        if (!when && (names.includes('period') || names.includes('year'))) continue;
        remember(column('metric'),when,column('actual'),line);
      } else if (['period','year'].includes(names[0]) && period.test(row[0])) {
        for (let i=1;i<row.length;i++) remember(fields[i],row[0],row[i],line);
      }
      continue;
    }
    if (s.length>200 || !/\d/.test(s)) continue;
    const clean=s.replace(/^#{1,6}\s+|^[-*+] /,'').replaceAll('**','').replace(/\s+\{[^{}]+\}$/,'');
    const status=/^(?:Requirement )?(\[?[A-Z][A-Z0-9_]{1,24}-\d{1,12}\]?(?:\([^)]+\))?) (?:is|has status) ([a-zA-Z ]+)[.!]?$/.exec(clean);
    if (status && statuses.has(key(status[2]))) claims.push({id:reference(status[1]),value:status[2],line});
    const match=/^([\p{L}][\p{L}\p{N} -]{0,60}?) (?:is|reached|fell to|rose to|stands at|was) ([+-]?\d+(?:\.\d+)?(?:%| [a-z]+))(?: in ([Q0-9 ]+))?[.!]?$/iu.exec(clean);
    if (match && scalar.test(match[2])) claims.push({line,name:match[1],value:match[2],when:match[3]||''});
  }
  for (const claim of claims) {
    if (issues.length>=20) break;
    if (claim.id) {
      const entry=requirements.get(claim.id);
      if (entry && key(entry.value)!==key(claim.value)) issues.push({line:claim.line,other:entry.line,
        message:claim.id+' is '+claim.value+' here and '+entry.value+' in the status table on line '+(entry.line.index+1)+'.'});
      continue;
    }
    const record=records.get(key(claim.name)+'|'+key(claim.when));
    if (!record) continue;
    const [,a,u]=scalar.exec(record.value), [,b,v]=scalar.exec(claim.value);
    if (u.toLowerCase()!==v.toLowerCase() || Number(a)===Number(b)) continue;
    issues.push({line:claim.line,other:record.line,
      message:claim.name+(claim.when?' in '+claim.when:'')+' is '+claim.value+' here and '+record.value+' in the table on line '+(record.line.index+1)+'.'});
    if (issues.length===20) break;
  }
  freshness(tables,issues);
  return issues;
}

// Suggest one break only for unambiguous top-level prose or a flat list.
// Do not separate nested items, interrupt a fence, or inherit another claim.
export function splitProposal(source,parsed,from) {
  if (!/^slide-layout:\s*['"]?structured['"]?[ \t]*\r?$/m.test(source.slice(0,frontmatterLength(source)))) return;
  const heading=parsed.headings.find(h=>h.topLevel && h.from===from && h.level===2);
  if (!heading || !/^## /.test(source.slice(from,heading.to)) ||
      /\.(?:skip-slide|cover|quote|statement)\b/.test(source.slice(from,heading.to))) return;
  const until=parsed.headings.find(h=>h.topLevel && h.level<=2 && h.from>from)?.from ?? source.length;
  const inside=b=>b.from>=from && b.from<until;
  if (parsed.breaks.some(inside) || parsed.unfinished.length || parsed.literals.some(inside) ||
      (parsed.exportEnd && parsed.exportEnd.from<until)) return;
  const body=parsed.blocks.filter(inside);
  if (body.some(b=>!['takeaway','source','notes'].includes(b.role))) return;
  const first=source.indexOf('\n',heading.to)+1;
  if (!first || until-first>50000) return;
  const parts=[];
  let at=first, endMatter=false, gap=true;
  for (const raw of source.slice(first,until).split('\n')) {
    const text=raw.trimEnd(), pos=at;
    at+=raw.length+1;
    if (!text) { gap=true; continue; }
    if (body.some(b=>pos>=b.from && pos<=b.to)) { endMatter=true; continue; }
    if (endMatter) return;
    if (!parts.length && /^### /.test(text)) continue;
    const bullet=/^[-+*] /.test(text);
    if ((!bullet && (!gap || !/^[\p{L}\p{N}]/u.test(text))) || text.endsWith('\\') ||
        text.includes('|') || (parts.length && bullet!==parts[0].bullet)) return;
    parts.push({pos,bullet,gap,weight:Math.max(text.length,48),text});
    if (parts.length>100) return;
    gap=false;
  }
  if (parts.length < (parts[0]?.bullet ? 4 : 2)) return;
  const edge=parts[0].bullet?2:1, total=parts.reduce((sum,p)=>sum+p.weight,0);
  let sum=0,best;
  for (let i=0;i<parts.length;i++) {
    const p=parts[i];
    if (i>=edge && i<=parts.length-edge && (!best || Math.abs(sum-total/2)<best.delta))
      best={delta:Math.abs(sum-total/2),part:p};
    sum+=p.weight;
  }
  if (!best) return;
  const nl=source.includes('\r\n')?'\r\n':'\n', part=best.part;
  return {heading,change:{from:part.pos,insert:(part.gap?'':nl)+'---'+nl+nl},
    label:part.text.replace(/^[-+*] /,'').slice(0,80)};
}
