/**
 * Controller views for every phase, built from match state only (pure, testable).
 */
import type { ControllerView } from '@hoorah/protocol';
import type { GameResult } from '@hoorah/sdk';
import { isCpu } from '../common/cpu';
import type { KarungMatch, Racer } from './logic';
import { formatClock, formatRate, STR } from './strings';

/** How long the phone keeps saying HAMPIR! after a near miss (server ms). */
export const NEAR_SHOW_MS = 600;
/** Rest cue reaches the phone this many beats early (the relay can take a few hundred ms). */
const REST_AHEAD_BEATS = 2;
/** The next hole is announced on the phone from this far away (metres). */
const HOLE_WARN_M = 4;
/**
 * Phones get the ring of the tempo that holds a beat and a bit from now, so a tempo step reaches
 * them before it starts; the one beat drawn early is off by the step (well under the window).
 */
const RING_LOOKAHEAD_MS = 150;

export function waitingView(match: KarungMatch, id: number): ControllerView {
  const enough = match.connectedCount() >= 2;
  return {
    kind: 'message',
    eyebrow: STR.gameTitle,
    title: enough ? STR.phoneReadyTitle : STR.phoneWaitingTitle,
    subtitle: enough ? STR.phoneReadySubtitle : STR.phoneWaitingSubtitle,
    tone: enough ? 'neutral' : 'warn',
    avatarOf: id,
  };
}

function spectatorView(match: KarungMatch, id: number): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.raceOf(match.race, match.totalRaces),
    title: STR.spectatorTitle,
    subtitle: STR.spectatorSubtitle,
    tone: 'neutral',
    avatarOf: id,
  };
}

export function countdownView(match: KarungMatch, r: Racer): ControllerView {
  const holes = match.holes.length;
  const subtitle =
    match.race === 1
      ? holes > 0
        ? `${STR.countdownFirst} ${STR.countdownHoles(holes)}`
        : STR.countdownFirst
      : match.surprise === 'dobel'
        ? STR.countdownDouble
        : match.isFinalRace()
          ? STR.countdownFinal
          : STR.countdownNext(match.race);
  return {
    kind: 'countdown',
    value: String(Math.max(1, match.countValue)),
    title: STR.countdownTitle((r.lane ?? 0) + 1),
    subtitle,
    color: r.color,
    opponents: match
      .field()
      .filter((o) => o.id !== r.id && o.connected)
      .map((o) => o.id),
    // Phones only know room players, so computer opponents' looks travel along.
    guests: match
      .field()
      .filter((o) => isCpu(o.id))
      .map((o) => ({ id: o.id, name: o.name, fruit: o.fruit, look: o.look, color: o.color })),
  };
}

/** One status line: tumbling, a hole, a rest, leading, or place and metres to go. */
export function statusLine(match: KarungMatch, r: Racer, server: number): string {
  if (match.stumbling(r.id, server)) return STR.statusStumble;
  if (match.holeAhead(r) !== null) return STR.statusHole;
  const hole = match.nextHole(r);
  if (hole !== null && hole - r.dist <= HOLE_WARN_M) return STR.statusHoleSoon(STR.meters(hole - r.dist));
  if (match.restNear(server, REST_AHEAD_BEATS)) return STR.statusRest;
  const total = match.field().length;
  const place = match.placeOf(r.id);
  if (place === 1 && r.dist > 0) return STR.statusLead(total);
  return STR.statusPlace(place, total, STR.meters(match.tuning.trackLength - r.dist));
}

/** Big button text: a hole in front, a rest coming, a fresh near miss, else LOMPAT!. */
function tapLabel(match: KarungMatch, r: Racer, server: number): string {
  if (match.holeAhead(r) !== null) return STR.labelHole;
  if (match.restNear(server, REST_AHEAD_BEATS)) return STR.labelRest;
  if (server - r.nearAt < NEAR_SHOW_MS) return STR.labelNear;
  return STR.label;
}

