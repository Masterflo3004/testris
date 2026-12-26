// Einstieg: Eingabe und Hauptschleife.

import { Game } from './game.js';
import { createView } from './render.js';
import { loadRandomStage } from './stages.js';

// Nach einer Pause (z. B. anderer Tab) soll der Klotz nicht nach unten springen.
const MAX_DELTA = 0.1;

async function main() {
  const view = await createView();
  let game;

  async function start() {
    view.setStage(await loadRandomStage());
    game = new Game();
  }
  await start();

  addEventListener('keydown', (event) => {
    if (event.key.startsWith('Arrow')) {
      event.preventDefault(); // Seite nicht scrollen
    }

    // Gehaltene Tasten wiederholen nur die seitliche Bewegung.
    if (event.key === 'ArrowLeft') {
      game.move(-1);
    } else if (event.key === 'ArrowRight') {
      game.move(1);
    } else if (event.repeat) {
      return;
    } else if (event.key === 'ArrowUp') {
      game.rotate(1);
    } else if (event.key === 'ArrowDown') {
      game.rotate(-1);
    } else if (event.key === 'Enter' && game.over) {
      start();
    }
  });

  let last = performance.now();

  function frame(now) {
    const delta = Math.max(0, now - last) / 1000;
    last = now;
    game.update(Math.min(delta, MAX_DELTA));
    view.draw(game, now / 1000, delta);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch((error) => {
  console.error(error);
  document.body.textContent = `Testris konnte nicht starten: ${error.message}`;
});
