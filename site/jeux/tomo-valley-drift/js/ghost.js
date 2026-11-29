import * as THREE from 'three';
import {groundAttitude} from './roadside.js';

const memory=new Map();
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const angle=(a,b,t)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t;
const format=1;
const prefix='tomo.drift.v4.';
const key=(course,car)=>prefix+course+'.'+car;
function read(k){try{return JSON.parse(localStorage.getItem(k)||'null');}catch{return null;}}
function clean(saved){
 const validTime=Number.isFinite(saved?.bestTime)&&saved.bestTime>0;
 const bestTime=validTime?saved.bestTime:0;
 const bestScore=Number.isFinite(saved?.bestScore)&&saved.bestScore>0?saved.bestScore:0;
 let tape=saved?.tape;
 if(!tape||tape.format!==format||!Array.isArray(tape.frames)||tape.frames.length<2||
   tape.frames.length>1603||Math.abs(tape.frames.at(-1)?.[0]/1000-bestTime)>.06)tape=null;
 if(tape){
  let tm=-1,station=-Infinity;
  for(const row of tape.frames){
   if(!Array.isArray(row)||row.length!==8||!row.every(Number.isFinite)||row[0]<=tm||row[7]<station){tape=null;break;}
   tm=row[0];station=row[7];
  }
 }
 return {bestTime,bestScore,tape};
}
export function legacyRecord(course){
 const s=read(course==='cote'?'tomo.cote.v1.record':'tomo.drift.record.'+course);
 return {time:Number(s?.bestTime)||0,score:Number(s?.bestScore)||0};
}
export function readPersonal(course,car){
 const k=key(course,car), saved=clean(read(k)), current=memory.get(k);
 if(!current)return saved;
 const faster=saved.bestTime&&(!current.bestTime||saved.bestTime<current.bestTime)?saved:current;
 return {...faster,bestScore:Math.max(current.bestScore,saved.bestScore)};
}
export function savePersonal(course,car,time,score,tape){
 const old=readPersonal(course,car),pb=time>0&&(!old.bestTime||time<old.bestTime);
 const result={bestTime:pb?time:old.bestTime,bestScore:Math.max(score,old.bestScore),tape:pb?tape:old.tape};
 const k=key(course,car);memory.set(k,result);
 let persisted=true;
 try{localStorage.setItem(k,JSON.stringify(result));}catch{
  persisted=false;
  try{localStorage.setItem(k,JSON.stringify({...result,tape:null}));}catch{}
 }
 return {record:result,pb,persisted};
}

// Time and position are quantised independently. Long drives thin older frames evenly.
export function recorder(course){
 const frames=[];let interval=100, last=-Infinity,furthest=0;
 return function capture(t,s,force=false){
  const ms=Math.round(t*1000);
  if(!force&&ms-last<interval)return;
  const ground=groundAttitude(course,s);
  furthest=Math.max(furthest,Math.round(10*(s.maxS-course.start)));
  const f=[ms,Math.round(s.x*100),Math.round(s.y*100),Math.round(s.z*100),Math.round(s.heading*1000),
   Math.round((ground.pitch+s.pitch)*1000),Math.round((ground.roll+s.roll)*1000),furthest];
  if(ms===last)frames[frames.length-1]=f;else if(ms>last)frames.push(f);
  last=ms;
  if(frames.length>1600){const keep=frames.filter((_,i)=>i%2===0);frames.splice(0,frames.length,...keep);interval*=2;last=frames.at(-1)[0];}
  if(force)return {format,frames};
 };
}
function pair(rows,target,field){
 let lo=0,hi=rows.length-1;
 while(hi-lo>1){const mid=(lo+hi)>>1;if(rows[mid][field]<target)lo=mid;else hi=mid;}
 return [rows[lo],rows[hi],clamp((target-rows[lo][field])/Math.max(1,rows[hi][field]-rows[lo][field]),0,1)];
}
export function referenceTime(tape,metres){
 if(!tape||metres<1||metres*10>tape.frames.at(-1)[7])return null;
 const [a,b,t]=pair(tape.frames,metres*10,7);return (a[0]+(b[0]-a[0])*t)/1000;
}
export function buildGhost(source){
 // Bake only geometry. The silhouette shares no disposable material or GPU buffers with the player's car.
 const positions=[],normals=[],indices=[];
 const space=new THREE.Matrix4(),rot=new THREE.Matrix3(),p=new THREE.Vector3(),n=new THREE.Vector3();
 source.updateWorldMatrix(true,true);
 const inverse=source.matrixWorld.clone().invert();
 source.traverse(mesh=>{
  if(!mesh.isMesh||mesh.userData.contactShadow||mesh.isInstancedMesh)return;
  const mat=Array.isArray(mesh.material)?mesh.material[0]:mesh.material;
  const label=mat?.name||'';
  if(!mat||mat.isMeshBasicMaterial||/alcantara|leather|nappa|bolster|gauge|dashboard|cabin|liner|recess|pirelli rubber tread|sidewall detail|tread face/i.test(label))return;
  const g=mesh.geometry,pos=g.getAttribute('position'),normal=g.getAttribute('normal');if(!pos||!normal)return;
  space.multiplyMatrices(inverse,mesh.matrixWorld);rot.getNormalMatrix(space);const base=positions.length/3;
  for(let i=0;i<pos.count;i++){
   p.fromBufferAttribute(pos,i).applyMatrix4(space);n.fromBufferAttribute(normal,i).applyNormalMatrix(rot);
   positions.push(p.x,p.y,p.z);normals.push(n.x,n.y,n.z);
  }
  if(g.index){for(const index of g.index.array)indices.push(base+index);}
  else for(let i=0;i<pos.count;i++)indices.push(base+i);
 });
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));g.setIndex(indices);g.computeBoundingSphere();
 const mat=new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{alpha:{value:.28}},
  vertexShader:'varying float rim; void main(){vec4 v=modelViewMatrix*vec4(position,1.); rim=pow(1.-abs(dot(normalize(normalMatrix*normal),normalize(-v.xyz))),2.); gl_Position=projectionMatrix*v;}',
  fragmentShader:'uniform float alpha; varying float rim; void main(){gl_FragColor=vec4(mix(vec3(.12,.53,.48),vec3(.73,1.,.85),rim),alpha*(.35+.65*rim));\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'});
 const mesh=new THREE.Mesh(g,mat);mesh.name='Fantôme personnel';mesh.layers.set(2);mesh.renderOrder=4;mesh.visible=false;mesh.rotation.order='YXZ';
 return {mesh,dispose(){mesh.removeFromParent();g.dispose();mat.dispose();},update(tape,time,car,enabled){
  mesh.visible=false;
  if(!enabled||!tape||time*1000>tape.frames.at(-1)[0])return;
  const [a,b,t]=pair(tape.frames,time*1000,0);
  const mix=i=>a[i]+(b[i]-a[i])*t;
  mesh.position.set(mix(1)/100,mix(2)/100,mix(3)/100);
  mesh.rotation.set(mix(5)/1000,angle(a[4]/1000,b[4]/1000,t),mix(6)/1000,'YXZ');
  const distance=Math.hypot(car.x-mesh.position.x,car.z-mesh.position.z);
  mat.uniforms.alpha.value=.46*clamp((distance-.70)/3.1,0,1);
  mesh.visible=distance>.75;
 }};
}
