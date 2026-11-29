import * as THREE from 'three';

const V = (p) => new THREE.Vector3(...p);
const C = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;
const AXLES = [-1.55, 1.58];
const TIRE_RADIUS = .411;
const TRACK = .816;

function sample(curve, t) {
  if (t <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (t <= curve[i][0]) {
      const [a, x] = curve[i - 1], [b, y] = curve[i];
      return mix(x, y, (t - a) / (b - a));
    }
  }
  return curve[curve.length - 1][1];
}

// Static parts sharing a finish are baked into one indexed buffer.
function collector(light = false) {
  const buckets = new Map();
  const pos = new THREE.Vector3(), norm = new THREE.Vector3(), up = new THREE.Matrix3();
  return {
    light,
    add(g, m, matrix) {
      let out = buckets.get(m);
      if (!out) { out = {p: [], n: [], u: [], i: []}; buckets.set(m, out); }
      const p = g.getAttribute('position'), n = g.getAttribute('normal'), u = g.getAttribute('uv');
      const base = out.p.length / 3;
      if (matrix) up.getNormalMatrix(matrix);
      for (let i = 0; i < p.count; i++) {
        pos.fromBufferAttribute(p, i);
        norm.fromBufferAttribute(n, i);
        if (matrix) { pos.applyMatrix4(matrix); norm.applyNormalMatrix(up); }
        out.p.push(pos.x, pos.y, pos.z);
        out.n.push(norm.x, norm.y, norm.z);
        out.u.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
      }
      const index = g.getIndex();
      for (let i = 0, count = index ? index.count : p.count; i < count; i++)
        out.i.push(base + (index ? index.getX(i) : i));
      g.dispose();
    },
    bake() {
      const root = new THREE.Group();
      for (const [m, o] of buckets) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(o.u, 2));
        g.setIndex(o.i); g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, m);
        mesh.name = m.name;
        mesh.castShadow = !m.transparent && m.emissiveIntensity < 2;
        mesh.receiveShadow = true;
        if (m.transparent) mesh.renderOrder = m.name === 'Optical covers' ? 3 : m.name === 'Glass' ? 2 : 1;
        root.add(mesh);
      }
      return root;
    }
  };
}

