// Sort by measured outcomes, then keep the author's choice. Never recommend
// a layout that conceals text or a variant that was not measured.
export function recommendLayout(options, active) {
  const candidates = options.filter(({variant,report:r}) =>
    !['ff-details','ff-simplify'].includes(variant) && r?.available && r.measured && !r.overflow && !r.broken);
  const score = ({variant, report:r}) =>
    (r.issue ? 100 : 0) + (1-r.scale)*100 + (r.compact ? 2 : 0) +
    (variant===active ? 0 : 1) + Math.max(0,r.imbalance-.25)*6;
  return candidates.sort((a,b)=>score(a)-score(b))[0]?.variant;
}
