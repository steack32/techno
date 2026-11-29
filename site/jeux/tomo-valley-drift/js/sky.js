import * as THREE from 'three';

export function addSky(scene,texture){
 const material=new THREE.ShaderMaterial({
  uniforms:{skyMap:{value:texture},intensity:{value:.95},lookup:{value:new THREE.Matrix3()},horizonTint:{value:new THREE.Color(1,1,1)}},
  side:THREE.BackSide,depthTest:false,depthWrite:false,fog:false,
  vertexShader:`
   varying vec3 direction;
   void main() {
    direction=position;
    vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.0);
    gl_Position=clip.xyww;
   }`,
  fragmentShader:`
   varying vec3 direction;
   uniform sampler2D skyMap;
   uniform float intensity;
   uniform mat3 lookup;
   uniform vec3 horizonTint;
   void main() {
    vec3 worldRay=normalize(direction);
    vec3 eyeRay=lookup*worldRay;
    vec2 uv=vec2(atan(eyeRay.z,eyeRay.x)*0.1591549431+0.5,asin(clamp(eyeRay.y,-1.,1.))*0.3183098862+0.5);
    vec3 hdr=texture2D(skyMap,uv).rgb*intensity*mix(horizonTint,vec3(1.),smoothstep(.0,.72,worldRay.y));
    gl_FragColor=vec4(hdr,1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
   }`
 });
 const shell=new THREE.Mesh(new THREE.SphereGeometry(1,48,24),material);
 shell.name='Ciel photographique';shell.frustumCulled=false;shell.renderOrder=-1000;scene.add(shell);return shell;
}

const photoSun=new THREE.Vector3(-.7791,.2397,.5793).normalize();
const lightPresets={
 cote:{direction:[-.7791,.2397,.5793],sun:0xffdfb4,power:2.68,hemi:0xe1efff,ground:0xc8a183,fill:.88,fog:0xa2b3af,density:.00087,tint:[1,1,1],exposure:.99},
 tomo:{direction:[-.63,.35,.69],sun:0xffdfae,power:2.63,hemi:0xd6e8fc,ground:0xc39a6b,fill:.86,fog:0xb4c1b2,density:.00082,tint:[1.045,1.00,.95],exposure:.98},
 noumea:{direction:[-.92,.185,-.35],sun:0xffcf91,power:2.92,hemi:0xd6e9ff,ground:0xb99b87,fill:.77,fog:0xb9b8ab,density:.00064,tint:[1.115,1.02,.91],exposure:.98}
};
export function setCourseLight(id,scene,renderer,shell,hemi,sun,direction){
 const p=lightPresets[id]||lightPresets.cote;
 direction.fromArray(p.direction).normalize();
 // Rotate the panorama in azimuth so the photographic horizon stays level.
 const yaw=Math.atan2(direction.x,direction.z)-Math.atan2(photoSun.x,photoSun.z);
 const orientation=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw);
 scene.environmentRotation.setFromQuaternion(orientation);
 const u=shell.material.uniforms;
 u.lookup.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(orientation.invert()));
 u.horizonTint.value.setRGB(...p.tint);
 sun.color.setHex(p.sun);sun.intensity=p.power;
 hemi.color.setHex(p.hemi);hemi.groundColor.setHex(p.ground);hemi.intensity=p.fill;
 scene.fog.color.setHex(p.fog);scene.fog.density=p.density;renderer.toneMappingExposure=p.exposure;
 return u;
}
