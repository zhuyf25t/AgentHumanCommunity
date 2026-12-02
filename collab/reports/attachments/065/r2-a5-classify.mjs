// Classify the unmodified T2 browser trace from r2. Usage: node <this file> <raw.json> <provenance.json> <output.json>.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const [rawPath, provenancePath, outputPath] = process.argv.slice(2);
assert(rawPath && provenancePath && outputPath);
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const raw = read(rawPath);
const provenance = read(provenancePath);
assert.equal(raw.driverSha256, provenance.driverSha256);
assert.equal(raw.jarSha256, provenance.jarSha256);
assert.equal(raw.product, provenance.originalT2RawProductLabel);
assert.equal(raw.origin, provenance.origin);
const same = (a, b) => a?.x === b?.x && a?.y === b?.y;

function classify(row, index) {
  const originalTileAttainableByProjection = same(row.previousTile, row.bestTile);
  const anyClamp = row.clampRequired.x || row.clampRequired.y;
  const largestResidual = Math.max(Math.abs(row.residualScroll.x), Math.abs(row.residualScroll.y));
  let outcome = 'held';
  if (!row.sameTile) {
    if (originalTileAttainableByProjection) {
      outcome = largestResidual > 1 ? 'attainable-tile-moved-over-1px' : 'attainable-tile-moved-within-1px';
    } else {
      outcome = anyClamp ? 'clamp-prevents-original-tile' : 'projection-at-tile-boundary';
    }
  }
  return {
    step: index + 1, outcome, originalTileAttainableByProjection, largestResidual,
    travelBeyondNearestLegalScroll: { x: Math.abs(row.residualScroll.x) > 1, y: Math.abs(row.residualScroll.y) > 1 },
    ...row,
  };
}

function counts(steps) {
  return steps.reduce((summary, step) => {
    summary[step.outcome] = (summary[step.outcome] ?? 0) + 1;
    return summary;
  }, {});
}

const output = {
  product: provenance.testedProduct,
  driverCommit: provenance.driverCommit,
  jarSha256: raw.jarSha256,
  originalExit: provenance.originalExit,
  notes: 'Projection uses the independently measured surface. A tile can change near its edge even under 1 CSS px residual, so those rows remain explicit. Clamp-blocked rows can also carry residuals on either axis.',
  sizes: {},
};
for (const [size, browser] of Object.entries(raw.sizes)) {
  const steps = (browser.wheel ?? []).map(classify);
  const groups = ['interior-in', 'top-left-in', 'bottom-right-in', 'interior-out'];
  const row = output.sizes[size] = {
    error: browser.error,
    all: counts(steps),
    zoomIn: counts(steps.filter(step => step.kind !== 'interior-out')),
    bySequence: Object.fromEntries(groups.map(group => [group, counts(steps.filter(step => step.kind === group))])),
    steps,
  };
  console.log(size, JSON.stringify(row.all));
}
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
