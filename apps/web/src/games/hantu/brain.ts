/**
 * The computer ghost (PRD 6.4): plays against someone alone, and covers for a ghost whose phone
 * dropped. It patrols the objectives (keys, fuse, exit), hears running and sees flashlights,
 * chases the last place it noticed someone, backs out of a beam, and uses its powers now and
 * then. Skill (0..1, adapted silently between games) sets its speed, senses and reaction time.
 *
 * Paths: breadth-first search over the cells the ghost can float through (everything but walls
 * and the exit), recomputed a few times a second.
 *
 * Wave 2 (PRD 6.6): it hears creaky boards from across the house and goes to look, searches
 * around the last place it saw someone before giving up, and at midnight guards the exit.
 *
 * Computer residents (`?demo=N` only, never in a real session): `ResidentBrain` walks to the
 * keys, the fuse and the exit, sweeps its flashlight as it goes, shines on a ghost it spots and
 * runs from one that gets too close.
 */
import { bySkill } from '../common/cpu';
import { angleDiff, lineOfSight } from './light';
import { COLS, type HauntMap, type Pt, ROWS, Tile, tileAt } from './maps';
import type { HauntWorld, Resident } from './world';

const REPATH_S = 0.4;

function passable(m: HauntMap, x: number, y: number): boolean {
  const t = tileAt(m, x, y);
  return t !== Tile.Wall && t !== Tile.Exit;
}

/**
 * Next cell on a shortest path from (sx, sy) to (tx, ty), or null when unreachable. `pass` says
 * which cells the walker may enter (the ghost's by default).
 */
export function nextStep(
  m: HauntMap,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  pass: (x: number, y: number) => boolean = (x, y) => passable(m, x, y),
): Pt | null {
  const start = sy * COLS + sx;
  const goal = ty * COLS + tx;
  if (start === goal) return { x: tx, y: ty };
  const prev = new Int16Array(COLS * ROWS).fill(-1);
  prev[start] = start;
  const queue = [start];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi]!;
    if (cur === goal) break;
    const cx = cur % COLS;
    const cy = Math.floor(cur / COLS);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const ni = ny * COLS + nx;
      if (prev[ni] !== -1 || !pass(nx, ny)) continue;
      prev[ni] = cur;
      queue.push(ni);
    }
  }
  if (prev[goal] === -1) return null;
  let at = goal;
  while (prev[at] !== start) at = prev[at]!;
  return { x: at % COLS, y: Math.floor(at / COLS) };
}

export class GhostBrain {
  private target: Pt | null = null;
  private chasing: number | null = null;
  private repath = 0;
  private waypoint: Pt | null = null;
  private react = 0;
  private flee = 0;
  private fleeAngle = 0;
  private powerT = 0;
  private stuck = 0;
  private lastPos: Pt = { x: 0, y: 0 };
  /** Seconds left searching around the last place it noticed someone (or heard a creak). */
  private search = 0;
  private searchAt: Pt | null = null;
  /** The creak it already reacted to (by its spot and age, so one creak is heard once). */
  private heard: { x: number; y: number } | null = null;

  constructor(
    readonly skill: number,
    private readonly rnd: () => number = Math.random,
  ) {}

  /** Speed multiplier for this skill (a gentle ghost is noticeably slower). */
  speed(): number {
    return bySkill(this.skill, 0.8, 1.0);
  }

