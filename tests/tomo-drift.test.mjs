import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const root=new URL('../site/jeux/tomo-valley-drift/',import.meta.url);
registerHooks({resolve(specifier,context,nextResolve){
  if(specifier==='three')return {url:new URL('vendor/three.module.min.js',root).href,shortCircuit:true};
  return nextResolve(specifier,context);
}});
const {spawn,stepCar,STEP}=await import(new URL('js/drive.js',root));
const {track}=await import(new URL('js/track.js',root));
const {vehicles}=await import(new URL('js/vehicle-specs.js',root));
const {scoresDrift}=await import(new URL('js/race-rules.js',root));

function skidpad(car,side,handbrake){
  const st=spawn(track.start+80,0,car), speed=65/3.6;
  st.vx=Math.sin(st.heading)*speed;st.vz=Math.cos(st.heading)*speed;
  st.speed=st.longitudinal=speed;
  let peak=0,scoringTime=0,settledAt=0;
  for(let frame=0;frame<3/STEP;frame++){
    const t=frame*STEP;
    const steering=handbrake ? (t<.55 ? .77 : t<1.50 ? .36 : 0) : (t<1.05 ? .48 : 0);
    st.surface='asphalt'; // Isolate the tyres from the terrain under this manoeuvre.
    stepCar(st,{steer:side*steering,throttle:t<1.55?1:.30,brake:0,
      handbrake:handbrake&&t>=.14&&t<.34?1:0},STEP,car);
    const angle=Math.abs(st.slip)*180/Math.PI;
    peak=Math.max(peak,angle);
    if(angle>4)settledAt=t;
    if(scoresDrift({...st,surface:'asphalt'}))scoringTime+=STEP;
    assert.ok(st.longitudinal>0);
    assert.ok(st.rpm>=car.idleRpm && st.rpm<=car.redline);
  }
  return {peak,scoringTime,settledAt};
}

for(const car of Object.values(vehicles)){
  test(car.model+' holds a bend and recovers a short handbrake drift in either direction',()=>{
    for(const side of [-1,1]){
      const corner=skidpad(car,side,false);
      assert.ok(corner.peak<6);
      assert.equal(corner.scoringTime,0);
      const tap=skidpad(car,side,true);
      assert.ok(tap.peak>15 && tap.peak<36);
      assert.ok(tap.scoringTime>1);
      assert.ok(tap.settledAt<2.30);
    }
  });
  test(car.model+' idles, shifts under load, brakes and reverses',()=>{
    const st=spawn(track.start,0,car);
    const controls={steer:0,throttle:0,brake:0,handbrake:0};
    const roll=(frames)=>{
      for(let i=0;i<frames;i++){
        st.surface='asphalt';stepCar(st,controls,STEP,car);
        assert.ok(Number.isFinite(st.rpm) && st.rpm>=car.idleRpm && st.rpm<=car.redline);
      }
    };
    roll(120);
    assert.equal(st.rpm,car.idleRpm);assert.equal(st.speed,0);
    controls.throttle=1;roll(720);
    assert.ok(st.gear>=2 && st.rpm>2*car.idleRpm);
    controls.throttle=0;controls.brake=1;roll(720);
    assert.equal(st.gear,-1);assert.ok(st.longitudinal<0);
  });
}

test('small forward slides score, spins, reversing and grass do not',()=>{
  const slide={speed:6,longitudinal:5.9,slip:.13,surface:'asphalt'};
  assert.ok(scoresDrift(slide));
  for(const change of [{slip:.04},{slip:1.4},{longitudinal:-6},{surface:'grass'},{speed:5}]){
    assert.equal(scoresDrift({...slide,...change}),false);
  }
});
