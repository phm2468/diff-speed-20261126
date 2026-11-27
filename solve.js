// solve.js — a fast line diff that returns, for every input { old, new }, exactly the patch
// makefun-diff 1.0.0 returns, byte for byte, while spending less CPU time getting there.
//
// The edit script is fixed by the reference's rule: the longest common prefix of lines is
// kept, then the longest common suffix of the lines left; between them, Myers's greedy
// search runs from the first lines, keeping on each diagonal the path that reaches
// furthest into the old text, preferring a deletion over an insertion when both reach the
// same point, never moving past either text's end, pruning nothing, and following every
// run of equal lines as far as it goes; the first path to reach both ends is the script.
// The patch is the reference's format: a "makefun-diff/1 old=N new=M hunks=H deleted=D
// inserted=I" header, then per hunk an "@ os ol ns nl" line and one prefixed line per
// covered line (= kept, - deleted, + inserted), each change run listing its deletions
// before its insertions, up to 3 kept lines of context around a run, runs at most 6 kept
// lines apart sharing a hunk, and a line that ends its text without a newline written
// with one and followed by a "%" line. Identical texts are the header alone.
//
// How this stays identical yet runs faster: the search works on integer line ids (each
// distinct line interned once per call, so equality is an integer compare), and instead
// of building a linked component list for every candidate path the way the reference
// does, it stores each depth's frontier — the furthest old-line count reached on every
// diagonal — in an Int32Array row per depth. The winning path is then walked back from
// the far end, and at every depth the predecessor is recomputed with the very same rule
// the forward pass used (furthest into the old text, deletion on a tie), so the script
// it replays is the forward pass's own. Nothing is cached between calls: each run()
// call interns, searches and formats on its own.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Cut a text into lines after every "\n" (a trailing piece without one is a line too)
 * and intern each line in `table` in the same pass, so the caller gets both the lines
 * themselves (the patch writes them) and their integer ids (the search compares them).
 */
function scanLines(text, table) {
  // The line count first (a newline scan, no allocation), so the id array is exact:
  // one line per "\n", plus a trailing piece when the text does not end in one.
  let nls = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) nls++;
  const total = text.length > 0 && text.charCodeAt(text.length - 1) !== 10 ? nls + 1 : nls;
  const lines = [];
  const ids = new Int32Array(total);
  let count = 0;
  let start = 0;
  const push = (line) => {
    lines.push(line);
    let id = table.get(line);
    if (id === undefined) {
      id = table.size;
      table.set(line, id);
    }
    ids[count++] = id;
  };
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) break;
    push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  if (start < text.length) push(text.slice(start));
  return { lines, ids };
}

/**
 * The edit segments of the middle region Av (n1 lines) into Bv (m1 lines), as a flat
 * array [kind, count, kind, count, ...] in order, neighbouring kinds merged. Av and Bv
 * hold interned line ids for the region left after the common prefix and suffix are
 * kept, so its first lines differ and its last lines differ (or a side is empty).
 *
 * The forward pass keeps, per depth d and diagonal k = 2j - d, the value X = the old
 * lines the furthest path of d edits on k has consumed (-1 when no path of d edits
 * reaches k). A path's new-line count is X - k, so X is all a later step needs: the
 * deletion candidate from diagonal k-1 is live when its X is below n1 and then reaches
 * X + 1; the insertion candidate from diagonal k+1 is live when its new-line count
 * X - (k+1) is below m1 and keeps its X; the larger post-step X wins, and a tie goes
 * to the deletion. Each candidate is then followed along equal lines (the snake).
 */