  /** Stick for this frame; may also use a power on the world. */
  update(w: HauntWorld, dt: number): { x: number; y: number } {
    const g = w.ghost;
    const sight = w.sight();
    this.repath -= dt;
    this.powerT -= dt;
    this.react = Math.max(0, this.react - dt);
    this.flee = Math.max(0, this.flee - dt);

    // In a beam: back out sideways.
    if (g.litBy.length && this.flee <= 0) {
      const r = w.resident(g.litBy[0]!);
      if (r) {
        const away = Math.atan2(g.y - r.y, g.x - r.x);
        const side = angleDiff(away, r.face) > 0 ? 1 : -1;
        this.fleeAngle = r.face + side * (Math.PI / 2);
        this.flee = bySkill(this.skill, 0.5, 0.9);
      }
    }
    if (this.flee > 0) return { x: Math.cos(this.fleeAngle), y: Math.sin(this.fleeAngle) };

    // Senses: who can it notice?
    const hear = bySkill(this.skill, 6, 10);
    const feel = bySkill(this.skill, 2.5, 4.5);
    const see = bySkill(this.skill, 7, 11);
    let prey: Resident | null = null;
    let preyD = Number.POSITIVE_INFINITY;
    for (const r of w.residents) {
      if (r.state !== 'in') continue;
      const d = Math.hypot(r.x - g.x, r.y - g.y);
      const noticed =
        d < feel ||
        (r.running && d < hear) ||
        (w.shining(r) && d < see && lineOfSight(sight, g.x, g.y, r.x, r.y)) ||
        (d < see * 0.6 && lineOfSight(sight, g.x, g.y, r.x, r.y));
      if (noticed && d < preyD) {
        prey = r;
        preyD = d;
      }
    }
    const n = w.noise;
    const fresh = n && (!this.heard || this.heard.x !== n.x || this.heard.y !== n.y);
    if (prey) {
      if (this.chasing !== prey.id) {
        this.chasing = prey.id;
        this.react = bySkill(this.skill, 0.8, 0.25) * (0.6 + this.rnd() * 0.8);
      }
      this.target = { x: Math.floor(prey.x), y: Math.floor(prey.y) };
      this.searchAt = this.target;
      this.search = bySkill(this.skill, 1.5, 5);
      this.usePowers(w, prey, preyD);
    } else if (n && fresh && Math.hypot(n.x - g.x, n.y - g.y) <= bySkill(this.skill, 9, 30)) {
      // A creak: go and look, then search around it.
      this.heard = { x: n.x, y: n.y };
      this.chasing = null;
      this.target = { x: Math.floor(n.x), y: Math.floor(n.y) };
      this.searchAt = this.target;
      this.search = bySkill(this.skill, 2, 6);
      this.react = bySkill(this.skill, 0.7, 0.2);
      this.repath = 0;
    } else {
      this.chasing = null;
      const arrived =
        !this.target || (Math.floor(g.x) === this.target.x && Math.floor(g.y) === this.target.y);
      if (arrived) {
        if (this.search > 0 && this.searchAt) {
          // Lost them: sweep the cells around where they were before patrolling again.
          this.target = this.around(w, this.searchAt);
        } else this.target = this.patrol(w);
      }
      this.search = Math.max(0, this.search - dt);
    }
    if (this.react > 0) return { x: 0, y: 0 };

    // Stuck against something: pick a new patrol point.
    if (Math.hypot(g.x - this.lastPos.x, g.y - this.lastPos.y) < 0.01 * dt * 60) this.stuck += dt;
    else this.stuck = 0;
    this.lastPos = { x: g.x, y: g.y };
    if (this.stuck > 1.2) {
      this.stuck = 0;
      this.target = this.patrol(w);
      this.repath = 0;
    }

    const tgt = this.target;
    if (!tgt) return { x: 0, y: 0 };
    // Close and in plain sight: go straight at it.
    if (prey && preyD < 2.2) {
      const d = Math.max(1e-3, preyD);
      return { x: (prey.x - g.x) / d, y: (prey.y - g.y) / d };
    }
    if (this.repath <= 0 || !this.waypoint) {
      this.repath = REPATH_S;
      this.waypoint = nextStep(w.map, Math.floor(g.x), Math.floor(g.y), tgt.x, tgt.y);
    }
    const wp = this.waypoint;
    if (!wp) return { x: 0, y: 0 };
    const dx = wp.x + 0.5 - g.x;
    const dy = wp.y + 0.5 - g.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.15) {
      this.waypoint = null;
      return { x: 0, y: 0 };
    }
    return { x: dx / d, y: dy / d };
  }

  /** A passable cell a few tiles around `at` (the search sweep). */
  private around(w: HauntWorld, at: Pt): Pt {
    for (let tries = 0; tries < 8; tries++) {
      const x = at.x + Math.round((this.rnd() * 2 - 1) * 3);
      const y = at.y + Math.round((this.rnd() * 2 - 1) * 3);
      if (x > 0 && y > 0 && x < COLS - 1 && y < ROWS - 1 && passable(w.map, x, y)) return { x, y };
    }
    return at;
  }

  /** Somewhere worth haunting: an untaken key, the fuse while it is off, the exit late on. */
  private patrol(w: HauntWorld): Pt {
    const spots: Pt[] = [];
    for (const k of w.keys) if (!k.taken) spots.push(k);
    if (!w.fuseOn) spots.push(w.map.fuse, w.map.fuse);
    if (w.exitOpen || w.keysFound >= 2) for (const e of w.map.exits) spots.push({ x: e.x, y: e.y - 1 });
    // Midnight: a sharp ghost guards the way out.
    if (w.stage === 'puncak' && this.rnd() < bySkill(this.skill, 0.2, 0.7))
      for (const e of w.map.exits) spots.push({ x: e.x, y: e.y - 1 }, { x: e.x, y: e.y - 1 });
    for (const l of w.map.lamps) spots.push(l);
    const pick = spots[Math.floor(this.rnd() * spots.length)] ?? w.map.ghost;
    // A floor cell next to solid spots (the fuse box) so the path can end there.
    for (const [dx, dy] of [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      if (passable(w.map, pick.x + dx, pick.y + dy) && tileAt(w.map, pick.x + dx, pick.y + dy) !== Tile.Fuse)
        return { x: pick.x + dx, y: pick.y + dy };
    }
    return { x: w.map.ghost.x, y: w.map.ghost.y };
  }

  private usePowers(w: HauntWorld, prey: Resident, d: number): void {
    if (this.powerT > 0) return;
    this.powerT = bySkill(this.skill, 3, 1.2);
    const g = w.ghost;
    if (g.lightsCd <= 0 && w.shining(prey) && d < 6 && this.rnd() < bySkill(this.skill, 0.25, 0.7)) {
      w.lightsOut();
      return;
    }
    if (g.doorCd > 0 || this.rnd() > bySkill(this.skill, 0.2, 0.6)) return;
    // Shut the door nearest to the prey when the prey is about to pass it.
    let best = -1;
    let bestD = 2.5;
    w.map.doors.forEach((door, i) => {
      const dd = Math.hypot(door.x + 0.5 - prey.x, door.y + 0.5 - prey.y);
      if (dd < bestD && dd > 0.9) {
        best = i;
        bestD = dd;
      }
    });
    if (best >= 0) w.slam(best);
  }
}

