import {previewHtml} from './preview.js';

// Compare only comparable elements. Do not let one dense slide dictate a
// smaller font for the rest, or compare a table to a title or a quotation.
export function consistency(reports) {
  const groups=new Map(), tips=new Map();
  for(const r of reports) {
    if (!r.family || r.overflow || r.broken || r.overlap || !r.design?.bodySize) continue;
    if (!groups.has(r.family)) groups.set(r.family,[]);
    groups.get(r.family).push(r);
  }
  for(const group of groups.values()) {
    if (group.length<4) continue;
    const sizes=group.map(r=>r.design.bodySize).sort((a,b)=>a-b);
    const typical=sizes[Math.floor((sizes.length-1)/2)];
    for(const r of group) {
      const size=r.design.bodySize;
      if(size<=typical*.90 && typical-size>=2)
        tips.set(r.id,'The smallest text is '+Math.round(size)+' px. Similar slides use about '+
          Math.round(typical)+' px. Compare layouts or split this slide.');
    }
  }
  return tips;
}

// Measure a separate, silent player. Never turn the author's preview pages,
// let an old result follow a newer draft, or retain an extra copy after use.
export function scanDeck(html, current, progress) {
  const frame=document.createElement('iframe'), token=crypto.randomUUID();
  frame.inert=true; frame.tabIndex=-1; frame.setAttribute('aria-hidden','true');
  frame.setAttribute('sandbox','allow-scripts');
  frame.style.cssText='position:fixed;inset:0;width:1280px;height:720px;pointer-events:none;opacity:0;z-index:-1';
  const src=previewHtml(html,'slides',{singleSlide:true,audit:true},token);
  const url=URL.createObjectURL(new Blob([src],{type:'text/html'}));
  return new Promise((resolve,reject)=>{
    const start=Date.now();
    function finish(error,data) {
      clearInterval(timer);
      window.removeEventListener('message',received);
      frame.remove(); URL.revokeObjectURL(url);
      if (error) reject(Error(error)); else resolve(data);
    }
    function received(event) {
      if(event.source!==frame.contentWindow || event.data?.matsugitPreview!==token) return;
      const result=event.data.audit;
      if(!result) return;
      if(!current()) return finish('The preview changed. Run the check again.');
      if(result.error) return finish(result.error);
      if(result.reports) return finish(null,result);
      progress(result.done,result.total);
    }
    const timer=setInterval(()=>{
      if(!current()) finish('The preview changed. Run the check again.');
      else if(Date.now()-start>90000) finish('The slide check timed out. No results were replaced.');
    },300);
    window.addEventListener('message',received);
    frame.src=url;
    document.body.append(frame);
  });
}
