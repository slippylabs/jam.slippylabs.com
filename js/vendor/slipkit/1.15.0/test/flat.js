// Is this capture a picture, or a flat fill?
//
// Headless WebGL on this box once produced an entirely blank PNG from a page
// whose GL state was verifiably correct. Since then, "it rendered" is judged
// by looking at the pixels: enough distinct colours, and enough spread in
// luminance, or the capture is rejected. Pure -- works on any RGBA byte array
// (readPixels in a browser, a decoded PNG in node).

export function pixelStats(data) {
  const n = data.length / 4;
  const seen = new Set();
  let sum = 0, sum2 = 0;
  for (let i = 0; i < data.length; i += 4) {
    // Quantise to 5 bits a channel so dithering noise does not count as detail.
    seen.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
    const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    sum += l; sum2 += l * l;
  }
  const mean = sum / n;
  return { distinct: seen.size, mean, stddev: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}

export function isFlat(data, { minDistinct = 24, minStddev = 4 } = {}) {
  const s = pixelStats(data);
  return { flat: s.distinct < minDistinct || s.stddev < minStddev, ...s };
}

export function assertNotFlat(data, label = 'capture', opts) {
  const r = isFlat(data, opts);
  if (r.flat) throw new Error(`${label} is a flat fill: ${r.distinct} colours, luminance sd ${r.stddev.toFixed(2)}`);
  return r;
}
