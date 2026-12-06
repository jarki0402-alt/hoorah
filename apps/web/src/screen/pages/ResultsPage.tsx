import type { GameIcon } from '@hoorah/sdk';
import { useEffect, useState } from 'preact/hooks';
import { GAMES } from '../../shared/games';
import { KeyArt } from '../../shared/keyart';
import { Avatar, Icon, type IconName } from '../../shared/ui';
import { FocusButton } from '../components';
import { useShellCountdown } from '../countdown';
import { setFocusMap } from '../nav';
import { isFinalGame } from '../party';
import {
  canPlayGame,
  goHome,
  lastResult,
  nextPartyGame,
  offer,
  party,
  players,
  restartGame,
  sfx,
  tryGila,
} from '../store';
import { DAILY, LEVEL, PARTY, TITLES } from '../strings';
import { pickTitles } from '../titles';
import { OfferLayer } from './OfferOverlay';

const AWARD_ICON: Record<GameIcon, { icon: IconName; tint: string }> = {
  zap: { icon: 'zap', tint: '#FFC928' },
  fire: { icon: 'fire', tint: '#FF8A3D' },
  heart: { icon: 'heart', tint: '#5AA9FF' },
  star: { icon: 'star', tint: '#FFC928' },
  crown: { icon: 'crown', tint: '#FF5A1F' },
  target: { icon: 'target', tint: '#2DD4BF' },
  brain: { icon: 'brain', tint: '#FF5C9A' },
  build: { icon: 'build', tint: '#22B35E' },
};

const AUTOPLAY_S = 10;

