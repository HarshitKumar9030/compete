import { CLAUDE_MODELS, ClaudePlayer } from './players/claude.mjs';
import { CodexPlayer, listCodexModels } from './players/codex.mjs';
import { LOCAL_APPS, LocalPlayer, listLocalModels } from './players/local.mjs';

export const DEFAULT_MODEL = 'claude:claude-opus-5-6';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const CODEX_CACHE_MS = 10 * 60_000;

/** Model ids look like "claude:claude-opus-5-6", "codex:gpt-6.3-astra" or "ollama:qwen3:8b". */
export function parseModel(id) {
  const [, provider, model] = /^([a-z]+):(\S.*)$/.exec(id ?? '') ?? [];
  if (!model || model.length > 200) return null;
  if (provider !== 'claude' && provider !== 'codex' && !Object.hasOwn(LOCAL_APPS, provider)) return null;
  if ((provider === 'claude' || provider === 'codex') && !/^[a-z0-9][a-z0-9.-]*$/i.test(model)) return null;
  return { provider, model };
}

export function createPlayer(id, effort) {
  const parsed = parseModel(id);
  if (!parsed) throw new Error('Unknown model.');
  const { provider, model } = parsed;
  const player = provider === 'claude' ? new ClaudePlayer(model, effort)
    : provider === 'codex' ? new CodexPlayer(model, effort)
      : new LocalPlayer(provider, model, effort);
  player.id = id;
  return player;
}

let codex = { at: -Infinity, models: Promise.resolve([]) };

/** Every model this computer can play with right now, grouped for a menu. */
export async function listModels() {
  if (performance.now() - codex.at > CODEX_CACHE_MS) {
    codex = { at: performance.now(), models: listCodexModels() };
    codex.models.then((found) => { if (!found.length) codex.at = -Infinity; });
  }
  const group = (provider, name, effort, found) =>
    ({ name, effort, models: found.map(([model, label]) => ({ id: `${provider}:${model}`, label })) });
  const groups = await Promise.all([
    group('claude', 'Claude', true, CLAUDE_MODELS),
    codex.models.then((found) => group('codex', 'Codex', true, found)),
    ...Object.entries(LOCAL_APPS).map(async ([app, { name }]) => group(app, name, false, await listLocalModels(app))),
  ]);
  return groups.filter((g) => g.models.length);
}
