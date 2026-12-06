/**
 * Catur's engine in a worker: searches run off the main screen's render thread, so a deep Gila
 * search never stalls the board or the clocks. One engine instance keeps its transposition table
 * from move to move. Requests are answered in order.
 */
import { Engine, type EngineReply, type EngineRequest, runTask } from './engine';

interface WorkerScope {
  onmessage: ((e: MessageEvent<EngineRequest>) => void) | null;
  postMessage(reply: EngineReply): void;
}

const scope = self as unknown as WorkerScope;
const engine = new Engine();

scope.onmessage = (e) => {
  scope.postMessage(runTask(e.data, engine));
};
