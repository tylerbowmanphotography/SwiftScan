/**
 * First photo attempt uses about a 768px longest side. The original (up to the
 * client cap) is kept for one retry when the small image is unreadable.
 */
import { decode, encode } from "jpeg-js";

export function downscaleJpegBase64(b64: string, maxEdge: number): { data: string; shrunk: boolean } {
  if (!b64 || maxEdge < 32) return { data: b64, shrunk: false };
  let buf: Buffer;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return { data: b64, shrunk: false };
  }
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return { data: b64, shrunk: false };
  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    decoded = decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 48, maxResolutionInMP: 24 });
  } catch {
    return { data: b64, shrunk: false };
  }
  const { width, height, data } = decoded;
  const edge = Math.max(width, height);
  if (!width || !height || edge <= maxEdge) return { data: b64, shrunk: false };
  const scale = maxEdge / edge;
  const nw = Math.max(1, Math.round(width * scale));
  const nh = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const si = (sy * width + sx) * 4;
      const di = (y * nw + x) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = 255;
    }
  }
  try {
    const encoded = encode({ data: out, width: nw, height: nh }, 80);
    const next = Buffer.from(encoded.data).toString("base64");
    if (!next) return { data: b64, shrunk: false };
    return { data: next, shrunk: true };
  } catch {
    return { data: b64, shrunk: false };
  }
}
