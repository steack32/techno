import {track} from './track.js';
import {vehicles} from './vehicle-specs.js';
import {roadSurface,groundHeight,isBeyondCourse} from './roadside.js';
const shiftBands=[0,10,18,27.5,37,46,58];
const clamp=(n,a,b)=>Math.min(b,Math.max(n,a));
const damp=(a,b,h,dt)=>a+(b-a)*(1-Math.exp(-h*dt));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export const STEP=1/120;
export function spawn(s=track.start, lane=-2.1, car=vehicles.dmax){
 const r=track.sample(s), p=track.point(r,lane);
 return {x:p.x,z:p.z,y:p.y, heading:Math.atan2(r.tx,r.tz),vx:0,vz:0,speed:0,longitudinal:0,slip:0,steer:0,yawRate:0,
    wheelAngle:0,roll:0,pitch:0,s:r.s,maxS:r.s,lateral:lane,road:r,surface:'asphalt',gear:1,rpm:car.idleRpm,
    safeS:s, offCourse:false, steerAngle:0, handbrake:0,throttle:0,brake:0,drift:0,driftSide:0,time:0,shiftAt:-1,reverseWait:0,wallCooldown:0,gearGrace:.2};
}
export function stepCar(st,input,dt=STEP,car=vehicles.dmax,contacts=null){
 st.time+=dt;
 const {throttle,brake,steer}=input, hand=clamp(Number(input.handbrake)||0,0,1);
 st.handbrake=hand;st.throttle=throttle;st.brake=brake;
 const fx=Math.sin(st.heading),fz=Math.cos(st.heading),sx=fz,sz=-fx;
 const forward=st.vx*fx+st.vz*fz, lateral=st.vx*sx+st.vz*sz, speed=Math.hypot(forward,lateral);
 const loose=st.surface==='grass'||st.surface==='gravel';
 const unwinding=st.steer*steer<0 || Math.abs(steer)<Math.abs(st.steer);
 // Give quick taps a prompt response while reducing full lock as speed rises.
 st.steer=damp(st.steer,steer,unwinding?15:10,dt);
 st.steerAngle=st.steer*(.14+.68/(1+speed*.095))*car.turn;
 // A short pull in a turn breaks rear traction. Keeping some steering and
 // throttle holds the slide; lifting, centring or countersteering ends it.
 const moving=clamp((forward-3)/5,0,1);
 if(hand>.12 && Math.abs(st.steer)>.08)st.driftSide=Math.sign(st.steer);
 const steeringIntoSlide=Math.max(0,st.steer*st.driftSide);
 const entry=hand*clamp(steeringIntoSlide*4,0,1);
 const sustain=st.drift>.12?throttle*clamp((steeringIntoSlide-.045)*2.8,0,.88):0;
 const driftTarget=moving*(1-brake)*Math.max(entry,sustain);
 st.drift=damp(st.drift,driftTarget,driftTarget>st.drift?13:3.9,dt);
 st.reverseWait=brake>.3&&throttle<.1&&Math.abs(forward)<1?st.reverseWait+dt:0;
 const inReverse=st.gear===-1&&throttle<.1||st.reverseWait>.27;
 const direction=forward<-.4?-1:1;
 const drag=(.19+.0029*speed*speed)+(loose?(st.surface==='grass'?1.4:.8)+.11*speed:0);
 let drive=throttle*(forward<-.4?14:Math.max(1.4,9.6*car.power-.073*Math.max(0,forward)));
 if(st.gearGrace>0){st.gearGrace-=dt;if(forward>1)drive*=.74;}
 if(brake>0)drive-=brake*(inReverse?5.2:forward>.35?17*car.brakes:2.1);
 if(inReverse&&forward<-9)drive=Math.max(0,drive);
 if(loose)drive*=st.surface==='grass'?.64:.82;
 drive-=Math.sign(forward)*Math.min(drag+hand*4.8,Math.abs(forward)/dt);
 const wheelbase=2*car.axle, a=wheelbase*(1-car.frontLoad), b=wheelbase*car.frontLoad;
 const loadTransfer=clamp(drive*.0085,-.115,.075);
 const frontLoad=car.frontLoad-loadTransfer;
 const mu=(st.surface==='grass'?.57:st.surface==='gravel'?.77:st.surface==='promenade'?1.10:1.54)*car.grip;
 const slipF=Math.atan2(lateral+a*st.yawRate,Math.max(1.9,Math.abs(forward)))-st.steerAngle*direction;
 const slipR=Math.atan2(lateral-b*st.yawRate,Math.max(1.9,Math.abs(forward)));
 const cornerDemand=clamp((Math.abs(st.steerAngle)*.95+Math.abs(slipR)*1.75)*speed/5,0,1);
 const powerSlip=throttle*(1-car.frontDrive)*car.powerOversteer*cornerDemand;
 const fMax=9.81*mu*frontLoad*(1-.16*throttle*car.frontDrive);
 const rMax=9.81*mu*(1-frontLoad)*(1-.47*hand-.17*st.drift)*(1-powerSlip);
 const frontForce=-fMax*Math.tanh(slipF*10.1),rearForce=-rMax*Math.tanh(slipR*10.0);
 const sideForce=frontForce*Math.cos(st.steerAngle)+rearForce;
 const alongForce=drive-frontForce*Math.sin(st.steerAngle);
 const bodySlip=Math.atan2(lateral,Math.max(2,Math.abs(forward)));
 const moment=(a*frontForce*Math.cos(st.steerAngle)-b*rearForce)/(wheelbase*wheelbase*car.yawInertia);
 const roadYaw=forward*Math.tan(st.steerAngle)/wheelbase;
 const cornerRate=9.81*mu/Math.max(speed,5);
 const targetSlip=-st.driftSide*st.drift*(.34+.16*steeringIntoSlide);
 const slipError=clamp(bodySlip-targetSlip,-1.35,1.35);
 const yawTarget=clamp(roadYaw,-cornerRate,cornerRate)+3.9*slipError;
 const yawAssist=moving*(loose?2.5:4.0);
 const fastYaw=st.yawRate+(.76*moment-.85*st.yawRate+yawAssist*(yawTarget-st.yawRate))*dt;
 const rolling=clamp((speed-2.7)/3.9,0,1);
 st.yawRate=clamp(damp(st.yawRate,roadYaw,10,dt)*(1-rolling)+fastYaw*rolling,-2.9,2.9);
 st.vx+=(fx*alongForce+sx*sideForce)*dt;st.vz+=(fz*alongForce+sz*sideForce)*dt;
 if(speed<.25&&throttle<.01&&brake<.01){st.vx=0;st.vz=0;st.yawRate=0;}
 st.heading=wrap(st.heading+st.yawRate*dt);
 st.x+=st.vx*dt;st.z+=st.vz*dt;
 st.wallCooldown=Math.max(0,st.wallCooldown-dt);
 const hit=contacts?contacts(st,car):0;
 if(hit>2.4&&!st.wallCooldown){st.vx*=.91;st.vz*=.91;st.yawRate*=.60;st.wallCooldown=.65;}
 const r=track.project(st.x,st.z,st.s),d=r.lateral;
 st.road=r;st.s=r.s;st.maxS=Math.max(st.maxS,r.s);st.lateral=d;
 st.y=groundHeight(track,r,d,st.x,st.z)+.012;st.surface=roadSurface(track,r,d);
 st.offCourse=isBeyondCourse(track,r,d,st.x,st.z);
 if(st.surface==='asphalt'&&!st.wallCooldown&&Math.abs(d)<r.width-1)st.safeS=r.s;
 st.speed=Math.hypot(st.vx,st.vz);st.longitudinal=st.vx*Math.sin(st.heading)+st.vz*Math.cos(st.heading);
 const side=st.vx*Math.cos(st.heading)-st.vz*Math.sin(st.heading);
 st.slip=st.longitudinal>1?Math.atan2(side,st.longitudinal):0;
 const prevGear=st.gear;
 if(inReverse&&st.longitudinal<.2)st.gear=-1;
 else{
  st.gear=Math.max(1,st.gear);
  // Short-shift with light throttle. Keep the engaged gear on lift and leave
  // enough hysteresis for a downshift to finish before requesting another.
  const wheelSpeed=Math.max(0,st.longitudinal);
  const upAt=shiftBands[st.gear]*car.gearing*(.64+.36*throttle)+1.1;
  const downAt=shiftBands[st.gear-1]*car.gearing*(.45+.31*throttle);
  if(st.time-st.shiftAt>.32){
   if(st.gear<6&&throttle>.07&&wheelSpeed>upAt)st.gear++;
   else if(st.gear>1&&wheelSpeed<downAt)st.gear--;
  }
 }
 if(prevGear!==st.gear){st.shiftAt=st.time;st.gearGrace=.18;}
 const gearScale=st.gear<0?9:shiftBands[st.gear]*car.gearing;
 const roadRevs=Math.abs(st.longitudinal)/gearScale*(car.redline*.94-car.idleRpm);
 const pedal=st.gear<0?brake:throttle;
 const launch=pedal*680*clamp(1-st.speed/7,0,1);
 const wheelspin=st.drift*pedal*(1-car.frontDrive*.55)*car.redline*.14;
 const targetRpm=clamp(car.idleRpm+roadRevs+launch+wheelspin,car.idleRpm,car.redline);
 st.rpm=damp(st.rpm,targetRpm,targetRpm<st.rpm?12:8.5,dt);
 st.wheelAngle+=st.longitudinal/car.radius*dt;
 st.roll=damp(st.roll,clamp(st.yawRate*st.speed*.004*car.roll,-.09,.09),6.5,dt);
 st.pitch=damp(st.pitch,clamp(-alongForce*.0025*car.roll,-.034,.043),5.5,dt);
 return st;
}
export function blendState(prev,next,a){
 const lerp=(x,y)=>x+(y-x)*a;
 return {...next,x:lerp(prev.x,next.x),y:lerp(prev.y,next.y),z:lerp(prev.z,next.z),heading:prev.heading+wrap(next.heading-prev.heading)*a,
   wheelAngle:lerp(prev.wheelAngle,next.wheelAngle),roll:lerp(prev.roll,next.roll),pitch:lerp(prev.pitch,next.pitch),steer:lerp(prev.steer,next.steer)};
}
