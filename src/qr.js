// Pure zero-dependency QR Code encoder (ISO/IEC 18004, Byte mode, ECC Level L, Versions 1-10).
// Supports up to 271 UTF-8 bytes — plenty for any LAN or Tailscale pairing URL.

const CAP_L = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271];
// [totalCodewords, ecPerBlock, numBlocksGroup1, dataPerBlock1, numBlocksGroup2, dataPerBlock2]
const RS_L = [
  null,
  [26, 7, 1, 19, 0, 0],
  [44, 10, 1, 34, 0, 0],
  [70, 15, 1, 55, 0, 0],
  [100, 20, 1, 80, 0, 0],
  [134, 26, 1, 108, 0, 0],
  [172, 18, 2, 68, 0, 0],
  [196, 20, 2, 78, 0, 0],
  [242, 24, 2, 97, 0, 0],
  [292, 30, 2, 116, 0, 0],
  [346, 18, 2, 68, 2, 69],
];
const ALIGN = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

// GF(256) with primitive polynomial 0x11d
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGenerator(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (const b of data) {
    const factor = b ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

function chooseVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    if (byteLen <= CAP_L[v]) return v;
  }
  throw new Error(`QR payload too long (${byteLen} bytes, max ${CAP_L[10]})`);
}

function buildCodewords(bytes, version) {
  const [totalCw, ecPerBlock, b1, d1, b2, d2] = RS_L[version];
  const dataCapacity = b1 * d1 + b2 * d2;
  const bits = [];
  const push = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  push(0b0100, 4); // Byte mode
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const maxBits = dataCapacity * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }
  let pad = 0;
  while (data.length < dataCapacity) {
    data.push(pad % 2 === 0 ? 0xec : 0x11);
    pad++;
  }
  const blocks = [];
  const ecs = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = data.slice(offset, offset + d1);
    offset += d1;
    blocks.push(blk);
    ecs.push(rsRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = data.slice(offset, offset + d2);
    offset += d2;
    blocks.push(blk);
    ecs.push(rsRemainder(blk, ecPerBlock));
  }
  const out = [];
  const maxData = Math.max(d1, d2);
  for (let i = 0; i < maxData; i++) {
    for (const blk of blocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecs) out.push(ec[i]);
  }
  if (out.length !== totalCw) throw new Error('QR codeword length mismatch');
  return out;
}

function formatBits(mask) {
  // ECC Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if (rem & (1 << i)) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

export function qrMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const version = chooseVersion(bytes.length);
  const size = version * 4 + 17;
  const codewords = buildCodewords(bytes, version);

  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const fn = Array.from({ length: size }, () => new Uint8Array(size));

  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = dark ? 1 : 0;
    fn[r][c] = 1;
  };

  // Finder patterns + separators
  const finder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inBox && (
          dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        );
        setFn(r, c, dark);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  // Alignment patterns
  const pos = ALIGN[version];
  for (const r of pos) {
    for (const c of pos) {
      if (fn[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!fn[6][i]) setFn(6, i, i % 2 === 0);
    if (!fn[i][6]) setFn(i, 6, i % 2 === 0);
  }

  // Dark module + reserve format info areas
  setFn(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (!fn[8][i]) fn[8][i] = 1;
    if (!fn[i][8]) fn[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    fn[8][size - 1 - i] = 1;
    fn[size - 1 - i][8] = 1;
  }

  // Version info for >= 7
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vb >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  // Place data bits in upward/downward 2-column zig-zag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (fn[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        grid[r][c] = bit;
      }
    }
  }

  // Apply mask 0 ((r + c) % 2 === 0) — simple, deterministic, valid per ISO/IEC 18004
  const mask = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!fn[r][c] && ((r + c) % 2 === 0)) grid[r][c] ^= 1;
    }
  }

  // Write format bits
  const fb = formatBits(mask);
  const fCoords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (fb >>> (14 - i)) & 1;
    const [r1, c1] = fCoords1[i];
    grid[r1][c1] = bit;
    if (i < 7) grid[size - 1 - i][8] = bit;
    else grid[8][size - 15 + i] = bit;
  }

  return grid;
}

export function qrSvg(text, { size = 180, margin = 2, fg = '#0b0d10', bg = '#ffffff' } = {}) {
  const m = qrMatrix(text);
  const n = m.length;
  const dim = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) d += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Pairing QR code">` +
    `<rect width="${dim}" height="${dim}" fill="${bg}" rx="1"/>` +
    `<path d="${d}" fill="${fg}"/></svg>`;
}

export function qrAscii(text, { margin = 1 } = {}) {
  const m = qrMatrix(text);
  const n = m.length;
  const dim = n + margin * 2;
  const at = (r, c) => {
    const rr = r - margin, cc = c - margin;
    return rr >= 0 && cc >= 0 && rr < n && cc < n ? m[rr][cc] : 0;
  };
  const lines = [];
  for (let r = 0; r < dim; r += 2) {
    let line = '';
    for (let c = 0; c < dim; c++) {
      const top = at(r, c);
      const bot = r + 1 < dim ? at(r + 1, c) : 0;
      // Inverted for dark terminal backgrounds (light quiet zone)
      if (!top && !bot) line += '█';
      else if (top && !bot) line += '▄';
      else if (!top && bot) line += '▀';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
