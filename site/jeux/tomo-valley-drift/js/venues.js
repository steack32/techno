import * as THREE from 'three';
import {createScenery} from './scenery.js';

const UP = new THREE.Vector3(0, 1, 0);
const TAU = 2 * Math.PI;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
function sequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// All the small components of a building share baked vertex colours. Each populated
// material layer is instanced as a single mesh across a neighbourhood.
const shapes = new Map();
function shape(name) {
  if (!shapes.has(name)) {
    const factories = {
      box: () => new THREE.BoxGeometry(1, 1, 1),
      post: () => new THREE.CylinderGeometry(.5, .5, 1, 8),
      pipe: () => new THREE.CylinderGeometry(.5, .5, 1, 5),
      round: () => new THREE.CylinderGeometry(.5, .5, 1, 20),
      taper: () => new THREE.CylinderGeometry(.34, .5, 1, 8),
      cap: () => new THREE.SphereGeometry(.5, 12, 7),
      ring: () => new THREE.TorusGeometry(.42, .085, 7, 28),
      hex: () => new THREE.CylinderGeometry(.5, .5, 1, 6, 1, false, Math.PI / 6),
      hexRoof: () => new THREE.ConeGeometry(.5, 1, 6, 1, false, Math.PI / 6),
      oct: () => new THREE.CylinderGeometry(.5, .5, 1, 8, 1, false, Math.PI / 8),
      octRoof: () => new THREE.ConeGeometry(.5, 1, 8, 1, false, Math.PI / 8)
    };
    shapes.set(name, factories[name]());
  }
  return shapes.get(name);
}

class Art {
  constructor() { this.parts = new Map(); this.solids = []; }
  solid(ax,az,bx,bz,radius) { this.solids.push({ax,az,bx,bz,radius}); }
  perimeter(x0,z0,x1,z1,radius=.08) {
    this.solid(x0,z0,x1,z0,radius); this.solid(x1,z0,x1,z1,radius);
    this.solid(x1,z1,x0,z1,radius); this.solid(x0,z1,x0,z0,radius);
  }
  layer(key) {
    if (!this.parts.has(key)) this.parts.set(key, {p: [], n: [], c: [], uv: [], i: []});
    return this.parts.get(key);
  }
  part(name, center, dimensions, hex, layer = 'stone', rotation = null) {
    const q = rotation?.isQuaternion ? rotation : new THREE.Quaternion();
    if (rotation && !rotation.isQuaternion) q.setFromEuler(new THREE.Euler(...rotation));
    const matrix = new THREE.Matrix4().compose(V(...center), q, V(...dimensions));
    const normals = new THREE.Matrix3().getNormalMatrix(matrix);
    const geometry = shape(name), base = this.layer(layer), start = base.p.length / 3;
    const positions = geometry.attributes.position, sourceNormals = geometry.attributes.normal;
    const color = new THREE.Color(hex), v = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
      v.fromBufferAttribute(positions, i).applyMatrix4(matrix);
      base.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(sourceNormals, i).applyMatrix3(normals).normalize();
      base.n.push(v.x, v.y, v.z);
      base.c.push(color.r, color.g, color.b);
      base.uv.push(0, 0);
    }
    for (const index of geometry.index.array) base.i.push(start + index);
  }
  box(x, y, z, w, h, d, color, layer = 'stone', rotation = null) {
    this.part('box', [x,y,z], [w,h,d], color, layer, rotation);
  }
  beam(a, b, w, d, color, kind = 'box', layer = 'stone') {
    const p = V(...a), end = V(...b), delta = end.clone().sub(p), length = delta.length();
    if (length < .001) return;
    const q = new THREE.Quaternion().setFromUnitVectors(UP, delta.multiplyScalar(1 / length));
    this.part(kind, p.lerp(end, .5).toArray(), [w, length, d], color, layer, q);
  }
  face(points, color, layer = 'stone', uvs = null) {
    const base = this.layer(layer), index = base.p.length / 3, c = new THREE.Color(color);
    const n = V(...points[1]).sub(V(...points[0])).cross(V(...points[2]).sub(V(...points[0]))).normalize();
    for (let i = 0; i < points.length; i++) {
      base.p.push(...points[i]); base.n.push(n.x,n.y,n.z); base.c.push(c.r,c.g,c.b);
      base.uv.push(...(uvs?.[i] || [0,0]));
    }
    for (let j = 1; j < points.length - 1; j++) base.i.push(index, index+j, index+j+1);
  }
  finish() {
    const result = [];
    for (const [layer, data] of this.parts) {
      if (!data.i.length) continue;
      const geo = new THREE.BufferGeometry();
      for (const [key, values, size] of [['position',data.p,3],['normal',data.n,3],['color',data.c,3],['uv',data.uv,2]]) {
        geo.setAttribute(key, new THREE.Float32BufferAttribute(values, size));
      }
      geo.setIndex(data.i); geo.computeBoundingBox(); geo.computeBoundingSphere();
      result.push([layer, geo]);
    }
    return result;
  }
}

function pitchedRoof(a, w, d, eave, rise, colors, seams = true) {
  const x = w / 2, z = d / 2, ridge = eave + rise;
  a.face([[-x,eave,z],[x,eave,z],[x,ridge,0],[-x,ridge,0]], colors[0], 'roof');
  a.face([[x,eave,-z],[-x,eave,-z],[-x,ridge,0],[x,ridge,0]], colors[1] || colors[0], 'roof');
  a.face([[-x,eave,-z],[-x,eave,z],[-x,ridge,0]], colors[2] || colors[0]);
  a.face([[x,eave,z],[x,eave,-z],[x,ridge,0]], colors[2] || colors[0]);
  a.beam([-x,ridge,0],[x,ridge,0],.13,.13,0xbab3a3,'post','roof');
  for (const sign of [-1,1]) {
    a.box(0,eave-.09,sign*z,w,.21,.11,0xbdbbaa,'roof');
    if (seams) for (let sx = -x+.35; sx < x; sx += .67) {
      a.beam([sx,eave+.025,sign*z],[sx,ridge+.025,0],.033,.034,colors[3] || 0xa7a398,'pipe','roof');
    }
  }
}

function shopfront(a, x, y, z, w, h, frame, window, divisions = 3) {
  a.box(x,y,z,w,h,.17,frame);
  a.box(x,y,z+.095,w-.16,h-.18,.06,window,'glass');
  for (let i = 1; i < divisions; i++) a.box(x-w*.5+w*i/divisions,y,z+.16,.055,h-.05,.045,frame);
  a.box(x,y+h*.19,z+.16,w-.08,.065,.05,frame);
}
function louvres(a,x,y,z,w,h) {
  a.box(x,y,z,w,h,.11,0x667771);
  const n = Math.floor(h/.18);
  for (let k=0;k<n;k++) a.box(x,y-h/2+(k+.5)*h/n,z+.077,w-.07,.055,.12,0xb9c5b6,'stone',[-.18,0,0]);
}
function awning(a, x, z, y, w, depth, color, striped = false) {
  const front = z + depth;
  if (striped) {
    const count = Math.round(w/.62), size=w/count;
    for (let i=0;i<count;i++) {
      const x0=x-w/2+i*size, x1=x0+size, c=i%2 ? 0xe5dec2 : color;
      a.face([[x0,y-.45,front],[x1,y-.45,front],[x1,y,z],[x0,y,z]],c);
      a.box((x0+x1)/2,y-.55,front,size,.22,.052,c);
    }
  } else {
    a.face([[x-w/2,y-.26,front],[x+w/2,y-.26,front],[x+w/2,y,z],[x-w/2,y,z]], color,'roof');
    a.box(x,y-.34,front,w,.18,.10,color,'roof');
  }
}

const storefronts = [
  ['BOULANGERIE','#315850'], ['CAFÉ','#90583d'], ['ÉPICERIE','#485d79'], ['VOILERIE','#37575e'],
  ['CLUB NAUTIQUE','#366b7c'], ['ATELIER','#994e3a'], ['LE MARCHÉ','#767443'], ['GLACIER','#927253']
];
function signAtlas() {
  if (typeof document === 'undefined') return null;
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=512;
  const ctx=canvas.getContext('2d'); if (!ctx) return null;
  storefronts.forEach(([text,color],i)=>{
    const c=i%2,r=Math.floor(i/2),x=c*384,y=r*128;
    ctx.fillStyle=color;ctx.fillRect(x,y,384,128);
    ctx.fillStyle='#ded4b3';ctx.fillRect(x+7,y+10,370,2);ctx.fillRect(x+7,y+116,370,2);
    ctx.font='600 38px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#fff6de';ctx.fillText(text,x+192,y+64,344);
  });
  const texture=new THREE.CanvasTexture(canvas); texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
  return texture;
}
function sign(a,x,y,z,w,h,slot) {
  const u=(slot%2)/2, v=1-(Math.floor(slot/2)+1)/4, dx=1/2, dy=1/4;
  a.face([[x-w/2,y-h/2,z],[x+w/2,y-h/2,z],[x+w/2,y+h/2,z],[x-w/2,y+h/2,z]],0xffffff,'sign',
    [[u+.004,v+.005],[u+dx-.004,v+.005],[u+dx-.004,v+dy-.005],[u+.004,v+dy-.005]]);
}

