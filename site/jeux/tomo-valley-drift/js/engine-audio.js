// The recording supplies the exhaust texture. The firing pulses track the crank
// independently so that timing stays correct between the two recorded RPM bands.
const voices = {
  diesel: {family:'diesel', anchors:[1480,2550], pulses:[1,.84,.94,.77],
    body:132, rasp:460, edge:.10, weight:.22, boost:'turbo'},
  trx: {family:'v8', anchors:[920,2660], pulses:[1,.50,.76,1,.55,.94,.98,.53],
    body:116, rasp:420, edge:.13, weight:.27, boost:'blower'},
  turboGT: {family:'v8', anchors:[1050,3100], pulses:[1,.72,.85,.98,.70,1,.89,.76],
    body:165, rasp:640, edge:.095, weight:.20, boost:'turbo'},
  s54: {family:'six', anchors:[750,3060], pulses:[1,.82,.95,.87,1,.79],
    body:188, rasp:880, edge:.20, weight:.17, boost:'natural'}
};
const clamp = (x, lo=0, hi=1) => Math.min(hi,Math.max(lo,x));
function ramp(lo,hi,x) {
  const a=clamp((x-lo)/(hi-lo));
  return a*a*(3-2*a);
}
function follow(param,value,t,tau=.045) { param.setTargetAtTime(value,t,tau); }

function firingWave(ctx,weights) {
  const real=new Float32Array(97), imag=new Float32Array(97);
  const cycle=Float32Array.from({length:768},(_,i)=>{
    const stroke=i/768*weights.length, phase=stroke%1;
    const release=(1-Math.exp(-58*phase))*Math.exp(-8.4*phase);
    const echo=(1-Math.exp(-19*phase))*Math.exp(-3.5*phase);
    return weights[Math.floor(stroke)]*(release-.56*echo);
  });
  for(let h=1;h<real.length;h++){
    let re=0,im=0;
    for(let i=0;i<cycle.length;i++){
      const angle=2*Math.PI*h*i/cycle.length;
      re+=cycle[i]*Math.cos(angle);im+=cycle[i]*Math.sin(angle);
    }
    real[h]=2*re/cycle.length;imag[h]=2*im/cycle.length;
  }
  return ctx.createPeriodicWave(real,imag);
}

