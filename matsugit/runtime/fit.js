/* Bounded fitting preserves authored structure; measurement remains read-only. */
(() => {
  'use strict';
  // Reveal's scroll view can display sections that retain a hidden attribute.
  // Geometry/CSS, not that attribute, determines whether they can be measured.
  const excluded = '.notes,.speaker-notes,.slide-menu,.ff-annotation-lines,.ff-canvas-dialog';
  const shown = el => !el.closest(excluded) && el.getClientRects().length && getComputedStyle(el).display !== 'none';
  function readingIssue(slide, tolerance) {
    for (const el of slide.querySelectorAll('.column :is(img,svg), .ff-region :is(img,svg)')) {
      if (!shown(el) || el.closest('svg') !== (el.matches('svg') ? el : null)) continue;
      const limit = el.closest('.column,.ff-region').getBoundingClientRect(), box = el.getBoundingClientRect();
      if (box.right > limit.right + tolerance || box.left < limit.left - tolerance)
        return 'An exhibit extends outside its column. Give it a wider column or its own slide.';
    }
    // Diagnose a word split by CSS, not an intentional wrap between words.
    const range = document.createRange();
    let budget = 160;
    for (const cell of slide.querySelectorAll('thead th,tbody tr > :first-child')) {
      if (!shown(cell)) continue;
      const nodes = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node; (node = nodes.nextNode());) {
        for (const m of node.textContent.matchAll(/[A-Za-z\u05d0-\u05ea]{4,}/g)) {
          if (--budget < 0) return '';
          const end = m.index + m[0].length;
          range.setStart(node, m.index); range.setEnd(node, end);
          const rects = range.getClientRects();
          if (rects.length > 1 && Math.abs(rects[0].top - rects[rects.length-1].top) > tolerance)
            return 'The table label "' + m[0].slice(0,60) + '" breaks inside a word. Widen the column or shorten the label.';
        }
      }
    }
    for (const link of slide.querySelectorAll('a[href^="#"]')) {
      const hash = link.getAttribute('href').slice(1);
      if (!hash || hash.startsWith('/') || !shown(link) || link.closest('.anchor,.footnote-ref')) continue;
      try { if (document.getElementById(decodeURIComponent(hash))) continue; } catch {}
      return 'Missing link destination: #' + hash.slice(0,80) + '. Check the exported headings.';
    }
    // Only assess opaque flat backgrounds. A picture or gradient needs visual review.
    const rgb = s => /^rgb\((\d+), (\d+), (\d+)\)$/.exec(s)?.slice(1).map(Number);
    const luminance = c => c.reduce((sum,x,i) => {
      const v=x/255;
      return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    },0);
    for (const el of [...slide.querySelectorAll('th,td,p,li,h2,h3,code')].slice(0,160)) {
      if (!shown(el) || el.closest('.fragment,.ff-condensed') ||
          ![...el.childNodes].some(n=>n.nodeType===3 && n.data.trim())) continue;
      const fg=rgb(getComputedStyle(el).color);
      if (!fg) continue;
      for (let parent=el; parent && parent!==slide.parentElement; parent=parent.parentElement) {
        const s=getComputedStyle(parent);
        if(s.backgroundImage!=='none' || s.opacity!=='1') break;
        if (s.backgroundColor==='rgba(0, 0, 0, 0)') continue;
        const bg=rgb(s.backgroundColor);
        if (!bg) break;
        const a=luminance(fg),b=luminance(bg);
        if ((Math.max(a,b)+.05)/(Math.min(a,b)+.05)<3)
          return 'Low text contrast: "'+el.textContent.trim().slice(0,55)+'". Check the foreground and background.';
        break;
      }
    }
    return '';
  }
  // Read actual text lines, not the (often stretched) boxes of grid items.
  // This is advisory, after fitting, never inside a scale/width trial.
  function designReview(slide, scale, width) {
    const body=slide.querySelector('.ff-body,.me-body') || slide;
    const range=document.createRange();
    let budget=480, rectangles=1600;
    function lines(el) {
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT), rows=[];
      for (let node; (node=walker.nextNode());) {
        if (--budget<0 || rectangles<=0) return [];
        const parent=node.parentElement;
        if (!node.data.trim() || parent.closest(excluded+',svg,.ff-full-text,script,style,.footnote-ref') ||
            getComputedStyle(parent).visibility!=='visible') continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (--rectangles<0) return [];
          if (!rect.width || !rect.height) continue;
          const y=rect.top+rect.height/2, last=rows.at(-1);
          if (last && Math.abs(last.y-y)<rect.height*.45) {
            last.left=Math.min(last.left,rect.left);
            last.right=Math.max(last.right,rect.right);
          } else rows.push({y,left:rect.left,right:rect.right});
        }
      }
      return rows.map(row=>(row.right-row.left)/scale);
    }
    const result={shortEnd:'',longest:0,kind:'',bodySize:0,columns:[],imbalance:0};
    for (const [name,selector] of [['Title','h2,h1'],['Claim','.ff-claim,.me-claim'],['Takeaway','.ff-takeaway,.me-takeaway']]) {
      const el=slide.querySelector(selector);
      if (!el || !shown(el) || el.querySelector('br')) continue;
      const widths=lines(el);
      if (widths.length>1 && widths.at(-1)<Math.max(...widths)*.17 && Math.max(...widths)>width*.4) {
        result.shortEnd=name;
        break;
      }
    }
    const content='li,p,th,td,pre';
    for (const el of body.querySelectorAll(content)) {
      if (budget<=0 || rectangles<=0) break;
      if (!shown(el) || el.closest('.ff-claim,.me-claim,.ff-takeaway,.me-takeaway,.source,.ff-source,.me-source,.footnotes') ||
          el.matches('p:is(li *,td *,th *),li:has(ul,ol)')) continue;
      const rows=lines(el);
      if (!rows.length) continue;
      const size=Math.round(parseFloat(getComputedStyle(el).fontSize)*10)/10;
      result.bodySize=Math.min(result.bodySize || size,size);
      if (rows.length>result.longest) {
        result.longest=rows.length;
        result.kind=el.closest('td,th')?'Table cell':el.matches('li')?'Bullet':el.matches('pre')?'Code block':'Paragraph';
      }
    }
    for (const group of body.querySelectorAll('.columns,.ff-columns,.me-columns,.ff-comparison')) {
      const parts=[...group.children].filter(c=>c.matches('.column,.ff-column,.me-column,.ff-region') && shown(c));
      if (![2,3].includes(parts.length) || group.querySelector('img,svg,video,canvas,iframe,table,pre')) continue;
      if (parts.some(p=>Math.abs(p.getBoundingClientRect().top-parts[0].getBoundingClientRect().top)>4*scale)) continue;
      const heights=parts.map(p=>lines(p).length);
      if (!Math.min(...heights) || Math.max(...heights)<4) continue;
      const imbalance=1-Math.min(...heights)/Math.max(...heights);
      if (imbalance>result.imbalance) {
        result.columns=heights;
        result.imbalance=imbalance;
      }
    }
    return result;
  }
  function measure(slide, review = true) {
    if (!slide || !shown(slide) || !slide.offsetWidth) return null;
    const box = slide.getBoundingClientRect(), scale = box.width / slide.offsetWidth;
    if (!(scale > 0)) return null;
    const config = window.Reveal.getConfig();
    const width = Number(config.width) || 1280, height = Number(config.height) || 720;
    const tolerance = 3 * scale;
    const parts = [...slide.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,table,pre,img,svg,.ff-claim,.ff-body,.ff-takeaway,.me-claim,.me-body,.me-takeaway')].filter(shown);
    const overflow = parts.some(el => {
      const r = el.getBoundingClientRect();
      if (r.right > box.left + width * scale + tolerance || r.left < box.left - tolerance
          || r.bottom > box.top + height * scale + tolerance || r.top < box.top - tolerance) return true;
      // Also catch a fixed-size region clipping or scrolling its own content.
      for (let parent = el; parent && parent !== slide; parent = parent.parentElement) {
        if (parent.matches('.ff-canvas,.ff-canvas *')) continue;
        const css = getComputedStyle(parent);
        if ((css.overflowY !== 'visible' && parent.scrollHeight > parent.clientHeight + 3)
            || (css.overflowX !== 'visible' && parent.scrollWidth > parent.clientWidth + 3)) return true;
      }
      return false;
    });
    const regions = [...slide.children].filter(el => shown(el) && el.matches('h1,h2,.ff-claim,.ff-body,.ff-takeaway,.me-claim,.me-body,.me-takeaway'));
    const overlap = regions.some((el, i) => regions.slice(i + 1).some(other => {
      const a = el.getBoundingClientRect(), b = other.getBoundingClientRect();
      return Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance
        && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;
    }));
    return {id: slide.id, title: slide.querySelector('h1,h2')?.textContent || slide.id,
      readingIssue:review ? readingIssue(slide, tolerance) : '',
      design:review ? designReview(slide,scale,width) : null,
      overflow, overlap, broken: [...slide.querySelectorAll('img')].some(el => shown(el) && el.complete && !el.naturalWidth)};
  }
  const applied = new WeakMap();
  const tableStyles = new WeakMap();
  // A group heading can describe several tracks. Use the browser's real
  // column widths from an unmerged row, never a heading's physical cellIndex.
  function tableTracks(rows, count) {
    const until = Array(count).fill(0), leading = new Set();
    let ruler;
    for (let row = 0; row < rows.length; row++) {
      const cells = [...rows[row].cells];
      let column = 0;
      for (const cell of cells) {
        while (until[column] > row) column++;
        if (!column) leading.add(cell);
        if (!cell.rowSpan || column + cell.colSpan > count ||
            row + cell.rowSpan > rows.length ||
            rows[row + cell.rowSpan - 1].parentElement !== rows[row].parentElement) return;
        for (let i = 0; i < cell.colSpan; i++, column++) {
          if (until[column] > row) return;
          until[column] = row + cell.rowSpan;
        }
      }
      if (until.some(end => end <= row)) return;
      if (cells.length === count) ruler ??= cells;
    }
    return ruler && {ruler, leading};
  }
  // Work in unscaled layout pixels. The browser measures the actual font,
  // inline emphasis, borders and padding, including intentional line breaks.
  function balanceTable(table) {
    const rows = [...table.rows], heads = [...rows[0].cells], n = heads.reduce((sum,c)=>sum+c.colSpan,0);
    if (n < 2 || n > 8 || !table.tHead?.rows.length || table.tHead.rows.length > 5 ||
        (heads.length !== n && table.tHead.rows.length === 1) ||
        table.querySelector('table,img,svg,pre,iframe,video,.math,.fragment')) return;
    const tracks = tableTracks(rows, n);
    if (!tracks) return;
    const cols = [...table.querySelectorAll(':scope > colgroup > col')];
    if (cols.length && (cols.length !== n || cols.some(c => c.span !== 1))) return;
    const targets = cols.length ? cols : tracks.ruler;
    const cells = rows.flatMap(r => [...r.cells]);
    const range = document.createRange();
    const measureTable = () => {
      let lines = 0, clipped = false;
      for (const cell of cells) {
        if (cell.scrollWidth > cell.clientWidth + 1) clipped = true;
        range.selectNodeContents(cell);
        const rects = range.getClientRects();
        let bottom = -Infinity;
        for (const rect of rects) {
          if (!rect.width || rect.top + rect.height / 2 < bottom) continue;
          if (bottom > -Infinity) lines += cell.matches('th') || tracks.leading.has(cell) ? 3 : 1;
          bottom = rect.bottom;
        }
      }
      return {height:table.offsetHeight, lines, clipped};
    };
    let best = measureTable();
    if (!best.lines && !best.clipped) return;
    const original = new Map();
    const restore = () => {
      for (const [el, props] of original) for (const [key, [value, priority]] of props)
        value ? el.style.setProperty(key, value, priority) : el.style.removeProperty(key);
    };
    const put = (el, key, value) => {
      if (!original.has(el)) original.set(el, new Map());
      const props = original.get(el);
      if (!props.has(key)) props.set(key, [el.style.getPropertyValue(key), el.style.getPropertyPriority(key)]);
      el.style.setProperty(key, value, 'important');
    };
    put(table, 'table-layout', 'auto');
    put(table, 'max-width', 'none');
    for (const col of targets) put(col, 'width', 'auto');
    const intrinsic = size => {
      put(table, 'width', size);
      return tracks.ruler.map(c => c.offsetWidth + 2);
    };
    const full = intrinsic('max-content'), min = intrinsic('min-content');
    put(table, 'width', '100%');
    const width = table.offsetWidth;
    const sum = xs => xs.reduce((a,b) => a+b, 0);
    if (!width || width > table.parentElement.clientWidth + 1 || sum(min) > width) { restore(); return; }
    const apply = widths => {
      // With a spanning first row and no colgroup, fixed layout ignores
      // widths on subsequent rows. Leave the track calculation to the browser.
      put(table, 'table-layout', widths && (cols.length || heads.length === n) ? 'fixed' : 'auto');
      targets.forEach((col,i) => {
        if (!cols.length) put(col, 'box-sizing', 'border-box');
        put(col, 'width', widths ? widths[i]/width*100 + '%' : 'auto');
      });
    };
    let choice;
    const consider = widths => {
      apply(widths);
      const result = measureTable();
      if (result.clipped || table.offsetWidth > width + 1 || (!best.clipped &&
          (result.height > best.height || result.lines > best.lines ||
           (result.height === best.height && result.lines === best.lines)))) return;
      best = result;
      choice = widths;
    };
    consider(null);
    // Reserve complete short labels before sharing the rest between prose
    // columns. Try tighter reservations when several labels compete for space.
    for (const fraction of [.25, .18, .12]) {
      if (!best.lines && !best.clipped) break;
      const base = full.map((v,i) => v <= width*fraction ? v : min[i]);
      const left = width - sum(base);
      if (left < 0) continue;
      const weights = full.map((v,i) => Math.sqrt(Math.max(0, v-base[i])));
      const total = sum(weights);
      if (total) {
        consider(base.map((v,i) => v + left * weights[i]/total));
        // Comparable prose often varies in length from row to row. Test
        // equal remaining widths as well, without touching short labels.
        const flexible = weights.filter(Boolean).length;
        if (flexible > 1 && flexible < n && (best.lines || best.clipped))
          consider(base.map((v,i) => weights[i] ? v + left / flexible : v));
      }
    }
    if (choice === undefined) restore();
    else { apply(choice); tableStyles.set(table, restore); }
  }
  function fitTables(slide) {
    for (const table of slide.querySelectorAll(':is(.content-table,.ff-fit-table,.ff-prose-matrix) table')) {
      tableStyles.get(table)?.();
      tableStyles.delete(table);
      if (slide.matches('.no-fit,[data-fit="off"]') || !shown(table) ||
          table.closest('.data-table') || table.parentElement.closest('table') ||
          table.rows.length < 2 || table.rows.length > 101) continue;
      balanceTable(table);
    }
  }
  const fixed = 'h1,h2,h3,h4,h5,h6,.ff-division-heading,.me-division-heading,.ff-claim,.me-claim,.takeaway,.ff-takeaway,.me-takeaway,.source,.ff-source,.me-source,.notes,.ff-media,svg,pre,.ff-relation,.ff-callout-number';
  function reset(slide) {
    for (const [el, properties] of applied.get(slide) || []) for (const [name, value, priority] of properties)
      value ? el.style.setProperty(name, value, priority) : el.style.removeProperty(name);
    applied.delete(slide);
  }
  const fitBody='.ff-body,.auto-layout > .me-body,.me-body.ff-fit-columns';
  const columnGroup=':is(.columns,.ff-columns,.me-columns)';
  // Try a bounded set of proportions before reducing type. Never balance
  // matched rows independently or trade one overflowing region for another.
  function balance(slide, body, report, set) {
    const groups = body.querySelectorAll(':scope > ' + columnGroup);
    if (groups.length !== 1 || !groups[0].classList.contains('ff-flexible') ||
        groups[0].querySelector(columnGroup + ', .ff-media, img, svg, iframe, video, pre, canvas, table, .fragment, .math, .ff-canvas')) return false;
    const parts = [...groups[0].children];
    if (![2,3].includes(parts.length) || parts.some(el => !el.matches('.column,.ff-column,.me-column') || !shown(el))) return false;
    const css = getComputedStyle(groups[0]);
    const grid = css.display === 'grid';
    // A grid stretches each item to the row height, masking the actual difference.
    if (grid) set(groups[0], 'align-items', 'start');
    const heights = parts.map(p => p.offsetHeight);
    const tallest = Math.max(...heights), to = heights.indexOf(tallest);
    if (heights.filter(h => h > tallest * .8).length !== 1) return false;
    const use = widths => grid
      ? set(groups[0], 'grid-template-columns', widths.map(w => 'minmax(0,' + w + 'fr)').join(' '))
      : parts.forEach((el, i) => set(el, 'width', widths[i] + '%'));
    const crowded = report.overflow || report.overlap;
    if (grid || (css.display === 'flex' && ['row','row-reverse'].includes(css.flexDirection))) {
      if ((parseFloat(css.columnGap) || 0) < 28) set(groups[0], 'column-gap', '28px');
    } else if (css.display === 'inline' && parts.every(p => getComputedStyle(p).display === 'inline-block')) {
      // Quarto also emits adjacent inline-blocks with no gap between them.
      for (const p of parts.slice(0,-1)) {
        if (parseFloat(getComputedStyle(p).paddingInlineEnd) < 28) {
          set(p, 'box-sizing', 'border-box');
          set(p, 'padding-inline-end', '28px');
        }
      }
    } else return false;
    let best, height = tallest;
    for (const width of parts.length === 2 ? [55,60,65] : [38,42,46]) {
      const trial = parts.map((_,i) => i === to ? width : (100 - width)/(parts.length - 1));
      use(trial);
      const size = Math.max(...parts.map(p => p.offsetHeight));
      if (size >= height || parts.some(p => p.clientWidth < 250 || p.scrollWidth > p.clientWidth + 2)) continue;
      const result = measure(slide, false);
      if (!result || (!crowded && result.overflow) || result.overlap || result.broken) continue;
      if (!crowded && size > tallest * .88) continue;
      best = trial;
      height = size;
      if (crowded && !result.overflow) break;
    }
    if (best) use(best);
    return !!best;
  }
  function fitSize(slide, tryWidths = true) {
    if (!slide || !shown(slide)) return measure(slide);
    reset(slide);
    fitTables(slide);
    if (!slide.querySelector(fitBody)) return measure(slide);
    const saved = new Map();
    const set = (el, name, value) => {
      if (!saved.has(el)) saved.set(el, []);
      if (!saved.get(el).some(item => item[0] === name))
        saved.get(el).push([name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]);
      el.style.setProperty(name, value, 'important');
    };
    const check = () => { window.matsugitMedia?.fitSlide(slide); return measure(slide, false); };
    let report = check();
    slide.dataset.ffFitScale = '1';
    slide.dataset.ffFitSpacing = 'normal';
    if (!report || slide.matches('.no-fit,[data-fit="off"]')) return report;
    const body = slide.querySelector(fitBody);
    const balanced = tryWidths && (report.overflow || report.overlap || slide.matches('.auto-layout'))
      && balance(slide, body, report, set);
    if (saved.size) {
      applied.set(slide, saved);
      if (!balanced) { reset(slide); saved.clear(); }
      report = check();
    }
    if (!report || (!report.overflow && !report.overlap)) return report;
    const eligible = [...body.querySelectorAll('*')].filter(el => shown(el) && !el.closest(fixed));
    // Measure every baseline before changing styles, avoiding inherited double scaling.
    const metrics = eligible.filter(el => [...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim()))
      .map(el => ({el, font:parseFloat(getComputedStyle(el).fontSize)}));
    const spaces = eligible.filter(el => el.matches('p,ul,ol,li')).map(el => ({el,
      top:parseFloat(getComputedStyle(el).marginTop), bottom:parseFloat(getComputedStyle(el).marginBottom)}));
    const spaceAt = factor => {
      for (const {el, top, bottom} of spaces) {
        if (top > 0) set(el, 'margin-top', `${top * factor}px`);
        if (bottom > 0) set(el, 'margin-bottom', `${bottom * factor}px`);
      }
    };
    let spacingStep = 0;
    // Small overflows should not collapse the theme's paragraph rhythm.
    while (report && (report.overflow || report.overlap) && spacingStep < 5) {
      spaceAt(1 - ++spacingStep * .02);
      report = check();
    }
    const css = getComputedStyle(slide);
    const floor = Math.max(16, parseFloat(css.getPropertyValue('--ff-fit-min-font-size')) || 20);
    const minimum = Math.max(.8, Math.min(1, parseFloat(css.getPropertyValue('--ff-fit-min-scale')) || .88));
    // Prose is one peer group per slide. Each table is a separate complete group.
    const groups = new Map();
    for (const item of metrics) {
      const key = item.el.closest('table') || body;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    let scale = 1;
    for (let step = 1; report && (report.overflow || report.overlap) && step <= 10; step++) {
      scale = Math.max(minimum, 1 - step * .02);
      for (const members of groups.values()) {
        const groupScale = members.reduce((value, {font}) => Math.max(value, Math.min(1, floor / font)), scale);
        for (const {el, font} of members) set(el, 'font-size', `${font * groupScale}px`);
      }
      report = check();
      if (scale <= minimum) break;
    }
    // Text wrapping may free more room than needed. Return that room to spacing.
    while (report && !report.overflow && !report.overlap && spacingStep > 0) {
      spaceAt(1 - (spacingStep - 1) * .02);
      const roomier = check();
      if (!roomier || roomier.overflow || roomier.overlap) {
        spaceAt(1 - spacingStep * .02);
        report = check();
        break;
      }
      spacingStep--;
      report = roomier;
    }
    slide.dataset.ffFitSpacing = spacingStep ? 'compact' : 'normal';
    applied.set(slide, saved);
    slide.dataset.ffFitScale = String(scale);
    if (balanced && (!report || report.overflow || report.overlap)) return fitSize(slide, false);
    return report && {...report, adjusted:true, scale, unresolved:report.overflow || report.overlap};
  }
  // Automatic composition is explicit. Never convert text to a disclosure,
  // split a slide, or change a layout the author already selected.
  function fitSlide(slide) {
    if (!slide?.matches('.auto-layout') || !shown(slide)) return fitSize(slide);
    delete slide.dataset.ffComposition;
    const normal=fitSize(slide);
    if (!normal || !(normal.overflow || normal.overlap || normal.scale < .96) ||
        slide.matches('.no-fit,[data-fit="off"],.tight,.ff-recompose,.ff-compact-table,.ff-details,.ff-differences,.ff-simplify')) return normal;
    const body=slide.querySelector(fitBody);
    const choice=body?.querySelector(':scope > :is(ul,ol):only-child > li:nth-child(4)') ? 'columns' :
      body?.querySelector(':scope > :is(table,.quarto-table,.ff-fit-table):only-child') ? 'table' : null;
    if (!choice) return normal;
    slide.dataset.ffComposition=choice;
    const alternate=fitSize(slide);
    if (alternate && !alternate.overflow && !alternate.overlap &&
        (normal.overflow || normal.overlap || (alternate.scale??1) > normal.scale+.03) &&
        !measure(slide)?.readingIssue) return alternate;
    delete slide.dataset.ffComposition;
    return fitSize(slide);
  }
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    // Media allocation and Reveal layout run first; measure on the following frame.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      queued = false;
      if (!window.Reveal?.isReady()) return;
      const slide = Reveal.getCurrentSlide();
      if (slide?.querySelector('img:not([loading="lazy"])') && [...slide.querySelectorAll('img')].some(img => !img.complete)) return;
      if (slide?.querySelector('pre.mermaid')) return;
      const slides = document.documentElement.classList.contains('print-pdf') || Reveal.isScrollView?.()
        ? Reveal.getSlides() : [slide];
      for (const item of slides) fitSlide(item);
      const report = measure(slide);
      if (report) window.dispatchEvent(new CustomEvent('matsugit-fit', {detail: report}));
    }));
  }
  window.matsugitFit = {measure, schedule, fitSlide, fitTables, fitAll:() => Reveal.getSlides().map(fitSlide)};
  async function start() {
    const slides = document.querySelector('.reveal .slides');
    if (!slides) return;
    await document.fonts?.ready;
    if (window.MathJax?.startup?.promise) await MathJax.startup.promise.catch(() => {});
    slides.addEventListener('load', schedule, true);
    slides.addEventListener('error', schedule, true);
    new MutationObserver(schedule).observe(slides, {childList:true, subtree:true, characterData:true});
    for (const event of ['ready','slidechanged','slidetransitionend','resize']) window.Reveal?.on(event, schedule);
    window.addEventListener('resize', schedule);
    schedule();
  }
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, {once:true});
})();