// The front facade faces local +Z, allowing each terrace to face the local road.
function waterfrontBuilding(style) {
  const a = new Art();
  const styles=[
    {w:15,d:10,f:3,wall:0xd6c2a5,rail:0xc1cbc3,trim:0xf0e6c9,accent:0xaf7557,shop:1},
    {w:18,d:12,f:5,wall:0xd7dbce,rail:0xd0d4c6,trim:0xf0eee2,accent:0x94b3ac,shop:4},
    {w:12,d:8.5,f:2,wall:0xe4c8a5,rail:0xc4cdbe,trim:0xece0c5,accent:0x779f95,shop:7},
    {w:19,d:11,f:4,wall:0xc9b9ac,rail:0x92a7a5,trim:0xdcd9ca,accent:0xae7769,shop:3},
    {w:13.2,d:8.5,f:2,wall:0xddd0af,rail:0xb1b6a2,trim:0xf1e4c2,accent:0x798f7c,shop:0},
    {w:13.6,d:8.0,f:3,wall:0xc0cbc4,rail:0x9eadaa,trim:0xe0ddc9,accent:0xb98068,shop:2},
  ];
  const s=styles[style],w=s.w,d=s.d,z=d/2, h=3.65+(s.f-1)*2.9;
  a.perimeter(-w/2,-d/2,w/2,d/2);
  const dark=0x42616a, shade=0x84938b;
  a.box(0,-.44,.45,w+1.25,1.3,d+2.9,0xa39885);
  a.box(0,.24,.3,w+.52,.3,d+1.1,0xd7cdad);
  a.box(0,h/2+.2,0,w,h,d,s.wall);
  a.box(0,.40,0,w+.09,.35,d+.09,0xa49987);
  const bays=Math.max(3,Math.floor(w/3.2)),step=(w-.9)/bays;
  for(let i=0;i<bays;i++) {
    const x=(i-(bays-1)/2)*step;
    shopfront(a,x,1.6,z+.01,step-.26,2.62,s.trim, i%3?dark:0x51716f,2);
    if(i===0 || i===bays-1 || i%2===0) a.box(x-step*.47,1.8,z+1.27,.22,3.25,.24,s.trim);
  }
  a.box(0,3.48,z+.64,w+.45,.23,1.68,s.trim);
  if(style===0||style===2||style===4) awning(a,0,z+.14,3.59,w+.38,2.14,s.accent,true);
  sign(a,0,3.03,z+.24,w*.48,.65,s.shop);
  for(let f=1;f<s.f;f++) {
    const floor=3.65+(f-1)*2.9, y=floor+1.34;
    for(let i=0;i<bays;i++) {
      const x=(i-(bays-1)/2)*step;
      shopfront(a,x,y,z+.02,step*.72,2.22,s.trim,(f+i+style)%4?dark:0x668381,2);
      if (style===2||style===4) {
        for (const side of [-1,1]) louvres(a,x+side*step*.43,y,z+.11,step*.15,1.93);
      }
    }
    if(style===0||style===1||style===3||style===5) {
      a.box(0,floor-.12,z+.57,w+.3,.21,1.74,s.trim);
      a.box(0,floor+.08,z+1.34,w+.18,.33,.12,s.trim);
      a.box(0,floor+.91,z+1.36,w+.20,.067,.067,s.rail,'roof');
      a.box(0,floor+.65,z+1.36,w+.20,.041,.041,s.rail,'roof');
      for(let i=0;i<=bays*3;i++) a.box(-w*.495+w*.99*i/(bays*3),floor+.5,z+1.36,.055,.84,.055,s.rail,'roof');
      if(style===1) for(const x of [-w*.27,0,w*.27]) a.box(x,floor+1.32,z+1.25,.15,2.65,.30,s.trim);
      if((f+style)%3===1) {
        a.box(w*.27,floor+.38,z+1.10,w*.20,.32,.41,0xa68b6d);
        a.part('cap',[w*.27,floor+.60,z+1.10],[w*.18,.40,.46],0x677a50);
      }
    } else a.box(0,floor-.08,z+.16,w+.2,.19,.52,s.trim);
    for(const side of [-1,1]) {
      for(let j=0;j<3;j++) {
        const pz=(j-1)*d*.28;
        a.box(side*(w*.5+.025),y,pz,.085,1.4,d*.18,s.trim);
        a.box(side*(w*.5+.087),y,pz,.06,1.20,d*.16,shade,'glass');
      }
    }
  }
  a.box(0,h+.25,0,w+.45,.29,d+.49,s.trim);
  if(style===2||style===4) pitchedRoof(a,w+.77,d+.65,h+.37,1.32,[0xa77f66,0x968170,s.trim,0xb79576],false);
  else {
    a.box(0,h+.53,-d*.19,w*.54,.43,d*.39,0xb4b2a2);
    a.box(w*.27,h+.82,-d*.22,1.9,1.0,1.1,0xc0c3b6);
    for (let k=0;k<5;k++) a.box(w*.27-.69+k*.32,h+.83,-d*.22+.57,.19,.67,.035,0x8b9890);
  }
  return a;
}

function marinaClub() {
  const a=new Art(),w=17,d=9,z=d/2;
  a.perimeter(-w/2,-d/2,w/2,d/2);
  a.box(0,-.51,.3,w+1.12,1.45,d+2.15,0x9e9b84);
  a.box(0,1.98,0,w,3.92,d,0xe0d4b8);
  for(const x of [-5.8,-2.92,0,2.92,5.8]) shopfront(a,x,1.66,z+.02,2.54,2.45,0xece2ca,0x648582,3);
  a.box(0,3.61,z+.04,w+.21,.62,.12,0xe3dac2);
  sign(a,0,3.59,z+.115,8.0,.54,4);
  awning(a,0,z+.14,3.15,w+.66,2.6,0x8aa6a1);
  pitchedRoof(a,w+.86,d+1.1,4.02,1.81,[0x90a5a3,0x859e9b,0xdfd4bb,0xa4b3ad]);
  for(const x of [-7.65,-2.65,2.65,7.65]) a.box(x,1.41,z+2.48,.14,2.94,.14,0xe6dfc7);
  for(const x of [-10.4,10.4]){
    a.beam([x,.08,2.0],[x,7.28,2],.086,.086,0xc9c5af,'post','roof');
    a.face([[x,7.13,2],[x+1.72,6.43,2.22],[x,5.72,2]], x<0?0xb37e4e:0x598c98);
  }
  return a;
}

function angularRoof(a,x,z,y,radius,rise,count,roofColor,edgeColor) {
  const points=[];
  for(let i=0;i<count;i++) {
    const t=(i+.5)*TAU/count;
    points.push([x+Math.cos(t)*radius,y,z+Math.sin(t)*radius]);
  }
  for(let i=0;i<count;i++){
    const p=points[i],q=points[(i+1)%count],top=[x,y+rise,z];
    a.face([q,p,top],roofColor,'roof');
    a.beam(p,q,.13,.13,edgeColor,'post','roof');
    a.beam(p,top,.074,.074,edgeColor,'pipe','roof');
  }
}

function shadePavilion() {
  const a=new Art(), n=8;
  a.part('oct',[0,-.16,0],[9.7,.59,9.7],0xb3ad98);
  a.part('oct',[0,.19,0],[9.23,.19,9.23],0xdbceb1);
  for(let i=0;i<n;i++){
    const phi=(i+.5)*TAU/n,x=4.04*Math.cos(phi),z=4.04*Math.sin(phi);
    a.part('post',[x,1.80,z],[.22,3.21,.22],0xd9d7bc);
    a.part('post',[x,3.29,z],[.30,.28,.30],0xc6c8ae);
    const nextPhi=(i+1.5)*TAU/n,x1=4.04*Math.cos(nextPhi),z1=4.04*Math.sin(nextPhi);
    if(i%4!==0)a.solid(x,z,x1,z1,.095);
    else a.solid(x,z,x,z,.11);
    a.beam([x,3.33,z],[x1,3.33,z1],.13,.13,0xe8ddbd);
    if(i%4!==0){
      a.beam([x,.97,z],[x1,.97,z1],.078,.078,0x93a99a,'pipe','roof');
      a.beam([x,.66,z],[x1,.66,z1],.049,.049,0x93a99a,'pipe','roof');
    }
  }
  angularRoof(a,0,0,3.43,5.02,1.90,8,0xb46f57,0xc58d70);
  a.part('oct',[0,5.23,0],[1.11,.57,1.11],0xe1cfab);
  angularRoof(a,0,0,5.52,.83,.48,8,0xa26654,0xc18b70);
  a.part('post',[0,6.13,0],[.08,.42,.08],0xbe9c6b,'roof');
  return a;
}

function ruralBarn(style) {
  const a=new Art(),w=style?12.2:17.3,d=style?7.3:9.4,z=d/2,eave=style?3.65:4.55;
  const side=style?0xafa68e:0x9ca897, roof=style?0xa4755b:0x889b95;
  a.perimeter(-w/2,-d/2,w/2,d/2-1.36);
  a.box(0,-.29,.4,w+.8,.93,d+2.15,0xb2a07e);
  a.box(0,eave/2-.04,-.68,w,eave,d-1.36,side);
  for(const x of [-w/2+.13,w/2-.13]){
    for(let k=0;k<Math.floor(d/.55)-2;k++) a.box(x,1.62,-z+.32+k*.55,.17,3.17,.052,0xafa994,'roof');
  }
  const sill = 2.6;
  for(const sg of [-1,1]) {
    const doorX=sg*(style?1.65:2.25), doorW=style?3.15:4.31;
    a.box(doorX,sill/2,z-1.28,doorW,sill,.13,style?0x6e776a:0x687b71);
    a.box(doorX,sill+.1,z-1.18,doorW+.34,.14,.23,0x777d70,'roof');
    for(let j=0;j<Math.floor(doorW/.35);j++)a.box(doorX-doorW*.47+j*.35,sill*.49,z-1.19,.037,sill*.95,.062,0x829184,'roof');
  }
  a.box(-w*.375,1.38,z-1.25,1.22,2.48,.16,0xe1d3ab);
  shopfront(a,w*.38,2.04,z-1.20,1.46,.85,0xc5c6ac,0x5b7370);
  pitchedRoof(a,w+1.04,d+.94,eave,style?1.63:2.12,[roof,style?0x906f59:0x80968d,side,style?0xbe9271:0xaab6a1]);
  for(const x of [-w*.43,-w*.16,w*.16,w*.43]) {
    a.solid(x,z+.40,x,z+.40,.085);
    a.beam([x,.09,z+.40],[x,eave-.13,z+.40],.15,.15,0x8d795f);
    a.beam([x,eave-.85,z+.38],[x,eave-.17,z-.27],.09,.09,0xa88e68);
  }
  if(style===0) sign(a,0,3.76,z-1.16,4.7,.65,5);
  return a;
}

