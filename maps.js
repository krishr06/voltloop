// Each map is an outline: distance from the centre for every angle.
export const SIZE = 128;
export const MID = SIZE / 2;
const { cos, sin } = Math;
const shapes = [
  ['Trefoil', (a) => 51 + 8 * cos(3 * a)],
  ['Hourglass', (a) => 45 + 14 * cos(2 * a) + 2 * sin(3 * a)],
  ['Spill', (a) => 47 + 5 * cos(2 * a + 0.6) + 5 * sin(3 * a + 1.1) + 3 * cos(5 * a)],
];

export const MAPS = shapes.map(([name, rim]) => {
  const inside = (x, y, gap = 0) => Math.hypot(x - MID, y - MID) <= rim(Math.atan2(y - MID, x - MID)) - gap;
  const arena = new Uint8Array(SIZE * SIZE);
  const strip = []; // [edge cell, nearest cell a glider can reach]
  const centre = (c) => [(c % SIZE) + 0.5, Math.floor(c / SIZE) + 0.5];
  for (let c = 0; c < arena.length; c++) if (inside(...centre(c))) arena[c] = 1;
  for (let c = 0; c < arena.length; c++) {
    const [x, y] = centre(c);
    if (!arena[c] || inside(x, y, 1)) continue;
    let best = -1, dist = Infinity;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.hypot(dx, dy);
      if (d < dist && inside(x + dx, y + dy, 1)) { dist = d; best = c + dy * SIZE + dx; }
    }
    if (best >= 0) strip.push([c, best]);
  }
  const outline = Array.from({ length: 180 }, (_, i) => +rim(i * Math.PI / 90).toFixed(2));
  return { name, rim, inside, arena, strip, outline, area: arena.reduce((a, b) => a + b, 0) };
});
