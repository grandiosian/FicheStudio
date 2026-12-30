// QR code (mode octets, correction M, versions 1 à 10 : jusqu'à 213 octets) : Affinity n'enregistre que
// l'adresse, les carrés sont à recalculer. Renvoie la grille (true = noir), ou null si le texte est trop long.

// [octets de correction par bloc, [nombre de blocs, octets de données], …]
const M: [number, ...[number, number][]][] = [
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]],
  [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP: number[] = [], LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const gmul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** Octets de correction (Reed-Solomon) d'un bloc. */
function correction(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) gen = [...gen, 0].map((v, k) => v ^ (k ? gmul(gen[k - 1], EXP[i]) : 0));
  const rem = [...data, ...Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, k) => (rem[i + k] ^= gmul(g, f)));
  }
  return rem.slice(data.length);
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Pénalité d'un masque (règles de la norme) : on garde le plus lisible. */
function penalty(g: boolean[][]): number {
  const n = g.length;
  let p = 0, dark = 0;
  for (const line of [...g, ...g.map((_, c) => g.map((row) => row[c]))]) {
    const s = line.map((v) => (v ? "1" : "0")).join("");
    for (const run of s.match(/0+|1+/g)!) if (run.length >= 5) p += run.length - 2;
    for (let i = 0; i + 11 <= n; i++) if (/^(10111010000|00001011101)/.test(s.slice(i, i + 11))) p += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (g[r][c]) dark++;
    if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) p += 3;
  }
  return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
}

export function qrMatrix(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)];
  const version = M.findIndex(([, ...bl], i) => bl.reduce((a, [k, d]) => a + k * d, 0) >= bytes.length + (i >= 9 ? 3 : 2)) + 1;
  if (!version) return null;
  const [ec, ...groups] = M[version - 1], size = 17 + 4 * version;
  const total = groups.reduce((a, [k, d]) => a + k * d, 0);
  const pad = (v: number, l: number) => v.toString(2).padStart(l, "0");
  let bits = "0100" + pad(bytes.length, version >= 10 ? 16 : 8) + bytes.map((b) => pad(b, 8)).join("");
  bits += "0".repeat(Math.min(4, total * 8 - bits.length));
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const data = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  for (let i = 0; data.length < total; i++) data.push(i % 2 ? 0x11 : 0xec);
  const blocks: number[][] = [];
  let at = 0;
  for (const [k, d] of groups) for (let i = 0; i < k; i++) blocks.push(data.slice(at, (at += d)));
  const ecs = blocks.map((b) => correction(b, ec)), out: number[] = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ec; i++) for (const e of ecs) out.push(e[i]);
  const stream = out.map((b) => pad(b, 8)).join("");

  // motifs fixes (null = case libre pour les données)
  const base: (boolean | null)[][] = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const put = (r: number, c: number, v: boolean) => { if (r >= 0 && c >= 0 && r < size && c < size) base[r][c] = v; };
  for (const [r0, c0] of [[3, 3], [3, size - 4], [size - 4, 3]])
    for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) { const d = Math.max(Math.abs(r), Math.abs(c)); put(r0 + r, c0 + c, d !== 2 && d !== 4); }
  const al = ALIGN[version - 1];
  for (const r0 of al) for (const c0 of al) {
    if (base[r0][c0] !== null) continue; // coin déjà pris par un grand repère
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) put(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) { base[6][i] = i % 2 === 0; base[i][6] = i % 2 === 0; }
  const infoCells: [number, number][][] = [[], []];
  for (let i = 0; i < 15; i++) {
    infoCells[0].push(i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i]);
    infoCells[1].push(i < 8 ? [8, size - 1 - i] : [size - 15 + i, 8]);
  }
  for (const [r, c] of infoCells.flat()) base[r][c] = false;
  base[size - 8][8] = true;
  if (version >= 7) {
    let v = version;
    for (let i = 0; i < 12; i++) v = (v << 1) ^ ((v >> 11) * 0x1f25);
    const code = (version << 12) | v;
    for (let i = 0; i < 18; i++) { const b = ((code >> i) & 1) === 1, a = Math.floor(i / 3), c = size - 11 + (i % 3); base[a][c] = b; base[c][a] = b; }
  }

  const free: [number, number][] = [];
  for (let c = size - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c--; // colonne des pointillés
    for (let i = 0; i < size; i++) for (const cc of [c, c - 1]) { const r = up ? size - 1 - i : i; if (base[r][cc] === null) free.push([r, cc]); }
  }
  let best: boolean[][] | null = null, score = Infinity;
  MASKS.forEach((mask, m) => {
    const g = base.map((row) => row.map((v) => v === true));
    free.forEach(([r, c], i) => (g[r][c] = (stream[i] === "1") !== mask(r, c)));
    let f = m; // correction M = 00, puis le numéro du masque
    for (let i = 0; i < 10; i++) f = (f << 1) ^ ((f >> 9) * 0x537);
    const info = ((m << 10) | f) ^ 0x5412;
    for (const cells of infoCells) cells.forEach(([r, c], i) => (g[r][c] = ((info >> i) & 1) === 1));
    const p = penalty(g);
    if (p < score) { score = p; best = g; }
  });
  return best;
}
