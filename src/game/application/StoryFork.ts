import { GameEngine } from '../core/engine/GameEngine';
import { optionDetails } from '../../presenters';
import { sha256Json } from '../core/persistence/JsonDigest';
import { equalData } from '../core/persistence/SaveCodec';
import type { ContentBundle } from '../core/types/content.generated';
import type { GameSave, PendingDecision } from '../core/types/schema';
import type { SessionSave } from './GameSession';
import { executeCommand, validateReplayCommands } from './ReplayCommands';

export interface ForkOption { id: string; label: string; detail: string }
export interface ForkResult { choiceId: string; label: string; text: string; conclusion: string }
export interface StoryFork {
  title: string;
  situation: string;
  choices: readonly ForkOption[];
  resolve(choiceId: string): ForkResult;
}

type Decision = Extract<PendingDecision, { kind: 'option' }>;
const FLASHLIGHT_EVENT = 'E_MOD_FLASHLIGHT_BREAKTHROUGH';
const FLASHLIGHT_CARD = 'CARD_MODERN_FLASHLIGHT';
const FLASHLIGHT_OPTIONS = ['flashlight_break_safe', 'flashlight_robbery'];

function makeFork(
  bundle: ContentBundle, engine: GameEngine, checkpoint: GameSave, decision: Decision,
  title: string, situation: string, optionIds: readonly string[],
): StoryFork {
  const event = bundle.events.find(item => item.id === decision.event_id);
  if (event?.interaction !== 'choice') throw new Error('无法确认这次抉择。');
  const options = new Map<string, ForkOption>();
  for (const status of decision.options) {
    if (!status.available || !optionIds.includes(status.id)) continue;
    const option = event.options.find(item => item.id === status.id)!;
    const detail = optionDetails(bundle, event, option, status).join('\n');
    options.set(status.id, { id: status.id, label: status.text, detail });
  }
  const { event_id: eventId, event_instance_id: instanceId } = decision;
  return {
    title, situation, choices: [...options.values()],
    resolve(choiceId) {
      const option = options.get(choiceId);
      if (!option) throw new RangeError('这条路线不在可选范围内。');
      const branch = engine.createReplayEngine();
      branch.restoreSave(checkpoint);
      let index = 0;
      const commandId = () => {
        let id: string;
        do { id = `story-fork:${index++}`; } while (Object.hasOwn(checkpoint.payload.run.processed_commands, id));
        return id;
      };
      let result = branch.resolveOption(commandId(), instanceId, choiceId);
      const parts: string[] = [];
      for (;;) {
        if (!result.ok) throw new Error('无法回放这条路线。');
        // Each resolution emits its own option or dice log, then its outcome.
        // resume() can append other events (including their outcomes) to this command.
        const [action, outcome] = result.logs;
        if ((action?.type !== 'option' && action?.type !== 'dice') || action.data.event_instance_id !== instanceId ||
            outcome?.type !== 'effects' || outcome.source_id !== eventId) throw new Error('无法确认这条路线的结果。');
        if (outcome.message.trim()) parts.push(outcome.message.trim());
        const pending = result.pending;
        if (pending?.kind !== 'stage' || pending.event_instance_id !== instanceId) break;
        result = branch.resolveStage(commandId(), instanceId, pending.stage_id);
      }
      const conclusion = parts[parts.length - 1];
      if (!conclusion) throw new Error('这条路线缺少可展示的结果。');
      return { choiceId, label: option.label, text: parts.join(' '), conclusion };
    },
  };
}

export function createFlashlightCase(bundle: ContentBundle, fingerprint: string): StoryFork {
  const engine = new GameEngine(bundle, fingerprint);
  let result = engine.initGame({ seed: 2 });
  if (!result.ok || result.pending?.kind !== 'card' || !result.pending.cards.includes(FLASHLIGHT_CARD)) {
    throw new Error('手电同案的固定开局已变动。');
  }
  result = engine.selectCard('case:card', FLASHLIGHT_CARD);
  // Seed 2 starts at age 19 in 1635. Taking the study route and resolving
  // the regular night patrol leads to the historical decision in 1641.
  for (let index = 0; result.ok && result.state.status !== 'ENDED' && result.state.player.calendar_year <= 1641; index++) {
    const pending = result.pending;
    const id = `case:${index}`;
    if (pending?.kind === 'option') {
      if (pending.event_id === FLASHLIGHT_EVENT && result.state.timeline === 'historical' &&
          result.state.player.age >= 18 && FLASHLIGHT_OPTIONS.every(optionId => pending.options.some(option => option.id === optionId && option.available))) {
        const { calendar_year: year, age } = result.state.player;
        const situation = `${year}年，你${age}岁。乡邻托你查几处失窃案。你提灯找到线索，却有人伸手抢灯。追上去，还是交给巡丁？`;
        return makeFork(bundle, engine, engine.exportSave(), pending, '手电同案', situation, FLASHLIGHT_OPTIONS);
      }
      if (pending.event_id !== 'E_SOC_YOUTH_APPRENTICE') break;
      result = engine.resolveOption(id, pending.event_instance_id, 'study_path');
    } else if (pending?.kind === 'stage') {
      result = engine.resolveStage(id, pending.event_instance_id, pending.stage_id);
    } else {
      result = engine.nextYear(id);
    }
  }
  throw new Error('手电同案的两条路线已无法同时进入。');
}

export function createLifeFork(bundle: ContentBundle, fingerprint: string, save: SessionSave): StoryFork | null {
  if (save.engine.content_fingerprint !== fingerprint || save.engine.payload.run.status !== 'ENDED') return null;
  const commands = save.replay_commands;
  try { validateReplayCommands(commands, 'life'); } catch { return null; }
  const engine = new GameEngine(bundle, fingerprint);
  let last: { index: number; decision: Decision; optionIds: string[]; situation: string } | null = null;
  for (const [index, command] of commands.entries()) {
    const current = command.api === 'resolveOption' ? engine.current() : null;
    const pending = current?.pending;
    const result = executeCommand(engine, command);
    const errorCode = 'ok' in result && !result.ok ? result.error.code : undefined;
    if (errorCode !== command.error_code || sha256Json(result) !== command.expected_result_hash) return null;
    if (command.api !== 'resolveOption' || !('ok' in result) || !result.ok || !('logs' in result) ||
        !current || pending?.kind !== 'option' || pending.event_instance_id !== command.args.eventInstanceId ||
        !result.logs.some(log => log.type === 'option' && log.data.event_instance_id === pending.event_instance_id && log.data.option_id === command.args.optionId)) continue;
    const optionIds = pending.options.filter(option => option.available && option.id !== command.args.optionId).map(option => option.id);
    if (!optionIds.length) continue;
    const event = bundle.events.find(event => event.id === pending.event_id)!;
    const { age, calendar_year: year } = current.state.player;
    last = { index, decision: pending, optionIds, situation: `${year}年，${age}岁。${event.text}` };
  }
  if (!last || !equalData(engine.exportSave(), save.engine)) return null;
  const prefix = engine.createReplayEngine();
  for (let index = 0; index < last.index; index++) executeCommand(prefix, commands[index]!);
  return makeFork(bundle, prefix, prefix.exportSave(), last.decision, '人生分歧', last.situation, last.optionIds);
}
