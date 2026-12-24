import {createElement, Copy, X} from 'lucide';
import {intents, textScope, textRequest, textOptions, proposalChange} from './text-proposal.mjs';
import {applyBlock} from './block-actions.mjs';

// A selection review has no filesystem authority. It exchanges text with
// the current chat, and writes only to the same, unchanged editor document.
export function textAgent({editor,call,sender,enabled,identity,notice,compare}) {
  const el=name=>document.getElementById('text-agent-'+name);
  const dlg=el('dialog'), status=el('status'), intent=el('intent'), prompt=el('prompt');
  let doc, key, scope, ticket, issued, busy=false, poll, generation=0;
  for (const [id,[label]] of Object.entries(intents)) intent.add(new Option(label,id));
  el('close').append(createElement(X));el('copy').append(createElement(Copy));
  el('close').onclick=()=>dlg.close();
  dlg.addEventListener('cancel',e=>{if(busy) e.preventDefault();});
  dlg.addEventListener('close',()=>{stopWatching();editor.focus();});
  function stopWatching() {
    clearTimeout(poll);
    generation++;
  }
  function watch() {
    stopWatching();
    if (!ticket || !issued || !el('review').hidden || el('json').value) return;
    const current=generation, end=Date.now()+120000;
    async function read() {
      if (current!==generation || !dlg.open || Date.now()>end) return;
      if (!document.hidden && !busy) {
        try {
          const {plan}=await call('matsugit_story_review',{kind:'text',ticket});
          if (current!==generation || !dlg.open) return;
          if (plan && !busy) {
            guard();
            review(plan);
            return;
          }
        } catch {
          // A manual check or a pasted reply remains available after disconnect.
          return;
        }
      }
      if (current===generation) poll=setTimeout(read,Date.now()+105000<end?2000:5000);
    }
    poll=setTimeout(read,1000);
  }
  function guard() {
    if (!enabled() || identity()!==key || editor.state.doc!==doc || editor.state.readOnly)
      throw Error('The draft or file changed. Reselect the text. Nothing applied.');
  }
  function controls() {
    for (const node of dlg.querySelectorAll('button,select,input,textarea')) node.disabled=busy;
    intent.disabled=busy||issued;
    prompt.readOnly=issued;
    el('send').hidden=!sender();
    el('send').disabled=busy||issued;
    el('check').hidden=!ticket || !el('review').hidden;
    el('response').hidden=!issued;
  }
  function run(fn) {
    return async()=>{
      if (busy) return;
      busy=true; controls();
      try {guard(); await fn();}
      catch (error) {status.textContent=error.message;}
      finally {busy=false;controls();}
    };
  }
  function reset() {
    stopWatching();
    issued=false;ticket=null;
    el('request').hidden=el('review').hidden=true;
    el('json').value=el('request').value='';
    el('options').replaceChildren();
    status.textContent=sender()?'Only the selection and your instructions go to the current chat.':'Copy the request to your chat. No file changes.';
    controls();
  }
  function issue(copy) {
    return run(async()=>{
      const make=()=>textRequest(scope,intent.value,prompt.value,ticket);
      make();
      if(!ticket) {
        try {ticket=(await call('matsugit_story_review',{kind:'text'})).ticket;}
        catch { /* Pasted replies also work without a connected proposal tool. */ }
      }
      guard();
      const message=make();
      issued=true;
      if (copy) {
        try {await navigator.clipboard.writeText(message);status.textContent='Request copied. Nothing sent.';}
        catch {
          el('request').value=message;el('request').hidden=false;
          status.textContent='Select and copy the request.';
          requestAnimationFrame(()=>el('request').select());
        }
      } else {
        try {if ((await sender()(message))?.isError) throw Error();}
        catch {throw Error('Delivery unconfirmed. Check the chat before retrying.');}
        status.textContent='Sent to the current chat. Your draft has not changed.';
      }
      watch();
    });
  }
  function review(plan) {
    const choices=textOptions(plan);
    stopWatching();
    el('reason').textContent=plan.reason;
    const nodes=choices.map((value,i)=>{
      const row=document.createElement('label'), radio=document.createElement('input'), field=document.createElement('textarea');
      radio.type='radio';radio.name='suggestion';radio.checked=!i;
      radio.setAttribute('aria-label','Choose option '+(i+1));
      field.value=value;field.maxLength=1800;field.rows=Math.min(6,Math.max(2,value.split('\n').length,Math.ceil(value.length/62)));
      field.setAttribute('aria-label','Option '+(i+1));
      field.onfocus=()=>{radio.checked=true;};
      row.append(radio,field);
      return row;
    });
    el('options').replaceChildren(...nodes);
    el('review').hidden=false;
    el('check').hidden=true;
    el('apply').hidden=!choices.length;
    el('compare').hidden=!choices.length || !compare;
    status.textContent='Nothing applied.';
    if (dlg.open) el('reason').scrollIntoView({block:'nearest'});
  }
  el('send').onclick=issue(false);el('copy').onclick=issue(true);
  el('check').onclick=run(async()=>{
    stopWatching();
    const {plan}=await call('matsugit_story_review',{kind:'text',ticket});
    guard();
    if (!plan) throw Error('No reply yet. Check the chat or paste its response.');
    review(plan);
  });
  el('new').onclick=reset;
  el('reject').onclick=()=>{reset();dlg.close();};
  el('json').oninput=()=>{stopWatching();el('review').hidden=true;};
  el('preview').onclick=run(()=>{
    let plan;
    try {plan=JSON.parse(el('json').value.trim().replace(/^```(?:json)?\s*|\s*```$/g,''));}
    catch {throw Error('Paste the complete suggestion from chat. Nothing applied.');}
    review(plan);
  });
  function selected() {
    const value=el('options').querySelector('input:checked + textarea')?.value;
    return proposalChange(doc.toString(),scope,intent.value,value);
  }
  el('compare').onclick=run(()=>{
    const {from,to,insert}=selected(), before=doc.toString();
    return compare({before,after:before.slice(0,from)+insert+before.slice(to),
      at:from,labels:['Current draft','Proposed edit']});
  });
  el('apply').onclick=run(()=>{
    const changes=selected();
    applyBlock(editor,{changes,selection:{anchor:changes.from,head:changes.from+changes.insert.length}});
    doc=null; dlg.close(); notice('Updated the selection in your draft. Undo reverses it.');
  });
  return range=>{
    if (!enabled() || busy) return;
    try {
      const next=textScope(editor.state.doc.toString(),range);
      if(doc!==editor.state.doc || identity()!==key || next.from!==scope?.from || next.to!==scope?.to) {
        doc=editor.state.doc;key=identity();scope=next;reset();
        el('selection').textContent=scope.label;
        intent.querySelector('[value="diagram"]').disabled=!scope.flow;
        intent.value='shorten';prompt.value='';
      }
      controls();dlg.showModal();watch();(issued?el(el('check').hidden?'new':'check'):intent).focus();
    } catch(error) {notice(error.message);}
  };
}
