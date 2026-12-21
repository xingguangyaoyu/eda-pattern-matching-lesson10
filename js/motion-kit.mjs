// Stateless presentation helpers. Source facts belong to the lesson's model.
// Call from renderScene(scene,time,...) using the existing audio clock.
const finite = (v,name) => { if(typeof v!=='number'||!Number.isFinite(v))throw new TypeError(`${name} must be finite`);return v; };
const clamp = v => Math.max(0,Math.min(1,v));
const copy = v => structuredClone(v);
export function phaseAt(time,start,end){
 finite(time,'time');finite(start,'start');finite(end,'end');
 if(end<=start)throw new RangeError('end must exceed start');
 return clamp((time-start)/(end-start));
}
export const smooth = u => {u=clamp(finite(u,'progress'));return u*u*(3-2*u);};
export function interpolate(from,to,progress){
 const u=clamp(finite(progress,'progress'));
 if(typeof from==='number'&&typeof to==='number')return finite(from,'from')+(finite(to,'to')-from)*u;
 if(Array.isArray(from)&&Array.isArray(to)&&from.length===to.length)return from.map((x,i)=>interpolate(x,to[i],u));
 if(from&&to&&Object.getPrototypeOf(from)===Object.prototype&&Object.getPrototypeOf(to)===Object.prototype){
  const keys=Object.keys(from);if(keys.length!==Object.keys(to).length||keys.some(k=>!Object.hasOwn(to,k)))throw new TypeError('state keys must match');
  return Object.fromEntries(keys.map(k=>[k,interpolate(from[k],to[k],u)]));
 }
 throw new TypeError('interpolate accepts matching numeric shapes; categorical state changes require explicit events');
}
export function traceAt(events,time){
 finite(time,'time');
 if(!Array.isArray(events))throw new TypeError('trace must be an array');
 let previous=-Infinity;const ids=new Set();
 for(const e of events){
  if(!e||typeof e.id!=='string'||!e.id||ids.has(e.id))throw new TypeError('trace IDs must be unique strings');
  ids.add(e.id);finite(e.start,'event start');finite(e.end,'event end');
  if(e.start<previous||e.end<=e.start)throw new RangeError('trace events must be ordered and non-overlapping');
  previous=e.end;
 }
 const completed=events.filter(e=>e.end<=time),active=events.find(e=>e.start<=time&&time<e.end);
 return {completed:copy(completed),active:active?copy(active):null,
  progress:active?phaseAt(time,active.start,active.end):null,
  state:copy(active?.from??completed.at(-1)?.to??events[0]?.from??null)};
}
export function contributionAt(items,time){
 finite(time,'time');const ids=new Set();
 const parts=items.map(e=>{
  if(typeof e.id!=='string'||!e.id||ids.has(e.id))throw new TypeError('contribution IDs must be unique strings');ids.add(e.id);
  const p=phaseAt(time,e.start,e.end),value=finite(e.value,'contribution value');
  return {id:e.id,progress:p,visualValue:value*p,settled:time>=e.end,value};
 });
 return {parts,visualTotal:parts.reduce((s,x)=>s+x.visualValue,0),settledTotal:parts.reduce((s,x)=>s+(x.settled?x.value:0),0),complete:parts.every(x=>x.settled)};
}
export function polylineAt(points,progress){
 if(!Array.isArray(points)||points.length===0)throw new TypeError('path needs points');
 points.forEach(p=>{if(!Array.isArray(p)||p.length!==2)throw new TypeError('use [x,y] points');p.forEach(v=>finite(v,'coordinate'));});
 const p=clamp(finite(progress,'progress'));
 if(p===1)return copy(points);
 const lengths=points.slice(1).map((b,i)=>Math.hypot(b[0]-points[i][0],b[1]-points[i][1]));
 const length=lengths.reduce((a,b)=>a+b,0);
 if(!length)return [copy(points[0])];
 let remain=length*p;const result=[copy(points[0])];
 for(let i=0;i<lengths.length;i++){
  if(lengths[i]===0)continue;
  if(remain>=lengths[i]){result.push(copy(points[i+1]));remain-=lengths[i];}
  else{if(remain>0)result.push(interpolate(points[i],points[i+1],remain/lengths[i]));break;}
 }
 return result;
}
export function cameraBox(bounds,padding=0){
 const {x,y,width,height}=bounds;[x,y,width,height,padding].forEach(v=>finite(v,'camera bound'));
 if(width<=0||height<=0||padding<0)throw new RangeError('positive viewport size and nonnegative padding required');
 return {x:x-padding,y:y-padding,width:width+2*padding,height:height+2*padding};
}
