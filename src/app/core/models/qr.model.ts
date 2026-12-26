// Zero-dependency QR Code generator (Byte mode, EC Level M, Versions 1-6).

interface QrVersionSpec {
  version: number;
  size: number;
  ecPerBlock: number;
  blocks: number[]; // data codeword count per block
  alignment: number[];
  totalData: number;
}

const VERSION_SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, ecPerBlock: 10, blocks: [16], alignment: [], totalData: 16 },
  { version: 2, size: 25, ecPerBlock: 16, blocks: [28], alignment: [6, 18], totalData: 28 },
  { version: 3, size: 29, ecPerBlock: 26, blocks: [44], alignment: [6, 22], totalData: 44 },
  { version: 4, size: 33, ecPerBlock: 18, blocks: [32, 32], alignment: [6, 26], totalData: 64 },
  { version: 5, size: 37, ecPerBlock: 24, blocks: [43, 43], alignment: [6, 30], totalData: 86 },
  { version: 6, size: 41, ecPerBlock: 16, blocks: [27, 27, 27, 27], alignment: [6, 34], totalData: 108 },
];

// GF(256) log/exp tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

function encodeUtf8(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function selectSpec(byteLength: number): QrVersionSpec {
  // Byte mode overhead: 4 bits mode + 8 bits len = 12 bits (2 bytes capacity margin)
  const neededBytes = byteLength + 2;
  for (const spec of VERSION_SPECS) {
    if (spec.totalData >= neededBytes) {
      return spec;
    }
  }
  return VERSION_SPECS[VERSION_SPECS.length - 1];
}

function buildDataCodewords(payload: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const maxBytes = Math.min(payload.length, spec.totalData - 2);
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Mode indicator: Byte = 0100
  pushBits(0b0100, 4);
  // Character count (8 bits for versions 1-9)
  pushBits(maxBytes, 8);
  for (let i = 0; i < maxBytes; i++) {
    pushBits(payload[i], 8);
  }

  const totalBits = spec.totalData * 8;
  const terminatorLen = Math.min(4, totalBits - bits.length);
  pushBits(0, terminatorLen);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.totalData);
  const written = bits.length / 8;
  for (let i = 0; i < written; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i * 8 + j];
    }
    codewords[i] = b;
  }

  const padBytes = [0xec, 0x11];
  for (let i = written; i < spec.totalData; i++) {
    codewords[i] = padBytes[(i - written) % 2];
  }
  return codewords;
}

function interleaveCodewords(data: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (const len of spec.blocks) {
    const block = data.slice(offset, offset + len);
    offset += len;
    dataBlocks.push(block);
    ecBlocks.push(rsEncode(block, spec.ecPerBlock));
  }

  const result: number[] = [];
  const maxDataLen = Math.max(...spec.blocks);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) result.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) {
      result.push(block[i]);
    }
  }
  return new Uint8Array(result);
}

function createEmptyMatrix(size: number): { modules: boolean[][]; reserved: boolean[][] } {
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  return { modules, reserved };
}

function placeFinderPattern(
  modules: boolean[][],
  reserved: boolean[][],
  top: number,
  left: number
): void {
  const size = modules.length;
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
      const isOuter = r === 0 || r === 6 || c === 0 || c === 6;
      const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      modules[rr][cc] = inBox && (isOuter || isInner);
      reserved[rr][cc] = true;
    }
  }
}

function placeAlignmentPattern(
  modules: boolean[][],
  reserved: boolean[][],
  centerR: number,
  centerC: number
): void {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const rr = centerR + r;
      const cc = centerC + c;
      const dist = Math.max(Math.abs(r), Math.abs(c));
      modules[rr][cc] = dist === 0 || dist === 2;
      reserved[rr][cc] = true;
    }
  }
}

function reserveFormatArea(modules: boolean[][], reserved: boolean[][]): void {
  const size = modules.length;
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
  }
  for (let i = 0; i < 7; i++) {
    reserved[size - 1 - i][8] = true;
  }
  // Dark module
  modules[size - 8][8] = true;
  reserved[size - 8][8] = true;
}