function grid(rows, facing) {
  const ps = [], uv = [], ids = [];
  const h = rows.length, w = rows[0].length;
  const a = V(rows[0][0]), b = V(rows[0][1]).sub(a), c = V(rows[1][0]).sub(a);
  let forward = b.cross(c).dot(V(facing)) >= 0;
  // A sheet can start at a pointed corner. Use an interior triangle for winding.
  if (b.lengthSq() < 1e-12) {
    const y = Math.min(h - 2, Math.floor(h / 2)), x = Math.min(w - 2, Math.floor(w / 2));
    const q = V(rows[y][x]);
    forward = V(rows[y][x + 1]).sub(q).cross(V(rows[y + 1][x]).sub(q)).dot(V(facing)) >= 0;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      ps.push(...rows[y][x]); uv.push(x / (w - 1), 1 - y / (h - 1));
      if (x < w - 1 && y < h - 1) {
        const v = y * w + x;
        if (forward) ids.push(v, v + 1, v + w, v + 1, v + w + 1, v + w);
        else ids.push(v, v + w, v + 1, v + 1, v + w, v + w + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ids); g.computeVertexNormals();
  return g;
}

function polygon(points, face) {
  const n = V(face).normalize();
  const axis = Math.abs(n.y) < .88 ? V([0,1,0]) : V([1,0,0]);
  const right = axis.cross(n).normalize(), up = n.clone().cross(right);
  const projected = points.map(p => new THREE.Vector2(V(p).dot(right), V(p).dot(up)));
  const faces = THREE.ShapeUtils.triangulateShape(projected, []);
  const idx = [];
  for (const [a,b,c] of faces) {
    const p = V(points[a]);
    if (V(points[b]).sub(p).cross(V(points[c]).sub(p)).dot(n) >= 0) idx.push(a,b,c);
    else idx.push(a,c,b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(projected.flatMap(p => [p.x,p.y]),2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function transform(p, rot = [0,0,0], s = [1,1,1]) {
  return new THREE.Matrix4().compose(V(p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), V(s));
}

function bevelBox(w,h,d,r,light) {
  if (!r || (light && (Math.max(w,h,d)<.14 || Math.min(w,h,d)<.023))) return new THREE.BoxGeometry(w,h,d);
  r = Math.min(r, w * .475, h * .475, d * .475);
  const halves = [w/2,h/2,d/2];
  const steps = light || Math.max(w,h,d)<.38 ? 3 : 5;
  const g = new THREE.BoxGeometry(1,1,1,steps,steps,steps);
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const coord = [p.getX(i),p.getY(i),p.getZ(i)].map((a,k) => {
      const v = halves[k], ix = Math.round((a+.5)*steps);
      return steps===3 ? [-v,-v+r,v-r,v][ix] : [-v,-v+r*.42,-v+r,v-r,v-r*.42,v][ix];
    });
    const core = coord.map((a,k) => C(a,-halves[k]+r,halves[k]-r));
    const normal = V(coord).sub(V(core)).normalize();
    p.setXYZ(i, core[0]+normal.x*r, core[1]+normal.y*r, core[2]+normal.z*r);
    n.setXYZ(i,normal.x,normal.y,normal.z);
  }
  return g;
}

function box(f,m, center, dims, r=0,rot) { f.add(bevelBox(...dims,r,f.light),m,transform(center,rot)); }

function rod(f,m,a,b,r1,r2=r1,segments=8) {
  const va = V(a), vb = V(b), direction = vb.clone().sub(va);
  if (direction.lengthSq() < 1e-12) return;
  const g = new THREE.CylinderGeometry(r2,r1,direction.length(),f.light ? Math.max(5,Math.round(segments*.74)) : segments);
  f.add(g,m,new THREE.Matrix4().compose(va.add(vb).multiplyScalar(.5),
    new THREE.Quaternion().setFromUnitVectors(V([0,1,0]),direction.normalize()), V([1,1,1])));
}
function line(f,m,points,r,seg=6) {
  for (let i=1; i<points.length; i++) rod(f,m,points[i-1],points[i],r,r,seg);
}

function ellipsoid(f,m,p,s,rot,segments=20) {
  if(f.light)segments=Math.max(10,Math.round(segments*.74));
  f.add(new THREE.SphereGeometry(1,segments,Math.max(6,segments>>1)),m,transform(p,rot,s));
}
function panel(f,m,points,face) { f.add(polygon(points,face),m); }
function sheet(f,m,rows,face) { f.add(grid(rows,face),m); }
function latheX(f,m,section,segments=64) {
  if(f.light)segments=Math.max(30,Math.round(segments*.70));
  const p=section.map(([x,r])=>new THREE.Vector2(r,x));
  f.add(new THREE.LatheGeometry(p,segments),m,transform([0,0,0],[0,0,-Math.PI/2]));
}

function atlasTexture() {
  const c = document.createElement('canvas'); c.width=1024; c.height=512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.textAlign='center'; ctx.textBaseline='middle';
  const brand=(x,y,w,h,t,weight,color,italic=false)=>{
    ctx.save(); ctx.translate(x+w/2,y+h/2); if(italic)ctx.transform(1,0,-.16,1,0,0);
    ctx.font=weight+' '+Math.round(h*.91)+'px Arial, sans-serif';
    ctx.scale(Math.min(w/ctx.measureText(t).width,1.25),1);
    ctx.fillStyle=color;ctx.fillText(t,0,h*.04);ctx.restore();
  };
  brand(8,1,495,112,'ISUZU','900','#f2f5f3');
  brand(521,1,492,112,'D-MAX','900','#eef2ef',true);
  ctx.fillStyle='#151d20';ctx.fillRect(4,135,505,126);
  ctx.fillStyle='#e1e3d5';ctx.fillRect(9,140,495,116);
  ctx.strokeStyle='#566267';ctx.lineWidth=2;ctx.strokeRect(13,144,487,108);
  brand(40,155,436,86,'427 731 NC','700','#13222a');
  ctx.fillStyle='#39484a';ctx.beginPath();ctx.arc(25,198,3,0,Math.PI*2);ctx.arc(488,198,3,0,Math.PI*2);ctx.fill();
  brand(530,150,471,93,'4x4','900','#b8c1c0',true);
  brand(8,310,494,87,'ISUZU','900','#c8ccca');
  brand(518,293,487,71,'ALL TERRAIN','800','#626762');
  brand(518,379,487,65,'265/60 R18','700','#686d66');
  const t=new THREE.CanvasTexture(c);
  if ('colorSpace' in t) t.colorSpace=THREE.SRGBColorSpace;
  else if(THREE.sRGBEncoding)t.encoding=THREE.sRGBEncoding;
  t.anisotropy=4;
  return t;
}

function decal(f,mat,type,x,y,z,w,h,back=false) {
  if (!mat.map) return;
  const tiles={brand:[0,0,512,125],model:[512,0,512,125],plate:[0,131,513,135],four:[512,137,512,126],tail:[0,290,512,120]};
  const [tx,ty,tw,th]=tiles[type],g=new THREE.PlaneGeometry(w,h);
  const u=g.getAttribute('uv');
  for(let i=0;i<u.count;i++)u.setXY(i,(tx+u.getX(i)*tw)/1024,1-(ty+(1-u.getY(i))*th)/512);
  f.add(g,mat,transform([x,y,z],[0,back?Math.PI:0,0]));
}

// A repeatable light micrograin changes the clearcoat highlight, without coloring the body.
function coatGrain() {
  const size=64, values=new Uint8Array(size*size*4);
  let seed=17483;
  for(let i=0;i<values.length;i+=4){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const v=186+(seed>>>26); values.set([255,v,255,255],i);
  }
  const tex=new THREE.DataTexture(values,size,size);
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.repeat.set(9,8);
  tex.generateMipmaps=true;tex.minFilter=THREE.LinearMipmapLinearFilter;tex.magFilter=THREE.LinearFilter;
  tex.needsUpdate=true;return tex;
}

function finishes(light) {
  const std=(name,color,metalness,roughness,more={})=>{
    const m=new THREE.MeshStandardMaterial({color,metalness,roughness,...more});m.name=name;return m;
  };
  const paint=new THREE.MeshPhysicalMaterial({color:0xce5428,metalness:.60,roughness:.235,
    clearcoat:1,clearcoatRoughness:.155,clearcoatRoughnessMap:light?null:coatGrain(),ior:1.49,envMapIntensity:1.05}); paint.name='Sunstone paint';
  const glass=new THREE.MeshPhysicalMaterial({color:0x596e73,metalness:.19,roughness:.095,
    clearcoat:1,clearcoatRoughness:.075,ior:1.48,transparent:true,opacity:.58,depthWrite:false,envMapIntensity:.99});
  glass.name='Glass'; glass.side=THREE.DoubleSide;
  const cover=new THREE.MeshPhysicalMaterial({color:0x91a09f,metalness:.045,roughness:.08,
    clearcoat:.88,clearcoatRoughness:.075,ior:1.5,transparent:true,opacity:.105,depthWrite:false,envMapIntensity:.76});
  cover.name='Optical covers';
  const decalMat=std('Badges and plates',0xffffff,.16,.37,{map:atlasTexture(),transparent:true,alphaTest:.24,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
  return {
    paint,glass,cover,decal:decalMat,
    tireMark:light?null:std('Sidewall emboss',0xffffff,.025,.91,{map:decalMat.map,alphaTest:.32,polygonOffset:true,polygonOffsetFactor:-1}),
    trim:std('Anthracite cladding',0x25292b,.12,.53),
    gloss:std('Piano black trim',0x12191f,.37,.25),
    dark:std('Shadow / seals',0x111516,.025,.87),
    liner:std('Textured load liner',0x262b2b,.035,.77),
    satin:std('Satin gunmetal',0x727a7c,.71,.32),
    bright:std('Machined alloy',0xc8cecc,.86,.245),
    wheel:std('Graphite wheels',0x464c4d,.77,.29),
    rubber:std('Tire rubber',0x1c1f20,.025,.90),
    tread:std('Tire shoulder and sidewall',0x2b2e2e,.025,.83),
    interior:std('Cabin upholstery',0x373c3c,.035,.85),
    lamp:std('Headlamp projector',0xb8c9ce,.84,.19),
    led:std('Daytime signature',0xeef4f1,.16,.21,{emissive:0xeaf3ff,emissiveIntensity:1.55}),
    red:std('Smoked ruby lens',0x85131c,.30,.23,{emissive:0x921018,emissiveIntensity:.17}),
    stop:std('Light pipe',0xe02426,.19,.19,{emissive:0xf62521,emissiveIntensity:1.12}),
    reverse:std('Reverse lens',0xc0cccc,.43,.24,{emissive:0xe5f6ff,emissiveIntensity:.025}),
    amber:std('Amber marker',0xf69739,.27,.3,{emissive:0xc0500c,emissiveIntensity:.43}),
    brakeSteel:std('Brake disc',0x8b908c,.86,.38)
  };
}

const halfWidth = [[-2.56,.82],[-2.51,.88],[-2.36,.92],[-1.94,.926],[-1.46,.949],[-1.1,.932],[-.92,.91],[-.72,.916],[.2,.923],[1.05,.927],[1.55,.949],[2,.938],[2.35,.912],[2.51,.864],[2.57,.80]];
const beltLine = [[-2.56,1.19],[-2.48,1.227],[-1.88,1.244],[-1.04,1.249],[-.94,1.244],[-.78,1.246],[-.12,1.235],[.75,1.219],[1.13,1.203],[1.46,1.207],[1.90,1.185],[2.24,1.135],[2.53,1.11]];
const shoulder = [[0,-.043],[.065,-.006],[.16,.001],[.34,-.004],[.49,-.015],[.62,-.005],[.74,.005],[.815,.012],[.85,.009],[.935,-.005],[1,-.034]];
function bottomAt(z) {
  let y=sample([[-2.56,.57],[-2.35,.54],[-2,.47],[-.9,.475],[.95,.475],[2,.49],[2.53,.58]],z);
  for(const axle of AXLES) {
    const d=Math.abs(z-axle),r=.457;
    if(d<r) y=Math.max(y,TIRE_RADIUS+Math.sqrt(r*r-d*d));
  }
  return y;
}
function sideX(z,y) {
  const yt=sample(beltLine,z),k=C(1-(yt-y)/.72,0,1);
  const fender=Math.exp(-Math.pow((z-1.56)/.58,2))+Math.exp(-Math.pow((z+1.55)/.64,2));
  const door=THREE.MathUtils.smoothstep(z,-.86,-.47)*(1-THREE.MathUtils.smoothstep(z,.58,1.07));
  const fold=.691+.038*(z+.8);
  const sculpt=.007*Math.exp(-Math.pow((y-fold)/.034,2))-.013*Math.exp(-Math.pow((y-fold-.075)/.085,2));
  return sample(halfWidth,z)+sample(shoulder,k)+.018*fender*Math.exp(-Math.pow((y-.935)/.19,2))+door*sculpt;
}
const sp=(s,z,y,off=0)=>[s*(sideX(z,y)+off),y,z];
const frontWidth=[[.435,.765],[.472,.859],[.561,.909],[.667,.929],[.764,.923],[.86,.913],[.984,.905],[1.065,.892],[1.107,.856]];
const backWidth=[[.548,.82],[.63,.906],[.751,.929],[.916,.936],[1.044,.926],[1.179,.915],[1.224,.86]];
function bodyPoint(s,z,y) {
  const p=sp(s,z,y);
  if(z>2.14){
    const t=THREE.MathUtils.smoothstep(z,2.14,2.508),x=sample(frontWidth,y);
    p[0]=mix(p[0],s*x,t);p[2]+=t*(fz(x,y)-2.508);
  } else if(z < -2.18) {
    const t=THREE.MathUtils.smoothstep(-z,2.18,2.53),x=sample(backWidth,y);
    p[0]=mix(p[0],s*x,t);p[2]+=t*(rz(x,y)+2.53);
  }
  return p;
}

function bodySides(f,m) {
  for (const s of [-1,1]) {
    for (const [lo,hi] of [[-2.53,-.955],[-.931,2.508]]) {
      const zs=new Set([lo,hi]);
      const n=Math.ceil((hi-lo)/(f.light?.089:.055)),slices=f.light?21:36;
      for(let i=1;i<n;i++)zs.add(mix(lo,hi,i/n));
      for(const axle of AXLES) for(let i=0;i<=slices;i++){
        const z=axle+Math.cos(i*Math.PI/slices)*.457;if(z>lo&&z<hi)zs.add(z);
      }
      for(const [z] of halfWidth.concat(beltLine))if(z>lo&&z<hi)zs.add(z);
      const sorted=[...zs].sort((a,b)=>a-b);
      const rows=Array.from({length:f.light?11:17},(_,i)=>sorted.map(z=>bodyPoint(s,z,mix(bottomAt(z),sample(beltLine,z),i/(f.light?10:16)))));
      sheet(f,m.paint,rows,[s,0,0]);
      sheet(f,m.dark,[sorted.map(z=>bodyPoint(s,z,bottomAt(z))),sorted.map(z=>[s*.64,bottomAt(z)-.010,bodyPoint(s,z,bottomAt(z))[2]])],[0,-1,0]);
    }
    for(const axle of AXLES) {
      const rings=[[.448,-.008],[.451,.018],[.461,.031],[.494,.031],[.512,.018],[.515,-.001]];
      const segments=f.light?32:50;
      const points=rings.map(([r,o])=>Array.from({length:segments+1},(_,i)=>{
        const a=-.105+(Math.PI+.21)*i/segments;
        const z=axle+Math.cos(a)*r, y=Math.sin(a)*r+TIRE_RADIUS;
        return [s*(sample(halfWidth,z)+o),y,z];
      }));
      sheet(f,m.trim,points,[s,0,0]);
      const arch=Array.from({length:45},(_,i)=>{
        const a=-.23+(Math.PI+.46)*i/44;return [TIRE_RADIUS+.433*Math.sin(a),axle+.433*Math.cos(a)];
      });
      sheet(f,m.dark,[arch.map(([y,z])=>[s*.665,y,z]),arch.map(([y,z])=>[s*(sample(halfWidth,z)-.007),y,z])],[0,-1,0]);
      // The molded inner arch and solid backplate hide daylight around the tire.
      const shell=Array.from({length:35},(_,i)=>{const a=-.09+(Math.PI+.18)*i/34;return [s*.647,TIRE_RADIUS+.441*Math.sin(a),axle+.441*Math.cos(a)];});
      panel(f,m.dark,[...shell,[s*.647,.334,axle-.423],[s*.647,.334,axle+.423]],[s,0,0]);
      for(const a of [.43,.92,1.60,2.18,2.70]){
        const z=axle+.47*Math.cos(a), y=TIRE_RADIUS+.47*Math.sin(a);
        rod(f,m.dark,[s*(sample(halfWidth,z)+.031),y,z],[s*(sample(halfWidth,z)+.036),y,z],.007,.006,6);
      }
      box(f,m.dark,[s*.805,.408,axle-.435],[.265,.24,.031],.011,[-.10,0,0]);
    }
    box(f,m.dark,[s*.916,.393,-.02],[.184,.095,1.94],.035);
    box(f,m.satin,[s*.988,.420,-.02],[.045,.038,1.85],.016);
    for(const z of [-.46,.42])for(let i=-4;i<=4;i++)
      box(f,m.trim,[s*.937,.445,z+i*.056],[.127,.013,.022],.004);
    for(const z of [-.62,.58])box(f,m.dark,[s*.81,.35,z],[.20,.055,.085],.01);

    for(const path of [
      [[-.923,1.228],[-.906,1.14],[-.871,.94],[-.795,.77],[-.696,.56],[-.59,.516],[-.10,.512]],
      [[.085,1.229],[.076,1.14],[.056,.95],[.035,.71],[.05,.56],[.102,.515],[.74,.531]],
      [[1.139,1.195],[1.14,1.114],[1.10,.968],[1.064,.842],[.983,.717],[.82,.565],[.74,.531]],
    ])line(f,m.dark,path.map(([z,y])=>sp(s,z,y,.0017)),.0046);
    for(const z of [-.69,.285]) {
      const x=sideX(z,1.126);
      ellipsoid(f,m.dark,[s*(x+.002),1.117,z],[.018,.038,.114],undefined,16);
      box(f,m.satin,[s*(x+.024),1.137,z],[.038,.034,.143],.015);
      box(f,m.gloss,[s*(x+.045),1.136,z-.047],[.003,.020,.012],.001);
    }
  }
  box(f,m.dark,[0,.478,.075],[1.30,.145,4.37],.045);
  for(const s of [-1,1])box(f,m.dark,[s*.51,.352,-.04],[.12,.14,4.10],.02);
  for(const z of AXLES){
    rod(f,m.dark,[-.78,.409,z],[.78,.409,z],.052,.055,12);
    ellipsoid(f,m.dark,[0,.419,z],[.155,.125,.15],undefined,14);
  }
}

function bed(f,m) {
  const front=-.957,rear=-2.505, half=.737;
  // Stop the liner just inside the gate's inner skin, including its curved outer corners.
  const floorRear=-2.423;
  box(f,m.liner,[0,.867,(front+floorRear)/2],[1.48,.083,front-floorRear],.025);
  // Molded floor corrugations taper smoothly at either end instead of stopping as raised blocks.
  for(let i=-9;i<=9;i++){
    const x=i*.074;
    const section=[[-.026,0],[-.023,.006],[-.014,.020],[.014,.020],[.023,.006],[.026,0]];
    const rows=[[-2.433,.05],[-2.411,.62],[-2.384,1],[-1.082,1],[-1.051,.65],[-1.033,.05]].map(([z,k])=>
       section.map(([dx,h])=>[x+dx*(.65+.35*k),.909+h*k,z]));
    sheet(f,m.liner,rows,[0,1,0]);
  }
  box(f,m.liner,[0,1.059,-.981],[1.48,.337,.063],.025);
  for(let i=-8;i<=8;i++)box(f,m.liner,[i*.078,1.052,-1.021],[.046,.243,.018],.008);
  for(const s of [-1,1]) {
    const zs=Array.from({length:25},(_,i)=>mix(rear,front,i/24));
    const upper=(z)=>sample(beltLine,z);
    const strips=[
      zs.map(z=>bodyPoint(s,z,upper(z))),
      zs.map(z=>[s*(sideX(z,upper(z))-.046),upper(z)+.018,z]),
      zs.map(z=>[s*(half+.004),upper(z)+.014,z]),
      zs.map(z=>[s*(half-.009),upper(z)-.012,z])];
    sheet(f,m.paint,strips,[0,1,0]);
    sheet(f,m.liner,[strips[3],zs.map(z=>[s*half,.907,z])],[-s,0,0]);
    const rail=zs.map(z=>{
      const cap=1-.2*THREE.MathUtils.smoothstep(-z,2.31,2.51),y=upper(z)+.018;
      return [[s*.742,y+.001,z],[s*.753,y+.013,z],[s*(.753+.068*cap),y+.013,z],[s*(.757+.069*cap),y+.004,z]];
    });
    sheet(f,m.trim,rail,[0,1,0]);
    for(const z of [-1.16,-1.36,-1.94,-2.19,-2.34]){
      const y=upper(z)+.0315;
      line(f,m.dark,[[s*.759,y,z+.004],[s*.808,y+.0004,z-.008]],.0028,5);
    }
    // Shallow side liner panels with pressed ribs, one either side of the wheel tub.
    for (const [zc,w] of [[-1.135,.20],[-2.163,.32]]) {
      const y=1.048;
      const base=[[-.50,-.086],[-.42,-.102],[.40,-.102],[.49,-.082],[.49,.080],[.39,.097],[-.42,.097],[-.50,.081]];
      const outline=base.map(([k,dy])=>[s*.732,y+dy,zc+k*w]);
      line(f,m.dark,[...outline,outline[0]],.0045,5);
      for(const x of [-.25,0,.25])line(f,m.liner,[[s*.731,y-.077,zc+x*w],[s*.718,y-.054,zc+x*w],[s*.718,y+.047,zc+x*w],[s*.731,y+.063,zc+x*w]],.007,6);
    }
    for (const z of [-1.15,-2.24]) {
      box(f,m.satin,[s*.714,1.099,z],[.020,.040,.080],.009);
      box(f,m.dark,[s*.704,1.097,z],[.009,.014,.037],.003);
      line(f,m.satin,[[s*.704,1.103,z-.023],[s*.684,1.084,z-.023],[s*.684,1.084,z+.023],[s*.704,1.103,z+.023]],.006,6);
    }
    const zc=AXLES[0],sect=[[-.32,.899],[-.31,.958],[-.245,1.024],[-.17,1.055],[.17,1.055],[.245,1.024],[.31,.958],[.32,.899]];
    const inner=sect.map(([z,y])=>[s*.549,y,zc+z]);
    const outer=sect.map(([z,y])=>[s*.741,y+.017,zc+z]);
    sheet(f,m.liner,[inner,outer],[0,1,0]);
    panel(f,m.liner,inner,[-s,0,0]);

    const bar=[[s*.71,1.247,-1.291],[s*.72,1.32,-1.223],[s*.696,1.629,-1.098],[s*.656,1.682,-1.076]];
    line(f,m.satin,bar,.034,12);
    line(f,m.trim,[[s*.727,1.248,-1.725],[s*.731,1.288,-1.681],[s*.697,1.561,-1.158]],.027,12);
    box(f,m.gloss,[s*.711,1.265,-1.294],[.10,.039,.121],.016);
    box(f,m.gloss,[s*.73,1.261,-1.713],[.087,.031,.093],.013);
  }
  rod(f,m.satin,[-.656,1.682,-1.076],[.656,1.682,-1.076],.034,.034,16);
  box(f,m.liner,[0,1.062,-2.445],[1.475,.306,.044],.017);
  for(let i=-7;i<=7;i++)box(f,m.liner,[i*.086,1.061,-2.416],[.047,.204,.014],.006);
  for(const x of [-.611,.611])box(f,m.gloss,[x,.926,-2.375],[.10,.014,.038],.004);
}

const cabX=(z,y)=>.897-.156*C((y-1.215)/.585,-.1,1.1) - .010*Math.pow(Math.min(1,Math.abs(z)/1.13),2);
function cab(f,m) {
  for(const s of [-1,1]) {
    const at=([z,y],o=0)=>[s*(cabX(z,y)+o),y,z];
    const patch=(mat,coords,o=0)=>panel(f,mat,coords.map(p=>at(p,o)),[s,0,0]);
    const trim=(mat,coords,r,o=0)=>line(f,mat,coords.map(p=>at(p,o)),r);
    const lower=[[-.922,1.241],[-.82,1.237],[-.03,1.225],[.78,1.22],[1.18,1.207]];
    const shoulderTop=[[-.914,1.303],[-.82,1.297],[-.03,1.284],[.78,1.274],[1.176,1.268]];
    sheet(f,m.paint,[lower.map(([z,y])=>sp(s,z,y)),shoulderTop.map(p=>at(p))],[s,.5,0]);
    const rearFrame=[[-.919,1.244],[-.916,1.37],[-.869,1.666],[-.805,1.774],[-.739,1.807],[-.674,1.768],[-.731,1.682],[-.786,1.33],[-.747,1.295]];
    const rearGlass=[[-.761,1.307],[-.15,1.293],[-.036,1.294],[-.038,1.727],[-.609,1.755],[-.682,1.741],[-.716,1.686]];
    const frontGlass=[[.074,1.293],[.974,1.279],[1.06,1.309],[.632,1.687],[.569,1.727],[.105,1.732],[.070,1.727]];
    patch(m.paint,rearFrame);
    patch(m.gloss,[[-.046,1.273],[.084,1.274],[.096,1.748],[-.051,1.749]],.001);
    patch(m.glass,rearGlass); patch(m.glass,frontGlass);
    trim(m.dark,[...rearGlass,rearGlass[0]],.013,.005);
    trim(m.dark,[...frontGlass,frontGlass[0]],.012,.006);
    patch(m.paint,[[1.057,1.286],[1.190,1.262],[1.145,1.342],[.698,1.738],[.632,1.780],[.561,1.778],[.563,1.737],[.624,1.704]]);
    patch(m.gloss,[[1.042,1.291],[1.121,1.29],[.985,1.432],[.939,1.411]],.008);
    patch(m.paint,[[-.756,1.787],[-.535,1.816],[.509,1.793],[.654,1.755],[.561,1.725],[-.633,1.755]],.002);
    trim(m.satin,[[-.756,1.294],[-.595,1.286],[.08,1.276],[.75,1.268],[1.026,1.278]],.009,.013);
    trim(m.gloss,[[-.788,1.291],[-.66,1.28],[.08,1.27],[.75,1.262],[1.06,1.271]],.014,.006);
    // Short quarter light and the outer rear-door parting line.
    trim(m.gloss,[[-.525,1.303],[-.476,1.746]],.009,.005);
    trim(m.dark,[[-.031,1.293],[-.025,1.727]],.004,.014);

    const stalk=[[s*.863,1.344,1.021],[s*.960,1.354,.972],[s*.997,1.387,.941]];
    line(f,m.gloss,stalk,.033,10);
    ellipsoid(f,m.gloss,[s*1.025,1.407,.934],[.120,.078,.099],undefined,24);
    ellipsoid(f,m.paint,[s*1.027,1.427,.952],[.121,.062,.088],undefined,24);
    ellipsoid(f,m.satin,[s*1.030,1.414,.869],[.094,.049,.014],undefined,20);
    line(f,m.led,[[s*1.110,1.425,.992],[s*1.138,1.421,.972],[s*1.148,1.418,.944]],.005,5);
  }

  const screen=(rear,u,v)=>{
    const sq=u*u;
    if(rear) return [u*mix(.826,.694,v), mix(1.303+.003*(1-sq),1.740+.028*(1-sq),v),mix(-.923+.030*sq,-.809+.035*sq,v)-.012*(1-sq)*Math.sin(Math.PI*v)];
    return [u*mix(.842,.710,v),mix(1.251+.019*(1-sq),1.741+.035*(1-sq),v),mix(1.244-.059*sq,.672-.047*sq,v)+.027*(1-sq)*Math.sin(Math.PI*v)];
  };
  for(const rear of [false,true]) {
    const us=Array.from({length:25},(_,i)=>-1+i/12);
    const rows=Array.from({length:9},(_,i)=>us.map(u=>screen(rear,u,i/8)));
    sheet(f,m.glass,rows,[0,.4,rear?-1:1]);
    for(const v of [0,1])line(f,m.dark,us.map(u=>screen(rear,u,v)),.014);
    for(const u of [-1,1])line(f,m.dark,Array.from({length:10},(_,i)=>screen(rear,u,i/9)),.017);
    if(rear) {
      const us=Array.from({length:17},(_,i)=>-1+i/8);
      sheet(f,m.paint,[us.map(u=>[u*.855,1.238,-.938+.045*u*u]),us.map(u=>screen(true,u,0))],[0,.5,-1]);
      sheet(f,m.paint,[us.map(u=>screen(true,u,1)),us.map(u=>[u*.704,1.787+.031*(1-u*u),-.805+.037*u*u])],[0,.4,-1]);
      for (const v of [.24,.39,.54,.69,.84])line(f,m.gloss,[-.85,0,.85].map(u=>screen(true,u,v)),.0015,4);
      for(const u of [-.31,.31])line(f,m.dark,[screen(true,u,.025),screen(true,u,.97)],.005,5);
      box(f,m.gloss,[0,1.815,-.793],[.365,.047,.036],.015);
      box(f,m.stop,[0,1.814,-.811],[.276,.019,.012],.005);
    } else {
      const us=Array.from({length:21},(_,i)=>-1+i/10);
      sheet(f,m.gloss,[us.map(u=>[u*.859,1.239+.041*(1-u*u),1.277-.034*u*u]),us.map(u=>screen(false,u,0))],[0,1,.4]);
      for(const pair of [[[-.89,.085],[-.50,.041],[-.17,.052]], [[.05,.058],[.36,.046],[.79,.081]]]) {
        line(f,m.dark,pair.map(([u,v])=>{const p=screen(false,u,v);p[2]+=.016;return p;}),.0065,6);
      }
    }
  }
  const rz=[[-.809,.645,1.802],[-.77,.731,1.823],[-.70,.752,1.837],[-.51,.755,1.85],[-.08,.753,1.857],[.37,.748,1.848],[.539,.731,1.824],[.636,.708,1.796],[.668,.676,1.771]];
  const us=[-1,-.96,-.87,-.64,-.39,0,.39,.64,.87,.96,1];
  const roof=rz.map(([z,w,y])=>us.map(u=>[u*w,y-.052*Math.pow(Math.abs(u),3.6),z-(z<-.6?-.01:.022)*u*u]));
  sheet(f,m.paint,roof,[0,1,0]);
  for(const s of [-1,1]) {
    line(f,m.gloss,rz.slice(1,-1).map(([z,w,y])=>[s*(w-.042),y-.041,z]),.008);
    for(const z of [-.537,.412])box(f,m.gloss,[s*.648,1.84,z],[.061,.061,.131],.018);
    line(f,m.satin,[[s*.648,1.83,-.64],[s*.65,1.868,-.557],[s*.651,1.877,-.419],[s*.646,1.876,.307],[s*.643,1.863,.43],[s*.64,1.831,.516]],.015,9);
  }
  ellipsoid(f,m.gloss,[0,1.857,-.584],[.034,.025,.083],undefined,12);
  rod(f,m.gloss,[0,1.858,-.577],[0,1.946,-.644],.018,.0035,8);

  // Interior has its own silhouette behind the glass and rear window.
  box(f,m.dark,[0,.884,.021],[1.57,.1,1.86],.06);
  box(f,m.dark,[0,1.229,.966],[1.614,.133,.358],.067);
  box(f,m.interior,[0,1.306,.842],[.658,.072,.199],.031);
  box(f,m.gloss,[0,1.288,.754],[.30,.128,.030],.01,[-.22,0,0]);
  box(f,m.dark,[0,1.065,-.585],[1.43,.15,.423],.075);
  box(f,m.interior,[0,1.247,-.720],[1.41,.35,.139],.062,[-.13,0,0]);
  for(const s of [-1,1]){
    box(f,m.interior,[s*.397,1.03,.232],[.478,.135,.475],.060);
    box(f,m.interior,[s*.397,1.25,.031],[.461,.373,.151],.074,[-.14,0,0]);
    box(f,m.interior,[s*.397,1.498,-.005],[.263,.151,.119],.053);
    box(f,m.interior,[s*.460,1.474,-.746],[.241,.145,.119],.052);
  }
  box(f,m.interior,[0,1.449,-.743],[.19,.101,.103],.041);
  const sw=new THREE.TorusGeometry(.147,.015,9,38);
  f.add(sw,m.gloss,transform([.378,1.296,.671],[-.31,0,0]));
  for (let i=0;i<3;i++) {
    const a=i*Math.PI*2/3+Math.PI*.5;
    rod(f,m.dark,[.378,1.285,.671],[.378+Math.cos(a)*.136,1.295+Math.sin(a)*.119,.67+Math.sin(a)*.036],.016,.012);
  }
  rod(f,m.dark,[0,1.738,.608],[0,1.622,.604],.012,.013);
  box(f,m.gloss,[0,1.622,.591],[.219,.067,.045],.017);
}

function hood(f,m) {
  const zs=[1.19,1.249,1.337,1.49,1.69,1.90,2.11,2.262,2.375,2.436,2.489,2.505];
  const half=[0,.26,.43,.55,.643,.696,.745,.772,.803,.837,.875,.905,.962,1];
  const us=half.slice(1).reverse().map(n=>-n).concat(half);
  const p=(u,z)=>{
    const w=sample(halfWidth,z)-.026;
    const a=Math.abs(u);
    const rise=sample([[0,.062],[.26,.064],[.43,.068],[.55,.075],[.643,.087],
      [.696,.101],[.745,.107],[.772,.101],[.803,.076],[.837,.056],[.875,.049],[.905,.035],[.962,.013],[1,0]],a);
    const end=C((z-2.08)/.425,0,1);
    return [u*w,sample(beltLine,z)+rise*(1-end*.65),z-.105*a*a*end];
  };
  sheet(f,m.paint,zs.map(z=>us.map(u=>p(u,z))),[0,1,0]);
  for(const s of [-1,1])line(f,m.dark,zs.slice(0,-1).map(z=>p(s*.972,z)),.0044);
  const front=us.map(u=>p(u,zs.at(-1)));
  sheet(f,m.paint,[front,front.map(([x,y,z])=>[x,y-.045,z+.016])],[0,.15,1]);
}

const fz=(x,y)=>sample([[.36,2.373],[.49,2.530],[.58,2.561],[.70,2.557],[.79,2.492],[.98,2.478],[1.05,2.48],[1.16,2.488]],y)-.129*Math.pow(Math.abs(x)/.925,2.7);
const rz=(x,y)=>-2.479+.087*Math.pow(Math.abs(x)/.93,3)+.013*Math.pow((y-.92)/.45,2);
function endPanel(f,m,profile,zfn,face,layer=0) {
  const us=Array.from({length:f.light?25:37},(_,i)=>i/(f.light?12:18)-1);
  sheet(f,m,profile.map(([y,w])=>us.map(u=>[u*w,y,zfn(u*w,y)+layer])),face);
}
const frontPoints=(points,layer)=>points.map(([x,y])=>[x,y,fz(x,y)+layer]);
const frontal=(f,m,points,layer)=>panel(f,m,frontPoints(points,layer),[0,0,1]);

// Each lens bends around the fender. Offsets follow the optical cover towards the side return.
const lampKnots=[0,.18,.42,.66,.79,.89,1];
const headSections=[
  [.603,.515,.978,1.099,.021],[.642,.611,.962,1.109,.025],
  [.735,.722,.949,1.113,.028],[.839,.824,.960,1.122,.022],
  [.904,.883,.986,1.128,.014],[.931,.931,1.027,1.137,-.031],
  [.936,.936,1.082,1.118,-.146]
];
const tailSections=[
  [.715,.724,.690,1.185,-.037],[.749,.756,.663,1.204,-.043],
  [.814,.816,.666,1.209,-.043],[.866,.871,.703,1.206,-.039],
  [.907,.904,.746,1.197,-.025],[.930,.925,.789,1.182,.021],
  [.929,.930,.884,1.156,.148]
];
function opticalPoint(side,rear,u,v,offset) {
  const sections=rear?tailSections:headSections;
  let i=1;
  while(i<lampKnots.length-1 && u>lampKnots[i])i++;
  const t=(u-lampKnots[i-1])/(lampKnots[i]-lampKnots[i-1]);
  const a=sections[i-1],b=sections[i],section=k=>mix(a[k],b[k],t);
  const x=mix(section(0),section(1),v),y=mix(section(2),section(3),v);
  const turn=.14+1.38*THREE.MathUtils.smoothstep(u,.62,.99);
  const crown=.004*Math.sin(Math.PI*u)*Math.sin(Math.PI*v);
  return [side*(x+Math.sin(turn)*(offset+crown)),y,
    (rear?rz(x,y):fz(x,y))+section(4)+(rear?-1:1)*Math.cos(turn)*(offset+crown)];
}
function opticalPatch(f,mat,point,u0,u1,v0,v1,offset,face) {
  const us=[u0,...lampKnots.filter(u=>u>u0&&u<u1),u1];
  const rows=[v0,(v0+v1)/2,v1].map(v=>us.map(u=>point(u,v,offset)));
  sheet(f,mat,rows,face);
}
function opticalRun(f,mat,point,coords,depth,radius) {
  line(f,mat,coords.map(([u,v])=>point(u,v,depth)),radius,7);
}
function headLamp(f,m,side) {
  const pt=(u,v,depth)=>opticalPoint(side,false,u,v,depth);
  const face=[side*.2,.03,1];
  opticalPatch(f,m.gloss,pt,0,1,0,1,0,face);
  opticalPatch(f,m.satin,pt,.055,.91,.10,.88,.004,face);
  opticalPatch(f,m.dark,pt,.10,.82,.18,.81,.008,face);
  opticalPatch(f,m.trim,pt,.18,.75,.52,.76,.012,face);
  for(const [u,size] of [[.40,.044],[.65,.032]]){
    const p=pt(u,.53,.011), angle=side*(.09+u*.26),rot=[0,angle,0];
    ellipsoid(f,m.gloss,p,[size*1.17,size*1.01,.013],rot,18);
    const rim=new THREE.TorusGeometry(size*.83,.0043,f.light?4:6,f.light?18:30);
    f.add(rim,m.bright,transform(pt(u,.53,.023),rot,[1,.89,1]));
    ellipsoid(f,m.lamp,pt(u,.53,.022),[size*.78,size*.68,.012],rot,16);
    ellipsoid(f,m.gloss,pt(u-.012,.56,.031),[size*.52,size*.40,.005],rot,14);
    ellipsoid(f,m.lamp,pt(u-.021,.59,.035),[size*.22,size*.16,.004],rot,12);
  }
  // The daytime guide sits in a dark bed; the silver bevel catches light even when it is off.
  const brow=[[.025,.90],[.18,.933],[.42,.941],[.66,.947],[.79,.937],[.89,.874],[.957,.702],[.983,.53]];
  opticalRun(f,m.bright,pt,brow,.023,.012);
  opticalRun(f,m.led,pt,brow,.031,.0076);
  opticalRun(f,m.lamp,pt,[[.15,.154],[.37,.100],[.63,.112],[.765,.214]],.019,.006);
  for(const u of (f.light?[.84,.91]:[.82,.86,.90,.94]))opticalRun(f,m.amber,pt,[[u,.26],[u+.016,.58]],.015,.0038);
  opticalPatch(f,m.cover,pt,.014,.987,.025,.976,.041,face);
  // Painted shoulder wraps from the hood shoulder to the brow rather than leaving the lens free-standing.
  const stations=[0,.18,.42,.66,.79,.89,1];
  const browPanels=[
    stations.map(u=>pt(u,1,.016)),
    stations.map(u=>{const [x,y,z]=pt(u,1,.011);return [x-side*(.004+.005*u),y+.009,z-.019];}),
    stations.map(u=>{const [x,y,z]=pt(u,1,0);return [x-side*(.010+.019*u),y+.014+.013*u,z-.043-.031*u];}),
    stations.map(u=>{const [x,y,z]=pt(u,1,0);return [x-side*(.015+.037*u),y+.016+.020*u,z-.067-.061*u];})
  ];
  sheet(f,m.paint,browPanels,[side*.11,.96,.2]);
  const outer=stations.slice(3);
  sheet(f,m.paint,[outer.map(u=>pt(u,0,-.002)),outer.map(u=>{
    const [x,y,z]=pt(u,0,-.004);
    return [x-side*.004,y-.016,z-.024];
  }),outer.map(u=>{
    const [x,y,z]=pt(u,0,-.004);
    return [side*sideX(z-.076,y-.044),y-.044,z-.076];
  })],[side,.12,.22]);
}
function rearLamp(f,m,side) {
  const pt=(u,v,depth)=>opticalPoint(side,true,u,v,depth);
  const face=[side*.15,.01,-1];
  opticalPatch(f,m.dark,pt,0,1,0,1,0,face);
  opticalPatch(f,m.red,pt,.026,.975,.024,.976,.005,face);
  // Each of the two red light guides has a raised surround and a strip of short optical facets.
  for(const [lo,hi] of [[.565,.921],[.150,.432]]){
    opticalPatch(f,m.gloss,pt,.065,.729,lo+.028,hi-.025,.010,face);
    const pipe=[[.088,hi-.027],[.142,hi],[.38,hi],[.65,hi-.012],[.722,hi-.060],
      [.724,lo+.061],[.653,lo+.022],[.439,lo],[.136,lo+.010]];
    opticalRun(f,m.red,pt,pipe,.014,.0135);
    opticalRun(f,m.stop,pt,pipe,.022,.0092);
    const us=f.light?[.23,.42,.61]:[.19,.285,.38,.475,.57,.665];
    for(const u of us)opticalRun(f,m.red,pt,[[u,lo+.067],[u+.023,hi-.088]],.016,.0041);
  }
  opticalPatch(f,m.satin,pt,.082,.716,.447,.547,.012,face);
  opticalPatch(f,m.reverse,pt,.12,.668,.468,.527,.016,face);
  for(const u of [.16,.27,.38,.49,.60])opticalRun(f,m.lamp,pt,[[u,.456],[u+.015,.532]],.020,.0032);
  opticalRun(f,m.red,pt,[[.04,.119],[.21,.080],[.42,.070],[.65,.085]],.015,.013);
  // Fine flutes on the wraparound side scatter the reflected highlights.
  const facets=f.light?[.82,.91]:[.784,.811,.841,.871,.906,.939];
  for(const u of facets)opticalRun(f,m.red,pt,[[u,.18],[u+.012,.51],[u+.009,.87]],.013,.004);
  opticalRun(f,m.stop,pt,[[.690,.895],[.79,.869],[.89,.821],[.966,.755]],.021,.0048);
  opticalPatch(f,m.cover,pt,.014,.985,.012,.978,.032,face);
}
function grilleBlade(f,m,side,upper) {
  const stations=upper?[[.018,.975,.069],[.202,.966,.070],[.413,.968,.060],[.525,.994,.052],[.624,1.013,.024]]:
    [[.025,.832,.048],[.206,.835,.059],[.403,.849,.059],[.511,.877,.046],[.578,.909,.019]];
  const profile=[[0,.067],[.07,.079],[.24,.087],[.78,.082],[.94,.072],[1,.065]];
  const rows=profile.map(([v,d])=>stations.map(([x,y,h])=>[side*x,y-v*h,fz(x,y-v*h)+d]));
  sheet(f,m.satin,rows.slice(0,2),[0,.4,1]);
  sheet(f,m.bright,rows.slice(1,3),[0,.1,1]);
  sheet(f,upper?m.satin:m.wheel,rows.slice(2,4),[0,0,1]);
  sheet(f,m.gloss,rows.slice(3),[0,-.15,1]);
}

function nose(f,m) {
  const face=[0,.02,1];
  endPanel(f,m.paint,frontWidth,fz,face);
  endPanel(f,m.trim,[[.387,.61],[.425,.788],[.476,.865],[.532,.888],[.598,.877],[.620,.756]],fz,face,.014);
  endPanel(f,m.dark,[[.468,.384],[.5,.463],[.572,.524],[.643,.596],[.677,.578]],fz,face,.025);
  for(let i=-6;i<=6;i++){
    const x=i*.068;
    line(f,m.gloss,frontPoints([[x-.012,.498],[x+.018,.634]],.029),.009);
  }
  for(const y of [.505,.541,.577,.614])line(f,m.trim,frontPoints(Array.from({length:13},(_,i)=>[(i-6)*.066,y]),.039),.007);
  endPanel(f,m.satin,[[.39,.40],[.404,.497],[.431,.566],[.463,.492],[.451,.417]],fz,face,.030);
  endPanel(f,m.gloss,[[.668,.445],[.714,.57],[.880,.659],[.994,.672],[1.047,.616],[1.077,.534]],fz,face,.034);
  endPanel(f,m.dark,[[.719,.424],[.769,.501],[.920,.577],[1.007,.593],[1.034,.540]],fz,face,.044);
  for(const y of [.755,.805,.861,.920,.973,1.012]){
    const half=sample([[.75,.42],[.87,.534],[1.01,.551]],y);
    const pts=Array.from({length:15},(_,i)=>[(i/7-1)*half,y]);
    line(f,m.trim,frontPoints(pts,.054),.009);
  }
  // Molded vertical webs in the radiator intake sit behind the two swept blades.
  const webCount=f.light?6:9;
  for(let i=-webCount;i<=webCount;i++){
    const x=i*(.485/webCount),outer=Math.abs(x)/.485;
    line(f,m.dark,frontPoints([[x*.8,.745+.022*outer],[x*.94,.839],[x,1.014]],.050),.0065,5);
  }
  // The two swept gunmetal blades are characteristic of the third-generation front.
  for(const s of [-1,1]){
    const mir=p=>p.map(([x,y])=>[s*x,y]);
    grilleBlade(f,m,s,true);grilleBlade(f,m,s,false);
    headLamp(f,m,s);
    const fog=mir([[.620,.740],[.809,.790],[.884,.757],[.863,.575],[.796,.543],[.633,.578]]);
    frontal(f,m.gloss,fog,.029);
    for(const x of [.716,.780,.843])line(f,m.trim,frontPoints(mir([[x-.033,.603],[x,.729]]),.062),.011);
    const fogLens=mir([[.690,.624],[.811,.642],[.837,.636],[.834,.604],[.706,.592],[.691,.600]]);
    frontal(f,m.satin,fogLens,.086);
    line(f,m.lamp,frontPoints(mir([[.708,.607],[.765,.614],[.821,.623]]),.093),.008,7);
    for(const x of [.724,.753,.781,.808]){
      const y=.607+(x-.708)*.16;
      ellipsoid(f,m.lamp,[s*x,y,fz(x,y)+.096],[.009,.006,.005],undefined,10);
    }
    line(f,m.bright,frontPoints(mir([[.646,.729],[.80,.770],[.842,.745]]),.066),.009,7);

  }
  // A slim badge plinth stands proud of the intake slats.
  box(f,m.gloss,[0,1.027,fz(0,1.027)+.060],[.402,.067,.025],.009);
  decal(f,m.decal,'brand',0,1.029,fz(0,1.029)+.075,.351,.064);
  box(f,m.gloss,[0,.619,2.584],[.432,.119,.036],.014);
  decal(f,m.decal,'plate',0,.619,2.604,.414,.100);
}

function tail(f,m) {
  const face=[0,.025,-1];
  endPanel(f,m.paint,backWidth,rz,face);
  // The lift gate is subtly convex, with a pressed belt and a recessed upper handle.
  const tailZ=(x,y)=>{
    const relief=sample([[.582,.021],[.615,.036],[.709,.041],[.778,.047],[.811,.048],
      [.840,.032],[.871,.024],[.922,.025],[1.022,.031],[1.105,.037],[1.151,.041],[1.205,.030]],y);
    const swage=.020*Math.exp(-Math.pow((Math.abs(x)-.44)/.22,4)-Math.pow((y-.853)/.087,2));
    const centerStamp=.012*Math.exp(-Math.pow(x/.44,4)-Math.pow((y-.985)/.115,4));
    return rz(x,y)-relief-swage+centerStamp;
  };
  endPanel(f,m.paint,[[.593,.629],[.616,.676],[.700,.701],[.778,.704],[.795,.705],[.811,.704],[.840,.702],[.855,.702],[.871,.702],[.906,.701],[.929,.701],[.986,.701],[1.018,.703],[1.107,.708],[1.156,.721],[1.211,.714]],tailZ,face);
  for(const s of [-1,1]){
    line(f,m.dark,[[s*.697,.624],[s*.707,.682],[s*.711,.778],[s*.712,1.085],[s*.725,1.180],[s*.719,1.213]].map(([x,y])=>[x,y,tailZ(x,y)-.008]),.006,6);
    const mir=a=>a.map(([x,y])=>[s*x,y]);
    rearLamp(f,m,s);
    line(f,m.dark,[[s*.707,1.211,tailZ(.707,1.211)-.005],[s*.722,1.219,-2.445],[s*.743,1.241,-2.398]],.006);
    const bumperZ=(x,y)=>-2.574+.113*Math.pow(Math.abs(x)/.97,3)+.019*Math.pow((y-.55)/.25,2);
    const cap=mir([[.394,.570],[.511,.614],[.807,.650],[.910,.618],[.939,.545],[.910,.495],[.684,.486],[.454,.527]]);
    panel(f,m.satin,cap.map(([x,y])=>[x,y,bumperZ(x,y)-.016]),face);
    const ref=mir([[.686,.513],[.820,.519],[.838,.537],[.819,.550],[.681,.543]]);
    panel(f,m.red,ref.map(([x,y])=>[x,y,bumperZ(x,y)-.031]),face);
    const stepXs=[.403,.466,.62,.766,.851,.91];
    const step=stepXs.map(x=>{
      const rear=bumperZ(x,.627)+.011,top=.632+.021*Math.sin(Math.PI*(x-.403)/.507);
      return [[s*x,.607,rear-.014],[s*x,top,rear],[s*x,top+.005,rear+.11],[s*x,.643,rear+.13]];
    });
    sheet(f,m.trim,step,[0,.85,-.2]);
    for(let i=0;i<9;i++){
      const x=.46+.045*i,rear=bumperZ(x,.627)+.011,y=.637+.021*Math.sin(Math.PI*(x-.403)/.507);
      line(f,m.dark,[[s*(x-.012),y,rear+.016],[s*x,y+.006,rear+.052],[s*(x+.011),y+.004,rear+.09]],.0046,5);
    }
    const z=bumperZ(.56,.560)-.022;
    rod(f,m.trim,[s*.56,.560,z+.006],[s*.56,.560,z-.002],.013,.012,10);
    rod(f,m.satin,[s*.56,.560,z-.001],[s*.56,.560,z-.003],.008,.008,10);
  }
  endPanel(f,m.trim,[[.415,.723],[.447,.846],[.491,.936],[.564,.946],[.619,.912],[.658,.801]],(x,y)=>-2.565+.116*Math.pow(Math.abs(x)/.96,3)+.021*Math.pow((y-.54)/.21,2),face);
  box(f,m.gloss,[0,1.215,-2.475],[1.397,.030,.088],.014);
  box(f,m.dark,[0,1.124,-2.508],[.325,.075,.048],.022);
  box(f,m.gloss,[0,1.125,-2.529],[.244,.041,.023],.013);
  box(f,m.satin,[0,1.136,-2.541],[.183,.018,.012],.005);
  ellipsoid(f,m.dark,[.110,1.111,-2.542],[.011,.010,.006],undefined,10);
  box(f,m.dark,[0,.540,-2.579],[.472,.125,.028],.015);
  decal(f,m.decal,'plate',0,.542,-2.595,.412,.099,true);
  decal(f,m.decal,'tail',.456,1.081,tailZ(.456,1.081)-.013,.254,.061,true);
  decal(f,m.decal,'model',-.482,.705,tailZ(.482,.705)-.015,.234,.059,true);
  decal(f,m.decal,'four',-.526,.647,tailZ(.526,.647)-.013,.106,.037,true);
  box(f,m.dark,[0,.357,-2.348],[.108,.116,.412],.021);
  rod(f,m.satin,[.594,.403,-2.12],[.643,.371,-2.47],.047,.055,16);
  rod(f,m.dark,[.643,.371,-2.464],[.645,.370,-2.482],.044,.044,16);
}

function spoke(f,mat,theta,shape,x0,x1) {
  const p=(x,[r,t])=>[x,r*Math.cos(theta)-t*Math.sin(theta),r*Math.sin(theta)+t*Math.cos(theta)];
  const a=shape.map(pt=>p(x0,pt)), b=shape.map(pt=>p(x1,pt));
  panel(f,mat,b,[1,0,0]); panel(f,mat,a,[-1,0,0]);
  for(let i=0;i<shape.length;i++){
    const j=(i+1)%shape.length;
    const mid=V(a[i]).add(V(a[j])).multiplyScalar(.5);
    const next=V(a[j]).sub(V(a[i]));
    const ns=next.cross(V([1,0,0]));
    // Cross-section edge normals follow polygon winding.
    const centreR=shape.reduce((v,k)=>v+k[0],0)/shape.length;
    const centreT=shape.reduce((v,k)=>v+k[1],0)/shape.length;
    if(ns.dot(mid.sub(V(p(x0,[centreR,centreT]))))<0)ns.negate();
    sheet(f,mat,[[a[i],a[j]],[b[i],b[j]]],ns.toArray());
  }
}

function wheels(m,light) {
  const f=collector(light);
  latheX(f,m.rubber,[
    [-.113,.239],[-.133,.245],[-.144,.269],[-.149,.300],[-.148,.329],[-.139,.362],
    [-.125,.388],[-.103,.404],[-.080,.409],[-.044,.411],[0,.411],[.044,.411],
    [.080,.409],[.103,.404],[.125,.388],[.139,.362],[.148,.329],[.149,.300],[.144,.269],[.133,.245],[.113,.239]
  ],80);
  function ring(mat,x,r,t) {
    if(light && x<0)return;
    const g=new THREE.TorusGeometry(r,t,light?4:6,light?44:64);
    f.add(g,mat,transform([x,0,0],[0,Math.PI/2,0]));
  }
  ring(m.tread,.150,.307,.0031); ring(m.rubber,.144,.348,.0032);
  ring(m.tread,.144,.274,.005); ring(m.rubber,-.147,.308,.0045);
  if(m.tireMark?.map){
    // Low-contrast molded markings lie on the outboard sidewall, following its curvature.
    for(const [centre,top,span] of [[0,293,1.50],[Math.PI,379,1.22]]){
      const topArc=centre===0,rows=[],steps=26;
      for(let j=0;j<=2;j++){
        const r=mix(topArc?.310:.340,topArc?.340:.310,j/2);
        const x=sample([[.30,.149],[.329,.148],[.362,.139]],r)+.001;
        rows.push(Array.from({length:steps+1},(_,i)=>{
          const a=centre+(topArc?1:-1)*(.5-i/steps)*span;
          return [x,r*Math.cos(a),r*Math.sin(a)];
        }));
      }
      const g=grid(rows,[1,0,0]),uv=g.getAttribute('uv');
      for(let i=0;i<uv.count;i++)uv.setXY(i,(518+uv.getX(i)*487)/1024,1-(top+uv.getY(i)*(topArc?71:65))/512);
      f.add(g,m.tireMark);
    }
  }
  const blocks=light?32:48;
  for(let i=0;i<blocks;i++) {
    const a=i*2*Math.PI/blocks;
    for(const s of [-1,1]) {
      const aa=a+s*.023;
      box(f,m.tread,[s*.102,.400*Math.cos(aa),.400*Math.sin(aa)],[.064,.010,.031],0,[aa,.23*s,0]);
      if(!light || i%2===0)box(f,m.rubber,[s*(light?.005:.040),.409*Math.cos(aa+.026),.409*Math.sin(aa+.026)],[light?.117:.058,.009,.025],0,[aa+.026,.31*s,0]);
      if(!light && i%2===0){
        const ao=aa+.036;
        box(f,m.tread,[s*.119,.394*Math.cos(ao),.394*Math.sin(ao)],[.038,.012,.021],0,[ao,.39*s,0]);
      }
      const r=.373;
      if(!light)box(f,m.tread,[s*.135,r*Math.cos(aa),r*Math.sin(aa)],[.016,.027,.022],0,[aa,.33*s,0]);
    }
  }
  latheX(f,m.gloss,[[-.115,.231],[-.099,.244],[.109,.244],[.130,.238],[.136,.218],[.126,.205],[.11,.212],[-.1,.218]],64);
  ring(m.satin,.139,.232,.007); ring(m.bright,.142,.237,.0031);
  rod(f,light?m.satin:m.brakeSteel,[-.042,0,0],[.042,0,0],.182,.182,54);
  ring(m.wheel,.043,.159,.0025); ring(m.wheel,.043,.177,.0017);
  for(let i=0;i<(light?0:24);i++){
    const a=i*Math.PI/12;
    rod(f,m.dark,[.042,.154*Math.cos(a),.154*Math.sin(a)],[.044,.154*Math.cos(a),.154*Math.sin(a)],.005,.0043,5);
  }
  for(let i=0;i<6;i++) {
    const a=i*Math.PI/3;
    spoke(f,m.wheel,a,[[.059,-.034],[.104,-.033],[.218,-.064],[.231,-.048],[.139,-.012],[.102,.014],[.062,.025]],.062,.129);
    spoke(f,m.wheel,a,[[.078,-.010],[.137,.003],[.225,.043],[.227,.059],[.211,.067],[.13,.036],[.078,.032]],.066,.132);
    spoke(f,m.satin,a,[[.099,-.019],[.140,-.029],[.220,-.059],[.226,-.051],[.144,-.021],[.101,-.012]],.127,.133);
    spoke(f,m.satin,a,[[.111,.017],[.142,.018],[.223,.050],[.223,.057],[.137,.028]],.128,.135);
  }
  rod(f,m.gloss,[.088,0,0],[.125,0,0],.087,.082,30);
  rod(f,m.wheel,[.117,0,0],[.144,0,0],.071,.063,30);
  rod(f,m.satin,[.141,0,0],[.148,0,0],.042,.037,24);
  rod(f,m.gloss,[.148,0,0],[.150,0,0],.028,.028,24);
  for(let i=0;i<6;i++) {
    const a=i*Math.PI/3+.38,y=.064*Math.cos(a),z=.064*Math.sin(a);
    rod(f,m.dark,[.126,y,z],[.141,y,z],.014,.014,10);
    rod(f,m.bright,[.137,y,z],[.152,y,z],.010,.009,6);
  }
  return f.bake();
}

/** A 5.20 m double-cab pickup. +Z is forwards. Update angles are in radians. */
export function createTruck(light = false) {
  const m=finishes(light), litBody=collector(light);
  bodySides(litBody,m); bed(litBody,m); cab(litBody,m); hood(litBody,m); nose(litBody,m); tail(litBody,m);
  const group=new THREE.Group();group.name='Isuzu D-Max double cabine';
  const body=litBody.bake();body.name='Carrosserie suspendue';group.add(body);
  const rolling=wheels(m,light), axles=[];
  for(const z of AXLES)for(const s of [-1,1]){
    const steer=new THREE.Group();steer.position.set(s*TRACK,TIRE_RADIUS,z);
    group.add(steer);
    // The offside wheel is turned around so the machined face points outwards on both sides.
    const facing=new THREE.Group();if(s<0)facing.rotation.y=Math.PI;
    steer.add(facing);
    const spin=rolling.clone(true);facing.add(spin);
    const calipers=collector(light);
    box(calipers,m.trim,[.064,.021,-.157],[.072,.137,.054],.014,[-.12,0,0]);
    box(calipers,m.trim,[.096,.026,-.161],[.018,.088,.042],.009,[-.12,0,0]);
    for(const h of [-.024,.069])rod(calipers,m.trim,[.096,h,-.159],[.108,h,-.159],.009,.008,8);
    facing.add(calipers.bake());
    axles.push({steer,spin,s,front:z>0});
  }
  return {
    group,
    update({steer=0,wheelAngle=0,brake=false,reverse=false,roll=0,pitch=0}={}) {
      for(const w of axles) {
        if(w.front)w.steer.rotation.y=steer;
        w.spin.rotation.x=w.s*wheelAngle;
      }
      body.rotation.z=roll;body.rotation.x=pitch;
      m.stop.emissiveIntensity=brake ? 4.20 : 1.10;
      m.red.emissiveIntensity=brake ? .52 : .16;
      m.reverse.emissiveIntensity=reverse ? 2.25 : .025;
    },
    setPaint(hex) {m.paint.color.set(hex);}
  };
}
