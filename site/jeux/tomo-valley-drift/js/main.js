import * as THREE from 'three';
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {track,courses,getTrack,activateTrack} from './track.js';
import {buildWorld} from './world.js';
import {addSky,setCourseLight} from './sky.js';
import {vehicles,assetURL,createVehicle,releaseObject} from './garage.js';
import {mapData,fillSelectionPanel} from './selection.js';
import {createEffects} from './effects.js';
import {createPaintReflections,addContactShadow} from './reflections.js';
import {spawn,stepCar,blendState,STEP} from './drive.js';
import {createTouchControls} from './touch.js';
import {groundHeight,groundAttitude} from './roadside.js';
import {buildJudgeMarkers,judgeCourses} from './judge-course.js';
import {newRun,neutralise,measureRun,scoresDrift,comboGrace} from './race-rules.js';
import {readPersonal,savePersonal,legacyRecord,recorder,referenceTime,buildGhost} from './ghost.js';

const $=id=>document.getElementById(id);
const clamp=THREE.MathUtils.clamp, TAU=2*Math.PI;
const mobileDevice=(navigator.maxTouchPoints>0||window.matchMedia('(any-pointer: coarse)').matches)&&Math.min(screen.width,screen.height)<900;
let prefs={quality:mobileDevice?'Fluide':'Ultra',camera:'Poursuite',muted:false,performance:false,paint:'#b95224',paints:{},vehicle:'dmax',course:'cote',event:'drift',progressive:false,showGhost:true};
let records,legacy,run,tapeWriter,referenceTape=null,ghost=null,markers=null,lastFinish=null;
function restore(key,defaultValue){try{return {...defaultValue,...JSON.parse(localStorage.getItem(key)||'{}')};}catch{return defaultValue;}}
function store(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
prefs=restore('tomo.cote.v1.settings',prefs);
if(!['Ultra','Élevé','Fluide'].includes(prefs.quality))prefs.quality='Ultra';
if(!['Poursuite','Rapprochée','Capot'].includes(prefs.camera))prefs.camera='Poursuite';
if(!/^#[0-9a-f]{6}$/i.test(prefs.paint))prefs.paint='#b95224';
const formatTime=t=>Math.floor(t/60)+':'+String(Math.floor(t)%60).padStart(2,'0')+','+String(Math.floor(t*100+1e-6)%100).padStart(2,'0');
const fmtDist=m=>m>=1000?(m/1000).toLocaleString('fr-FR',{maximumFractionDigits:2,minimumFractionDigits:2})+' km':Math.max(0,Math.ceil(m))+' m';
const fmtPoint=n=>Math.round(n).toLocaleString('fr-FR');
if(!Object.hasOwn(vehicles,prefs.vehicle))prefs.vehicle='dmax';
if(!Object.hasOwn(courses,prefs.course))prefs.course='cote';
if(!['drift','chrono'].includes(prefs.event))prefs.event='drift';
if(!prefs.paints||typeof prefs.paints!=='object')prefs.paints={};
function selectedPaint(){
 if(prefs.vehicle==='dmax')return prefs.paint;
 const c=prefs.paints[prefs.vehicle];
 return /^#[0-9a-f]{6}$/i.test(c)?c:null;
}
function readRecords(){
 records=readPersonal(prefs.course,prefs.vehicle);
 legacy=legacyRecord(prefs.course);
}
readRecords();
let renderer,scene,camera,composer,bloom,sun,hemi,sky,skyShell,world,truck,effects,paintReflections;
let worldRoot,loadedCourse=null,loadedCar=null,engineReady=false,preparing=false,selectionVersion=0;
let ready=false,mode='menu',section=null,restoreFocus=null,pausedMode='race';
let w=1,h=1,clock=0,prevTimestamp=0,simCarry=0,countdown=0,raceTime=0;
let st=spawn(),prior={...st},lastSector=0,banked=0,chain=0,chainLife=0,chainGap=0,chainMult=1,wasColliding=0,split=[],lastCameraMode='',toastEnd=0;
const keys=new Set(),padLast={camera:false,reset:false,pause:false};
const touch=createTouchControls($('touch-wheel'),$('touch-handbrake'),$('touch-pedal'));
touch.setProgressive(prefs.progressive);
const touchMedia=window.matchMedia('(any-pointer: coarse)');
function updateTouchLayout(){
 document.body.classList.toggle('touch-controls',navigator.maxTouchPoints>0||touchMedia.matches);
}
updateTouchLayout();
touchMedia.addEventListener?.('change',updateTouchLayout);
window.addEventListener('orientationchange',()=>touch.reset());
const sunDir=new THREE.Vector3(-.7791,.2397,.5793).normalize(),camAim=new THREE.Vector3(),camEye=new THREE.Vector3();
let cameraSnapped=false,menuEpoch=0,lastHud=-1,renderFailure=false,sceneTime=0,frameAverage=1/60,perfUpdate=0;
function changeMode(v){mode=v;document.body.dataset.mode=v;}
function applyMute(){
 document.body.classList.toggle('muted',!!prefs.muted);$('mute').setAttribute('aria-label',prefs.muted?'Activer le son':'Couper le son');$('mute').setAttribute('aria-pressed',String(prefs.muted));effects?.setMuted(prefs.muted);
}
function savePrefs(){store('tomo.cote.v1.settings',prefs);}
function toggleMute(){prefs.muted=!prefs.muted;applyMute();savePrefs();if(!prefs.muted&&mode!=='menu')effects?.unlock();}
applyMute();
function fullscreen(){const p=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();p?.catch(()=>{});}
$('fullscreen').onclick=fullscreen;$('mute').onclick=toggleMute;
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');toastEnd=clock+1.65;}
let hudMap;
function paintMap(el,data,course,id){
 const start=data.proj(course.start),end=data.proj(course.finish);
 let grid='';for(let i=0;i<7;i++)grid+='<path d="M'+(i*42)+' 2v96" />';for(let i=0;i<4;i++)grid+='<path d="M5 '+(i*28+8)+'h262" />';
 el.innerHTML=(id?'':'<g stroke="#c9e4d5" opacity=".11" stroke-width=".6">'+grid+'</g>')+
 '<path d="'+data.path+'" fill="none" stroke="#102524" stroke-linecap="round" stroke-width="'+(id?6:5)+'"/><path d="'+data.path+'" fill="none" stroke="'+(id?'#edf2d9':'#ccf57e')+'" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>'+
 '<circle cx="'+start[0]+'" cy="'+start[1]+'" r="3.2" fill="#d2f774"/><rect x="'+(end[0]-2.7)+'" y="'+(end[1]-2.7)+'" width="5.4" height="5.4" fill="#fff4da" stroke="#172420" stroke-width="1"/>'+
 (id?'<circle id="map-dot" r="4.3" fill="#d0f773" stroke="#1f3028" stroke-width="1.4"/>':'');
}
function displayEvent(){
 const challenge=prefs.event==='drift';
 document.body.dataset.event=prefs.event;
 $('event-drift').setAttribute('aria-pressed',String(challenge));
 $('event-chrono').setAttribute('aria-pressed',String(!challenge));
 const zones=judgeCourses[prefs.course];
 $('event-record').textContent=challenge?(zones.length+' zones '+(zones[0].type==='endurance'?'d’endurance':'de précision')):
   records.bestTime?'Record véhicule · '+formatTime(records.bestTime):'Premier chrono avec ce véhicule';
}
function selectEvent(value){prefs.event=value;savePrefs();displayEvent();}
$('event-drift').onclick=()=>selectEvent('drift');$('event-chrono').onclick=()=>selectEvent('chrono');
function syncMenu(){
 const course=getTrack(prefs.course),info=courses[prefs.course],car=vehicles[prefs.vehicle];
 displayEvent();
 $('course-title').replaceChildren(document.createTextNode(info.title[0]),document.createElement('br'),document.createTextNode(info.title[1]));
 $('course-format').textContent=info.format.toLocaleUpperCase('fr');
 $('course-location').textContent=info.location.toLocaleUpperCase('fr');
 $('course-copy').textContent=info.caption;
 $('scene').style.backgroundImage='url("'+assetURL(info.poster)+'")';
 $('course-kind').textContent=course.closed?'1 tour':'3 secteurs';
 $('car-make').textContent=car.make.toUpperCase();$('car-model').textContent=car.model.toUpperCase();
 $('car-swatch').style.backgroundColor=selectedPaint()||car.color;
 $('route-length').textContent=fmtDist(Math.round(course.distance));
 hudMap=mapData(course,178,105);
 paintMap($('route-sketch'),mapData(course,275,100),course,false);paintMap($('drive-map'),hudMap,course,true);
}
syncMenu();
function chooseSetup(which,id){
 const key=which==='garage'?'vehicle':'course';
 const changed=id!==prefs[key];
 prefs[key]=id;
 dismiss();
 if(!changed)return;
 savePrefs();readRecords();syncMenu();requestSelection();
}
function inputState(){
 const k=(...names)=>names.some(a=>keys.has(a));
 let g;try{g=Array.from(navigator.getGamepads?.()||[]).find(x=>x?.connected);}catch{}
 const axis=g?.axes?.[0]||0, pa=Math.abs(axis)>.13?-(Math.abs(axis)-.13)/.87*Math.sign(axis):0;
 const press=i=>g?.buttons?.[i]?.value||0;
 if(g){
  for(const [key,id,fn] of [['camera',3,cycleCam],['reset',2,recover],['pause',9,togglePause]]){
   const down=press(id)>.6;if(down&&!padLast[key]&&ready)fn();padLast[key]=down;}
 }
 return {
  throttle:Math.max(k('up')?1:0,touch.state.throttle,press(7)),
  brake:Math.max(k('down')?1:0,touch.state.brake,press(6)),
  steer:clamp(Number(k('left'))-Number(k('right'))+touch.state.steer+pa,-1,1),
  handbrake:Math.max(k('hand')?1:0,touch.state.handbrake,press(0))
 };
}
const mapKey=new Map([['arrowup','up'],['z','up'],['w','up'],['arrowdown','down'],['s','down'],['arrowleft','left'],['q','left'],['a','left'],['arrowright','right'],['d','right'],[' ','hand']]);
function cycleCam(){const vals=['Poursuite','Rapprochée','Capot'];prefs.camera=vals[(vals.indexOf(prefs.camera)+1)%vals.length];cameraSnapped=false;savePrefs();if(mode!=='menu')toast('Caméra · '+prefs.camera);}
function recover(reason='Remise en piste'){
 if(!['race','countdown'].includes(mode))return;
 const station=clamp(st.safeS,track.start,track.finish-14);
 if(mode==='race'&&run)neutralise(run,reason);
 const t=st.time,progress=st.maxS;st=spawn(station,-1.7,vehicles[prefs.vehicle]);st.time=t;st.maxS=Math.max(st.s,progress);prior={...st};
 chain=chainLife=chainGap=0;effects.reset();cameraSnapped=false;
 toast(mode==='race'?'Remise en piste · chrono hors classement':'De retour sur la chaussée');
}
function clearInput(){keys.clear();touch.reset();}
function togglePause(){if(section){if(section!=='result')dismiss();return;}if(['race','countdown'].includes(mode))openPanel('pause');}
window.addEventListener('keydown',e=>{
 if(e.ctrlKey||e.metaKey||e.altKey)return;
 const key=e.key.toLowerCase();
 if(key==='f3'){e.preventDefault();if(!e.repeat){prefs.performance=!prefs.performance;savePrefs();$('perf').hidden=!prefs.performance;}return;}
 if(key==='escape'){e.preventDefault();if(!e.repeat)togglePause();return;}
 if(section){
   if(key==='tab'){const f=[...$('dialog').querySelectorAll('button:not([hidden]),a[href]')].filter(x=>x.offsetParent!==null);if(!f.length)return;const a=f.indexOf(document.activeElement);if((a===0&&e.shiftKey)||(a===f.length-1&&!e.shiftKey)){e.preventDefault();f[e.shiftKey?f.length-1:0].focus();}}
   return;
 }
 if(key==='enter'&&mode==='menu'&&!e.repeat&&(!document.activeElement||['BODY','MAIN'].includes(document.activeElement.tagName)||document.activeElement.id==='start')){e.preventDefault();$('start').click();return;}
 if(key==='m'&&!e.repeat)toggleMute();
 if(key==='f'&&!e.repeat)fullscreen();
 if(['race','countdown'].includes(mode)){
   const action=mapKey.get(key);if(action){e.preventDefault();keys.add(action);}
   else if(key==='c'&&!e.repeat)cycleCam();else if(key==='r'&&!e.repeat)recover();else if(key==='p'&&!e.repeat)togglePause();
 }
});
window.addEventListener('keyup',e=>{const action=mapKey.get(e.key.toLowerCase());if(action){keys.delete(action);if(mode!=='menu')e.preventDefault();}});
window.addEventListener('blur',()=>{clearInput();if(!section&&['race','countdown'].includes(mode))openPanel('pause');});
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearInput();if(!section&&['race','countdown'].includes(mode))openPanel('pause');}});
function quality(){
 if(!renderer)return;
 const q=prefs.quality,ratio=Math.min(window.devicePixelRatio||1,q==='Ultra'?1.8:q==='Élevé'?1.35:1);
 renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);composer?.setPixelRatio(ratio);composer?.setSize(w,h);
 if(sun){const size=Math.min(renderer.capabilities.maxTextureSize||4096,q==='Ultra'?4096:q==='Élevé'?2048:1024);
  if(sun.shadow.mapSize.x!==size){sun.shadow.mapSize.set(size,size);sun.shadow.map?.dispose();sun.shadow.map=null;}
  sun.shadow.normalBias=q==='Fluide'?.055:.029;sun.shadow.needsUpdate=true;}
 if(bloom)bloom.enabled=q!=='Fluide';
}
function resize(){w=$('screen').clientWidth;h=$('screen').clientHeight;if(!camera)return;camera.aspect=w/h;camera.clearViewOffset();camera.updateProjectionMatrix();lastCameraMode='';quality();}
window.addEventListener('resize',resize);
const controlsRows=[['Accélérer','Z','↑'],['Freiner / reculer','S','↓'],['Braquer','Q / D','← / →'],['Frein à main','Espace'],['Changer de caméra','C'],['Replacer le véhicule','R'],['Pause','Échap'],['Son / plein écran','M','F'],['Afficher les images/s','F3']];
const elButton=(text,cb,klass='linebutton')=>{const b=document.createElement('button');b.className=klass;b.textContent=text;b.onclick=cb;return b;};
function appendActions(container,rows){const d=document.createElement('div');d.className='dlg-actions';for(const [txt,fn,cls] of rows)d.appendChild(elButton(txt,fn,cls));container.appendChild(d);}
function openPanel(which){
 if(!section){restoreFocus=document.activeElement;pausedMode=mode;if(mode==='race'||mode==='countdown'){changeMode('paused');effects?.pause(true);updateHud(true);}clearInput();}
 section=which;$('dialog').hidden=false;const box=$('dlg-main');box.replaceChildren();$('close-dialog').hidden=which==='result';
 const title={garage:'Garage',courses:'Circuits',settings:'Réglages',controls:'Commandes',pause:'En pause',credits:'Crédits',result:'Spéciale terminée'};
 $('dlg-title').textContent=title[which];$('dlg-kicker').textContent=which==='result'?courses[prefs.course].name.toUpperCase()+' / ARRIVÉE':'TOMO VALLEY DRIFT';
 if(which==='garage'||which==='courses'){
  fillSelectionPanel(box,which,which==='garage'?prefs.vehicle:prefs.course,id=>chooseSetup(which,id));
 }else if(which==='controls'){
  let keyboardHelp=box;
  if(document.body.classList.contains('touch-controls')){
   const help=document.createElement('dl');
   help.className='thumb-help';
   help.innerHTML='<dt>Pouce gauche · Volant et gaz</dt><dd>Maintiens le volant pour accélérer. Glisse à gauche ou à droite pour braquer en gardant les gaz. Descends le pouce pour freiner. À l’arrêt, garde-le en bas pour reculer.</dd><dt>Pouce droit · Frein à main</dt><dd>Braque et touche brièvement le levier. Garde un peu de volant et de gaz pour tenir la glisse, puis recentre pour raccrocher.</dd>';
   if(prefs.progressive)help.lastElementChild.textContent='Une pression amorce la glisse. Glisse vers le haut pour serrer davantage le levier et vers le bas pour le relâcher progressivement.';
   keyboardHelp=document.createElement('details');keyboardHelp.className='keyboard-help';
   const summary=document.createElement('summary');summary.textContent='Clavier et manette';
   keyboardHelp.append(summary);box.append(help,keyboardHelp);
  }
  const list=document.createElement('div');list.className='controls-list';for(const [name,...kbd] of controlsRows){const div=document.createElement('div');const label=document.createElement('span');label.textContent=name;const keys=document.createElement('span');for(const k of kbd){const t=document.createElement('kbd');t.textContent=k;keys.appendChild(t);}div.append(label,keys);list.appendChild(div);}keyboardHelp.append(list);
  const p=document.createElement('p');p.className='fine';p.textContent='Braque et touche brièvement la barre d’espace. Relâche-la, garde un peu de braquage et de gaz pour tenir la glisse, puis recentre pour retrouver de l’adhérence. Les touches WASD et les manettes compatibles sont aussi prises en charge.';keyboardHelp.append(p);
  appendActions(box,[['Retour',()=>mode==='paused'?openPanel('pause'):dismiss(),'primary']]);
 }else if(which==='settings'){
  function choices(label,values,current,cb){
   const f=document.createElement('div');f.className='field';const tit=document.createElement('span');tit.className='fieldlabel';tit.textContent=label;const d=document.createElement('div');d.className='choices';
   for(const choice of values){const pair=Array.isArray(choice)?choice:[choice,choice];const b=elButton(pair[0],()=>{cb(pair[1]);for(const child of d.children){child.classList.toggle('active',child===b);child.setAttribute('aria-pressed',String(child===b));}},'');
    b.classList.toggle('active',pair[1]===current);b.setAttribute('aria-pressed',String(pair[1]===current));d.append(b);}f.append(tit,d);box.append(f);
  }
  choices('QUALITÉ GRAPHIQUE',['Fluide','Élevé','Ultra'],prefs.quality,v=>{prefs.quality=v;quality();savePrefs();if(mode==='menu')requestSelection();});
  choices('CAMÉRA',['Poursuite','Rapprochée','Capot'],prefs.camera,v=>{prefs.camera=v;cameraSnapped=false;savePrefs();});
  choices('FREIN À MAIN TACTILE',[['Direct',false],['Progressif',true]],prefs.progressive,v=>{prefs.progressive=v;touch.setProgressive(v);savePrefs();});
  choices('FANTÔME DU CONTRE-LA-MONTRE',[['Masqué',false],['Affiché',true]],prefs.showGhost,v=>{prefs.showGhost=v;savePrefs();if(!v&&ghost)ghost.mesh.visible=false;});
  const nativeColor=vehicles[prefs.vehicle].color;
  const colors=[['Origine',nativeColor],['Bleu lagon','#146b7a'],['Blanc nacré','#d8ded7'],['Graphite','#3c4247']];
  choices('PEINTURE · '+vehicles[prefs.vehicle].model.toUpperCase(),colors,selectedPaint()||nativeColor,v=>{
   if(prefs.vehicle==='dmax')prefs.paint=v;else prefs.paints[prefs.vehicle]=v===nativeColor?null:v;
   truck?.setPaint(selectedPaint());syncMenu();savePrefs();
  });
  choices('COMPTEUR D’IMAGES PAR SECONDE',[['Masqué',false],['Affiché',true]],prefs.performance,v=>{prefs.performance=v;savePrefs();$('perf').hidden=!v;});
  const p=document.createElement('div');p.className='dlg-links';p.append(elButton('Crédits',()=>openPanel('credits'),'plainlink'));
  if(!window.TOMO_PORTABLE){const a=document.createElement('a');a.href='./Cote-Blanche-ThreeJS.zip?v=5';a.download='Tomo-Valley-Drift-v5.zip';a.textContent='Télécharger le jeu hors ligne';p.append(a);}
  box.append(p);appendActions(box,[['Valider',()=>mode==='paused'?openPanel('pause'):dismiss(),'primary']]);
 }else if(which==='credits'){
   const p=document.createElement('p');p.className='credit-text';p.textContent='La spéciale Côte Blanche longe la baie de Sainte-Marie. Les deux boucles reprennent les tracés et le relief des circuits originaux de Nouméa et de Tomo Valley. Les quatre véhicules et les décors ont été modélisés pour ce jeu. Le son mélange des prises de vrais moteurs et un échappement de synthèse qui suit le régime.';const p2=p.cloneNode();p2.textContent='Chaussée adaptée de « Carrefour Nouméa » d’Austellmere sur Wikimedia Commons (CC BY 4.0). Ciel photographique « Kloppenheim 06 (Pure Sky) » de Greg Zaal et Jarod Guest pour Poly Haven (CC0). Three.js (MIT). Typographies Barlow et Barlow Condensed de Jeremy Tribby (SIL Open Font License).';
   const audio=p.cloneNode();audio.textContent='Boucles moteur adaptées de GiocoSound et overmedium (CC0) et de « E-type Jaguar, car engine, rev-twice ,mono.wav » de Dan_AudioFile (CC BY 4.0). Extraits filtrés, bouclés et mixés pour le jeu. ';
   for(const [label,url] of [['Diesel au ralenti','https://freesound.org/people/GiocoSound/sounds/401556/'],['Diesel en charge','https://freesound.org/people/GiocoSound/sounds/401551/'],['V8','https://freesound.org/people/overmedium/sounds/651534/'],['Jaguar','https://freesound.org/people/Dan_AudioFile/sounds/614695/'],['Licence CC BY 4.0','https://creativecommons.org/licenses/by/4.0/']]){
    const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener';link.textContent=label;audio.append(link,' ');
   }
   box.append(p,p2,audio);appendActions(box,[['Retour aux réglages',()=>openPanel('settings'),'primary']]);
 }else if(which==='pause'){
   appendActions(box,[['Reprendre',dismiss,'primary'],['Recommencer',startRace],['Replacer sur la route',()=>{dismiss();recover();}],['Commandes',()=>openPanel('controls')],['Réglages',()=>openPanel('settings')],['Retour à l’accueil',menu]]);
 }else{
   const challenge=prefs.event==='drift';
   $('dlg-title').textContent=challenge?'Défi terminé':'Chrono final';
   $('dlg-kicker').textContent=courses[prefs.course].name.toUpperCase()+' / '+vehicles[prefs.vehicle].model.toUpperCase();
   const big=document.createElement('div');big.className='result-time';big.textContent=challenge?fmtPoint(banked)+' pts':formatTime(raceTime);box.append(big);
   const stats=document.createElement('div');stats.className='statslist';
   function resultRow(label,value){
     const row=document.createElement('div'),k=document.createElement('span'),v=document.createElement('strong');
     k.textContent=label;v.textContent=value;row.append(k,v);stats.append(row);
   }
   if(challenge){
    for(const r of run.results)resultRow(r.name,(r.medal?r.medal+' · ':'')+r.score+'/100');
    resultRow('Temps du passage',formatTime(raceTime));resultRow('Record de drift du véhicule',fmtPoint(records.bestScore)+' pts');
   }
   resultRow('Meilleur chrono du véhicule',records.bestTime?formatTime(records.bestTime):'—');
   if(legacy.time)resultRow('Ancien record du circuit',formatTime(legacy.time));
   if(legacy.score)resultRow('Ancien score du circuit',fmtPoint(legacy.score)+' pts');
   box.append(stats);
   const note=document.createElement('p');note.className='result-foot';
   if(run.reason)note.textContent=run.reason+' · passage hors classement.';
   else if(lastFinish?.pb)note.textContent=lastFinish.persisted?'Record personnel. Ton fantôme est prêt pour le contre-la-montre.':'Record personnel. Ton fantôme est disponible pendant cette session.';
   if(note.textContent)box.append(note);
   appendActions(box,[['Rejouer',startRace,'primary'],['Retour à l’accueil',menu]]);
 }
 $('dialog').querySelector('.panel').focus({preventScroll:true});
}
function dismiss(){
 if(!section||section==='result')return;section=null;$('dialog').hidden=true;
 if(mode==='paused'){changeMode(pausedMode);simCarry=0;prevTimestamp=performance.now();effects?.pause(false);clearInput();}
 if(restoreFocus?.isConnected)restoreFocus.focus({preventScroll:true});
}
$('garage').onclick=()=>openPanel('garage');$('courses').onclick=()=>openPanel('courses');
$('controls').onclick=()=>openPanel('controls');$('options').onclick=()=>openPanel('settings');$('close-dialog').onclick=dismiss;
$('pause-toggle').onclick=togglePause;$('dialog').onclick=e=>{if(e.target===$('dialog'))dismiss();};
function closeForNavigation(){section=null;$('dialog').hidden=true;clearInput();document.activeElement?.blur?.();}
function parkCar(){
 st=spawn(track.start,-2.1,vehicles[prefs.vehicle]);prior={...st};simCarry=0;cameraSnapped=false;lastSector=0;raceTime=0;banked=chain=chainLife=chainGap=0;chainMult=1;menuEpoch=clock;
 run=null;if(ghost)ghost.mesh.visible=false;if(markers)markers.visible=false;
 effects?.reset();effects?.pause(true);updateCar(st);updateHud(true);
}
function menu(){closeForNavigation();changeMode('menu');parkCar();requestSelection();}
function startRace(){if(!ready)return;closeForNavigation();effects.unlock();effects.pause(false);effects.reset();applyMute();
 st=spawn(track.start,-2.1,vehicles[prefs.vehicle]);prior={...st};banked=chain=chainLife=chainGap=raceTime=simCarry=0;chainMult=1;wasColliding=0;split=[];lastSector=0;countdown=2.85;cameraSnapped=false;changeMode('countdown');
 readRecords();run=newRun(track,prefs.event==='drift');lastFinish=null;
 referenceTape=records.tape;tapeWriter=recorder(track);tapeWriter(0,st);
 if(markers)markers.visible=prefs.event==='drift';
 if(prefs.event==='chrono'&&referenceTape&&!ghost){
  truck.update({...st,steer:0,wheelAngle:0});ghost=buildGhost(truck.group);scene.add(ghost.mesh);
 }
 if(ghost)ghost.mesh.visible=false;
 $('toast').classList.remove('show');toastEnd=0;updateHud(true);updateCar(st);
}
$('start').onclick=startRace;
function addChain(){if(chain>=2)banked+=Math.round(chain);chain=chainLife=chainGap=0;chainMult=1;}
function finishRun(){
 addChain();
 if(!run.reason){
  const tape=tapeWriter(raceTime,st,true);
  lastFinish=savePersonal(prefs.course,prefs.vehicle,raceTime,prefs.event==='drift'?banked:0,tape);
  records=lastFinish.record;
 }
 if(ghost)ghost.mesh.visible=false;
 changeMode('result');effects.pause(true);updateHud(true);openPanel('result');
}
function scoring(dt){
 if(st.offCourse){recover('Sortie du parcours');return;}
 tapeWriter(raceTime,st);
 const verdict=measureRun(run,st,prior);
 const valid=prefs.event==='drift'&&scoresDrift(st);
 if(valid){chainGap=0;chainLife+=dt;chainMult=Math.min(4,1+Math.floor(chainLife*1.2)*.15);chain+=st.speed*Math.abs(st.slip)*4.8*chainMult*dt;}
 else if(chain>0){chainGap+=dt;if(chainGap>comboGrace)addChain();}
 if(st.wallCooldown>wasColliding+.1){chain=chainLife=chainGap=0;chainMult=1;}
 wasColliding=st.wallCooldown;
 const sect=st.maxS>=track.boundaries[2]?2:st.maxS>=track.boundaries[1]?1:0;
 if(sect>lastSector){split.push(raceTime);lastSector=sect;toast('Secteur '+String(sect+1).padStart(2,'0')+' · '+formatTime(raceTime));}
 if(verdict.result){
  const r=verdict.result;banked+=r.bonus;
  toast(r.name+' · '+(r.medal?r.medal+' · ':'')+r.score+'/100');
 }
 if(verdict.missedLine){
  st.safeS=track.finish-20;recover('Arrivée hors tracé');toast('Arrivée manquée · repasse entre les montants');
 }
 if(verdict.finish)finishRun();
}
function updateHud(force=false){
 if(!force&&clock-lastHud<.045)return;lastHud=clock;
 $('clock').textContent=formatTime(raceTime);$('speed').textContent=Math.round(st.speed*3.6);$('gear').textContent=st.gear<0?'R':st.gear;
 $('rpm').style.transform='scaleX('+clamp(st.rpm/vehicles[prefs.vehicle].redline,.05,1)+')';$('points').textContent=fmtPoint(banked+(chain>=2?chain:0));
 const prog=clamp((st.maxS-track.start)/track.distance,0,1);$('stage-progress').style.transform='scaleX('+prog+')';
 $('sect-number').textContent='SECTEUR 0'+(lastSector+1)+' / 03';$('sect-name').textContent=track.sectors[lastSector];$('distance-left').textContent=fmtDist(track.finish-st.s);
 const objective=$('race-objective'),delta=$('chrono-delta');
 delta.hidden=true;objective.textContent='';
 if(run&&prefs.event==='drift'){
  const z=run.zones[run.index],distance=st.s-track.start;
  if(z){
   $('sect-number').textContent='ZONE '+(run.index+1)+' / '+run.zones.length;
   $('sect-name').textContent=z.name;
   objective.textContent=distance<z.entry?'Entrée à '+fmtDist(z.entry-distance):
    z.type==='endurance'?'Tiens la dérive jusqu’aux damiers':distance<z.apex?'Vise les trois piquets orange':'Redresse aux damiers';
  }else objective.textContent='Zones terminées · rejoins l’arrivée';
 }else if(run){
  objective.textContent=run.reason?'Passage hors classement':referenceTape?(prefs.showGhost?'Fantôme personnel':'Référence personnelle'):'Premier chrono du véhicule';
  const ref=referenceTime(referenceTape,st.s-track.start);
  if(!run.reason&&ref!==null&&mode==='race'){
   const gap=raceTime-ref;delta.hidden=false;delta.dataset.ahead=String(gap<=0);
   delta.textContent=(gap<0?'−':'+')+Math.abs(gap).toFixed(2).replace('.',',')+' s';
  }
 }
 const p=hudMap.proj(clamp(st.s,track.start,track.finish));$('map-dot').setAttribute('cx',p[0]);$('map-dot').setAttribute('cy',p[1]);
 $('combo').classList.toggle('show',chain>=2);$('mult').textContent='×'+chainMult.toFixed(1).replace('.',',');$('float-score').textContent='+'+fmtPoint(chain);
 document.querySelector('.combo-bar i').style.transform='scaleX('+clamp(1-chainGap/comboGrace,0,1)+')';
 const countText=mode==='countdown'?String(Math.max(1,Math.ceil(countdown))):mode==='race'&&raceTime<.82?'GO':'';
 $('count').textContent=countText;$('count-desc').textContent=mode==='countdown'?'SUR LA GRILLE':'';
}
function updateCar(renderState){
 const ground=groundAttitude(track,renderState);
 truck.group.position.set(renderState.x,renderState.y,renderState.z);truck.group.rotation.order='YXZ';truck.group.rotation.set(ground.pitch,renderState.heading,ground.roll);
 truck.update({...renderState,steer:renderState.steerAngle||0,brake:renderState.brake>.15,reverse:renderState.gear<0});
}
function moveCamera(r,dt){
 const inMenu=mode==='menu',camKey=(inMenu?'menu':prefs.camera)+'/'+w+'/'+h;
 if(camKey!==lastCameraMode){camera.clearViewOffset();if(inMenu){const layout=w/h<1?.06:w/h<1.3?.12:.17;camera.setViewOffset(w,h,-w*layout,-h*.035,w,h);}camera.updateProjectionMatrix();lastCameraMode=camKey;cameraSnapped=false;}
 const center=new THREE.Vector3(r.x,r.y,r.z);
 let pos,look,fov;
 if(inMenu){
  const elapsed=clock-menuEpoch, angle=.78+.11*Math.sin(elapsed*.085),distance=(w/h<1?9.6:7.5)*Math.sqrt(vehicles[prefs.vehicle].length/5.2);
  const d=r.heading+angle;
  pos=center.clone().add(new THREE.Vector3(Math.sin(d)*distance,2.22+.22*Math.sin(elapsed*.1),Math.cos(d)*distance));
  look=center.clone().add(new THREE.Vector3(0,.91,.10));fov=w/h<1?53:43;
 }else if(prefs.camera==='Capot'){
  const forward=new THREE.Vector3(Math.sin(r.heading),0,Math.cos(r.heading));
  pos=center.clone().addScaledVector(forward,vehicles[prefs.vehicle].length*.17);pos.y+=vehicles[prefs.vehicle].height*.93;
  look=center.clone().addScaledVector(forward,47);look.y+=2.4+(track.sample(r.s+30).y-r.road.y)*.72;
  fov=70+clamp(r.speed*.20,0,9);
 }else{
  const short=prefs.camera==='Rapprochée',angle=r.heading+clamp(r.slip*.39,-.30,.30);
  const forward=new THREE.Vector3(Math.sin(angle),0,Math.cos(angle)),roadForward=new THREE.Vector3(Math.sin(r.heading),0,Math.cos(r.heading));
  const speed=clamp(r.speed/48,0,1);pos=center.clone().addScaledVector(forward,-(short?5.7:8.3)*Math.sqrt(vehicles[prefs.vehicle].length/5.2)-speed*.65);
  pos.y+=(short?2.5:3.30)+speed*.32;
  look=center.clone().addScaledVector(roadForward,short?3.4:4.85);look.y+=.93+speed*.20;
  const projected=track.project(pos.x,pos.z,r.s);pos.y=Math.max(pos.y,groundHeight(track,projected,projected.lateral,pos.x,pos.z)+.85);
  fov=(short?57:53)+speed*9;
 }
 if(!cameraSnapped){camEye.copy(pos);camAim.copy(look);camera.fov=fov;cameraSnapped=true;}
 else if(prefs.camera==='Capot'&&!inMenu){
   camEye.copy(pos);camAim.copy(look);camera.fov=THREE.MathUtils.damp(camera.fov,fov,5,dt);
 }else{
   // Filter a vehicle-relative offset so camera damping never pulls the car back and forth.
   const delta=center.clone().sub(moveCamera.lastCenter);camEye.add(delta);camAim.add(delta);
   camEye.lerp(pos,1-Math.exp(-(inMenu?4.1:8.2)*dt));camAim.lerp(look,1-Math.exp(-(inMenu?4.3:10.5)*dt));camera.fov=THREE.MathUtils.damp(camera.fov,fov,5,dt);
 }
 moveCamera.lastCenter.copy(center);camera.position.copy(camEye);camera.up.set(0,1,0);camera.lookAt(camAim);camera.updateProjectionMatrix();camera.updateMatrixWorld();
}
moveCamera.lastCenter=new THREE.Vector3();
function followSun(r){
 const size=prefs.quality==='Ultra'?4096:prefs.quality==='Élevé'?2048:1024;
 const texel=106/size, tx=Math.round(r.x/texel)*texel,tz=Math.round((r.z+10)/texel)*texel;
 sun.target.position.set(tx,r.y,tz);sun.position.copy(sun.target.position).addScaledVector(sunDir,124);sun.target.updateMatrixWorld();
}
function showError(message){
 renderFailure=true;ready=false;clearInput();if(renderer)renderer.domElement.hidden=true;
 $('load-progress').hidden=true;$('fatal-text').textContent=message;
 $('start').disabled=false;$('start-label').textContent=window.TOMO_PORTABLE?'Vérifier la 3D':'Jouer sur mon PC';
 $('start').onclick=()=>{ $('fatal').hidden=false;$('fatal-close').focus(); };
 if(mode!=='menu'){$('fatal').hidden=false;}
}
$('fatal-close').onclick=()=>{$('fatal').hidden=true; $('start').focus();};
if(window.TOMO_PORTABLE)$('fatal-download').hidden=true;
$('perf').hidden=!prefs.performance;
function animate(now){
 if(renderFailure)return;
 requestAnimationFrame(animate);
 if(!ready){prevTimestamp=now;return;}
 const raw=prevTimestamp?(now-prevTimestamp)/1000:.016;prevTimestamp=now;
 const dt=Math.max(0,Math.min(.12,raw));clock+=dt;
 if(raw>0&&raw<.8)frameAverage+=(raw-frameAverage)*(1-Math.exp(-2*raw));
 if(prefs.performance&&clock>perfUpdate){$('perf').textContent=Math.round(1/frameAverage)+' im/s  ·  '+(frameAverage*1000).toFixed(1).replace('.',',')+' ms';perfUpdate=clock+.45;}
 if(toastEnd>0&&clock>toastEnd){$('toast').classList.remove('show');toastEnd=0;}
 const inp=inputState();
 let raceDelta=mode==='race'?Math.max(0,raw):0;
 if(mode==='countdown'){
  const car=vehicles[prefs.vehicle];
  st.throttle=inp.throttle;
  const freeRpm=car.idleRpm+inp.throttle*(car.redline*.55-car.idleRpm);
  st.rpm+=(freeRpm-st.rpm)*(1-Math.exp(-6*dt));
  countdown-=dt;
  if(countdown<=0){raceDelta=-countdown;changeMode('race');raceTime=0;simCarry=0;}
 }
 if(mode==='race'){
  const processed=Math.min(raceDelta,.15);raceTime+=raceDelta-processed;simCarry+=processed;
  let steps=0;
  while(simCarry>=STEP&&steps++<18&&mode==='race'){
   prior={...st};stepCar(st,inp,STEP,vehicles[prefs.vehicle],world.contacts);
   raceTime+=STEP;simCarry-=STEP;scoring(STEP);
  }
  if(steps>=18)simCarry%=STEP;
 }
 const renderState=mode==='race'?blendState(prior,st,clamp(simCarry/STEP,0,1)):st;
 updateCar(renderState);moveCamera(renderState,dt);followSun(renderState);
 if(ghost&&mode==='race')ghost.update(referenceTape,Math.max(0,raceTime-STEP+simCarry),renderState,prefs.event==='chrono'&&prefs.showGhost);
 if(mode!=='paused'&&mode!=='result')sceneTime+=dt;
 world.update(sceneTime,prefs.quality!=='Fluide',prefs.quality==='Ultra');
 if(mode==='race'||mode==='countdown'){
  const r=renderState;effects.update(dt,{...r,roadHeight:(x,z)=>{const q=track.project(x,z,r.s);return groundHeight(track,q,q.lateral,x,z)+.015;}});}
 if(mode!=='menu')updateHud();
 if(mode!=='paused'&&mode!=='result')paintReflections(clock,prefs.quality==='Ultra');
 if(prefs.quality==='Ultra'&&mode!=='paused'&&mode!=='result')world.lagoon?.reflect?.(renderer,scene,camera,clock);
 if(prefs.quality==='Fluide')renderer.render(scene,camera);else composer.render(dt);
}
function releaseReflection(){
 paintReflections?.dispose?.();paintReflections=null;
}
function releaseWorld(){
 if(!worldRoot)return;
 releaseReflection();
 world?.scenery?.dispose?.();world?.lagoon?.dispose?.();
 releaseObject(worldRoot,sky);
 worldRoot=null;world=null;markers=null;loadedCourse=null;
}
async function loadCourse(id){
 releaseWorld();
 activateTrack(id);
 const skyStyle=setCourseLight(id,scene,renderer,skyShell,hemi,sun,sunDir);
 const loading=new THREE.LoadingManager();
 loading.setURLModifier(assetURL);
 const images=new Promise((resolve,reject)=>{
  loading.onLoad=resolve;
  loading.onError=()=>reject(new Error('Texture du circuit indisponible'));
 });
 loading.onProgress=(_url,n,total)=>{$('load-progress').firstElementChild.style.width=(20+74*n/Math.max(1,total))+'%';};
 worldRoot=new THREE.Group();scene.add(worldRoot);
 world=buildWorld(worldRoot,sunDir,sky,new THREE.TextureLoader(loading));
 world.lagoon?.update(0,{skyLookup:skyStyle.lookup.value,horizonTint:skyStyle.horizonTint.value});
 markers=buildJudgeMarkers(track);markers.visible=false;worldRoot.add(markers);
 await images;
 loadedCourse=id;
}
function requestSelection(){
 selectionVersion++;
 if(renderFailure)return;
 ready=false;$('menu-error').hidden=true;
 $('start').disabled=true;$('start-label').textContent='Chargement…';
 $('load-progress').hidden=false;$('load-progress').firstElementChild.style.width='12%';
 if(engineReady&&!preparing)prepareSelection();
}
async function prepareSelection(){
 preparing=true;
 let ticket;
 do{
  ticket=selectionVersion;
  await new Promise(resolve=>setTimeout(resolve,0));
  if(ticket!==selectionVersion)continue;
  const carId=prefs.vehicle,courseId=prefs.course,light=mobileDevice||prefs.quality==='Fluide';
  const carKey=carId+(light?'_mobile':'');
  let nextCar=null;
  try{
   if(loadedCar!==carKey)nextCar=await createVehicle(carId,light);
   if(ticket!==selectionVersion){releaseObject(nextCar?.group,sky);continue;}
   if(loadedCourse!==courseId)await loadCourse(courseId);
   if(ticket!==selectionVersion){releaseObject(nextCar?.group,sky);continue;}
   if(nextCar){
    ghost?.dispose();ghost=null;releaseReflection();releaseObject(truck?.group,sky);
    truck=nextCar;nextCar=null;loadedCar=carKey;
    scene.add(truck.group);addContactShadow(truck.group,vehicles[carId]);
   }
   truck.setPaint(selectedPaint());effects.setVehicle(vehicles[carId]);
   if(!paintReflections)paintReflections=createPaintReflections(renderer,scene,truck.group,world.lagoon);
   parkCar();moveCamera(st,0);followSun(st);world.update(0,prefs.quality!=='Fluide');
   renderer.render(scene,camera);
   if(renderFailure)break;
   ready=true;$('load-progress').hidden=true;$('start-label').textContent='Prendre le départ';
   $('start').disabled=false;$('start').onclick=startRace;
  }catch(error){
   releaseObject(nextCar?.group,sky);
   if(!loadedCourse)releaseWorld();
   if(ticket!==selectionVersion)continue;
   console.error(error);
   $('menu-error').textContent='Le chargement a été interrompu. Réessaie ou choisis une autre configuration.';
   $('menu-error').hidden=false;$('load-progress').hidden=true;$('start').disabled=false;
   $('start-label').textContent='Réessayer';$('start').onclick=requestSelection;
  }
 }while(ticket!==selectionVersion);
 preparing=false;
}
async function boot(){
 try{
  renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance',alpha:false});
  renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=.99;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();showError('Le navigateur a interrompu la 3D. Recharge la page pour relancer la spéciale.');});
  $('scene').appendChild(renderer.domElement);scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(48,1,.12,6600);camera.layers.enable(2);scene.fog=new THREE.FogExp2(0xa2b3af,.00087);
  const manager=THREE.DefaultLoadingManager;
  manager.setURLModifier(assetURL);
  manager.onProgress=(_url,n,total)=>{$('load-progress').firstElementChild.style.width=Math.min(97,12+84*n/Math.max(1,total))+'%';};
  sky=await new HDRLoader().loadAsync('./assets/sky.hdr');sky.mapping=THREE.EquirectangularReflectionMapping;
  scene.background=new THREE.Color(0x97afb7);skyShell=addSky(scene,sky);scene.environment=sky;scene.environmentIntensity=1.04;
  hemi=new THREE.HemisphereLight(0xe1efff,0xc8a183,.88);scene.add(hemi);
  sun=new THREE.DirectionalLight(0xffdfb4,2.68);sun.castShadow=true;sun.shadow.camera.left=-53;sun.shadow.camera.right=53;sun.shadow.camera.top=53;sun.shadow.camera.bottom=-53;sun.shadow.camera.near=4;sun.shadow.camera.far=254;sun.shadow.bias=-.00022;sun.shadow.normalBias=.029;sun.shadow.radius=1.4;scene.add(sun,sun.target);
  effects=createEffects(scene);effects.pause(true);applyMute();
  const target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:Math.min(4,renderer.capabilities.maxSamples)});
  composer=new EffectComposer(renderer,target);composer.addPass(new RenderPass(scene,camera));bloom=new UnrealBloomPass(new THREE.Vector2(1,1),.16,.45,1.18);composer.addPass(bloom);composer.addPass(new OutputPass());
  resize();engineReady=true;requestSelection();requestAnimationFrame(animate);
 }catch(e){console.error(e);showError(e?.message?.match(/webgl|context/i)?'Cette spéciale utilise WebGL 2. Active l’accélération graphique dans Chrome, Edge ou Firefox, puis recharge la page.':'Le circuit n’a pas pu être chargé. Recharge la page pour réessayer.');}
}
boot();
