import {judgeCourses,apexTarget} from './judge-course.js';

const unit=v=>Math.max(0,Math.min(1,v));
export const comboGrace=1.3;
export function scoresDrift(st){
 const angle=Math.abs(st.slip);
 return st.surface==='asphalt'&&st.speed>=6&&st.longitudinal>3&&angle>=Math.PI/30&&angle<76*Math.PI/180;
}
export function newRun(course,challenge){
 return {course,zones:challenge?judgeCourses[course.id]:[],index:0,active:null,results:[],
  furthest:0,gate:1,gateCount:Math.ceil(course.distance/65),reason:''};
}
export function neutralise(run,reason){
 if(!run.reason)run.reason=reason;
 if(run.active)run.active.invalid=true;
}
export function measureRun(run,st,previous){
 const course=run.course,station=st.s-course.start,oldStation=previous.s-course.start;
 const inside=Math.abs(st.lateral)<=st.road.width+12;
 while(run.gate<run.gateCount&&station>=run.gate*course.distance/run.gateCount){
  if(!inside||oldStation>run.gate*course.distance/run.gateCount+2)neutralise(run,'Raccourci');
  run.gate++;
 }
 const ds=Math.max(0,station-run.furthest);run.furthest=Math.max(run.furthest,station);
 const zone=run.zones[run.index];
 let result=null;
 if(zone&&station>=zone.entry){
  if(!run.active){
   run.active={target:apexTarget(course,zone),drift:0,quality:0,chain:0,longest:0,gap:0,clip:0,exitSum:0,invalid:oldStation>zone.entry+4};
  }
  const a=run.active;
  const travel=Math.min(ds,Math.max(0,Math.min(zone.exit,station)-Math.max(zone.entry,station-ds)));
  const angle=Math.abs(st.slip)*180/Math.PI;
  const courseSpeed=st.vx*st.road.tx+st.vz*st.road.tz;
  const good=scoresDrift(st)&&courseSpeed>4;
  const steeringQuality=unit((angle-4)/13)*unit((75-angle)/27);
  if(st.wallCooldown>previous.wallCooldown+.1)a.invalid=true;
  if(good&&travel){
   const directionFactor=Math.sign(st.slip)===-zone.side?1:.58;
   a.drift+=travel;a.quality+=travel*steeringQuality*directionFactor;
   a.chain+=travel;a.gap=0;a.longest=Math.max(a.longest,a.chain);
   const proximity=unit(1-Math.abs(station-zone.apex)/13)*unit(1-Math.abs(st.lateral-a.target)/4.8);
   a.clip=Math.max(a.clip,proximity);
  }else if(travel){a.gap+=travel;if(a.gap>6)a.chain=0;}
  if(travel&&station>=zone.exit-14&&st.surface==='asphalt'){
   const headingError=Math.atan2(Math.sin(st.heading-Math.atan2(st.road.tx,st.road.tz)),Math.cos(st.heading-Math.atan2(st.road.tx,st.road.tz)));
   a.exitSum+=travel*unit(1-Math.abs(headingError)/.62)*unit(1-angle/48)*unit(courseSpeed/9);
  }
  if(station>=zone.exit){
   const length=zone.exit-zone.entry,drift=unit(a.drift/(length*.53)),held=unit(a.longest/(length*.64));
   const precision=.48*a.clip+.29*unit(a.exitSum/14)+.23*drift;
   const endurance=.50*held+.36*unit(a.quality/(length*.55))+.14*unit(a.exitSum/14);
   const score=a.invalid?0:Math.round(100*(zone.type==='endurance'?endurance:precision)*unit(a.drift/Math.min(14,length*.14)));
   result={name:zone.name,score,bonus:score*8,medal:score>=78?'Or':score>=55?'Argent':score>=28?'Bronze':'',valid:!a.invalid};
   run.results.push(result);run.active=null;run.index++;
  }
 }
 const crossed=oldStation<course.distance && station>=course.distance;
 const finish=crossed && run.gate===run.gateCount && Math.abs(st.lateral)<=st.road.width+.9
  && st.vx*st.road.tx+st.vz*st.road.tz>1;
 return {result,finish,missedLine:crossed&&!finish};
}
