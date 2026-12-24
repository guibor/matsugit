import {createElement, ArrowUp, ArrowDown, ListFilter, X, Trash2, Eye} from 'lucide';
import {applyBlock} from './block-actions.mjs';
import {audienceSettings, audienceRows, audienceEdits} from './audiences.mjs';

export function audiencePicker({editor, enabled, isOrg, notice, preview, format}) {
  const el=name=>document.getElementById('audience-'+name);
  const dialog=el('dialog'), list=el('sections'), message=el('status'), name=el('name'), menu=el('menu');
  const choice=document.getElementById('export-audience');
  let doc, model, rows, items, exportDoc;
  for(const [id,icon] of [['close',X],['remove',Trash2],['story',ListFilter],['edit',ListFilter],['peek',Eye]])
    el(id).prepend(createElement(icon));
  function exportChoices(selected='') {
    exportDoc=null; el('summary').hidden=true;
    el('export').hidden=isOrg();
    choice.replaceChildren(new Option('Entire document',''));
    if (isOrg()) return;
    try {
      for (const key of audienceSettings(editor.state.doc.toString()).views.keys()) choice.add(new Option(key,key));
      if (selected) choice.value=selected;
    } catch (error) { el('edit').title=error.message; }
  }
  function describe() {
    exportDoc=null;
    const summary=el('summary');
    summary.hidden=!choice.value;
    if (summary.hidden) return;
    try {
      const source=editor.state.doc.toString(), refs=audienceSettings(source).views.get(choice.value);
      const labels=new Map(audienceRows(source).filter(r=>r.existing).map(r=>[r.id,r.label]));
      if (!refs?.length || refs.some(r=>!labels.has(r.id))) throw Error('One or more sections are missing. Check the view before exporting.');
      const lines=refs.map(r=>labels.get(r.id)+(r.brief?' (brief)':r.compact?' (compact)':''));
      el('included').textContent=lines.length+(lines.length===1?' section':' sections')+' included';
      el('review').replaceChildren(...lines.map(text=>Object.assign(document.createElement('li'),{textContent:text})));
      summary.open=true;
      exportDoc=editor.state.doc;
    } catch (error) {
      summary.hidden=true;document.getElementById('export-progress').textContent=error.message;
    }
  }
  function draw() {
    list.replaceChildren(...items.map((row,i)=>{
      const li=document.createElement('li'), label=document.createElement('label'), check=document.createElement('input');
      check.type='checkbox';check.checked=row.checked;check.onchange=()=>{row.checked=check.checked;detail.disabled=!row.checked;};
      label.append(check,document.createTextNode(row.label));
      const detail=document.createElement('select');
      detail.setAttribute('aria-label','Detail for '+row.label);
      detail.add(new Option('Full','full'));detail.add(new Option('Brief','brief'));
      detail.add(new Option('Compact','compact'));
      detail.value=row.brief?'brief':row.compact?'compact':'full'; detail.disabled=!row.checked;
      detail.title='Brief includes the claim and takeaway. Compact reduces slide spacing.';
      detail.onchange=()=>{row.brief=detail.value==='brief';row.compact=detail.value==='compact';};
      li.append(label,detail);
      for(const step of [-1,1]) {
        const move=document.createElement('button');
        move.type='button';move.title='Move '+row.label+(step===1?' down':' up');move.setAttribute('aria-label',move.title);
        move.append(createElement(step===1?ArrowDown:ArrowUp));
        move.disabled=!items[i+step];
        move.onclick=()=>{
          [items[i],items[i+step]]=[items[i+step],items[i]];
          draw();list.children[i+step].querySelector('input').focus();
        };
        li.append(move);
      }
      return li;
    }));
    message.textContent=items.length?'':'Add a level-two heading before the end of the export.';
  }
  function load() {
    const key=menu.value, refs=model.views.get(key)||[];
    name.value=key;name.readOnly=!!key;el('remove').hidden=!key;
    const chosen=new Set(refs.map(r=>r.id));
    items=[...refs.map(r=>({...rows.find(row=>row.id===r.id && row.existing),...r,checked:true})),
      ...rows.filter(row=>!chosen.has(row.id)).map(row=>({...row,checked:false}))];
    for (const row of items) if(!row.label) row.label='Missing: #'+row.id;
    draw();
    if(!key)name.focus();
  }
  function open(selected) {
    if (!enabled()) return;
    try {
      doc=editor.state.doc;
      const source=doc.toString();
      model=audienceSettings(source);rows=audienceRows(source);
      menu.replaceChildren(new Option('New view',''));
      for(const key of model.views.keys()) menu.add(new Option(key,key));
      menu.value=selected||'';
      dialog.showModal();load();
    } catch(error) {notice(error.message);}
  }
  function action(mode) {
    try {
      if (!enabled() || editor.state.doc!==doc) throw Error('The draft changed. Reopen Views.');
      const source=doc.toString(), key=name.value.trim();
      if(!menu.value && model.views.has(key)) throw Error('That view exists. Choose it from the list to edit it.');
      const changes=audienceEdits(source,key,mode==='remove'?null:items.filter(r=>r.checked));
      if (mode==='preview') {
        let text=source;
        for (const c of changes.reverse()) text=text.slice(0,c.from)+c.insert+text.slice(c.to??c.from);
        return preview({audience:key,format:format(),draft:text});
      }
      if (changes.some(c=>source.slice(c.from,c.to??c.from)!==c.insert))
        applyBlock(editor,{changes});
      dialog.close();
      if (document.getElementById('export-dialog').open) {
        exportChoices(mode==='remove'?'':key);
        choice.onchange();
      } else notice(mode==='remove'?'View removed from the draft.':'View saved in the draft. Choose it in Export.');
    } catch(error) {message.textContent=error.message;}
  }
  menu.onchange=load;
  el('close').onclick=()=>dialog.close();
  el('story').onclick=()=>open();
  el('edit').onclick=()=>open(choice.value);
  el('peek').onclick=()=>action('preview');
  el('remove').onclick=()=>action('remove');
  el('apply').onclick=()=>action('apply');
  return {exportChoices,describe,current:()=>exportDoc===editor.state.doc};
}
