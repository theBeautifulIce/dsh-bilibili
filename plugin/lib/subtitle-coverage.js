export function mergeRanges(ranges){
  const out=[];for(const [a,b] of [...ranges].sort((x,y)=>x[0]-y[0])){if(out.length&&a<=out.at(-1)[1])out.at(-1)[1]=Math.max(out.at(-1)[1],b);else out.push([a,b])}return out;
}
export function coverageGaps(ranges,duration){
  let end=0;const gaps=[];for(const [a,b] of ranges){if(a>end)gaps.push([end,a]);end=Math.max(end,b)}if(end<duration)gaps.push([end,duration]);return gaps;
}
export function subtitleCoverage(lines,duration){
  const ranges=mergeRanges(lines.filter(l=>String(l.content??'').trim()&&Number.isFinite(l.from)&&Number.isFinite(l.to)).map(l=>[Math.max(0,l.from),Math.min(duration,l.to)]).filter(([a,b])=>b>a));
  const gaps=coverageGaps(ranges,duration),missing=gaps.reduce((n,[a,b])=>n+b-a,0);
  // Many brief holes in a sparse track are as significant as a single long one.
  const significant=gaps.filter(([a,b])=>!ranges.length||b-a>=15||missing>duration*0.35);
  return {ranges,significant};
}
