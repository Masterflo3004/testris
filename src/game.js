// Spiellogik: Raster, Klötze, Reihen und Punkte.
// Diese Datei weiß nichts von der Grafik.

export const COLUMNS = 10;
export const ROWS = 30;

// Fallzeit pro Kästchen in Sekunden: Start, Untergrenze und
// wie viele Punkte es dauert, bis sich das Tempo deutlich erhöht.
const START_INTERVAL = 0.3;
const MIN_INTERVAL = 0.05;
const SPEED_SCORE = 600;

// Die sieben "one-sided Tetrominos". Jede Zahl steht für ein Kästchen [x, y]
// in einem Quadrat der Kantenlänge "size". y zeigt nach oben.
const SHAPES = [
  { size: 4, color: 0x19d3ff, cells: [[0, 2], [1, 2], [2, 2], [3, 2]] }, // I
  { size: 2, color: 0xffd21e, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] }, // O
  { size: 3, color: 0xb04dff, cells: [[0, 1], [1, 1], [2, 1], [1, 2]] }, // T
  { size: 3, color: 0x3dff6e, cells: [[0, 1], [1, 1], [1, 2], [2, 2]] }, // S
  { size: 3, color: 0xff3048, cells: [[0, 2], [1, 2], [1, 1], [2, 1]] }, // Z
  { size: 3, color: 0x3c66ff, cells: [[0, 2], [0, 1], [1, 1], [2, 1]] }, // J
  { size: 3, color: 0xff8a1e, cells: [[2, 2], [0, 1], [1, 1], [2, 1]] }, // L
];

// Seitliche Verschiebungen, die beim Drehen nacheinander versucht werden,
// falls eine Wand oder ein anderer Klotz im Weg ist.
const ROTATION_SHIFTS = [0, -1, 1, -2, 2];

function randomShape() {
  return SHAPES[Math.floor(Math.random() * SHAPES.length)];
}

export class Game {
  constructor() {
    // grid[y][x] enthält die Farbe des Kästchens oder null. y = 0 ist unten.
    this.grid = Array.from({ length: ROWS }, () => Array(COLUMNS).fill(null));
    this.score = 0;
    this.over = false;
    this.fallTimer = 0;
    this.next = randomShape();
    this.spawn();
  }

  // Zeit, die der Klotz für ein Kästchen braucht. Sinkt mit jedem Punkt.
  get fallInterval() {
    const slowdown = Math.exp(-this.score / SPEED_SCORE);
    return MIN_INTERVAL + (START_INTERVAL - MIN_INTERVAL) * slowdown;
  }

  // Lässt die Zeit weiterlaufen und bewegt den Klotz in ganzen Kästchen.
  update(deltaSeconds) {
    this.fallTimer += deltaSeconds;

    while (!this.over && this.fallTimer >= this.fallInterval) {
      this.fallTimer -= this.fallInterval;
      this.step();
    }
  }

  // Bewegt den Klotz seitlich: -1 = links, 1 = rechts.
  move(direction) {
    this.tryPlace(this.piece.cells, this.piece.x + direction, this.piece.y);
  }

  // Dreht den Klotz: 1 = im Uhrzeigersinn, -1 = dagegen.
  rotate(direction) {
    const last = this.piece.size - 1;
    const rotated = this.piece.cells.map(([x, y]) =>
      direction > 0 ? [y, last - x] : [last - y, x]
    );

    ROTATION_SHIFTS.some((shift) =>
      this.tryPlace(rotated, this.piece.x + shift, this.piece.y)
    );
  }

  // --- Interne Schritte ---

  // Holt den nächsten Klotz an den oberen Rand des Spielfelds.
  spawn() {
    const shape = this.next;
    const top = Math.max(...shape.cells.map(([, y]) => y));

    this.piece = {
      ...shape,
      x: Math.floor((COLUMNS - shape.size) / 2),
      y: ROWS - 1 - top,
    };
    this.next = randomShape();
    this.over = !this.fits(this.piece.cells, this.piece.x, this.piece.y);
  }

  // Ein Kästchen nach unten, oder ablegen, falls der Weg blockiert ist.
  step() {
    if (this.tryPlace(this.piece.cells, this.piece.x, this.piece.y - 1)) {
      return;
    }

    for (const [x, y] of this.piece.cells) {
      this.grid[this.piece.y + y][this.piece.x + x] = this.piece.color;
    }
    this.clearFullRows();

    // Verloren, sobald liegende Klötze das obere Ende erreichen.
    if (this.grid[ROWS - 1].some((cell) => cell !== null)) {
      this.piece.cells = [];
      this.over = true;
    } else {
      this.spawn();
    }
  }

  // Punkte = Kästchen in den gefüllten Reihen x Anzahl der gefüllten Reihen.
  clearFullRows() {
    const remaining = this.grid.filter((row) => row.includes(null));
    const cleared = ROWS - remaining.length;

    this.score += cleared * COLUMNS * cleared;
    while (remaining.length < ROWS) {
      remaining.push(Array(COLUMNS).fill(null));
    }
    this.grid = remaining;
  }

  // Setzt den Klotz an die neue Stelle, falls dort Platz ist.
  tryPlace(cells, x, y) {
    if (this.over || !this.fits(cells, x, y)) {
      return false;
    }
    Object.assign(this.piece, { cells, x, y });
    return true;
  }

  fits(cells, offsetX, offsetY) {
    return cells.every(([x, y]) => this.grid[y + offsetY]?.[x + offsetX] === null);
  }
}
