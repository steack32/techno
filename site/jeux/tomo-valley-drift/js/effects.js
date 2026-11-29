import * as THREE from 'three';

const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const smooth = (a, b, x) => {
  const s = clamp((x - a) / (b - a));
  return s * s * (3 - 2 * s);
};
const TAU = Math.PI * 2;


function randomSource(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function cell(x, y, seed) {
  let v = Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801) ^ seed;
  v = Math.imul(v ^ (v >>> 15), 2246822519);
  return ((v ^ (v >>> 13)) >>> 0) / 4294967295;
}

function noise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const u = smooth(0, 1, x - ix), v = smooth(0, 1, y - iy);
  const a = cell(ix, iy, seed), b = cell(ix + 1, iy, seed);
  const c = cell(ix, iy + 1, seed), d = cell(ix + 1, iy + 1, seed);
  return a + (b - a) * u + ((c - a) * (1 - u) + (d - b) * u) * v;
}

function dataTexture(pixels, w, h) {
  const texture = new THREE.DataTexture(pixels, w, h, THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function buildTread() {
  const w = 128, h = 256, pixels = new Uint8Array(w * h * 4);
  const random = randomSource(93064);
  for (let y = 0; y < h; y++) {
    const phase = TAU * y / h;
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const grain = random();
      const along = noise(u * 11 + 2 * Math.cos(phase), 4 * Math.sin(phase), 218);
      const shoulder = smooth(0.005, 0.12, Math.min(u, 1 - u) + (along - 0.5) * 0.08);
      const groove = Math.pow(0.5 + 0.5 * Math.cos(TAU * (u * 4.95 + 0.033 * Math.sin(phase * 3))), 11);
      const block = Math.pow(0.5 + 0.5 * Math.cos(phase * 13 + 28 * Math.abs(u - 0.5)), 9);
      const stripe = shoulder * (0.73 + 0.17 * along + 0.1 * grain) * (1 - 0.32 * groove - 0.13 * block);
      const p = (y * w + x) * 4;
      pixels[p] = Math.round(255 * stripe);
      pixels[p + 1] = pixels[p + 2] = pixels[p];
      pixels[p + 3] = 255;
    }
  }
  const texture = dataTexture(pixels, w, h);
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// Each wheel leaves independent quads. Wrapping or leaving the road never joins remote sections.
function makeRubber(scene, vehicle) {
  const capacity = 8192, positions = new Float32Array(capacity * 12);
  const texcoords = new Float32Array(capacity * 8), inks = new Float32Array(capacity * 4);
  const indices = new Uint16Array(capacity * 6);
  for (let i = 0; i < capacity; i++) {
    const k = 4 * i;
    indices.set([k, k + 1, k + 2, k + 2, k + 1, k + 3], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  const dynamic = (array, count) => new THREE.BufferAttribute(array, count).setUsage(THREE.DynamicDrawUsage);
  const pos = dynamic(positions, 3), uv = dynamic(texcoords, 2), ink = dynamic(inks, 1);
  geometry.setAttribute('position', pos);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('ink', ink);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {rubber: {value: null}}]),
    fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `
      attribute float ink;
      varying float strength;
      varying vec2 treadUv;
      #include <fog_pars_vertex>
      void main() {
        strength = ink;
        treadUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D rubber;
      varying float strength;
      varying vec2 treadUv;
      #include <fog_pars_fragment>
      void main() {
        float coverage = texture2D(rubber, treadUv).r * strength;
        gl_FragColor = vec4(.008, .0095, .0105, coverage);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  material.uniforms.rubber.value = buildTread();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Gomme déposée au freinage';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  scene.add(mesh);
  const paths = [-1, 1].map(() => ({active: false, x: 0, y: 0, z: 0, nx: 0, nz: 0, strength: 0, v: 0}));
  let cursor = 0, count = 0;

  function writeWheel(path, x, y, z, rightX, rightZ, strength) {
    const dx = x - path.x, dz = z - path.z, d = Math.hypot(dx, dz);
    if (!path.active || d > 6.5 || Math.abs(y - path.y) > 1.7) {
      Object.assign(path, {active: true, x, y, z, nx: rightX * 0.125, nz: rightZ * 0.125, strength: 0, v: 0});
      return false;
    }
    if (d < 0.16) return false;
    // Width follows the path of the contact patch, including sideways movement in a hairpin.
    const orientation = (dz * rightX - dx * rightZ < 0) ? -1 : 1;
    let nx = dz / d * orientation, nz = -dx / d * orientation;
    nx = 0.77 * nx + 0.23 * rightX;
    nz = 0.77 * nz + 0.23 * rightZ;
    const scale = 0.128 / Math.max(0.15, Math.hypot(nx, nz));
    nx *= scale; nz *= scale;
    const i = cursor;
    cursor = (cursor + 1) % capacity;
    count = Math.min(count + 1, capacity);
    positions.set([
      path.x - path.nx, path.y, path.z - path.nz, path.x + path.nx, path.y, path.z + path.nz,
      x - nx, y, z - nz, x + nx, y, z + nz,
    ], i * 12);
    const v = path.v + d / 2.9;
    texcoords.set([0, path.v, 1, path.v, 0, v, 1, v], i * 8);
    inks.set([path.strength, path.strength, strength, strength], i * 4);
    Object.assign(path, {x, y, z, nx, nz, strength, v});
    return true;
  }

  function invalidate(attribute, width, start, added) {
    if (attribute.addUpdateRange) {
      const n = Math.min(added, capacity - start);
      attribute.addUpdateRange(start * width, n * width);
      if (n < added) attribute.addUpdateRange(0, (added - n) * width);
    }
    attribute.needsUpdate = true;
  }

  return {
    clearPath() { for (const path of paths) path.active = false; },
    clear() {
      cursor = 0; count = 0; geometry.setDrawRange(0, 0);
      for (const path of paths) path.active = false;
    },
    place(s, amount) {
      if (amount < 0.065 || (s.surface === 'gravel' || s.surface === 'grass')) {
        for (const path of paths) path.active = false;
        return;
      }
      const sn = Math.sin(s.heading), cs = Math.cos(s.heading);
      const centerX = s.x + sn * -vehicle.axle, centerZ = s.z + cs * -vehicle.axle;
      const first = cursor;
      let added = 0;
      for (let i = 0; i < 2; i++) {
        const side = (i ? 1 : -1) * vehicle.tread * 0.5;
        const x = centerX + cs * side, z = centerZ - sn * side;
        const height = typeof s.roadHeight === 'function' ? s.roadHeight(x, z) : s.y;
        const y = (Number.isFinite(height) ? height : s.y) + 0.028;
        if (writeWheel(paths[i], x, y, z, cs, -sn, 0.095 + 0.53 * amount)) added++;
      }
      if (added) {
        invalidate(pos, 12, first, added); invalidate(uv, 8, first, added); invalidate(ink, 4, first, added);
        geometry.setDrawRange(0, count * 6);
      }
    },
  };
}

function makePuffAtlas() {
  const tile = 112, size = tile * 2, row = size * 4, pixels = new Uint8Array(size * size * 4);
  for (let variant = 0; variant < 4; variant++) {
    const seed = 719 + 973 * variant;
    const ox = (variant & 1) * tile, oy = (variant >> 1) * tile;
    function density(x, y) {
      const w1 = noise(x * 2.1 + 3, y * 2.1, seed);
      const w2 = noise(x * 2.3 - 1, y * 2.3 + 4, seed + 21);
      const nx = x + (w1 - 0.5) * 0.52, ny = y + (w2 - 0.5) * 0.52;
      let f = 0, amplitude = 0.55, frequency = 2.05;
      for (let k = 0; k < 5; k++) {
        f += amplitude * noise(nx * frequency + 8.7, ny * frequency, seed + k * 17);
        amplitude *= 0.49; frequency *= 2.05;
      }
      return smooth(0.0, 0.85, 1.0 - Math.sqrt(nx * nx + ny * ny) + (f - 0.5) * 0.91)
        * (0.34 + f * 0.70) * (1 - smooth(0.84, 0.99, Math.max(Math.abs(x), Math.abs(y))));
    }
    const shape = new Float32Array(tile * tile);
    for (let j = 0; j < tile; j++) for (let i = 0; i < tile; i++)
      shape[j * tile + i] = density((i + 0.5) / tile * 2 - 1, (j + 0.5) / tile * 2 - 1);
    for (let j = 0; j < tile; j++) for (let i = 0; i < tile; i++) {
      const idx = j * tile + i, x = ox + i, y = oy + j, p = y * row + x * 4;
      const lit = shape[Math.max(0, j - 4) * tile + Math.min(tile - 1, i + 3)];
      const value = clamp(0.69 + (shape[idx] - lit) * 1.15 + 0.26 * shape[idx]);
      pixels[p] = pixels[p + 1] = pixels[p + 2] = Math.round(value * 255);
      pixels[p + 3] = Math.round(shape[idx] * 255);
    }
  }
  // The atlas is 224². WebGL2 handles its mip chain normally.
  return dataTexture(pixels, size, size);
}

function makePlume(scene, vehicle) {
  const max = 176, rng = randomSource(20179);
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(quad.getIndex());
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  const a = new Float32Array(max * 4), b = new Float32Array(max * 4);
  const packedA = new THREE.InstancedBufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage);
  const packedB = new THREE.InstancedBufferAttribute(b, 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('originSize', packedA);
  geo.setAttribute('angleAlphaKindTile', packedB);
  geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {atlas: {value: null}}]),
    vertexShader: `
      attribute vec4 originSize;
      attribute vec4 angleAlphaKindTile;
      varying vec2 atlasUV;
      varying vec2 alphaKind;
      #include <fog_pars_vertex>
      void main(){
        vec4 mvPosition = viewMatrix * vec4(originSize.xyz, 1.);
        float angle = angleAlphaKindTile.x;
        mat2 rot = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
        mvPosition.xy += rot * position.xy * originSize.w;
        float tile = angleAlphaKindTile.w;
        atlasUV = (vec2(mod(tile, 2.), floor(tile * .5)) + uv) * .5;
        alphaKind = angleAlphaKindTile.yz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D atlas;
      varying vec2 atlasUV;
      varying vec2 alphaKind;
      #include <fog_pars_fragment>
      void main(){
        vec4 tuft = texture2D(atlas, atlasUV);
        float coverage = tuft.a * alphaKind.x;
        if (coverage < .002) discard;
        vec3 hue = mix(vec3(.58,.58,.565), vec3(.53,.345,.184), alphaKind.y);
        gl_FragColor = vec4(hue * (.51 + .62 * tuft.r), coverage);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  mat.uniforms.atlas.value = makePuffAtlas();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Fumée des roues et poussière du bas-côté';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  scene.add(mesh);
  const puffs = Array.from({length: max}, () => ({age: 10, life: 0}));
  let next = 0, spawnCredit = 0, side = -1, lastHeading = 0, lastX = 0, lastZ = 0, lastY = 0;
  let hadPosition = false;

  function spawn(x, y, z, heading, intensity, speed, dust, vx, vz) {
    const sn = Math.sin(heading), cs = Math.cos(heading);
    const offset = side * (vehicle.tread * 0.5 + (rng() - 0.5) * 0.05);
    const p = puffs[next]; next = (next + 1) % max;
    side = -side;
    p.x = x + sn * -vehicle.axle + cs * offset;
    p.z = z + cs * -vehicle.axle - sn * offset;
    p.y = y + 0.17 + rng() * 0.12;
    p.vx = vx * (0.07 + 0.06 * rng()) - sn * (0.5 + rng() * 1.8) + cs * offset * (0.5 + rng() * 0.8);
    p.vz = vz * (0.07 + 0.06 * rng()) - cs * (0.5 + rng() * 1.8) - sn * offset * (0.5 + rng() * 0.8);
    p.vy = (dust ? 0.19 : 0.26) + rng() * (dust ? 0.47 : 0.57);
    p.radius = (dust ? 0.40 : 0.32) + rng() * 0.23;
    p.expansion = (dust ? 1.68 : 1.45) + rng() * 1.42 + intensity * 0.7;
    p.age = 0;
    p.life = (dust ? 1.32 : 1.65) + rng() * 0.75 + intensity * 0.45;
    p.angle = rng() * TAU; p.spin = (rng() - 0.5) * 0.88;
    p.strength = (0.21 + intensity * (dust ? 0.33 : 0.44)) * (0.80 + 0.20 * rng());
    p.tile = Math.floor(rng() * 4); p.dust = dust ? 1 : 0;
    p.turb = rng() * TAU;
  }

  return {
    clear() {
      for (const p of puffs) { p.life = 0; p.age = 1; }
      geo.instanceCount = 0; spawnCredit = 0; hadPosition = false; next = 0;
    },
    advance(dt, s, skid, speed) {
      const gravel = (s.surface === 'gravel' || s.surface === 'grass');
      const driveDust = gravel ? smooth(2.3, 19, speed) * (0.31 + 0.39 * clamp(s.throttle || 0)) : 0;
      const intensity = Math.max(driveDust, skid);
      const stepDistance = Math.hypot(s.x - lastX, s.z - lastZ);
      const continuous = hadPosition && stepDistance < Math.max(4.5, speed * dt * 2.4 + 1);
      const vx = continuous ? (s.x - lastX) / Math.max(dt, 0.001) : Math.sin(s.heading) * speed;
      const vz = continuous ? (s.z - lastZ) / Math.max(dt, 0.001) : Math.cos(s.heading) * speed;
      if (intensity > 0.043) {
        const rate = (gravel ? 11 : 8) + (gravel ? 50 : 55) * intensity;
        spawnCredit += dt * rate;
        const count = Math.min(8, Math.floor(spawnCredit));
        spawnCredit -= count;
        const deltaHeading = Math.atan2(Math.sin(s.heading - lastHeading), Math.cos(s.heading - lastHeading));
        for (let i = 0; i < count; i++) {
          const k = (i + 0.5) / count;
          spawn(continuous ? lastX + (s.x - lastX) * k : s.x,
            continuous ? lastY + (s.y - lastY) * k : s.y,
            continuous ? lastZ + (s.z - lastZ) * k : s.z,
            continuous ? lastHeading + deltaHeading * k : s.heading, intensity, speed, gravel, vx, vz);
        }
      } else spawnCredit = 0;
      lastX = s.x; lastY = s.y; lastZ = s.z; lastHeading = s.heading; hadPosition = true;
      let visible = 0;
      for (const p of puffs) {
        if (p.age >= p.life) continue;
        p.age += dt;
        if (p.age >= p.life) continue;
        const t = p.age / p.life, drag = Math.exp(-1.3 * dt);
        p.vx *= drag; p.vz *= drag;
        p.x += (p.vx + 0.36 + Math.sin(p.turb + p.age * 1.9) * 0.19) * dt;
        p.z += (p.vz + 0.12 + Math.cos(p.turb + p.age * 1.5) * 0.12) * dt;
        p.y += (p.vy + (p.dust ? 0.06 : 0.19) * t) * dt;
        p.angle += p.spin * dt;
        const o = visible++ * 4;
        a[o] = p.x; a[o+1] = p.y; a[o+2] = p.z; a[o+3] = p.radius + p.expansion * (1 - Math.exp(-1.72 * p.age));
        b[o] = p.angle; b[o+1] = p.strength * smooth(0, 0.068, p.age) * (1 - smooth(0.16, 1, t));
        b[o+2] = p.dust; b[o+3] = p.tile;
      }
      geo.instanceCount = visible;
      if (visible) {
        if (packedA.addUpdateRange) { packedA.addUpdateRange(0, visible * 4); packedB.addUpdateRange(0, visible * 4); }
        packedA.needsUpdate = packedB.needsUpdate = true;
      }
    },
  };
}

function crankWave(ctx) {
  // Four slightly different cylinders across a complete 720-degree crank cycle.
  const samples = 512, harmonics = 96, pulses = [1.0, 0.92, 0.97, 0.89];
  const cycle = new Float32Array(samples), real = new Float32Array(harmonics), imag = new Float32Array(harmonics);
  for (let i = 0; i < samples; i++) {
    const p = i / samples * 4, cylinder = Math.floor(p), phase = p - cylinder;
    const pressure = (1 - Math.exp(-78 * phase)) * Math.exp(-11.5 * phase);
    const rebound = -0.58 * (1 - Math.exp(-24 * phase)) * Math.exp(-4.2 * phase);
    const chatter = 0.15 * Math.sin(32 * phase + 0.16 * cylinder) * Math.exp(-7.0 * phase);
    cycle[i] = pulses[cylinder] * (pressure + rebound + chatter);
  }
  for (let h = 1; h < harmonics; h++) {
    let re = 0, im = 0;
    for (let i = 0; i < samples; i++) {
      const angle = TAU * i * h / samples;
      re += Math.cos(angle) * cycle[i]; im += Math.sin(angle) * cycle[i];
    }
    real[h] = 2 * re / samples; imag[h] = 2 * im / samples;
  }
  return ctx.createPeriodicWave(real, imag);
}

function buildAudio() {
  let ctx, nodes, muted = false, paused = false, previousGear, modelClock = 0, failed = false;
  let rpmFiltered = 840, lastThrottle = 0, breathing = 0, gearBreathUntil = 0;
  function move(param, value, time, tau = 0.045) {
    if (Number.isFinite(value)) param.setTargetAtTime(value, time, tau);
  }
  function outputLevel() {
    if (ctx && nodes) move(nodes.master.gain, (muted || paused) ? 0 : 0.69, ctx.currentTime, 0.023);
  }
  function assemble() {
    const limiter = ctx.createDynamicsCompressor(), master = ctx.createGain();
    limiter.threshold.value = -15; limiter.knee.value = 13; limiter.ratio.value = 4;
    limiter.attack.value = 0.005; limiter.release.value = 0.12;
    master.gain.value = 0;
    limiter.connect(master); master.connect(ctx.destination);
    const gain = (volume = 0) => { const g = ctx.createGain(); g.gain.value = volume; return g; };
    const filter = (type, frequency, q = 0.707) => {
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.Q.value = q; return f;
    };
    const chain = (...stages) => {
      for (let i = 0; i + 1 < stages.length; i++) stages[i].connect(stages[i+1]);
    };
    const oscillator = (type, freq) => {
      const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = freq; return osc;
    };
    const crank = oscillator('sine', 7), sub = oscillator('sine', 28);
    crank.setPeriodicWave(crankWave(ctx));
    const engineTone = filter('lowpass', 460, 0.78), barkTone = filter('bandpass', 390, 1.25);
    const exhaust = gain(0.21), bark = gain(0.072), bottom = gain(0.048);
    chain(crank, engineTone, exhaust, limiter);
    chain(crank, barkTone, bark, limiter);
    chain(sub, bottom, limiter);
    // Stereo noise is reused for the turbo, tyres, road and coastal ambience.
    const n = Math.max(1, Math.floor(ctx.sampleRate * 3.2));
    const buff = ctx.createBuffer(2, n, ctx.sampleRate), rng = randomSource(1031024);
    for (let c = 0; c < 2; c++) {
      const data = buff.getChannelData(c);
      for (let i = 0; i < n; i++) data[i] = rng() * 2 - 1;
    }
    const white = ctx.createBufferSource(); white.buffer = buff; white.loop = true;
    const noiseBand = (lo, hi, q = 0.7) => {
      const level = gain(), hp = filter('highpass', lo), lp = filter('lowpass', hi, q);
      chain(white, hp, lp, level, limiter); return {level, lp};
    };
    const inlet = noiseBand(720, 4400), tyres = noiseBand(510, 2300, 1.55);
    const surface = noiseBand(48, 560), air = noiseBand(95, 1400), shore = noiseBand(65, 240);
    const discharge = noiseBand(740, 3650), mechanical = noiseBand(270, 1800);
    // Mechanical clatter pulses in phase with combustion.
    const clatterMod = gain(0.016); chain(crank, clatterMod, mechanical.level.gain);
    const whistle = oscillator('sine', 720), turbo = gain();
    chain(whistle, turbo, limiter);
    const squealA = oscillator('triangle', 740), squealB = oscillator('sine', 1070);
    const squeal = gain(), squeal2 = gain();
    chain(squealA, squeal, limiter); chain(squealB, squeal2, limiter);
    for (const o of [crank, sub, white, whistle, squealA, squealB]) o.start();
    nodes = {master, limiter, crank, sub, engineTone, barkTone, exhaust, bark, bottom, inlet, tyres,
      surface, air, shore, discharge, mechanical, clatterMod, whistle, turbo, squealA, squealB, squeal, squeal2};
    outputLevel();
  }
  function idle() {
    previousGear = undefined; lastThrottle = 0; breathing = 0; gearBreathUntil = 0; rpmFiltered = 840;
    if (!ctx || !nodes) return;
    const n = nodes, t = ctx.currentTime;
    move(n.crank.frequency, 7, t); move(n.sub.frequency, 28, t);
    for (const g of [n.inlet.level, n.tyres.level, n.surface.level, n.air.level, n.discharge.level, n.turbo, n.squeal, n.squeal2]) {
      g.gain.cancelScheduledValues(t);
      move(g.gain, 0, t, 0.02);
    }
  }
  return {
    unlock() {
      if (failed) return;
      try {
        if (!ctx) {
          const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
          if (!Audio) { failed = true; return; }
          ctx = new Audio({latencyHint: 'interactive'});
          assemble();
        }
        if (ctx.state !== 'running') return ctx.resume().catch(() => {});
      } catch { failed = true; }
    },
    pause(value) { paused = Boolean(value); outputLevel(); },
    setMuted(value) { muted = Boolean(value); outputLevel(); },
    reset: idle,
    advance(dt, s, skid, kph, vehicle) {
      if (!ctx || !nodes || paused || ctx.state !== 'running') return;
      const t = ctx.currentTime, n = nodes, throttle = clamp(s.throttle || 0);
      const gravel = (s.surface === 'gravel' || s.surface === 'grass'), gear = Number.isFinite(s.gear) ? s.gear : 1;
      const inputRpm = clamp(Number.isFinite(s.rpm) && s.rpm > 120 ? s.rpm : (820 + kph * 19), 740, 8100);
      modelClock += dt;
      rpmFiltered += (inputRpm - rpmFiltered) * (1 - Math.exp(-dt * 15));
      const rpm = rpmFiltered, rev = clamp((rpm - 760) / 4050);
      const idleWobble = (1 - smooth(850, 1550, rpm)) * (0.016 * Math.sin(modelClock * 14.2) + 0.008 * Math.sin(modelClock * 22.3));
      const hz = rpm / 120 * (vehicle.cylinders / 4) * (1 + idleWobble);
      move(n.crank.frequency, hz, t, 0.023);
      move(n.sub.frequency, hz * 4, t, 0.027);
      if (previousGear !== undefined && gear !== previousGear && kph > 11) {
        gearBreathUntil = t + 0.21;
        breathing = Math.max(breathing, 0.31 + 0.30 * lastThrottle);
      }
      previousGear = gear;
      if (lastThrottle - throttle > 0.28 && rev > 0.29) breathing = Math.max(breathing, 0.52 * rev);
      lastThrottle = throttle;
      const load = throttle * (t < gearBreathUntil ? 0.59 : 1);
      const boost = smooth(1270, 3170, rpm) * load * vehicle.boost;
      breathing *= Math.exp(-7.8 * dt);
      move(n.engineTone.frequency, 290 + rev * 620 + load * 600, t);
      move(n.barkTone.frequency, 310 + rev * 495 + load * 100, t);
      move(n.exhaust.gain, 0.215 + 0.10 * load + 0.045 * rev, t);
      move(n.bark.gain, 0.045 + 0.080 * rev + 0.085 * load, t);
      move(n.bottom.gain, 0.040 + 0.025 * load + 0.008 * rev, t);
      move(n.mechanical.level.gain, 0.014 + 0.025 * rev + 0.008 * load, t);
      move(n.clatterMod.gain, 0.012 + 0.019 * rev, t);
      move(n.whistle.frequency, 690 + 1340 * rev + 260 * boost, t, 0.11);
      move(n.turbo.gain, 0.0041 * boost, t, 0.13);
      move(n.inlet.level.gain, 0.005 * rev + boost * 0.035, t, 0.10);
      move(n.discharge.level.gain, breathing * 0.097 * vehicle.boost, t, 0.035);
      const wind = smooth(10, 165, kph);
      const lateral = Math.abs(s.slip || 0), bend = Math.abs(s.steer || 0);
      const variation = Math.sin(modelClock * 20.9 + 1.25 * Math.sin(modelClock * 4.5));
      const squeak = gravel ? 0 : Math.pow(skid, 1.25);
      const tireHz = 650 + 350 * smooth(10, 115, kph) + 210 * Math.min(1, lateral) + 49 * variation + 27 * bend;
      move(n.squealA.frequency, tireHz, t, 0.032);
      move(n.squealB.frequency, tireHz * 1.47 + 35 * Math.sin(modelClock * 16.6), t, 0.040);
      move(n.squeal.gain, squeak * (0.016 + 0.004 * variation), t, 0.08);
      move(n.squeal2.gain, squeak * 0.009, t, 0.09);
      move(n.tyres.lp.frequency, gravel ? 1780 : tireHz * 2.2, t);
      move(n.tyres.level.gain, (gravel ? 0.028 : 0.194) * skid, t, 0.065);
      move(n.surface.lp.frequency, (gravel ? 1320 : 470) + wind * 550, t);
      move(n.surface.level.gain, smooth(0.6, 52, kph) * (gravel ? 0.23 : 0.07) + wind * 0.045, t);
      move(n.air.level.gain, wind * (0.135 + 0.011 * Math.sin(modelClock * 1.19)), t, 0.18);
      move(n.shore.level.gain, (1 - wind) * (0.027 + 0.012 * Math.sin(modelClock * 0.63)), t, 0.3);
    },
  };
}

export function createEffects(scene) {
  const vehicle = {axle:1.55, tread:1.63, cylinders:4, boost:1};
  const rubber = makeRubber(scene,vehicle), plume = makePlume(scene,vehicle), sound = buildAudio();
  let paused = false;
  return {
    setVehicle(profile){Object.assign(vehicle,profile);},
    unlock: () => sound.unlock(),
    setMuted: value => sound.setMuted(value),
    pause(value) {
      paused = Boolean(value);
      sound.pause(paused);
    },
    reset() {
      rubber.clear(); plume.clear(); sound.reset();
    },
    update(dt, state) {
      if (paused || !state || !(dt > 0) || !Number.isFinite(state.x + state.y + state.z + state.heading)) return;
      const step = Math.min(dt, 0.09);
      const speed = Math.abs(Number.isFinite(state.speed) ? state.speed : state.longitudinal || 0);
      const slip = Math.abs(state.slip || 0);
      const locking = clamp(Number(state.handbrake) || 0) * 0.87;
      const skid = smooth(1.8, 8.9, speed) * Math.max(
        smooth(0.105, 0.69, slip), locking, smooth(0.88, 1.0, Number(state.brake) || 0) * smooth(10, 24, speed) * 0.13,
      );
      rubber.place(state, skid);
      plume.advance(step, state, skid, speed);
      sound.advance(step, state, skid, speed * 3.6, vehicle);
    },
  };
}
