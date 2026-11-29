import * as THREE from 'three';

const surfaceNoise = /* glsl */ `
float tvHash(vec2 p) {
    vec3 a = fract(vec3(p.xyx) * vec3(.1031, .11369, .13787));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
}
float tvNoise(vec2 p) {
    vec2 grid = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(tvHash(grid), tvHash(grid + vec2(1., 0.)), u.x),
               mix(tvHash(grid + vec2(0., 1.)), tvHash(grid + vec2(1.)), u.x), u.y);
}
`;

// Keep the high frequency aggregate in mipmapped photographic textures and the road wear in metre-scale patterns.
function weatherSurface(material, source) {
    material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\n' + surfaceNoise)
            .replace('#include <map_fragment>', '#include <map_fragment>\n#ifdef USE_MAP\n' + source + '\n#endif');
    };
    material.customProgramCacheKey = () => 'tomo-surface-' + material.name;
    return material;
}

export function makeSurfaces(env = {}) {
    const base = (env.textureRoot || './assets/surf/').replace(/\/?$/, '/');
    const loader = env.textureLoader || new THREE.TextureLoader();
    const textures = [];
    const anisotropy = env.anisotropy || 12;
    function map(stem, channel) {
        const name = stem + '-' + channel + '.webp';
        const url = env.textureURLs?.[name] || base + name;
        const texture = loader.load(url);
        texture.name = name;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.colorSpace = channel === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.anisotropy = anisotropy;
        textures.push(texture);
        return texture;
    }
    function ground(name, settings) {
        const material = new THREE.MeshStandardMaterial({
            name, map: map(name, 'color'), normalMap: map(name, 'normal'),
            metalness: 0, ...settings
        });
        if (env.environment?.isTexture) material.envMap = env.environment;
        return material;
    }
    const asphalt = ground('asphalt', {
        roughness: .99, roughnessMap: map('asphalt', 'rough'),
        normalScale: new THREE.Vector2(.40, .40), envMapIntensity: .6
    });
    weatherSurface(asphalt, /* glsl */ `
        float coat = tvNoise(vMapUv * vec2(.62, .19) + vec2(2.0, 9.1));
        float rubber = tvNoise(vMapUv * vec2(3.4, .42) + .7);
        float repairZone = smoothstep(.51, .80, tvNoise(vMapUv * vec2(.40,.21) + 9.7));
        float repair = tvNoise(vMapUv * vec2(.92, .46) + 19.2)
                     + .12 * tvNoise(vMapUv * 5.4) - .54;
        float width = max(.0024, fwidth(repair) * 1.3);
        float seal = (1.0 - smoothstep(.0006, width, abs(repair))) * repairZone;
        diffuseColor.rgb *= .86 + .20 * coat + .054 * rubber - .13 * seal;
    `);
    const shoulder = ground('shoulder', {
        roughness: .91, normalScale: new THREE.Vector2(.70, .70), envMapIntensity: .35
    });
    const promenade = ground('promenade', {
        roughness: .83, normalScale: new THREE.Vector2(.54, .54), envMapIntensity: .44
    });
    const land = ground('land', {
        roughness: .94, normalScale: new THREE.Vector2(.42, .42), envMapIntensity: .38
    });
    weatherSurface(land, /* glsl */ `
        float grass = tvNoise(vMapUv * .31 + 3.6);
        float grassPatch = .72 * grass + .28 * tvNoise(vMapUv * 1.8);
        diffuseColor.rgb *= mix(vec3(.78, .86, .76), vec3(1.14, 1.06, 1.02), grassPatch);
    `);
    let currentAnisotropy = anisotropy;
    function update(time, opt = {}) {
        if (opt.anisotropy && opt.anisotropy !== currentAnisotropy) {
            currentAnisotropy = opt.anisotropy;
            for (const texture of textures) {
                texture.anisotropy = currentAnisotropy;
                texture.needsUpdate = true;
            }
        }
    }
    return {asphalt, shoulder, promenade, land, update};
}

