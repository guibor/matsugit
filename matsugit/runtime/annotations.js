/* Native title remains the fallback when scripting is unavailable. */
(() => {
  const selector = 'span.hover-note[title],span.hover-note[data-ff-note],a.evidence[href^="#"]';
  let active, box, timeout;
  function prepare(el) {
    if (!el?.matches(selector) || el.parentElement?.closest('a,button') || !el.textContent.trim()) return;
    if (el.hasAttribute('title')) {
      el.dataset.ffNote = el.title;
      el.removeAttribute('title');
      el.tabIndex = 0;
    }
    return el.dataset.ffNote ? el : null;
  }
  function close() {
    clearTimeout(timeout);
    if (active && box) {
      const ids = (active.getAttribute('aria-describedby') || '').split(/\s+/).filter(s => s && s !== box.id);
      if (ids.length) active.setAttribute('aria-describedby', ids.join(' '));
      else active.removeAttribute('aria-describedby');
    }
    box?.remove(); box = active = null;
  }
  function show(el, description = el?.dataset.ffNote) {
    if (!el) return;
    clearTimeout(timeout);
    if (active === el && box) return;
    close(); active = el;
    box = document.createElement('div');
    box.id = 'matsugit-hover-description';
    while (document.getElementById(box.id)) box.id += '-note';
    box.className = 'ff-hover-description';
    box.setAttribute('role','tooltip');
    box.textContent = description;
    const ids = el.getAttribute('aria-describedby');
    el.setAttribute('aria-describedby', ids ? ids + ' ' + box.id : box.id);
    // Mount outside scaled slides, clipped cells and scrolling reading panes.
    (document.fullscreenElement || document.body).append(box);
    position();
    if (!box) return;
    box.onpointerenter = () => clearTimeout(timeout);
    box.onpointerleave = () => { if (document.activeElement !== active) close(); };
  }
  function position() {
    if (!active || !box) return;
    const r = active.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.width === 0) { close(); return; }
    box.style.left = Math.max(6, Math.min(r.left, innerWidth - b.width - 6)) + 'px';
    box.style.top = Math.max(6, r.bottom + b.height + 6 <= innerHeight ? r.bottom + 4 : r.top - b.height - 4) + 'px';
  }
  function init(root) {
    if (root.nodeType !== 1 && root !== document) return;
    prepare(root.matches?.(selector) ? root : null);
    root.querySelectorAll(selector).forEach(prepare);
    // On narrow screens Reveal can replace the entire deck after initialization.
    if (root.matches?.('.slides section')) initSection(root);
    root.querySelectorAll('.slides section').forEach(initSection);
  }
  function start() {
    init(document);
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) init(node);
      if (active && !active.isConnected) close();
    }).observe(document.body,{childList:true,subtree:true});
    const anchor = e => prepare(e.target.closest?.(selector));
    function hint(e) {
      const note = anchor(e);
      if (note) return show(note);
      const link = e.target.closest?.('a[href^="#"]');
      if (!link || link.closest('nav,.ff-reader,aside,header,.footer,.ff-callout')) return;
      const target = destination(link);
      if (!target || !link.closest('main,.slides,article')) return;
      const title = label(target);
      const intro = [...target.querySelectorAll('p')].find(p=>!p.closest('aside,.notes,.speaker-notes'))?.textContent.trim() || '';
      if (title) show(link, [title, intro.slice(0,180)+(intro.length>180?'...':'')].filter(Boolean).join('\n'));
    }
    document.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') hint(e); });
    document.addEventListener('pointerout', e => {
      if (!active || !active.contains(e.target) || active.contains(e.relatedTarget) || active === document.activeElement) return;
      timeout = setTimeout(close, 200);
    });
    document.addEventListener('focusin', e => { close(); hint(e); });
    document.addEventListener('focusout', e => { if (active === e.target) close(); });
    document.addEventListener('click', e => {
      const link = e.target.closest?.('a[href^="#"]');
      if (link && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && link.closest('main,article,.slides')
          && !link.closest('.ff-callout,.footnotes,nav,.ff-reader') && !link.matches('.anchorjs-link,.footnote-ref,.footnote-back')) {
        const target = destination(link);
        if (target && (link.classList.contains('evidence') || target.matches('section'))) {
          e.preventDefault(); e.stopPropagation(); close();
          if (link.classList.contains('evidence')) evidence(target, link);
          else jump(target,link);
          return;
        }
      }
      const el = anchor(e);
      if (el) { e.stopPropagation(); show(el); }
      else if (!box?.contains(e.target)) close();
    },true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && active) { e.preventDefault(); e.stopImmediatePropagation(); close(); }
    },true);
    document.addEventListener('slidechanged',close,true);
    document.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
    reader();
  }
  const make = (tag, text) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  function command(text, run) {
    const el = make('button', text);
    el.type = 'button'; el.onclick = run;
    return el;
  }
  const titleSelector = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const heading = node => node.matches(titleSelector) ? node : node.querySelector(titleSelector);
  const label = node => heading(node)?.textContent.trim() || '';
  function destination(link) {
    let id;
    try { id = decodeURIComponent(link.getAttribute('href').replace(/^#\/?/,'')); }
    catch { return null; }
    const node = document.getElementById(id);
    if (!node || node.closest('aside,.notes,.ff-reader,nav') || !node.closest('main,.slides,article')) return null;
    if (node.matches('section,figure,table,.ff-chart')) return node;
    if (node.matches(titleSelector)) return node.closest('section') || node;
    return null;
  }
  const host = () => document.fullscreenElement || document.body;
  let tools, back, modal, history = [];
  function locationOf(node) {
    const slide = node.closest('.slides section');
    if (slide && window.Reveal?.isReady()) return {slide, ...Reveal.getIndices()};
    return {x:scrollX,y:scrollY,hash:location.hash};
  }
  function jump(target,origin) {
    const current = window.Reveal?.getCurrentSlide?.() || origin;
    history.push({...locationOf(current), origin});
    if (history.length > 32) history.shift();
    back.hidden = false;
    const slide = target.closest('.slides section');
    if (slide && window.Reveal?.isReady()) {
      const i = Reveal.getIndices(slide);
      Reveal.slide(i.h,i.v);
    } else {
      for (let node=target;node;node=node.parentElement) {
        if (node.matches('details')) node.open = true;
      }
      if (target.id) location.hash = encodeURIComponent(target.id);
      target.scrollIntoView({block:'start'});
    }
  }
  function goBack() {
    const prev = history.pop();
    if (!prev) return;
    back.hidden = !history.length;
    if (prev.slide) window.Reveal?.slide(prev.h,prev.v,prev.f ?? -1);
    else {
      if (location.hash !== prev.hash) location.hash = prev.hash;
      requestAnimationFrame(()=>scrollTo(prev.x,prev.y));
    }
    prev.origin?.focus?.({preventScroll:true});
  }
  function panel(title,origin) {
    close();
    modal?.close();
    const dlg = make('dialog'), head = make('header'), body = make('div');
    dlg.className = 'ff-reader'; dlg.setAttribute('aria-label',title);
    head.append(make('strong',title),command('Close',()=>dlg.close()));
    body.className='ff-reader-body'; dlg.append(head,body);
    dlg.onclose=()=>{ dlg.remove(); if(modal===dlg){modal=null;origin?.focus?.({preventScroll:true});close();} };
    dlg.onkeydown=e=>e.stopPropagation();
    dlg.onclick=e=>{ e.stopPropagation(); if(e.target===dlg) dlg.close(); };
    host().append(dlg); modal=dlg; dlg.showModal();
    return {dlg,body,head};
  }
  // Only display rendered reading content. Never recreate interactive controls,
  // presenter notes, executable markup or a second copy of an anchor.
  function excerpt(target) {
    const copy = target.cloneNode(true);
    copy.querySelectorAll('section,aside,.notes,.speaker-notes,.footer,nav,script,style,template,iframe,form,object,embed,video,audio,button,link,meta,foreignObject').forEach(e=>e.remove());
    const title = heading(copy);
    if (title && title !== copy) title.remove();
    for (const el of [copy,...copy.querySelectorAll('*')]) {
      for (const a of [...el.attributes]) if (!['alt','colspan','rowspan','scope','dir','lang','viewBox','width','height','x','y','d','cx','cy','r','fill','stroke','points','transform','font-size','text-anchor'].includes(a.name)
          && !(a.name==='src' && el.tagName==='IMG' && /^(?:data:image\/|[^:]+$)/i.test(a.value))) el.removeAttribute(a.name);
    }
    if (!target.matches('section')) return copy;
    const body=make('div');
    body.append(...copy.childNodes);
    return body;
  }
  function evidence(target,link) {
    const {dlg,body,head} = panel(label(target)||link.textContent,link);
    if (link.dataset.ffNote) body.append(make('p',link.dataset.ffNote));
    body.append(excerpt(target));
    head.insertBefore(command('Go to source',()=>{dlg.close();jump(target,link);}),head.lastChild);
  }
  function explore() {
    const {dlg,head,body} = panel('Find',document.activeElement);
    const input=make('input'), list=make('div'), glossary=command('Glossary',()=>{
      glossary.setAttribute('aria-pressed',String(glossary.getAttribute('aria-pressed')!=='true'));
      paint(); input.focus();
    });
    glossary.setAttribute('aria-pressed','false');
    input.type='search'; input.placeholder='Search titles, text and explanations'; input.setAttribute('aria-label','Search this file');
    head.insertBefore(glossary,head.lastChild); body.append(input,list);
    const content=document.querySelector('.reveal .slides,main,article') || document.body;
    const entries=[], terms=[];
    for (const el of content.querySelectorAll('section[id],h1[id],h2[id],h3[id],h4[id],figure[id],table[id],.ff-chart[id],[data-ff-note]')) {
      if (el.closest('aside,.notes,.speaker-notes,.ff-reader,nav,.footer')) continue;
      if (el.dataset.ffNote) {
        terms.push({el,title:el.textContent.trim(),text:el.dataset.ffNote});
      } else {
        const title=label(el)||el.querySelector('caption,figcaption')?.textContent.trim()||el.id;
        const text=Array.from(el.querySelectorAll('p,li,th,td,figcaption'),n=>
          !n.closest('aside,.notes') && n.closest('section')===el.closest('section') ? n.textContent : '').join(' ').trim();
        entries.push({el,title,text});
      }
    }
    terms.sort((a,b)=>a.title.localeCompare(b.title));
    const all=entries.concat(terms);
    function paint() {
      list.replaceChildren();
      const needle=input.value.toLocaleLowerCase().trim();
      const items=glossary.getAttribute('aria-pressed')==='true' ? terms : all;
      for (const {el,title,text} of items) {
        const at=text.toLocaleLowerCase().indexOf(needle);
        if (at<0 && !title.toLocaleLowerCase().includes(needle)) continue;
        const button=command(title,()=>{
          dlg.close(); jump(el,tools.querySelector('button:last-child'));
          if (el.dataset.ffNote) requestAnimationFrame(()=>el.focus({preventScroll:true}));
        });
        const start=Math.max(0,at-36);
        if (text) button.append(make('small',(start?'...':'')+text.slice(start,start+150)+(text.length>start+150?'...':'')));
        const row=make('div');row.append(button);
        if (el.id && /^https?:$/.test(location.protocol)) {
          const url=new URL(location.href);
          url.hash=(el.closest('.slides')?'/':'')+el.id;
          const link=make('a','Copy link'); link.href=url.href;
          link.setAttribute('aria-label','Copy link to '+title);
          link.onclick=async e=>{
            if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey) return;
            e.preventDefault();
            try {
              await navigator.clipboard.writeText(url.href);
              link.textContent='Copied';
              setTimeout(()=>{link.textContent='Copy link';},1600);
            } catch {
              const field=make('input');
              field.readOnly=true; field.value=url.href; field.setAttribute('aria-label','Link to '+title);
              row.after(field);field.select();field.onblur=()=>field.remove();
            }
          };
          row.append(link);
        }
        list.append(row);
      }
      if (!list.childElementCount) list.append(make('p',needle?'No matches':'No explanations in this view.'));
    }
    input.oninput=paint;
    input.onkeydown=e=>{ if(e.key==='Enter' && !e.isComposing) { e.preventDefault();list.querySelector('button')?.click(); } };
    paint();input.focus();
  }
  function initSection(group) {
    if (group.id) {
      let index=0;
      for (const el of group.querySelectorAll('table,figure')) {
        if(el.closest('section')!==group || el.closest('aside,.notes')) continue;
        const id=group.id+'-exhibit-'+(++index);
        if(!el.id && !document.getElementById(id)) el.id=id;
      }
    }
    if (group.closest('.slides')) project(group);
  }
  function inspectTable(original,origin) {
    const {body,dlg}=panel(original.caption?.textContent.trim() || 'Explore table',origin);
    dlg.classList.add('ff-inspector');
    const table=excerpt(original);
    const rows=[...table.tBodies].flatMap(group=>[...group.rows]);
    const headings=table.tHead?.rows[0];
    // A row in a merged region is not an independent record. Keep its
    // geometry and full text intact instead of sorting/filtering fragments.
    const simple=headings && headings.cells.length && table.tHead.rows.length===1 &&
      table.tBodies.length===1 && !table.tFoot && !table.querySelector('table') &&
      [...table.rows].every(row=>row.cells.length===headings.cells.length &&
        [...row.cells].every(cell=>cell.rowSpan===1 && cell.colSpan===1));
    if (simple) {
      const input=make('input'),count=make('small'),columns=make('details');
      columns.append(make('summary','Columns'));
      input.type='search'; input.placeholder='Filter rows'; input.setAttribute('aria-label','Filter rows');
      count.setAttribute('role','status');
      const text=rows.map(row=>row.textContent.toLowerCase());
      input.oninput=()=>{
        let n=0;
        const term=input.value.trim().toLowerCase();
        rows.forEach((row,i)=>{row.hidden=!text[i].includes(term);if(!row.hidden)n++;});
        count.textContent=n+' of '+rows.length+' rows';
      };
      input.oninput();
      const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
      for(const [i,cell] of [...headings.cells].entries()){
        const title=cell.textContent.trim()||'Column '+(i+1);
        const label=make('label'),box=make('input');
        box.type='checkbox';box.checked=true;label.append(box,' '+title);columns.append(label);
        box.onchange=()=>{
          if(!columns.querySelector('input:checked')) box.checked=true;
          for(const row of table.rows) row.cells[i].hidden=!box.checked;
        };
        const sort=command(title,()=>{
          const direction=cell.getAttribute('aria-sort')==='ascending'?-1:1;
          for(const h of headings.cells) h.removeAttribute('aria-sort');
          cell.setAttribute('aria-sort',direction===1?'ascending':'descending');
          const ordered=rows.slice().sort((a,b)=>direction*collator.compare(a.cells[i].textContent.trim(),b.cells[i].textContent.trim()));
          table.tBodies[0].append(...ordered);
        });
        sort.title='Sort by '+title; cell.replaceChildren(sort);
      }
      body.append(input,count,columns);
    }
    table.querySelectorAll('colgroup').forEach(group=>group.remove());
    const wrap=make('div');wrap.className='ff-inspect-scroll';wrap.append(table);body.append(wrap);
    body.querySelector('input')?.focus();
  }
  function inspectImages(images,origin) {
    const pair=images.length===2;
    const {body,dlg}=panel(pair?'Compare images':images[0].alt||'Image',origin);
    dlg.classList.add('ff-inspector');
    const stage=make('div');stage.className=pair?'ff-wipe':'ff-inspect-scroll';
    for(const image of images) {
      const copy=make('img');copy.alt=image.alt;
      copy.src=image.currentSrc||image.getAttribute('src')||image.dataset.src;
      stage.append(copy);
    }
    const control=make('input'),label=make('label');
    control.type='range';control.min=pair?0:100;control.max=pair?100:400;control.value=pair?50:100;
    control.setAttribute('aria-label',pair?'Comparison position':'Zoom');
    control.oninput=()=>{
      const percent=control.value+'%';
      control.setAttribute('aria-valuetext',percent);
      if(pair) stage.style.setProperty('--ff-cut',percent);
      else {stage.firstChild.style.maxWidth='none';stage.firstChild.style.width=percent;}
    };
    control.oninput();
    label.append(pair?(images[0].alt||'First')+' / '+(images[1].alt||'Second'):'Zoom',control);
    body.append(label,stage);control.focus();
  }
  function exhibits() {
    const root=window.Reveal?.getCurrentSlide?.() || document.querySelector('main,article');
    return root ? [...root.querySelectorAll('table,img')].filter(el=>
      !el.closest('aside,.notes,.speaker-notes,nav,.footer,header,.ff-reader,.slide-logo,[aria-hidden=true]') &&
      !el.parentElement.closest('table') && !el.matches('[role=presentation]')) : [];
  }
  function inspect() {
    const items=exhibits(),images=items.filter(el=>el.tagName==='IMG'),origin=document.activeElement;
    const open=el=>el.tagName==='IMG'?inspectImages([el],origin):inspectTable(el,origin);
    if(items.length===1) return open(items[0]);
    const {body}=panel('Tables and images',origin);
    if(!items.length) body.append(make('p','No tables or images here.'));
    if(images.length===2) body.append(command('Compare images',()=>inspectImages(images,origin)));
    for(const [i,el] of items.entries()) {
      const title=el.alt || el.caption?.textContent || el.closest('figure')?.querySelector('figcaption')?.textContent ||
        el.querySelector('thead')?.textContent.trim().replace(/\s+/g,' ') || label(el.closest('section')||el);
      const row=make('p');row.append(command((i+1)+'. '+(title||el.tagName).slice(0,100),()=>open(el)));body.append(row);
    }
  }
  // Lucide 0.468.0 (ISC): ArrowLeft, ScanEye and Search. Inline for offline HTML.
  // Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as
  // part of Feather (MIT). All other copyright (c) held by Lucide Contributors 2022.
  // Permission to use, copy, modify, and/or distribute this software for any
  // purpose with or without fee is hereby granted, provided that the above
  // copyright notice and this permission notice appear in all copies.
  // THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
  // WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
  // MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
  // ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
  // WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
  // ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
  // OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
  const icons={
    Back:'<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    Inspect:'<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/>'+
      '<path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>'+
      '<circle cx="12" cy="12" r="1"/><path d="M18.944 12.33a1 1 0 0 0 0-.66 7.5 7.5 0 0 0-13.888 0 1 1 0 0 0 0 .66 7.5 7.5 0 0 0 13.888 0"/>',
    Find:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'
  };
  function readerButton(name, hint, run) {
    const button=command('',e=>{e.stopPropagation();run();});
    button.title=hint;
    button.setAttribute('aria-label',name);
    button.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>';
    return button;
  }
  function dockReader() {
    // Never float over the outline, title or the first row of a table.
    const deck=document.querySelector('.reveal .slides');
    const root=host();
    let slot;
    if (deck) {
      // Quarto moves the footer on ready and can replace it between slides.
      slot=document.querySelector('.reveal > .footer:not(.footer-default)') ||
        document.querySelector('.reveal > .footer-default');
    } else {
      slot=document.querySelector('.matsugit-nav,.me-doc-meta');
    }
    if (!slot || !root.contains(slot) || !slot.getClientRects().length) slot=null;
    tools.classList.toggle('ff-reader-bottom',!!deck && !slot);
    const parent=slot || (deck ? root : root.querySelector('main,article') || root);
    if (tools.parentElement===parent) return;
    if (slot && !deck) slot.append(tools);
    else parent.prepend(tools);
  }
  function reader() {
    document.querySelectorAll('main section[id],article section[id]').forEach(initSection);
    function exhibit(){
      let id;
      try {id=decodeURIComponent(location.hash.replace(/^#\/?/,''));} catch {return;}
      const el=document.getElementById(id);
      if(!el?.matches('table,figure,.ff-chart')) return;
      const slide=el.closest('.slides section');
      if (slide && window.Reveal?.isReady()) {
        const p=Reveal.getIndices(slide); Reveal.slide(p.h,p.v);
      } else if(!slide) el.scrollIntoView({block:'center'});
    }
    window.addEventListener('hashchange',exhibit);
    window.addEventListener('load',exhibit);
    document.addEventListener('ready',exhibit,true);
    window.matsugitProject = project;
    tools=make('div');tools.className='ff-reader-tools';tools.setAttribute('role','group');
    tools.setAttribute('aria-label','Explore this file');
    back=readerButton('Back','Back to previous location (Esc)',goBack);back.hidden=true;
    const inspectButton=readerButton('Inspect','Inspect tables and images',inspect);
    const find=readerButton('Find','Find in this file (/)',explore);
    find.setAttribute('aria-keyshortcuts','/');
    tools.append(back,inspectButton,find);
    const refresh=()=>{
      inspectButton.hidden=!exhibits().length;
      dockReader();
    };
    refresh();
    window.addEventListener('load',refresh);
    document.addEventListener('ready',()=>requestAnimationFrame(refresh),true);
    document.addEventListener('slidechanged',()=>requestAnimationFrame(refresh),true);
    document.addEventListener('fullscreenchange',refresh);
    document.addEventListener('keydown',e=>{
      if (modal || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
      if (e.key==='/' || (e.key==='Escape' && !active && history.length)) {
        e.preventDefault(); e.stopPropagation();
        if (e.key==='/') explore(); else goBack();
      }
    },true);
  }
  // Hide only optional detail on explicitly marked slides. Keep the original DOM
  // for print, assistive technology, search and subsequent editor patches.
  function project(slide) {
    if(!slide) return;
    for (const item of slide.querySelectorAll('.ff-condensed')) {
      item.classList.remove('ff-condensed'); item.querySelector(':scope > .ff-expand')?.remove();
      for (const child of item.querySelectorAll(':scope > .ff-full-text')) child.replaceWith(...child.childNodes);
    }
    for (const row of slide.querySelectorAll('.ff-diff-row')) row.classList.remove('ff-diff-row');
    if (slide.matches('.ff-differences')) {
      for(const row of slide.querySelectorAll('tbody tr')) {
        const cells=Array.from(row.cells);
        if (cells.length<3 || cells.some(c=>c.rowSpan!==1 || c.colSpan!==1)) continue;
        if(new Set(cells.slice(1).map(c=>c.textContent.trim().replace(/\s+/g,' '))).size>1)
          row.classList.add('ff-diff-row');
      }
    }
    const targets=[];
    if (slide.matches('.ff-simplify')) targets.push(...slide.querySelectorAll('li, .ff-body > p, .me-body > p'));
    if (slide.matches('.ff-details,.ff-simplify')) targets.push(...slide.querySelectorAll('tbody td:not(:first-child)'));
    for(const el of targets) {
      if (el.closest('aside,.notes,.source,.takeaway,.ff-takeaway,.me-takeaway') ||
          el.querySelector('a,img,svg,code,button,ul,ol,.hover-note,.fragment,video,math')) continue;
      const readable=el.cloneNode(true);
      readable.querySelectorAll('br').forEach(br=>br.replaceWith('\n'));
      const full=readable.textContent.trim(), lead=el.querySelector(':scope > strong:first-child')?.textContent.trim();
      const short=(lead && full.startsWith(lead) ? lead : full.split(/\n|:\s+|(?<=[.!?])\s+/)[0]).trim();
      if (!short || short.length>110 || full.length-short.length<10) continue;
      const open=command(short.replace(/[.:]$/,''),e=>{
        e.stopPropagation();
        const {body}=panel(label(slide)||'Details',open);
        const p=make('p',full);p.style.whiteSpace='pre-line';body.append(p);
      });
      open.className='ff-expand'; open.setAttribute('aria-label','Show details: '+short);
      for (const node of [...el.childNodes]) if(node.nodeType===3) node.replaceWith(Object.assign(make('span',node.data),{className:'ff-full-text'}));
      el.append(open); el.classList.add('ff-condensed');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();

/* Named evidence, not authored pixel coordinates. Numbered notes work without JS. */
(() => {
  "use strict";
  const ns = "http://www.w3.org/2000/svg";
  let queued = false;
  function svgElement(name, attrs) {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }
  function draw() {
    queued = false;
    document.querySelectorAll(".ff-annotated").forEach((group, index) => {
      group.querySelector(":scope > .ff-annotation-lines")?.remove();
      const rect = group.getBoundingClientRect();
      if (!rect.width || !rect.height || !group.clientWidth || !group.clientHeight) return;
      const evidence = group.querySelector(":scope > .ff-evidence");
      const rail = group.querySelector(":scope > .ff-callouts");
      if (!evidence || !rail || rail.getBoundingClientRect().left <= evidence.getBoundingClientRect().right) return;
      const scaleX = rect.width / group.clientWidth, scaleY = rect.height / group.clientHeight;
      const svg = svgElement("svg", {class: "ff-annotation-lines", "aria-hidden": "true",
        viewBox: `0 0 ${group.clientWidth} ${group.clientHeight}`, focusable: "false"});
      const defs = svgElement("defs", {});
      const markerId = `ff-pointer-${index}`;
      const marker = svgElement("marker", {id: markerId, viewBox: "0 0 10 10", refX: "9", refY: "5",
        markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse"});
      marker.append(svgElement("path", {d: "M 0 0 L 10 5 L 0 10 z", fill: "currentColor"}));
      defs.append(marker); svg.append(defs);
      for (const note of rail.querySelectorAll(":scope > .ff-callout")) {
        const target = [...evidence.querySelectorAll("[id]"), evidence].find(el => el.id === note.dataset.target);
        if (!target) continue;
        const a = note.getBoundingClientRect(), b = target.getBoundingClientRect();
        if (!b.width || !b.height) continue;
        const sx = (a.left - rect.left) / scaleX - 6;
        const sy = (a.top + Math.min(a.height / 2, 20 * scaleY) - rect.top) / scaleY;
        const ex = (b.right - rect.left) / scaleX + 5;
        const ey = (b.top + b.height / 2 - rect.top) / scaleY;
        if (sx <= ex) continue;
        const bend = Math.min(36, (sx - ex) / 2);
        svg.append(svgElement("path", {d: `M ${sx} ${sy} C ${sx-bend} ${sy}, ${ex+bend} ${ey}, ${ex} ${ey}`,
          fill: "none", stroke: "currentColor", "stroke-width": "1.5", "marker-end": `url(#${markerId})`}));
      }
      group.append(svg);
    });
  }
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(draw);
  }
  function start() {
    const groups = [...document.querySelectorAll(".ff-annotated")];
    if (!groups.length) return;
    const observer = window.ResizeObserver ? new ResizeObserver(schedule) : null;
    groups.forEach(group => {
      observer?.observe(group);
      group.querySelectorAll(".ff-annotation-target,.ff-callout").forEach(el => observer?.observe(el));
      group.querySelectorAll("img").forEach(img => img.addEventListener("load", schedule));
      group.querySelectorAll(".ff-callout-number").forEach(link => {
        link.addEventListener("click", event => {
          if (!group.closest(".reveal")) return;
          // Reveal rewrites fragment links as slide routes; these targets are evidence, not slides.
          const targetId = link.closest(".ff-callout").dataset.target;
          const target = [...group.querySelectorAll(".ff-annotation-target")].find(el => el.id === targetId);
          if (!target) return;
          event.preventDefault(); event.stopPropagation();
          target.setAttribute("tabindex", "-1");
          target.focus({preventScroll:true});
        });
      });
    });
    for (const event of ["ready", "slidechanged", "slidetransitionend", "resize", "scrollviewchange"])
      window.Reveal?.on(event, schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("beforeprint", draw);
    document.fonts?.ready.then(schedule);
    schedule();
  }
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, {once:true});
})();
