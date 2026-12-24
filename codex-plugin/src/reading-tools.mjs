import {isolateHistory} from '@codemirror/commands';
import {createElement, X, ArrowUp, ArrowDown} from 'lucide';
import {destinations, sectionReference} from './section-reference.mjs';
import {structure} from './structure.mjs';
import {storyModel, titleRange} from './story-model.mjs';
import {ratioLine, ratioSelect} from './insertions.mjs';
import {parser} from '@lezer/markdown';
import {layoutControl} from './layout-edit.mjs';
import {previewHtml} from './preview.js';
import {recommendLayout, explainChoice, layoutDescription} from './layout-ranking.mjs';
import {previewTextChange} from './preview-text.mjs';
import {numberChange} from './block-actions.mjs';

function element(tag, label) {
  const el=document.createElement(tag);
  if(label!==undefined) el.textContent=label;
  return el;
}
function button(label,run) {
  const b=element('button',label);
  b.type='button'; b.onclick=run; return b;
}
function popup(editor,enabled,title) {
  const snapshot=editor.state.doc;
  const dlg=element('dialog'), head=element('div'), status=element('p');
  const close=button('',()=>dlg.close());
  close.setAttribute('aria-label','Close');close.title='Close';close.append(createElement(X));
  head.append(element('strong',title),close);
  dlg.className='reading-tools';dlg.setAttribute('aria-label',title);
  status.setAttribute('role','status');dlg.append(head,status);
  document.body.append(dlg);
  dlg.onclose=()=>{dlg.remove(); if (!document.querySelector('dialog[open]')) editor.focus();};
  function run(fn) {
    try {
      if(!enabled() || editor.state.doc!==snapshot || editor.state.readOnly)
        throw Error('The draft changed. Close and select the text again.');
      const edit=fn();
      if (edit) editor.dispatch({...edit,userEvent:'input',annotations:[isolateHistory.of('full'),layoutControl.of(true)]});
      dlg.close();
    } catch(error) { status.textContent=error.message; }
  }
  return {dlg,run};
}
export function numberEditor({editor,series,enabled}) {
  const {dlg,run}=popup(editor,enabled,'Key numbers');
  const fields=series.items.map(({label,value})=>{
    const field=element('input'), row=element('label',value);
    field.value=label;field.maxLength=80;field.placeholder='Label';
    row.append(field);dlg.append(row);
    return field;
  });
  const actions=element('footer');
  actions.append(button('Apply',()=>run(()=>({changes:numberChange(series,fields.map(f=>f.value))}))));
  dlg.append(actions);dlg.showModal();fields[0].focus();
}
export function phraseAction({editor,action,range,enabled,notice,ask}) {
  const {from,to,label}=range, source=editor.state.doc.toString();
  const parsed=structure(source);
  const slide=storyModel(source).slides.find(s=>s.from<=from && s.end>from);
  if (parsed.blocks.some(b=>b.from<from && b.to>from && b.role==='agent-comment'))
    return notice('Select document text outside the review request.');
  function askFor(prompt) {
    if (!slide) return notice('Select text under a level-two heading for a scoped AI request.');
    ask(slide,prompt);
  }
  if(action==='ask') return askFor('Review this passage: '+label+'\n');
  const explain=action==='explain', comment=action==='comment';
  const existing=action==='edit-link' ? range.link : null;
  const note=action==='edit-note' ? range.link.note : null;
  const {dlg,run}=popup(editor,enabled,note?'Edit explanation':explain?'Explain':comment?'Comment':existing?'Edit link':'Link to web page');
  const field=element(comment?'textarea':'input'), target=element('select'), actions=element('footer');
  field.placeholder=comment?'Review request':explain || note?'Short explanation':'https://';
  field.setAttribute('aria-label',field.placeholder);
  field.maxLength=comment?2000:explain || note?400:2048;
  dlg.append(element('blockquote',label),field);
  if (note) {
    field.value=note.text;
    const l=range.link;
    actions.append(button('Remove explanation',()=>run(()=>({
      changes:l.url ? {from:l.url.to,to:l.to,insert:')'} : {from:l.from,to:l.to,insert:label},
      selection:{anchor:l.url?from:l.from,head:l.url?to:l.from+label.length}
    }))));
  }
  if (existing) {
    field.value=source.slice(existing.url.from,existing.url.to).replace(/^<(.*)>$/,'$1');
    field.setAttribute('aria-label','Link address');
    if (!source.slice(existing.to).startsWith('{')) actions.append(button('Remove link',()=>run(()=>{
      const tip=existing.note;
      const insert=tip ? '['+label+']{.hover-note title="'+source.slice(tip.from,tip.to)+'"}' : label;
      const anchor=existing.from+(tip?1:0);
      return {changes:{from:existing.from,to:existing.to,insert},selection:{anchor,head:anchor+label.length}};
    })));
  }
  if(explain) {
    target.setAttribute('aria-label','Supporting section');
    target.add(new Option('No supporting section',''));
    for (const h of destinations(source)) {
      if(h.from!==slide?.from && !source.slice(h.from,h.to).includes('.skip-slide')) target.add(new Option(h.label,String(h.from)));
    }
    dlg.append(target);
    if (slide) actions.append(button('Ask AI',()=>run(()=>{
      dlg.close();
      askFor('Suggest a short explanation for "'+label+'". Use only the available evidence. Do not edit the file.');
    })));
  }
  const apply=button(comment?'Add comment':explain?'Add explanation':existing || note?'Apply':'Add link',()=>run(()=>{
    const value=field.value.trim();
    if(!value) throw Error('Enter '+field.placeholder.toLowerCase()+'.');
    if(comment) {
      if (/^\s*:{3,}/m.test(value) || parsed.unfinished.length) throw Error('Close unfinished blocks and keep fence markers out of comments.');
      const end=Math.min(slide?.end ?? parsed.headings.find(h=>h.from>to)?.from ?? source.length,
        parsed.exportEnd?.from>to?parsed.exportEnd.from:source.length);
      if(parsed.blocks.some(b=>b.from<end&&b.to>end)) throw Error('Place the comment outside this block.');
      const insert='\n\n:::: {.agent-comment #review-'+crypto.randomUUID().slice(0,8)+' status="open"}\nRequest:\n'
        +'Regarding "'+label+'": '+value+'\n\nResponse:\nPending.\n::::\n\n';
      return {changes:{from:end,insert}};
    }
    if(action==='link' || existing) {
      const section=existing && /^#[\w.-]+$/.test(value);
      if(!section && (!/^https?:\/\//i.test(value) || /[\s<>"\\]/.test(value) || !URL.canParse(value)))
        throw Error(existing?'Use a full http or https URL or a #heading.':'Use a full http or https URL.');
      if (existing) return {changes:{from:existing.url.from,to:existing.url.to,
        insert:section ? value : '<'+value+'>'}, selection:{anchor:from,head:to}};
      return {changes:{from,to,insert:'['+label+'](<'+value+'>)'}};
    }
    const title=value.replaceAll('\\','\\\\').replaceAll('"','\\"');
    if (note) return {changes:{from:note.from,to:note.to,insert:title},selection:{anchor:from,head:to}};
    if (!target.value) return {changes:{from,to,insert:'['+label+']{.hover-note title="'+title+'"}'}};
    const {changes}=sectionReference(source,from,Number(target.value),label);
    const link=changes.find(c=>c.from===from);
    link.insert=link.insert.slice(0,-1)+' "'+title+'"){.evidence}';
    return {changes};
  }));
  actions.append(apply);dlg.append(actions);
  field.onkeydown=e=>{if(e.key==='Enter' && !comment && !e.isComposing){e.preventDefault();apply.click();}};
  dlg.showModal();
  const rect=editor.coordsAtPos(from);
  if (rect) {
    dlg.style.margin='0';
    dlg.style.left=Math.max(6,Math.min(rect.left,innerWidth-dlg.offsetWidth-6))+'px';
    dlg.style.top=Math.max(6,rect.bottom+dlg.offsetHeight+10<innerHeight?rect.bottom+6:rect.top-dlg.offsetHeight-6)+'px';
  }
  field.focus();
}

export function editRenderedText({editor,range,enabled,rect}) {
  const {dlg,run}=popup(editor,enabled,'Edit text');
  if (range.role) dlg.querySelector('strong').textContent='Edit '+range.role.toLowerCase();
  const field=element('textarea'), actions=element('footer');
  field.setAttribute('aria-label','Preview text');
  field.rows=Math.min(8,Math.max(2,Math.ceil(range.label.length/40)));
  field.maxLength=1200;
  field.value=range.label;
  const apply=button('Apply',()=>run(()=>{
    const changes=previewTextChange(range,field.value);
    return changes && {changes,selection:{anchor:range.from+changes.insert.length}};
  }));
  field.onkeydown=e=>{
    if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); apply.click(); }
  };
  actions.append(button('Cancel',()=>dlg.close()),apply);
  dlg.append(field,actions);
  dlg.showModal();
  dlg.style.margin='0';
  dlg.style.left=Math.max(6,Math.min(rect.left,innerWidth-dlg.offsetWidth-6))+'px';
  dlg.style.top=Math.max(6,Math.min(rect.top-30,innerHeight-dlg.offsetHeight-6))+'px';
  field.select();
}