function oceanRings() {
    const geometry = new THREE.BufferGeometry();
    const vertices = [0, 0, 0];
    const indices = [];
    const sectors = 112;
    let radius = 0;
    let step = 1.6;
    let ring = 0;
    while (radius < 29000) {
        radius += step;
        step *= 1.072;
        const start = vertices.length / 3;
        for (let j = 0; j < sectors; j++) {
            const a = Math.PI * 2 * j / sectors;
            vertices.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
            const next = (j + 1) % sectors;
            if (!ring) {
                indices.push(0, start + next, start + j);
            } else {
                const inner = start - sectors;
                indices.push(inner + j, inner + next, start + j,
                    inner + next, start + next, start + j);
            }
        }
        ring++;
    }
    geometry.setIndex(indices);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.computeBoundingSphere();
    return geometry;
}

const oceanVertex = /* glsl */ `
uniform float uTime;
varying vec3 vWaterWorld;
varying vec2 vWaterLocal;
float swell(vec2 p, vec2 axis, float k, float amplitude, float speed) {
    return amplitude * sin(dot(p, axis) * k + uTime * speed);
}
void main() {
    vec2 local = (modelMatrix * vec4(position, 1.)).xz;
    vec2 p = local + cameraPosition.xz;
    float displacement = swell(p, vec2(.9239,.3827), .40, .075, .88)
                       + swell(p, vec2(-.681,.732), .73, .037, 1.02)
                       + swell(p, vec2(.216,-.976), 1.09, .014, 1.45);
    float fade = 1. - smoothstep(110., 580., length(local));
    vec3 world = vec3(p.x, modelMatrix[3].y + displacement * fade, p.y);
    vWaterWorld = world;
    vWaterLocal = local;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`;

