import {isolateHistory} from '@codemirror/commands';
import {createElement, X} from 'lucide';
import {destinations, sectionReference} from './section-reference.mjs';
import {structure} from './structure.mjs';
import {storyModel} from './story-model.mjs';
import {layoutControl} from './layout-edit.mjs';
import {previewHtml} from './preview.js';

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
  const {dlg,run}=popup(editor,enabled,explain?'Explain':comment?'Comment':'Link to web page');
  const field=element(comment?'textarea':'input'), target=element('select'), actions=element('footer');
  field.placeholder=comment?'Review request':explain?'Short explanation':'https://';
  field.setAttribute('aria-label',field.placeholder);
  field.maxLength=comment?2000:explain?400:2048;
  dlg.append(element('blockquote',label),field);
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
  const apply=button(comment?'Add comment':explain?'Add explanation':'Add link',()=>run(()=>{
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
    if(action==='link') {
      if(!/^https?:\/\//i.test(value) || /[\s<>"\\]/.test(value) || !URL.canParse(value)) throw Error('Use a full http or https URL.');
      return {changes:{from,to,insert:'['+label+'](<'+value+'>)'}};
    }
    const title=value.replaceAll('\\','\\\\').replaceAll('"','\\"');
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

const variants=['tight','ff-recompose','ff-simplify','ff-compact-table','ff-details','ff-differences'];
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
  if((body.match(/^\s*(?:[-*+]|\d+\.)\s+/gm)||[]).length>=3) options.push(['Two columns','ff-recompose']);
  if(/^\s*\|.*\|/m.test(body)) options.push(['Compact table','ff-compact-table'],['Differences','ff-differences'],['Expandable cells','ff-details']);
  if(/\*\*|:\s+|[.!?]\s+|<br/i.test(body)) options.push(['Summary + detail','ff-simplify']);
  const {dlg,run}=popup(editor,enabled,'Compare layouts');
  dlg.classList.add('layout-compare');
  const grid=element('div');grid.className='layout-options';dlg.append(grid);
  const target={key:slide.key,level:2,occurrence:slides.filter(s=>s.from<slide.from && s.key===slide.key).length};
  const urls=[];
  dlg.addEventListener('close',()=>urls.forEach(url=>URL.revokeObjectURL(url)));
  const active=tokens.find(t=>t[0]==='.' && variants.includes(t.slice(1)))?.slice(1)||'standard';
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
    const message=element('small','Rendering');
    function onReady(e) {
      if(e.source!==frame.contentWindow || !e.data?.layoutReport) return;
      const {available,overflow}=e.data.layoutReport;
      message.textContent=!available?'Not applicable':overflow?'Still overflows':variant===active?'Current':'';
      apply.disabled=!available || variant===active;
    }
    window.addEventListener('message',onReady);
    dlg.addEventListener('close',()=>window.removeEventListener('message',onReady));
    item.append(frame,apply,message);grid.append(item);
  }
  dlg.showModal();
}