/* ------------------------------------------------------------------ computer residents */

/** What a resident's phone would send this frame: the stick and whether run is held. */
export interface ResidentStick {
  x: number;
  y: number;
  run: boolean;
}

const STILL: ResidentStick = { x: 0, y: 0, run: false };
/** How far a computer resident notices the ghost (tiles, in line of sight). */
const SENSE_D = 5;
/** Closer than this it runs; between this and SENSE_D it turns its light on the ghost. */
const FLEE_D = 1.9;
/** Stick length while facing the ghost: just over the dead zone, so it turns and barely steps. */
const FACE_PUSH = 0.22;
/** Flashlight sweep either side of the walking direction (radians). */
const SWEEP = 0.38;
const RESIDENT_REPATH_S = 0.35;

/** Cells a resident can walk into right now (furniture, trees, the fuse box, shut doors block). */
export function walkable(w: HauntWorld, x: number, y: number): boolean {
  const t = tileAt(w.map, x, y);
  if (t === Tile.Wall || t === Tile.Prop || t === Tile.Tree || t === Tile.Fuse) return false;
  if (t === Tile.Exit) return w.exitOpen;
  if (t === Tile.Door) return !w.isShut(x, y);
  return true;
}

export class ResidentBrain {
  private t: number;
  private readonly sweepHz: number;
  private waypoint: Pt | null = null;
  private repath = 0;
  private stuck = 0;
  private dodge = 0;
  private dodgeAngle = 0;
  private lastPos: Pt | null = null;

  /** `order` spreads several computer residents over different keys. */
  constructor(
    readonly id: number,
    private readonly order: number,
    private readonly rnd: () => number = Math.random,
  ) {
    this.t = rnd() * 10;
    this.sweepHz = 0.55 + rnd() * 0.45;
  }

