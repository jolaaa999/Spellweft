/** Round once, after merging actual hit values. Tiny positive ticks must not read as zero. */
export function criticalDamage(value: number): string {
  if (value > 0 && value < .1) return "<0.1";
  return String(Math.round(value * 10) / 10);
}
