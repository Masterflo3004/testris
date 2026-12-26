// Visuelle Effekte: Wolken, Regen, nasser Boden, Dampf und die Energiewürfel.

import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { time } from './nvx.js';

// Objekte auf dieser Ebene sieht nur die Hauptkamera, nicht die Spiegelung.
export const MAIN_CAMERA_LAYER = 1;

// Zufallswert und weiches Rauschen, von mehreren Shadern benutzt.
const NOISE_2D = `
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(cell), hash(cell + vec2(1, 0)), f.x),
      mix(hash(cell + vec2(0, 1)), hash(cell + vec2(1, 1)), f.x),
      f.y
    );
  }`;

// --- Volumetrische Wolken ---

// 3D-Textur mit nahtlos wiederholbarem Zufall. Die Grafikkarte interpoliert
// dazwischen, das ist viel schneller als Rauschen im Shader zu berechnen.
function createNoiseVolume() {
  const size = 32;
  const data = new Uint8Array(size ** 3).map(() => Math.random() * 256);
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

// Große Fläche im Hintergrund, in deren Shader ein Strahl durch die
// Wolkenschicht läuft. "glow" ist das Stadtlicht, das die Wolken von unten trifft.
export function createClouds({ sky, glow }) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      time,
      volume: { value: createNoiseVolume() },
      sky: { value: new THREE.Color(sky) },
      glow: { value: new THREE.Color(glow) },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      precision highp sampler3D;
      uniform float time;
      uniform sampler3D volume;
      uniform vec3 sky;
      uniform vec3 glow;
      varying vec3 vWorld;

      const float BOTTOM = 45.0;
      const float TOP = 85.0;
      const int STEPS = 20;

      float density(vec3 p) {
        p.x += time * 2.0;
        float shape = texture(volume, p * 0.0006).r * 0.55
                    + texture(volume, p * 0.0016).r * 0.3
                    + texture(volume, p * 0.0050).r * 0.15;
        float height = (p.y - BOTTOM) / (TOP - BOTTOM);
        float falloff = smoothstep(0.0, 0.25, height) * smoothstep(1.0, 0.5, height);
        return smoothstep(0.46, 0.6, shape) * falloff;
      }

      void main() {
        vec3 ray = normalize(vWorld - cameraPosition);
        float up = max(ray.y, 0.03);
        float start = BOTTOM / up;
        float stepLength = (TOP - BOTTOM) / up / float(STEPS);

        // Versatz pro Pixel verhindert sichtbare Stufen.
        start += stepLength * fract(sin(dot(gl_FragCoord.xy, vec2(12.99, 78.23))) * 43758.5);

        vec3 light = vec3(0.0);
        float visible = 1.0;
        for (int i = 0; i < STEPS && visible > 0.03; i++) {
          vec3 p = cameraPosition + ray * (start + stepLength * float(i));
          float d = density(p);
          float absorbed = 1.0 - exp(-d * stepLength * 0.035);
          float height = (p.y - BOTTOM) / (TOP - BOTTOM);
          vec3 color = mix(glow, sky * 1.6, smoothstep(0.0, 0.8, height)) * (1.3 - 0.8 * d);
          light += color * absorbed * visible;
          visible *= 1.0 - absorbed;
        }

        // Am Horizont in den Dunst der Stadt übergehen.
        vec3 color = light + sky * visible;
        gl_FragColor = vec4(mix(glow * 0.35, color, smoothstep(0.0, 0.1, ray.y)), 1.0);
      }`,
    depthWrite: false,
  });

  const clouds = new THREE.Mesh(new THREE.PlaneGeometry(240, 90), material);
  clouds.position.set(0, 40, -80);
  return clouds;
}

// --- Regen ---

// Jeder Tropfen ist eine kurze Linie. Die Bewegung rechnet die Grafikkarte.
export function createRain({ min, max, count }) {
  const position = [];
  const tail = [];
  for (let i = 0; i < count; i++) {
    const drop = ['x', 'y', 'z'].map((axis) => THREE.MathUtils.randFloat(min[axis], max[axis]));
    position.push(...drop, ...drop);
    tail.push(0, 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('tail', new THREE.Float32BufferAttribute(tail, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: { time, height: { value: max.y - min.y } },
    vertexShader: `
      uniform float time;
      uniform float height;
      attribute float tail;
      varying float vTail;
      void main() {
        vec3 p = position;
        float speed = 11.0 + 3.0 * fract(p.x * 17.0);
        p.y = mod(p.y - time * speed, height) + tail * 0.35;
        p.x += tail * 0.02;
        vTail = tail;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      varying float vTail;
      void main() {
        gl_FragColor = vec4(0.55, 0.7, 0.95, 0.28 * (1.0 - vTail));
      }`,
    transparent: true,
    depthWrite: false,
  });

  const rain = new THREE.LineSegments(geometry, material);
  rain.frustumCulled = false;
  rain.layers.set(MAIN_CAMERA_LAYER);
  return rain;
}

// --- Nasser Boden ---

// Dünner Wasserfilm, der die Szene spiegelt. Pfützen spiegeln stärker als
// nasse Steine, Regentropfen erzeugen Ringe.
export function createWetGround(width, depth) {
  const ground = new Reflector(new THREE.PlaneGeometry(width, depth), {
    textureWidth: 1024,
    textureHeight: 576,
    multisample: 0,
    shader: {
      name: 'WetGround',
      uniforms: { tDiffuse: { value: null }, textureMatrix: { value: null }, color: { value: null } },
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 vMirror;
        varying vec3 vWorld;
        void main() {
          vMirror = textureMatrix * vec4(position, 1.0);
          vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float time;
        varying vec4 vMirror;
        varying vec3 vWorld;
        ${NOISE_2D}

        // Ein Tropfenring pro Feld, mit zufälligem Ort und Zeitpunkt.
        vec2 ripple(vec2 p) {
          vec2 cell = floor(p);
          float phase = time * 1.3 + hash(cell) * 7.0;
          vec2 center = 0.3 + 0.4 * vec2(hash(cell + floor(phase)), hash(cell - floor(phase)));
          vec2 offset = fract(p) - center;
          float distance = length(offset);
          float age = fract(phase);
          float ring = sin((distance - age * 0.3) * 60.0) * smoothstep(0.06, 0.0, abs(distance - age * 0.3));
          return offset / max(distance, 0.001) * ring * (1.0 - age);
        }

        void main() {
          // Auf das Voxelraster runden, damit Pfützen zum Stil passen.
          vec2 voxel = floor(vWorld.xz * 16.0) / 16.0;
          float puddle = smoothstep(0.5, 0.62, noise(voxel * 1.1) * 0.7 + noise(voxel * 3.1) * 0.3);

          vec2 bump = ripple(vWorld.xz * 2.5) * 0.012;
          bump += (vec2(hash(voxel), hash(voxel + 7.0)) - 0.5) * 0.02 * (1.0 - puddle);

          vec2 uv = vMirror.xy / vMirror.w + bump;
          vec3 mirror = textureLod(tDiffuse, uv, mix(3.0, 0.5, puddle)).rgb;
          mirror = min(mirror, 1.5); // grelle Lichter dürfen nicht blenden

          // Je flacher der Blick, desto stärker die Spiegelung (Fresnel).
          vec3 view = normalize(cameraPosition - vWorld);
          float fresnel = pow(1.0 - view.y, 3.0);
          float strength = mix(0.3, 0.85, puddle) * mix(0.35, 1.0, fresnel);
          gl_FragColor = vec4(mirror * strength, strength);
        }`,
    },
  });

  ground.material.uniforms.time = time;
  ground.material.transparent = true;
  ground.material.premultipliedAlpha = true;
  ground.material.depthWrite = false;

  // Verkleinerte Stufen des Spiegelbilds dienen als Unschärfe für raue Steine.
  const { texture } = ground.getRenderTarget();
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;

  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0.005;
  ground.layers.set(MAIN_CAMERA_LAYER);
  return ground;
}

