import * as THREE from 'three';
import {track, landHeight, shoreDistance} from './track.js';
import {createScenery} from './scenery.js';
import {makeSurfaces,makeLagoon} from './surfaces.js';
import {addVenueScenery} from './venues.js';
import {collisionGrid} from './roadside.js';

const v=(x,y,z)=>new THREE.Vector3(x,y,z);
const clamp=THREE.MathUtils.clamp;
function seeded(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};}
function obstacle(list,a,b,radius){list.push({ax:a.x,az:a.z,bx:b.x,bz:b.z,radius});}
function terrainPoint(r,d){
 const q=track.point(r,Math.min(d,29));if(d>29)q.x+=d-29;
 q.y=landHeight(r,d);return q;
}
function surfaceMesh(scene, pos,uv,idx,mat,colors=null){
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);
 if(colors)g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
 g.computeVertexNormals();const m=new THREE.Mesh(g,mat);m.receiveShadow=true;scene.add(m);return m;
}
function pathStrip(scene,material,offsets,pointAt,rows,uvScale=5,colorAt=null){
 const pos=[],uv=[],idx=[],colors=[],n=offsets.length;
 for(let j=0;j<rows.length;j++){
  const r=rows[j];
  for(let i=0;i<n;i++){const d=typeof offsets[i]==='function'?offsets[i](r):offsets[i],p=pointAt(r,d);
   pos.push(p.x,p.y,p.z);uv.push(d/uvScale,r.s/uvScale);
   if(colorAt){const c=colorAt(r,d,p);colors.push(c.r,c.g,c.b);}
   if(j&&i){const a=(j-1)*n+i-1,b=a+1,c=a+n,e=c+1;idx.push(a,c,b,b,c,e);}
  }
 }
 return surfaceMesh(scene,pos,uv,idx,material,colorAt?colors:null);
}
function brokenStripe(scene,segments,mat){
 const pos=[],uv=[],idx=[];
 for(const [s0,s1,left,right,h] of segments){
  const count=Math.max(1,Math.ceil((s1-s0)/3)),start=pos.length/3;
  for(let i=0;i<=count;i++){const r=track.sample(s0+(s1-s0)*i/count);
   for(const d of [left,right]){const val=typeof d==='function'?d(r):d, p=track.point(r,val,h);pos.push(p.x,p.y,p.z);uv.push(val*1.6,r.s*.3);}
   if(i){const a=start+(i-1)*2;idx.push(a,a+2,a+1,a+1,a+2,a+3);}
  }
 }
 return surfaceMesh(scene,pos,uv,idx,mat);
}
function batch(scene,geometry,material,matrices,cast=true){
 if(!matrices.length)return;const m=new THREE.InstancedMesh(geometry,material,matrices.length);
 for(let i=0;i<matrices.length;i++)m.setMatrixAt(i,matrices[i]);m.castShadow=cast;m.receiveShadow=true;m.computeBoundingSphere();scene.add(m);return m;
}
const basis=new THREE.Object3D(),unitUp=v(0,1,0);
function transform(p,scale,yaw=0){basis.position.copy(p);basis.scale.copy(scale);basis.rotation.set(0,yaw,0);basis.updateMatrix();return basis.matrix.clone();}
function beamMatrix(a,b,width,height){
 const delta=b.clone().sub(a),len=delta.length();const fwd=delta.normalize(), x=v(fwd.z,0,-fwd.x).normalize(), y=new THREE.Vector3().crossVectors(fwd,x).normalize();
 const m=new THREE.Matrix4().makeBasis(x,y,fwd);m.scale(v(width,height,len+.035));m.setPosition(a.clone().lerp(b,.5));return m;
}
function eventTexture(title,sub,bg='#142e33',accent='#b9f164'){
 const canvas=document.createElement('canvas');canvas.width=768;canvas.height=224;const c=canvas.getContext('2d');
 c.fillStyle=bg;c.fillRect(0,0,768,224);c.fillStyle=accent;c.fillRect(0,0,13,224);
 c.textAlign='left';c.fillStyle=accent;c.font='bold 30px Arial';c.fillText(sub,48,61);
 c.fillStyle='#fff9e8';c.font='italic bold 75px Arial';c.fillText(title,44,157,685);
 const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t;
}
function coastBuildings(scene,rng,placements){
 const g=new THREE.BoxGeometry(1,1,1);
 const facades=['#b9b4a7','#c5b5a4','#c5c2b0','#b1b7b2'];const batches=facades.map(()=>[]),glass=[],roofs=[],balconies=[];
 // Distant apartment blocks run along the foreshore and beyond the finish.
 for(let i=0;i<83;i++){const s=track.length*(.68+rng()*.32),r=track.sample(s),d=94+rng()*175,p=terrainPoint(r,d),width=7+rng()*10,depth=6+rng()*8,h=5+rng()*17;
  p.y+=h*.5;const rot=rng()*.65;const b=Math.floor(rng()*batches.length);batches[b].push(transform(p,v(width,h,depth),rot));
  roofs.push(transform(p.clone().add(v(0,h*.5,0)),v(width+1.2,.44,depth+1.2),rot));
  const q=new THREE.Quaternion().setFromAxisAngle(unitUp,rot);
  for(let j=2;j<h-.4;j+=3.1){
   for(const face of [-1,1]){
    const center=p.clone().add(v(0,j-h*.5,face*(depth*.5+.035)).applyQuaternion(q));
    glass.push(transform(center,v(width*.81,1.02,.055),rot));
    balconies.push(transform(center.clone().add(v(0,-.69,face*.36).applyQuaternion(q)),v(width*.90,.18,1.0),rot));
   }
   glass.push(transform(p.clone().add(v(-width*.5-.03,j-h*.5,0).applyQuaternion(q)),v(.04,.89,depth*.69),rot));
  }
 }
 for(let i=0;i<batches.length;i++)batch(scene,g,new THREE.MeshStandardMaterial({color:facades[i],roughness:.87}),batches[i],false);
 batch(scene,g,new THREE.MeshStandardMaterial({color:'#677875',roughness:.5,metalness:.2}),glass,false);
 batch(scene,g,new THREE.MeshStandardMaterial({color:'#9faaa4',roughness:.73}),roofs,false);
 batch(scene,g,new THREE.MeshStandardMaterial({color:'#c4c1af',roughness:.83}),balconies,false);
}
function island(scene,cx,cz,rx,rz,h,seed){
 const pos=[],uv=[],idx=[],col=[], rings=21,sectors=125, rng=seeded(seed);
 const phases=Array.from({length:6},()=>rng()*6.28);
 const sea=new THREE.Color('#535e50'),brush=new THREE.Color('#495b46'),pale=new THREE.Color('#82816a');
 for(let j=0;j<=rings;j++){const radial=j/rings;
  for(let i=0;i<=sectors;i++){const angle=i/sectors*Math.PI*2,rel=1+.095*Math.sin(3*angle+phases[0])+.075*Math.sin(5*angle+phases[1])+.027*Math.sin(11*angle+phases[3]);
   const x=rx*radial*rel*Math.cos(angle),z=rz*radial*rel*Math.sin(angle);
   const und=Math.sin(x*.018+z*.027+phases[2])*Math.sin(z*.011+phases[4])+.5*Math.cos(x*.05-z*.024);
   const profile=Math.pow(Math.max(0,1-radial*radial),1.85);const y=h*profile*(.79+.23*und+.045*Math.sin(x*.079+z*.061))-3.5;
   pos.push(x+cx,y,z+cz);uv.push(x/100,z/100);const c=brush.clone().lerp(sea,.35+.26*und).lerp(pale,.18+.18*Math.sin(x*.053+z*.022)*Math.cos(z*.039));col.push(c.r,c.g,c.b);
   if(j&&i){const a=(j-1)*(sectors+1)+i-1,b=a+1,c=a+sectors+1,d=c+1;idx.push(a,b,c,b,d,c);}
  }
 }
 const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,side:THREE.DoubleSide});
 surfaceMesh(scene,pos,uv,idx,m,col);
}
export function buildWorld(scene,sunDirection,skyTexture,textureLoader){
 const mats=makeSurfaces({environment:skyTexture,sunDirection,textureLoader,textureRoot:'./assets/surf/'});
 if(track.closed)return buildHistoricWorld(scene,sunDirection,skyTexture,mats);
 const lagoon=makeLagoon(sunDirection,skyTexture);scene.add(lagoon.group);
 const obstacles=[];
 const rows=track.nodes, white=new THREE.MeshStandardMaterial({color:'#e9e1c6',roughness:.82,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-1});
 const strip=(mat,off,fn,uvSize)=>pathStrip(scene,mat,off,fn,rows,uvSize);
 const road=(r,d)=>track.point(r,d),left=r=>-r.width,right=r=>r.width;
 const rng=seeded(729104);
 const ground=mats.land;ground.vertexColors=true;ground.side=THREE.DoubleSide;
 const groundRows=rows.filter((_,i)=>i%2===0||i===rows.length-1);
 const cols=[r=>-shoreDistance(r.s)-18,r=>-shoreDistance(r.s)-12,r=>-shoreDistance(r.s)-9,r=>-shoreDistance(r.s)-6,r=>-shoreDistance(r.s)-3,r=>-shoreDistance(r.s),r=>-shoreDistance(r.s)+3,-12,-9,-6,0,6,9,13,18,24,31,39,48,59,71,84,100,121,148,181,225,280,352,440,570,740,930];
 const green=new THREE.Color('#acb68b'),dry=new THREE.Color('#c4ac83'),cliff=new THREE.Color('#bcad98'),beach=new THREE.Color('#d9c8a7');
 pathStrip(scene,ground,cols,terrainPoint,groundRows,11,(r,d,p)=>{
  if(d<-shoreDistance(r.s)+1)return cliff.clone().lerp(beach,.45+.22*Math.sin(p.z*.078+p.x*.055));
  const a=Math.sin(p.x*.021+p.z*.013)+Math.sin(p.x*.047-p.z*.031)*.4;
  return green.clone().lerp(dry,clamp(.30+.30*a,0,.92));
 });
 strip(mats.shoulder,[r=>-r.width-1.15,r=>-r.width+.12,r=>r.width-.12,r=>r.width+1.4],(r,d)=>track.point(r,d,-.027),4.7);
 strip(mats.asphalt,[left,r=>-r.width*.52,0,r=>r.width*.52,right],road,5);
 const promenade=(r,d)=>{const p=track.point(r,d);p.y=landHeight(r,d)+.14;return p;};
 strip(mats.promenade,[r=>-r.width-5.1,r=>-r.width-1.02],promenade,3.4);
 const concrete=new THREE.MeshStandardMaterial({color:'#a49d88',roughness:.86});
 strip(concrete,[r=>-r.width-1.03,r=>-r.width-.80],(r,d)=>track.point(r,d,.087),3);
 // Painted lane lines and narrow smooth lane shoulders.
 const marks=[];for(let s=1;s<track.length-4;s+=12.4)marks.push([s,s+3.7,-.068,.068,.017]);
 marks.push([.2,track.length-.2,r=>-r.width+.29,r=>-r.width+.40,.019],[.2,track.length-.2,r=>r.width-.40,r=>r.width-.29,.019]);
 brokenStripe(scene,marks,white);
 const lines=[];for(const s of [track.start+4,track.finish])for(let i=0;i<20;i++){const r=track.sample(s),w=r.width*.096,pos=-r.width*.96+i*w;
  for(let row=0;row<2;row++)if((i+row)%2===0)lines.push([s+row*.45,s+(row+1)*.45,pos,pos+w,.026]);}
 brokenStripe(scene,lines,white);
 const places=Object.fromEntries(['palms','pines','broadleaf','lamps','boats','boulders','benches','bollards','villas','scrub'].map(k=>[k,[]]));
 const solidSizes={palms:.26,pines:.38,broadleaf:.48,lamps:.13,boulders:.65,benches:.48,bollards:.12};
 const put=(key,pt,yaw,scale)=>{
  places[key].push({x:pt.x,y:pt.y,z:pt.z,yaw,scale});
  if(solidSizes[key])obstacle(obstacles,pt,pt,solidSizes[key]*scale);
 };
 const posts=[],rail1=[],rail2=[],wallPosts=[],wallBars=[];
 const steel=new THREE.MeshStandardMaterial({color:'#84908a',metalness:.7,roughness:.34});
 const dark=new THREE.MeshStandardMaterial({color:'#324544',metalness:.65,roughness:.52});
 const metalG=new THREE.BoxGeometry(1,1,1);
 for(let s=3;s<track.length-6;s+=4.2){
  const r=track.sample(s),next=track.sample(s+4.2),d=-r.width-5.32,e=-next.width-5.32;
  const a=terrainPoint(r,d),b=terrainPoint(next,e);
  if(Math.sin(s*.014+.3)<.67){obstacle(obstacles,a,b,.07);wallPosts.push(transform(a.clone().add(v(0,.56,0)),v(.11,1.08,.11)));
   for(const h of [.46,.98])wallBars.push(beamMatrix(a.clone().add(v(0,h,0)),b.clone().add(v(0,h,0)),.064,h>.8?.072:.053));}
  if(Math.sin(s*.012-1)>.16 && s>track.start+35){
   const inA=track.point(r,r.width+1.18,.46),inB=track.point(next,next.width+1.18,.46);
   obstacle(obstacles,inA,inB,.10);
   posts.push(transform(inA.clone().add(v(0,-.05,0)),v(.105,.86,.17),Math.atan2(r.tx,r.tz)));
   rail1.push(beamMatrix(inA.clone().add(v(0,.20,0)),inB.clone().add(v(0,.20,0)),.14,.16));
   rail2.push(beamMatrix(inA.clone().add(v(0,.073,0)),inB.clone().add(v(0,.073,0)),.11,.09));}
 }
 batch(scene,metalG,steel,rail1);batch(scene,metalG,steel,rail2);batch(scene,metalG,dark,posts);
 batch(scene,metalG,dark,wallPosts);batch(scene,metalG,steel,wallBars);
 const shore=groundRows.filter((_,i)=>i%3===0).map(r=>terrainPoint(r,-shoreDistance(r.s)-12));lagoon.setShoreline?.(shore);
 for(let s=3;s<track.length;s+=5.7){
   const r=track.sample(s),yaw=Math.atan2(r.tx,r.tz);
   for(let k=0;k<3;k++){const d=-shoreDistance(s)-rng()*10;const p=terrainPoint(r,d);put('boulders',p,rng()*6.28,.55+rng()*1.6);}
   if(rng()<.32){const d=-(r.width+7+rng()*4);put('palms',terrainPoint(r,d),rng()*6.28,.74+rng()*.51);}
   if(rng()<.14){const d=-(r.width+11+rng()*3);put('pines',terrainPoint(r,d),rng()*6.28,.63+rng()*.49);}
   for(let j=0;j<3;j++){const d=10+rng()*(j?155:28);const p=terrainPoint(r,d);const key=rng()<.27?'pines':'broadleaf';
    if(!(s>track.start-10&&s<track.start+20&&d<20))put(key,p,rng()*6.28,.64+rng()*.79);}
   if(rng()<.13){const d=33+rng()*65;put('villas',terrainPoint(r,d),yaw-1.57+(rng()-.5)*.65,.86+rng()*.4);}
 }
 for(let s=16;s<track.length;s+=39){const r=track.sample(s);
  put('lamps',terrainPoint(r,-r.width-4.70),Math.atan2(r.tx,r.tz),.86);
  if(Math.round(s)%3!==0)put('benches',terrainPoint(r,-r.width-4.04),Math.atan2(r.tx,r.tz)-1.57,1);
  put('bollards',track.point(r,r.width+.53,-.07),Math.atan2(r.tx,r.tz),.88);
 }
 for(const [s,d] of [[98,-70],[170,-117],[260,-87],[340,-186],[465,-95],[503,-145],[805,-79],[826,-122],[866,-150],[932,-80],[1320,-160],[1404,-105],[1540,-210],[1710,-95]]){
   const r=track.sample(Math.min(track.length-1,s)),p=terrainPoint(r,d);p.y=.01;put('boats',p,rng()*6.28,.85+rng()*.5);}
 // Coastal scrub grows in irregular patches between tree trunks and above the riprap.
 for(let s=0;s<track.length;s+=4.6+rng()*7.8){
  const landward=rng()>.27,offset=landward?9+rng()*44:-12-rng()*6.5;
  const cluster=3+Math.floor(rng()*6);
  for(let k=0;k<cluster;k++){
   const r=track.sample(clamp(s+(rng()-.5)*14,0,track.length));let d=offset+(rng()-.5)*(landward?12:4);
   if(landward)d=Math.max(r.width+2.15,d);else d=Math.max(-shoreDistance(r.s)-1,Math.min(-r.width-6.3,d));
   const p=terrainPoint(r,d);put('scrub',p,rng()*6.28,(landward?.64:.40)+rng()*(landward?1.1:.58));}
 }
 coastBuildings(scene,rng,places);
 island(scene,-490,-525,114,69,19,6);island(scene,-810,-360,212,97,47,45);
 island(scene,-780,550,258,105,57,8);island(scene,-1030,1430,440,173,100,13);
 island(scene,-390,2420,770,270,160,22);island(scene,110,2670,650,240,230,41);
 island(scene,640,-900,490,360,210,36);
 const scenery=createScenery(scene,places);
 const darkMat=new THREE.MeshStandardMaterial({color:'#314443',roughness:.56,metalness:.38});
 function board(s,d,title,sub,side=1){
  const r=track.sample(s),p=terrainPoint(r,d),yaw=Math.atan2(r.tx,r.tz)+Math.PI+(side<0?.19:-.11);
  obstacle(obstacles,p,p,.35);
  const station=new THREE.Group();station.position.copy(p);station.rotation.y=yaw;scene.add(station);
  const face=new THREE.Mesh(new THREE.BoxGeometry(3.25,.98,.11),darkMat);face.position.y=1.84;face.castShadow=true;station.add(face);
  const art=new THREE.Mesh(new THREE.PlaneGeometry(3.23,.96),new THREE.MeshStandardMaterial({map:eventTexture(title,sub),roughness:.72}));art.position.set(0,1.84,.061);station.add(art);
  for(const x of [-1.13,1.13]){const foot=new THREE.Mesh(new THREE.BoxGeometry(.09,1.55,.10),steel);foot.position.set(x,.78,0);station.add(foot);}
 }
 board(track.start+68,8.2,'CÔTE BLANCHE','NOUMÉA • PROMENADE');
 board(track.boundaries[1]-28,8.7,'BELVÉDÈRE','SECTEUR 02');
 board(track.boundaries[2]-18,8.5,'SAINTE-MARIE','SECTEUR 03');
 board(track.finish+18,8.5,'ARRIVÉE','TOMO VALLEY DRIFT');
 const eventTex=eventTexture('TOMO','VALLEY DRIFT','#133a3a','#c8f76a');
 function timingGate(s,finish){
   const r=track.sample(s),yaw=Math.atan2(r.tx,r.tz);
   for(const sign of [-1,1]){
    const p=terrainPoint(r,sign*(r.width+1.0)),mast=new THREE.Mesh(new THREE.CylinderGeometry(.04,.065,4.15,8),steel);
    obstacle(obstacles,p,p,.08);mast.position.copy(p).y+=2.07;mast.castShadow=true;scene.add(mast);
    const banner=new THREE.Mesh(new THREE.PlaneGeometry(1.22,2.72),new THREE.MeshStandardMaterial({map:eventTex,side:THREE.DoubleSide,roughness:.82}));
    banner.position.copy(p).add(v(r.nx*sign*.62,2.66,r.nz*sign*.62));banner.rotation.y=yaw+Math.PI;scene.add(banner);
   }
 }
 timingGate(track.start+5,false);timingGate(track.finish,true);
 return {lagoon,scenery,contacts:collisionGrid(obstacles),update(t,high,reflections=false){lagoon.update(t,{skyTexture,high,reflections});mats.update?.(t,{skyTexture,high});scenery?.update?.(t);}};
}

