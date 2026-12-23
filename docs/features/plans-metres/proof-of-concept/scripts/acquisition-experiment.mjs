import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { count, fixtureHash, replayAcquisition, seed } from '../tests/acquisition-cases.mjs';

export function runAcquisitionExperiment(output) {
  const { events, output: walls, checks, times } = replayAcquisition();
  const write = (name, data) => writeFileSync(join(output, name), data);
  write('event-traces-synthetic.jsonl', events.map(row => JSON.stringify(row)).join('\n') + '\n');
  write('target-map.csv', 'index,expected,actual,mm\n' +
    walls.map(row => [row.index, row.expected, row.actual, row.mm].join(',')).join('\n') + '\n');
  const simulated = events.filter(row => row.scenario === 'B-sim50');
  const latencies = times.toSorted((a, b) => a - b);
  const summary = { experiment: 'EXP-010', source: 'SYNTHETIC', node: process.version, os: process.platform, seed, fixtureHash,
    expectedShots: count, acceptedShots: simulated.filter(row => row.result.status === 'accepted').length,
    matchingTargets: walls.filter(row => row.expected === row.actual).length,
    ignoredEvents: events.filter(row => row.result.status === 'ignored').length,
    ignoredDuringGuidance: simulated.filter(row => row.result.status === 'ignored').length,
    checkedCases: checks, syntheticHandlerMs: { p50: latencies[Math.ceil(times.length * 0.5) - 1],
      p95: latencies[Math.ceil(times.length * 0.95) - 1], max: latencies.at(-1), samples: times.length } };
  write('summary.json', JSON.stringify(summary, null, 2) + '\n');
  return summary;
}