export function editRenderedSlide({editor,from,enabled,notice,html}) {
  const source=editor.state.doc.toString();
  const slide=storyModel(source).slides.find(s=>s.from===from);
  if(!slide) return notice('Edit this heading in the source.');
  const {dlg,run}=popup(editor,enabled,'Edit slide');
  const edits=[], actions=element('footer');
  function field(name,value,change,range) {
    const label=element('label',name),input=element('input');
    input.setAttribute('aria-label',name);
    if (range) {
      Object.assign(input,{type:'range',min:range[0],max:range[1],step:range[2]});
      const output=element('output');
      input.oninput=()=>output.textContent=range[3](input.value);
      label.append(output);
    }
    input.value=value;
    const initial=input.value;input.oninput?.();
    label.append(input);dlg.append(label);
    edits.push(()=>initial!==input.value ? change(input.value) : null);
  }
  for (const node of [slide,...slide.claims,...slide.takeaways]) {
    let r;
    try {r=titleRange(source,node);} catch { continue; }
    field(node===slide?'Title':node.kind==='claim'?'Claim':'Takeaway',r.text,value=>{
      if (!value.trim() || /^\s*:{3,}/.test(value) || /[\r\n]/.test(value)) throw Error('Use a single line of text.');
      return {from:r.from,to:r.to,insert:value.trim()};
    });
  }
  const parsed=structure(source);
  const blocks=parsed.blocks.filter(b=>b.from>from && b.to<=slide.end);
  const privateBlock=node=>[...parsed.blocks,...parsed.unfinished].some(b=>
    b.from<node.to && b.to>node.from && (b.opaque || ['notes','source','sources','comment','agent-comment'].includes(b.role)));
  for (const b of blocks.filter(b=>b.role==='columns')) {
    if(privateBlock(b)) continue;
    const cols=blocks.filter(col=>col.role==='column' && col.from>b.from && col.to<b.to);
    const body=source.slice(b.startEnd,b.endFrom);
    const count=cols.length || (body.match(/^####\s/gm)||[]).length;
    if (![2,3].includes(count)) continue;
    const line=source.slice(b.from,b.startEnd);
    if (cols.some(col=>/\bwidth=/.test(source.slice(col.from,col.startEnd)))) {
      if (count!==2) continue;
      const widths=cols.map(col=>/\swidth="?(\d+(?:\.\d+)?)%"?(?=\s|\})/.exec(source.slice(col.from,col.startEnd)));
      if(widths.some(m=>!m) || Math.abs(Number(widths[0][1])+Number(widths[1][1])-100)>.1) continue;
      field('Columns',widths[0][1],value=>widths.map((m,i)=>{
        const from=cols[i].from+m.index+m[0].indexOf(m[1]);
        return {from,to:from+m[1].length,insert:String(i?100-Number(value):value)};
      }),[15,85,1,v=>v+'% / '+(100-v)+'%']);
      continue;
    }
    if (ratioLine(line,'2:1')===ratioLine(line,'1:2')) continue;
    const select=ratioSelect(line,count), initial=select.value;
    const label=element('label','Columns');
    label.append(select); dlg.append(label);
    edits.push(()=>initial===select.value ? null : {from:b.from,to:b.startEnd,insert:ratioLine(line,select.value)});
  }
  const tree=parser.parse(source);
  let images=0;
  tree.iterate({from,to:slide.end,enter(n){
    if(n.name!=='Image' || n.from<=from || n.to>slide.end || privateBlock(n) ||
       slide.takeaways.concat(slide.claims).some(h=>n.from>=h.from && n.to<=h.to)) return;
    const rest=source.slice(n.to,slide.end),attrs=/^\{[^{}\n]*\}/.exec(rest)?.[0];
    if (!/^[ \t]*\r?(?:\n|$)/.test(rest.slice(attrs?.length||0)) ||
        source.slice(source.lastIndexOf('\n',n.from)+1,n.from).trim()) return;
    const width=/\bwidth="?(\d+)%"?(?=\s|\})/.exec(attrs||'');
    if (attrs && /\b(?:width|height)=/.test(attrs) && (!width || /\bheight=/.test(attrs))) return;
    field('Image '+(++images)+' width',width?.[1]||100,pct=>({from:n.to,to:n.to+(attrs?.length||0),
      insert:width ? attrs.replace(width[0],'width='+pct+'%') : (attrs?attrs.slice(0,-1)+' ':'{')+'width='+pct+'%}'}),
      [15,100,1,v=>v+'%']);
  }});
  // Reorder only contiguous top-level prose. Never move paragraphs through
  // an image, layout boundary, code fence, table or continuation.
  const groups=[];
  for(let n=tree.topNode.firstChild;n && n.from<slide.end;n=n.nextSibling) {
    if(n.from<=from || n.to>slide.end || n.name!=='Paragraph' ||
       [...blocks,...parsed.unfinished].some(b=>n.from<b.to && n.to>b.from)) continue;
    const value=source.slice(n.from,n.to);
    if(/^\s*[:|<>#!]|[|]|!\[/.test(value)) continue;
    const group=groups.at(-1);
    const item={from:n.from,to:n.to,value};
    if(group && /^\s*$/.test(source.slice(group.at(-1).to,n.from))) group.push(item);
    else groups.push([item]);
  }
  for(const group of groups.filter(g=>g.length>1)) {
    const list=element('ol'),order=group.slice();
    list.className='paragraph-order';
    function paint(){
      list.replaceChildren(...order.map((item,i)=>{
        const row=element('li');
        row.append(element('span',item.value));
        for(const [step,icon,name] of [[-1,ArrowUp,'up'],[1,ArrowDown,'down']]) {
          const at=i+step;
          const move=button('',()=>{
            [order[at],order[i]]=[order[i],order[at]];
            compare.disabled=true;paint();list.children[at].querySelector('button:not(:disabled)')?.focus();
          });
          move.title='Move paragraph '+(i+1)+' '+name;move.setAttribute('aria-label',move.title);
          move.append(createElement(icon));move.disabled=!order[at];row.append(move);
        }
        return row;
      }));
    }
    paint();dlg.append(list);
    edits.push(()=>order.flatMap((item,i)=>item===group[i]?[]:[{from:group[i].from,to:group[i].to,insert:item.value}]));
  }
  const apply=button('Apply',()=>run(()=>{
    const changes=edits.flatMap(read=>read()).filter(Boolean).sort((a,b)=>a.from-b.from);
    if(changes.some((change,i)=>i && changes[i-1].to>change.from)) throw Error('Overlapping edits. Apply one change at a time.');
    if(changes.length) return {changes};
  }));
  const compare=button('Compare layouts',()=>{
    if(!enabled() || source!==editor.state.doc.toString()) return notice('Refresh Slides first.');
    dlg.close(); compareLayouts({editor,from,html,enabled,notice});
  });
  dlg.addEventListener('input',()=>{compare.disabled=true;});
  actions.append(compare,apply);dlg.append(actions);
  dlg.onkeydown=e=>{if(e.key==='Enter' && e.target.matches('input') && !e.isComposing) apply.click();};
  dlg.showModal();dlg.querySelector('input')?.focus();
}

const variants=['tight','ff-recompose','ff-simplify','ff-compact-table','ff-details','ff-differences','auto-layout'];
export function compareLayouts({editor,from,html,enabled,notice}) {
  const source=editor.state.doc.toString(), slides=storyModel(source).slides;
  const slide=slides.find(s=>s.from<=from && s.end>from) || slides[0];
  if(!slide || !html) return notice('Refresh Slides before comparing layouts.');
  const line=source.slice(slide.from,slide.to);
  if(!/^##\s/.test(line) || line.includes('\n') || line.includes('.skip-slide')) return notice('Select a visible Markdown slide title.');
  const attrs=/\s+\{([^{}]+)\}\s*$/.exec(line);
  const original=attrs?line.slice(0,attrs.index):line;
  const tokens=attrs?.[1].match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g)||[];
  const keep=tokens.filter(t=>!variants.includes(t.slice(1)) || t[0]!=='.');
  const options=[['Standard','standard'],['Compact','tight']];
  const body=source.slice(slide.to,slide.end);
  if (/^\s*(?:\||[-*+]\s|\d+\.\s|:{3,}\s+(?:columns|\{\.columns))/m.test(body)) options.push(['Auto fit','auto-layout']);
  if((body.match(/^\s*(?:[-*+]|\d+\.)\s+/gm)||[]).length>=3) options.push(['Two columns','ff-recompose']);
  if(/^\s*\|.*\|/m.test(body)) options.push(['Compact table','ff-compact-table'],['Differences','ff-differences'],['Expandable cells','ff-details']);
  if(/\*\*|:\s+|[.!?]\s+|<br/i.test(body)) options.push(['Summary + detail','ff-simplify']);
  const {dlg,run}=popup(editor,enabled,'Compare layouts');
  dlg.classList.add('layout-compare');
  const summary=element('div','Measuring the slide layouts...');
  summary.className='layout-summary';summary.setAttribute('role','status');dlg.append(summary);
  const grid=element('div');grid.className='layout-options';dlg.append(grid);
  const target={key:slide.key,level:2,occurrence:slides.filter(s=>s.from<slide.from && s.key===slide.key).length};
  const urls=[];
  dlg.addEventListener('close',()=>urls.forEach(url=>URL.revokeObjectURL(url)));
  const active=tokens.find(t=>t[0]==='.' && variants.includes(t.slice(1)))?.slice(1)||'standard';
  const results=[];
  function rank() {
    if (results.length!==options.length || results.some(o=>!o.report && !o.timeout)) return;
    const best=recommendLayout(results,active);
    summary.textContent=explainChoice(results,active,best);
    for (const entry of results) {
      if (entry.variant===best) {
        entry.item.classList.add('recommended');
        entry.badge.textContent=entry.variant===active?'Current · Recommended':'Recommended';
      }
    }
  }
  for(const [name,variant] of options) {
    const item=element('section'), frame=element('iframe');
    frame.title=name;frame.sandbox='allow-scripts';frame.referrerPolicy='no-referrer';
    frame.tabIndex=-1;
    const preview=previewHtml(html,'slides',{singleSlide:true,target,variant,variants});
    const url=URL.createObjectURL(new Blob([preview],{type:'text/html'})); urls.push(url);frame.src=url;
    const apply=button('Apply '+name,()=>run(()=>{
      const classes=variant==='standard'?keep:[...keep,'.'+variant];
      const insert=original+(classes.length?' {'+classes.join(' ')+'}':'');
      return {changes:{from:slide.from,to:slide.to,insert},selection:{anchor:slide.from}};
    }));
    apply.disabled=true;
    const message=element('small','Rendering'), badge=element('span',variant===active?'Current':'');
    const caption=element('header');
    caption.append(element('strong',name),badge);
    const entry={name,variant,item,badge};results.push(entry);
    function onReady(e) {
      if(e.source!==frame.contentWindow || !e.data?.layoutReport || entry.report || entry.timeout) return;
      entry.report=e.data.layoutReport;
      clearTimeout(deadline);
      const {available,measured}=entry.report;
      apply.disabled=!available || !measured || variant===active;
      message.textContent=layoutDescription(entry.report);
      rank();
    }
    window.addEventListener('message',onReady);
    const deadline=setTimeout(()=>{entry.timeout=true;message.textContent='Preview unavailable';rank();},15000);
    dlg.addEventListener('close',()=>{clearTimeout(deadline);window.removeEventListener('message',onReady);});
    apply.textContent='Apply';
    apply.hidden=variant===active;
    apply.setAttribute('aria-label','Apply '+name);
    item.append(caption,frame,message,apply);grid.append(item);
  }
  dlg.showModal();
}
