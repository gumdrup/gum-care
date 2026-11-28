/**
 * Pure TypeScript ISO/IEC 18004 QR Code (Byte mode, ECC Level M, Versions 1–6)
 * SVG matrix builder with zero external dependencies.
 *
 * Handles up to 106 UTF-8 bytes cleanly — ideal for actionable HTTPS Care Pass
 * URLs such as `https://gumdrup.com/partner?pass=GD-PASS:AB12CD:9f3a1c2e4b01`.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisTables() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: number[], eccCount: number): number[] {
  const gen = rsGeneratorPoly(eccCount);
  const rem = new Array<number>(eccCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let i = 0; i < eccCount; i += 1) {
        rem[i] = rem[i]! ^ gfMul(gen[i + 1]!, factor);
      }
    }
  }
  return rem;
}

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  eccCodewordsPerBlock: number;
  blocks: number;
  alignmentCenters: number[];
}

// Level M (15% error correction) specifications for Versions 1–6 (no version info blocks required).
const VERSION_SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, eccCodewordsPerBlock: 10, blocks: 1, alignmentCenters: [] },
  { version: 2, size: 25, dataCodewords: 28, eccCodewordsPerBlock: 16, blocks: 1, alignmentCenters: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, eccCodewordsPerBlock: 26, blocks: 1, alignmentCenters: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, eccCodewordsPerBlock: 18, blocks: 2, alignmentCenters: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, eccCodewordsPerBlock: 24, blocks: 2, alignmentCenters: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, eccCodewordsPerBlock: 16, blocks: 4, alignmentCenters: [6, 34] },
];

// Format strings for ECC Level M (00) + mask patterns 0..7 (pre-masked with 0x5412).
const FORMAT_BITS_LEVEL_M = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

function encodeDataCodewords(bytes: Uint8Array, totalDataCodewords: number): number[] {
  const bits: number[] = [];
  const pushBits = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bits.push((value >> i) & 1);
    }
  };

  // Mode indicator: Byte mode (0100) + 8-bit length
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxBits = totalDataCodewords * 8;
  const terminatorLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j += 1) {
      val = (val << 1) | bits[i + j]!;
    }
    codewords.push(val);
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalDataCodewords) {
    codewords.push(padBytes[padIdx % 2]!);
    padIdx += 1;
  }

  return codewords;
}

function buildFinalBitStream(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const data = encodeDataCodewords(bytes, spec.dataCodewords);
  const blockSize = spec.dataCodewords / spec.blocks;
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];

  for (let b = 0; b < spec.blocks; b += 1) {
    const slice = data.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, spec.eccCodewordsPerBlock));
  }

  const interleaved: number[] = [];
  for (let i = 0; i < blockSize; i += 1) {
    for (const block of dataBlocks) interleaved.push(block[i]!);
  }
  for (let i = 0; i < spec.eccCodewordsPerBlock; i += 1) {
    for (const ecc of eccBlocks) interleaved.push(ecc[i]!);
  }

  const bits: number[] = [];
  for (const byte of interleaved) {
    for (let i = 7; i >= 0; i -= 1) {
      bits.push((byte >> i) & 1);
    }
  }
  return bits;
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  // Byte mode overhead is 12 bits (~2 bytes)
  const spec = VERSION_SPECS.find((v) => bytes.length <= v.dataCodewords - 2);
  if (!spec) {
    throw new Error("QR payload exceeds supported Care Pass length.");
  }

  const size = spec.size;
  const grid: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );
  const reserved: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );

  const setModule = (r: number, c: number, dark: boolean, isFunc = true) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r]![c] = dark;
    if (isFunc) reserved[r]![c] = true;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inPattern = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setModule(r, c, inPattern && (inBorder || inCenter), true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns (v2+)
  for (const rCenter of spec.alignmentCenters) {
    for (const cCenter of spec.alignmentCenters) {
      if (reserved[rCenter]![cCenter]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setModule(rCenter + dr, cCenter + dc, dist !== 1, true);
        }
      }
    }
  }

  // Dark module & reserve format info strips
  setModule(size - 8, 8, true, true);
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    reserved[8]![i] = true;
    reserved[i]![8] = true;
  }

  // Place data bits in upward/downward zigzag
  const bitStream = buildFinalBitStream(bytes, spec);
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (!reserved[row]![c]) {
          const bit = bitIdx < bitStream.length ? bitStream[bitIdx]! : 0;
          bitIdx += 1;
          // Apply mask pattern 0: (row + col) % 2 === 0
          const masked = (row + c) % 2 === 0 ? bit ^ 1 : bit;
          grid[row]![c] = masked === 1;
        }
      }
    }
    upward = !upward;
  }

  // Write format info for Level M, mask 0
  const fmt = FORMAT_BITS_LEVEL_M[0]!;
  for (let i = 0; i < 6; i += 1) {
    const bit = ((fmt >> (14 - i)) & 1) === 1;
    grid[8]![i] = bit;
    grid[size - 1 - i]![8] = bit;
  }
  grid[8]![7] = ((fmt >> 8) & 1) === 1;
  grid[8]![8] = ((fmt >> 7) & 1) === 1;
  grid[7]![8] = ((fmt >> 6) & 1) === 1;
  grid[size - 7]![8] = ((fmt >> 8) & 1) === 1;
  for (let i = 0; i < 6; i += 1) {
    const bit = ((fmt >> (5 - i)) & 1) === 1;
    grid[5 - i]![8] = bit;
    grid[8]![size - 6 + i] = bit;
  }
  grid[8]![size - 8] = ((fmt >> 7) & 1) === 1;
  grid[8]![size - 7] = ((fmt >> 6) & 1) === 1;

  return grid;
}
