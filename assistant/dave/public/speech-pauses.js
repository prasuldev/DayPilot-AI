// Lengthen existing quiet phrase boundaries without stretching vowels or changing pitch.
export function relaxedPauses(samples, rate) {
  if (!Number.isFinite(rate) || rate < 1000 || rate > 192000) return samples;
  const frame = Math.round(rate / 100);
  const splits = [];
  let quiet = 0, last = 0;
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let energy = 0;
    for (let j = i; j < i + frame; j++) energy += samples[j] ** 2;
    if (energy / frame < 0.000004) {
      quiet++;
      continue;
    }
    const start = i - quiet * frame;
    if (quiet >= 12 && quiet < 50 && start - last >= 0.45 * rate && samples.length - i > rate * 0.2) {
      const at = start + Math.floor(quiet / 2) * frame;
      const length = Math.min(20, 50 - quiet) * frame;
      splits.push({at, length});
      last = i;
    }
    quiet = 0;
  }
  if (!splits.length) return samples;
  const output = new Float32Array(samples.length + splits.reduce((total, s) => total + s.length, 0));
  let previous = 0, offset = 0;
  for (const {at, length} of splits) {
    output.set(samples.subarray(previous, at), previous + offset);
    offset += length;
    previous = at;
  }
  output.set(samples.subarray(previous), previous + offset);
  return output;
}
