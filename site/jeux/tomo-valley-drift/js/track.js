import * as THREE from 'three';
import {createHistoricTrack} from './historic-track.js';

const v = (x,y,z) => new THREE.Vector3(x,y,z);
const anchors = [
  [18,6.4,-132], [8,5.9,-70], [0,5.4,0], [-7,4.8,80],
  [-16,4.6,151], [-2,6.0,232], [45,8.8,313], [91,13.4,385],
  [101,16.1,437], [75,15.5,493], [18,11.4,556], [-12,8.8,623],
  [0,6.7,688], [42,5.1,756], [55,4.7,821], [27,5.8,897],
  [-37,7.8,971], [-55,9.8,1037], [-33,11.1,1097], [20,10.4,1160],
  [75,8.5,1228], [83,6.4,1282], [43,5.0,1358], [15,4.6,1420],
  [9,4.8,1498], [24,5.6,1565], [35,6.2,1640], [31,6.3,1700],
];
const curve = new THREE.CatmullRomCurve3(anchors.map(p=>v(...p)), false, 'centripetal');
curve.arcLengthDivisions = 6000;
const length = curve.getLength();
const count = Math.ceil(length/2.8);
const ds = length/count;
const nodes=[];
let startIndex=0,finishIndex=0;
for(let i=0;i<=count;i++){
  const u=i/count, p=curve.getPointAt(u),dir=curve.getTangentAt(u);
  const h=Math.hypot(dir.x,dir.z), tx=dir.x/h,tz=dir.z/h;
  const before=curve.getTangentAt(Math.max(0,u-.008)), after=curve.getTangentAt(Math.min(1,u+.008));
  const bend=THREE.MathUtils.clamp((after.x*before.z-after.z*before.x)*.14,-.038,.038);
  nodes.push({x:p.x,y:p.y,z:p.z,tx,tz,nx:tz,nz:-tx,s:i*ds,bank:bend,width:5.28+Math.min(.75,Math.abs(bend)*19)});
  if(Math.abs(p.z)<Math.abs(nodes[startIndex].z))startIndex=i;
  if(Math.abs(p.z-1510)<Math.abs(nodes[finishIndex].z-1510))finishIndex=i;
}
function sample(s){
  const f=THREE.MathUtils.clamp(s,0,length)/ds, i=Math.min(count-1,Math.floor(f)),k=f-i, a=nodes[i],b=nodes[i+1];
  const mix=(x,y)=>x+(y-x)*k;
  let tx=mix(a.tx,b.tx),tz=mix(a.tz,b.tz);const inv=1/Math.hypot(tx,tz);tx*=inv;tz*=inv;
  return {x:mix(a.x,b.x),y:mix(a.y,b.y),z:mix(a.z,b.z),tx,tz,nx:tz,nz:-tx,s:i*ds+k*ds,bank:mix(a.bank,b.bank),width:mix(a.width,b.width)};
}
function roadY(r,d){return r.y + r.bank*d-.07*Math.min(1,Math.abs(d)/r.width);}
function point(r,d,up=0){return v(r.x+r.nx*d, roadY(r,d)+up, r.z+r.nz*d);}
function project(x,z, near=null){
 let i0=0,i1=count-1;
 if(near!==null){const i=Math.floor(near/ds);i0=Math.max(0,i-11);i1=Math.min(count-1,i+11);}
 let best=i0, ratio=0, min=Infinity;
 for(let i=i0;i<=i1;i++){
   const a=nodes[i],b=nodes[i+1],dx=b.x-a.x,dz=b.z-a.z;
   const k=THREE.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz),0,1);
   const d=(a.x+dx*k-x)**2+(a.z+dz*k-z)**2;
   if(d<min){best=i;ratio=k;min=d;}
 }
 const r=sample((best+ratio)*ds);
 r.lateral=(x-r.x)*r.nx+(z-r.z)*r.nz;
 return r;
}
const start=nodes[startIndex].s, finish=nodes[finishIndex].s;
const boundaries=[start,start+.335*(finish-start),start+.68*(finish-start),finish];
const sectors=['La Promenade','Les lacets du belvédère','Baie de Sainte-Marie'];
const coast={id:'cote',closed:false,nodes,ds,length,start,finish,distance:finish-start,boundaries,sectors,sample,point,roadY,project};
export const courses={
 cote:{poster:'./assets/poster.jpg', name:'Côte Blanche', title:['CÔTE','BLANCHE'], location:'Nouméa', format:'Spéciale', caption:'Enchaîne les glisses au bord de la baie de Sainte-Marie.', detail:'Grandes courbes en bord de lagon', color:'#d2f877'},
 noumea:{poster:'./assets/routes/noumea.webp', name:'Nouméa · Pierre-Vernier', title:['PIERRE','VERNIER'], location:'Nouméa', format:'Boucle historique', caption:'Un tour de la promenade Pierre-Vernier, entre palmiers et baie de Sainte-Marie.', detail:'Boucle originale de Côte Blanche', color:'#82dcde'},
 tomo:{poster:'./assets/routes/tomo.webp', name:'Tomo Valley', title:['TOMO','VALLEY'], location:'Boulouparis', format:'Boucle historique', caption:'Place la voiture avant les épingles de la vallée de Tomo.', detail:'Épingles dans la savane de Boulouparis', color:'#ebb47b'}
};
const tracks=new Map([['cote',coast]]);
export function getTrack(id){
 if(!Object.hasOwn(courses,id))return coast;
 if(!tracks.has(id))tracks.set(id,createHistoricTrack(id));
 return tracks.get(id);
}
export let track=coast;
export function activateTrack(id){track=getTrack(id);return track;}
export function shoreDistance(s){return 18.5+3.5*Math.sin(s*.014)+4.6*Math.sin(s*.007-1)+9*(.5+.5*Math.sin(s*.004+.7));}
export function landHeight(r,d){
 if(d<0){
  const dist=-d, edge=shoreDistance(r.s);
  if(dist<=r.width+1)return roadY(r,d)-.09;
  if(dist<edge-3.1)return roadY(r,-r.width)-.05-(dist-r.width)*.027;
  const top=roadY(r,-r.width)-.05-(edge-3.1-r.width)*.027;
  const u=Math.max(0,(dist-(edge-3.1))/11);
  return top*(1-Math.min(1,u)) - Math.min(1,u)*1.8 + .22*Math.sin(r.s*.18)*Math.sin(Math.min(1,u)*Math.PI);
 }
 const shoulder=r.width+1.7;
 if(d<shoulder)return roadY(r,d)-.09;
 const x=d-shoulder, s=r.s;
 const ramp=1-Math.exp(-x*.009);
 return roadY(r,shoulder)-.09+x*.085 + ramp*(13+9*Math.sin(s*.007+.2)+6*Math.cos(s*.013+x*.045)+5*Math.sin(x*.069-s*.017))+Math.max(0,x-60)*(.12+.05*Math.sin(s*.012));
}
