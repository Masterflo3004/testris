// Lädt Voxelmodelle im Format nvx und baut daraus Geometrie für three.js.
// Unterstützt werden "voxels", "blocks" und Materialien. Bildkacheln ("tiles")
// nutzt dieses Projekt nicht, sie werden deshalb nicht ausgewertet.

import * as THREE from 'three';

export const VOXEL = 1 / 16; // Kantenlänge eines Voxels in Metern

const MATERIAL_MASK = 4095; // Bit 0-11: Material, Bit 12-15: Helligkeitsvariante
const VARIANT_RANGE = 0.12; // Varianten ändern die Helligkeit um bis zu 12 %

// Gemeinsame Uhr für alle animierten Materialien und Effekte.
export const time = { value: 0 };

// --- Laden ---

// Liefert { size, data, materials, glyphs }: ein dichtes Raster aus Voxelwerten.
export async function loadNvx(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: ${response.status}`);
  }
  const file = await response.json();
  if (file.format !== 'nvx' || file.version !== 1) {
    throw new Error(`${url}: keine nvx-Datei der Version 1`);
  }

  const blocks = file.blocks ?? [];
  const voxels = file.voxels && { at: [0, 0, 0], ...file.voxels };
  const parts = voxels ? [...blocks, voxels] : blocks;
  const size = [0, 1, 2].map((axis) =>
    Math.max(...parts.map((part) => part.at[axis] + part.size[axis]))
  );
  const grid = createGrid(size, file.materials);

  for (const { at, size: blockSize, fill } of blocks) {
    forEachCell(blockSize, (x, y, z) => {
      grid.data[cellIndex(size, at[0] + x, at[1] + y, at[2] + z)] = fill;
    });
  }

  // "voxels" liegt über "blocks" und überschreibt sie, auch mit Luft.
  if (voxels) {
    const values = decodeRuns(voxels.data);
    forEachCell(voxels.size, (x, y, z) => {
      const target = cellIndex(size, voxels.at[0] + x, voxels.at[1] + y, voxels.at[2] + z);
      grid.data[target] = values[cellIndex(voxels.size, x, y, z)];
    });
  }

  grid.glyphs = file.glyphs; // nur in der Schriftdatei vorhanden
  return grid;
}

function createGrid(size, materials) {
  return { size, materials, data: new Uint16Array(size[0] * size[1] * size[2]) };
}

// Reihenfolge laut Format: x außen, dann y, z läuft am schnellsten.
function cellIndex(size, x, y, z) {
  return (x * size[1] + y) * size[2] + z;
}

function forEachCell(size, callback) {
  for (let x = 0; x < size[0]; x++) {
    for (let y = 0; y < size[1]; y++) {
      for (let z = 0; z < size[2]; z++) {
        callback(x, y, z);
      }
    }
  }
}

// Entpackt die Paare (Anzahl, Wert).
function decodeRuns(runs) {
  const values = [];
  for (let i = 0; i < runs.length; i += 2) {
    for (let n = 0; n < runs[i]; n++) {
      values.push(runs[i + 1]);
    }
  }
  return values;
}

// --- Schrift ---

const GLYPH_ADVANCE = 6; // Zeichenbreite samt Abstand, für alle Zeichen gleich

// Setzt einen Text aus den Zeichen der Schriftdatei zu einem Raster zusammen.
export function textGrid(font, text) {
  const [, height, depth] = font.size;
  const size = [text.length * GLYPH_ADVANCE - 1, height, depth];
  const grid = createGrid(size, font.materials);

  [...text].forEach((character, position) => {
    const glyph = font.glyphs.indexOf(character);
    if (glyph < 0) {
      return; // Leerzeichen
    }
    forEachCell([GLYPH_ADVANCE - 1, height, depth], (x, y, z) => {
      grid.data[cellIndex(size, position * GLYPH_ADVANCE + x, y, z)] =
        font.data[cellIndex(font.size, glyph * GLYPH_ADVANCE + x, y, z)];
    });
  });
  return grid;
}

// --- Geometrie ---

// Baut die sichtbaren Flächen. Gleiche Nachbarflächen werden zu einem Rechteck
// zusammengefasst, damit die Grafikkarte möglichst wenig Dreiecke zeichnet.
// "rain" (0 bis 1) macht Oberflächen je nach Materialwert "wetness" dunkler und glatter.
export function buildGeometry(grid, rain = 0) {
  const buffers = { position: [], normal: [], color: [], surface: [], glow: [], index: [] };
  const looks = new Map(grid.materials.map((m) => [m.id, materialLook(m, rain)]));

  for (let axis = 0; axis < 3; axis++) {
    for (const direction of [1, -1]) {
      for (let layer = 0; layer < grid.size[axis]; layer++) {
        addLayer(grid, looks, buffers, axis, direction, layer);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(buffers.index);
  for (const [name, items] of [['position', 3], ['normal', 3], ['color', 3], ['surface', 3], ['glow', 3]]) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(buffers[name], items));
  }
  geometry.scale(VOXEL, VOXEL, VOXEL);
  return geometry;
}

// Übersetzt ein nvx-Material in die Werte, die pro Eckpunkt gespeichert werden.
function materialLook(material, rain) {
  const wet = (material.wetness ?? 0.5) * rain;
  const { color: glowColor = '#000000', strength = 0 } = material.emission ?? {};

  return {
    color: new THREE.Color(material.color ?? '#C8C8C8').multiplyScalar(1 - 0.35 * wet),
    surface: [
      (material.roughness ?? 0.902) * (1 - 0.6 * wet),
      material.metal ?? 0,
      material.animation ?? 0,
    ],
    glow: new THREE.Color(glowColor).multiplyScalar(strength).toArray(),
  };
}

// Eine Voxelschicht, von einer Seite betrachtet.
function addLayer(grid, looks, buffers, axis, direction, layer) {
  const { size, data } = grid;
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;
  const width = size[u];
  const height = size[v];
  const cell = [0, 0, 0];

  const valueAt = (depth, a, b) => {
    if (depth < 0 || depth >= size[axis]) {
      return 0;
    }
    cell[axis] = depth;
    cell[u] = a;
    cell[v] = b;
    return data[cellIndex(size, ...cell)];
  };

  // Maske der sichtbaren Flächen: Voxel vorhanden und davor ist Luft.
  const mask = new Uint16Array(width * height);
  for (let b = 0; b < height; b++) {
    for (let a = 0; a < width; a++) {
      if (!valueAt(layer + direction, a, b)) {
        mask[b * width + a] = valueAt(layer, a, b);
      }
    }
  }

  for (let b = 0; b < height; b++) {
    for (let a = 0; a < width; a++) {
      const value = mask[b * width + a];
      if (!value) {
        continue;
      }

      // Rechteck erst in der Breite, dann in der Höhe wachsen lassen.
      let w = 1;
      while (a + w < width && mask[b * width + a + w] === value) {
        w++;
      }
      let h = 1;
      while (b + h < height && rowMatches(mask, (b + h) * width + a, w, value)) {
        h++;
      }
      for (let row = b; row < b + h; row++) {
        mask.fill(0, row * width + a, row * width + a + w);
      }

      addQuad(buffers, looks, value, { axis, u, v, direction, layer, a, b, w, h });
    }
  }
}

function rowMatches(mask, start, length, value) {
  for (let i = start; i < start + length; i++) {
    if (mask[i] !== value) {
      return false;
    }
  }
  return true;
}

function addQuad(buffers, looks, value, { axis, u, v, direction, layer, a, b, w, h }) {
  const look = looks.get(value & MATERIAL_MASK);
  const brightness = 1 + (((value >> 12) / 15) * 2 - 1) * VARIANT_RANGE;
  const color = look.color.toArray().map((channel) => channel * brightness);
  const normal = [0, 0, 0];
  normal[axis] = direction;

  const first = buffers.position.length / 3;
  for (const [da, db] of [[0, 0], [w, 0], [w, h], [0, h]]) {
    const corner = [0, 0, 0];
    corner[axis] = direction > 0 ? layer + 1 : layer;
    corner[u] = a + da;
    corner[v] = b + db;

    buffers.position.push(...corner);
    buffers.normal.push(...normal);
    buffers.color.push(...color);
    buffers.surface.push(...look.surface);
    buffers.glow.push(...look.glow);
  }

  // Die Reihenfolge der Ecken bestimmt, welche Seite sichtbar ist.
  const corners = direction > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  buffers.index.push(...corners.map((corner) => first + corner));
}

// --- Material ---

// Ein Material für alle Modelle. Farbe, Rauheit, Metall und Leuchten kommen
// aus den Eckpunkten, so braucht jedes Modell nur einen Zeichenaufruf.
export const voxelMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 1,
  metalness: 1,
});

voxelMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.time = time;

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec3 surface;
      attribute vec3 glow;
      varying vec3 vSurface;
      varying vec3 vGlow;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vSurface = surface;
      vGlow = glow;`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform float time;
      varying vec3 vSurface;
      varying vec3 vGlow;

      // nvx-Animationen: 1 Pulsieren, 2 Blinken, 3 Flackern
      float glowAnimation(float kind) {
        if (kind > 2.5) return 1.0 - 0.6 * step(0.93, fract(sin(floor(time * 14.0)) * 43758.5));
        if (kind > 1.5) return step(0.5, fract(time * 0.7));
        if (kind > 0.5) return 0.8 + 0.2 * sin(time * 2.5);
        return 1.0;
      }`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor *= vSurface.x;`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      metalnessFactor *= vSurface.y;`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vGlow * glowAnimation(vSurface.z);`);
};
