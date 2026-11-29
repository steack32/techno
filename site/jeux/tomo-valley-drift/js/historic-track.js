import * as THREE from 'three';
import {historicAnchors} from './historic-data.js';
import {archiveGround} from './historic-terrain.js';

const clamp=THREE.MathUtils.clamp;
const mod=(value,n)=>((value%n)+n)%n;
const smooth=(a,b,x)=>THREE.MathUtils.smoothstep(x,a,b);

function shorelineX(z) {
  const u=clamp(-z/1.32,-50,200);
  return 1.32*(21+.00185*u*u+.11*u-7*Math.sin(.025*u));
}

export function createHistoricTrack(id) {
  const anchors=historicAnchors[id];
  const curve=new THREE.CatmullRomCurve3(anchors.map(([x,z])=>new THREE.Vector3(x,0,z)),true,'catmullrom',.5);
  // The Windows editions used 45 intervals per span and measured distance in plan.
  curve.arcLengthDivisions=anchors.length*45;
  const length=curve.getLength(), count=Math.ceil(length/1.52), ds=length/count;
  const width=6.70;
  const nodes=[];
  for(let i=0;i<=count;i++){
    const p=curve.getPointAt(i/count), t=curve.getTangentAt(i/count);
    const bank=archiveGround(p.x+t.z*.5,p.z-t.x*.5)-archiveGround(p.x-t.z*.5,p.z+t.x*.5);
    nodes.push({x:p.x,y:archiveGround(p.x,p.z)+.097,z:p.z,tx:t.x,tz:t.z,nx:t.z,nz:-t.x,s:i*ds,width,bank});
  }
  const blocks=[];
  for(let start=0;start<count;start+=20){
    const end=Math.min(start+20,count), pts=nodes.slice(start,end+1);
    blocks.push({start,end,minX:Math.min(...pts.map(p=>p.x)),maxX:Math.max(...pts.map(p=>p.x)),minZ:Math.min(...pts.map(p=>p.z)),maxZ:Math.max(...pts.map(p=>p.z))});
  }
  function sample(s){
    const f=mod(s,length)/ds,i=Math.min(count-1,Math.floor(f)),a=nodes[i],b=nodes[i+1],u=f-i;
    const tx=a.tx+(b.tx-a.tx)*u,tz=a.tz+(b.tz-a.tz)*u,inv=1/Math.hypot(tx,tz);
    return {x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,tx:tx*inv,tz:tz*inv,nx:tz*inv,nz:-tx*inv,s,width,bank:a.bank+(b.bank-a.bank)*u};
  }
  function project(x,z,near=null){
    let best=Infinity,station=0;
    function scan(start,end){
      for(let raw=start;raw<end;raw++){
        const i=raw>=0&&raw<count?raw:mod(raw,count),a=nodes[i],b=nodes[i+1];
        const dx=b.x-a.x,dz=b.z-a.z;
        const u=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz),0,1);
        const ex=x-a.x-u*dx,ez=z-a.z-u*dz,d2=ex*ex+ez*ez;
        if(d2<best){best=d2;station=(raw+u)*ds;}
      }
    }
    if(near!==null){
      const i=Math.floor(near/ds);
      scan(i-13,i+15);
    }else{
      for(const b of blocks){
        const dx=Math.max(b.minX-x,0,x-b.maxX),dz=Math.max(b.minZ-z,0,z-b.maxZ);
        if(dx*dx+dz*dz<best)scan(b.start,b.end);
      }
    }
    const r=sample(station);
    r.lateral=(x-r.x)*r.nx+(z-r.z)*r.nz;
    r.distance=Math.sqrt(best);
    return r;
  }
  function roadY(r,d){return archiveGround(r.x+r.nx*d,r.z+r.nz*d)+.097;}
  function point(r,d,up=0){return new THREE.Vector3(r.x+r.nx*d,roadY(r,d)+up,r.z+r.nz*d);}
  const waterLevel=-6.5;
  function terrain(x,z){
    const y=archiveGround(x,z);
    if(id==='tomo')return y;
    const distance=x-shorelineX(z);
    if(distance<=-.35)return y;
    return THREE.MathUtils.lerp(y,waterLevel-1.6-Math.min(12,Math.max(0,distance)*.046),smooth(-.35,3.2,distance));
  }
  const sectors=id==='tomo'?['Le paddock','Les épingles','La savane']:['La promenade','Le front de mer','Les palmiers'];
  return {id,closed:true,nodes,length,ds,width,start:0,finish:length,distance:length,
    boundaries:[0,length/3,length*2/3,length],sectors,sample,project,roadY,point,
    groundAt:terrain,waterLevel,shorelineX,isWater:(x,z)=>id==='noumea'&&x>shorelineX(z)+.4};
}
