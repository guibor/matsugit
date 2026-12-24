function ephemeralStorage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try { void window[name].length; }
    catch {
      const values = new Map();
      Object.defineProperty(window, name, {value: {
        get length() { return values.size; },
        key(index) { return [...values.keys()][index] ?? null; },
        getItem(key) { return values.get(String(key)) ?? null; },
        setItem(key, value) { values.set(String(key), String(value)); },
        removeItem(key) { values.delete(String(key)); },
        clear() { values.clear(); },
      }});
    }
  }
}
import {headingKey} from './structure.mjs';

export function applyChanges(document, changes) {
  if (!Array.isArray(changes)) throw Error('Invalid preview patch');
  const markers = new Map(), walker = document.createTreeWalker(document, 128);
  while (walker.nextNode()) {
    const match = /^ff-preview-(start|end):(ffp-\d+)$/.exec(walker.currentNode.data);
    if (match) { const key = match[1] + ':' + match[2]; markers.set(key, [...(markers.get(key) || []), walker.currentNode]); }
  }
  const updates = changes.map(({id, html, origin}) => {
    if (!/^ffp-\d+$/.test(id) || typeof html !== 'string') throw Error('Invalid preview region');
    const matches = document.querySelectorAll(`[data-ff-preview="${id}"]`);
    const start = markers.get('start:' + id) || [], end = markers.get('end:' + id) || [];
    if (!(matches.length === 1 && !start.length && !end.length)
        && !(matches.length === 0 && start.length === 1 && end.length === 1
          && start[0].parentNode === end[0].parentNode && (start[0].compareDocumentPosition(end[0]) & 4))) {
      throw Error('Preview region changed; rebuilding');
    }
    const template = document.createElement('template'); template.innerHTML = html;
    for (const el of template.content.querySelectorAll('*')) {
      if (!['A', 'EM', 'STRONG', 'S', 'DEL', 'SUP', 'SUB', 'U', 'SPAN', 'BR'].includes(el.tagName)) throw Error('Unsupported preview markup');
      for (const attr of el.attributes) {
        if (!['href', 'title', 'class'].includes(attr.name)) throw Error('Unsupported preview attribute');
        if (attr.name === 'href' && !/^(https?:\/\/|mailto:|tel:|#)/.test(attr.value)) throw Error('Unsupported preview link');
      }
    }
    return {el: matches[0], start: start[0], end: end[0], content: template.content, origin};
  });
  // Validate the entire patch before mutating any region.
  const slides = new Set();
  for (const {el, start, end, content, origin} of updates) {
    slides.add((el || start.parentElement).closest('section'));
    if (el) {
      el.replaceChildren(content);
      if (origin===null) delete el.dataset.ffOrigin;
      else if (origin!==undefined) el.dataset.ffOrigin=origin;
    }
    else {
      const range = document.createRange(); range.setStartAfter(start); range.setEndBefore(end);
      range.deleteContents(); range.insertNode(content);
    }
  }
  for (const slide of slides) document.defaultView?.matsugitProject?.(slide);
  return slides;
}

// Keep one inert, unmodified-by-Reveal document per format. Only a remount,
// slide inspector or Story preview needs the complete HTML string again.
export function previewBuffer() {
  const html = {}, mirrors = new Map();
  function replace(format, text) {
    const item = {text};
    mirrors.set(format,item);
    Object.defineProperty(html,format,{enumerable:true,configurable:true,get() {
      return item.text ??= '<!doctype html>' + item.parsed.documentElement.outerHTML;
    }});
  }
  function patch(format, changes, indexed) {
    const item=mirrors.get(format);
    if (!item) throw Error('Preview base expired');
    item.parsed ??= new DOMParser().parseFromString(item.text, 'text/html');
    applyChanges(item.parsed,changes);
    if (changes.length) item.text=null;
    indexed(item.parsed);
  }
  return {html,replace,patch};
}

function navigation(format, position, token, headingKey, base, applyChanges) {
  let lastInput = 0, suppressUntil = 0, currentTarget;
  let presenting = !!position.singleSlide;
  document.documentElement.classList.toggle('matsugit-editable-slide',format==='slides' && !presenting);
  const post = data => parent.postMessage({...data, matsugitPreview: token}, '*');
  let temporary;
  function undoEcho() {
    for (const node of temporary?.nodes || []) if (node.isConnected) node.data=temporary.original;
    temporary = null;
  }
  window.addEventListener('message', event => {
    const data=event.data;
    if (event.source!==parent || data?.matsugitPreview!==token || data.base!==base || !Object.hasOwn(data,'echo')) return;
    if (presenting || !data.echo) return undoEcho();
    const {original,value,slots}=data.echo;
    if (typeof value!=='string' || value.length>1200 || typeof original!=='string') return;
    if (temporary?.original!==original || temporary.nodes.some(n=>!n.isConnected)) {
      undoEcho();
      const matches=[], walker=document.createTreeWalker(document.body,128);
      while(walker.nextNode()) {
        const start=walker.currentNode, node=start.nextSibling;
        const id=/^ff-preview-start:(ff[ph]-\d+(?::0)?)$/.exec(start.data)?.[1];
        if (node?.nodeType===3 && node.data===original && id && (!slots || slots.includes(id)) &&
            node.nextSibling?.nodeType===8 && node.nextSibling.data===start.data.replace('-start:', '-end:') &&
            !node.parentElement.closest('table,pre,code,.notes')) matches.push(node);
      }
      if (!matches.length || matches.length!==(slots?.length ?? 1)) return;
      temporary={nodes:matches,original};
    }
    for (const node of temporary.nodes) node.data=value;
  });
  for (const video of document.querySelectorAll('video')) {
    const note = document.createElement('div');
    note.className = 'matsugit-video-notice';
    note.setAttribute('role', 'status');
    note.textContent = 'This view could not play the video. ';
    if (position.offerBrowser) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Open in browser';
      button.onclick = () => post({videoBrowser:true});
      note.append(button);
    } else {
      note.append('Check the file and browser codec support.');
    }
    const failed = () => {
      if (!note.isConnected) video.after(note);
    };
    video.addEventListener('error', failed);
    video.addEventListener('loadeddata', () => note.remove());
    // A <source> failure doesn't bubble to the player. Reveal also lazy-loads
    // videos, so do not mistake an off-screen data-src for a broken file.
    for (const source of video.querySelectorAll('source')) {
      source.addEventListener('error', () => {
        if (video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) failed();
      });
    }
    if (video.error || (video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE &&
        video.matches('[src],:has(source[src])'))) failed();
  }
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.matsugitPreview !== token) return;
    if (event.data.relayout && format === 'slides' && window.Reveal?.isReady()) {
      requestAnimationFrame(() => Reveal.layout());
      return;
    }
    if (typeof event.data.presenting === 'boolean') {
      presenting = event.data.presenting;
      document.documentElement.classList.toggle('matsugit-editable-slide',format==='slides' && !presenting);
      if (presenting) { document.body.tabIndex = -1; document.body.focus(); }
    }
    if (presenting && format === 'slides' && window.Reveal?.isReady()) {
      if (event.data.presentNavigate === 'next') Reveal.next();
      if (event.data.presentNavigate === 'prev') Reveal.prev();
    }
    if (presenting && format === 'document' && ['prev','next'].includes(event.data.presentNavigate)) {
      window.scrollBy({top:innerHeight * .85 * (event.data.presentNavigate === 'next' ? 1 : -1), behavior:'smooth'});
    }
  });
  document.addEventListener('keydown', event => {
    if (presenting && event.key === 'Escape' && !document.querySelector('.ff-canvas-dialog:modal')) {
      event.preventDefault(); event.stopImmediatePropagation(); post({presentExit: true});
    }
  }, true);
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.matsugitPreview !== token || !event.data.patch) return;
    const patch = event.data.patch;
    try {
      if (patch.base !== base) throw Error('Preview revision changed');
      undoEcho();
      // Reveal restores its pre-scroll HTML when the pane widens. Updating
      // only its temporary scroll DOM would silently undo the patch later.
      if (format === 'slides' && window.Reveal?.isScrollView?.() && patch.changes.length) {
        post({patched: patch.next, remount: true}); return;
      }
      const slides = applyChanges(document, patch.changes);
      if (format === 'slides' && window.Reveal?.isReady()) {
        for (const slide of slides) if (slide) {
          Reveal.syncSlide(slide);
          const title = slide.querySelector('h1,h2,h3')?.textContent;
          const index = Reveal.getIndices(slide);
          // The menu copies titles when it starts. Keep that copy in sync too.
          // An explicitly authored menu title must not be replaced.
          if (title && !slide.dataset.menuTitle && !slide.querySelector('.menu-title')) {
            for (const item of document.querySelectorAll('.slide-menu-panel [data-slide-h]')) {
              if (Number(item.dataset.slideH) === index.h && Number(item.dataset.slideV || 0) === (index.v || 0)) {
                const label = item.querySelector('.slide-menu-item-title');
                if (label) label.textContent = title;
              }
            }
          }
        }
        Reveal.layout();
      }
      base = patch.next;
      window.dispatchEvent(new Event('resize'));
      post({patched: patch.next});
    } catch (error) { post({patched: patch.next, patchError: error.message}); }
  });
  const headings = () => [...document.querySelectorAll(format === 'slides'
    ? '.reveal .slides h1,.reveal .slides h2,.reveal .slides h3,.reveal .slides [role="heading"]'
    : 'main h1,main h2,main h3,main h4,main h5,main h6,main [role="heading"]')]
    .filter(el => !el.closest('.notes,.slide-menu'));
  const info = el => {
    if (!el) return null;
    const copy = el.cloneNode(true); copy.querySelectorAll('.anchorjs-link,.anchor').forEach(a => a.remove());
    return {key: headingKey(copy.textContent), level: Number(el.getAttribute('aria-level') || el.tagName.slice(1))};
  };
  // Reveal's scroll view jumps by a percentage of the whole deck. This
  // can snap one page early, and its current index can lag the visible page.
  let anchorId;
  const visibleSlide = () => {
    if (window.Reveal?.isScrollView?.()) {
      const content = document.elementFromPoint(innerWidth/2, innerHeight/2)?.closest('.scroll-page-content');
      const slide = content?.querySelector(':scope > section');
      if (slide) return slide;
    }
    return window.Reveal?.getCurrentSlide();
  };
  const showSlide = slide => {
    anchorId = slide?.id;
    const page = slide?.closest('.scroll-page');
    if (page && Reveal.isScrollView?.()) {
      page.scrollIntoView({behavior:'instant', block:'start'});
    } else {
      const indices = slide ? Reveal.getIndices(slide) : position;
      Reveal.slide(indices.h || 0, indices.v || 0);
    }
  };
  // The switch between paged and scrolling layouts rebuilds the sections.
  // Look up the settled slide again, rather than retaining a detached node.
  const keepSlide = () => {
    if (!anchorId || !innerWidth || !innerHeight) return;
    const target = document.getElementById(anchorId);
    if (target && target !== visibleSlide()) showSlide(target);
  };
  const currentHeading = () => {
    const list = headings();
    const el = format === 'slides' ? visibleSlide()?.querySelector('h1,h2,h3,[role="heading"]')
      : list.filter(el => el.getBoundingClientRect().top <= 120).at(-1) || list[0];
    const current = info(el);
    if (!current) return null;
    return {...current, occurrence: list.filter(item => {
      const other = info(item); return other.key === current.key && other.level === current.level;
    }).indexOf(el)};
  };
  let lastFitReport = '';
  async function auditDeck() {
    try {
      const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      const limit=Date.now()+10000;
      while((document.readyState!=='complete' || !window.matsugitFit) && Date.now()<limit) await pause(50);
      if(!window.matsugitFit) throw Error('Slide measurements are unavailable for this preview.');
      await document.fonts.ready;
      await window.MathJax?.startup?.promise;
      Reveal.configure({transition:'none', autoSlide:0, autoPlayMedia:false, hash:false, history:false});
      const pages=Reveal.getSlides(), total=pages.length, reports=[];
      if(!total || total>500) throw Error('Whole-deck checks support 1 to 500 slides.');
      for(let i=0;i<pages.length;i++) {
        const slide=pages[i], index=Reveal.getIndices(slide);
        Reveal.slide(index.h,index.v);
        const pending=()=>slide.querySelector('pre.mermaid') || [...slide.querySelectorAll('img')].some(img=>!img.complete);
        const until=Date.now()+2000;
        while(pending() && Date.now()<until) await pause(50);
        if (pending() || Reveal.getCurrentSlide()!==slide) continue;
        await document.fonts.ready;
        Reveal.layout();
        window.matsugitFit.fitSlide(slide);
        const report=window.matsugitFit.measure(slide);
        if (report) {
          const body=slide.querySelector('.ff-body,.me-body') || slide;
          const family=slide.matches('.tight,.no-fit,[data-fit="off"],.ff-compact-table') ? null :
            body.querySelector('table') ? 'table' : body.querySelector('.columns,.ff-columns,.ff-comparison') ?
            'columns' : body.querySelector(':scope > ul,:scope > ol') ? 'list' : null;
          reports.push({...report,family,heading:currentHeading()});
        }
        if(i%4===0) {
          post({audit:{done:i+1,total}});
          await pause(10);
        }
      }
      post({audit:{reports,total}});
    } catch(error) {post({audit:{error:error.message}});}
  }
  window.addEventListener('matsugit-fit', event => {
    if (format !== 'slides') return;
    const report = {...event.detail, base, heading:currentHeading()};
    const signature = JSON.stringify(report);
    if (signature === lastFitReport) return;
    lastFitReport = signature;
    post({matsugitFit:report});
  });
  for (const name of ['pointerdown', 'wheel', 'keydown', 'touchstart']) document.addEventListener(name, () => {
    lastInput = Date.now(); currentTarget = null; suppressUntil = 0;
  }, {passive: true, capture: true});
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.matsugitPreview !== token || !Array.isArray(event.data.targets)) return;
    const list = headings();
    for (const target of event.data.targets.slice(0, 8)) {
      if (typeof target.key !== 'string' || target.key.length > 4096) continue;
      let matches = list.filter(el => info(el).key === target.key && info(el).level === target.level);
      if (!matches.length) matches = list.filter(el => info(el).key === target.key);
      const el = matches[target.occurrence] || matches[0];
      if (!el) continue;
      if (el === currentTarget) break;
      currentTarget = el;
      suppressUntil = Date.now() + 1000;
      if (format === 'slides' && window.Reveal?.isReady()) {
        showSlide(el.closest('section'));
      } else if (format === 'document') {
        el.dispatchEvent(new Event('matsugit-reveal', {bubbles:true}));
        el.scrollIntoView({block: 'start'});
      }
      break;
    }
  });
  if (format==='slides' && token && base && !position?.singleSlide) {
    const affordance=document.createElement('style');
    affordance.textContent='.reveal .slides :is(section.present,.scroll-page section) h2:hover{cursor:text;text-decoration:underline dotted;text-underline-offset:.18em}';
    document.head.append(affordance);
    document.addEventListener('click',e=>{
      if (presenting || e.defaultPrevented || e.detail!==1 || e.target.closest('a,button') ||
          !e.target.closest('section h2') || e.target.closest('section') !== visibleSlide() ||
          window.getSelection()?.toString()) return;
      post({editSlide:{base,heading:currentHeading()}});
    });
  }
  if (position.editText && token && base && !position.singleSlide) {
    // Only offer a hint. The outer editor resolves the text independently
    // and requires an explicit local action to open and apply a change.
    let hovered = null;
    const clear = () => {
      if (hovered) post({previewText:null});
      hovered = null;
    };
    function offer(event, open=false) {
      // previewHtml flattens annotation spans to comment pairs. Keep the
      // theme's real paragraph and list structure intact, including on patches.
      const slot = event.target.closest?.('p,li,td,th,h1,h2,h3,h4,h5,h6,[role="heading"],.ff-claim,.me-claim');
      if (presenting || !slot || slot.closest('a,button,pre,code,.notes,.speaker-notes,.slide-menu,.controls') ||
          [...slot.children].some(el=>!el.matches('strong,em,.anchorjs-link,.header-anchor'))) return clear();
      if (!open && slot === hovered) return;
      const start=[...slot.childNodes].find(n=>n.nodeType===8 && /^ff-preview-start:ff[ph]-/.test(n.data));
      if (!start) return clear();
      const text = slot.textContent.trim();
      if (!text || text.length > 1200) return clear();
      hovered = slot;
      const {top,left,bottom} = slot.getBoundingClientRect();
      post({previewText:{base,text,top,left,bottom,id:start.data.replace('ff-preview-start:',''),open}});
    }
    document.addEventListener('pointerover', event=>offer(event));
    document.addEventListener('click', event=>{
      if (event.detail===1 && !event.defaultPrevented && !event.ctrlKey && !event.metaKey &&
          event.target.closest(format==='slides'?'td,th,h3,h4,h5,h6':'td,th,h1,h2,h3,h4,h5,h6') &&
          !event.target.closest('a,button,input,select,summary,[role=button]') && !window.getSelection()?.toString()) offer(event,true);
    });
    document.addEventListener('scroll',clear,true);
    window.addEventListener('resize',clear);
    window.addEventListener('hashchange',clear);
  }
  // Double-click text in the preview to put the cursor on it in the editor.
  document.addEventListener('dblclick', event => {
    if (presenting || event.target.closest('a,button,video,.slide-menu,.controls')) return;
    const block = event.target.closest('li,td,th,p,blockquote,figcaption,h1,h2,h3,h4,h5,h6,[role="heading"]');
    const section = format === 'slides' ? event.target.closest('section') : null;
    const list = headings();
    const el = format === 'slides' ? section?.querySelector('h1,h2,h3,[role="heading"]')
      : list.filter(item => item.getBoundingClientRect().top <= event.clientY).at(-1) || list[0];
    const current = info(el);
    if (!current) return;
    post({matsugitEdit: {text: (block?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      heading: {...current, occurrence: list.filter(item => { const other = info(item); return other.key === current.key && other.level === current.level; }).indexOf(el)}}});
  });
  document.addEventListener('click', event => {
    const cell = event.target.closest('.columns > .column,.ff-comparison > .ff-region');
    if (cell && format==='slides' && !presenting && event.detail===1 && !event.defaultPrevented &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
        !event.target.closest('a,button,input,textarea,select,img,svg,video,table,pre,iframe') &&
        !window.getSelection()?.toString()) {
      // Keep text selection and double-click editing intact. Only the free
      // space beside or below the words acts as the click-to-edit target.
      const range=document.createRange(), walker=document.createTreeWalker(event.target,NodeFilter.SHOW_TEXT);
      let onText=false;
      while (!onText && walker.nextNode()) {
        range.selectNodeContents(walker.currentNode);
        onText=[...range.getClientRects()].some(r=>event.clientX>=r.left && event.clientX<=r.right &&
          event.clientY>=r.top && event.clientY<=r.bottom);
      }
      const section=cell.closest('section'), h=section?.querySelector('h2');
      if (!onText && h) {
        const cells=[...cell.parentElement.children].filter(el=>el.matches('.column,.ff-region'));
        const key=info(h).key, occurrence=headings().filter(el=>el.tagName==='H2' && info(el).key===key).indexOf(h);
        post({editColumn:{base,slide:key,occurrence,index:cells.indexOf(cell),
          kind:cell.matches('.column')?'columns':'comparison',
          keys:cells.map(el=>info(el.querySelector('h4,[role="heading"][aria-level="4"]'))?.key || '')}});
        return;
      }
    }
    const anchor = event.target.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (/^(slides|index)\.html(?:#.*)?$/.test(href)) {
      event.preventDefault();
      post({matsugitFormat: href.startsWith('slides') ? 'slides' : 'document'});
    } else {
      event.preventDefault();
      if (href.startsWith('#')) {
        location.hash = href;
        if (format === 'document') {
          try { document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView(); } catch {}
        }
      }
    }
  });
  let pending;
  const report = () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      const slide = format === 'slides' && visibleSlide();
      if (slide && innerWidth && innerHeight) anchorId = slide.id;
      post({matsugitPosition: {
        format, hash: location.hash, scroll: window.scrollY,
        heading: currentHeading(), inputTime: lastInput,
        userNavigation: Date.now() - lastInput < 1500 && Date.now() > suppressUntil,
        ...(slide ? {...Reveal.getIndices(slide), slideId: slide.id || ''} : {}),
      }});
    }, 100);
  };
  window.addEventListener('hashchange', report);
  window.addEventListener('scroll', report, {passive: true});
  if (format === 'document' && position.scroll) window.addEventListener('load', () => {
    requestAnimationFrame(() => window.scrollTo(0, position.scroll));
  });
  if (format === 'slides') {
    let attempts = 0;
    const attach = () => {
      if (!window.Reveal?.on) { if (++attempts < 100) setTimeout(attach, 100); return; }
      Reveal.on('slidechanged', report);
      const restore = () => {
        Reveal.getViewportElement?.()?.addEventListener('scroll', report, {passive:true});
        if (!position.singleSlide) window.addEventListener('resize', () => requestAnimationFrame(keepSlide));
        if (position.singleSlide) {
          // A temporary slide viewer must not turn into Reveal's mobile scroll
          // document, which can move away from the requested slide on resize.
          Reveal.configure({scrollActivationWidth:null});
          Reveal.toggleScrollView?.(false);
        }
        let slide = position.slideId && document.getElementById(position.slideId);
        if (position.editTargets) {
          const available=headings().map(el=>({el,...info(el)}));
          for (const t of position.editTargets) {
            const match=available.filter(h=>h.key===t.key && h.level===t.level)[t.occurrence];
            if (match) { slide=match.el.closest('section'); break; }
          }
        }
        if (position.target) {
          const target = position.target;
          const matches = headings().filter(el => info(el).key === target.key && info(el).level === target.level);
          slide = (matches[target.occurrence] || matches[0])?.closest('section') || slide;
        }
        showSlide(slide || null);
        if (document.documentElement.classList.contains('matsugit-opening')) {
          document.documentElement.classList.remove('matsugit-opening');
          Reveal.layout();
        }
        if (position.variant) {
          const current=Reveal.getCurrentSlide();
          delete current.dataset.ffComposition;
          current.classList.remove(...position.variants);
          if (position.variant !== 'standard') current.classList.add(position.variant);
          window.matsugitProject?.(current);
          Reveal.layout();
          // Offscreen comparison frames can have animation frames suspended
          // indefinitely. Read layout once fonts are ready, even below the fold.
          document.fonts.ready.then(()=>{
            let measured=false;
            const measure=()=>{
            if(measured) return;
            measured=true;
            Reveal.layout();
            window.matsugitFit?.fitSlide(current);
            const check=window.matsugitFit?.measure(current);
            const selector={'ff-details':'.ff-expand','ff-simplify':'.ff-expand',
              'ff-recompose':':is(.ff-body,.me-body)>:is(ul,ol)>li:nth-child(3)',
              'ff-differences':'.ff-diff-row','ff-compact-table':'table'}[position.variant];
            post({layoutReport:{available:!!slide && current===slide && (!selector || !!current.querySelector(selector)),
              measured:!!check,scale:Number(current.dataset.ffFitScale)||1,
              compact:current.dataset.ffFitSpacing==='compact',issue:check?.readingIssue,broken:check?.broken,
              design:check?.design,imbalance:check?.design?.imbalance || 0,
              concealed:current.querySelectorAll('.ff-condensed').length,
              overflow:check?.overflow || check?.overlap}});
            };
            requestAnimationFrame(()=>requestAnimationFrame(measure));
            setTimeout(measure,300);
          });
        }
        document.documentElement.classList.remove('matsugit-positioning');
        if (position.audit) { void auditDeck(); return; }
        const ready = () => post({matsugitReady: true, base});
        if (position.variant || position.singleSlide || !innerWidth || !innerHeight) ready();
        else requestAnimationFrame(() => {
          // The first layout can run before a newly visible iframe has size.
          if (!Reveal.isScrollView?.()) Reveal.layout();
          keepSlide();
          ready();
        });
      };
      if (Reveal.isReady()) restore(); else Reveal.on('ready', restore);
    };
    attach();
  } else window.addEventListener('load', () => {
    if (position.sourceLine) {
      const anchor=[...document.querySelectorAll('main [data-ff-origin],main [data-ff-heading]')]
        .findLast(el=>parseInt(el.dataset.ffOrigin || el.dataset.ffHeading,10)<=position.sourceLine);
      if (anchor) {
        for (let p=anchor.parentElement; p; p=p.parentElement) if (p.tagName==='DETAILS') p.open=true;
        anchor.scrollIntoView({block:'center'});
      }
    }
    post({matsugitReady: true, base});
  });
}

