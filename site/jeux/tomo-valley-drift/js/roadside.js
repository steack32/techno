import {landHeight,shoreDistance} from './track.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function roadSurface(course,road,d){
 const edge=Math.abs(d)-road.width;
 if(edge<=.12)return 'asphalt';
 if(course.id==='cote'&&d<0&&edge>1&&edge<5.1)return 'promenade';
 if(course.id==='noumea'){
  const bank=course.shorelineX(road.z+road.nz*d)-(road.x+road.nx*d);
  if(bank>.72&&bank<8.8&&edge>1.8)return 'promenade';
 }
 return edge<1.8?'gravel':'grass';
}
export function groundHeight(course,road,d,x,z){
 const edge=Math.abs(d)-road.width, asphalt=course.roadY(road,d);
 if(edge<=0)return asphalt;
 const ground=course.closed?course.groundAt(x,z):landHeight(road,d);
 const blend=clamp(edge/.7,0,1);
 const curb=roadSurface(course,road,d)==='promenade'?.12:0;
 return asphalt+(ground+curb-asphalt)*blend;
}
export function groundAttitude(course,s){
 const r=s.road,fx=Math.sin(s.heading),fz=Math.cos(s.heading);
 let along,across;
 if(s.surface==='asphalt'){
  const gradient=(course.sample(r.s+2).y-course.sample(r.s-2).y)/4;
  const gx=gradient*r.tx+r.bank*r.nx,gz=gradient*r.tz+r.bank*r.nz;
  along=gx*fx+gz*fz;across=gx*fz-gz*fx;
 }else{
  const h=(dx,dz)=>{
   const x=s.x+dx,z=s.z+dz,road=course.project(x,z,r.s);
   return groundHeight(course,road,road.lateral,x,z);
  };
  along=(h(fx,fz)-h(-fx,-fz))*.5;across=(h(fz,-fx)-h(-fz,fx))*.5;
 }
 return {pitch:-Math.atan(along),roll:Math.atan(across)};
}
export function isBeyondCourse(course,road,d,x,z){
 if(course.id==='noumea'&&course.isWater(x,z))return true;
 if(course.id==='cote'&&d < -shoreDistance(road.s)-6)return true;
 return Math.abs(d)>92||(!course.closed&&(road.s<course.start-42||road.s>course.finish+72));
}

// Capsule segments are generated with their visible meshes. Buckets keep a contact check local.
export function collisionGrid(obstacles){
 const size=12, buckets=new Map();
 for(const o of obstacles){
  const r=o.radius;
  for(let x=Math.floor((Math.min(o.ax,o.bx)-r)/size);x<=Math.floor((Math.max(o.ax,o.bx)+r)/size);x++)
   for(let z=Math.floor((Math.min(o.az,o.bz)-r)/size);z<=Math.floor((Math.max(o.az,o.bz)+r)/size);z++){
    const key=x+','+z;
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(o);
   }
 }
 return function resolve(st,car){
  const fx=Math.sin(st.heading),fz=Math.cos(st.heading);
  const halfWidth=car.width*.45, offset=Math.max(.2,car.length*.43-halfWidth);
  let impact=0;
  for(const longitudinal of [-offset,0,offset]){
   const cx=st.x+fx*longitudinal, cz=st.z+fz*longitudinal, found=new Set();
   for(let i=Math.floor((cx-halfWidth)/size);i<=Math.floor((cx+halfWidth)/size);i++)
    for(let j=Math.floor((cz-halfWidth)/size);j<=Math.floor((cz+halfWidth)/size);j++){
     const list=buckets.get(i+','+j);if(list)for(const segment of list)found.add(segment);
    }
   for(const o of found){
    const px=st.x+fx*longitudinal,pz=st.z+fz*longitudinal;
    const dx=o.bx-o.ax,dz=o.bz-o.az,length2=dx*dx+dz*dz;
    const t=length2?clamp(((px-o.ax)*dx+(pz-o.az)*dz)/length2,0,1):0;
    let nx=px-o.ax-dx*t,nz=pz-o.az-dz*t;
    const radius=halfWidth+o.radius, dist=Math.hypot(nx,nz);
    if(dist>=radius)continue;
    if(dist>.0001){nx/=dist;nz/=dist;}else{const m=Math.hypot(st.vx,st.vz)||1;nx=-st.vx/m;nz=-st.vz/m;if(!nx&&!nz)nx=1;}
    st.x+=nx*(radius-dist);st.z+=nz*(radius-dist);
    const inward=-(st.vx*nx+st.vz*nz);
    if(inward>0){st.vx+=nx*inward*1.08;st.vz+=nz*inward*1.08;impact=Math.max(impact,inward);}
   }
  }
  return impact;
 };
}