function computeFormatBits(mask: number): number {
  // EC Level M = 00
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function placeFormatBits(modules: boolean[][], mask: number): void {
  const size = modules.length;
  const format = computeFormatBits(mask);
  const bit = (idx: number) => ((format >>> idx) & 1) === 1;

  // Top-left horizontal & vertical
  for (let i = 0; i <= 5; i++) modules[8][i] = bit(14 - i);
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = bit(5 - i);

  // Top-right horizontal & bottom-left vertical
  for (let i = 0; i <= 7; i++) modules[8][size - 1 - i] = bit(i);
  for (let i = 0; i <= 6; i++) modules[size - 1 - i][8] = bit(14 - i);
}

function maskMatches(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function evaluatePenalty(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: runs of same color >= 5
  const scoreLine = (line: boolean[]) => {
    let run = 1;
    for (let i = 1; i < line.length; i++) {
      if (line[i] === line[i - 1]) {
        run += 1;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  };

  for (let r = 0; r < size; r++) {
    scoreLine(modules[r]);
    const col: boolean[] = [];
    for (let c = 0; c < size; c++) col.push(modules[c][r]);
    scoreLine(col);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark ratio balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) dark += 1;
    }
  }
  const pct = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return penalty;
}

function cloneMatrix(src: boolean[][]): boolean[][] {
  return src.map((row) => row.slice());
}

export function generateQrMatrix(text: string): boolean[][] {
  const payload = encodeUtf8(text);
  const spec = selectSpec(payload.length);
  const data = buildDataCodewords(payload, spec);
  const stream = interleaveCodewords(data, spec);

  const { modules: base, reserved } = createEmptyMatrix(spec.size);

  placeFinderPattern(base, reserved, 0, 0);
  placeFinderPattern(base, reserved, 0, spec.size - 7);
  placeFinderPattern(base, reserved, spec.size - 7, 0);

  // Timing patterns
  for (let i = 8; i < spec.size - 8; i++) {
    base[6][i] = i % 2 === 0;
    base[i][6] = i % 2 === 0;
    reserved[6][i] = true;
    reserved[i][6] = true;
  }

  // Alignment patterns (skip corners overlapping finder patterns)
  for (const ar of spec.alignment) {
    for (const ac of spec.alignment) {
      if (reserved[ar][ac]) continue;
      placeAlignmentPattern(base, reserved, ar, ac);
    }
  }

  reserveFormatArea(base, reserved);

  // Place data bits in upward/downward zig-zag columns
  let bitIdx = 0;
  const totalBits = stream.length * 8;
  let goingUp = true;

  for (let col = spec.size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < spec.size; step++) {
      const r = goingUp ? spec.size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        if (bitIdx < totalBits) {
          const byte = stream[bitIdx >>> 3];
          base[r][c] = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx += 1;
        }
      }
    }
    goingUp = !goingUp;
  }

  // Pick the mask with the lowest penalty
  let bestMatrix = cloneMatrix(base);
  let bestScore = Number.MAX_SAFE_INTEGER;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = cloneMatrix(base);
    for (let r = 0; r < spec.size; r++) {
      for (let c = 0; c < spec.size; c++) {
        if (!reserved[r][c] && maskMatches(mask, r, c)) {
          candidate[r][c] = !candidate[r][c];
        }
      }
    }
    placeFormatBits(candidate, mask);
    const score = evaluatePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMatrix = candidate;
    }
  }

  return bestMatrix;
}

export function buildQrSvgDataUrl(
  text: string,
  options?: { fg?: string; bg?: string; quietZone?: number }
): string {
  const matrix = generateQrMatrix(text);
  const quiet = Math.max(2, options?.quietZone ?? 4);
  const fg = options?.fg ?? '#0b0d10';
  const bg = options?.bg ?? '#ffffff';
  const dim = matrix.length + quiet * 2;

  const rects: string[] = [];
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix[r].length; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
      }
    }
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges">` +
    `<rect width="${dim}" height="${dim}" fill="${bg}"/>` +
    `<g fill="${fg}">${rects.join('')}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const BOOKING_DEEP_LINK_SCHEME = 'pontejevi://book';
export const BOOKING_WEB_LINK_BASE = 'https://pontejevi.app/book';

export interface ParsedBookingDeepLink {
  barberId: string;
  trusted: boolean;
  checkin: boolean;
}

export function buildBarberShareUrl(barberId: string, trusted = true): string {
  const safeId = encodeURIComponent(barberId.trim());
  const trustedParam = trusted ? '&trusted=1' : '';
  return `${BOOKING_WEB_LINK_BASE}?barberId=${safeId}${trustedParam}`;
}

export function buildWalkInCheckInUrl(barberId: string): string {
  return `${buildBarberShareUrl(barberId, true)}&checkin=1`;
}

export function buildShopProfileShareUrl(shopId: string): string {
  const safeId = encodeURIComponent(shopId.trim());
  return `https://pontejevi.app/client/shop/${safeId}`;
}

export function buildStoreShareUrl(shopId: string): string {
  const safeId = encodeURIComponent(shopId.trim());
  return `https://pontejevi.app/client/store/${safeId}`;
}

export function parseBookingDeepLink(rawUrl?: string | null): ParsedBookingDeepLink | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }
  try {
    const trimmed = rawUrl.trim();
    const isCustomScheme = /^pontejevi:\/\//i.test(trimmed);
    const normalized = isCustomScheme
      ? trimmed.replace(/^pontejevi:\/\//i, 'https://pontejevi.local/')
      : trimmed;
    const url = new URL(normalized);
    const barberId =
      url.searchParams.get('barberId')?.trim() ||
      url.searchParams.get('bookBarberId')?.trim() ||
      '';
    if (!barberId) {
      return null;
    }
    const hostOk =
      isCustomScheme ||
      /^(www\.)?pontejevi\.(app|com|do)$/i.test(url.hostname) ||
      /localhost|127\.0\.0\.1/i.test(url.hostname);
    if (!hostOk) {
      return null;
    }
    const pathOk =
      url.pathname === '' ||
      url.pathname === '/' ||
      /^\/book\/?$/i.test(url.pathname) ||
      /^\/client\/home\/?$/i.test(url.pathname);
    if (!pathOk) {
      return null;
    }
    return {
      barberId,
      trusted: url.searchParams.get('trusted') !== '0',
      checkin: url.searchParams.get('checkin') === '1',
    };
  } catch {
    return null;
  }
}