export function ResultsPage() {
  const res = lastResult.value;
  // Mode Pesta: on to the party table (and the next reveal, or the champion) instead of "Main lagi".
  const p = party.value;
  const final = p ? isFinalGame(p) : false;
  // No countdown to "Main lagi" for a game this room can no longer start (the trial ended).
  const [auto, setAuto] = useState(() => {
    const id = lastResult.peek()?.gameId;
    return party.peek() !== null || (id !== undefined && canPlayGame(id));
  });
  // The Hoorah Pass offer (the trial ended during the game, or "Main lagi" on a locked game) owns
  // the remote while open and stops the countdown.
  const offerOpen = offer.value !== null;
  // This game just opened Tingkat Gila on this main screen: "Coba Gila" next to "Main lagi".
  const unlocked = res?.unlocked === true;

  useEffect(() => {
    if (offerOpen) {
      setAuto(false);
      return;
    }
    const cur = party.peek();
    return setFocusMap(
      {
        rows: [
          cur
            ? ['next', 'done']
            : unlocked
              ? ['again', 'gila', 'change', 'done']
              : ['again', 'change', 'done'],
        ],
        onOk: (id) => {
          if (id === 'again') restartGame();
          else if (id === 'gila') tryGila();
          else if (id === 'next') nextPartyGame();
          else goHome();
        },
        onBack: () => {
          sfx('back');
          goHome();
        },
        onMove: () => {
          sfx('tick');
          setAuto(false);
        },
      },
      cur ? 'next' : 'again',
    );
  }, [offerOpen, unlocked]);

  // Seconds left, or null without a countdown (a far-away screen shows the Host's exactly).
  const timeLeft = useShellCountdown('results', AUTOPLAY_S, auto, () => {
    setAuto(false);
    const id = lastResult.peek()?.gameId;
    if (party.peek()) nextPartyGame();
    // A game this room can no longer start (the trial ended) does not restart by itself.
    else if (id) restartGame();
  });
  const counting = timeLeft !== null;
  const left = timeLeft ?? AUTOPLAY_S;

  if (!res) return null;
  const { result, gameId } = res;
  const byId = new Map([...(result.cpuPlayers ?? []), ...players.value].map((p) => [p.id, p]));
  const top = result.ranking.slice(0, 3);
  // Player titles from the game's measured stats (none when it reports none); they take the room
  // of the last awards so the column keeps clear of the buttons.
  const titles = pickTitles(result);
  const awardRoom = titles.length === 0 ? 4 : titles.length <= 2 ? 3 : 2;
  // One person chasing a record: no crown, no "1", just their score.
  const solo = result.ranking.length === 1;
  // Classic podium order: 2nd, 1st, 3rd.
  const order = top.length === 3 ? [top[1]!, top[0]!, top[2]!] : top.length === 2 ? [top[0]!, top[1]!] : top;
  const heights = [148, 108, 84];
  const countdown = counting ? (
    <span style={{ position: 'relative', width: 30, height: 30, display: 'inline-block' }}>
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <circle cx="15" cy="15" r="12" fill="none" stroke="rgba(17,18,20,0.25)" stroke-width="4" />
        <circle
          cx="15"
          cy="15"
          r="12"
          fill="none"
          stroke="#111214"
          stroke-width="4"
          stroke-linecap="round"
          stroke-dasharray={`${(left / AUTOPLAY_S) * 75.4} 75.4`}
          transform="rotate(-90 15 15)"
          style={{ transition: 'stroke-dasharray 1s linear' }}
        />
      </svg>
      <span
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 12,
          fontWeight: 800,
        }}
      >
        {left}
      </span>
    </span>
  ) : (
    <Icon name="play" size={16} color="#111214" />
  );

  return (
    <div class="page">
      <div style={{ position: 'absolute', inset: 0 }}>
        <KeyArt id={gameId} width={1280} logo={false} />
      </div>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(17,18,20,0.86)' }} />

      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 34,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.12em', color: 'var(--text-3)' }}>
            {p
              ? PARTY.eyebrow(p.index + 1, p.lineup.length, GAMES[gameId].title.toUpperCase())
              : `${GAMES[gameId].title.toUpperCase()} · SELESAI`}
          </div>
          {res.level && <span class="chip level-played">{LEVEL.chip(LEVEL.name[res.level])}</span>}
        </div>
        <h1 class="display outline-text results-title">{result.title}</h1>
        {result.subtitle && <div style={{ fontSize: 17, color: 'var(--text-2)' }}>{result.subtitle}</div>}
      </div>

      <div class="podium" style={{ position: 'absolute', left: 100, top: 190, width: 500, height: 310 }}>
        {order.map((r) => {
          const p = byId.get(r.playerId);
          const rankIdx = Math.min(2, r.rank - 1);
          const first = r.rank === 1;
          return (
            <div class="podium-col" key={r.playerId} style={{ animationDelay: `${0.2 + rankIdx * 0.12}s` }}>
              {first && !solo && (
                <svg class="crown" width="44" height="34" viewBox="0 0 24 18" role="img" aria-label="Juara">
                  <path
                    d="M2 16 L4 4 L9 9 L12 1 L15 9 L20 4 L22 16 Z"
                    fill="#FFC928"
                    stroke="#111214"
                    stroke-width="1.5"
                    stroke-linejoin="round"
                  />
                </svg>
              )}
              {p ? (
                <Avatar look={p.look} ring={p.color} size={first ? 124 : 92} face={first ? 'happy' : 'wow'} />
              ) : (
                <div style={{ width: 92, height: 92 }} />
              )}
              <div
                class="podium-block"
                style={{
                  width: first ? 180 : 150,
                  height: heights[rankIdx],
                  background: first ? 'var(--orange)' : rankIdx === 1 ? '#5AA9FF' : 'var(--yellow)',
                }}
              >
                {!solo && (
                  <div class="display" style={{ fontSize: first ? 44 : 34 }}>
                    {r.rank}
                  </div>
                )}
                <div style={{ fontSize: 16, fontWeight: 800 }}>{p?.name ?? 'Pemain'}</div>
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  {r.label ?? r.score.toLocaleString('id-ID')}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          position: 'absolute',
          left: 640,
          top: 190,
          width: 520,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {(result.awards?.length ?? 0) > 0 && (
          <div style={{ fontSize: 15, fontWeight: 800 }}>Penghargaan malam ini</div>
        )}
        {(result.awards ?? []).slice(0, awardRoom).map((a, i) => {
          const p = byId.get(a.playerId);
          const look = AWARD_ICON[a.icon] ?? AWARD_ICON.star;
          return (
            <div
              class="award"
              key={`${a.playerId}-${a.title}`}
              style={{ animationDelay: `${0.5 + i * 0.12}s` }}
            >
              <div class="award-icon" style={{ background: look.tint }}>
                <Icon name={look.icon} size={24} color="#111214" />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 800 }}>{a.title}</div>
                <div style={{ fontSize: 13, color: 'var(--text-3)' }}>{a.desc}</div>
              </div>
              {p && <Avatar look={p.look} ring={p.color} size={40} />}
            </div>
          );
        })}
        {titles.length > 0 && (
          <>
            <div style={{ fontSize: 15, fontWeight: 800 }}>{TITLES.heading}</div>
            <div class="title-chips">
              {titles.map((t, i) => {
                const p = byId.get(t.playerId);
                return (
                  <div
                    class="title-chip"
                    key={`${t.playerId}-${t.id}`}
                    style={{ animationDelay: `${0.8 + i * 0.12}s` }}
                  >
                    {p && <Avatar look={p.look} ring={p.color} size={34} />}
                    <div class="title-chip-text">
                      <b class="title-chip-name">{t.title}</b>
                      <span class="title-chip-desc">
                        {p?.name ?? 'Pemain'} · {t.desc}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {result.ranking.length > 3 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {result.ranking.slice(3).map((r) => {
              const p = byId.get(r.playerId);
              return (
                <div class="chip" key={r.playerId}>
                  <b style={{ color: '#fff' }}>{r.rank}.</b> {p?.name ?? 'Pemain'} · {r.label ?? r.score}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 50,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
        }}
      >
        {(unlocked || res.daily) && (
          <div style={{ display: 'flex', gap: 10 }}>
            {res.daily && (
              <div class="level-unlocked daily-complete">
                <Icon name="check" size={18} color="#111214" />
                <b class="level-unlocked-title">{DAILY.completed}</b>
                <span>{DAILY.completedSub(res.daily.streak)}</span>
              </div>
            )}
            {unlocked && (
              <div class="level-unlocked">
                <Icon name="star" size={18} color="#111214" />
                <b class="level-unlocked-title">{LEVEL.unlocked}</b>
                {!res.daily && <span>{LEVEL.unlockedSub}</span>}
              </div>
            )}
          </div>
        )}
        <div style={{ display: 'flex', gap: 12 }}>
          {p ? (
            <>
              <FocusButton
                id="next"
                class="btn primary"
                style={{ fontSize: 17, padding: '10px 20px 10px 12px' }}
              >
                {countdown}
                {final ? PARTY.toChampion : PARTY.toTable}
              </FocusButton>
              <FocusButton id="done" class="btn">
                {PARTY.done}
              </FocusButton>
            </>
          ) : (
            <>
              <FocusButton
                id="again"
                class="btn primary"
                style={{ fontSize: 17, padding: '10px 20px 10px 12px' }}
              >
                {countdown}
                Main lagi
              </FocusButton>
              {unlocked && (
                <FocusButton id="gila" class="btn light">
                  <Icon name="fire" size={16} color="#111214" />
                  {LEVEL.tryGila}
                </FocusButton>
              )}
              <FocusButton id="change" class="btn">
                Ganti game
              </FocusButton>
              <FocusButton id="done" class="btn">
                Selesai
              </FocusButton>
            </>
          )}
        </div>
        <div style={{ fontSize: 13, color: 'var(--text-3)' }}>
          {p
            ? counting
              ? PARTY.autoNext(left, final)
              : PARTY.pickNext
            : counting
              ? `Lanjut otomatis dalam ${left} detik · Host bisa memilih lain dari HP`
              : 'Pilih langkah berikutnya'}
        </div>
      </div>
      <OfferLayer />
    </div>
  );
}
