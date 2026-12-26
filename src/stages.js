// Die Kulissen (Stages). Sie sind rein kosmetisch, bei jedem Spielstart
// wird eine zufällig ausgewählt.
//
// Eine Stage ist eine async-Funktion, die { group, update(seconds) } liefert:
//   group  - alle Objekte und Lichter der Kulisse
//   update - bewegt die Kulisse, wird einmal pro Bild aufgerufen
//
// Neue Stage: Beschreibung in docs/specs/stages/ anlegen, Funktion hier
// schreiben und in die Liste STAGES eintragen.
//
// Maße in Metern. Das Spielfeld steht bei z = 0, die Kamera schaut nach -z.

import * as THREE from 'three';
import { loadNvx, buildGeometry, voxelMaterial, VOXEL } from './nvx.js';
import { createClouds, createRain, createSteam, createWetGround } from './vfx.js';

const STAGES = [createStreet];
const loadedStages = new Map();

// Fertige Stages bleiben im Speicher, damit ein Neustart sofort beginnt.
export async function loadRandomStage() {
  const create = STAGES[Math.floor(Math.random() * STAGES.length)];
  if (!loadedStages.has(create)) {
    loadedStages.set(create, await create());
  }
  return loadedStages.get(create);
}

// --- Cyberpunk-Gasse (docs/specs/stages/street.md) ---

const ALLEY_HALF_WIDTH = 2.5;
const WALL_DEPTH = 3 * VOXEL;
const WALL_WIDTH = 72 * VOXEL;
const WALL_HEIGHT = 48 * VOXEL;
const FLOOR_TILE = 48 * VOXEL;
const FLOOR_Y = -2 * VOXEL; // Bodenkacheln sind 2 Voxel dick, Oberkante bei y = 0

const ALLEY_FRONT = 1; // Hier beginnt die Gasse
const ALLEY_START = ALLEY_FRONT - WALL_DEPTH;
const ALLEY_END = ALLEY_START - 2 * WALL_WIDTH; // Hier mündet sie in die Straße
const STREET_DEPTH = 96 * VOXEL;
const STREET_BACK = ALLEY_END - STREET_DEPTH;

const CAR_SPEED = 9; // Meter pro Sekunde
const CAR_LOOP = 45; // Meter bis dasselbe Auto wieder vorbeikommt

async function createStreet() {
  const names = [
    'wall', 'window', 'cobbles', 'road', 'trashcan', 'manhole', 'car', 'bar', 'tower',
  ];
  const geometries = Object.fromEntries(
    await Promise.all(names.map(async (name) => {
      const grid = await loadNvx(`models/street/${name}.nvx.json`);
      return [name, buildGeometry(grid, 1)];
    }))
  );

  const group = new THREE.Group();
  addHouses(group, geometries);
  addGround(group, geometries);
  addProps(group, geometries);
  addStreetLights(group);
  const cars = addCars(group, geometries.car);

  group.add(createClouds({ sky: 0x1c2748, glow: 0x8a5aa0 }));
  group.add(createRain({
    min: new THREE.Vector3(-8, 0, STREET_BACK),
    max: new THREE.Vector3(8, 12, 8),
    count: 1400,
  }));

  return {
    group,
    update(seconds) {
      for (const { object, lane } of cars) {
        const travelled = (seconds * CAR_SPEED + lane.offset) % CAR_LOOP;
        object.position.x = lane.direction * (travelled - CAR_LOOP / 2);
      }
    },
  };
}