export function previewHtml(html, format, position, token = '', base = null, indexed) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  indexed?.(parsed);
  for (const el of parsed.querySelectorAll('[data-ff-heading]')) {
    const heading=el.matches('section') ? el.querySelector(':scope > :is(h1,h2,h3,h4,h5,h6)') : el;
    if (!heading || !/^\d+:0$/.test(el.dataset.ffHeading)) continue;
    if (heading!==el && heading.dataset.ffHeading) continue;
    const id='ffh-'+el.dataset.ffHeading;
    heading.prepend(parsed.createComment('ff-preview-start:'+id));
    heading.append(parsed.createComment('ff-preview-end:'+id));
  }
  // Remove preview-only wrappers before display so theme selectors such as
  // `p > strong` retain exactly the export DOM hierarchy.
  for (const el of parsed.querySelectorAll('[data-ff-preview]')) {
    const id = el.getAttribute('data-ff-preview');
    if (/^ffp-\d+$/.test(id)) el.replaceWith(parsed.createComment('ff-preview-start:' + id),
      ...el.childNodes, parsed.createComment('ff-preview-end:' + id));
  }
  // Reveal's embedded menu resolves a relative script URL even when all assets
  // are inline. Blob URLs are not hierarchical; this reserved base grants no network access.
  const baseElement = parsed.createElement('base');
  baseElement.href = 'https://matsugit.invalid/';
  parsed.head.prepend(baseElement);
  // Quarto expects Storage; provide only ephemeral state inside the opaque frame.
  const storage = parsed.createElement('script');
  storage.textContent = `(${ephemeralStorage.toString()})();`;
  parsed.head.prepend(storage);
  if (parsed.querySelector('video')) {
    const style = parsed.createElement('style');
    style.textContent = '.matsugit-video-notice{flex:none;font:16px/1.4 system-ui;padding:6px 0}.matsugit-video-notice button{font:inherit;cursor:pointer;color:inherit;background:transparent;border:1px solid currentColor;border-radius:5px;padding:4px 10px}';
    parsed.head.append(style);
  }
  // Inside the workspace the storyline strip is the one place that counts and
  // navigates slides; the deck's own counter (which also counts the cover and
  // section slides), menu, progress bar and Document link would disagree with it.
  // Exports and publication keep them.
  if (format === 'slides') {
    if (position.audit) {
      for(const media of parsed.querySelectorAll('video,audio')) {
        media.removeAttribute('autoplay');
        media.removeAttribute('data-autoplay');
        media.setAttribute('muted','');
      }
    }
    const quiet = parsed.createElement('style');
    quiet.textContent = '.reveal .slide-number,.reveal .slide-menu-button,.reveal .progress,.reveal .footer .matsugit-document-link,.reveal .footer .folioforge-document-link{display:none!important}';
    // Reveal's initial responsive scroll snapshot can contain an undefined
    // slide index. Give it one ordinary layout before measuring a narrow pane.
    parsed.documentElement.classList.add('matsugit-opening');
    quiet.textContent += '.matsugit-opening .reveal{min-width:720px;visibility:hidden}';
    quiet.textContent += '@media(hover:hover){.matsugit-editable-slide :is(.columns>.column,.ff-comparison>.ff-region):hover{outline:1px solid currentColor;outline-offset:2px;cursor:text}}';
    if (position.editTargets) {
      parsed.documentElement.classList.add('matsugit-positioning');
      quiet.textContent += '.matsugit-positioning .reveal .slides{opacity:0}';
    }
    if (position.variant) quiet.textContent+='.ff-reader-tools,.reveal .controls{display:none!important}';
    parsed.head.append(quiet);
  }
  const bridge = parsed.createElement('script');
  bridge.textContent = `(${navigation.toString()})(${JSON.stringify(format)},${JSON.stringify(position).replaceAll('<', '\\u003c')},${JSON.stringify(token)},${headingKey.toString()},${JSON.stringify(base)},${applyChanges.toString()});`;
  parsed.body.append(bridge);
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}