function waterTank() {
  const a=new Art(), col=0x8c9a87;
  a.solid(0,0,0,0,2.17);
  a.part('round',[0,-.14,0],[4.68,.61,4.68],0xa59b81);
  a.part('round',[0,1.48,0],[4.34,3.1,4.34],col);
  for(let k=0;k<13;k++) a.part('round',[0,.13+k*.234,0],[4.39,.036,4.39],0xa5ac95,'roof');
  a.part('hexRoof',[0,3.24,0],[4.47,.48,4.47],0xb3b5a1,'roof');
  a.part('post',[0,3.51,0],[.35,.13,.35],0x818b78,'roof');
  for(const x of [-.22,.22])a.beam([x,.18,2.2],[x,3.26,2.2],.039,.039,0xcdc8aa,'pipe','roof');
  for(let k=0;k<10;k++)a.beam([-.23,.27+k*.30,2.2],[.23,.27+k*.30,2.2],.033,.033,0xcdc8aa,'pipe','roof');
  return a;
}

function paddockTent(rural) {
  const a=new Art(), w=6.1,d=4.8,e=2.7;
  const dark=rural?0x685436:0x34595b,col=rural?0xdb9f42:0x58a69f;
  const coords=[[-w/2,e,d/2],[w/2,e,d/2],[w/2,e,-d/2],[-w/2,e,-d/2]];
  const left=[-1.05,3.76,0],right=[1.05,3.76,0];
  a.face([coords[0],coords[1],right,left],0xe5dec9);
  a.face([coords[2],coords[3],left,right],0xcac6b4);
  a.face([coords[1],coords[2],right],col); a.face([coords[3],coords[0],left],col);
  for(let i=0;i<4;i++){
    const p=coords[i], q=coords[(i+1)%4];
    a.solid(p[0],p[2],p[0],p[2],.045);
    a.beam([p[0],.06,p[2]],p,.065,.065,0xb8beb1,'box','roof');
    a.beam([p[0],2.57,p[2]],[q[0],2.57,q[2]],.15,.15,dark);
    for(const sign of [-1,1]) {
      const mx=(p[0]+q[0])*.5, mz=(p[2]+q[2])*.5;
      const to=sign>0?q:p;
      a.beam([mx,2.12,mz],to,.041,.041,0xbac0b4,'pipe','roof');
    }
  }
  a.solid(-1.65,-.85,.35,-.85,.40);
  a.solid(1.73,-1.15,1.73,-1.15,.42);
  a.box(-.65,.84,-.85,2.81,.12,1.0,0xafa588);
  for(const x of [-1.87,.54])for(const z of [-1.2,-.47])a.box(x,.43,z,.065,.83,.065,0x727e75,'roof');
  a.box(1.73,.55,-1.15,.93,1.05,.74,0x954d3c,'roof');
  for(let k=0;k<4;k++)a.box(1.73,.19+k*.2,-.754,.75,.036,.044,0xc2c4af,'roof');
  for(const [x,z,n] of [[-2.31,.58,3],[-1.72,1.13,2]])for(let j=0;j<n;j++){
    a.part('round',[x,j*.21+.21,z],[.65,.21,.65],j%2?0x333a36:0x252d2a);
    a.part('round',[x,j*.21+.323,z],[.30,.008,.30],0x151f1e);
  }
  return a;
}

// Niaouli crowns are made of branches and sprays of lanceolate leaves. Their
// silhouettes keep the gaps between the major forks at all three distances.
function sprigAtlas() {
  if (typeof document==='undefined') return null;
  const canvas=document.createElement('canvas');
  canvas.width=1024;canvas.height=512;
  const g=canvas.getContext('2d'); if(!g)return null;
  const shade=['#718063','#647961','#7d8a65','#7a8866','#839469'];
  const sunlit=['#a3ab7e','#929e77','#9ba577','#abb183','#949f76'];
  for(let tile=0;tile<4;tile++){
    const rnd=sequence(5521+2089*tile), dense=tile>1;
    g.save();g.translate((tile%2)*256,Math.floor(tile/2)*256);
    g.beginPath();g.rect(2,2,252,252);g.clip();
    g.lineCap='round';g.lineJoin='round';
    const stem=(ax,ay,bx,by,cx,cy,width,color)=>{
      g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.moveTo(ax,ay);
      g.quadraticCurveTo(bx,by,cx,cy);g.stroke();
    };
    const leaf=(x,y,angle,len,width,c)=>{
      const dx=Math.cos(angle),dy=Math.sin(angle);
      const tx=x+dx*len,ty=y+dy*len,midX=x+dx*len*.57,midY=y+dy*len*.57;
      g.fillStyle=c;g.beginPath();g.moveTo(x,y);
      g.quadraticCurveTo(midX-dy*width*1.20,midY+dx*width*1.20,tx,ty);
      g.quadraticCurveTo(midX+dy*width*.72,midY-dx*width*.72,x,y);g.fill();
    };
    const arms=dense?8:6;
    for(let n=0;n<arms;n++){
      const t=(n+(rnd()-.5)*.48)/(arms-1), bx=127+(rnd()-.5)*24,by=235-rnd()*9;
      const tx=21+200*t+(rnd()-.5)*8;
      const ty=20+52*Math.pow(Math.abs(2*t-1),1.5)+rnd()*26;
      const bend=bx+(tx-bx)*(.33+rnd()*.28)+12*(rnd()-.5);
      const controlY=by-(by-ty)*.60;
      stem(bx,by,bend,controlY,tx,ty,1.1+rnd()*.9,'#9a997b');
      const levels=dense?11:9;
      for(let j=0;j<levels;j++){
        const u=.20+.76*j/(levels-1),uu=1-u;
        const x=uu*uu*bx+2*uu*u*bend+u*u*tx,y=uu*uu*by+2*uu*u*controlY+u*u*ty;
        const heading=Math.atan2(uu*(controlY-by)+u*(ty-controlY),uu*(bend-bx)+u*(tx-bend));
        for(const side of [-1,1]){
          if(!dense&&j%3===1&&side===(n%2?1:-1))continue;
          const drift=.24+.52*rnd(),angle=heading+side*drift;
          const len=(10+26*(1-u)+12*Math.sin(u*Math.PI))*(.76+.42*rnd());
          const ex=x+Math.cos(angle)*len, ey=y+Math.sin(angle)*len;
          stem(x,y,x+(ex-x)*.40,y+(ey-y)*.59,ex,ey,.68,'#9f9c7b');
          const pairs=dense?9:8;
          const warm=rnd()>.45;
          for(let k=0;k<pairs;k++){
            const v=(k+.24)/pairs;
            const baseX=x+(ex-x)*v, baseY=y+(ey-y)*v;
            const rel=(k%2?1:-1)*(.44+.70*rnd());
            const pick=Math.floor(rnd()*shade.length), tone=(warm&&k%3!==0)||u>.77?sunlit[pick]:shade[pick];
            leaf(baseX,baseY,angle+rel,(6.6+8.8*rnd())*(.90+.2*(1-v)),2.1+1.65*rnd(),tone);
          }
          leaf(ex,ey,angle,7.8+5*rnd(),2.1,sunlit[(n+j)%sunlit.length]);
          if(tile===3 && j>5 && (n*3+j)%9===1){
            const dx=Math.cos(angle),dy=Math.sin(angle);
            for(let k=0;k<12;k++){
              const xx=ex+dx*k*.66+(rnd()-.5)*4.0,yy=ey+dy*k*.66+(rnd()-.5)*3.6;
              g.fillStyle=k%3?'#d6d1a7':'#b9bd91';
              g.beginPath();g.arc(xx,yy,.65+.76*rnd(),0,TAU);g.fill();
            }
          }
        }
      }
    }
    g.restore();
  }
  // The second half of the same atlas gives the pale trunk its fibrous papery
  // layers. Keeping bark and foliage together lets each tree batch draw once.
  g.save();g.translate(512,0);g.beginPath();g.rect(0,0,512,512);g.clip();
  const r=sequence(674121),bark=['#aca696','#c3b6a0','#d5cab6','#c9c0ab','#b6ac98','#d1c3aa','#bda78c'];
  g.fillStyle='#bfb5a2';g.fillRect(0,0,512,512);
  for(let i=0;i<360;i++){
    const x=r()*540-17,y=r()*650-125,w=2+r()*14,h=10+132*Math.pow(r(),1.8),lean=(r()-.50)*12;
    const dark=r()>.77;
    g.fillStyle=bark[Math.floor(r()*bark.length)];
    g.beginPath();g.moveTo(x-w*.32,y);
    g.bezierCurveTo(x-w*.77,y+h*.30,x+lean-w*.45,y+h*.72,x+lean-w*.27,y+h*.9);
    g.lineTo(x+lean+w*.06,y+h);g.lineTo(x+lean+w*.35,y+h*.90);
    g.bezierCurveTo(x+lean+w*.62,y+h*.65,x+w*.37,y+h*.25,x+w*.28,y+h*.08);
    g.closePath();g.fill();
    g.strokeStyle=dark?'#817c71':'#9d9181';g.lineWidth=dark?1.1:.62;
    g.beginPath();g.moveTo(x-w*.55,y+h*.22);
    g.quadraticCurveTo(x+lean-w*.60,y+h*.72,x+lean-w*.22,y+h*.92);g.stroke();
    g.strokeStyle='#e1d5bb';g.lineWidth=.65;
    g.beginPath();g.moveTo(x+w*.19,y+h*.07);
    g.quadraticCurveTo(x+w*.45+lean,y+h*.52,x+lean+w*.24,y+h*.78);g.stroke();
  }
  for(let i=0;i<29;i++){
    const x=8+r()*495,y=-18+r()*512,h=20+62*r(),w=1.4+2.8*r(),lean=(r()-.5)*7;
    g.fillStyle=i%4?'#a49a86':'#958c7c';
    g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(x-w*1.2,y+h*.62,x+lean,y+h);
    g.lineTo(x+lean+w*.61,y+h*.84);g.quadraticCurveTo(x+w*.54,y+h*.36,x,y);g.fill();
    g.strokeStyle='#dacdb2';g.lineWidth=1.25;g.beginPath();
    g.moveTo(x-1,y+h*.12);g.quadraticCurveTo(x-w*1.25,y+h*.66,x+lean,y+h*.97);g.stroke();
  }
  for(let i=0;i<3000;i++){
    g.beginPath();g.lineWidth=.4+r()*.6;
    g.strokeStyle=r()<.5?'rgba(244,228,200,.30)':'rgba(88,80,66,.17)';
    const x=r()*512,y=r()*540-28,h=1+r()*11;
    g.moveTo(x,y);g.quadraticCurveTo(x+.8,y+h*.5,x+(r()-.5)*2.4,y+h);g.stroke();
  }
  g.restore();
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=2;return texture;
}

