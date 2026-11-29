import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createTruck} from './car.js';

import {vehicles} from './vehicle-specs.js';
export {vehicles} from './vehicle-specs.js';

export function assetURL(path) {
  if(!path.startsWith('./')&&!path.startsWith('assets/'))return path;
  const name=path.replace(/^(\.\/)+/,'');
  if(window.TOMO_ASSETS?.[name])return window.TOMO_ASSETS[name];
  if(!path.includes('?') && (name.startsWith('assets/garage/')||name.startsWith('assets/routes/')||name==='assets/poster.jpg'))return path+'?v=4';
  return path;
}

export function releaseObject(root, keepTexture) {
  if (!root) return;
  const geometry=new Set(), materials=new Set(), textures=new Set();
  root.traverse(node=>{
    if(node.geometry) geometry.add(node.geometry);
    for(const m of [].concat(node.material||[],node.customDepthMaterial||[])) if(m) materials.add(m);
    if(node.isInstancedMesh) node.dispose();
  });
  function collect(t) { if(t?.isTexture && t!==keepTexture && !t.isRenderTargetTexture) textures.add(t); }
  for(const m of materials){
    for(const [key,value] of Object.entries(m)) if(key!=='envMap') collect(value);
    for(const u of Object.values(m.uniforms||{})) collect(u.value);
    m.dispose();
  }
  geometry.forEach(g=>g.dispose());
  textures.forEach(t=>t.dispose());
  root.removeFromParent();
}

function finishPaint(material,light){
  if(light||!material.isMeshPhysicalMaterial||material.userData.rallyFinish)return;
  material.userData.rallyFinish=true;
  // Sparse, object-locked metallic grain fades to the average before it reaches a screen pixel.
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 paintPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\npaintPosition=position;');
    shader.fragmentShader='varying vec3 paintPosition;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      vec3 grainSpace=paintPosition*285.0;
      vec3 cell=fract(floor(grainSpace)*vec3(.1031,.1030,.0973));
      cell+=dot(cell,cell.yzx+33.33);
      float grain=fract((cell.x+cell.y)*cell.z);
      vec3 footprint=fwidth(grainSpace);
      float detail=1.0-smoothstep(.24,1.45,max(max(footprint.x,footprint.y),footprint.z));
      roughnessFactor=clamp(roughnessFactor+(grain-.5)*.055*detail,.11,.86);
      diffuseColor.rgb*=1.0+(grain-.5)*.032*detail;`);
  };
  material.customProgramCacheKey=()=>'tomo-metallic-v4';
}
export async function createVehicle(id, light) {
  if(id==='dmax'){
    const truck=createTruck(light);
    truck.group.traverse(o=>{for(const m of [].concat(o.material||[]))if(/paint|peinture/i.test(m.name))finishPaint(m,light);});
    return truck;
  }
  const loader=new GLTFLoader();
  const gltf=await loader.loadAsync(assetURL('./assets/garage/'+id+(light?'-mobile':'')+'.glb'));
  const group=new THREE.Group(), visual=gltf.scene;
  group.name=vehicles[id].make+' '+vehicles[id].model;
  group.add(visual);
  group.updateMatrixWorld(true);
  const wheels=[], paints=new Map(), stops=new Map(), reverse=new Map();
  const bodyPivot=new THREE.Group();
  const originals=new Map();
  function finishes(m) {
    if(originals.has(m)) return originals.get(m);
    let result=m;
    if(/^Paint/i.test(m.name)){
      if(!m.isMeshPhysicalMaterial) {
        result=new THREE.MeshPhysicalMaterial({name:m.name,color:m.color,map:m.map,vertexColors:m.vertexColors,
          metalness:m.metalness,roughness:m.roughness,normalMap:m.normalMap,roughnessMap:m.roughnessMap,metalnessMap:m.metalnessMap,side:m.side});
      }
      result.clearcoat=Math.max(result.clearcoat,.82);
      result.clearcoatRoughness=THREE.MathUtils.clamp(result.clearcoatRoughness||.14,.085,.22);
      finishPaint(result,light);
      paints.set(result,result.color.clone());
    }
    if(/^BrakeLight/i.test(m.name)) stops.set(m,m.emissiveIntensity);
    if(/^ReverseLight/i.test(m.name)) reverse.set(m,m.emissiveIntensity);
    originals.set(m,result);
    return result;
  }
  visual.traverse(node=>{
    if(!node.isMesh)return;
    node.castShadow=true;node.receiveShadow=true;
    node.material=Array.isArray(node.material)?node.material.map(finishes):finishes(node.material);
  });
  originals.forEach((after,before)=>{if(after!==before)before.dispose();});
  for(const name of ['WheelFL','WheelFR','WheelRL','WheelRR']){
    const node=visual.getObjectByName(name);
    if(!node){releaseObject(group);throw new Error('Axe manquant dans le véhicule '+id+' : '+name);}
    const pivot=new THREE.Group(), spin=new THREE.Group();
    node.getWorldPosition(pivot.position);
    group.add(pivot);pivot.add(spin);spin.attach(node);
    const caliper=visual.getObjectByName(name.replace('Wheel','Caliper'));
    if(caliper)pivot.attach(caliper);
    wheels.push({pivot,spin,front:name.startsWith('WheelF')});
  }
  group.add(bodyPivot);bodyPivot.attach(visual);
  return {
    group,
    setPaint(color){for(const [m,original] of paints) color?m.color.set(color):m.color.copy(original);},
    update(state){
      for(const w of wheels){
        if(w.front)w.pivot.rotation.y=state.steer;
        w.spin.rotation.x=state.wheelAngle;
      }
      bodyPivot.rotation.z=state.roll;bodyPivot.rotation.x=state.pitch;
      for(const [m,original] of stops)m.emissiveIntensity=state.brake?Math.max(2.4,original*3.2):original;
      for(const [m,original] of reverse)m.emissiveIntensity=state.reverse?Math.max(1.9,original*3.2):original*.12;
    }
  };
}
