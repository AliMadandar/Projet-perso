import { analyseStroke } from '../src/sketch.mjs';

export function traces(dataset) {
  const shape = dataset.cases.find(item => item.id === 'U-L').points_css;
  const noise = dataset.cases.find(item => item.id === 'U-noisy');
  const rows = [];
  let seed = 20261221;
  const jitter = level => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return level * (2 * seed / 0xffffffff - 1);
  };
  for (const size of [1, 0.65]) {
    for (const reversed of [false, true]) {
      for (const deg of noise.rotation_deg) {
        const angle = deg * Math.PI / 180;
        for (const amplitude of noise.noise_px) {
          const points = shape.slice(0, -1).flatMap(([x, y], i) => {
            const [bx, by] = shape[i + 1];
            return Array.from({ length: 10 }, (_, j) => {
              const px = size * (x + (bx - x) * j / 10 - 140);
              const py = size * (y + (by - y) * j / 10 - 110);
              return [220 + px * Math.cos(angle) - py * Math.sin(angle) + jitter(amplitude),
                220 + px * Math.sin(angle) + py * Math.cos(angle) + jitter(amplitude)];
            });
          });
          points.push([...points[0]]);
          if (reversed) points.reverse();
          rows.push({ id: [size, reversed, deg, amplitude].join('/'), size, reversed, deg, amplitude,
            expected: { walls: 6, reflex: 1 }, points });
        }
      }
    }
  }
  return rows;
}

export function observe(trace, options) {
  const model = analyseStroke(trace.points, options);
  return { status: model.status, reason: model.reason ?? null,
    walls: model.status === 'proposal' ? model.points.length : null,
    reflex: model.reflexCorners ?? null, review: model.review ?? false };
}
