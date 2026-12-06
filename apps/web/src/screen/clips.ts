/**
 * Promo clips of the games (silent MP4, 1280×720), recorded from the games themselves by
 * tools/clips/record.ts. Bundled through Vite, so each file gets a content hash and is cached for
 * good after the first break; only the main screen ever loads them.
 */
import type { GameId } from '../shared/games';

const FILES = import.meta.glob<string>('./clips/*.mp4', { eager: true, query: '?url', import: 'default' });

const BY_GAME = new Map<string, string>(
  Object.entries(FILES).map(([path, url]) => [path.slice('./clips/'.length, -'.mp4'.length), url]),
);

/** The clip of `id`, or undefined when none was recorded (the break then shows its key art). */
export function clipUrl(id: GameId): string | undefined {
  return BY_GAME.get(id);
}