export function tapView(match: KarungMatch, r: Racer, server: number): ControllerView {
  const ahead = server + match.tempo.beatMsAt(Math.round(match.tempo.beatAt(server))) + RING_LOOKAHEAD_MS;
  return {
    kind: 'tap',
    teamName: STR.lane((r.lane ?? 0) + 1),
    teamColor: r.color,
    label: tapLabel(match, r, server),
    round: STR.phoneRace(match.race, formatClock(match.elapsed())),
    ring: match.tempo.ringAt(ahead),
    rate: formatRate(match.tapRate(r.id, server)),
    power: Math.round(Math.min(1, r.dist / match.tuning.trackLength) * 100) / 100,
    combo: match.streakOf(r.id, server),
    lead: statusLine(match, r, server),
  };
}

function finishedView(match: KarungMatch, r: Racer): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.finishedEyebrow(match.race),
    title: STR.finishedTitle(match.placeOf(r.id)),
    subtitle: STR.finishedSubtitle,
    tone: 'good',
    avatarOf: r.id,
    stats: raceStats(r),
  };
}

function raceStats(r: Racer): { label: string; value: string }[] {
  return [
    { label: STR.statOnBeat, value: String(r.raceOnBeat) },
    { label: STR.statSupers, value: String(r.raceSupers) },
    { label: STR.statStumbles, value: String(r.raceStumbles) },
  ];
}

/** What cost the most this race, for someone who did not win it; null when nothing stands out. */
export function raceTip(r: Racer): string | null {
  if (r.raceFalls > 0) return STR.tipFalls(r.raceFalls);
  if (r.raceRestHits > 0) return STR.tipRests(r.raceRestHits);
  if (r.raceStumbles > 0) return STR.tipMash;
  return null;
}

export function raceDoneView(match: KarungMatch, r: Racer): ControllerView {
  const place = r.place ?? match.placeOf(r.id);
  const score = STR.raceDoneSubtitle(r.racePoints, r.points);
  const tip = place === 1 ? null : raceTip(r);
  const stats = raceStats(r);
  if (match.holes.length > 0)
    stats.push({ label: STR.statLeaps, value: `${r.raceLeaps}/${match.holes.length}` });
  return {
    kind: 'message',
    eyebrow: STR.raceDoneEyebrow(match.race),
    title: STR.raceDoneTitle(place),
    subtitle: tip ? `${score}. ${tip}` : score,
    tone: place === 1 ? 'good' : place === 2 || place === 3 ? 'neutral' : 'bad',
    avatarOf: r.id,
    stats,
  };
}

export function resultView(r: Racer, result: GameResult): ControllerView {
  const entry = result.ranking.find((x) => x.playerId === r.id);
  const rank = entry?.rank ?? result.ranking.length;
  const chips = (result.awards ?? []).filter((a) => a.playerId === r.id).map((a) => a.title);
  return {
    kind: 'result',
    tone: rank === 1 ? 'win' : 'lose',
    title: rank === 1 ? STR.resultWinTitle : STR.resultPlaceTitle(rank),
    subtitle: STR.resultSubtitle(r.points, r.wins),
    stats: [
      { label: STR.statPoints, value: String(r.points) },
      { label: STR.statSupers, value: String(r.supers) },
      { label: STR.statStreak, value: `x${r.maxStreak}` },
    ],
    ...(chips.length ? { chips } : {}),
  };
}

/** What a given phone should show right now (used for periodic updates and reconnects). */
export function viewFor(
  match: KarungMatch,
  id: number,
  server: number,
  result: GameResult | null,
): ControllerView | null {
  const r = match.racer(id);
  if (!r) return null;
  switch (match.phase) {
    case 'waiting':
      return waitingView(match, id);
    case 'countdown':
      return r.lane === null ? spectatorView(match, id) : countdownView(match, r);
    case 'race':
      if (r.lane === null) return spectatorView(match, id);
      return r.finishAt === null ? tapView(match, r, server) : finishedView(match, r);
    case 'raceEnd':
    case 'standings':
      return r.lane === null || r.place === null ? spectatorView(match, id) : raceDoneView(match, r);
    case 'matchEnd':
    case 'done':
      if (result) return resultView(r, result);
      return r.place === null ? spectatorView(match, id) : raceDoneView(match, r);
  }
}
