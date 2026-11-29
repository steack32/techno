import * as THREE from 'three';

const TAU = Math.PI * 2;
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tone = (hex, factor = 1) => new THREE.Color(hex).multiplyScalar(factor);
const light = (color, factor) => color.clone().multiplyScalar(factor);
const mix = (a, b, t) => a.clone().lerp(b, t);
const at = (base, direction, amount) => base.clone().addScaledVector(direction, amount);
const polar = (a) => vec(Math.cos(a), 0, Math.sin(a));
const up = vec(0, 1, 0);

function randomSequence(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

class GeometryBatch {
  constructor() {
    this.points = [];
    this.colors = [];
    this.uvs = [];
    this.indices = [];
  }
  vertex(point, color, u = 0, v = 0) {
    const index = this.points.length / 3;
    this.points.push(point.x, point.y, point.z);
    this.colors.push(color.r, color.g, color.b);
    this.uvs.push(u, v);
    return index;
  }
  quad(a, b, c, d, color) {
    const i = this.vertex(a, color);
    this.vertex(b, color);
    this.vertex(c, color);
    this.vertex(d, color);
    this.connect(i, i + 1, i + 2, i + 3);
  }
  tri(a, b, c, color) {
    const i = this.vertex(a, color);
    this.vertex(b, color);
    this.vertex(c, color);
    this.indices.push(i, i + 1, i + 2);
  }
  connect(a, b, c, d) {
    this.indices.push(a, b, d, b, c, d);
  }
  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.points, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function kit() {
  const data = new Map();
  return {
    data,
    layer(key) {
      if (!data.has(key)) data.set(key, new GeometryBatch());
      return data.get(key);
    }
  };
}

function box(batch, x, y, z, sx, sy, sz, color, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const p = (i, j, k) => vec(x + i * sx * .5 * c + k * sz * .5 * s, y + j * sy * .5, z - i * sx * .5 * s + k * sz * .5 * c);
  const a = p(-1, -1, -1), b = p(1, -1, -1), d = p(-1, -1, 1), e = p(1, -1, 1);
  const A = p(-1, 1, -1), B = p(1, 1, -1), D = p(-1, 1, 1), E = p(1, 1, 1);
  batch.quad(d, e, E, D, color);
  batch.quad(b, a, A, B, color);
  batch.quad(e, b, B, E, color);
  batch.quad(a, d, D, A, color);
  batch.quad(A, D, E, B, color);
  batch.quad(d, a, b, e, color);
}

function tube(batch, points, radii, colors, sides = 7, caps = true) {
  const start = points[1].clone().sub(points[0]).normalize();
  const reference = Math.abs(start.z) > .85 ? vec(1, 0, 0) : vec(0, 0, 1);
  const rings = [];
  for (let k = 0; k < points.length; k++) {
    const tangent = points[Math.min(k + 1, points.length - 1)].clone().sub(points[Math.max(0, k - 1)]).normalize();
    const right = reference.clone().cross(tangent).normalize();
    const front = tangent.clone().cross(right).normalize();
    const r = Array.isArray(radii) ? radii[k] : radii;
    const col = Array.isArray(colors) ? colors[k] : colors;
    const ring = [];
    for (let j = 0; j < sides; j++) {
      const t = TAU * j / sides;
      const p = at(at(points[k], right, r * Math.cos(t)), front, r * Math.sin(t));
      ring.push(batch.vertex(p, col, j / sides, k / (points.length - 1)));
    }
    if (k > 0) {
      for (let j = 0; j < sides; j++) {
        const n = (j + 1) % sides;
        batch.connect(rings[k - 1][j], rings[k - 1][n], ring[n], ring[j]);
      }
    }
    rings.push(ring);
  }
  if (caps) {
    const bot = batch.vertex(points[0], Array.isArray(colors) ? colors[0] : colors);
    const end = points.length - 1;
    const top = batch.vertex(points[end], Array.isArray(colors) ? colors[end] : colors);
    for (let j = 0; j < sides; j++) {
      const n = (j + 1) % sides;
      batch.indices.push(bot, rings[0][n], rings[0][j], top, rings[end][j], rings[end][n]);
    }
  }
}

function rod(batch, a, b, radius, col, n = 6) {
  tube(batch, [a, b], radius, col, n);
}

function oval(batch, center, dims, color, rows = 6, columns = 12, tilt = 0) {
  const rings = [];
  for (let j = 0; j <= rows; j++) {
    const phi = (j / rows - .5) * Math.PI;
    const ring = [];
    for (let i = 0; i < columns; i++) {
      const a = TAU * i / columns;
      const x = dims.x * Math.cos(phi) * Math.cos(a), y = dims.y * Math.sin(phi);
      const point = vec(center.x + x * Math.cos(tilt) - y * Math.sin(tilt), center.y + y * Math.cos(tilt) + x * Math.sin(tilt), center.z - dims.z * Math.cos(phi) * Math.sin(a));
      ring.push(batch.vertex(point, color));
    }
    if (j) for (let i = 0; i < columns; i++) {
      const n = (i + 1) % columns;
      batch.connect(rings[j - 1][i], rings[j - 1][n], ring[n], ring[i]);
    }
    rings.push(ring);
  }
}

// A coconut leaflet has a distinct, folded V section and a fine taper. These are
// actual silhouettes, so close palms keep their shape against water and sky.
function leaflet(batch, root, side, radial, reach, width, vertical, curl, color, level = 0) {
  if (level > 0) {
    const mid=at(at(root,side,reach*.47),radial,reach*.21);
    mid.y+=vertical*.47-curl*.24;
    const tip=at(at(root,side,reach),radial,reach*.51); tip.y+=vertical-curl;
    const f=level===2?1.9:1.37;
    const a=batch.vertex(root,light(color,.85));
    const b=batch.vertex(at(mid,radial,-width*f),color);
    const c=batch.vertex(tip,light(color,1.13));
    const d=batch.vertex(at(mid,radial,width*f),light(color,.89));
    batch.connect(a,b,c,d);
    return;
  }
  const sections = [];
  for (let i = 0; i < 4; i++) {
    const t = [0, .36, .73, 1][i];
    const mid = at(at(root, side, reach * t), radial, reach * (.33 * t + .18 * t * t));
    mid.y += vertical * t - curl * t * t;
    const w = width * [.2, 1, .62, .015][i];
    const center = mid.clone();
    center.y += w * .42;
    sections.push([
      batch.vertex(at(mid, radial, -w), light(color, .85 + .15 * t)),
      batch.vertex(center, light(color, 1.06 + .08 * t)),
      batch.vertex(at(mid, radial, w), light(color, .87 + .2 * t))
    ]);
    if (i) {
      const prev = sections[i - 1], curr = sections[i];
      batch.connect(prev[0], curr[0], curr[1], prev[1]);
      batch.connect(prev[1], curr[1], curr[2], prev[2]);
    }
  }
}

function palm(seed, level=0) {
  const random = randomSequence(seed), out = kit();
  const bark = out.layer('solid'), leaves = out.layer('frond');
  const height = 6.4 + random() * 1.4, sw = random() * TAU;
  const lean = polar(sw).multiplyScalar(.32 + random() * 1.08);
  const center = t => vec(lean.x * (.20 * t + .80 * t * t), height * t, lean.z * (.2 * t + .8 * t * t));
  const rings = [], radii = [], shades = [], baseBark = tone(0x877969);
  const n = [30,20,12][level];
  for (let i = 0; i <= n; i++) {
    const t = i / n, radius = .135 + .09 * (1 - t) + .20 * Math.exp(-t * 17) + .013 * Math.sin(t * 9);
    const p = center(t);
    rings.push(p); radii.push(radius); shades.push(light(baseBark, .65 + .42 * random()));
    if (level===0 && i > 0 && i < n - 1) {
      const slight = p.clone(); slight.y += .032;
      rings.push(slight); radii.push(radius * (i % 3 === 0 ? 1.07 : 1.035));
      shades.push(light(baseBark, .89 + .26 * random()));
    }
  }
  tube(bark, rings, radii, shades, [12,9,7][level]);
  const crown = center(1);
  tube(bark, [at(crown, up, -.67), at(crown, up, -.18), at(crown, up, .17)], [.16,.29,.13], [tone(0x76633d),tone(0x707139),tone(0x83924f)], 11);
  for (let i = 0; i < [12,6,0][level]; i++) {
    const a = random() * TAU, rr = polar(a);
    const p = at(crown, rr, .18); p.y -= .25 + random() * .27;
    oval(bark, p, vec(.10, .15, .10), tone(i % 3 === 0 ? 0xa2844b : 0x796737), 4, 6, random() * .4 - .2);
  }
  const rotation = random() * TAU;
  const frondCount=[19,16,13][level];
  for (let j = 0; j < frondCount; j++) {
    const relative=j*19/frondCount;
    const lower = relative < 8, spear = relative > 15;
    const a = rotation + j * 2.39996 + (random() - .5) * .31;
    const dir = polar(a), cross = polar(a + Math.PI * .5);
    const len = spear ? 1.5 + random() : lower ? 3.25 + 1.05 * random() : 2.7 + .9 * random();
    const high = spear ? 2.65 + .8 * random() : lower ? .24 + .6 * random() : 1.42 + .5 * random();
    const sag = spear ? .42 : lower ? 2.6 + random() * .8 : 1.8 + .55 * random();
    const bend = (random() - .5) * .65;
    const origin = at(crown, up, lower ? -.15 : .04 + random() * .12);
    const path = t => {
      const q = at(at(origin, dir, len * t), cross, bend * t * t);
      q.y += high * Math.sin(t * Math.PI * .72) + .34 * t - sag * t * t;
      return q;
    };
    const points = [];
    for (let t = 0; t <= 8; t++) points.push(path(t / 8));
    const dry = j === 2 || (j === 6 && seed % 3 === 0);
    const stemCol = dry ? tone(0xad9156) : tone(lower ? 0x879153 : 0xa2a963);
    tube(leaves, points, points.map((_, k) => .053 * (1 - k / 8) + .008), stemCol, 5, false);
    const col = tone(dry ? 0xa98b4c : lower ? [0x496832,0x527339,0x617e3c][j % 3] : [0x5c833c,0x799546,0x628740,0x859a4a][j % 4]);
    const count = spear ? [15,10,6][level] : [24,16,9][level];
    for (let k = 1; k <= count; k++) {
      for (let sign = -1; sign <= 1; sign += 2) {
        const v = .06 + .90 * (k + .35 * sign) / (count + 1);
        const reach = (.13 + (spear ? .46 : .83) * Math.pow(Math.sin(Math.PI * v), .55)) * (.88 + .2 * random());
        const sided = cross.clone().multiplyScalar(sign);
        const drop = dry ? .80 : .30 + random() * .22;
        leaflet(leaves, path(v), sided, dir, reach, (dry ? .044 : .053) * (.63 + .50 * Math.sin(Math.PI * v)),
          spear ? .18 : .12 + .16 * Math.sin(v * 6 + a), reach * drop, light(col, .81 + .32 * random()), level);
      }
    }
  }
  return out;
}

function leafAtlas(type) {
  let canvas;
  if (typeof document !== 'undefined' && document.createElement) canvas = document.createElement('canvas');
  else if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(512, 512);
  if (!canvas) return null;
  canvas.width = canvas.height = 512;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const random = randomSequence(type === 'pine' ? 938 : 2506);
  const line = (ax, ay, bx, by, width, color) => {
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.strokeStyle = color; g.lineWidth = width; g.stroke();
  };
  const pine = type === 'pine';
  const trunkRoot = 490;
  const stem = t => ({x:256 + Math.sin(t * 5) * (pine ? 11 : 20), y:trunkRoot - t * 445});
  g.lineCap = 'round';
  for (let i = 1; i <= 12; i++) {
    const a = stem((i - 1) / 12), b = stem(i / 12);
    line(a.x,a.y,b.x,b.y, (pine ? 7 : 10) * (1.12 - i / 13), pine ? '#4b5438' : '#7d7046');
  }
  function almondLeaf(cx, cy, dx, dy, length, width, shade) {
    const mag = Math.hypot(dx, dy);
    dx /= mag; dy /= mag;
    const rx = -dy * width, ry = dx * width, tx = cx + dx * length, ty = cy + dy * length;
    const bend = (random() - .5) * width * .40;
    g.beginPath(); g.moveTo(cx,cy);
    g.bezierCurveTo(cx + dx * length * .2 + rx * .63,cy + dy * length * .2 + ry * .63,
      tx - dx * length * .12 + rx, ty - dy * length * .12 + ry, tx - dy * bend, ty + dx * bend);
    g.bezierCurveTo(tx - dx * length * .13 - rx,ty - dy * length * .13 - ry,
      cx + dx * length * .12 - rx * .44,cy + dy * length * .12 - ry * .44,cx,cy);
    g.fillStyle = shade; g.fill();
    line(cx,cy,tx - dx * length * .17,ty - dy * length * .17,.85,'rgba(203,206,128,.42)');
  }
  if (pine) {
    const needles = ['#34533a','#466748','#547650','#5e7c52','#698653','#476a44','#718b5e','#536f4a'];
    for (let i = 0; i < 18; i++) {
      const t = .06 + i * .048;
      for (let sign = -1; sign <= 1; sign += 2) {
        const b = stem(t + sign * .009);
        const length = (34 + 154 * Math.sin(t * 3.0) ** .73) * (.85 + random() * .19);
        const dx = sign * length, dy = -40 - 26 * random();
        line(b.x,b.y,b.x+dx,b.y+dy,3.5,'#687748');
        for (let k = 0; k < 16; k++) {
          const h = k / 16; const xx = b.x + dx * h, yy = b.y + dy * h - 11 * Math.sin(h * Math.PI);
          const sprig = (14 + random() * 15) * (1 - h * .55);
          for (let m = 0; m < 5; m++) {
            const a = (random() - .5) * 1.8 - 1.1;
            line(xx,yy,xx + sign * Math.cos(a) * sprig,yy + Math.sin(a) * sprig,2 + 2.2 * random(), needles[Math.floor(random() * needles.length)]);
          }
          if (k % 2 === 0) line(xx,yy,xx+sign*(6+random()*8),yy+6+random()*10,2.4,needles[k % needles.length]);
        }
      }
    }
  } else {
    const shades = ['#355f42','#426e46','#4f794b','#558148','#66874e','#5e8245','#748f50','#8a9f57','#437047'];
    for (let i = 0; i < 8; i++) {
      for (let sign = -1; sign <= 1; sign += 2) {
        const t = .13 + i * .092 + sign * .022;
        const b = stem(t), length = 48 + 106 * Math.sin(t * 3.3) ** .72;
        const dx = sign * length, dy = -35 - 29 * random();
        line(b.x,b.y,b.x+dx,b.y+dy,3.2,'#78834e');
        for (let k = 0; k < 6; k++) {
          const h = .05 + k * .17;
          const px = b.x + dx*h, py = b.y + dy*h;
          for (let j = -1; j <= 1; j += 2) {
            const lx = sign * (.35 + random() * .60), ly = j === 1 ? -.82 - random() * .34 : .37 + random() * .6;
            almondLeaf(px,py,lx,ly,27 + random()*23,9 + random()*6,shades[Math.floor(random()*shades.length)]);
          }
        }
      }
    }
    const tip = stem(.91); almondLeaf(tip.x,tip.y,.06,-1,39,9,'#7e9856');
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  return texture;
}

// A cupped twig, sampled from a transparent branch atlas, remains legible from
// underneath. The longitudinal curve breaks the planar silhouette at the edges.
function spray(batch, root, dir, side, length, width, rise, bow, camber, tint, bank = 0) {
  if (batch.detail > 0) {
    const m=at(root,dir,length*.51);m.y+=rise*.51+bow;
    const t=at(root,dir,length);t.y+=rise;
    const a=at(root,side,-width*.63), b=at(root,side,width*.63);
    const c=at(m,side,-width), d=at(m,side,width);
    const e=at(t,side,-width*.64), f=at(t,side,width*.64);
    c.y+=bank-camber;d.y-=bank+camber;e.y+=bank;f.y-=bank;
    const k=batch.vertex(a,light(tint,.86),0,0);
    batch.vertex(b,light(tint,.86),1,0);
    batch.vertex(c,tint,0,.5);batch.vertex(d,tint,1,.5);
    batch.vertex(e,tint,0,1);batch.vertex(f,tint,1,1);
    batch.connect(k,k+2,k+3,k+1);batch.connect(k+2,k+4,k+5,k+3);
    return;
  }
  let last;
  for (let j = 0; j <= 4; j++) {
    const t = j / 4;
    const mid = at(root, dir, length * t);
    mid.y += rise * t + bow * Math.sin(Math.PI * t);
    const edge = width * (.50 + .50 * Math.sin(t * Math.PI * .78));
    const left = at(mid,side,-edge), right = at(mid,side,edge);
    left.y += bank * t - camber * (.4 + .6 * t);
    right.y -= bank * t + camber * (.4 + .6 * t);
    const col = light(tint, .84 + .18 * t);
    const next = [batch.vertex(left, col, 0, t),batch.vertex(mid, col, .5, t),batch.vertex(right, col, 1, t)];
    if (last) {batch.connect(last[0], next[0], next[1], last[1]);batch.connect(last[1], next[1], next[2], last[2]);}
    last = next;
  }
}

function pineTree(seed, level=0) {
  const random = randomSequence(seed), out = kit(), wood = out.layer('solid'), needles = out.layer('needle');
  needles.detail=level;
  const h = 12.0 + random() * 4.5;
  const lean = polar(random() * TAU).multiplyScalar(.27 + random() * .77);
  const trunk = t => vec(lean.x * t * t, h * t, lean.z * t * t);
  tube(wood, [trunk(0),trunk(.04),trunk(.30),trunk(.68),trunk(.90),trunk(1.01)],
    [.33,.24,.19,.12,.077,.018], [tone(0x605a49),tone(0x766f5d),tone(0x827563),tone(0x837961),tone(0x696e51),tone(0x536244)], 10);
  const angle = random() * TAU;
  const branchBark = tone(0x73725a);
  const layers = [14,11,9][level];
  for (let j = 0; j < layers; j++) {
    const t = (j + .40) / (layers + .25), q = .20 + .79 * t;
    const radius = (.42 + 1.72 * Math.sin(Math.PI * (.15 + t * .83)) ** .87) * (1.10 - .51 * t);
    const arms = j < 3 || level===2 ? 6 : 7;
    for (let k = 0; k < arms; k++) {
      const a = angle + j * .94 + k * TAU / arms + .27 * (random() - .5);
      const dir = polar(a), side = polar(a + Math.PI * .5);
      const root = trunk(q + (random() - .5) * .018), len = radius * (.80 + .35 * random());
      const drop = (.38 + .35 * Math.sin(t * 3)) * (1 - t * .53);
      const joint = at(root,dir,len * .46); joint.y -= drop * .74;
      const end = at(root,dir,len); end.y -= drop;
      if (level<2) tube(wood,[root,joint,end],[.042 * (1 - .58 * t), .021, .009],branchBark,level===0?5:4,false);
      const tip = at(joint,dir,len * .07);
      const bright = tone(0xffffff, .74 + .32 * random());
      spray(needles,at(root,dir,len*.07),dir,side,len*.98, len*(.34+.08*level),-drop*.72,-drop*.41,.18,bright,(random()-.5)*.23);
      if (k%2===0 || level===0) {
        const pendant=at(root,dir,len*.39); pendant.y-=drop*.33;
        spray(needles,pendant,dir,side,len*.53,len*.35,-.48-.26*(1-t),.06,.10,light(bright,.88),.20*(k%2?1:-1));
      }
      // Branchlets rise at their tips, giving the irregular upward brushes of an Araucaria.
      for (let s = level===2 ? 2 : -1; s <= 1; s += 2) {
        const fork = polar(a + s * (.53 + random()*.22));
        spray(needles,tip,fork,polar(Math.atan2(fork.z,fork.x)+Math.PI*.5),len*.53,len*.18,.22 + .24*random(),-.13,.085,light(bright,1.06),s*.19);
      }
    }
  }
  return out;
}

function shadeTree(seed, level=0) {
  const random = randomSequence(seed), out = kit(), wood = out.layer('solid'), leaves = out.layer('almond');
  leaves.detail=level;
  const h = 5.6 + random()*1.7, angle = random()*TAU;
  const shift = polar(angle + .9).multiplyScalar(.24 + random()*.31);
  const trunk = t => vec(shift.x * Math.sin(t*1.7),h*t,shift.z*Math.sin(t*1.7));
  const bark = tone(0x655e4c);
  tube(wood,[trunk(0),trunk(.055),trunk(.33),trunk(.61),trunk(.82),trunk(1)],
    [.34,.245,.205,.15,.105,.031],[light(bark,.86),bark,light(bark,1.13),bark,light(bark,.91),light(bark,.9)],9);
  for (let i=0;i<5;i++) {
    const d = polar(angle + i*1.23);
    const foot = at(trunk(.02),d,.37+random()*.11); foot.y = .016;
    tube(wood,[foot,at(trunk(.045),d,.17),trunk(.13)],[.049,.10,.115],bark,6);
  }
  let count = 0;
  for (let j=0;j<4;j++) {
    const lvl = [.39,.55,.73,.87][j]+(random()-.5)*.048, radius = [2.58,3.12,2.55,1.75][j] * (.85+random()*.27);
    const branches = j===3 ? 5 : 7-level;
    for (let i=0;i<branches;i++) {
      const a = angle + j*1.79 + TAU*i/branches + (random()-.5)*.3;
      const dir=polar(a), side=polar(a+Math.PI*.5), root=trunk(lvl + (random()-.5)*.105);
      const reach = radius * (.79 + .31*random()), rise = .27+random()*.38;
      const elbow=at(root,dir,reach*.44); elbow.y += .36 + reach*.15;
      const tip=at(root,dir,reach*.89); tip.y += rise + .34;
      tube(wood,[root,elbow,tip],[.12*(1-.12*j),.063,.022],bark,7-level);
      for (let s=-1;s<=1;s+=2) {
        const a2 = a + s*(.31 + random()*.23), d2=polar(a2), side2=polar(a2+Math.PI*.5);
        const fork=at(elbow,d2,reach*.43); fork.y += .17+random()*.26;
        if(level<2) tube(wood,[elbow,fork,at(fork,d2,.25)],[.048,.022,.01],light(bark,.92),5,false);
        const w = .50 + random()*.26 + .11*level, tint=tone(0xffffff,.71+.35*random());
        spray(leaves,at(elbow,d2,.04),d2,side2,reach*.66,w,.34+.24*random(),.22,.12,tint,(random()-.5)*.32);
        for (let m=level===2?0:-1; m <= (level===2?0:1); m+=level===1?2:1) {
          const a3=a2+m*(.53 + .12*random()), d3=polar(a3), s3=polar(a3+Math.PI*.5);
          const origin=m===0?fork:at(elbow,d2,reach*.25);
          spray(leaves,origin,d3,s3,.94+.53*random(),.46+.28*random(),(m===0?.48:.13)+.52*random(),.28,.17,light(tint,1.03),(m*.23 + (random()-.5)*.52));
        }
        if(level<2){
          // Outer branches of the canopy sag and turn edge-on to the wind.
          const hanging=at(fork,d2,.24); hanging.y+=.24;
          spray(leaves,hanging,d2,side2,.55+.38*random(),.54+.19*random(),-.51-.21*random(),.10,.18,light(tint,.93),s*.31);
        }
      }
      // A few clusters grow upright and fill the shadows between crown tiers.
      if ((count++ & 1) === 0) spray(leaves,at(elbow,dir,-.2),side,dir,1.02,.68,1.32,.10,.16,tone(0xffffff,.73+.19*random()),.23);
    }
  }
  return out;
}

// A few concave, irregular foliage lobes retain a readable mass from a distance.
// Close geometry adds tapering, cupped leaf silhouettes on all sides.
function bushCrown(batch, center, width, height, depth, tint, phase, detail) {
  const rings=[], cols=detail===0?11:detail===1?9:7, rows=detail===2?4:5;
  for(let j=0;j<=rows;j++){
    const lat=(j/rows-.5)*Math.PI, yy=Math.sin(lat), ring=[];
    for(let i=0;i<cols;i++){
      const a=TAU*i/cols+.14*Math.sin(j*1.2+phase);
      const xx=Math.cos(lat)*Math.cos(a), zz=-Math.cos(lat)*Math.sin(a);
      const f=1+.17*Math.sin(xx*4.4+yy*3.1+phase)*Math.sin(zz*3.8-yy*4.3+phase)+.085*Math.sin(zz*8.6+xx*3.4+phase);
      const d=.67+.22*(yy*.5+.5)+.14*Math.sin(xx*3.2+zz*6.4+yy*2.3+phase);
      ring.push(batch.vertex(vec(center.x+width*f*xx,center.y+height*f*yy,center.z+depth*f*zz),light(tint,d)));
    }
    if(j)for(let i=0;i<cols;i++){
      const k=(i+1)%cols;batch.connect(rings[j-1][i],rings[j-1][k],ring[k],ring[i]);
    }
    rings.push(ring);
  }
}

function smallLeaf(batch, start, direction, side, length, width, tint) {
  const tip=at(start,direction,length), stem=batch.vertex(start,light(tint,.76));
  const mid=at(start,direction,length*.44), ridge=mid.clone();ridge.y+=width*.34;
  const left=batch.vertex(at(mid,side,width),light(tint,.95));
  const center=batch.vertex(ridge,light(tint,1.10));
  const right=batch.vertex(at(mid,side,-width),light(tint,.84));
  const end=batch.vertex(tip,light(tint,1.04));
  batch.indices.push(stem,left,center,stem,center,right,left,end,center,center,end,right);
}

function grassMound(batch, random, profile, level) {
  const gold=profile===1, angle=random()*TAU;
  const pads=[vec(-.27,0,.06),vec(.24,0,.18),vec(.10,0,-.25),vec(-.39,0,-.20)];
  const count=[30,17,8][level];
  const palette=gold?[0x9c9159,0xac9a60,0xc6ad73,0x89905c,0xaa995e,0xbfad76]:
    [0x78865a,0x899971,0x647c59,0x9c9e74,0x7b906b,0xadac87];
  for(let j=0;j<pads.length;j++){
    const base=pads[j],h=(j===3?.39:.66)*(.85+random()*.45)*(gold?1:.85);
    for(let i=0;i<count;i++){
      const a=angle+i*2.3999+j*1.7+random()*.33;
      const dir=polar(a),side=polar(a+Math.PI*.5),t=random();
      const root=at(base,dir,.03+random()*.09);root.y=-.035;
      const reach=(.13+.51*t)*(j===3?.67:1);
      const wid=(.011+.011*random())*(level+1);
      const peak=h*(1.07-.40*t)*(.84+random()*.28);
      const col=tone(palette[Math.floor(random()*palette.length)],.92+random()*.18);
      const id=batch.vertex(at(root,side,-wid*.21),light(col,.37));
      batch.vertex(at(root,side,wid*.21),light(col,.42));
      const mid=at(root,dir,reach*.24);mid.y+=peak*.65;
      batch.vertex(at(mid,side,-wid),light(col,.73));batch.vertex(at(mid,side,wid),light(col,.88));
      const knuckle=at(root,dir,reach*.72);knuckle.y+=peak;
      batch.vertex(at(knuckle,side,-wid*.58),col);batch.vertex(at(knuckle,side,wid*.58),light(col,1.12));
      const tip=at(root,dir,reach);tip.y+=peak*(.98-.32*t);
      batch.vertex(tip,light(col,1.07));
      batch.connect(id,id+2,id+3,id+1);batch.connect(id+2,id+4,id+5,id+3);batch.indices.push(id+4,id+6,id+5);
    }
    if(level===2)continue;
    const florets=gold ? 7 : 3;
    for(let i=0;i<florets-level;i++){
      const a=TAU*random(),dir=polar(a),side=polar(a+Math.PI*.5);
      const root=at(base,dir,.10*random()), peak=at(root,dir,.11+.21*random());
      peak.y=h*(1.21+random()*.44);const joint=mix(root,peak,.64);joint.y+=.09;
      const color=tone(gold?0xb9a16b:0xa7a979);
      tube(batch,[root,joint,peak],[.0065,.0045,.003],color,3,false);
      for(let k=0;k<(level?4:8);k++){
        const p=mix(joint,peak,.21+.70*k/(level?4:8)),sg=(k%2?1:-1);
        const d=at(side.clone().multiplyScalar(sg*.58),up,.55+random()*.20).normalize();
        smallLeaf(batch,p,d,dir,.035+.037*random(),.009+.004*random(),light(color,1.21));
      }
    }
  }
}

function coastalScrub(seed, level=0) {
  const out=kit(),batch=out.layer('scrub'),random=randomSequence(seed),profile=seed%7;
  if(profile<2){grassMound(batch,random,profile,level);return out;}
  const narrow=profile===2||profile===5;
  const width=[0,0,.83,.95,.68,1.08,.91][profile];
  const height=[0,0,1.63,.83,1.02,1.39,1.13][profile];
  const baseColor=[0,0,0x657552,0x606f3f,0x677c49,0x778263,0x607d51][profile];
  const detailColor=[0,0,0x92a579,0x849552,0x829e5e,0x9eaa83,0x89aa71][profile];
  const heads=profile===3?6:5,angle=random()*TAU, wood=tone(narrow?0x827966:0x766a4a);
  for(let j=0;j<heads;j++){
    const central=j===heads-1, a=angle+j*2.39996+.29*random(), dir=polar(a);
    const radius=central?.03:width*(.41+random()*.19);
    const cz=at(vec(),dir,radius);cz.y=height*(central?.72:.52+random()*.12);
    const w=width*(central?.50:.42+random()*.14),dy=height*(central?.26:.29);
    const phase=random()*TAU, tint=tone(baseColor,.82+random()*.25);
    bushCrown(batch,cz,w,dy,w*(.85+.2*random()),tint,phase,level);
    if(level===0){
      const stem=at(vec(),dir,.05);stem.y=-.04;
      const joint=at(cz,dir,-radius*.32);joint.y*=.49;
      tube(batch,[stem,joint,cz],[.028,.020,.008],wood,5,false);
    }
    const sprays=[9,5,2][level];
    for(let k=0;k<sprays;k++){
      const heading=a+2.39996*k+(random()-.5)*.63;
      const outward=polar(heading),side=polar(heading+Math.PI*.5);
      const m=.18+.77*random(), surface=Math.sqrt(1-m*m);
      const root=at(cz,outward,w*surface*.80);root.y+=dy*(m-.16);
      const direction=at(outward,up,.30+.85*m).normalize();
      const reach=(.15+.20*random())*(narrow?1.10:.86)*(level===2?1.25:1);
      const hue=tone(detailColor,.77+.42*random());
      const pairs=[5,3,2][level];
      for(let i=0;i<pairs;i++){
        const t=(i+.36)/pairs,point=at(root,direction,reach*t);
        for(const sg of [-1,1]){
          const d=at(direction.clone().multiplyScalar(.38+.13*random()),side,sg*(.51+.25*random()));
          d.y+=.04+.27*random();d.normalize();
          const len=(narrow?.105:.089)*(.68+.61*random())*(1+.25*level);
          smallLeaf(batch,point,d,outward,len,(narrow?.018:.033)*(.88+.28*random())*(1+.28*level),light(hue,.83+.25*random()));
        }
      }
    }
  }
  return out;
}

function streetLight() {
  const out=kit(), solid=out.layer('solid'), metal=out.layer('metal');
  const galvanized=tone(0x748682), graphite=tone(0x445451);
  tube(solid,[vec(0,-.045,0),vec(0,.12,0),vec(0,.20,0)],[.252,.252,.188],tone(0xaca899),10);
  tube(metal,[vec(0,.12,0),vec(0,.43,0),vec(0,.52,0),vec(0,5.55,0)],[.145,.145,.105,.072],galvanized,12);
  for (const x of [-.13,.13]) for(const z of [-.13,.13]) rod(metal,vec(x,.13,z),vec(x,.165,z),.018,graphite,6);
  tube(metal,[vec(0,5.41,0),vec(.04,5.7,0),vec(.20,5.91,0),vec(.5,6.03,0),vec(.82,6.08,0),vec(1.22,6.04,0)],
    [.076,.074,.070,.063,.054,.043],galvanized,8);
  oval(metal,vec(1.38,6.015,0),vec(.46,.10,.175),graphite,5,14,-.04);
  oval(out.layer('lamp'),vec(1.40,5.963,0),vec(.35,.026,.13),tone(0xffedc9),4,12,-.04);
  box(metal,.095,1.03,0,.019,.28,.085,graphite);
  return out;
}

function bollard(seed) {
  const out=kit(), solid=out.layer('solid'), metal=out.layer('metal');
  const c=tone(seed%2 ? 0xd8d2bd : 0xc5bfad);
  tube(solid,[vec(0,-.06,0),vec(0,.11,0),vec(0,.77,0),vec(0,.83,0)],[.131,.132,.111,.083],
    [light(c,.75),c,light(c,1.04),c],9);
  tube(metal,[vec(0,.56,0),vec(0,.605,0)],[.12,.119],tone(0x605e53),9,false);
  tube(solid,[vec(0,.607,0),vec(0,.67,0)],[.119,.118],tone(0xe9e0c7),9,false);
  return out;
}

function bench() {
  const out=kit(), solid=out.layer('solid'), metal=out.layer('metal');
  const wood=[0x9c714b,0x946b45,0xa57950,0xab8058].map(c=>tone(c)), frame=tone(0x53635f);
  for(let i=0;i<5;i++) box(solid,0,.49,-.24+i*.108,1.93,.052,.094,wood[i%4]);
  for(let i=0;i<3;i++) box(solid,0,.66+i*.126,-.23-i*.023,1.93,.105,.053,wood[(i+1)%4]);
  for(const x of [-.68,.68]) {
    rod(metal,vec(x,.06,.22),vec(x,.46,.12),.037,frame);
    rod(metal,vec(x,.06,-.23),vec(x,.93,-.32),.037,frame);
    rod(metal,vec(x,.46,-.26),vec(x,.46,.225),.035,frame);
    for(const z of [-.23,.22]) box(metal,x,.045,z,.16,.054,.14,frame);
  }
  for(const x of [-.91,.91]) tube(metal,[vec(x,.46,.18),vec(x,.64,.18),vec(x,.69,.12),vec(x,.69,-.12),vec(x,.63,-.22)],[.022,.022,.022,.022,.022],frame,6);
  return out;
}

function rock(seed) {
  const out=kit(), geometry=out.layer('solid'), random=randomSequence(seed);
  const colors=[0x887e6d,0x7a7869,0x8b8776,0x887c6a,0x73746a];
  const base=tone(colors[seed % colors.length]), rows=7, cols=13, rings=[];
  const phase=random()*TAU, width=1.0+random()*.35, depth=.74+random()*.31, height=.69+random()*.44;
  for (let j=0;j<=rows;j++) {
    const p=(j/rows-.5)*Math.PI, ring=[];
    for(let k=0;k<cols;k++) {
      const a=TAU*k/cols+.065*Math.sin(j*.89+k*1.3), cp=Math.cos(p);
      const ux=cp*Math.cos(a), uz=-cp*Math.sin(a), uy=Math.sin(p);
      const noise=.074*Math.sin(ux*4.1+uz*2.3+uy*6+phase)+.052*Math.sin(ux*8.5+uz*5.3-uy*2+phase)+.025*Math.cos(ux*16+uz*11);
      const r=1+noise;
      const x=ux*r*width+.12*uy;
      const z=uz*r*depth+.07*uy;
      const y=(uy*r*.61+.36+ux*.1-uz*.068)*height;
      const shade=.76+.19*(uy*.5+.5)+.14*(noise/.15)+.045*Math.sin(a*2.2+phase+uy*17);
      ring.push(geometry.vertex(vec(x,y,z),light(base,shade)));
    }
    if(j) for(let k=0;k<cols;k++) {
      const n=(k+1)%cols;
      geometry.connect(rings[j-1][k],rings[j-1][n],ring[n],ring[k]);
    }
    rings.push(ring);
  }
  return out;
}

function boat(seed) {
  const out=kit(), hull=out.layer('hull'), hard=out.layer('solid'), steel=out.layer('metal'), random=randomSequence(seed);
  const sideColor=tone(seed%3===0 ? 0x415b6a : 0xe4dfc9), antifouling=tone(0x55483e), white=tone(0xe6e3d5);
  const array=[
    [-3.65,.68,.05,.80],[-3.22,.93,-.38,.85],[-2.39,1.20,-.67,.85],[-1.25,1.32,-.82,.84],
    [.37,1.30,-.86,.86],[1.60,1.12,-.77,.89],[2.53,.85,-.59,.95],[3.35,.46,-.24,1.03],[4.0,.033,.36,1.14]
  ];
  const bands=array.map(([z,w,d,y])=>[
    vec(-w,y,z),vec(-w*.98,y-.12,z),vec(-w*.92,.125,z),vec(-w*.84,-.05+Math.max(0,d)*.60,z),
    vec(-w*.57,d*.70,z),vec(0,d,z),vec(w*.57,d*.70,z),vec(w*.84,-.05+Math.max(0,d)*.60,z),
    vec(w*.92,.125,z),vec(w*.98,y-.12,z),vec(w,y,z)
  ]);
  for(let i=0;i<bands.length-1;i++) {
    const a=bands[i],b=bands[i+1];
    for(let j=0;j<a.length-1;j++) {
      const color = j===0 || j===9 ? white : j===2 || j===7 ? tone(0x345466) : j>2 && j<7 ? antifouling : sideColor;
      hull.quad(a[j],b[j],b[j+1],a[j+1],color);
    }
    hard.quad(a[0],b[0],b[10],a[10],tone(0xd9d6c4));
  }
  for (const i of [0,bands.length-1]) {
    const p=bands[i];
    for(let j=0;j<5;j++) hull.quad(p[j],p[j+1],p[9-j],p[10-j],i===0?sideColor:white);
  }
  for(const sign of [-1,1]) {
    const edge=array.map(([z,w,,y])=>vec(sign*w,y+.025,z));
    tube(hard,edge,.025,tone(0x937d61),5);
    const life=edge.map(p=>p.clone().add(vec(0,.49,0)));
    tube(steel,life,.012,tone(0xb3c4bf),4,false);
    const middle=edge.map(p=>p.clone().add(vec(0,.27,0)));
    tube(steel,middle,.007,tone(0xa6b6aa),4,false);
    for(const k of [0,2,4,6,8]) rod(steel,edge[k],life[k],.017,tone(0xacbab6),5);
  }
  box(hard,0,.90,-2.15,1.29,.10,1.52,tone(0x997f60));
  for(const x of [-.66,.66]) {
    box(hard,x,1.02,-2.09,.28,.19,1.50,tone(0xcccebf));
    box(hard,x,1.16,-2.14,.25,.08,1.40,tone(0xa5957e));
  }
  // A low faceted cabin, with dark panoramic windows set into the coaming.
  const cabA=[vec(-.84,.86,-1.36),vec(.84,.86,-1.36),vec(.74,.86,1.55),vec(-.74,.86,1.55)];
  const cabB=[vec(-.65,1.43,-1.20),vec(.65,1.43,-1.20),vec(.53,1.27,1.31),vec(-.53,1.27,1.31)];
  for (let i=0;i<4;i++) hard.quad(cabA[i],cabA[(i+1)%4],cabB[(i+1)%4],cabB[i],white);
  hard.quad(cabB[0],cabB[1],cabB[2],cabB[3],white);
  for(const s of [-1,1]) {
    const port=(y,z)=> {
      const t=(z+1.36)/2.91, f=(y-.86)/(.56-.14*t);
      return vec(s*(.848-.10*t-(.19+.02*t)*f+.008),y,z);
    };
    for(const [z0,z1] of [[-.96,-.32],[-.21,.38],[.5,1.03]]) {
      hard.quad(port(1.02,z0),port(1.02,z1),port(1.21,z1-.05),port(1.23,z0),tone(0x37515b));
    }
  }
  box(hard,0,1.37,.64,.52,.059,.74,tone(0xaabac0));
  const mast=vec(0,1.24,.42), rise=8.1+random()*.9, top=vec(0,rise,.39);
  tube(steel,[mast,top],[.064,.038],tone(0xc2c8bd),8);
  const mastFoot=vec(0,1.97,.42), boomEnd=vec(0,1.93,-2.83);
  rod(steel,mastFoot,boomEnd,.055,tone(0xb8bcb2),7);
  const navy=tone(seed%2===0 ? 0x405d70 : 0x777b6c), cable=tone(0xa6b4ad);
  if(seed%4===0) {
    const reef=vec(.10,rise*.73,.39), clew=vec(.02,2.14,-2.50);
    const battens=12;
    for(let j=0;j<battens;j++) {
      const t0=j/battens,t1=(j+1)/battens;
      const lo=mix(mastFoot,reef,t0),hi=mix(mastFoot,reef,t1);
      const le=mix(clew,reef,t0),he=mix(clew,reef,t1);
      const lm=mix(lo,le,.52),hm=mix(hi,he,.52);
      lm.x+=.21*(1-t0); hm.x+=.21*(1-t1);
      hard.quad(lo,lm,hm,hi,light(white,.94+(j%2)*.045));
      hard.quad(lm,le,he,hm,light(white,.97+(j%2)*.035));
    }
  } else {
    const folds=[];
    for(let q=0;q<9;q++) folds.push(vec(.04*Math.sin(q*2),2.04+.025*Math.cos(q),.32-q*.36));
    tube(hard,folds,folds.map((_,k)=>.10+.035*Math.sin(Math.PI*k/8)),navy,8);
    for(let i=0;i<7;i++) tube(hard,[vec(0,2.04,.15-i*.38),vec(0,2.04,.11-i*.38)],.14,tone(0xbdc7bf),7,false);
  }
  for(const p of [vec(0,1.11,3.77),vec(0,.90,-3.36),vec(-1.18,.90,.12),vec(1.18,.90,.12)]) rod(steel,top,p,.009,cable,4);
  for(const s of [-1,1]) {
    const spread=vec(s*1.05,rise*.63,.42);
    rod(steel,vec(0,rise*.64,.42),spread,.021,cable);
    rod(steel,spread,vec(s*1.15,.87,-.1),.008,cable,4);
    for(const z of [-2.57,-2.20]) rod(steel,vec(s*.73,1.06,z),vec(s*.73,2.02,z-.12),.019,cable);
  }
  box(hard,0,2.05,-2.45,1.65,.074,.89,navy);
  // Stern flag and short lifeline stanchions preserve the silhouette from shore.
  rod(steel,vec(-.48,.86,-3.42),vec(-.55,1.79,-3.52),.016,cable,5);
  for(let k=0;k<3;k++) {
    const a=vec(-.54+(k/3)*.32,1.74,-3.52-(k/3)*.36), b=vec(-.54+((k+1)/3)*.32,1.74,-3.52-((k+1)/3)*.36);
    hard.quad(a,b,at(b,up,-.19),at(a,up,-.19),tone([0x375779,0xe4dfd2,0xc95f52][k]));
  }
  return out;
}

function villa(seed) {
  const out=kit(), wall=out.layer('solid'), roof=out.layer('metal'), trim=out.layer('hull');
  const random=randomSequence(seed), w=8.0+random()*1.8, d=5.65+random()*.93, h=2.96+random()*.37;
  const plaster=tone([0xd2cbb2,0xc5cabe,0xd8c8ac,0xc5c5ab][seed%4]), cream=tone(0xe5dfca);
  const timber=tone(0x948469), shade=tone(0x4b625c), glass=tone(0x4d6970);
  const roofing=tone([0xab7050,0x8b9d9a,0xa98e74,0x9fa9a1][seed%4]);
  box(wall,0,.16,.2,w+.32,.33,d+.9,tone(0xa7a390));
  box(wall,0,h*.5+.19,0,w,h,d,plaster);
  box(trim,0,h+.18,0,w+.1,.15,d+.09,cream);
  const x=w/2+.51, z=d/2+.52, eave=h+.23, ridge=eave+1.46, ridgeX=x-z*.83;
  const A=vec(-x,eave,-z),B=vec(x,eave,-z),C=vec(x,eave,z),D=vec(-x,eave,z),E=vec(-ridgeX,ridge,0),F=vec(ridgeX,ridge,0);
  roof.quad(A,B,F,E,roofing); roof.quad(D,E,F,C,light(roofing,1.02));
  roof.tri(A,E,D,light(roofing,.95)); roof.tri(B,C,F,light(roofing,1.05));
  for(const [a,b] of [[A,B],[B,C],[C,D],[D,A],[A,E],[D,E],[B,F],[C,F],[E,F]]) rod(roof,a,b,.045,light(roofing,.88),7);
  // Corrugated metal seam highlights, aligned with the hip lines.
  for(let xx=-x+.24; xx<x-.07; xx+=.33) {
    const inset=Math.max(0,Math.abs(xx)-ridgeX), stopZ=inset*z/(x-ridgeX);
    for(const sign of [-1,1]) {
      const y=eave+(1-stopZ/z)*(ridge-eave);
      rod(roof,vec(xx,eave+.012,sign*z),vec(xx,y+.011,sign*stopZ),.011,light(roofing,1.09),4);
    }
  }
  const front=d/2+.012;
  box(wall,0,.30,front+.85,w+.40,.16,1.67,timber);
  box(trim,0,eave-.36,front+1.50,w+.71,.13,.135,cream);
  const p0=vec(-w/2-.4,eave-.04,front-.09),p1=vec(w/2+.4,eave-.04,front-.09);
  const p2=vec(w/2+.4,eave-.32,front+1.69),p3=vec(-w/2-.4,eave-.32,front+1.69);
  roof.quad(p3,p2,p1,p0,roofing);
  for(const px of [-w/2,-w*.17,w*.17,w/2]) {
    box(trim,px,(eave+.02)*.5,front+1.39,.119,eave-.63,.119,cream);
    for(const sg of [-1,1]) rod(trim,vec(px,eave-.73,front+1.39),vec(px+sg*.32,eave-.38,front+1.39),.035,cream,5);
  }
  for(let i=0;i<4;i++) {
    const px=-w*.38+i*w*.253;
    if(i===1) {
      box(trim,px,1.31,front+.037,1.04,2.12,.10,cream);
      box(wall,px,1.29,front+.10,.87,2.02,.06,tone(0x718278));
      box(trim,px,1.57,front+.14,.66,.92,.032,glass);
    } else {
      box(trim,px,1.65,front+.04,1.34,1.20,.10,cream);
      box(trim,px,1.66,front+.107,1.15,1.00,.036,glass);
      box(trim,px,1.65,front+.13,.04,.99,.047,cream);
      for(const dx of [-.84,.84]) {
        box(wall,px+dx,1.66,front+.055,.27,1.22,.10,shade);
        for(let k=0;k<6;k++) box(wall,px+dx,1.21+k*.168,front+.124,.24,.039,.05,light(shade,1.13));
      }
    }
  }
  for(const sg of [-1,1]) for(const pz of [-d*.27,d*.26]) {
    box(trim,sg*(w*.5+.032),1.72,pz,.11,1.08,1.26,cream);
    box(trim,sg*(w*.5+.101),1.72,pz,.04,.91,1.08,glass);
    box(trim,sg*(w*.5+.132),1.72,pz,.03,.91,.04,cream);
  }
  for(const sg of [-1,1]) {
    for (const y of [.57,.96]) box(trim,sg*w*.33,y,front+1.395,w*.31,.052,.050,cream);
    for(let j=0;j<6;j++) box(trim,sg*(w*.19+.11+j*w*.05),.75,front+1.39,.036,.43,.04,cream);
  }
  for(let j=0;j<2;j++) box(wall,-w*.13,.09+j*.08,front+1.98-j*.13,1.55,.15,.28,plaster);
  return out;
}

const kinds = {
  palms:    {build:palm, variants:4, seed:105},
  pines:    {build:pineTree, variants:3, seed:347},
  broadleaf:{build:shadeTree, variants:4, seed:853},
  scrub:    {build:coastalScrub, variants:7, seed:41},
  lamps:    {build:streetLight, variants:1, seed:0},
  boats:    {build:boat, variants:4, seed:491},
  boulders: {build:rock, variants:6, seed:127},
  benches:  {build:bench, variants:1, seed:0},
  bollards: {build:bollard, variants:2, seed:50},
  villas:   {build:villa, variants:4, seed:531}
};

function addWind(material, clock, strength, basal = false) {
  material.onBeforeCompile = shader => {
    shader.uniforms.uCoastWindTime = clock;
    shader.vertexShader = 'uniform float uCoastWindTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 windPlace = instanceMatrix[3].xz + modelMatrix[3].xz;
        float windPhase = 0.028 * windPlace.x + 0.023 * windPlace.y;
        float crown = ${basal ? 'clamp(position.y / 1.5, 0.0, 1.15)' : 'clamp((position.y - 2.4) / 7.5, 0.0, 1.15)'};
        float breeze = sin(uCoastWindTime * 0.79 + windPhase + position.z * 0.38)
          + 0.34 * sin(uCoastWindTime * 1.47 + 2.73 * windPhase + position.x * 1.08);
        transformed.x += ${strength.toFixed(4)} * crown * breeze;
        transformed.z += ${(strength*.57).toFixed(4)} * crown * sin(uCoastWindTime * .71 + windPhase + position.y * .27);
      #endif`);
  };
  material.customProgramCacheKey = () => 'cote-wind-' + strength + (basal?'low':'tall');
}

function makeMaterials(clock) {
  const pineTexture = leafAtlas('pine'), almondTexture = leafAtlas('almond');
  const common = {vertexColors:true, side:THREE.DoubleSide};
  const standard = props => new THREE.MeshStandardMaterial({...common, ...props});
  const materials = {
    solid:standard({roughness:.84,metalness:.018}),
    metal:standard({roughness:.52,metalness:.49}),
    hull:standard({roughness:.45,metalness:.14}),
    scrub:standard({roughness:.86,metalness:.008,emissive:0x181c0a,emissiveIntensity:.24}),
    frond:standard({roughness:.68,metalness:.008,emissive:0x17200d,emissiveIntensity:.32}),
    needle:standard({map:pineTexture,color:pineTexture ? 0xffffff : 0x57794f,alphaTest:.28,roughness:.89,emissive:0x17251a,emissiveIntensity:.28}),
    almond:standard({map:almondTexture,color:almondTexture ? 0xffffff : 0x678750,alphaTest:.31,roughness:.83,emissive:0x192214,emissiveIntensity:.28}),
    lamp:standard({roughness:.39,metalness:.02,emissive:0xffcd83,emissiveIntensity:.82})
  };
  const depths = {};
  for (const [key, strength] of [['scrub',.028],['frond',.077],['needle',.083],['almond',.102]]) {
    const mat=materials[key];
    mat.shadowSide=THREE.DoubleSide;
    const shadowMat = new THREE.MeshDepthMaterial({
      depthPacking:THREE.RGBADepthPacking,side:THREE.DoubleSide,map:mat.map,alphaTest:mat.alphaTest
    });
    addWind(mat,clock,strength,key==='scrub');
    addWind(shadowMat,clock,strength,key==='scrub');
    depths[key]=shadowMat;
  }
  return {materials, depths, textures:[pineTexture,almondTexture]};
}

function placementMatrix(dummy, item, time, phase) {
  dummy.position.set(item.x,item.y || 0,item.z);
  dummy.scale.setScalar(item.scale == null ? 1 : item.scale);
  dummy.rotation.set(0,item.yaw || 0,0,'YXZ');
  if (time !== null) {
    dummy.position.y += Math.sin(time*.72+phase)*.032;
    dummy.rotation.z = Math.sin(time*.50+phase)*.014;
    dummy.rotation.x = Math.cos(time*.65+phase)*.006;
  }
  dummy.updateMatrix();
  return dummy.matrix;
}

/**
 * Creates meter-scaled coastal assets and instanced spatial batches. Positions
 * mark the ground (or waterline). A lamp reaches toward local +X; the veranda
 * side, a bench's front, and a boat's bow face local +Z.
 */
export function createScenery(scene, placements = {}) {
  const group = new THREE.Group();
  group.name = 'Promenade de la Côte Blanche';
  const clock={value:0}, {materials,depths,textures}=makeMaterials(clock);
  const dummy=new THREE.Object3D(), boatBatches=[], geometries=new Set();
  const palette=Object.keys(kinds);
  for (const key of palette) {
    const items=placements[key];
    if (!items || items.length===0) continue;
    const setting=kinds[key], random=randomSequence(48611+setting.seed);
    const canopy=['palms','pines','broadleaf','scrub'].includes(key);
    const sectorWidth=key==='scrub'?85:canopy?100:150;
    const bins=new Map(), prototypes=new Map();
    for(let i=0;i<items.length;i++) {
      const item=items[i];
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
      const variant=Math.floor(random()*setting.variants);
      const sector=items.length<25&&!canopy ? 'one' : Math.floor(item.x/sectorWidth)+','+Math.floor(item.z/sectorWidth);
      const id=variant+'_'+sector;
      if (!bins.has(id)) bins.set(id,{variant, items:[]});
      bins.get(id).items.push(item);
    }
    for (const bin of bins.values()) {
      const phases = bin.items.map(p=>p.x*.15+p.z*.034);
      const anchor=vec();
      if (canopy) {
        for (const p of bin.items) anchor.add(vec(p.x,p.y||0,p.z));
        anchor.divideScalar(bin.items.length);
      }
      const lod=canopy?new THREE.LOD():null;
      if (lod) {
        lod.position.copy(anchor);
        lod.name=key+'_'+bin.variant+'_distance';
        group.add(lod);
      }
      for(let level=0;level<(canopy?3:1);level++) {
        const protoId=bin.variant+'_'+level;
        if (!prototypes.has(protoId)) {
          const proto=setting.build(setting.seed+bin.variant*47,level);
          const parts=[];
          for (const [layer,geom] of proto.data) {
            const geometry=geom.build();
            geometry.name=key+'_'+bin.variant+'_'+layer+'_'+level;
            geometries.add(geometry);
            parts.push([layer,geometry]);
          }
          prototypes.set(protoId,parts);
        }
        const renderGroup=lod?new THREE.Group():group;
        if (lod) lod.addLevel(renderGroup,(key==='scrub'?[0,77,175]:[0,118,290])[level],.10);
        for (const [layer,geom] of prototypes.get(protoId)) {
          const mesh = new THREE.InstancedMesh(geom,materials[layer],bin.items.length);
          mesh.name = geom.name;
          mesh.castShadow = layer!=='lamp' && level<2;
          mesh.receiveShadow = true;
          if (depths[layer]) mesh.customDepthMaterial=depths[layer];
          for(let i=0;i<bin.items.length;i++) {
            const matrix=placementMatrix(dummy,bin.items[i],null,0);
            matrix.elements[12]-=anchor.x;
            matrix.elements[13]-=anchor.y;
            matrix.elements[14]-=anchor.z;
            mesh.setMatrixAt(i,matrix);
          }
          mesh.instanceMatrix.needsUpdate=true;
          mesh.computeBoundingSphere();
          if (key==='boats') {
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            boatBatches.push({mesh,items:bin.items,phases});
          }
          renderGroup.add(mesh);
        }
      }
    }
  }
  scene.add(group);
  let lastBoatTime=-Infinity;
  return {
    group,
    update(elapsedSeconds) {
      if (!Number.isFinite(elapsedSeconds)) return;
      clock.value=elapsedSeconds;
      if (Math.abs(elapsedSeconds-lastBoatTime)<1/25) return;
      lastBoatTime=elapsedSeconds;
      for(const {mesh,items,phases} of boatBatches) {
        for(let i=0;i<items.length;i++) mesh.setMatrixAt(i,placementMatrix(dummy,items[i],elapsedSeconds,phases[i]));
        mesh.instanceMatrix.needsUpdate=true;
      }
    },
    dispose() {
      scene.remove(group);
      group.traverse(mesh=>{if (mesh.isInstancedMesh) mesh.dispose?.();});
      geometries.forEach(g=>g.dispose());
      Object.values(materials).forEach(m=>m.dispose());
      Object.values(depths).forEach(m=>m.dispose());
      textures.forEach(t=>t?.dispose());
    }
  };
}