const barkTones=[0xbab0a0,0xcbbda3,0xb7afa1,0xc1b7a3,0xb9ae97].map(t=>new THREE.Color(t));
function barkLimb(a,points,radii,sides,seed,exposed=false) {
  const base=a.layer(a.hasBarkAtlas?'leaf':'stone'),start=base.p.length/3,ring=sides+1;
  const distances=[0];for(let i=1;i<points.length;i++)distances.push(distances[i-1]+points[i].distanceTo(points[i-1]));
  const width=clamp(radii[0]/.25,.15,.96),u0=.015+(1-width-.03)*((seed%37)/37);
  const height=clamp(distances.at(-1)/5.2,.16,.95),v0=.02+Math.max(0,1-height-.04)*((seed%19)/19);
  const phase=(seed*.917)%TAU;
  const hint=Math.abs(points.at(-1).clone().sub(points[0]).normalize().x)<.84?V(1,0,0):V(0,0,1);
  for(let row=0;row<points.length;row++){
    const tangent=points[Math.min(row+1,points.length-1)].clone().sub(points[Math.max(0,row-1)]).normalize();
    const side=hint.clone().addScaledVector(tangent,-hint.dot(tangent)).normalize();
    const across=new THREE.Vector3().crossVectors(tangent,side);
    for(let j=0;j<=sides;j++){
      const u=j*TAU/sides+phase,normal=side.clone().multiplyScalar(Math.cos(u)).addScaledVector(across,Math.sin(u));
      const grain=.04*Math.cos(u*3.0+phase)+.035*Math.cos(u*5.0+row*.26);
      const p=points[row].clone().addScaledVector(normal,radii[row]*(1+grain));
      const c=barkTones[(j%sides+seed)%barkTones.length];
      const k=(exposed?.95:.67)+.09*Math.cos(phase+j*2.36+row*.69);
      base.p.push(p.x,p.y,p.z);base.n.push(normal.x,normal.y,normal.z);
      const fade=a.hasBarkAtlas?.53:0;
      base.c.push((fade+(1-fade)*c.r)*k,(fade+(1-fade)*c.g)*k,(fade+(1-fade)*c.b)*k);
      base.uv.push(.50+.50*(u0+width*j/sides),v0+height*distances[row]/distances.at(-1));
      if(row&&j<sides){
        const i0=start+(row-1)*ring+j,i1=i0+1;
        base.i.push(i0,i1,i0+ring,i1,i1+ring,i0+ring);
      }
    }
  }
}

const paperbarkForms=[
  {h:8.6,w:1.07,stretch:.78,lean:1.20,split:.10,arms:8},
  {h:10.2,w:.77,stretch:1.03,lean:.61,split:.35,arms:7},
  {h:7.5,w:1.21,stretch:.80,lean:1.70,split:.11,arms:8},
  {h:9.4,w:.97,stretch:1.22,lean:1.09,split:.25,arms:7}
];
function leafBough(a,origin,angle,length,halfWidth,rise,tilt,tile,tint,level,texture) {
  const dx=Math.cos(angle),dz=Math.sin(angle),sx=-dz,sz=dx;
  if(!texture){
    for(let j=0;j<7;j++){
      const t=(j+.5)/7,k=j%2?1:-1,p=origin.clone().add(V(dx*length*t,rise*t,dz*length*t));
      const wx=dx*length*.31+sx*halfWidth*k,wz=dz*length*.31+sz*halfWidth*k;
      a.face([p.toArray(),[p.x+wx*.50+sx*.14,p.y+.12,p.z+wz*.50+sz*.14],
        [p.x+wx,p.y+.17,p.z+wz],[p.x+wx*.52-sx*.13,p.y-.04,p.z+wz*.52-sz*.13]],tint);
    }
    return;
  }
  const data=a.layer('leaf'),start=data.p.length/3,c=new THREE.Color(tint);
  const rows=level===2?2:3, col=tile%2,atlasRow=1-Math.floor(tile/2);
  for(let n=0;n<rows;n++){
    const t=n/(rows-1),bend=Math.sin(t*Math.PI),w=halfWidth*(.84+.16*t);
    for(const s of [-1,1]){
      const x=origin.x+dx*length*t+sx*w*s,z=origin.z+dz*length*t+sz*w*s;
      const y=origin.y+rise*t+.19*length*bend+s*tilt*w*(.45+t*.55);
      data.p.push(x,y,z);
      const normal=V(dx*(.12+t*.28)+sx*s*.55,1.06,dz*(.12+t*.28)+sz*s*.55).normalize();
      data.n.push(normal.x,normal.y,normal.z);
      const shade=.70+.29*t+.04*s;
      data.c.push(c.r*shade,c.g*shade,c.b*shade);
      data.uv.push((col+(s===-1?.003:.997))*.25,(atlasRow+.002+t*.996)*.5);
    }
    if(n){
      const i=start+(n-1)*2;
      data.i.push(i,i+1,i+2,i+1,i+3,i+2);
    }
  }
}
function paperbark(seed,leaves,level=0) {
  const a=new Art(),rnd=sequence(seed),index=Math.round((seed-69)/53)%paperbarkForms.length;
  a.hasBarkAtlas=leaves;
  const form=paperbarkForms[index],wind=rnd()*TAU,phase=rnd()*TAU;
  const h=form.h*(.94+.14*rnd()),sway=form.lean;
  const trunk=t=>V(Math.cos(wind)*sway*t*t+Math.sin(wind)*.38*Math.sin(t*5.1)*t,h*t,
                    Math.sin(wind)*sway*t*t-Math.cos(wind)*.38*Math.sin(t*5.1)*t);
  const forward=(p,ang,len,rise)=>p.clone().add(V(Math.cos(ang)*len,rise,Math.sin(ang)*len*form.stretch));
  const foot=trunk(0);foot.y=-.30;
  barkLimb(a,[foot,trunk(.056),trunk(.24),trunk(.43),trunk(.66),trunk(.81)],
    [.34,.257,.216,.176,.121,.063],level===0?9:level===1?6:5,seed,true);
  a.solid(0,0,0,0,.245);
  if(level===0){
    const roots=sequence(seed+42);
    for(let j=0;j<4;j++){
      const t=phase+j*TAU/4+roots()*.56,dx=Math.cos(t),dz=Math.sin(t),reachRoot=.38+.18*roots();
      barkLimb(a,[V(dx*reachRoot,-.08,dz*reachRoot),V(dx*.26,.12,dz*.26),trunk(.07)],
        [.06,.092,.11],5,seed+17+j,true);
    }
    // The long pale strips curl away from the darker layers beneath the bark.
    const grain=sequence(seed+203),colors=[0xc4b392,0xd9cab0,0x9c8f7f,0xcdbfa1,0xd1c5ad];
    for(let k=0;k<20;k++){
      const u=.027+grain()*.38,ang=grain()*TAU,ht=(.29+.74*grain())/h,ww=.014+.025*grain();
      const dx=Math.cos(ang),dz=Math.sin(ang),sx=-dz,sz=dx;
      const at=(v,s,curl)=>{
        const t=u+v*ht,r=.257-.18*t+curl,mid=trunk(t);
        return [mid.x+dx*r+sx*ww*s,mid.y,mid.z+dz*r+sz*ww*s];
      };
      a.face([at(0,-1,.009),at(.09,1,.012),at(.78,.70,.037),at(1,-.15,.020),at(.54,-.72,.014)],colors[k%5],leaves?'leaf':'stone',
        [[.72,.20],[.73,.20],[.735,.49],[.729,.53],[.725,.44]]);
    }
  }
  const tints=[0xf1ece2,0xc4cebe,0xe0dfbb,0xd7ded3,0xd5d2b1,0xe4d7ba];
  for(let j=0;j<form.arms;j++){
    const b=sequence(seed*317+j*5743), frac=j/(form.arms-1);
    const from=form.split+.56*frac+(b()-.5)*.045;
    const root=trunk(from),ang=phase+2.39996*j+(b()-.5)*.72;
    const radius=(2.15+1.29*b())*form.w*(1-.48*frac);
    const top=h*(.62+.24*frac+.17*b());
    const end=forward(trunk(top/h),ang,radius*.90,0);
    const mid=forward(root,ang-.15,radius*.46,(top-root.y)*(.30+b()*.11));
    const joint=mid.clone().lerp(end,.59).add(V(Math.sin(ang)*.29,.19,-Math.cos(ang)*.29));
    const mainRad=.107+.068*(1-frac),sides=level===0?7:level===1?5:4;
    barkLimb(a,level===2?[root,mid,end]:[root,mid,joint,end],
      level===2?[mainRad,mainRad*.63,.035]:[mainRad,mainRad*.66,mainRad*.41,.033],sides,seed+j,true);
    if(level<2 && j%2==0) {
      const snag=forward(mid,ang-.92,.50,.37);
      barkLimb(a,[mid,snag,forward(snag,ang-.81,.29,.51)],[.047,.029,.014],4,seed+j+3);
    }
    const reach=(.85+.33*b())*form.w;
    if(level===0&&j%3===1){
      const high=forward(joint,ang+.86,.81,.74);
      barkLimb(a,[joint,high],[.043,.016],5,seed+j+18);
      leafBough(a,high,ang+.74,.96,.55,.38,-.27,j%2,tints[(j+1)%6],level,leaves);
    }
    for(let k=0;k<3;k++){
      const f=sequence(seed*731+j*901+k*27);
      const heading=ang+(k-1)*(.93+.36*f()), sprout=k===0?joint.clone().lerp(end,.35):end;
      const reachK=reach*(.81+.54*f()), rise=.29+.65*f()+(k===1?.24:0);
      const elbow=forward(sprout,heading+.13,reachK*.65,rise*.45),tip=forward(sprout,heading,reachK,rise);
      const tint=tints[Math.floor(f()*tints.length)],radiusL=(1.13+.41*f())*form.w;
      if(level<2){
        barkLimb(a,[sprout,elbow,tip],[.047,.030,.012],level===0?5:4,seed+j+k+4);
        const sprays=level===0?4:2;
        for(let l=0;l<sprays;l++){
          const fan=sequence(seed+j*211+k*47+l*1301);
          const ray=heading+(l*.90-.90)+(fan()-.5)*.56;
          const start=elbow.clone().lerp(tip,l===1?.66:.11+.42*fan());
          const len=radiusL*(.91+.35*fan()),spread=radiusL*(.57+.16*fan());
          const vertical=l===2?-.58:.31+.87*fan();
          leafBough(a,start,ray,len,spread,vertical,(fan()-.5)*.97,
            level===1?2+(j%2):((j+k+l)%11===0?3:(k+l)%3),tint,level,leaves);
        }
      }else{
        const start=sprout.clone().lerp(tip,.16);
        leafBough(a,start,heading,radiusL*1.72,radiusL*.92,.92+(k%2)*.31,(k-1)*.31,
          2+j%2,tint,level,leaves);
        if(k===1)leafBough(a,start,heading+1.60,radiusL*1.36,radiusL*.82,.66,-.22,3,tint,level,leaves);
      }
    }
  }
  return a;
}