const oceanFragment = /* glsl */ `
uniform float uTime;
uniform float uHigh;
uniform float uHasSky;
uniform float uSkyYaw;
uniform mat3 uSkyLookup;
uniform vec3 uHorizonTint;
uniform float uHasCoast;
uniform vec3 uSun;
uniform sampler2D uSky;
uniform sampler2D uCoast;
uniform sampler2D uMirror;
uniform mat4 uMirrorMatrix;
uniform vec2 uMirrorTexel;
uniform float uMirrorReady;
uniform vec4 uCoastFrame;
varying vec3 vWaterWorld;
varying vec2 vWaterLocal;
const float TAU = 6.28318530718;
` + surfaceNoise + /* glsl */ `

vec3 sky(vec3 direction) {
    vec3 worldRay=normalize(direction);
    vec3 d=uSkyLookup*worldRay;
    float s = sin(uSkyYaw), c = cos(uSkyYaw);
    vec2 horizontal = vec2(c*d.x + s*d.z, -s*d.x + c*d.z);
    if (uHasSky > .5) {
        vec2 uv = vec2(atan(horizontal.y, horizontal.x) / TAU + .5,
                       asin(clamp(d.y, -.99999, .99999)) / 3.141592654 + .5);
        return min(texture2D(uSky,uv).rgb*mix(uHorizonTint,vec3(1.),smoothstep(0.,.72,worldRay.y)),vec3(3.5));
    }
    float h = smoothstep(0., .69, d.y);
    float warm = pow(max(dot(normalize(vec3(d.x, .25, d.z)), uSun), 0.), 4.);
    vec3 low = mix(vec3(.57,.70,.78), vec3(1.26,.74,.40), warm);
    return mix(low, vec3(.15,.38,.64), h);
}

float shoreDistance(vec2 p) {
    if (uHasCoast < .5) return 41. + 113. * tvNoise(p * .006);
    vec2 uv = (p - uCoastFrame.xy) * uCoastFrame.zw;
    if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) return 192.;
    return texture2D(uCoast, uv).r * 192.;
}

vec2 slope(vec2 p, vec2 d, float k, float a, float speed, float phase, float footprint) {
    // Integrate waves smaller than one screen pixel to prevent shimmering in distant water.
    float filterWidth = k * footprint * .51;
    float visibility = exp(-filterWidth * filterWidth);
    return d * (k*a) * cos(k * dot(p, d) + uTime * speed + phase) * visibility;
}

void main() {
    vec2 p = vWaterWorld.xz;
    float t = uTime;
    float distanceToEye = length(vWaterLocal);
    float footprint = max(length(dFdx(p)), length(dFdy(p)));
    float coast = shoreDistance(p);
    vec3 viewDir = normalize(cameraPosition - vWaterWorld);
    float swellVariation = .65 + .54 * tvNoise(p * .036 + t * .016);
    float capillaryPhase = 2.5 * tvNoise(p * .23 + vec2(-.04,.025)*t);
    vec2 grad = slope(p, vec2(.924,.383), .40, .075, .88, 0., footprint)
              + slope(p, vec2(-.681,.732), .73, .037, 1.02, 0., footprint)
              + slope(p, vec2(.216,-.976), 1.09, .014, 1.45, 0., footprint);
    vec2 rip = slope(p, vec2(.848,.530), 3.4, .015, 2.28, capillaryPhase, footprint)
             + slope(p, vec2(.675,.738), 6.8, .008, 3.02, capillaryPhase*.71+1.1, footprint)
             + slope(p, vec2(-.80,.60), 8.2, .0048, 3.5, capillaryPhase*.8-.52, footprint);
    if (uHigh > .5) {
        rip += slope(p, vec2(.965,-.264), 16.1, .0025, 4.12, capillaryPhase+1.6, footprint)
             + slope(p, vec2(.32,.947), 20.5, .0015, 4.58, -capillaryPhase+.63, footprint);
    }
    grad += rip * swellVariation;
    vec3 normal = normalize(vec3(-grad.x, 1., -grad.y));
    float nv = clamp(dot(normal, viewDir), .001, 1.);
    vec3 reflected = reflect(-viewDir, normal);
    reflected.y = max(.012, reflected.y);
    vec3 reflection = sky(reflected);
    if (uMirrorReady > .5) {
        float bend = clamp(.024 * distanceToEye, .16, 4.8);
        vec3 disturbed = vWaterWorld + bend * vec3(normal.x, 0., normal.z);
        vec4 projected = uMirrorMatrix * vec4(disturbed, 1.);
        vec2 uv = projected.xy / max(.001, projected.w);
        vec2 edge = min(uv, 1. - uv);
        float coverage = smoothstep(.005, .045, min(edge.x, edge.y)) * step(.001, projected.w);
        float clarity = .92 - .36 * smoothstep(100., 1150., distanceToEye);
        vec2 blur = uMirrorTexel * mix(.65, 2.05, 1. - nv);
        vec3 mirrored = texture2D(uMirror, uv).rgb * .50
                      + texture2D(uMirror, uv + blur).rgb * .25
                      + texture2D(uMirror, uv - blur).rgb * .25;
        reflection = mix(reflection, mirrored, coverage * clarity);
    }

    float depth = smoothstep(2., 149., coast);
    float reef = .62 * tvNoise(p * .030 + 6.2) + .38 * tvNoise(p * .085);
    float shoal = (1. - depth) * smoothstep(.23, .79, reef);
    vec3 shallow = mix(vec3(.048,.322,.329), vec3(.125,.494,.401), shoal);
    vec3 throughWater = mix(shallow, vec3(.019,.147,.202), depth);
    float seabed = smoothstep(.07, .76, nv) * (1. - smoothstep(12., 77., coast));
    float caustic = abs(sin(dot(p, vec2(1.29, .63)) + 3.9*tvNoise(p*.31 + t*.055))
                      + .72*sin(dot(p, vec2(-.91,.87)) + 2.4*tvNoise(p*.29 - t*.07)));
    throughWater += vec3(.051,.075,.045) * exp(-caustic * 7.) * seabed;
    throughWater *= .86 + .14 * max(uSun.y, 0.) + (reef-.5)*.12;
    float fresnel = .028 + .89 * pow(1. - nv, 4.65);
    vec3 color = mix(throughWater, reflection, fresnel);
    vec3 sunLight = mix(vec3(1.18,.64,.31), vec3(1.0,.90,.75), smoothstep(.02,.52,uSun.y));
    float miss = max(0., 1. - dot(normalize(reflected), uSun));
    float motionAverage = smoothstep(.20, 2., footprint);
    float sunCore = exp(-miss / mix(.00075,.0018,motionAverage));
    float sunSpread = exp(-miss / .013);
    color += sunLight * (sunCore * mix(2.15, .85, motionAverage) + sunSpread * .16)
           * (.63 + .37 * swellVariation);
    float edgeWave = .85 + .60 * sin(t*.61 + p.x*.14 + .9*sin(p.y*.14));
    float foam = exp(-pow((coast-edgeWave)/.83, 2.)) * smoothstep(.35,.80,tvNoise(p*.78 - t*.14));
    color = mix(color, vec3(.68,.79,.72), foam * .37);
    float haze = .88 * (1. - exp(-distanceToEye * .00046));
    vec3 horizon = sky(normalize(vec3(-viewDir.x,.025,-viewDir.z)));
    color = mix(color, horizon, haze);
    gl_FragColor = vec4(color, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

// Bake a shoreline-distance field once, so even a lengthy coastal road costs one lookup per water pixel.
function coastTexture(points, closed) {
    const line = points.map(point => ({
        x: Number(point.x ?? point[0]), z: Number(point.z ?? point[1] ?? point.y)
    })).filter(point => Number.isFinite(point.x) && Number.isFinite(point.z));
    if (line.length < 2) return null;
    let minX = line[0].x, maxX = minX, minZ = line[0].z, maxZ = minZ;
    for (const point of line) {
        minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
    }
    const range = 192;
    minX -= range; maxX += range; minZ -= range; maxZ += range;
    const step = Math.max(1.65, (maxX - minX) / 640, (maxZ - minZ) / 640);
    const width = Math.ceil((maxX - minX) / step);
    const height = Math.ceil((maxZ - minZ) / step);
    const dist2 = new Float32Array(width * height).fill(range * range);
    const radius = Math.ceil(range / step) + 1;
    const offset = .5 * step;
    const segments = closed ? line.length : line.length - 1;
    for (let i = 0; i < segments; i++) {
        const a = line[i], b = line[(i+1) % line.length];
        const dx = b.x - a.x, dz = b.z - a.z;
        const invLength2 = 1 / Math.max(.000001, dx*dx + dz*dz);
        const x0 = Math.max(0, Math.floor((Math.min(a.x,b.x) - minX) / step) - radius);
        const z0 = Math.max(0, Math.floor((Math.min(a.z,b.z) - minZ) / step) - radius);
        const x1 = Math.min(width-1, Math.ceil((Math.max(a.x,b.x) - minX) / step) + radius);
        const z1 = Math.min(height-1, Math.ceil((Math.max(a.z,b.z) - minZ) / step) + radius);
        for (let z = z0; z <= z1; z++) {
            const rz = minZ + z*step + offset - a.z;
            let id = z*width + x0;
            for (let x = x0; x <= x1; x++, id++) {
                const rx = minX + x*step + offset - a.x;
                const f = Math.min(1, Math.max(0, (rx*dx + rz*dz) * invLength2));
                const ex = rx - dx*f, ez = rz - dz*f;
                const d = ex*ex + ez*ez;
                if (d < dist2[id]) dist2[id] = d;
            }
        }
    }
    const values = new Uint8Array(dist2.length);
    for (let k = 0; k < values.length; k++) values[k] = Math.round(Math.sqrt(dist2[k]) * 255 / range);
    const texture = new THREE.DataTexture(values, width, height, THREE.RedFormat);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    texture.name = 'Côte Blanche · distance du rivage';
    return {texture, frame: new THREE.Vector4(minX,minZ,1/(width*step),1/(height*step))};
}

export function makeLagoon(sunDirection, skyTexture = null) {
    const targetSun = new THREE.Vector3(-.78, .24, .58);
    if (sunDirection?.isVector3) targetSun.copy(sunDirection);
    const uniforms = {
        uSun: {value: targetSun.normalize()},
        uTime: {value: 0}, uHigh: {value: 1}, uSkyYaw: {value: 0},uSkyLookup:{value:new THREE.Matrix3()},uHorizonTint:{value:new THREE.Color(1,1,1)},
        uSky: {value: skyTexture}, uHasSky: {value: skyTexture ? 1 : 0},
        uMirror: {value: null}, uMirrorReady: {value: 0},
        uMirrorMatrix: {value: new THREE.Matrix4()}, uMirrorTexel: {value: new THREE.Vector2()},
        uCoast: {value: null}, uHasCoast: {value: 0},
        uCoastFrame: {value: new THREE.Vector4(0, 0, 1, 1)}
    };
    const material = new THREE.ShaderMaterial({
        name: 'Baie de Sainte-Marie · lagon',
        vertexShader: oceanVertex, fragmentShader: oceanFragment, uniforms,
        side: THREE.FrontSide, depthWrite: true, toneMapped: true
    });
    const water = new THREE.Mesh(oceanRings(), material);
    water.frustumCulled = false;
    water.renderOrder = 1;
    const group = new THREE.Group();
    group.name = 'Lagon';
    group.add(water);
    const mirrorCamera = new THREE.PerspectiveCamera();
    const cameraWorld = new THREE.Vector3(), cameraLook = new THREE.Vector3();
    const waterWorld = new THREE.Vector3(), normal = new THREE.Vector3(0, 1, 0);
    const mirrorPlane = new THREE.Plane(), plane = new THREE.Vector4(), q = new THREE.Vector4();
    const size = new THREE.Vector2(), viewport = new THREE.Vector4(), scissor = new THREE.Vector4();
    const mirrorMatrix = new THREE.Matrix4();
    const bias = new THREE.Matrix4().set(
        .5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1
    );
    let target, lastCapture = -Infinity, reflectionsAllowed = true, unsupported = false;
    function reflect(renderer, scene, camera, time = performance.now() * .001) {
        if (!reflectionsAllowed || !uniforms.uHigh.value || unsupported || !camera?.isPerspectiveCamera
            || !renderer?.isWebGLRenderer || renderer.xr?.isPresenting) {
            uniforms.uMirrorReady.value = 0;
            return false;
        }
        camera.getWorldPosition(cameraWorld);
        group.getWorldPosition(waterWorld);
        if (cameraWorld.y <= waterWorld.y + .08) {
            uniforms.uMirrorReady.value = 0;
            return false;
        }
        if (uniforms.uMirrorReady.value && time >= lastCapture && time - lastCapture < 1/20) return false;
        renderer.getDrawingBufferSize(size);
        const width = Math.max(64, Math.min(size.x, 768, Math.max(512, Math.round(size.x*.46/32)*32)));
        const height = Math.max(64, Math.round(width * size.y / Math.max(size.x, 1)));
        if (!target) {
            const floatTarget = renderer.extensions.has('EXT_color_buffer_float');
            target = new THREE.WebGLRenderTarget(width, height, {
                type: floatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType,
                minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
                depthBuffer: true, stencilBuffer: false, generateMipmaps: false,
                colorSpace: THREE.LinearSRGBColorSpace
            });
            target.texture.name = 'Lagon · réflexion du rivage';
        } else if (target.width !== width || target.height !== height) {
            target.setSize(width, height);
        }
        camera.getWorldDirection(cameraLook).add(cameraWorld);
        cameraLook.y = 2 * waterWorld.y - cameraLook.y;
        mirrorCamera.position.copy(cameraWorld);
        mirrorCamera.position.y = 2 * waterWorld.y - cameraWorld.y;
        mirrorCamera.up.set(0,1,0).transformDirection(camera.matrixWorld).reflect(normal);
        mirrorCamera.lookAt(cameraLook);
        mirrorCamera.far = camera.far;
        mirrorCamera.near = camera.near;
        mirrorCamera.layers.mask = camera.layers.mask;
        mirrorCamera.updateMatrixWorld();
        mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);
        mirrorMatrix.copy(bias).multiply(mirrorCamera.projectionMatrix).multiply(mirrorCamera.matrixWorldInverse);

        // Clip below the sea plane in the virtual camera so submerged terrain cannot reflect above the shore.
        mirrorPlane.setFromNormalAndCoplanarPoint(normal, waterWorld).applyMatrix4(mirrorCamera.matrixWorldInverse);
        plane.set(mirrorPlane.normal.x, mirrorPlane.normal.y, mirrorPlane.normal.z, mirrorPlane.constant);
        const projection = mirrorCamera.projectionMatrix.elements;
        q.set((Math.sign(plane.x) + projection[8]) / projection[0],
              (Math.sign(plane.y) + projection[9]) / projection[5],
              -1, (1 + projection[10]) / projection[14]);
        const dot = plane.dot(q);
        if (Math.abs(dot) < .000001) return false;
        plane.multiplyScalar(2 / dot);
        projection[2] = plane.x;
        projection[6] = plane.y;
        projection[10] = plane.z + 1 - .003;
        projection[14] = plane.w;
        mirrorCamera.projectionMatrixInverse.copy(mirrorCamera.projectionMatrix).invert();

        const previousTarget = renderer.getRenderTarget();
        const previousFace = renderer.getActiveCubeFace();
        const previousLevel = renderer.getActiveMipmapLevel();
        const previousScissor = renderer.getScissorTest();
        const previousXR = renderer.xr.enabled;
        const previousShadow = renderer.shadowMap.autoUpdate;
        const previousShadowRequest = renderer.shadowMap.needsUpdate;
        const previousVisibility = group.visible;
        const gl = renderer.getContext();
        const previousDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        renderer.getViewport(viewport);
        renderer.getScissor(scissor);
        try {
            group.visible = false;
            renderer.xr.enabled = false;
            renderer.shadowMap.autoUpdate = false;
            renderer.shadowMap.needsUpdate = false;
            renderer.setRenderTarget(target);
            renderer.state.buffers.depth.setMask(true);
            if (!renderer.autoClear) renderer.clear();
            renderer.render(scene, mirrorCamera);
            uniforms.uMirror.value = target.texture;
            uniforms.uMirrorTexel.value.set(1 / width, 1 / height);
            uniforms.uMirrorMatrix.value.copy(mirrorMatrix);
            uniforms.uMirrorReady.value = 1;
            lastCapture = time;
        } catch (error) {
            console.warn('Réflexion du lagon indisponible.', error);
            uniforms.uMirrorReady.value = 0;
            unsupported = true;
        } finally {
            group.visible = previousVisibility;
            renderer.xr.enabled = previousXR;
            renderer.shadowMap.autoUpdate = previousShadow;
            renderer.shadowMap.needsUpdate = previousShadowRequest;
            renderer.setRenderTarget(previousTarget, previousFace, previousLevel);
            renderer.state.buffers.depth.setMask(previousDepthMask);
            if (!previousTarget) {
                renderer.setViewport(viewport);
                renderer.setScissor(scissor);
                renderer.setScissorTest(previousScissor);
            }
        }
        return !unsupported;
    }
    function setShoreline(points, closed = false) {
        const baked = coastTexture(points || [], closed);
        uniforms.uCoast.value?.dispose();
        uniforms.uHasCoast.value = baked ? 1 : 0;
        uniforms.uCoast.value = baked?.texture || null;
        if (baked) uniforms.uCoastFrame.value.copy(baked.frame);
    }
    function update(t, opt = {}) {
        uniforms.uTime.value = t;
        if (opt.skyTexture !== undefined) {
            uniforms.uSky.value = opt.skyTexture;
            uniforms.uHasSky.value = opt.skyTexture ? 1 : 0;
        }
        if (opt.high !== undefined) uniforms.uHigh.value = opt.high ? 1 : 0;
        if (opt.reflections !== undefined) reflectionsAllowed = !!opt.reflections;
        if (!reflectionsAllowed || !uniforms.uHigh.value) uniforms.uMirrorReady.value = 0;
        if(opt.skyLookup)uniforms.uSkyLookup.value.copy(opt.skyLookup);
        if(opt.horizonTint)uniforms.uHorizonTint.value.copy(opt.horizonTint);
        if (opt.skyYaw !== undefined) uniforms.uSkyYaw.value = opt.skyYaw;
        if (opt.sunDirection?.isVector3) uniforms.uSun.value.copy(opt.sunDirection).normalize();
    }
    return {group, update, setShoreline, reflect, dispose(){target?.dispose();uniforms.uMirror.value=null;}};
}
