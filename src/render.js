// Zeichnet die Szene mit three.js: Kamera, Spielfeld, Anzeigen und Nachbearbeitung.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { COLUMNS, ROWS } from './game.js';
import { loadNvx, buildGeometry, textGrid, voxelMaterial, time, VOXEL } from './nvx.js';
import { createEnergyMaterial, MAIN_CAMERA_LAYER } from './vfx.js';

// Maße in Metern
const CELL = 4 * VOXEL; // Kantenlänge eines Kästchens
const BOARD_WIDTH = COLUMNS * CELL;
const BOARD_HEIGHT = ROWS * CELL;
const BOARD_BOTTOM = 0.15;
const PANEL = { x: 2.95, y: 1.6, z: 1, width: 60 * VOXEL };

// Bereich um die Bildmitte, der bei jedem Seitenverhältnis sichtbar sein muss
const CAMERA_DISTANCE = 13;
const VIEW_HALF_HEIGHT = 4.3;
const VIEW_HALF_WIDTH = 7.4;

// Auflösung: Sinkt die Bildrate unter das Ziel, wird schrittweise verkleinert.
const TARGET_FPS = 60;
const MAX_PIXEL_RATIO = 1.5;
const MIN_PIXEL_RATIO = 0.5;
const FRAMES_PER_CHECK = 60;

export async function createView() {
  const [font, panel] = await Promise.all([
    loadNvx('models/font.nvx.json'),
    loadNvx('models/panel.nvx.json'),
  ]);

  const renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x1a1430, 0.016);
  scene.environmentIntensity = 0.6;

  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 200);
  camera.position.set(0, 5, CAMERA_DISTANCE);
  camera.lookAt(0, BOARD_BOTTOM + BOARD_HEIGHT / 2, 0);
  camera.layers.enable(MAIN_CAMERA_LAYER);

  const cubes = createCubes();
  const score = createText(font, 1.5);
  const gameOver = createGameOver(font);
  scene.add(createBoardFrame(), cubes, createPanel(panel, font, score), gameOver.group);

  const composer = createComposer(renderer, scene, camera);
  const quality = createQualityControl(composer);

  function resize() {
    const aspect = innerWidth / innerHeight;
    const halfHeight = Math.max(VIEW_HALF_HEIGHT, VIEW_HALF_WIDTH / aspect);
    camera.aspect = aspect;
    camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(halfHeight / CAMERA_DISTANCE));
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
  }
  addEventListener('resize', resize);
  resize();

  let stage;

  return {
    // Tauscht die Kulisse aus.
    setStage(newStage) {
      if (newStage === stage) {
        return;
      }
      if (stage) {
        scene.remove(stage.group);
      }
      stage = newStage;
      scene.add(stage.group);
      updateEnvironment(renderer, scene);
    },

    // Zeichnet ein Bild des aktuellen Spielstands.
    draw(game, seconds, deltaSeconds) {
      time.value = seconds;
      stage.update(seconds);
      updateCubes(cubes, game);
      score.set(String(game.score));
      gameOver.update(game);
      composer.render();
      quality.update(deltaSeconds);
    },
  };
}

// --- Spielfeld ---

// Mittelpunkt eines Kästchens in der Szene
function cellPosition(x, y) {
  return [
    (x + 0.5) * CELL - BOARD_WIDTH / 2,
    (y + 0.5) * CELL + BOARD_BOTTOM,
    0,
  ];
}

// Alle Kästchen in einem Mesh: volles Raster, fallender und nächster Klotz.
function createCubes() {
  const cubes = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    createEnergyMaterial(),
    COLUMNS * ROWS + 8
  );
  cubes.setColorAt(0, new THREE.Color()); // legt den Farbspeicher an
  cubes.frustumCulled = false;
  cubes.castShadow = true;
  return cubes;
}

const matrix = new THREE.Matrix4();
const color = new THREE.Color();

function updateCubes(cubes, game) {
  cubes.count = 0;

  const add = (position, hexColor) => {
    matrix.makeScale(CELL * 0.96, CELL * 0.96, CELL * 0.96).setPosition(...position);
    cubes.setMatrixAt(cubes.count, matrix);
    cubes.setColorAt(cubes.count, color.set(hexColor));
    cubes.count++;
  };

  game.grid.forEach((row, y) => row.forEach((cell, x) => {
    if (cell !== null) {
      add(cellPosition(x, y), cell);
    }
  }));

  const { piece, next } = game;
  for (const [x, y] of piece.cells) {
    add(cellPosition(piece.x + x, piece.y + y), piece.color);
  }

  // Vorschau mittig in der oberen Hälfte der Anzeigetafel
  const bounds = new THREE.Box2().setFromPoints(next.cells.map(([x, y]) => new THREE.Vector2(x, y)));
  const center = bounds.getCenter(new THREE.Vector2());
  for (const [x, y] of next.cells) {
    add([
      PANEL.x + PANEL.width / 2 + (x - center.x) * CELL,
      PANEL.y + 58 * VOXEL + (y - center.y) * CELL,
      PANEL.z + 0.35,
    ], next.color);
  }

  cubes.instanceMatrix.needsUpdate = true;
  cubes.instanceColor.needsUpdate = true;
}