  update(w: HauntWorld, dt: number): ResidentStick {
    const r = w.resident(this.id);
    if (!r || r.state === 'out') return STILL;
    this.t += dt;
    if (r.state === 'fly') return this.drift(w, r);

    const g = w.ghost;
    const gd = Math.hypot(g.x - r.x, g.y - r.y);
    const seen = gd < SENSE_D && g.silau <= 0 && lineOfSight(w.sight(), r.x, r.y, g.x, g.y);
    if (seen && gd < FLEE_D) return this.flee(w, r, Math.atan2(r.y - g.y, r.x - g.x));
    if (seen && w.shining(r)) {
      const d = Math.max(1e-3, gd);
      return { x: ((g.x - r.x) / d) * FACE_PUSH, y: ((g.y - r.y) / d) * FACE_PUSH, run: false };
    }

    if (this.dodge > 0) {
      this.dodge -= dt;
      return { x: Math.cos(this.dodgeAngle), y: Math.sin(this.dodgeAngle), run: false };
    }
    const goal = this.goal(w, r);
    if (!goal) return STILL;
    const cx = Math.floor(r.x);
    const cy = Math.floor(r.y);
    if (cx === goal.x && cy === goal.y) {
      // Arrived (the fuse): settle on the cell centre and stay to charge it.
      this.lastPos = null;
      const dx = goal.x + 0.5 - r.x;
      const dy = goal.y + 0.5 - r.y;
      return Math.hypot(dx, dy) < 0.2 ? STILL : { x: dx * 2, y: dy * 2, run: false };
    }
    if (this.isStuck(r, dt)) {
      this.dodge = 0.45;
      this.dodgeAngle = this.rnd() * Math.PI * 2;
      this.waypoint = null;
      return STILL;
    }
    this.repath -= dt;
    if (this.repath <= 0 || !this.waypoint || (this.waypoint.x === cx && this.waypoint.y === cy)) {
      this.repath = RESIDENT_REPATH_S;
      this.waypoint = nextStep(w.map, cx, cy, goal.x, goal.y, (x, y) => walkable(w, x, y));
    }
    const wp = this.waypoint;
    if (!wp) return STILL;
    const heading = Math.atan2(wp.y + 0.5 - r.y, wp.x + 0.5 - r.x);
    const a = heading + Math.sin(this.t * this.sweepHz * Math.PI * 2) * SWEEP;
    return { x: Math.cos(a), y: Math.sin(a), run: w.exitOpen };
  }

  /** Where to go: a key (spread over residents), the fuse, then the exit once it opens. */
  private goal(w: HauntWorld, r: Resident): Pt | null {
    if (w.exitOpen) return this.nearest(r, w.map.exits);
    const keys = w.keys
      .filter((k) => !k.taken)
      .sort((a, b) => Math.hypot(a.x - r.x, a.y - r.y) - Math.hypot(b.x - r.x, b.y - r.y));
    const fuseFirst = !w.fuseOn && this.order % 3 === 2;
    if (keys.length && !fuseFirst) return keys[this.order % keys.length] ?? null;
    if (!w.fuseOn) return this.fuseSpot(w, r);
    return keys[0] ?? null;
  }

  private nearest(r: Resident, pts: readonly Pt[]): Pt | null {
    let best: Pt | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const p of pts) {
      const d = Math.hypot(p.x + 0.5 - r.x, p.y + 0.5 - r.y);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  /** The walkable cell beside the fuse box nearest this resident. */
  private fuseSpot(w: HauntWorld, r: Resident): Pt | null {
    const f = w.map.fuse;
    const around: Pt[] = [];
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const)
      if (walkable(w, f.x + dx, f.y + dy)) around.push({ x: f.x + dx, y: f.y + dy });
    return this.nearest(r, around);
  }

  /** Away from the ghost, turning off a wall toward the most open side. */
  private flee(w: HauntWorld, r: Resident, away: number): ResidentStick {
    this.waypoint = null;
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
      const a = away + turn;
      if (walkable(w, Math.floor(r.x + Math.cos(a) * 0.8), Math.floor(r.y + Math.sin(a) * 0.8)))
        return { x: Math.cos(a), y: Math.sin(a), run: true };
    }
    return { x: Math.cos(away), y: Math.sin(away), run: true };
  }

  /** A caught resident's firefly circles the ghost, lighting it up for the others. */
  private drift(w: HauntWorld, r: Resident): ResidentStick {
    const g = w.ghost;
    const tx = g.x + Math.cos(this.t * 1.3 + this.order) * 1.6;
    const ty = g.y + Math.sin(this.t * 1.3 + this.order) * 1.6;
    const d = Math.hypot(tx - r.x, ty - r.y);
    if (d < 0.3) return STILL;
    const k = Math.min(1, d) / d;
    return { x: (tx - r.x) * k, y: (ty - r.y) * k, run: false };
  }

  /** Pushing but not getting anywhere for a while (a corner, a slammed door). */
  private isStuck(r: Resident, dt: number): boolean {
    const last = this.lastPos;
    this.lastPos = { x: r.x, y: r.y };
    if (!last) return false;
    if (Math.hypot(r.x - last.x, r.y - last.y) < 0.6 * dt) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck < 0.8) return false;
    this.stuck = 0;
    return true;
  }
}
