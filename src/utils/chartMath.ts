/**
 * Produces human-friendly rounded Y-axis ceiling and evenly spaced ticks
 * (e.g. max=740 → ceiling=800, ticks=[0, 200, 400, 600, 800]).
 */
export function computeNiceScale(rawMax: number, tickCount = 4): { max: number; ticks: number[] } {
  const safeMax = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 100;
  const roughStep = safeMax / Math.max(1, tickCount);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalized = roughStep / magnitude;

  let niceStepFactor: number;
  if (normalized <= 1) niceStepFactor = 1;
  else if (normalized <= 2) niceStepFactor = 2;
  else if (normalized <= 2.5) niceStepFactor = 2.5;
  else if (normalized <= 5) niceStepFactor = 5;
  else niceStepFactor = 10;

  const step = niceStepFactor * magnitude;
  const max = Math.ceil(safeMax / step) * step;
  const ticks: number[] = [];
  const totalSteps = Math.round(max / step);
  for (let i = 0; i <= totalSteps; i++) {
    ticks.push(Math.round(i * step * 100) / 100);
  }
  return { max, ticks };
}

export function formatCompactInr(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(num);
  if (abs >= 10_000_000) return `₹${(num / 10_000_000).toFixed(1).replace(/\.0$/, '')}Cr`;
  if (abs >= 100_000) return `₹${(num / 100_000).toFixed(1).replace(/\.0$/, '')}L`;
  if (abs >= 1_000) return `₹${(num / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return `₹${Math.round(num)}`;
}

export function formatInrExact(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