export function createEngineAudio(ctx,output) {
  const gain=(initial=0)=>{
    const n=ctx.createGain();n.gain.value=initial;return n;
  };
  const filter=(type,frequency,q=.707)=>{
    const n=ctx.createBiquadFilter();n.type=type;n.frequency.value=frequency;n.Q.value=q;return n;
  };
  const crank=ctx.createOscillator(), pipe=filter('lowpass',800), pipeLevel=gain();
  const rasp=filter('bandpass',630,.95), raspLevel=gain(), body=filter('peaking',150,.80);
  const saturation=ctx.createWaveShaper(), mix=gain(.83);
  body.gain.value=3.7;
  saturation.curve=Float32Array.from({length:513},(_,i)=>Math.tanh(1.6*(i/256-1))/Math.tanh(1.6));
  crank.connect(pipe).connect(pipeLevel).connect(body);
  crank.connect(rasp).connect(raspLevel).connect(body);
  body.connect(saturation).connect(mix).connect(output);
  const layers=[gain(),gain()], layersFilter=filter('lowpass',2400,.68);
  for(const layer of layers)layer.connect(layersFilter);
  layersFilter.connect(body);
  const intake=ctx.createOscillator(), intakeGain=gain();
  intake.type='sine';intake.connect(intakeGain).connect(output);
  const air=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate);
  const data=air.getChannelData(0);
  let seed=949;
  for(let i=0;i<data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data[i]=seed/2147483648-1;}
  const noise=ctx.createBufferSource(), intakeBand=filter('bandpass',1350,.76), hiss=gain();
  noise.buffer=air;noise.loop=true;noise.connect(intakeBand).connect(hiss).connect(output);
  crank.start();intake.start();noise.start();

  const buffers=new Map(), waves=new Map();
  let profile,voice,serial=0,loops=[],rpm=800,load=0,previousGear=null,shiftTime=0,lift=0,time=0;
  function loadFamily(family) {
    if(!buffers.has(family)){
      const promise=Promise.all(['idle','load'].map(async band=>{
        const path='assets/audio/'+family+'-'+band+'.wav';
        const response=await fetch(globalThis.TOMO_ASSETS?.[path]||'./'+path);
        if(!response.ok)throw new Error('Audio HTTP '+response.status);
        return ctx.decodeAudioData(await response.arrayBuffer());
      }));
      buffers.set(family,promise);
      promise.catch(()=>buffers.delete(family));
    }
    return buffers.get(family);
  }
  function reset() {
    rpm=profile.idleRpm;load=0;previousGear=null;shiftTime=0;lift=0;time=0;
    update(0,{rpm,gear:1,throttle:0,speed:0});
  }
  function select(next) {
    if(profile===next&&loops.length)return;
    profile=next;voice=voices[profile.voice];
    if(!waves.has(voice))waves.set(voice,firingWave(ctx,voice.pulses));
    crank.setPeriodicWave(waves.get(voice));
    body.frequency.value=voice.body;
    const request=++serial;
    for(const src of loops){src.stop();src.disconnect();}
    loops=[];reset();
    return loadFamily(voice.family).then(decoded=>{
      if(request!==serial)return;
      loops=decoded.map((buffer,i)=>{
        const src=ctx.createBufferSource();
        src.buffer=buffer;src.loop=true;
        src.playbackRate.value=clamp(rpm/voice.anchors[i],.48,2.45);
        src.connect(layers[i]);src.start();return src;
      });
    }).catch(()=>{}); // Procedural exhaust also works on its own.
  }
  function update(dt,state) {
    const t=ctx.currentTime, pedal=clamp((state.gear<0?state.brake:state.throttle)||0);
    time+=dt;
    if(previousGear!==null && previousGear!==state.gear && state.speed>3){
      shiftTime=.16;lift=Math.max(lift,.37*load);
    }
    previousGear=state.gear;
    shiftTime=Math.max(0,shiftTime-dt);
    lift=Math.max(lift*Math.exp(-dt*8),load-pedal);
    load+=(pedal-load)*(1-Math.exp(-dt*(pedal>load?13:18)));
    const torque=load*(1-.78*ramp(0,.105,shiftTime));
    rpm+=(clamp(state.rpm||profile.idleRpm,profile.idleRpm,profile.redline)-rpm)*(1-Math.exp(-dt*21));
    const rev=ramp(profile.idleRpm,profile.redline,rpm);
    const wobble=(1-ramp(profile.idleRpm,profile.idleRpm*1.8,rpm))*(.008*Math.sin(time*17)+.005*Math.sin(time*11));
    follow(crank.frequency,rpm/120*(1+wobble),t,.022);
    follow(pipe.frequency,430+720*rev+580*torque,t);
    follow(pipeLevel.gain,voice.weight*(.59+.48*torque+.18*rev),t);
    follow(rasp.frequency,voice.rasp*(.60+.75*rev+.25*torque),t);
    follow(raspLevel.gain,voice.edge*(.13+.67*torque+.75*rev),t);
    const blend=ramp(voice.anchors[0]*1.13,voice.anchors[1]*1.20,rpm);
    const loudness=(.62+.31*torque+.055*rev)*(1-.21*ramp(0,.10,shiftTime));
    follow(layers[0].gain,Math.cos(blend*Math.PI/2)*loudness,t);
    follow(layers[1].gain,Math.sin(blend*Math.PI/2)*loudness,t);
    for(let i=0;i<loops.length;i++){
      follow(loops[i].playbackRate,clamp(rpm/voice.anchors[i],.48,2.45),t,.04);
    }
    // Opening the throttle uncovers the induction rasp; lifting exposes the muffled exhaust.
    follow(layersFilter.frequency,870+1350*rev+2600*torque+voice.rasp*.29,t,.055);
    const charge=ramp(.08,.62,rev)*torque;
    follow(intake.frequency,360+1760*rev,t,.08);
    follow(intakeGain.gain,voice.boost==='blower' ? .018*charge : 0,t,.09);
    const turbo=voice.boost==='turbo';
    follow(intakeBand.frequency,720+rev*1130+650*charge,t,.07);
    follow(hiss.gain,(turbo ? .054 : .025)*charge+(turbo ? .12 : .015)*lift*rev,t,.046);
  }
  return {select,reset,update};
}