function valleyBrush(seed,leaves,level=0) {
  const a=new Art(),rand=sequence(seed),heading=rand()*TAU,tint=[0xc2cba3,0xc4c18a,0xd1cc9a,0xa9bda1];
  a.hasBarkAtlas=leaves;
  for(let k=0;k<7;k++){
    const f=sequence(seed+k*67),angle=heading+TAU*k/7+(f()-.5)*.67;
    const dx=Math.cos(angle),dz=Math.sin(angle),reach=.38+.48*f();
    const height=.39+.55*f()+(k===0?.31:0);
    const root=V(dx*.19,-.04,dz*.14),mid=V(dx*reach*.44,height*.49,dz*reach*.37);
    const end=V(dx*reach,height,dz*reach*.83);
    if(level<2)barkLimb(a,[root,mid,end],[.038,.024,.01],4,seed+k);
    const count=level===0?4:level===1?3:2;
    for(let j=0;j<count;j++){
      const a1=angle+(j-1)*1.02,start=mid.clone().lerp(end,.28+(j%2)*.27);
      const l=(level===2?.64:.47)+f()*.27,w=(level===2?.39:.28)+f()*.14;
      leafBough(a,start,a1,l,w,.13+f()*.43,(f()-.5)*.78,level===0?(k+j)%4:2+(k+j)%2,
        tint[(k+j)%tint.length],level,leaves);
    }
  }
  return a;
}

function grassPatch(seed,level=0) {
  const a=new Art();if(level===2)return a;
  const rnd=sequence(seed),greens=[0x878751,0x958d55,0x8c905f,0xac9b65,0x9b945e],straw=[0xc1ab76,0xb8a16f,0xc4b47c,0xa89a67];
  for(let tuft=0;tuft<6;tuft++){
    const cx=(rnd()-.5)*3.6,cz=(rnd()-.5)*2.23,h0=.29+rnd()*.46;
    const spin=rnd()*TAU,fanX=Math.cos(spin)*.15,fanZ=Math.sin(spin)*.15;
    for(let j=0;j<(level?7:12);j++){
      const r=sequence(seed+tuft*617+j*119),ang=spin+TAU*j/11+(r()-.5)*1.0;
      const dx=Math.cos(ang),dz=Math.sin(ang),sx=-dz,sz=dx, h=h0*(.60+.67*r()), reach=.18+.47*r(),w=.027+r()*.027;
      const x=cx+dx*.049,z=cz+dz*.049,base=[x,-.085,z];
      const mid=[x+dx*reach*.40+fanX*.22,h*.78,z+dz*reach*.40+fanZ*.22];
      const tip=[x+dx*reach+fanX,h*(.83+.27*r()),z+dz*reach+fanZ];
      const green=greens[Math.floor(r()*greens.length)],dry=straw[Math.floor(r()*straw.length)];
      if(level===1){
        a.face([[x-sx*w*1.35,-.06,z-sz*w*1.35],[x+sx*w*1.35,-.06,z+sz*w*1.35],tip],green);continue;
      }
      a.face([[x-sx*w,-.07,z-sz*w],[x+sx*w,-.07,z+sz*w],[mid[0]+sx*w*.58,mid[1],mid[2]+sz*w*.58],[mid[0]-sx*w*.58,mid[1],mid[2]-sz*w*.58]],green);
      a.face([[mid[0]-sx*w*.58,mid[1],mid[2]-sz*w*.58],[mid[0]+sx*w*.58,mid[1],mid[2]+sz*w*.58],tip],dry);
      if(j<2 && h0>.51){
        const ht=h*(1.19+.34*r()),top=[cx+dx*.18+fanX,ht,cz+dz*.18+fanZ];
        a.face([[base[0]-.011,-.05,base[2]],[base[0]+.011,-.05,base[2]],top],green);
        for(let k=0;k<5;k++){
          const f=.65+k*.065,side=k%2?1:-1,len=.09-.011*k;
          const qx=cx+(top[0]-cx)*f,qz=cz+(top[2]-cz)*f;
          a.face([[qx,ht*f,qz],[qx+sx*side*len+dx*.026,ht*(f+.10),qz+sz*side*len+dz*.026],
            [qx+sx*side*len*.46-dx*.014,ht*(f+.071),qz+sz*side*len*.46-dz*.014]],dry);
        }
      }
    }
  }
  return a;
}

function windmill() {
  const a=new Art(), wood=0x8f8270, metal=0xa2a599;
  const foot=[[1.19,0,1.19],[-1.19,0,1.19],[-1.19,0,-1.19],[1.19,0,-1.19]];
  for(let i=0;i<4;i++){
    const f=foot[i], g=foot[(i+1)%4];
    a.solid(f[0],f[2],f[0],f[2],.13);
    a.beam(f,[f[0]*.25,6.9,f[2]*.25],.108,.108,wood,'box','roof');
    for(let j=0;j<3;j++){
      const l=1-j*.22,u=1-(j+1)*.22,h=2.15*j;
      a.beam([f[0]*l,h+.18,f[2]*l],[g[0]*u,h+2.31,g[2]*u],.047,.047,metal,'box','roof');
      a.beam([g[0]*l,h+.18,g[2]*l],[f[0]*u,h+2.31,f[2]*u],.047,.047,metal,'box','roof');
    }
  }
  a.box(0,6.92,0,.79,.30,.69,0x878b80,'roof');
  const y=7.04,z=.56;
  for(let i=0;i<14;i++){
    const p=i*TAU/14, q=p+.27;
    a.beam([0,y,z],[1.65*Math.cos(p),y+1.65*Math.sin(p),z],.033,.033,metal,'pipe','roof');
    a.face([[.75*Math.cos(p),y+.75*Math.sin(p),z],[1.7*Math.cos(p),y+1.7*Math.sin(p),z+.07],
      [1.68*Math.cos(q),y+1.68*Math.sin(q),z-.14],[.77*Math.cos(q),y+.77*Math.sin(q),z-.11]],i%3?0xb0afa2:0x9d9e92,'roof');
  }
  a.beam([0,y,-.15],[.12,y+.35,-2.81],.073,.073,metal,'pipe','roof');
  a.face([[.12,y+.35,-2.75],[.12,y+.25,-3.45],[.12,y+1.02,-3.45],[.12,y+.89,-2.89]],0x9e9e8a,'roof');
  return a;
}

function sailingRack() {
  const a=new Art();
  a.solid(-1.62,0,1.62,0,.65);
  for(const x of [-1.62,1.62]){
    for(const z of [-.77,.77])a.beam([x,.07,z],[x,1.51,z*.57],.085,.085,0xb8b9a6,'pipe','roof');
    for(const y of [.45,1.07])a.beam([x,y,-.87],[x,y,.87],.082,.082,0x798f88,'pipe','roof');
  }
  for(const [y,z,col] of [[.52,-.40,0xe4c173],[.51,.4,0xbc6757],[1.16,.03,0xebdab6]]){
    const pr=[];
    for(let i=0;i<=12;i++){
      const t=i/12,x=(t-.5)*5.5,hw=.265*Math.pow(Math.sin(t*Math.PI),.68),cy=y+.17*Math.pow(2*t-1,4);
      pr.push([x,cy,z-hw],[x,cy,z+hw]);
    }
    for(let i=0;i<12;i++) {
      const n=i*2, top=.08*Math.sin(Math.PI*(i+.5)/12);
      a.face([pr[n+1],pr[n],pr[n+2],pr[n+3]],col);
      if(i>0&&i<11)a.beam([pr[n][0],pr[n][1]+top,z],[pr[n+2][0],pr[n+2][1]+top,z],.04,.05,0x778d82,'pipe');
    }
  }
  // Two rigged boards drying upright, translucent panels divided by real battens.
  for(const [dx,scale,col] of [[-2.68,1,0xd19052],[-3.22,.82,0x88a6a1]]){
    const at=(u,v)=>[dx+u*scale,.1+v*scale,-1.1+.10*u];
    const outline=[[0,0],[.67,4.42],[2.12,.87],[1.35,.21]];
    a.face(outline.map(p=>at(...p)),col);
    a.face([at(.34,.99),at(.63,3.18),at(1.51,1.23),at(1.27,.96)],0x9da9a0,'glass');
    for(const [p,q] of [[[0,0],[.67,4.42]],[[.67,4.42],[2.12,.87]],[[.32,1.24],[1.92,1.23]],[[.46,2.23],[1.46,2.1]]])
      a.beam(at(...p),at(...q),.053,.053,0x495a54,'pipe','roof');
  }
  return a;
}

function farmGate() {
  const a=new Art(), timber=0x9d8665, steel=0x929d90,w=5.6;
  a.solid(-w*.5,0,w*.5,0,.11);
  for(const x of [-w*.5,w*.5]){
    a.part('post',[x,.84,0],[.23,1.81,.23],timber);
    a.part('taper',[x,1.8,0],[.23,.15,.23],0xb29a74);
  }
  for(const h of [.27,.59,.9,1.23])a.beam([-w*.5+.17,h,0],[w*.5-.17,h,0],.066,.066,steel,'pipe','roof');
  for(const x of [-w*.5+.18,0,w*.5-.18])a.beam([x,.24,0],[x,1.27,0],.058,.058,steel,'pipe','roof');
  a.beam([-w*.5+.18,.24,0],[0,1.24,0],.057,.057,steel,'pipe','roof');
  a.beam([0,1.24,0],[w*.5-.18,.24,0],.057,.057,steel,'pipe','roof');
  return a;
}


