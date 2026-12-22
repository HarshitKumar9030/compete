import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { SYSTEM_PROMPT } from '../chess-prompt.mjs';
import { Player, missing } from './player.mjs';

export const CLAUDE_MODELS = [
  ['claude-opus-5-6', 'Opus 5.6'],
  ['claude-sonnet-5-6', 'Sonnet 5.6'],
  ['claude-haiku-5-5', 'Haiku 5.5'],
  ['claude-fable-5-2', 'Fable 5.2'],
  ['claude-opus-5-5', 'Opus 5.5'],
  ['claude-sonnet-5-5', 'Sonnet 5.5'],
];

/** A warm Claude Code process, using its own sign-in. */
export class ClaudePlayer extends Player {
  constructor(model, effort) {
    super(model, effort);
    this.onEvent = null;
    let stderr = '';
    // No tools and no customizations: the model only sees the position, never an engine.
    this.proc = spawn('claude', [
      '-p', '--model', model, '--effort', effort,
      '--tools', '', '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
      '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--include-partial-messages', '--verbose', '--system-prompt', SYSTEM_PROMPT,
    ], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.on('error', (e) => this.fail(e.code === 'ENOENT' ? missing('claude', 'Claude Code') : e.message));
    this.proc.on('exit', () => this.fail(stderr.trim().slice(-300) || 'Claude stopped unexpectedly.'));
    this.proc.stdin.on('error', () => {});
    this.proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      this.onEvent?.(event);
    });
  }

  release() { this.proc.kill(); }

  ask(prompt, onText) {
    return new Promise((resolve, reject) => {
      let text = '';
      this.onEvent = (event) => {
        const delta = event.type === 'stream_event' && event.event?.delta;
        if (delta && delta.type === 'text_delta') {
          text += delta.text;
          onText(text);
        } else if (event.type === 'result') {
          this.onEvent = null;
          if (event.is_error) reject(new Error(event.result || 'Claude returned an error.'));
          else resolve(event.result || text);
        }
      };
      this.proc.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n`);
    });
  }
}
