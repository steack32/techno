import * as THREE from 'three';

// Each update draws at most one face. Rough reflections keep the preceding complete capture.
export function createPaintReflections(renderer,scene,truck,lagoon){
 const materials=new Set();
 truck.traverse(node=>{for(const m of [].concat(node.material||[])){
  if((m.isMeshPhysicalMaterial&&m.roughness<.41&&(m.clearcoat>.4||m.transparent))||(m.metalness>.58&&m.roughness<.52))materials.add(m);
 }});
 const rt=new THREE.WebGLCubeRenderTarget(256,{type:renderer.extensions.has('EXT_color_buffer_float')?THREE.HalfFloatType:THREE.UnsignedByteType,
  colorSpace:THREE.LinearSRGBColorSpace,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false});
 rt.texture.name='Reflets de carrosserie';
 const cube=new THREE.CubeCamera(.28,2700,rt);
 cube.coordinateSystem=renderer.coordinateSystem;cube.updateCoordinateSystem();
 let mirrorReady;lagoon?.group.traverse(o=>{if(o.material?.uniforms?.uMirrorReady)mirrorReady=o.material.uniforms.uMirrorReady;});
 let face=-1,lastFace=-Infinity,installed=false,active=true;
 const origin=new THREE.Vector3(Infinity,0,0);
 function applyMap(value){for(const m of materials){m.envMap=value;m.needsUpdate=true;}}
 function update(t,enabled){
  if(!enabled){
   if(active&&installed){applyMap(null);installed=false;}active=false;face=-1;origin.x=Infinity;return;
  }
  active=true;if(t-lastFace<.115)return;
  if(face<0){if(origin.distanceToSquared(truck.position)<38*38)return;
   origin.copy(truck.position);cube.position.copy(origin);cube.position.y+=1.16;cube.updateMatrixWorld(true);face=0;}
  lastFace=t;
  const target=renderer.getRenderTarget(),oldFace=renderer.getActiveCubeFace(),oldLvl=renderer.getActiveMipmapLevel();
  const vis=truck.visible, auto=renderer.shadowMap.autoUpdate,request=renderer.shadowMap.needsUpdate,mirror=mirrorReady?.value;
  try{
   truck.visible=false;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=false;if(mirrorReady)mirrorReady.value=0;
   renderer.setRenderTarget(rt,face);renderer.render(scene,cube.children[face]);face++;
   if(face===6){rt.texture.needsPMREMUpdate=true;if(!installed){applyMap(rt.texture);installed=true;}face=-1;}
  }finally{renderer.setRenderTarget(target,oldFace,oldLvl);truck.visible=vis;renderer.shadowMap.autoUpdate=auto;renderer.shadowMap.needsUpdate=request;if(mirrorReady)mirrorReady.value=mirror;}
 }
 update.dispose=()=>{applyMap(null);rt.dispose();};
 return update;
}
export function addContactShadow(truck,dimensions){
 const c=document.createElement('canvas');c.width=128;c.height=256;const ctx=c.getContext('2d');
 function patch(x,y,rx,ry,opacity){
  ctx.save();ctx.translate(x,y);ctx.scale(rx,ry);const g=ctx.createRadialGradient(0,0,0,0,0,1);g.addColorStop(0,'rgba(12,16,16,'+opacity+')');g.addColorStop(.50,'rgba(12,16,16,'+(opacity*.72)+')');g.addColorStop(1,'rgba(12,16,16,0)');ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore();
 }
 patch(64,129,51,112,.50);
 patch(64,130,37,75,.27);
 const dx=64*dimensions.tread/(dimensions.width*1.55),dy=256*dimensions.axle/(dimensions.length*1.15);
 for(const x of [64-dx,64+dx])for(const y of [128-dy,128+dy]){
  patch(x,y,13,18,.59);patch(x,y,7,11,.62);
 }
 const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
 const mesh=new THREE.Mesh(new THREE.PlaneGeometry(dimensions.width*1.55,dimensions.length*1.15),new THREE.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2}));
 mesh.userData.contactShadow=true;mesh.rotation.x=-Math.PI/2;mesh.position.y=.026;mesh.renderOrder=1;truck.add(mesh);
}
