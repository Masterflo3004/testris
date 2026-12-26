# Erklärung des Codes

## Starten

Die Seite läuft ohne Build-Schritt. Auf GitHub Pages reicht es, den Branch als Quelle auszuwählen.
Lokal wird ein kleiner Webserver benötigt, weil Browser Module nicht direkt von der Festplatte laden:

```bash
python3 -m http.server
```

Danach `http://localhost:8000` öffnen.

**Steuerung:** Links/Rechts bewegt den Klotz, Hoch dreht im Uhrzeigersinn, Runter dagegen.
Nach dem Verlieren startet Enter ein neues Spiel.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `index.html`, `style.css` | Einstiegspunkt der Website, bindet three.js und `src/main.js` ein |
| `src/main.js` | Hauptschleife und Eingabe |
| `src/game.js` | Spielregeln: Raster, Klötze, Reihen, Punkte. Kennt keine Grafik |
| `src/render.js` | Kamera, Spielfeld, Anzeigen, Nachbearbeitung |
| `src/stages.js` | Kulissen und ihre zufällige Auswahl |
| `src/vfx.js` | Wolken, Regen, nasser Boden, Dampf, Energiewürfel |
| `src/nvx.js` | Lädt nvx-Modelle, baut Geometrie, Schrift und das Voxelmaterial |
| `models/` | Voxelmodelle im Format nvx, pro Stage ein Unterordner |
| `lib/three/` | three.js 0.188.0, unverändert, nur die benötigten Dateien |

## Ablauf eines Bildes

1. `main.js` misst die vergangene Zeit und ruft `game.update()` auf.
2. `game.js` bewegt den Klotz in ganzen Kästchen, sobald die Fallzeit abgelaufen ist.
3. `render.js` liest den Spielstand und setzt die Würfel, den Text und die Kulisse.
4. Danach folgen Leuchteffekt (Bloom) und Farbanpassung.

## Spielregeln in `game.js`

- **Raster:** `grid[y][x]` enthält eine Farbe oder `null`. `y = 0` ist die unterste Reihe.
- **Tempo:** Ein Kästchen dauert anfangs 0,3 s und nähert sich mit steigenden Punkten 0,05 s.
  Die Werte stehen als Konstanten am Anfang der Datei.
- **Drehen:** Ist der Platz belegt, wird der Klotz um bis zu zwei Kästchen seitlich verschoben.
  Passt er auch dann nicht, dreht er sich nicht.
- **Punkte:** Kästchen in den gefüllten Reihen x Anzahl der gefüllten Reihen.
  Eine Reihe gibt also 10, zwei geben 40, drei 90 und vier 160 Punkte.
- **Verloren:** wenn ein abgelegter Klotz die oberste Reihe belegt oder der nächste keinen Platz hat.

## Voxelmodelle in `nvx.js`

- `loadNvx()` entpackt die Datei in ein Raster. Bildkacheln (`tiles`) werden nicht unterstützt.
- `buildGeometry()` erzeugt nur sichtbare Flächen und fasst gleiche Nachbarn zu Rechtecken zusammen.
- Farbe, Rauheit, Metall und Leuchten stehen in den Eckpunkten. Alle Modelle teilen sich ein Material.
- Von den nvx-Animationen sind Pulsieren, Blinken und Flackern umgesetzt.
- `textGrid()` setzt Texte aus `models/font.nvx.json` zusammen. Die Datei enthält alle Zeichen
  nebeneinander, das Feld `glyphs` nennt ihre Reihenfolge. Jedes Zeichen ist gleich breit.

## Leistung

Ziel sind mindestens 60 Bilder pro Sekunde:

- Wiederholte Modelle und alle Würfel werden als Instanzen gezeichnet.
- Regen, Dampf und Wolken berechnet allein die Grafikkarte.
- Nur ein Licht wirft Schatten, die Spiegelung hat eine feste, kleinere Auflösung.
- `createQualityControl()` in `render.js` senkt die Auflösung schrittweise, wenn die Bildrate zu niedrig ist.

## Neue Stage hinzufügen

1. Beschreibung in `docs/specs/stages/` anlegen.
2. Modelle in `models/<name>/` ablegen.
3. In `src/stages.js` eine Funktion schreiben, die `{ group, update }` liefert.
4. Die Funktion in die Liste `STAGES` eintragen.