// Dunkle Rückwand, feines Raster und leuchtender Rahmen
function createBoardFrame() {
  const lines = [];
  for (let x = 1; x < COLUMNS; x++) {
    lines.push(x * CELL, 0, 0, x * CELL, BOARD_HEIGHT, 0);
  }
  for (let y = 1; y < ROWS; y++) {
    lines.push(0, y * CELL, 0, BOARD_WIDTH, y * CELL, 0);
  }
  const grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)),
    new THREE.LineBasicMaterial({ color: 0x4fb8e8, transparent: true, opacity: 0.16 })
  );

  const back = createDarkPlane(BOARD_WIDTH, BOARD_HEIGHT, 0.72);
  back.position.set(BOARD_WIDTH / 2, BOARD_HEIGHT / 2, -0.01);

  const frame = new THREE.Group();
  frame.add(back, grid);

  const edgeMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x19d3ff).multiplyScalar(1.6) });
  const addEdge = (width, height, x, y) => {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(width, height, CELL), edgeMaterial);
    edge.position.set(x, y, CELL / 2);
    frame.add(edge);
  };
  const thickness = VOXEL / 2;
  addEdge(thickness, BOARD_HEIGHT, -thickness / 2, BOARD_HEIGHT / 2);
  addEdge(thickness, BOARD_HEIGHT, BOARD_WIDTH + thickness / 2, BOARD_HEIGHT / 2);
  addEdge(BOARD_WIDTH + 2 * thickness, thickness, BOARD_WIDTH / 2, -thickness / 2);

  frame.position.set(-BOARD_WIDTH / 2, BOARD_BOTTOM, -CELL / 2);
  return frame;
}

function createDarkPlane(width, height, opacity) {
  return new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ color: 0x04060c, transparent: true, opacity, depthWrite: false })
  );
}

// --- Schrift und Anzeigen ---

// Text aus Voxeln, waagerecht um seine Position zentriert.
// Die Geometrie wird nur neu gebaut, wenn sich der Text ändert.
function createText(font, scale = 1, text = '') {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), voxelMaterial);
  let current = '';

  function set(newText) {
    if (newText === current) {
      return;
    }
    current = newText;
    const grid = textGrid(font, newText);
    mesh.geometry.dispose();
    mesh.geometry = buildGeometry(grid);
    mesh.geometry.translate(-grid.size[0] * VOXEL / 2, 0, 0);
  }

  mesh.scale.setScalar(scale);
  set(text);
  return { mesh, set };
}

// Tafel rechts: oben der nächste Klotz, darunter die Punkte
function createPanel(panelGrid, font, score) {
  const panel = new THREE.Group();
  panel.add(new THREE.Mesh(buildGeometry(panelGrid, 1), voxelMaterial));

  const addText = (mesh, y) => {
    mesh.position.set(PANEL.width / 2, y * VOXEL, 3 * VOXEL);
    panel.add(mesh);
  };
  addText(createText(font, 1, 'NÄCHSTER').mesh, 77);
  addText(createText(font, 1, 'PUNKTE').mesh, 24);
  addText(score.mesh, 8);

  panel.position.set(PANEL.x, PANEL.y, PANEL.z);
  return panel;
}

function createGameOver(font) {
  const group = new THREE.Group();
  const back = createDarkPlane(4.4, 2.3, 0.95);
  const title = createText(font, 1.3, 'VERLOREN').mesh;
  const hint = createText(font, 1, 'ENTER NEU').mesh;

  title.position.set(0, 0.25, 0.05);
  hint.position.set(0, -0.75, 0.05);
  group.add(back, title, hint);
  group.position.set(0, 4.4, 1.2);

  return {
    group,
    update(game) {
      group.visible = game.over;
    },
  };
}

// --- Licht und Nachbearbeitung ---

// Nimmt die Kulisse einmal rundum auf, damit sich Metall und Würfel darin spiegeln.
function updateEnvironment(renderer, scene) {
  const generator = new THREE.PMREMGenerator(renderer);
  scene.environment = generator.fromScene(scene, 0.02, 0.1, 200, {
    position: new THREE.Vector3(0, 4, 2),
  }).texture;
  generator.dispose();
}

function createComposer(renderer, scene, camera) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.35, 0.5, 1));
  composer.addPass(new OutputPass());
  return composer;
}

// Hält die Bildrate, indem bei Bedarf die Auflösung sinkt.
function createQualityControl(composer) {
  let pixelRatio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
  let frames = [];
  composer.setPixelRatio(pixelRatio);

  return {
    update(deltaSeconds) {
      frames.push(deltaSeconds);
      if (frames.length < FRAMES_PER_CHECK) {
        return;
      }

      // Der Median ignoriert einzelne Ruckler, etwa beim Laden.
      const median = frames.sort((a, b) => a - b)[FRAMES_PER_CHECK / 2];
      frames = [];
      if (median > 1.1 / TARGET_FPS && pixelRatio > MIN_PIXEL_RATIO) {
        pixelRatio = Math.max(MIN_PIXEL_RATIO, pixelRatio * 0.85);
        composer.setPixelRatio(pixelRatio);
      }
    },
  };
}
