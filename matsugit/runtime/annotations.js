/* Native title remains the fallback when scripting is unavailable. */
(() => {
  const selector = 'span.hover-note[title],span.hover-note[data-ff-note]';
  let active, box, timeout;
  function prepare(el) {
    if (!el?.matches(selector) || el.closest('a,button') || !el.textContent.trim()) return;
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
  function show(el) {
    if (!el) return;
    clearTimeout(timeout);
    if (active === el && box) return;
    close(); active = el;
    box = document.createElement('div');
    box.id = 'matsugit-hover-description';
    while (document.getElementById(box.id)) box.id += '-note';
    box.className = 'ff-hover-description';
    box.setAttribute('role','tooltip');
    box.textContent = el.dataset.ffNote;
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
  }
  function start() {
    init(document);
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) init(node);
      if (active && !active.isConnected) close();
    }).observe(document.body,{childList:true,subtree:true});
    const anchor = e => prepare(e.target.closest?.(selector));
    document.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') show(anchor(e)); });
    document.addEventListener('pointerout', e => {
      if (!active || !active.contains(e.target) || active.contains(e.relatedTarget) || active === document.activeElement) return;
      timeout = setTimeout(close, 200);
    });
    document.addEventListener('focusin', e => { const el = anchor(e); if (el) show(el); else close(); });
    document.addEventListener('focusout', e => { if (active === e.target) close(); });
    document.addEventListener('click', e => {
      const el = anchor(e);
      if (el) { e.stopPropagation(); show(el); }
      else if (!box?.contains(e.target)) close();
    },true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && active) { e.preventDefault(); e.stopPropagation(); close(); }
    },true);
    document.addEventListener('slidechanged',close,true);
    document.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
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