function bayDinghy(color,cruiser=false) {
  const a=new Art(), hull=0xece6cb, trim=0x9e7e5b, dark=0x385854;
  const stations=[[-2.4,.35,.17],[-1.96,.72,.40],[-1.1,.85,.48],[.2,.85,.54],[1.15,.61,.58],[1.87,.30,.63],[2.37,.025,.83]];
  for(let i=0;i<stations.length-1;i++){
    const [z,w,y]=stations[i],[nz,nw,ny]=stations[i+1];
    for(const side of [-1,1]){
      a.face([[side*w,y,z],[side*nw,ny,nz],[side*nw*.77,-.04,nz],[side*w*.77,-.04,z]],hull);
      a.face([[side*w,y-.008,z],[side*nw,ny-.008,nz],[side*nw*.76,ny-.008,nz],[side*w*.76,y-.008,z]],trim);
      a.beam([side*w,y,z],[side*nw,ny,nz],.057,.057,dark,'pipe','roof');
    }
    a.face([[-w*.78,.055,z],[w*.78,.055,z],[nw*.78,.055,nz],[-nw*.78,.055,nz]],0xd2c7a8);
  }
  a.face([[-.35,.17,-2.4],[.35,.17,-2.4],[.27,-.04,-2.4],[-.27,-.04,-2.4]],hull);
  for(const side of [-1,1]){
    for(let i=0;i<stations.length-1;i++){
      const [z,w,y]=stations[i],[next,nw,ny]=stations[i+1];
      const low=h=>h*.54+.02;
      a.face([[side*(w*.889+.003),low(y),z],[side*(nw*.889+.003),low(ny),next],
        [side*(nw*.914+.003),ny*.66+.032,next],[side*(w*.914+.003),y*.66+.032,z]],cruiser?0x3e6d78:0xb27643);
    }
  }
  if(cruiser){
    a.box(0,.31,.12,1.45,.48,1.8,0xe8e5cf);
    for(const side of [-1,1]){
      a.face([[side*.70,.54,-.84],[side*.70,.54,1.09],[side*.54,.97,.64],[side*.55,.98,-.61]],0xe8e2c7);
      a.face([[side*.674,.61,-.55],[side*.664,.65,.06],[side*.579,.89,.04],[side*.58,.89,-.49]],0x4d7074);
      a.face([[side*.667,.63,.16],[side*.67,.62,.80],[side*.581,.86,.54],[side*.57,.90,.17]],0x638388);
    }
    a.box(0,.94,.05,1.13,.09,1.32,0xd4cfb5);
    a.box(0,1.005,-.18,.52,.08,.47,0x758e8b);
    a.box(0,.61,1.56,.37,.06,.48,0xb6a88a);
  }else{
    a.box(0,.35,-1.74,1.0,.13,.34,0xc19e6f);
    a.beam([0,.37,-2.29],[.18,.59,-1.42],.06,.06,0x986c48,'pipe');
  }
  a.box(0,.45,-.62,1.40,.085,.30,0xa28054);
  a.box(0,.47,.72,1.20,.084,.28,0xa28054);
  a.beam([0,.07,.36],[0,5.55,.36],.083,.083,0xd0c6aa,'post','roof');
  a.beam([0,.88,.36],[.07,1.0,-1.96],.067,.067,0xcfbc97,'post','roof');
  const bands=[0,.14,.24,.48,.59,.77,1];
  const tones=cruiser?[color,0xd4dccb,color,0x739fa5,0xe2ddc6,0x6e9797]:
    [0xcd8348,0xefdfb8,color,0xdc9950,0xf4e7c9,color];
  const main=(v,u)=>[.07+.32*Math.sin(u*Math.PI)*Math.pow(Math.max(0,1-v),.63)+.065*Math.sin(v*Math.PI)*u,
    .99+v*4.46+.12*u*(1-v),.34-u*(1-v)*(2.30+(cruiser?.16:0))-.13*u*Math.sin(Math.PI*v)];
  for(let i=0;i<bands.length-1;i++){
    for(let j=0;j<3;j++){
      const v=bands[i],u=j/3,u1=(j+1)/3,h=bands[i+1];
      if(i===bands.length-2)a.face([main(v,u),main(v,u1),main(1,0)],tones[i]);
      else a.face([main(v,u),main(v,u1),main(h,u1),main(h,u)],tones[i]);
      if(i)a.beam(main(v,u),main(v,u1),.016,.016,0xc5bea5,'pipe','roof');
    }
  }
  const jib=(v,u)=>[-.04-.24*Math.sin(u*Math.PI)*Math.sqrt(1-v),.90+3.44*v+.26*u*(1-v),
    .39+(1-v)*(1.71-u*(cruiser?1.85:1.48))];
  for(let row=0;row<4;row++)for(let j=0;j<3;j++){
    const v=row/4,h=(row+1)/4,u=j/3,u1=(j+1)/3;
    const c=cruiser&&row===1?0xa9bdb5:0xe8dec2;
    if(row===3)a.face([jib(v,u),jib(v,u1),jib(1,0)],c);
    else a.face([jib(v,u),jib(v,u1),jib(h,u1),jib(h,u)],c);
  }
  a.face([[0,5.55,.36],[.05,5.42,-.24],[.09,5.32,.34]],cruiser?0xecb665:0x749e96);
  for(const side of [-1,1])a.beam([side*.73,.50,-.43],[0,4.91,.36],.010,.010,dark,'pipe');
  a.beam([0,4.99,.36],[0,.70,2.24],.014,.014,dark,'pipe');
  return a;
}

function quayside(l) {
  const sh=l.track.shorelineX;if(!sh)return;
  let last=null;
  for(let z=-324;z<=83;z+=3.65){
    const x=sh(z)-1.15,y=l.track.groundAt(x,z)+.16;
    if(!l.fitsRoad(x,z,.3)||!l.free({x,z},.35)){last=null;continue;}
    if(Math.floor((z+360)/47)%5===2){last=null;continue;}
    l.fragments.solid(last?.x??x,last?.z??z,x,z,.062);
    l.fragments.beam([x,y-.12,z],[x,y+.85,z],.072,.072,0x8f9a93,'post','roof');
    if(last){
      for(const h of [.36,.79])l.fragments.beam([last.x,last.y+h,last.z],[x,y+h,z],h>.6?.065:.044,h>.6?.065:.044,0xb0b7a6,'pipe','roof');
    }
    last={x,y,z};
  }
  for(let z=-303;z<=60;z+=32){
    const x=sh(z)-6.9,y=l.track.groundAt(x,z)+.15;
    if(!l.fitsRoad(x,z,1.35)||!l.free({x,z},1.1))continue;
    const yaw=Math.atan2(1,-(sh(z+1)-sh(z-1))*.5);
    l.natural.benches.push({x,y,z,yaw,scale:.88});
    if(Math.round(z)%4!==1)l.natural.lamps.push({x:x-1.3,y,z:z+1.0,yaw:yaw-Math.PI/2,scale:.90});
  }
  for(const z of [-228,-97,13]) {
    const x=sh(z)-2.26,y=l.track.groundAt(x,z)+.14;
    if(!l.fitsRoad(x,z,.65)||!l.free({x,z},.50))continue;
    l.fragments.solid(x,z,x,z,.13);
    l.fragments.box(x,y+.86,z,.13,1.75,.15,0x9da695,'roof');
    l.fragments.box(x,y+1.33,z,.11,.94,.94,0xdcd4ba);
    l.fragments.part('ring',[x-.09,y+1.31,z],[.83,.83,.83],0xdf7147,'stone',[0,Math.PI/2,0]);
  }
  // Two sailing silhouettes at the exact offshore coordinates of the Windows venue.
  for(const [x,z,height,color,title,yaw] of [[74,-79,6.2,0xe68142,'Voile orange',-.66],[127,-153,8.6,0x45889c,'Voile bleue',.52]]){
    if(l.track.isWater(x,z))l.add(title,()=>bayDinghy(color,height>7),{x,y:l.track.waterLevel,z},yaw,height/5.55);
  }
}

