import type { ComponentChild } from 'preact';
import { useEffect } from 'preact/hooks';
import { isLevel, LEVELS, type Level } from '../../games/common/level';
import { GAMES, MOODS, playsRemote } from '../../shared/games';
import { cardTag } from '../../shared/homeRows';
import { KeyArt } from '../../shared/keyart';
import { Avatar, Icon, type IconName } from '../../shared/ui';
import { AccessTag, FocusButton } from '../components';
import { focused, setFocusMap } from '../nav';
import {
  canPlayGame,
  connected,
  goHome,
  levelPick,
  offer,
  openTutorial,
  pickLevel,
  remoteOn,
  selected,
  sfx,
  startGame,
  tutorial,
} from '../store';
import { LEVEL, OFFER, REMOTE } from '../strings';
import { OfferLayer } from './OfferOverlay';

/** Focus id of a Tingkat chip. */
const chipId = (level: Level): string => `lv-${level}`;
const CHIP_IDS = LEVELS.map(chipId);
const levelOf = (fid: string): Level | null => {
  const v = fid.startsWith('lv-') ? fid.slice(3) : '';
  return isLevel(v) ? v : null;
};

export function DetailPage() {
  const id = selected.value;
  const g = GAMES[id];
  // Same tag as the home cards: "Baru" only for the newest wave.
  const tag = cardTag(id);

  const reading = tutorial.value !== null;
  const offerOpen = offer.value !== null;
  // A locked game still shows its page and "Cara main"; its play button opens the Pass offer.
  const locked = !canPlayGame(id);
  // A far-away main screen watches and cannot show this game yet (long-distance play).
  const remote = remoteOn.value;
  const farOff = remote && !playsRemote(id);
  // Tingkat picker (games with levels): its chips sit left of "Main" in the same focus row.
  const pick = levelPick.value;
  const hasLevels = pick !== null;
  useEffect(() => {
    // "Cara main" or the Pass offer open on top: it owns the remote until it closes.
    if (reading || offerOpen) return;
    return setFocusMap(
      {
        rows: hasLevels ? [[...CHIP_IDS, 'play'], ['howto'], ['back']] : [['play'], ['howto'], ['back']],
        // Up from "Cara main" lands on "Main", not on the first chip.
        pickCol: (toRow, fromRow) => (hasLevels && toRow === 0 && fromRow > 0 ? CHIP_IDS.length : undefined),
        onOk: (fid) => {
          const level = levelOf(fid);
          if (level) return pickLevel(level);
          // startGame opens the offer for a game this room cannot start.
          if (fid === 'play') return startGame(id);
          if (fid === 'howto') return openTutorial(id);
          if (fid === 'back') {
            sfx('back');
            return goHome();
          }
        },
        onBack: () => {
          sfx('back');
          goHome();
        },
        onMove: () => sfx('tick'),
      },
      'play',
    );
  }, [id, reading, offerOpen, hasLevels]);

  const mood = MOODS[g.mood];
  const list = connected.value;
  const enough = list.length >= g.minPlayers;
  const facts: { k: string; icon: IconName; v: ComponentChild }[] = [
    { k: 'Pemain', icon: 'users', v: `${g.minPlayers}–${g.maxPlayers}` },
    { k: 'Suasana', icon: mood.icon, v: <span class={`mood-pill mood-${g.mood}`}>{mood.label}</span> },
    { k: 'Kontrol', icon: 'tap', v: g.control },
    { k: 'Posisi HP', icon: 'tv', v: g.orientation },
  ];

  return (
    <div class="page">
      <div style={{ position: 'absolute', left: 0, top: -150 }}>
        <KeyArt id={id} width={1280} logo={false} />
      </div>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(0deg, #111214 0%, #111214 52%, rgba(17,18,20,0.35) 74%, rgba(17,18,20,0.1) 100%)',
        }}
      />
      <div
        class="chip glass"
        style={{ position: 'absolute', left: 48, top: 24, fontWeight: 700, color: '#fff' }}
      >
        <Icon name="back" size={16} />
        Beranda
      </div>

      <div class="detail-copy">
        <div style={{ display: 'flex', gap: 8 }}>
          {tag && <span class={`tag card-badge-${tag.toLowerCase()}`}>{tag}</span>}
          <AccessTag game={id} />
          {farOff && <span class="tag remote-tag">{REMOTE.tag}</span>}
        </div>
        <h1
          class="display outline-text hero-title"
          style={{ fontSize: 60, color: g.logoColor === '#FFFFFF' ? '#FFC928' : g.logoColor }}
        >
          {g.title}
        </h1>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55, color: 'var(--text-2)', maxWidth: 640 }}>
          {g.description}
        </p>
        <div style={{ display: 'flex', gap: 10 }}>
          {facts.map((f) => (
            <div class="fact" key={f.k}>
              <Icon name={f.icon} size={20} color="#FFC928" />
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{f.k}</div>
                <div style={{ fontSize: 14, fontWeight: 800 }}>{f.v}</div>
              </div>
            </div>
          ))}
        </div>
        {pick && <LevelPicker level={pick.level} gila={pick.gila} />}
        <div style={{ marginTop: 6, fontSize: 15, fontWeight: 800 }}>Cara main</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
          {g.howTo.map((h, i) => (
            <div class="howto" key={h.t}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span class="howto-num">{i + 1}</span>
                <span style={{ fontSize: 14, fontWeight: 800 }}>{h.t}</span>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--text-3)' }}>{h.d}</div>
            </div>
          ))}
        </div>
      </div>

      <div class="side-panel on-surface">
        <div style={{ fontSize: 15, fontWeight: 800 }}>
          {enough ? 'Siap main' : `Butuh minimal ${g.minPlayers} pemain`}
        </div>
        {remote && (
          <div class={`remote-detail ${farOff ? 'is-off' : ''}`}>
            <Icon name="wifi" size={16} stroke={2.6} />
            {farOff ? REMOTE.detailNote : REMOTE.detailOk}
          </div>
        )}
        {list.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-3)' }}>Belum ada pemain. Scan QR di layar awal.</div>
        )}
        {list.slice(0, 4).map((p) => (
          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Avatar look={p.look} ring={p.color} size={40} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 15, fontWeight: 800 }}>{p.name}</div>
              <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{p.isHost ? 'Host' : 'Pemain'}</div>
            </div>
            <span
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 13,
                fontWeight: 800,
                color: 'var(--green-text)',
              }}
            >
              <Icon name="check" size={14} stroke={3.2} />
              Siap
            </span>
          </div>
        ))}
        {list.length > 4 && (
          <div style={{ fontSize: 13, color: 'var(--text-3)' }}>+{list.length - 4} pemain lain</div>
        )}
        <div style={{ height: 1, background: 'var(--surface-2)' }} />
        <FocusButton
          id="play"
          class="btn primary"
          style={{
            marginTop: 4,
            fontSize: 17,
            padding: 13,
            opacity: (enough || locked) && !farOff ? 1 : 0.6,
          }}
        >
          <Icon name={locked || farOff ? 'lock' : 'play'} size={16} color="#111214" />
          {farOff ? REMOTE.tag : locked ? OFFER.playLocked : 'Main'}
        </FocusButton>
        <FocusButton id="howto" class="btn" style={{ padding: 9, fontSize: 14 }}>
          <Icon name="tap" size={14} />
          Cara main
        </FocusButton>
        <FocusButton id="back" class="btn" style={{ padding: 9, fontSize: 14 }}>
          Kembali
        </FocusButton>
        <div style={{ fontSize: 12, color: 'var(--text-3)', textAlign: 'center' }}>{g.tips[0]}</div>
      </div>
      <OfferLayer />
    </div>
  );
}

/** Tingkat: Santai, Seru, Gila. The picked one is a filled chip; a locked Gila shows a lock. */
function LevelPicker({ level, gila }: { level: Level; gila: boolean }) {
  // The focused chip explains itself; otherwise the picked level does.
  const shown = levelOf(focused.value) ?? level;
  return (
    <div class="level-row">
      <div class="level-title">{LEVEL.title}</div>
      <div class="level-chips">
        {LEVELS.map((lv) => {
          const locked = lv === 'gila' && !gila;
          return (
            <FocusButton
              key={lv}
              id={chipId(lv)}
              class={`level-chip ${lv === level ? 'is-on' : ''} ${locked ? 'is-locked' : ''}`}
              aria-label={locked ? `${LEVEL.name[lv]}: ${LEVEL.lockedHint}` : LEVEL.name[lv]}
            >
              {locked && <Icon name="lock" size={14} stroke={2.6} />}
              {LEVEL.name[lv]}
            </FocusButton>
          );
        })}
      </div>
      <div class="level-note">
        <div class="level-desc">{LEVEL.desc[shown]}</div>
        {!gila && <div class="level-hint">{LEVEL.lockedHint}</div>}
      </div>
    </div>
  );
}