// Setzt dasselbe Modell an viele Stellen: [x, y, z, Drehung um y].
function addCopies(group, geometry, places) {
  const mesh = new THREE.InstancedMesh(geometry, voxelMaterial, places.length);
  const dummy = new THREE.Object3D();

  places.forEach(([x, y, z, rotation = 0], index) => {
    dummy.position.set(x, y, z);
    dummy.rotation.y = rotation;
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function addHouses(group, geometries) {
  const wall = [];
  const windows = [];
  const quarterTurn = Math.PI / 2;

  for (let floor = 0; floor < 4; floor++) {
    const y = floor * WALL_HEIGHT;

    for (let part = 0; part < 2; part++) {
      // Seitenwände der Gasse, abwechselnd mit Fenstern
      const z = ALLEY_START - part * WALL_WIDTH;
      const left = [-ALLEY_HALF_WIDTH - WALL_DEPTH, y, z, quarterTurn];
      const right = [ALLEY_HALF_WIDTH + WALL_DEPTH, y, z - WALL_WIDTH, -quarterTurn];
      const hasWindow = floor > 0 && (floor + part) % 2 === 1;
      (hasWindow ? windows : wall).push(left);
      (hasWindow ? wall : windows).push(right);

      // Vorderseiten der beiden Häuser, zum Spieler gerichtet
      const x = ALLEY_HALF_WIDTH + part * WALL_WIDTH;
      const front = floor > 0 ? windows : wall;
      front.push([-x - WALL_WIDTH, y, ALLEY_START]);
      wall.push([x, y, ALLEY_START]); // rechts hängt die Anzeigetafel
    }
  }

  // Haus auf der anderen Straßenseite
  for (const x of [-WALL_WIDTH, 0]) {
    wall.push([x, 0, STREET_BACK - WALL_DEPTH]);
    wall.push([x, WALL_HEIGHT, STREET_BACK - WALL_DEPTH]);
  }

  addCopies(group, geometries.wall, wall);
  addCopies(group, geometries.window, windows);
}

function addGround(group, geometries) {
  const cobbles = [];
  const road = [];

  for (let column = -3; column < 3; column++) {
    const x = column * FLOOR_TILE;
    road.push([x, FLOOR_Y, STREET_BACK]);
    for (let row = 0; row < 6; row++) {
      cobbles.push([x, FLOOR_Y, ALLEY_END + row * FLOOR_TILE]);
    }
  }
  addCopies(group, geometries.cobbles, cobbles);
  addCopies(group, geometries.road, road);

  const water = createWetGround(18, 24);
  water.position.z = STREET_BACK + 12;
  group.add(water);
}

function addProps(group, geometries) {
  addCopies(group, geometries.trashcan, [
    [-2.4, 0, -1.2, 0.1],
    [-2.4, 0, -5.5, 0],
    [1.5, 0, -3.6, -0.15],
  ]);

  const manholes = [[1.35, 0, 0.1], [-1.6, 0, -3.4]];
  addCopies(group, geometries.manhole, manholes);
  for (const [x, y, z] of manholes) {
    const steam = createSteam(1.4, 2.4, 0x8f86b8);
    steam.position.set(x + 0.5, y + VOXEL, z + 0.5);
    group.add(steam);
  }

  addCopies(group, geometries.bar, [[-1.9, 0, STREET_BACK]]);
  addCopies(group, geometries.tower, [
    [-5.2, 5, -34],
    [-1.8, 2.5, -42],
    [2.2, 4, -36],
  ]);
}

function addStreetLights(group) {
  group.add(new THREE.HemisphereLight(0x5a6fae, 0x2a1c38, 1.1));

  // Neonlicht der Straße scheint in die Gasse und wirft lange Schatten.
  const street = new THREE.SpotLight(0xff5fb0, 260, 40, 0.5, 0.6);
  street.position.set(1.2, 6, STREET_BACK + 0.8);
  street.target.position.set(0, 1.5, 0);
  street.castShadow = true;
  street.shadow.mapSize.set(1024, 1024);
  street.shadow.camera.near = 1;
  street.shadow.bias = -0.002;
  street.shadow.normalBias = 0.03;
  group.add(street, street.target);

  // Schwache Straßenlaterne hinter dem Spieler, damit alles lesbar bleibt.
  const lantern = new THREE.SpotLight(0xa8c4ff, 260, 40, 0.75, 1);
  lantern.position.set(-3, 11, 12);
  lantern.target.position.set(0, 3, 0);
  group.add(lantern, lantern.target);

  // Farbiger Schein der beiden Leuchtschilder
  const bar = new THREE.PointLight(0xff2d8a, 45, 14);
  bar.position.set(-0.5, 3.2, STREET_BACK + 1);
  const cyan = new THREE.PointLight(0x19d3ff, 30, 14);
  cyan.position.set(0.8, 4.9, STREET_BACK + 1.2);
  group.add(bar, cyan);
}

// Zwei Autos, auf jeder Spur eines.
function addCars(group, geometry) {
  const lanes = [
    { direction: 1, z: STREET_BACK + 3.9, offset: 0 },
    { direction: -1, z: STREET_BACK + 2.1, offset: CAR_LOOP / 2 + 5 },
  ];

  return lanes.map((lane) => {
    const mesh = new THREE.Mesh(geometry, voxelMaterial);
    mesh.position.set(-34 * VOXEL, 0, -14 * VOXEL); // Modell mittig setzen
    mesh.castShadow = true;

    const headlight = new THREE.PointLight(0xcfe6ff, 30, 9);
    headlight.position.set(3, 0.8, 0);

    const object = new THREE.Group();
    object.add(mesh, headlight);
    object.position.z = lane.z;
    object.rotation.y = lane.direction > 0 ? 0 : Math.PI;
    group.add(object);
    return { object, lane };
  });
}
