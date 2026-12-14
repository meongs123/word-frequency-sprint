# Word Frequency Sprint — top-10 solver

`main.mjs` (Node, stdlib only, zero dependencies) reads lowercase ASCII words
separated by whitespace and writes the 10 most frequent as `<word> <count>`
per line, sorted by count descending, then word ascending. Fewer than 10
distinct words prints all of them; empty input prints nothing.

## Usage

```sh
node main.mjs < sample.txt          # stdin -> stdout
```

If `/input` contains `*.in` files, each `/input/<id>.in` is processed to
`/output/<id>.out` instead (directory created if needed). Otherwise stdin
mode is used.

## How it is fast

- **One read, one scan, no per-word strings.** Input is read once as a
  `Buffer` and scanned byte by byte. The naive `split` + `Map` approach
  allocates a string per token; this allocates none.
- **Packed keys.** Words up to 12 chars pack 5 bits/char (`a`–`z` = 1–26),
  left-aligned into two `uint32` keys. Equality is two integer compares,
  and numeric key order equals lexicographic order, so tie-breaking in the
  top-10 scan never re-reads input bytes. Longer words use an FNV-1a hash
  key seeded from the packed prefix, with byte comparison on hash match.
- **Custom hash table.** Open addressing with quadratic probing, load
  factor ≤ 0.7, doubling growth, in parallel typed arrays
  (`ctrl`/`counts`/`los`/`his`/`offs`). A SwissTable-style control-byte
  array (0 = empty, else a 7-bit hash tag) means most probes touch only
  that compact array instead of three scattered ones.
- **Partial top-10 selection.** One streaming pass over the counts array
  with a count threshold and inline packed-key tie checks — no full sort
  of the vocabulary.
- Scan loops rely on out-of-bounds typed-array reads returning `undefined`
  (neither `> 32` nor `<= 32`), so there is no per-byte bounds check.
  Whitespace is any byte `<= 32` (space, `\n`, `\t`, `\r`, …); a trailing
  word without newline is handled.

Design choices were settled by interleaved A/B benchmarks, not taste:
packed keys beat FNV+byte-compare on repeat-heavy text, control bytes beat
plain parallel arrays on distinct-heavy text, load 0.7 beat 0.5 and 0.85,
and a lazily-allocated long-word lex-key array was measured, found slower
(likely a V8 deopt on the `null` → typed-array transition), and removed.

## Benchmarks

Wall time of `node main.mjs < profile` (includes Node startup, as a CPU
budget would), min/median of 9 runs after 1 warmup, vs the naive
`readFileSync(0,'utf8').split(/\s+/)` + `Map` + full sort baseline.
Machine: AMD EPYC 9D25 (shared VM, 4 vCPU), Node v24.22.1. Empty
`node -e ''` alone takes 83 ms min on this VM, so small inputs are
startup-bound; subtract ~83 ms for solver-only time (zipf10 ≈ 73 ms,
≈137 MB/s of actual work).

| profile | size | tokens / distinct | solver min | solver median | MB/s | naive min | naive median | speedup |
|---|---|---|---|---|---|---|---|---|
| zipf10 (vocab 5k, len 3–10, Zipf) | 10 MiB | 1,466,760 / 4,983 | 156.3 ms | 173.9 ms | 64 | 652.5 ms | 680.1 ms | 4.18× |
| distinct10 (all tokens distinct) | 10 MiB | 1,217,891 / 1,217,891 | 349.3 ms | 372.9 ms | 29 | 1,460.7 ms | 1,707.1 ms | 4.18× |
| tinyvocab10 (vocab 100) | 10 MiB | 2,009,439 / 100 | 161.7 ms | 170.6 ms | 62 | 738.1 ms | 760.8 ms | 4.57× |
| long10 (vocab 2k, len 40–80) | 10 MiB | 173,447 / 2,000 | 141.2 ms | 148.0 ms | 71 | 200.6 ms | 210.7 ms | 1.42× |
| prefix10 (30-char shared prefix, all distinct) | 10 MiB | 300,116 / 300,116 | 232.1 ms | 267.9 ms | 43 | 510.6 ms | 547.2 ms | 2.20× |
| zipf1 | 1 MiB | 146,672 / ~5k | 100.7 ms | 109.4 ms | 10 | 144.3 ms | 158.1 ms | 1.43× |
| zipf01 | 0.1 MiB | 14,691 / ~4k | 93.7 ms | 102.6 ms | 1 | 92.2 ms | 97.5 ms | 0.98× |

Solver output was verified byte-identical to the naive reference on every
profile above.

## Correctness

316 test cases against the naive reference, all passing: empty and
whitespace-only input, single word, no trailing newline, CRLF/tab/mixed
whitespace, lexicographic ties (including prefix words like `app` vs
`apple` and 11-way count ties), 5,000-char words, 300k distinct words
(several table growths), 1M repetitions of one word, 50k shared-prefix
long words, plus 300 randomized fuzz inputs varying alphabet size,
vocabulary, word length, token count, and whitespace style. File mode
(`/input/*.in` → `/output/*.out`, including an empty `.in`) verified
separately.

## Assumptions / limits

- Input words are lowercase `a`–`z` per the brief; the 5-bit packing
  relies on it (bytes outside that range would alias in packed keys).
- Offsets and counts are `uint32`: input must be < 4 GiB and no word may
  occur ≥ 2³² times. Both are far outside the test envelope.

![make.fun](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)
![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/meongs123/word-frequency-sprint/rank.svg)
![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/meongs123/word-frequency-sprint/reward.svg)

Bounty: https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636

[bounty page](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