function middleScript(Av, n1, Bv, m1) {
  if (n1 === 0 && m1 === 0) return [];
  const rows = [];

  // Depth 0 is the snake from the start: equal lines followed as far as they go.
  let x = 0;
  while (x < n1 && x < m1 && Av[x] === Bv[x]) x++;
  rows.push(new Int32Array([x]));
  let foundD = -1;
  let foundK = 0;
  if (x >= n1 && x >= m1) foundD = 0;

  for (let d = 1; foundD < 0 && d <= n1 + m1; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(d + 1);
    rows.push(cur);

    // The first diagonal, k = -d: only an insertion from prev[0] can reach it, and it
    // is live while that path has a new line left (its count is xa + d - 1).
    {
      const xa = prev[0];
      if (xa >= 0 && xa + d - 1 < m1) {
        let cx = xa;
        let cy = cx + d;
        while (cx < n1 && cy < m1 && Av[cx] === Bv[cy]) {
          cx++;
          cy++;
        }
        cur[0] = cx;
        if (cx >= n1 && cy >= m1) {
          foundD = d;
          foundK = -d;
          break;
        }
      } else {
        cur[0] = -1;
      }
    }

    for (let j = 1; j < d; j++) {
      const k = 2 * j - d;
      const xr = prev[j - 1];
      const delX = xr >= 0 && xr < n1 ? xr + 1 : -1;
      const xa = prev[j];
      const insX = xa >= 0 && xa - (k + 1) < m1 ? xa : -1;
      if (delX < 0 && insX < 0) {
        cur[j] = -1;
        continue;
      }
      let cx = insX < 0 || (delX >= 0 && delX >= insX) ? delX : insX;
      let cy = cx - k;
      while (cx < n1 && cy < m1 && Av[cx] === Bv[cy]) {
        cx++;
        cy++;
      }
      cur[j] = cx;
      if (cx >= n1 && cy >= m1) {
        foundD = d;
        foundK = k;
        break;
      }
    }
    if (foundD >= 0) break;

    // The last diagonal, k = d: only a deletion from prev[d-1] can reach it.
    {
      const xr = prev[d - 1];
      if (xr >= 0 && xr < n1) {
        let cx = xr + 1;
        let cy = cx - d;
        while (cx < n1 && cy < m1 && Av[cx] === Bv[cy]) {
          cx++;
          cy++;
        }
        cur[d] = cx;
        if (cx >= n1 && cy >= m1) {
          foundD = d;
          foundK = d;
        }
      } else {
        cur[d] = -1;
      }
    }
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the winning path back from (n1, m1). At each depth the predecessor is chosen
  // by the forward pass's own rule applied to the stored frontier one depth up, so the
  // steps replayed are the steps the forward pass took. Segments collect in reverse:
  // a snake first (it comes after its edit going forward), then the edit itself.
  const rev = [];
  let d = foundD;
  let k = foundK;
  let xe = n1;
  let ye = m1;
  while (d > 0) {
    const prev = rows[d - 1];
    const j = (k + d) / 2;
    let delX = -1;
    if (j > 0) {
      const xr = prev[j - 1];
      if (xr >= 0 && xr < n1) delX = xr + 1;
    }
    let insX = -1;
    if (j < d) {
      const xa = prev[j];
      if (xa >= 0 && xa - (k + 1) < m1) insX = xa;
    }
    let kind;
    let preX;
    if (insX < 0 || (delX >= 0 && delX >= insX)) {
      kind = DELETE;
      preX = delX;
    } else {
      kind = INSERT;
      preX = insX;
    }
    const snake = xe - preX;
    if (snake > 0) rev.push(KEEP, snake);
    rev.push(kind, 1);
    if (kind === DELETE) {
      // The step came from (preX - 1, preX - k) on diagonal k-1.
      xe = preX - 1;
      ye = preX - k;
      k -= 1;
    } else {
      // The step came from (preX, preX - k - 1) on diagonal k+1.
      xe = preX;
      ye = preX - (k + 1);
      k += 1;
    }
    d -= 1;
  }
  if (xe > 0) rev.push(KEEP, xe); // the depth-0 snake

  // Reverse into forward order, merging neighbours of the same kind (two edits of one
  // kind with no kept line between them are one run, as the reference's paths merge).
  const segs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const tail = segs.length - 2;
    if (tail >= 0 && segs[tail] === kind) segs[tail + 1] += count;
    else segs.push(kind, count);
  }
  return segs;
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: its patch, as a string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // Identical texts are the header alone; only the line count is needed.
  if (oldText === newText) {
    let n = 0;
    let at = oldText.indexOf('\n');
    while (at !== -1) {
      n++;
      at = oldText.indexOf('\n', at + 1);
    }
    if (oldText.length > 0 && oldText.charCodeAt(oldText.length - 1) !== 10) n++;
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  // Cut both texts into lines and intern every distinct line to a small integer id,
  // once per call, in one shared table so equal lines share an id across the texts.
  const table = new Map();
  const scanA = scanLines(oldText, table);
  const scanB = scanLines(newText, table);
  const a = scanA.lines;
  const b = scanB.lines;
  const A = scanA.ids;
  const B = scanB.ids;
  const n = a.length;
  const m = b.length;

  // The common prefix of lines, then the common suffix of the lines left.
  let pre = 0;
  const preMax = n < m ? n : m;
  while (pre < preMax && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && A[n - 1 - suf] === B[m - 1 - suf]) suf++;

  const segs = middleScript(A.subarray(pre, n - suf), n - pre - suf, B.subarray(pre, m - suf), m - pre - suf);

  // Group the script into change runs: stretches of deletions and insertions between
  // kept lines, each at old line o and new line p, with the totals the header names.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  let cur = null;
  const feed = (kind, count) => {
    if (kind === KEEP) {
      o += count;
      p += count;
      return;
    }
    if (cur === null || cur.o + cur.dels !== o || cur.p + cur.ins !== p) {
      cur = { o, p, dels: 0, ins: 0 };
      changes.push(cur);
    }
    if (kind === DELETE) {
      cur.dels += count;
      o += count;
      deleted += count;
    } else {
      cur.ins += count;
      p += count;
      inserted += count;
    }
  };
  if (pre > 0) feed(KEEP, pre);
  for (let i = 0; i < segs.length; i += 2) feed(segs[i], segs[i + 1]);
  if (suf > 0) feed(KEEP, suf);

  // Hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const emit = (op, line) => {
    // A line that ends its text without a newline is written with one, then a "%" line.
    if (line.charCodeAt(line.length - 1) === 10) out.push(op + line);
    else out.push(`${op}${line}\n%\n`);
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      while (at < c.o) emit('=', a[at++]);
      for (let i = 0; i < c.dels; i++) emit('-', a[c.o + i]);
      for (let i = 0; i < c.ins; i++) emit('+', b[c.p + i]);
      at = c.o + c.dels;
    }
    while (at < oldEnd) emit('=', a[at++]);
  }
  return out.join('');
}
