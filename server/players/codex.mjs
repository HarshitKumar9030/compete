import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { SYSTEM_PROMPT } from '../chess-prompt.mjs';
import { Player, missing } from './player.mjs';

const run = promisify(execFile);
// Off, so Codex plays from the position alone and does not run your hooks on every move.
const FEATURES_OFF = [
  'hooks', 'shell_tool', 'unified_exec', 'apps', 'plugins', 'memories', 'browser_use', 'in_app_browser',
  'computer_use', 'image_generation', 'view_image', 'multi_agent', 'skill_search', 'tool_suggest', 'sleep_tool',
];
const PLAIN_ITEMS = new Set(['userMessage', 'agentMessage', 'reasoning', 'contextCompaction']);

let serverFlags;
/** Flags that switch off the MCP servers in the user's own Codex config. */
function mcpOff() {
  serverFlags ??= run('codex', ['mcp', 'list', '--json', '--disable', 'plugins'], { timeout: 15_000 }).then(
    ({ stdout }) => JSON.parse(stdout).flatMap(({ name }) =>
      (/^[\w-]+$/.test(name) ? ['-c', `mcp_servers.${name}.enabled=false`] : [])),
    () => [],
  );
  return serverFlags;
}

/** JSON-RPC over stdio to `codex app-server`, using its own sign-in. */
class CodexServer {
  constructor(flags, onDown) {
    this.nextId = 0;
    this.waiting = new Map();
    this.onNotice = null;
    this.proc = spawn('codex', ['app-server', ...flags], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'ignore'] });
    const down = (message) => {
      for (const { reject } of this.waiting.values()) reject(new Error(message));
      this.waiting.clear();
      onDown(message);
    };
    this.proc.on('error', (e) => down(e.code === 'ENOENT' ? missing('codex', 'Codex') : e.message));
    this.proc.on('exit', () => down('Codex stopped unexpectedly.'));
    this.proc.stdin.on('error', () => {});
    createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.method && message.id !== undefined) {
        this.write({ id: message.id, error: { code: -32601, message: 'Not available' } }); // no approvals here
      } else if (message.method) {
        this.onNotice?.(message.method, message.params);
      } else {
        const call = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) call?.reject(new Error(message.error.message));
        else call?.resolve(message.result);
      }
    });
  }

  write(message) { this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); }

  call(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  async hello() {
    await this.call('initialize', { clientInfo: { name: 'compete', title: 'Compete', version: '1.0.0' }, capabilities: null });
    this.write({ method: 'initialized' });
  }
}

export class CodexPlayer extends Player {
  constructor(model, effort) {
    super(model, effort);
    this.thread = this.start();
    this.thread.catch((e) => this.fail(e.message));
  }

  async start() {
    const flags = [...FEATURES_OFF.flatMap((f) => ['--disable', f]), '-c', 'web_search="disabled"', ...await mcpOff()];
    if (this.closed) throw new Error(this.failure);
    this.server = new CodexServer(flags, (message) => this.fail(message));
    await this.server.hello();
    const { thread } = await this.server.call('thread/start', {
      model: this.model, cwd: tmpdir(), approvalPolicy: 'never', sandbox: 'read-only', ephemeral: true, baseInstructions: SYSTEM_PROMPT,
    });
    return thread.id;
  }

  release() { this.server?.proc.kill(); }

  async ask(prompt, onText) {
    const threadId = await this.thread;
    return new Promise((resolve, reject) => {
      let text = '';
      this.server.onNotice = (method, params) => {
        if (method === 'item/agentMessage/delta') {
          text += params.delta;
          onText(text);
        } else if (method === 'item/started' && !PLAIN_ITEMS.has(params.item?.type)) {
          reject(new Error(`Codex tried to use a tool (${params.item?.type}).`));
        } else if (method === 'turn/completed') {
          const { status, error } = params.turn;
          if (status === 'completed') resolve(text);
          else reject(new Error(error?.message || `Codex ${status} the turn.`));
        }
      };
      this.server.call('turn/start', {
        threadId, effort: this.effort, input: [{ type: 'text', text: prompt, text_elements: [] }],
      }).catch(reject);
    });
  }
}

export async function listCodexModels() {
  let server;
  try {
    return await new Promise((resolve, reject) => {
      server = new CodexServer(['--disable', 'hooks', '--disable', 'plugins'], (m) => reject(new Error(m)));
      setTimeout(() => reject(new Error('Codex did not answer')), 10_000).unref();
      server.hello().then(() => server.call('model/list', {})).then(resolve, reject);
    }).then(({ data }) => data.filter((m) => !m.hidden).map((m) => [m.model, m.displayName]));
  } catch {
    return []; // not installed or not signed in
  } finally {
    server?.proc.kill();
  }
}