// --- Dampf ---

export function createSteam(width, height, color) {
  const material = new THREE.ShaderMaterial({
    uniforms: { time, color: { value: new THREE.Color(color) } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float time;
      uniform vec3 color;
      varying vec2 vUv;
      ${NOISE_2D}

      void main() {
        vec2 p = vec2(vUv.x * 3.0, vUv.y * 4.0 - time * 0.9);
        float swirl = noise(p + noise(p * 1.7) * 1.2) * 0.65 + noise(p * 3.0) * 0.35;

        // Unten schmal, nach oben breiter und dünner.
        float spread = mix(0.12, 0.45, vUv.y);
        float shape = smoothstep(spread, 0.0, abs(vUv.x - 0.5));
        shape *= smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.3, vUv.y);
        gl_FragColor = vec4(color, smoothstep(0.25, 0.8, swirl) * shape * 0.5);
      }`,
    transparent: true,
    depthWrite: false,
  });

  const steam = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  steam.geometry.translate(0, height / 2, 0);
  return steam;
}

// --- Energiewürfel ---

// Durchsichtiger, leicht leuchtender Würfel mit hellen Kanten.
// Die Farbe kommt aus der Instanzfarbe des InstancedMesh.
export function createEnergyMaterial() {
  const material = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.4, envMapIntensity: 0.4 });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCube;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCube = position;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float time;
        varying vec3 vCube;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Abstand zur Kante: Von drei Achsen ist die größte immer die Fläche
        // selbst, die mittlere zeigt, wie nah die nächste Kante ist.
        vec3 a = abs(vCube) * 2.0;
        float middle = max(min(a.x, a.y), min(max(a.x, a.y), a.z));
        float edge = step(0.75, middle);

        // Kleine Voxel im Inneren, die unruhig pulsieren.
        vec3 voxel = floor(vCube * 8.0 + 0.01);
        float random = fract(sin(dot(voxel, vec3(12.99, 78.23, 37.72))) * 43758.5);
        float energy = 0.5 + 0.5 * sin(time * 2.0 + random * 6.28);

        diffuseColor.a = mix(0.72 + 0.13 * energy, 1.0, edge);

        // Wenig Fremdlicht, viel Eigenlicht: So bleibt die Farbe des Klotzes
        // auch neben Neonschildern eindeutig.
        diffuseColor.rgb *= 0.35;
        totalEmissiveRadiance += vColor.rgb * mix(0.2 + 0.2 * energy, 0.85, edge);`);
  };
  return material;
}
