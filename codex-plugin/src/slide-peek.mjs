import {createElement, X} from 'lucide';
import {previewHtml} from './preview.js';
import {storyModel} from './story-model.mjs';

async function readPreview({call,captured,active,current,status,setCancel,format='slides'}) {
  const owner=captured.session ? {session:captured.session} : {};
  let html = captured.html;
  if (!html) {
    let job = await call('matsugit_preview', {text:captured.text,name:captured.name,format,theme:captured.theme,
      ...(captured.audience?{audience:captured.audience}:{}),...owner});
    const id = job.job, stop = () => call('matsugit_preview_cancel',{job:id,...owner}).catch(() => {});
    if (!active()) { await stop(); return; }
    setCancel(stop);
    const deadline = Date.now() + 240_000;
    while (job.state === 'rendering') {
      if (!current()) throw Error('The draft changed. Close and reopen this slide for its latest version.');
      if (Date.now() > deadline) throw Error('Preview timed out. Close and try again.');
      status.textContent = job.phase || 'Rendering slide...';
      await new Promise(resolve => setTimeout(resolve,350));
      if (!active()) return;
      job = await call('matsugit_preview_status',{job:id,...owner});
    }
    if (job.state !== 'ready') throw Error(job.error || 'Preview unavailable.');
    if (captured.audience && job.audience!==captured.audience) throw Error('Update the workspace server before previewing a named view.');
    const parts = []; let offset = 0;
    while (true) {
      if (!active()) return;
      const part = await call('matsugit_preview_chunk',{job:id,format,offset,...owner});
      parts.push(part.chunk);
      if (part.next > 20 * 1024 * 1024 || (part.next <= offset && !part.done)) throw Error('Invalid preview response.');
      offset = part.next;
      if (part.done) break;
    }
    html = parts.join('');
  }
  if (!active()) return;
  if (!current()) throw Error('The draft changed. Close and reopen this slide for its latest version.');
  return html;
}

// Render the two snapshots sequentially: some hosts allow only one preview
// job per session. Never reuse patches from the workspace's live preview.
export async function compareVersions({call,snapshot,before,after,labels,indices=[0,0],slideNumbers,format='slides',at}) {
  const owner=snapshot(), dialog=document.createElement('dialog');
  dialog.className='version-compare';dialog.setAttribute('aria-label','Compare rendered versions');
  const header=document.createElement('header'),close=document.createElement('button');
  const grid=document.createElement('div'),status=document.createElement('p');
  close.type='button';close.title='Close comparison';close.setAttribute('aria-label',close.title);close.append(createElement(X));
  status.setAttribute('role','status');status.textContent='Rendering comparison...';
  header.append(status,close);dialog.append(header,grid);document.body.append(dialog);
  const urls=[];
  let cancel;
  close.onclick=()=>dialog.close();
  const active=()=>dialog.open;
  const current=()=>{
    const now=snapshot();
    return active() && owner.session===now.session && owner.name===now.name && owner.theme===now.theme && owner.text===now.text;
  };
  dialog.onclose=()=>{cancel?.();urls.forEach(url=>URL.revokeObjectURL(url));dialog.remove();};
  dialog.showModal();
  try {
    for(const [i,text] of [before,after].entries()) {
      const title=labels[i],part=document.createElement('section'),frame=document.createElement('iframe');
      const select=document.createElement('select'),token=crypto.randomUUID();
      part.append(Object.assign(document.createElement('strong'),{textContent:title}));grid.append(part);
      const org=owner.name.toLowerCase().endsWith('.org');
      const slides=format==='slides'?storyModel(text,org).slides.filter(s=>!text.slice(s.from,s.to).includes('.skip-slide')):[];
      const targets=slides.map((s,n)=>({key:s.key,level:2,occurrence:slides.slice(0,n).filter(h=>h.key===s.key).length}));
      if (slides.length) {
        select.setAttribute('aria-label',title+' slide');
        slides.forEach((s,n)=>select.add(new Option((n+1)+'. '+s.label,String(n))));
        select.selectedIndex=slideNumbers ? Math.max(0,slides.findIndex(s=>s.number===slideNumbers[i]))
          : Number.isInteger(at) ? Math.max(0,slides.findLastIndex(s=>s.from<=at))
          : Math.min(indices[i],slides.length-1);
        select.onchange=()=>frame.contentWindow.postMessage({matsugitPreview:token,targets:[targets[select.selectedIndex]]},'*');
        select.disabled=true;part.append(select);
      }
      const html=await readPreview({call,captured:{...owner,text,html:null},active,current,status,format,setCancel:stop=>{cancel=stop;}});
      if(!html || !current()) return;
      cancel=null;
      frame.title=title;frame.sandbox='allow-scripts';frame.referrerPolicy='no-referrer';
      const options={singleSlide:format==='slides',target:targets[select.selectedIndex]};
      if (Number.isInteger(at)) options.sourceLine=text.slice(0,at).split('\n').length;
      const url=URL.createObjectURL(new Blob([previewHtml(html,format,options,token)],{type:'text/html'}));
      urls.push(url);frame.onload=()=>{select.disabled=false;};frame.src=url;part.append(frame);
    }
    status.textContent='Rendered with the current theme and local assets';
  } catch(error) { if(active()) status.textContent=error.message; cancel?.();cancel=null; }
}

