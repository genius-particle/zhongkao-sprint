// Private wiring tasks use integer image coordinates. Only geometry is projected to the player.
const keys = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).every(k => allowed.includes(k));
const list = (a, lo, hi) => Array.isArray(a) && a.length >= lo && a.length <= hi;
const within = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
const point = (p, board) => list(p, 2, 2) && within(p[0], board.width) && within(p[1], board.height);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const coord = t => [t.x, t.y];
const edge = ([a, b]) => [a, b].sort().join(':');
const terminal = (board, id) => board.terminals.find(t => t.id === id);
const named = t => typeof t.id === 'string' && /^[a-zA-Z0-9_-]{1,24}$/.test(t.id)
  && typeof t.label === 'string' && t.label.trim() && t.label.length <= 12;
const unique = rows => new Set(rows.map(r => r.id)).size === rows.length;
function validEdge(board, [a, b]) {
  const u = terminal(board, a), v = terminal(board, b);
  if (!u || !v || u === v) return false;
  return !board.fixed.some(({ path }) =>
    (same(path[0], coord(u)) && same(path.at(-1), coord(v))) ||
    (same(path[0], coord(v)) && same(path.at(-1), coord(u))));
}
const validCut = (board, cut) => board.mark ? board.fixed.some(f => f.id === cut) : cut === undefined;

export function validWiring(answer) {
  const b = answer.input.wiring, plans = answer.wiringSolutions;
  if (answer.kind !== 'text' || answer.input.manualReview === true ||
      !keys(b, ['width','height','terminals','fixed','blocks','count','mark','textLabel','figureId']) ||
      !within(b.width, 4096) || !within(b.height, 4096) || !b.width || !b.height ||
      !within(b.count, 3) || !b.count || (b.mark !== undefined && typeof b.mark !== 'boolean') ||
      (b.figureId !== undefined && (typeof b.figureId !== 'string' || !b.figureId.trim())) ||
      (b.textLabel !== undefined && (typeof b.textLabel !== 'string' || !b.textLabel.trim() || b.textLabel.length > 64 ||
        !list(answer.accept, 1, 128) || !answer.accept.every(s => typeof s === 'string' && s.trim()))) ||
      !list(b.terminals, 2, 32) || !list(b.fixed, b.mark ? 2 : 0, 48) || !list(b.blocks, 0, 48)) return false;
  return b.terminals.every((t, i) => keys(t, ['id','label','x','y']) && named(t) && point(coord(t), b)
      && b.terminals.slice(0, i).every(u => Math.max(Math.abs(t.x-u.x), Math.abs(t.y-u.y)) >= 44))
    && unique(b.terminals)
    && b.fixed.every(f => keys(f, ['id','label','path']) && named(f) && list(f.path, 2, 64)
      && f.path.every((p, i) => point(p, b) && (!i || !same(p, f.path[i-1])))) && unique(b.fixed)
    && b.blocks.every(r => list(r, 4, 4) && point(r.slice(0, 2), b) && point(r.slice(2), b)
      && r[0] < r[2] && r[1] < r[3])
    && list(plans, 1, 64) && plans.every(p => keys(p, ['edges','cut']) && validCut(b, p.cut)
      && list(p.edges, b.count, b.count) && p.edges.every(e => list(e, 2, 2) && validEdge(b, e))
      && new Set(p.edges.map(edge)).size === b.count);
}

const turn = ([x,y], [u,v], [s,t]) => (u-x)*(t-y) - (v-y)*(s-x);
const between = (a, b, x) => Math.min(a,b) <= x && x <= Math.max(a,b);
const on = ([a,b], p) => !turn(a,b,p) && between(a[0],b[0],p[0]) && between(a[1],b[1],p[1]);
const segments = path => path.slice(1).map((p, i) => [path[i], p]);

// A shared terminal or consecutive bend permits point contact only, never retracing.
function hit(s, t, allowed = []) {
  const [a,b] = s, [c,d] = t;
  if (turn(a,b,c)*turn(a,b,d) < 0 && turn(c,d,a)*turn(c,d,b) < 0) return true;
  const contacts = [...s.filter(p => on(t,p)), ...t.filter(p => on(s,p))];
  return contacts.some(p => !same(p, contacts[0]) || !allowed.some(q => same(p,q)));
}

function obstructed(board, paths, cut) {
  const previous = board.fixed.filter(f => f.id !== cut).map(f => f.path);
  for (const path of paths) {
    const ends = [path[0], path.at(-1)];
    const lines = segments(path);
    for (const [i, s] of lines.entries()) {
      if (board.terminals.some(t => on(s, coord(t)) && !ends.some(e => same(e, coord(t))))) return true;
      if (lines.slice(0, i).some((t,j) => hit(s, t, j === i-1 ? [s[0]] : []))) return true;
      for (const [x,y,u,v] of board.blocks) {
        if (s.some(([a,b]) => between(x,u,a) && between(y,v,b)) ||
            segments([[x,y],[u,y],[u,v],[x,v],[x,y]]).some(t => hit(s,t))) return true;
      }
      for (const other of previous) {
        const shared = ends.filter(e => same(e, other[0]) || same(e, other.at(-1)));
        if (segments(other).some(t => hit(s,t,shared))) return true;
      }
    }
    previous.push(path);
  }
  return false;
}

export function gradeWiring(answer, given, validText, gradeText) {
  const b = answer.input.wiring;
  const invalid = { result: 'unreadable', reason: 'bad-wiring' };
  let input;
  if (typeof given !== 'string' || given.length > 1024) return invalid;
  try { input = JSON.parse(given); } catch { return invalid; }
  if (!keys(input, ['wires','cut','text']) || !validCut(b, input.cut) ||
      !list(input.wires, b.count, b.count) || (b.textLabel
        ? !validText(input.text) || input.text.length > 128 : input.text !== undefined)) return invalid;
  const paths = [], edges = new Set();
  for (const wire of input.wires) {
    if (!list(wire, 2, 14) || !validEdge(b, wire) || edges.has(edge(wire))) return invalid;
    const [a,c,...bends] = wire;
    const path = [coord(terminal(b, a)), ...bends, coord(terminal(b, c))];
    if (!path.every((p,i) => point(p,b) && (!i || !same(p,path[i-1])))) return invalid;
    edges.add(edge(wire));
    paths.push(path);
  }
  const matches = answer.wiringSolutions.some(plan => plan.cut === input.cut && plan.edges.every(e => edges.has(edge(e))));
  const ok = matches && !obstructed(b, paths, input.cut) && (!b.textLabel || gradeText(input.text));
  return { result: ok ? 'ok' : 'wrong', reason: null };
}
