(function(root){'use strict';const I=[1,0,0,1,0,0];const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];const point=(m,p)=>[m[0]*p[0]+m[2]*p[1]+m[4],m[1]*p[0]+m[3]*p[1]+m[5]];const translate=(x,y)=>[1,0,0,1,x,y];const around=(m,x,y)=>multiply(translate(x,y),multiply(m,translate(-x,-y)));const corners=b=>[[b.x,b.y],[b.x+b.w,b.y],[b.x+b.w,b.y+b.h],[b.x,b.y+b.h]];const fromPoints=points=>{
 let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
 for(const [px,py] of points){x=Math.min(x,px);y=Math.min(y,py);right=Math.max(right,px);bottom=Math.max(bottom,py)}
 return {x,y,w:right-x,h:bottom-y};
};const transformBounds=(b,m)=>fromPoints(corners(b).map(p=>point(m,p)));const union=boxes=>{
 if(!boxes.length)return null;
 let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
 for(const b of boxes){x=Math.min(x,b.x);y=Math.min(y,b.y);right=Math.max(right,b.x+b.w);bottom=Math.max(bottom,b.y+b.h)}
 return {x,y,w:right-x,h:bottom-y};
};const contains=(outer,b)=>b.x>=outer.x&&b.y>=outer.y&&b.x+b.w<=outer.x+outer.w&&b.y+b.h<=outer.y+outer.h;const rect=(a,b)=>({x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),w:Math.abs(a[0]-b[0]),h:Math.abs(a[1]-b[1])});const inverse=m=>{const d=m[0]*m[3]-m[1]*m[2];return d?[m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d]:I.slice()};
function segmentInterval(a,b,box){
 let first=0,last=1;
 for(const [axis,min,max] of [[0,box.x,box.x+box.w],[1,box.y,box.y+box.h]]){
  const delta=b[axis]-a[axis];
  if(!delta){
   if(a[axis]<min||a[axis]>max)return null;
   continue;
  }
  const u=(min-a[axis])/delta,v=(max-a[axis])/delta;
  first=Math.max(first,Math.min(u,v));
  last=Math.min(last,Math.max(u,v));
  if(first>last)return null;
 }
 return [first,last];
}
function segmentIntervals(a,b,boxes){
 const ranges=boxes.map(box=>segmentInterval(a,b,box)).filter(Boolean).sort((r,s)=>r[0]-s[0]);
 const merged=[];
 for(const [lo,hi] of ranges){
  const last=merged.at(-1);
  if(last&&lo<=last[1]+1e-9)last[1]=Math.max(last[1],hi);
  else merged.push([lo,hi]);
 }
 return merged;
}
const interpolate=(a,b,t)=>t===0?a:t===1?b:[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
function splitPath(points,box,keepInside,project=I){
 const boxes=Array.isArray(box)?box:[box];
 if(!points.length)return [];
 const projectPoint=p=>point(project,p);
 const inside=p=>boxes.some(b=>contains(b,{x:p[0],y:p[1],w:0,h:0}));
 if(points.length===1)return inside(projectPoint(points[0]))===keepInside?[points]:[];
 const results=[];
 let run=null,continues=false,a=projectPoint(points[0]);
 for(let i=1;i<points.length;i++){
  const b=projectPoint(points[i]),intervals=segmentIntervals(a,b,boxes);
  const ranges=keepInside?intervals:[];
  if(!keepInside){
   let previous=0;
   for(const [lo,hi] of intervals){
    if(lo===hi)continue;
    if(previous<lo)ranges.push([previous,lo]);
    previous=hi;
   }
   if(previous<1)ranges.push([previous,1]);
  }
  for(const [start,end] of ranges){
   if(start===end)continue;
   const from=interpolate(points[i-1],points[i],start),to=interpolate(points[i-1],points[i],end);
   if(!continues||start!==0){run=[from];results.push(run)}
   if(to[0]!==run.at(-1)[0]||to[1]!==run.at(-1)[1])run.push(to);
   continues=end===1;
  }
  if(!ranges.length||ranges.at(-1)[1]!==1)continues=false;
  a=b;
 }
 return results;
}
const G={I,multiply,point,translate,around,corners,fromPoints,transformBounds,union,contains,rect,inverse,segmentInterval,segmentIntervals,interpolate,splitPath};root.BoardGeometry=G;if(typeof module!=='undefined')module.exports=G;})(globalThis);