// A read-only view of the current draft. It never changes the main preview,
// editor selection, layout, file or undo history.
export function slidePeek({call, snapshot}) {
  const dialog = document.createElement('dialog'); dialog.id = 'slide-peek';
  dialog.setAttribute('aria-labelledby','slide-peek-title');
  const header = document.createElement('header'), title = document.createElement('strong');
  title.id = 'slide-peek-title';
  const close = document.createElement('button'); close.type = 'button';
  close.title = 'Close slide preview'; close.setAttribute('aria-label',close.title); close.append(createElement(X));
  const status = document.createElement('p'); status.setAttribute('role','status');
  const frame = document.createElement('iframe'); frame.title = 'Full slide preview'; frame.setAttribute('sandbox','allow-scripts');
  header.append(title,close); dialog.append(header,status,frame); document.body.append(dialog);
  let generation = 0, url = null, origin = null, cancel = null, target = null, token = '';
  function cleanup() {
    generation++; cancel?.(); cancel = null;
    frame.removeAttribute('src'); frame.hidden = true;
    if (url) URL.revokeObjectURL(url); url = null;
  }
  close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    cleanup(); origin?.focus({preventScroll:true});
  });
  window.addEventListener('message', event => {
    if (!dialog.open || event.source !== frame.contentWindow || event.data?.matsugitPreview !== token) return;
    if (event.data.presentExit) { dialog.close(); return; }
    if (event.data.matsugitReady && target) {
      frame.contentWindow.postMessage({matsugitPreview:token, targets:[target], presenting:true}, '*');
    }
  });
  return {close:() => dialog.open && dialog.close(), async open(node, {audience,format='slides',draft}={}) {
    cleanup(); origin = document.activeElement;
    const sequence = generation, captured = snapshot();
    target = audience ? null : {key:node.key, level:node.level, occurrence:node.occurrence};
    if (audience) {captured.audience=audience;captured.html=null;}
    token = crypto.randomUUID(); title.textContent = node.label;
    status.hidden = false; status.textContent = 'Preparing slide...';
    if (!dialog.open) dialog.showModal(); close.focus({preventScroll:true});
    const active = () => sequence === generation && dialog.open;
    const current = () => { const now = snapshot(); return active() && now.session === captured.session && now.text === captured.text && now.theme === captured.theme; };
    try {
      const html=await readPreview({call,captured:draft!=null?{...captured,text:draft,html:null}:captured,active,current,status,format,setCancel:stop=>{cancel=stop;}});
      if(!html || !current()) return;
      url = URL.createObjectURL(new Blob([previewHtml(html,format,audience?{}:{target,singleSlide:draft==null},token)],{type:'text/html'}));
      frame.src = url; frame.hidden = false; status.hidden = true;
    } catch (error) { if (active()) { status.hidden = false; status.textContent = error.message; cancel?.(); cancel = null; } }
  }};
}
