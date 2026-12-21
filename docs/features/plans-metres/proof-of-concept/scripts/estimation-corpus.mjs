const shapes = ['rectangle', 'L', 'U', 'escalier'];
const profiles = ['reparti', 'mur-unique', 'correle'];
const scales = [[250, 1500], [2000, 12000], [30000, 199800]];
const scaleNames = ['petit', 'courant', 'long'];

function randomGenerator(seed) {
  return limit => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % limit;
  };
}

function contour(shape, w, h, dx, dy) {
  switch (shape) {
    case 'rectangle':
      return { points: [[0, 0], [w, 0], [w, h], [0, h]], area: w * h };
    case 'L':
      return { points: [[dx, 0], [w, 0], [w, h], [0, h], [0, dy], [dx, dy]],
        area: w * h - dx * dy };
    case 'U': {
      // Encoche étroite de largeur 1..30 mm ouverte vers le bas.
      const notch = 1 + dx % 30;
      return { points: [[0, 0], [w, 0], [w, h], [dx + notch, h],
        [dx + notch, dy], [dx, dy], [dx, h], [0, h]], area: w * h - notch * (h - dy) };
    }
    default:
      return { points: [[0, 0], [w - 2 * dx, 0], [w - 2 * dx, dy], [w - dx, dy],
        [w - dx, 2 * dy], [w, 2 * dy], [w, h], [0, h]], area: w * h - 3 * dx * dy };
  }
}

function toWalls(points) {
  return points.map(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    const dx = nextX - x, dy = nextY - y;
    const dir = dx ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N');
    return { id: 'm' + i, dir, mm: Math.abs(dx) + Math.abs(dy) };
  });
}

function perturb(walls, axis, signed, profile) {
  if (!signed) return;
  const [positive, negative] = axis === 0 ? ['E', 'W'] : ['S', 'N'];
  // Utiliser les deux murs les plus longs pour obtenir tous les bins, même sur les U étroits.
  const longest = dir => walls.filter(wall => wall.dir === dir).reduce((a, b) => a.mm >= b.mm ? a : b);
  const a = longest(positive), b = longest(negative);
  const magnitude = Math.abs(signed);
  const rising = signed > 0 ? a : b;
  const falling = signed > 0 ? b : a;
  if (profile === 'reparti') {
    const half = Math.floor(magnitude / 2);
    rising.mm += magnitude - half;
    falling.mm -= half;
  } else if (profile === 'correle') {
    const bias = Math.ceil(magnitude / 2);
    rising.mm += magnitude + bias;
    falling.mm += bias;
  } else {
    rising.mm += magnitude;
  }
}

export function generateCorpus(grid, seed, usedShapes = new Set()) {
  const random = randomGenerator(seed);
  const rows = [];
  for (const shape of shapes) {
    for (const bin of grid.residual_bins_mm) {
      for (let i = 0; i < grid.generated_trials_per_bin_per_shape; i++) {
        const profile = profiles[i % profiles.length];
        const scaleIndex = Math.floor(i / profiles.length) % scales.length;
        const [min, max] = scales[scaleIndex];
        let reference, key;
        do {
          const w = min + random(max - min + 1);
          const h = min + random(max - min + 1);
          const dx = 1 + random(Math.floor(w / 3));
          const dy = 1 + random(Math.floor(h / 3));
          reference = contour(shape, w, h, dx, dy);
          key = JSON.stringify(reference.points);
        } while (usedShapes.has(key));
        usedShapes.add(key);
        const walls = toWalls(reference.points);
        const axis = random(2), sign = random(2) ? 1 : -1;
        perturb(walls, axis, sign * bin, profile);
        if (profile === 'correle') perturb(walls, 1 - axis, sign * Math.ceil(bin / 2), profile);

        rows.push({ id: [shape, bin, i].join('-'), shape, bin, profile, scale: scaleNames[scaleIndex],
          truthAreaMm2: reference.area, truthPoints: reference.points, walls });
      }
    }
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}