function historicLandscape(scene,mats){
 const xs=track.nodes.map(r=>r.x),zs=track.nodes.map(r=>r.z);
 function axis(values){
  const lo=Math.floor((Math.min(...values)-65)/4)*4,hi=Math.ceil((Math.max(...values)+65)/4)*4;
  const outer=[8,20,39,68,110,168,245,350,505,740,1000];
  const arr=outer.map(d=>lo-d).reverse();
  for(let i=lo;i<=hi;i+=4)arr.push(i);
  return arr.concat(outer.map(d=>hi+d));
 }
 const xAxis=axis(xs),zAxis=axis(zs),pos=[],uv=[],idx=[],colors=[];
 const rural=track.id==='tomo',green=new THREE.Color(rural?'#a6ab75':'#b3be99');
 const straw=new THREE.Color(rural?'#cfa474':'#bed2a3'),earth=new THREE.Color(rural?'#c08e69':'#e0c598');
 const tint=new THREE.Color(),cols=xAxis.length;
 for(let j=0;j<zAxis.length;j++)for(let i=0;i<cols;i++){
  const x=xAxis[i],z=zAxis[j],y=track.groundAt(x,z);
  pos.push(x,y,z);uv.push(x/12,z/12);
  const n=.47+.21*Math.sin(x*.044+z*.027)+.20*Math.sin(x*.021-z*.034)*Math.sin(z*.031);
  tint.copy(green).lerp(straw,clamp(n,0,1));
  if(!rural&&x>track.shorelineX(z)-2)tint.lerp(earth,.7);
  colors.push(tint.r,tint.g,tint.b);
  if(i&&j){const a=(j-1)*cols+i-1;idx.push(a,a+cols,a+1,a+1,a+cols,a+cols+1);}
 }
 mats.land.vertexColors=true;
 surfaceMesh(scene,pos,uv,idx,mats.land,colors);
}