class Layout {
  constructor(group,track,rural) {
    this.group=group; this.track=track; this.rural=rural;
    this.random=sequence(rural?988372:988021);
    this.occupied=[]; this.nodes=new Map(); this.templates=new Map();
    this.obstacles=[]; this.localSolids=new Map();
    this.natural={palms:[],pines:[],broadleaf:[],scrub:[],villas:[],boulders:[],lamps:[],bollards:[],boats:[],benches:[]};
    this.fragments=new Art();
    this.signs=signAtlas(); this.sprigs=rural?sprigAtlas():null;
    const base={vertexColors:true,side:THREE.DoubleSide};
    this.breeze={value:0};
    this.mats={
      grass:new THREE.MeshStandardMaterial({...base,roughness:.96}),
      stone:new THREE.MeshStandardMaterial({...base,roughness:.86,metalness:.02}),
      roof:new THREE.MeshStandardMaterial({...base,roughness:.69,metalness:.29}),
      glass:new THREE.MeshStandardMaterial({...base,roughness:.31,metalness:.50}),
      sign:new THREE.MeshStandardMaterial({...base,roughness:.74,map:this.signs,color:this.signs?0xffffff:0x728780}),
      leaf:new THREE.MeshStandardMaterial({...base,roughness:.91,map:this.sprigs,alphaTest:.30}),
    };
    this.mats.grass.onBeforeCompile=shader=>{
      shader.uniforms.uValleyBreeze=this.breeze;
      shader.vertexShader='uniform float uValleyBreeze;\n'+shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 origin=instanceMatrix[3].xz+modelMatrix[3].xz;
          float phase=dot(origin,vec2(.046,.032))+position.x*.73;
          float tip=clamp(position.y,0.,1.2);
          transformed.x+=.075*tip*tip*(sin(phase+uValleyBreeze*.91)+.31*sin(phase*1.28+uValleyBreeze*1.63));
          transformed.z+=.042*tip*tip*sin(phase*.82+uValleyBreeze*.84);
        #endif`);
    };
    this.mats.grass.customProgramCacheKey=()=>'tomo-grass-breeze';
  }
  at(f) { return this.track.sample(this.track.start + f*this.track.distance); }
  point(row,side,offset) {
    const x=row.x+row.nx*side*offset,z=row.z+row.nz*side*offset;
    return {x,z,y:this.track.groundAt(x,z),yaw:Math.atan2(-side*row.nx,-side*row.nz)};
  }
  fitsRoad(x,z,r=0) {
    const near=this.track.project(x,z);
    return (near.x-x)**2 + (near.z-z)**2 > (near.width+r+.83)**2;
  }
  land(x,z) { return !this.track.isWater?.(x,z); }
  free(p,r) { return !this.occupied.some(q=>(p.x-q.x)**2+(p.z-q.z)**2 < (q.r+r)**2); }
  rectangular(p,w,d,yaw) {
    const sn=Math.sin(yaw),cs=Math.cos(yaw);
    // Test corners, edges and centre, including the far edge of adjacent hairpins.
    for(const i of [-.5,0,.5])for(const j of [-.5,0,.5]){
      const x=p.x+cs*w*i+sn*d*j,z=p.z-sn*w*i+cs*d*j;
      if(!this.fitsRoad(x,z,.42)||!this.land(x,z))return false;
      if(Math.abs(this.track.groundAt(x,z)-p.y)>Math.max(1.12,d*.14))return false;
    }
    return true;
  }
  placeSolid(p,yaw,scale,ax,az,bx,bz,radius) {
    const c=Math.cos(yaw)*scale,s=Math.sin(yaw)*scale;
    this.obstacles.push({ax:p.x+c*ax+s*az,az:p.z-s*ax+c*az,
      bx:p.x+c*bx+s*bz,bz:p.z-s*bx+c*bz,radius:radius*scale});
  }
  add(key,builder,p,yaw=p.yaw,scale=1) {
    if(!this.templates.has(key)) {
      const lod=key==='Herbes sèches'||key==='Fourré de savane'||key.startsWith('Niaouli ');
      const models=Array.from({length:lod?3:1},(_,i)=>builder(i));
      this.templates.set(key,models.map(model=>model.finish()));
      this.localSolids.set(key,models[0].solids);
    }
    for(const q of this.localSolids.get(key)){
      this.placeSolid(p,yaw,scale,q.ax,q.az,q.bx,q.bz,q.radius);
    }
    let list=this.nodes.get(key);if(!list){list=[];this.nodes.set(key,list);}
    const placed={x:p.x,y:p.y,z:p.z,yaw,scale};
    if(key==='Herbes sèches'){
      const ground=this.track.groundAt;
      const norm=V(ground(p.x-.45,p.z)-ground(p.x+.45,p.z),.90,ground(p.x,p.z-.45)-ground(p.x,p.z+.45)).normalize();
      placed.rotation=new THREE.Quaternion().setFromUnitVectors(UP,norm).multiply(new THREE.Quaternion().setFromAxisAngle(UP,yaw));
    }
    list.push(placed);return true;
  }
  building(key,builder,f,side,offset,w,d,scale=1,angle=0) {
    const r=this.at(f),p=this.point(r,side,offset),yaw=p.yaw+angle;
    w*=scale;d*=scale;
    const radius=Math.min(Math.hypot(w,d)*.47,Math.max(w,d)*.54);
    if(!this.free(p,radius+.8)||!this.rectangular(p,w,d,yaw))return false;
    this.occupied.push({...p,r:radius});return this.add(key,builder,p,yaw,scale);
  }
  prop(key,builder,row,side,offset,scale,radius,angle=0,reserve=false) {
    const p=this.point(row,side,offset),r=radius*scale;
    if(!this.fitsRoad(p.x,p.z,r)||!this.free(p,r)||!this.land(p.x,p.z))return false;
    if(reserve)this.occupied.push({...p,r});
    return this.add(key,builder,p,p.yaw+angle,scale);
  }
  nature(type,row,side,offset,scale,radius,yaw=this.random()*TAU) {
    const p=this.point(row,side,offset),r=radius*scale;
    if(!this.fitsRoad(p.x,p.z,r)||!this.free(p,r)||!this.land(p.x,p.z))return false;
    this.natural[type].push({x:p.x,y:p.y,z:p.z,yaw,scale});return true;
  }
  finalize() {
    const own=new THREE.Group(); own.name=this.rural?'Brousse de Tomo':'Promenade Pierre-Vernier';
    this.group.add(own);
    const comp=new THREE.Object3D(),tint=new THREE.Color(),geometries=[],details=[];
    for(const [key,items] of this.nodes){
      const levels=this.templates.get(key), binned=new Map(), lod=levels.length>1, cell=key==='Herbes sèches'?49:69;
      for(const p of items){
        const b=lod?Math.floor(p.x/cell)+','+Math.floor(p.z/cell):'one';
        if(!binned.has(b))binned.set(b,[]);binned.get(b).push(p);
      }
      for(const layers of levels) for(const [,g] of layers) geometries.push(g);
      for(const bucket of binned.values()){
        const anchor=V(0,0,0);
        let controller=null;
        if(lod){
          for(const p of bucket)anchor.add(V(p.x,p.y,p.z));
          anchor.divideScalar(bucket.length);
          controller=new THREE.LOD();controller.name=key+' distance';controller.position.copy(anchor);own.add(controller);
          details.push([controller,key==='Herbes sèches'?[0,35,89]:key==='Fourré de savane'?[0,32,86]:[0,67,145]]);
        }
        levels.forEach((layers,level)=>{
          const node=lod?new THREE.Group():own;
          if(lod)controller.addLevel(node,level*65,.08);
          for(const [layer,g] of layers){
            const grass=key==='Herbes sèches';
            const mesh=new THREE.InstancedMesh(g,grass?this.mats.grass:this.mats[layer],bucket.length);
            mesh.name=key+'_'+layer;mesh.castShadow=key!=='Herbes sèches'&&layer!=='glass'&&level!==2;
            mesh.receiveShadow=true;
            bucket.forEach((p,i)=>{
              comp.position.set(p.x-anchor.x,p.y-anchor.y,p.z-anchor.z);
              if(p.rotation)comp.quaternion.copy(p.rotation);else comp.rotation.set(0,p.yaw,0);
              comp.scale.setScalar(p.scale);comp.updateMatrix();
              if(grass||key.startsWith('Niaouli ')){
                const t=.5+.5*Math.sin(p.x*1.28+p.z*.72);
                if(grass)tint.setRGB(.82+t*.16,.82+t*.09,.77+t*.11);
                else tint.setRGB(.92+.07*t,.94+.045*t,.87+.09*(1-t));
                mesh.setColorAt(i,tint);
              }
              mesh.setMatrixAt(i,comp.matrix);
            });
            mesh.computeBoundingSphere();node.add(mesh);
          }
        });
      }
    }
    for(const [layer,g] of this.fragments.finish()){
      const mesh=new THREE.Mesh(g,this.mats[layer]);mesh.receiveShadow=true;mesh.castShadow=true;
      geometries.push(g);own.add(mesh);
    }
    this.obstacles.push(...this.fragments.solids);
    const radii={palms:.29,pines:.235,broadleaf:.245,lamps:.14,bollards:.12};
    for(const [kind,items] of Object.entries(this.natural))for(const p of items){
      if(radii[kind])this.placeSolid(p,p.yaw,p.scale,0,0,0,0,radii[kind]);
      else if(kind==='benches')this.placeSolid(p,p.yaw,p.scale,-.71,-.04,.71,-.04,.25);
      else if(kind==='boulders')this.placeSolid(p,p.yaw,p.scale,-.21,0,.21,0,.73);
      else if(kind==='villas'){
        this.placeSolid(p,p.yaw,p.scale,-3.9,-2.82,3.9,-2.82,.09);
        this.placeSolid(p,p.yaw,p.scale,-3.9,2.82,3.9,2.82,.09);
        this.placeSolid(p,p.yaw,p.scale,-3.9,-2.82,-3.9,2.82,.09);
        this.placeSolid(p,p.yaw,p.scale,3.9,-2.82,3.9,2.82,.09);
      }
    }
    const foliage=createScenery(own,this.natural);foliage.group.name=this.rural?'Végétation de la vallée':'Flore et mobilier du littoral';
    foliage.group.traverse(o=>{ if(o.isLOD)details.push([o,o.name.startsWith('scrub')?[0,39,94]:[0,72,170]]); });
    const materials=Object.values(this.mats), tex=[this.signs,this.sprigs];
    const mobile=typeof matchMedia==='function' && matchMedia('(pointer: coarse)').matches;
    let priorDetail=-1;const wind=this.breeze;
    function update(t,high=true) {
      wind.value=t;
      const factor=high?(mobile?.68:1):.51;
      if(priorDetail!==factor){
        for(const [lod,distances] of details)lod.levels.forEach((v,i)=>{v.distance=distances[i]*factor;});
        priorDetail=factor;
      }
      foliage.update(t);
    }
    update(0);
    return {group:own,obstacles:this.obstacles,update,dispose(){
      foliage.dispose();own.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
      geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());tex.forEach(t=>t?.dispose());
      own.removeFromParent();
    }};
  }
}

function nearestSite(layout,key,f,offset,w,d,builder,opts={}) {
  const first=opts.side||1;
  for(const drift of [0,-.014,.015,-.033,.037,.06,-.07])for(const side of [first,-first])for(const extra of [0,7,16]) {
    const t=(f+drift+1)%1;
    if(layout.building(key,builder,t,side,offset+extra,w,d,opts.scale||1,opts.angle||0))return {f:t,side,offset:offset+extra};
  }
  return null;
}

function paddock(l) {
  const name=l.rural?'Assistance de Tomo':'Assistance de Nouméa';
  const first=nearestSite(l,name,.025,15,7.3,5.8,()=>paddockTent(l.rural),{side:1});
  if(first) l.building(name,()=>paddockTent(l.rural),first.f+.012,first.side,first.offset+.4,7.3,5.8);
}

