import {createElement, Sparkles, Copy, X} from 'lucide';
import {storyOutline, storyRequest, prepareStory} from './story-proposal.mjs';

export function storyAgent({snapshot, sender, call, read, apply, notice,compareSnapshots}) {
  const el = id => document.getElementById('story-agent' + (id ? '-'+id : ''));
  const dialog = el('dialog'), prompt = el('prompt'), status = el('status');
  let base, outline, ticket, prepared, busy = false, sent = false, issued = false;
  const same = now => base && now.key === base.key && now.text === base.text && now.etag === base.etag;
  function check() {
    const now = snapshot();
    if (!same(now) || !now.ready) throw Error('The draft or saved file changed. Nothing applied. Close and reopen Story review for the current outline.');
  }
  function controls() {
    el('send').disabled = busy || issued || !prompt.value.trim() || !sender();
    el('copy').disabled = busy || !prompt.value.trim();
    el('close').disabled = busy; prompt.readOnly = busy || issued;
    el('return').hidden = !issued;
    el('check').disabled = busy || !ticket;
    el('new').disabled = busy;
    el('preview').disabled = busy; el('apply').disabled = busy || !prepared;
    el('compare').disabled=busy || !prepared;
    for(const input of el('list').querySelectorAll('input')) input.disabled=busy;
    el('order').disabled=busy;
  }
  function run(fn) { return async () => {
    if (busy) return;
    busy = true; controls();
    try { check(); await fn(); } catch (e) { status.textContent = e.message; }
    finally { busy = false; controls(); }
  }; }
  function preview(plan) {
    prepared = null; el('review').hidden = true;
    const next = prepareStory(base.text, base.org, plan);
    el('reason').textContent = plan.reason;
    const order=el('order');
    order.checked=next.review.some((r,i)=>r.original!==i+1);
    order.parentElement.hidden=!order.checked;
    const choices=[];
    function update() {
      const slides=choices.map(({slide,use,field})=>use?.checked?{slide,title:field.value}:{slide});
      if(!order.checked) slides.sort((a,b)=>a.slide-b.slide);
      prepared=null;
      try {
        prepared=prepareStory(base.text,base.org,{reason:plan.reason,slides});
        status.textContent='Selected changes only. Nothing applied.';
      } catch(error) {status.textContent=error.message;}
      controls();
    }
    order.onchange=update;
    const rows = next.review.map((r,i) => {
      const li = document.createElement('li');
      const title=outline[r.original-1].title,choice={slide:r.original};choices.push(choice);
      li.textContent = (r.original === i+1 ? '' : 'From slide '+r.original+': ')+title;
      if (plan.slides[i].title!==undefined) {
        const label=document.createElement('label'),use=document.createElement('input'),field=document.createElement('input');
        use.type='checkbox';use.checked=true;use.setAttribute('aria-label','Use new title for slide '+r.original);
        field.type='text';field.maxLength=240;field.value=r.after;field.setAttribute('aria-label','New title for slide '+r.original);
        Object.assign(choice,{use,field});
        use.onchange=()=>{field.readOnly=!use.checked;update();};field.oninput=update;
        label.append(use,field);li.append(label);
      }
      return li;
    });
    el('list').replaceChildren(...rows);
    el('review').hidden = false; prepared = next;
    status.textContent = 'Proposed order and titles. Nothing applied.';
  }
  async function request() {
    if (!ticket) {
      try { ticket = (await call('matsugit_story_review', {})).ticket; } catch { /* Older hosts can exchange the proposal in chat. */ }
    }
    check();
    return storyRequest(outline, prompt.value, ticket || 'unavailable (return JSON in chat)');
  }
  el('').prepend(createElement(Sparkles)); el('close').append(createElement(X)); el('copy').append(createElement(Copy));
  el('').onclick = () => {
    try {
      const now = snapshot();
      if (!now.ready) throw Error('Finish the pending file or table review before reviewing the story.');
      if (!same(now)) {
        const next = storyOutline(now.text, now.org);
        outline = next.outline; base = now; ticket = prepared = null; sent = issued = false;
        el('request').hidden = el('review').hidden = true;
        el('json').value = prompt.value = '';
        el('outline').textContent = outline.map(s => s.slide+'. '+s.title+(s.claims ? '\n   '+s.claims : '')).join('\n');
        el('context').textContent = outline.length+' slides. Only the outline is sent. Your draft stays as it is.';
        status.textContent = sender() ? '' : 'Copy the request to your chat to ask for a proposal.';
      }
      controls(); dialog.showModal(); (issued ? el('check') : prompt).focus();
    } catch(e) { notice(e.message); }
  };
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  el('close').onclick = () => dialog.close();
  el('new').onclick = () => { dialog.close(); base = null; el('').click(); };
  prompt.oninput = controls;
  el('send').onclick = run(async () => {
    if (sent) return;
    const message = await request(), send = sender();
    if (!send) throw Error('Use Copy story request in this host.');
    issued = sent = true;
    try { if ((await send(message))?.isError) throw Error(); }
    catch { throw Error('Delivery unconfirmed. Check your chat before copying the request.'); }
    status.textContent = 'Sent. When the agent replies, choose Review proposal.';
  });
  el('copy').onclick = run(async () => {
    const message = await request(); issued = true;
    try { await navigator.clipboard.writeText(message); status.textContent = 'Request copied. Paste it in your chat.'; }
    catch { el('request').value = message; el('request').hidden = false; el('request').select(); status.textContent = 'Select and copy the request.'; }
  });
  el('check').onclick = run(async () => {
    const {plan} = await call('matsugit_story_review', {ticket}); check();
    if (!plan) throw Error('No proposal yet. Check the chat; a JSON reply can be pasted here.');
    preview(plan);
  });
  el('json').oninput = () => { prepared = null; el('review').hidden = true; controls(); };
  el('preview').onclick = run(() => preview(JSON.parse(el('json').value)));
  el('compare').onclick=run(()=>{
    if(!prepared) return;
    let after=base.text;
    for(const {from,to,insert} of [...prepared.changes].reverse()) after=after.slice(0,from)+insert+after.slice(to);
    // Follow a renamed slide through a reorder rather than comparing two
    // unrelated slides that happen to occupy the same position.
    let index=prepared.review.findIndex(r=>outline[r.original-1].title!==r.after);
    if(index<0) index=Math.max(0,prepared.review.findIndex((r,i)=>r.original!==i+1));
    return compareSnapshots({before:base.text,after,labels:['Current draft','Proposal'],
      slideNumbers:[prepared.review[index].original,index+1]});
  });
  el('apply').onclick = run(async () => {
    if (!prepared) return;
    const chosen=prepared;
    const disk = await read(); check();
    if(prepared!==chosen) throw Error('Selection changed. Review the proposal again.');
    if (disk.etag !== base.etag || disk.text !== base.saved) throw Error('The saved file changed. Refresh and review it first. Nothing applied.');
    apply(prepared.changes);
    base = null; dialog.close(); notice('Story updated in your draft. Undo reverses the whole proposal.');
  });
}