function historicGate(scene,obstacles){
 const r=track.sample(track.start),width=16;
 const rig=new THREE.Group();rig.position.copy(track.point(r,0));rig.rotation.y=Math.atan2(r.tx,r.tz)+Math.PI;scene.add(rig);
 const steel=new THREE.MeshStandardMaterial({color:'#37454a',roughness:.48,metalness:.7});
 const warm=new THREE.MeshStandardMaterial({color:track.id==='tomo'?'#cf9b66':'#78b9b4',roughness:.55,metalness:.22});
 function bar(x,y,z,w,h,d,mat=steel){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);m.castShadow=true;rig.add(m);return m;}
 for(const sign of [-1,1]){
  const x=sign*width*.5;
  const base=track.point(r,x);obstacle(obstacles,base,base,.42);
  bar(x,.18,0,.71,.36,1.0);bar(x,2.65,-.24,.11,5.2,.11);bar(x,2.65,.24,.11,5.2,.11);
  for(let y=.63;y<5.2;y+=.73){const brace=bar(x,y,0,.069,.84,.066);brace.rotation.x=(Math.round(y/.73)%2?1:-1)*.57;}
 }
 bar(0,5.15,0,width+.27,.41,.53);bar(0,4.91,0,width+.27,.09,.55,warm);
 for(const side of [-1,1]){
  const valley=track.id==='tomo',label=side>0?(valley?'TOMO VALLEY':'CÔTE BLANCHE'):(valley?'LIGNE D’ARRIVÉE':'SAINTE-MARIE');
  const sub=side>0?(valley?'DRIFT  /  988':'PROMENADE PIERRE-VERNIER'):'ARRIVÉE';
  const mat=new THREE.MeshStandardMaterial({map:eventTexture(label,sub),roughness:.78});
  const panel=new THREE.Mesh(new THREE.PlaneGeometry(4.55,1.22),mat);
  panel.position.set(0,5.47,side*.29);panel.rotation.y=side<0?Math.PI:0;rig.add(panel);
 }
}

