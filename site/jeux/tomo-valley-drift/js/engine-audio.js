import {engineBanks} from './engine-banks.js';

const clamp=(x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
const smooth=(a,b,x)=>{const k=clamp((x-a)/(b-a));return k*k*(3-2*k);};
const encodedBanks=new Map();

// Fetch only the selected car while the garage is open. Decoding and playback
// still start from the user's gesture. One file contains all RPM and load bands.
export function preloadEngine(profile){
  const {file}=engineBanks[profile.voice];
  if(!encodedBanks.has(file)){
    const path='assets/audio/banks/'+file;
    const promise=fetch(globalThis.TOMO_ASSETS?.[path]||'./'+path).then(response=>{
      if(!response.ok)throw new Error('Audio HTTP '+response.status);
      return response.arrayBuffer();
    });
    encodedBanks.set(file,promise);
    promise.catch(()=>encodedBanks.delete(file));
  }
  return encodedBanks.get(file);
}

function distribute(bands,row,rpm,power,weights){
  if(power<=0)return;
  for(let i=1;i<row.length;i++){
    const low=row[i-1],high=row[i];
    if(rpm>bands[high][0])continue;
    const between=Math.log(rpm/bands[low][0])/Math.log(bands[high][0]/bands[low][0]);
    const blend=smooth(.12,.88,between);
    weights[low]+=power*(1-blend);
    weights[high]+=power*blend;
    return;
  }
  weights[row[row.length-1]]+=power;
}

export function createEngineAudio(ctx,output){
  const rumble=ctx.createBiquadFilter(),top=ctx.createBiquadFilter(),intake=ctx.createBiquadFilter();
  rumble.type='highpass';rumble.frequency.value=28;rumble.Q.value=.68;
  top.type='lowpass';top.frequency.value=8500;top.Q.value=.68;
  intake.type='highshelf';intake.frequency.value=1150;
  const volume=ctx.createGain();volume.gain.value=.65;
  rumble.connect(top).connect(intake).connect(volume).connect(output);

  const decoded=new Map();
  let profile,bank,layers=[],weights,selection=0,pending=null;
  let rpm=800,load=0,previousGear=null,shiftLeft=0,shiftLength=.14;
  function reset(){
    rpm=profile?.idleRpm||800;load=0;previousGear=null;shiftLeft=0;
    if(profile)update(0,{rpm,gear:1,throttle:0,speed:0});
  }
  function select(next){
    if(profile===next&&(layers.length||pending))return pending;
    const request=++selection;
    for(const {source,level} of layers){
      level.gain.setTargetAtTime(0,ctx.currentTime,.009);
      source.onended=()=>{source.disconnect();level.disconnect();};
      source.stop(ctx.currentTime+.045);
    }
    profile=next;bank=engineBanks[next.voice];layers=[];weights=new Float32Array(bank.bands.length);
    reset();
    const file=bank.file;
    if(!decoded.has(file)){
      const decode=preloadEngine(next).then(bytes=>ctx.decodeAudioData(bytes.slice(0)));
      decoded.set(file,decode);
      decode.catch(()=>{decoded.delete(file);encodedBanks.delete(file);});
    }
    pending=decoded.get(file).then(buffer=>{
      if(request!==selection)return;
      layers=bank.bands.map(([reference,start,end])=>{
        const source=ctx.createBufferSource(),level=ctx.createGain();
        source.buffer=buffer;source.loop=true;source.loopStart=start;source.loopEnd=end;
        source.playbackRate.value=clamp(rpm/reference,.50,1.85);
        level.gain.value=0;source.connect(level).connect(rumble);
        source.start(ctx.currentTime,start);
        return {source,level,reference,lastLevel:-1,lastRate:-1};
      });
      // Start in the correct gear even if the first download finished during a run.
      applyMix(ctx.currentTime);
    }).catch(()=>{}).finally(()=>{if(request===selection)pending=null;});
    return pending;
  }
  function applyMix(t){
    weights.fill(0);
    const opening=smooth(.015,.92,load);
    distribute(bank.bands,bank.power,rpm,opening,weights);
    distribute(bank.bands,bank.coast,rpm,1-opening,weights);
    for(let i=0;i<layers.length;i++){
      const layer=layers[i],amount=Math.sqrt(weights[i]);
      // A shared idle occurs in both rows. Sum its energy once before mixing.
      if(Math.abs(amount-layer.lastLevel)>.001){
        layer.level.gain.setTargetAtTime(amount,t,.024);layer.lastLevel=amount;
      }
      if(amount===0)continue;
      const ratio=clamp(rpm/layer.reference,.50,1.85);
      if(Math.abs(ratio-layer.lastRate)>.001){
        layer.source.playbackRate.setTargetAtTime(ratio,t,.019);layer.lastRate=ratio;
      }
    }
  }
  function update(dt,state){
    if(!bank)return;
    const t=ctx.currentTime;
    const pedal=clamp((state.gear<0?state.brake:state.throttle)||0);
    if(previousGear!==null&&previousGear!==state.gear&&state.speed>3){
      shiftLength=state.gear>previousGear ? .16 : .10;
      shiftLeft=shiftLength;
    }
    previousGear=state.gear;
    const cut=smooth(0,.54,shiftLeft/shiftLength);
    const torque=pedal*(1-cut);
    load+=(torque-load)*(1-Math.exp(-dt*(torque<load?36:15)));
    shiftLeft=Math.max(0,shiftLeft-dt);
    rpm+=(clamp(state.rpm||profile.idleRpm,profile.idleRpm,profile.redline)-rpm)*(1-Math.exp(-dt*30));
    const rev=smooth(profile.idleRpm,profile.redline,rpm),hood=state.hoodView?1:0;
    applyMix(t);
    // The closed-throttle track supplies the overrun. EQ only moves the
    // microphone perspective and preserves the recorded exhaust transients.
    top.frequency.setTargetAtTime(3900+rev*2300+load*4800+hood*650,t,.06);
    intake.gain.setTargetAtTime(-2.6+4.9*load+1.15*hood,t,.055);
    volume.gain.setTargetAtTime((.58+.48*load+.13*rev)*(1-.19*cut),t,.034);
  }
  return {reset,select,update};
}
