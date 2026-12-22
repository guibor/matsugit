import {createElement, Bold, Italic, Link, Pencil, Ellipsis, Pilcrow, Heading, List, Columns2,
  TextQuote, Code, LockKeyhole, Settings2, Table2, TextSelect, BookOpen} from 'lucide';
import {columnGroups} from './column-targets.mjs';
import {isolateHistory} from '@codemirror/commands';
import {formatProse, proseFormatEdit} from './prose-edit.mjs';
import {editingNote, headingLabel, inlineAt, textStyle, styleChange} from './formatted-edits.mjs';
import {roleDescription} from './role-help.mjs';
import {frontmatterLength} from './structure.mjs';

function styleName(level,slides) {
  if (!level) return 'Paragraph';
  return slides && ['','Section','Slide title','Claim','Body heading'][level] || 'Heading '+level;
}

function context(state, outline, columns, settingsEnd, slides) {
  const {doc}=state, sel=state.selection.main, line=doc.lineAt(sel.head);
  if (state.selection.ranges.length!==1 || doc.lineAt(sel.anchor).number!==line.number)
    return {label:'Multiple lines', icon:TextSelect, plain:true};
  if (line.from<settingsEnd) return {label:'Document settings',icon:Settings2,plain:true};
  if (outline.exportEnd?.from===line.from) return {label:'End of export',icon:LockKeyhole,plain:true};
  if (outline.literals.some(r=>line.from>=r.from && line.from<r.to))
    return {label:'Source text',icon:Code,plain:true};
  const block=outline.blocks.find(b=>b.from<=line.from && b.to>=line.from);
  if (block && [block.from,block.endFrom].includes(line.from))
    return {label:roleDescription(block.role,line.from===block.endFrom).label+' boundary',icon:LockKeyhole,plain:true};
  if (/^\s*\|/.test(line.text)) return {label:'Table',icon:Table2,plain:true};
  if (editingNote(state)) return {label:'Explanation text',icon:BookOpen,plain:true};
  const title=headingLabel(state,line), level=title && line.text.match(/#+/)[0].length;
  const spans=inlineAt(state);
  const link=spans.find(s=>s.type==='Link');
  const list=/^\s*(?:[-+*]|\d+[.)])\s/.test(line.text);
  let label='Paragraph', icon=Pilcrow;
  if (title) {
    label=styleName(level,slides);
    icon=Heading;
  } else if (list) {
    label='List item'; icon=List;
  } else if (/^\s*>/.test(line.text)) {
    label='Quote'; icon=TextQuote;
  }
  for (const group of columns) {
    const i=group.parts.findIndex(p=>p.from<=line.from && line.from<p.end);
    if (i===-1) continue;
    label=(i===0?'Left':i===group.parts.length-1?'Right':'Middle')+' column · '+(title?'Heading':label);
    icon=Columns2;
    break;
  }
  if (block && !['columns','comparison','column'].includes(block.role)) {
    const name=roleDescription(block.role).label;
    label=name.charAt(0).toUpperCase()+name.slice(1)+(title || list?' · '+label:'');
  }
  if (link) {
    label=(link.note?'Explanation':'Link')+' · '+label.replace(' · Paragraph','');
    icon=link.note?BookOpen:Link;
  }
  if (spans.some(s=>s.type==='InlineCode')) { label='Inline code · '+label; icon=Code; }
  const style=!block && label===styleName(level,slides) && textStyle(state,outline,settingsEnd);
  return {label,icon,title,spans,link,style};
}

export function formatContext({root,editor,enabled,format,actions,editPhrase}) {
  const item=name=>root.querySelector('#format-'+name);
  const role=item('role'), style=item('style');
  let current, timer, previous, columns, settingsEnd, choices;
  style.onchange=()=>{
    const change=styleChange(current.style,Number(style.value));
    if (!change || !enabled() || editor.state.readOnly) return;
    const {anchor,head}=editor.state.selection.main;
    const map=pos=>Math.max(pos,change.to)+change.insert.length-(change.to-change.from);
    editor.dispatch({changes:change,selection:{anchor:map(anchor),head:map(head)},userEvent:'input.format',
      annotations:isolateHistory.of('full'),scrollIntoView:true});
    editor.focus();
  };
  function show(label,icon) {
    const editable=!!current.style && icon!==LockKeyhole;
    style.hidden=!editable;
    if (editable) {
      const slides=format()==='slides', {level,keep}=current.style;
      const key=slides+':'+(keep||'');
      if (choices!==key) {
        choices=key;
        style.replaceChildren(...Array.from({length:7},(_,n)=>new Option(styleName(n,slides),String(n))));
        if (keep) {
          style.options[0].disabled=true;
          style.options[0].text='Paragraph ('+keep+')';
        }
      }
      style.value=String(level);
    }
    if (role.textContent===label) return;
    role.replaceChildren(createElement(icon),Object.assign(document.createElement('span'),{textContent:label}));
    role.title=label;
  }
  function control(name,icon,run) {
    const button=item(name);
    button.append(createElement(icon));
    button.onmousedown=e=>e.preventDefault();
    button.onclick=()=>{
      if (!enabled() || editor.state.readOnly) return;
      run();
    };
    return button;
  }
  const rename=control('rename',Pencil,()=>{
    const title=current.title;
    if (title) editor.dispatch({selection:{anchor:title.from,head:title.to},scrollIntoView:true});
    editor.focus();
  });
  const menu=control('actions',Ellipsis,actions);
  function changePhrase(action) {
    const l=current.link;
    if (l) editPhrase(action,{link:l,from:l.start,to:l.end,label:editor.state.sliceDoc(l.start,l.end)});
  }
  const link=control('link',Link,()=>changePhrase('edit-link'));
  const note=control('note',BookOpen,()=>changePhrase('edit-note'));
  const tools=[['bold',Bold,'**','StrongEmphasis','B'],['italic',Italic,'*','Emphasis','I']].map(([name,icon,mark,type,key])=>{
    const button=control(name,icon,()=>{formatProse(editor,mark);editor.focus();});
    button.title=(name==='bold'?'Bold':'Italic')+' ('+(/Mac|iPhone|iPad/.test(navigator.platform)?'Cmd':'Ctrl')+'+'+key+')';
    button.setAttribute('aria-keyshortcuts','Control+'+key+' Meta+'+key);
    return {button,mark,type};
  });
  function refresh(outline) {
    root.hidden=!outline;
    clearTimeout(timer);
    if (!outline) return;
    const {state}=editor;
    if (outline!==previous) {
      previous=outline;
      columns=columnGroups(outline);
      settingsEnd=frontmatterLength(state.doc.toString());
    }
    current=context(state,outline,columns,settingsEnd,format()==='slides');
    show(current.label,current.icon);
    rename.hidden=!current.title;
    link.hidden=!current.link?.url;
    note.hidden=!current.link?.note;
    menu.hidden=!!current.plain;
    note.disabled=link.disabled=rename.disabled=menu.disabled=state.readOnly;
    for (const {button,mark,type} of tools) {
      button.disabled=!!current.plain || !proseFormatEdit(state,mark);
      button.setAttribute('aria-pressed',String(!!current.spans?.some(s=>s.type===type)));
    }
  }
  function protect(message) {
    if (!current || root.hidden) return;
    clearTimeout(timer);
    show(message,LockKeyhole);
    timer=setTimeout(()=>show(current.label,current.icon),3200);
  }
  return {refresh,protect};
}