function buildHistoricWorld(scene,sunDirection,skyTexture,mats){
 const rural=track.id==='tomo',rows=track.nodes, road=(r,d)=>track.point(r,d),obstacles=[];
 historicLandscape(scene,mats);
 let lagoon=null;
 if(!rural){
  lagoon=makeLagoon(sunDirection,skyTexture);lagoon.group.position.y=track.waterLevel;scene.add(lagoon.group);
  const path=[],shoreline=[];
  for(let z=-580;z<=320;z+=3){
   const x=track.shorelineX(z);
   path.push({s:z,x,z});shoreline.push(v(x,track.waterLevel,z));
  }
  const shorePoint=(r,d)=>v(r.x+d,track.groundAt(r.x+d,r.z)+.15,r.z);
  pathStrip(scene,mats.promenade,[-8.8,-4.7,-.75],shorePoint,path,3.0);
  const quay=new THREE.MeshStandardMaterial({color:'#a99b85',roughness:.86,side:THREE.DoubleSide});
  pathStrip(scene,quay,[-.77,.3],(r,d)=>d>0?v(r.x+d,track.waterLevel-.4,r.z):shorePoint(r,d),path,3.2);
  lagoon.setShoreline(shoreline);
  const coastHills=new THREE.Group();coastHills.position.y=track.waterLevel;scene.add(coastHills);
  island(coastHills,880,-284,160,72,30,27);island(coastHills,1360,-590,310,144,69,131);
  island(coastHills,1980,610,420,176,94,303);
 }
 pathStrip(scene,mats.shoulder,[r=>-r.width-1.8,r=>-r.width*.99,0,r=>r.width*.99,r=>r.width+1.8],(r,d)=>track.point(r,d,-.075),rows,4.4);
 pathStrip(scene,mats.asphalt,[r=>-r.width,r=>-r.width*.55,0,r=>r.width*.55,r=>r.width],road,rows,4.7);
 const white=new THREE.MeshStandardMaterial({color:rural?'#e1cfaf':'#f0e8d1',roughness:.89,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-1});
 const marks=[];
 for(let s=6;s<track.length-4;s+=rural?15:10)marks.push([s,s+(rural?3.5:3.0),-.064,.064,.019]);
 marks.push([0,track.length,r=>-r.width+.21,r=>-r.width+.32,.021],[0,track.length,r=>r.width-.32,r=>r.width-.21,.021]);
 for(let i=0;i<18;i++)for(let j=0;j<2;j++)if((i+j)%2===0){
  const w=track.width*2/18,d=-track.width+i*w;
  marks.push([.1+j*.46,.56+j*.46,d,d+w,.029]);
 }
 brokenStripe(scene,marks,white);historicGate(scene,obstacles);
 const scenery=addVenueScenery(scene,track,track.id);
 return {scenery,lagoon,contacts:collisionGrid(obstacles.concat(scenery?.obstacles||[])),update(t,high,reflections){lagoon?.update(t,{skyTexture,high,reflections});mats.update(t);scenery?.update?.(t,high);}};
}
