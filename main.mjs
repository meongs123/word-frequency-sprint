import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'fs';

// Top-10 word frequency sprint. Input: lowercase ASCII words separated by whitespace.
// Modes: if /input contains *.in files, process each to /output/<id>.out;
// otherwise read stdin and write stdout.
// Output: "<word> <count>" per line, count desc, then word asc. Max 10 lines.
//
// Speed design:
// - One Buffer read, single byte scan, no per-word string allocation.
// - Words up to 12 chars are packed 5 bits/char (a-z fits), left-aligned
//   into two uint32 keys: equality is two integer compares and numeric
//   key order equals lexicographic order, so tie-breaking in the top-10
//   scan never re-reads input bytes. Longer words fall back to an
//   FNV-1a hash key plus byte comparison on hash match.
// - Custom open-addressing hash table in parallel typed arrays
//   (counts / keyLo / keyHi / offsets), so the top-10 scan streams
//   only the counts array.
// - Top-10 by partial selection with a count threshold, not a full sort.

function solve(buf) {
  const n = buf.length;
  let cap = n < 65536 ? 1024 : 16384;
  let mask = cap - 1;
  let ctrl = new Uint8Array(cap); // 0 = empty, else hash tag 1..128
  let counts = new Uint32Array(cap);
  let los = new Uint32Array(cap);
  let his = new Uint32Array(cap);
  let offs = new Uint32Array(cap);
  let distinct = 0;
  let growAt = (cap * 0.7) | 0;

  let i = 0;
  while (i < n) {
    while (buf[i] <= 32) i++; // whitespace: space \n \t \r (EOF: undefined stops)
    if (i >= n) break;
    const start = i;

    // Pack first 6 chars into lo, 5 bits/char, then left-align so that
    // numeric (lo, hi) order equals lexicographic word order.
    let lo = 0;
    let hi = 0;
    let b;
    let k = 0;
    while (k < 6 && (b = buf[i]) > 32) {
      lo = (lo << 5) | (b - 96);
      i++; k++;
    }
    lo <<= 5 * (6 - k);
    if (buf[i] > 32) {
      // chars 7-12 into hi
      k = 0;
      while (k < 6 && (b = buf[i]) > 32) {
        hi = (hi << 5) | (b - 96);
        i++; k++;
      }
      hi <<= 5 * (6 - k);
      if (buf[i] > 32) {
        // long word (>12): FNV-1a over the rest, seeded from packed prefix
        let h = (lo ^ Math.imul(hi, 0x9e3779b1)) | 0;
        while ((b = buf[i]) > 32) {
          h ^= b;
          h = Math.imul(h, 16777619);
          i++;
        }
        lo = h >>> 0;
        hi = 0xffffffff; // long-word marker (unreachable for packed hi)
      }
    }

    // hash index from keys (Fibonacci-style mix)
    let x = (lo ^ Math.imul(hi, 0x9e3779b1)) | 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x ^= x >>> 15;
    let idx = (x >>> 0) & mask;
    const tag = (x >>> 25) + 1;

    let step = 0;
    for (;;) {
      const t = ctrl[idx];
      if (t === 0) {
        if (distinct >= growAt) {
          const ncap = cap << 1;
          const nmask = ncap - 1;
          const nctrl = new Uint8Array(ncap);
          const ncnt = new Uint32Array(ncap);
          const nlo = new Uint32Array(ncap);
          const nhi = new Uint32Array(ncap);
          const noff = new Uint32Array(ncap);
          for (let o = 0; o < cap; o++) {
            const cc = counts[o];
            if (cc !== 0) {
              let y = (los[o] ^ Math.imul(his[o], 0x9e3779b1)) | 0;
              y = Math.imul(y ^ (y >>> 16), 0x7feb352d);
              y ^= y >>> 15;
              let t = (y >>> 0) & nmask;
              let st = 0;
              while (nctrl[t] !== 0) t = (t + ++st) & nmask;
              nctrl[t] = (y >>> 25) + 1;
              ncnt[t] = cc;
              nlo[t] = los[o];
              nhi[t] = his[o];
              noff[t] = offs[o];
            }
          }
          cap = ncap; mask = nmask;
          ctrl = nctrl; counts = ncnt; los = nlo; his = nhi; offs = noff;
          growAt = (cap * 0.7) | 0;
          idx = (x >>> 0) & mask;
          step = 0;
          continue;
        }
        ctrl[idx] = tag;
        counts[idx] = 1;
        los[idx] = lo;
        his[idx] = hi;
        offs[idx] = start;
        distinct++;
        break;
      }
      if (t === tag && los[idx] === lo && his[idx] === hi) {
        if (hi !== 0xffffffff) { counts[idx]++; break; }
        // long words: hash match, verify bytes
        const off = offs[idx];
        const len = i - start;
        let eq = true;
        for (let j = 0; j < len; j++) {
          if (buf[off + j] !== buf[start + j]) { eq = false; break; }
        }
        // also require the stored word to end here (same length)
        if (eq && (off + len >= n || buf[off + len] <= 32)) { counts[idx]++; break; }
      }
      idx = (idx + ++step) & mask;
    }
  }

  if (distinct === 0) return '';

  const wordLen = (s) => { // only used for the <=10 output words
    let e = offs[s];
    while (e < n && buf[e] > 32) e++;
    return e - offs[s];
  };
  const wordLess = (a, b) => {
    if (his[a] !== 0xffffffff && his[b] !== 0xffffffff) {
      // packed keys are left-aligned: numeric order == lexicographic
      return los[a] < los[b] || (los[a] === los[b] && his[a] < his[b]);
    }
    const aOff = offs[a], bOff = offs[b];
    let k = 0;
    while (buf[aOff + k] === buf[bOff + k] && buf[aOff + k] > 32) k++;
    const ca = buf[aOff + k] || 32;
    const cb = buf[bOff + k] || 32;
    if (ca <= 32 || cb <= 32) return ca <= 32 && cb > 32;
    return ca < cb;
  };

  // partial selection of top 10 (count desc, word asc)
  const top = new Int32Array(10); // slot indices
  let topN = 0;
  let thresh = 0;
  let threshLo = 0;
  let threshHi = 0;
  for (let s = 0; s < cap; s++) {
    const c = counts[s];
    if (c === 0) continue;
    if (topN === 10) {
      if (c < thresh) continue;
      if (c === thresh) {
        // inline tie check against current 10th (packed-key compare)
        if (his[s] !== 0xffffffff && threshHi !== 0xffffffff) {
          if (los[s] > threshLo) continue;
          if (los[s] === threshLo && his[s] >= threshHi) continue;
        } else if (!wordLess(s, top[9])) continue;
      }
    }
    let pos = topN < 10 ? topN : 9;
    while (pos > 0) {
      const p = top[pos - 1];
      const pc = counts[p];
      if (pc > c) break;
      if (pc === c && wordLess(p, s)) break;
      pos--;
    }
    const hiPos = topN < 10 ? topN : 9;
    for (let k = hiPos; k > pos; k--) top[k] = top[k - 1];
    top[pos] = s;
    if (topN < 10) topN++;
    if (topN === 10) {
      thresh = counts[top[9]];
      threshLo = los[top[9]];
      threshHi = his[top[9]];
    }
  }

  let out = '';
  for (let k = 0; k < topN; k++) {
    const s = top[k];
    const off = offs[s];
    out += buf.toString('latin1', off, off + wordLen(s)) + ' ' + counts[s] + '\n';
  }
  return out;
}

let files = null;
try {
  files = readdirSync('/input').filter((f) => f.endsWith('.in'));
} catch {
  files = null;
}

if (files && files.length > 0) {
  mkdirSync('/output', { recursive: true });
  for (const f of files) {
    writeFileSync('/output/' + f.slice(0, -3) + '.out', solve(readFileSync('/input/' + f)));
  }
} else {
  writeFileSync(1, solve(readFileSync(0)));
}