function roadsideFence(l,f0,f1,side,offset,coastal=false){
  const length=(f1-f0)*l.track.distance, steps=Math.ceil(length/(coastal?3.4:4.0));
  let prev=null;
  for(let j=0;j<=steps;j++){
    const row=l.at(f0+(f1-f0)*j/steps),p=l.point(row,side,row.width+offset);
    if(!l.fitsRoad(p.x,p.z,.26)||!l.free(p,.44)||!l.land(p.x,p.z)){prev=null;continue;}
    const h=coastal?.88:1.19;
    const hue=coastal?0x84918a:(j%4?0x908168:0xb29b76);
    l.fragments.beam([p.x,p.y-.11,p.z],[p.x,p.y+h,p.z],coastal?.10:.15,coastal?.10:.15,hue,coastal?'post':'taper',coastal?'roof':'stone');
    const linked=prev&&Math.hypot(p.x-prev.x,p.z-prev.z)<6.1&&Math.abs(p.y-prev.y)<1.2;
    l.fragments.solid(linked?prev.x:p.x,linked?prev.z:p.z,p.x,p.z,coastal?.066:.080);
    if(linked){
      for(const u of coastal?[.33,.76]:[.34,.68,1.04]){
        const dia=coastal?(u>.6?.056:.040):.022;
        l.fragments.beam([prev.x,prev.y+u,prev.z],[p.x,p.y+u,p.z],dia,dia,coastal?0x9baba0:0x8f9080,'pipe','roof');
      }
    }
    prev=p;
  }
}

function ruralPoles(l) {
  let previous=null;
  for(const t of [.065,.12,.175,.235,.30,.36]){
    const r=l.at(t),p=l.point(r,1,r.width+5.7),yaw=Math.atan2(r.tx,r.tz);
    if(!l.fitsRoad(p.x,p.z,.4)||!l.free(p,.6)||!l.land(p.x,p.z)){previous=null;continue;}
    l.fragments.solid(p.x,p.z,p.x,p.z,.12);
    const tip=[p.x+.04,p.y+7.3,p.z-.06],nx=Math.cos(yaw),nz=-Math.sin(yaw);
    l.fragments.beam([p.x,p.y-.20,p.z],tip,.22,.22,0x8e7762,'taper');
    l.fragments.beam([tip[0]-nx,tip[1]-.28,tip[2]-nz],[tip[0]+nx,tip[1]-.28,tip[2]+nz],.12,.12,0x9d8e70);
    const arms=[];
    for(const side of [-1,1]){
      const x=tip[0]+side*nx*.78,z=tip[2]+side*nz*.78,y=tip[1];
      l.fragments.part('post',[x,y-.10,z],[.14,.17,.14],0xc5c5af,'roof');
      l.fragments.part('post',[x,y-.05,z],[.16,.05,.16],0xb1b8a2,'roof');
      arms.push([x,y,z]);
    }
    if(previous){
      for(let i=0;i<2;i++){
        const a=previous[i],b=arms[i];
        let last=a;
        for(let k=1;k<=4;k++){
          const f=k/4, current=[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f-.73*4*f*(1-f),a[2]+(b[2]-a[2])*f];
          l.fragments.beam(last,current,.026,.026,0x646b5a,'pipe','roof');last=current;
        }
      }
    }
    previous=arms;
  }
}
function buildValley(l){
  const rand=l.random;
  paddock(l);
  const homestead=nearestSite(l,'Hangar de la vallée',.19,23,18.7,11.0,()=>ruralBarn(0));
  nearestSite(l,'Étable en tôle',.68,26,13.5,8.7,()=>ruralBarn(1),{side:-1,angle:.15});
  nearestSite(l,'Pompe éolienne',.53,23,4.1,5.5,windmill,{side:-1});
  if(homestead)nearestSite(l,'Citerne annelée',homestead.f+.023,homestead.offset+3,5,5,waterTank,{side:homestead.side});
  for(const f of [.265,.75,.935]) nearestSite(l,'Barrière de parc',f,13.7,6.2,1.05,farmGate,{side:1});
  for(const [a,b,side,offset] of [[.081,.195,1,4.0],[.21,.258,1,4.0],[.38,.46,-1,5.2],[.62,.74,1,4.3],[.76,.86,1,4.3]])
    roadsideFence(l,a,b,side,offset);
  ruralPoles(l);
  for(let s=1;s<l.track.distance;s+=5.5+rand()*4.5){
    const row=l.at(s/l.track.distance);
    for(const side of [-1,1]){
      const offset=row.width+2.2+rand()*7.7;
      if(rand()<.92)l.prop('Herbes sèches',level=>grassPatch(715,level),row,side,offset,.71+rand()*.76,1.45,rand()*TAU);
      if(rand()<.57)l.prop('Herbes sèches',level=>grassPatch(715,level),row,side,offset+7+rand()*27,.9+rand()*.94,1.5,rand()*TAU);
      if(rand()<.41)l.prop('Fourré de savane',level=>valleyBrush(543,!!l.sprigs,level),row,side,
        row.width+3+rand()*12,.48+rand()*.80,.7,rand()*TAU);
      if(rand()<.26)l.nature('boulders',row,side,row.width+5+rand()*26,.48+rand()*1.25,1.25);
      for(const distance of [13,35,67]){
        const d=row.width+distance+rand()*24, t=s/l.track.distance;
        const closeHouse=t<.13||t>.94;
        if(rand()<(closeHouse?.21:.42)){
          const index=Math.floor(rand()*paperbarkForms.length);
          l.prop('Niaouli '+index,level=>paperbark(69+index*53,!!l.sprigs,level),row,side,d,
            (distance>40?.84:.63)+rand()*.63,1.72,rand()*TAU,true);
        }
      }
      if(rand()<.10)l.nature('pines',row,side,row.width+27+rand()*54,.66+rand()*.43,1.22);
    }
  }
  // Short windrows follow the outside edge of the gravel. Deliberately leave
  // patches of open ground around the paddock, fence gates and tight bends.
  const verge=sequence(89014);
  for(let s=0;s<l.track.distance;s+=1.8+verge()*1.8){
    const row=l.at(s/l.track.distance);
    for(const side of [-1,1]){
      const wet=.33*Math.sin(s*.105+side*1.75)+.39*Math.sin(s*.042-side*.93);
      if(wet+verge()*.54<.31)continue;
      const scale=.30+verge()*.41,offset=row.width+2.23+verge()*1.46;
      l.prop('Herbes sèches',level=>grassPatch(715,level),row,side,offset,scale,1.35,
        .55*Math.sin(s*.011)+verge()*.81);
    }
  }
  for(const f of [.234,.697,.846]){
    const r=l.at(f);l.nature('villas',r,1,r.width+35,1,5,Math.atan2(-r.nx,-r.nz)); 
  }
}

function buildPromenade(l){
  const rand=l.random;
  paddock(l);
  const club=nearestSite(l,'Club de voile',.285,23,22,13,marinaClub,{side:-1});
  if(club)nearestSite(l,'Gréements',club.f+.024,16.7,9,5.5,sailingRack,{side:club.side,angle:.12});
  nearestSite(l,'Abri de la promenade',.732,18,10.6,10.6,shadePavilion,{side:-1,scale:.83});
  // Set-back waterfront buildings leave long openings between trees onto the bay.
  for(const [i,f] of [.10,.149,.186,.415,.452,.542,.582,.65,.823,.867,.925].entries()){
    const idx=[0,2,4,1,3,4,5,2,1,0,4][i];
    const dim=[[16,14],[19,15],[13.5,12],[20,15],[14.5,12],[14.5,12]][idx];
    l.building('Résidence du littoral '+idx,()=>waterfrontBuilding(idx),f,1,31+rand()*21,dim[0],dim[1],.82+rand()*.21,(rand()-.5)*.28);
  }
  for(const [a,b,side] of [[.09,.23,-1],[.33,.41,-1],[.64,.73,-1],[.79,.88,1]])roadsideFence(l,a,b,side,4.7,true);
  for(let s=4;s<l.track.distance;s+=8.0+rand()*3.2){
    const row=l.at(s/l.track.distance);
    for(const side of [-1,1]){
      const ft=s/l.track.distance;
      const airy=ft>.06&&ft<.36;
      if(rand()<(side<0?.48:airy?.10:.23))
        l.nature('palms',row,side,row.width+4.6+rand()*6,.72+rand()*.40,1.05);
      if(rand()<(side<0?.12:.29))
        l.nature('broadleaf',row,side,row.width+10+rand()*28,.60+rand()*.49,2.40);
      if(rand()<.19)l.nature('pines',row,side,row.width+18+rand()*36,.67+rand()*.60,1.70);
      if(rand()<.41)l.nature('scrub',row,side,row.width+3.9+rand()*11,.48+rand()*.75,.8);
    }
  }
  for(let s=16;s<l.track.distance;s+=34.5){
    const row=l.at(s/l.track.distance);
    l.nature('lamps',row,-1,row.width+3.27,.78,.44,Math.atan2(row.tx,row.tz));
    if(Math.floor(s/34)%4===1)l.nature('benches',row,-1,row.width+4.06,.93,1.05,Math.atan2(row.tx,row.tz)-Math.PI*.5);
    l.nature('bollards',row,1,row.width+1.13,.85,.12,Math.atan2(row.tx,row.tz));
  }
  // Only place boats on the actual water mask. Inland parts of the loop can be
  // close to the next bend, and must not receive waterline props by accident.
  quayside(l);
  if(l.track.isWater){
    const boats=[{x:74,z:-79},{x:127,z:-153}];
    for(let f=.108;f<1&&boats.length<7;f+=.125){
      const row=l.at(f);
      for(const side of [-1,1])for(const d of [37,69,107,153]){
        const p=l.point(row,side,d+rand()*22);
        if(!l.track.isWater(p.x,p.z)||!l.fitsRoad(p.x,p.z,8)||boats.some(b=>(b.x-p.x)**2+(b.z-p.z)**2<40**2))continue;
        boats.push(p);l.natural.boats.push({x:p.x,z:p.z,y:l.track.waterLevel??0,yaw:rand()*TAU,scale:.74+rand()*.57});break;
      }
    }
  }
}

export function addVenueScenery(group, track, venueId) {
  const rural=venueId==='tomo',layout=new Layout(group,track,rural);
  if(rural)buildValley(layout);else buildPromenade(layout);
  return layout.finalize();
}
