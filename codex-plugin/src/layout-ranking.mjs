// Keep these thresholds separate from the fitter. A design suggestion never
// moves text, changes the preview, or prevents an export.
export function designTip(d) {
  if (!d) return '';
  if (d.shortEnd) return d.shortEnd+' ends on a very short line. Try a shorter phrase or a different break.';
  if (d.longest>=6 && d.kind && d.kind!=='Code block')
    return 'One '+d.kind.toLowerCase()+' takes '+d.longest+' lines. Try more width or split the point.';
  if (d.imbalance>=.6 && d.columns?.length && Math.max(...d.columns)>=6)
    return 'Columns use '+d.columns.join(' / ')+' lines. Try giving the longer column more width.';
  return '';
}

export function layoutDescription(r) {
  if (!r?.available) return 'Not applicable';
  if (!r.measured) return 'Could not measure this layout';
  if (r.overflow) return 'Still overflows or overlaps';
  if (r.broken) return 'Missing image';
  if (r.issue) return r.issue;
  if (r.concealed) return r.concealed===1?'One detail needs a click':r.concealed+' details need a click';
  const d=r.design;
  const facts=[];
  if (d?.bodySize) facts.push(Math.round(d.bodySize)+' px text');
  else facts.push(r.scale<1?Math.round(r.scale*100)+'% type':'Original type size');
  if (d?.shortEnd) facts.push('short last line in '+d.shortEnd.toLowerCase());
  else if (d?.columns?.length) facts.push(d.columns.join(' / ')+' lines in columns');
  else if (d?.longest>1) facts.push('longest '+d.kind.toLowerCase()+': '+d.longest+' lines');
  else facts.push('fits without hiding text');
  return facts.join(' · ');
}

// Compare readable variants only. Prefer the author's choice for small
// differences, including alternatives that merely tighten unused space.
export function recommendLayout(options, active) {
  const candidates = options.filter(({variant,report:r}) =>
    !['ff-details','ff-simplify'].includes(variant) && r?.available && r.measured &&
    !r.overflow && !r.broken && !r.issue && !r.concealed && r.scale>0);
  const largest=Math.max(0,...candidates.map(c=>c.report.design?.bodySize || 0));
  const score = ({variant, report:r}) => {
    const d=r.design;
    const reduction=d?.bodySize && largest ? 1-d.bodySize/largest : 1-r.scale;
    return reduction*100 + (r.compact ? 2 : 0) + (variant===active ? 0 : 2) +
      Math.max(0,(r.imbalance || 0)-.25)*12 +
      Math.min(12,Math.max(0,(d?.longest || 0)-3)*2) + (d?.shortEnd ? 5 : 0);
  };
  return candidates.sort((a,b)=>score(a)-score(b))[0]?.variant;
}

export function explainChoice(options, active, best) {
  const winner=options.find(o=>o.variant===best), before=options.find(o=>o.variant===active)?.report;
  if (!winner) return 'No clear fit. Check the previews before changing the slide.';
  const r=winner.report;
  if (active===best) return 'Keep '+winner.name+'. '+(designTip(r.design) || 'It fits and keeps the full text visible.');
  const reason=before?.overflow ? 'Fits without cutting off text.' :
    before?.concealed ? 'Shows all the detail without a click.' :
    before?.issue ? 'Avoids the current readability issue.' :
    before?.design?.bodySize && r.design?.bodySize>before.design.bodySize ?
      'Keeps the smallest text at '+Math.round(r.design.bodySize)+' px instead of '+Math.round(before.design.bodySize)+' px.' :
    before?.design?.shortEnd && !r.design?.shortEnd ? 'Avoids the short final line in the '+before.design.shortEnd.toLowerCase()+'.' :
    before?.imbalance>r.imbalance ? 'Balances the column lengths.' :
    before?.design?.longest>r.design?.longest ? 'Reduces the longest block from '+before.design.longest+' lines to '+r.design.longest+'.' :
    'Fits and keeps the full text visible.';
  return winner.name+' recommended. '+reason;
}
