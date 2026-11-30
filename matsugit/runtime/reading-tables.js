// Keep native table semantics and let only the overflowing table scroll.
document.addEventListener('DOMContentLoaded', () => {
  const root = document.querySelector('main.content, main.me-content');
  if (!root) return;
  for (const table of root.querySelectorAll('table')) {
    if (table.parentElement.closest('table')) continue;
    const box = document.createElement('div');
    box.className = 'matsugit-table-scroll';
    table.before(box);
    box.append(table);
    // A label plus comparable prose columns is not a numeric data grid.
    // Leave authored proportions, spanning cells and short-value tables alone.
    const authored = table.matches('[width], [style*="width"]') ||
      table.querySelector(':scope > colgroup > col:is([width],[style*="width"]), thead th:is([width],[style*="width"])');
    if ((box.closest('.matsugit-auto-columns') || !authored) && table.tHead?.rows.length === 1) {
      const n = table.tHead.rows[0].cells.length;
      const rows = Array.from(table.tBodies).flatMap(body => Array.from(body.rows));
      if (n >= 3 && n <= 5 && rows.length &&
          rows.every(row => row.cells.length === n && Array.from(row.cells).every(c => c.colSpan === 1 && c.rowSpan === 1))) {
        const lengths = Array.from({length:n}, (_,i) => Math.max(...rows.slice(0,100).map(r => r.cells[i].textContent.trim().length)));
        if (lengths[0] >= 10 && lengths[0] <= 90 && lengths.slice(1).every(v => v >= 42)) {
          table.classList.add('matsugit-comparison-table');
          table.style.setProperty('--comparison-min', (18 + 22*(n-1))+'ch');
          table.style.setProperty('--comparison-peer', (78/(n-1))+'%');
        }
      }
    }
    const update = () => {
      if (box.scrollWidth > box.clientWidth + 1) {
        box.tabIndex = 0;
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', table.caption?.textContent.trim() || 'Scrollable table');
      } else {
        for (const key of ['tabindex', 'role', 'aria-label']) box.removeAttribute(key);
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(box); observer.observe(table); update();
  }
});
