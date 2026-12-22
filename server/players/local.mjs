import { SYSTEM_PROMPT } from '../chess-prompt.mjs';
import { Player } from './player.mjs';

/** Apps that serve models on this computer with the OpenAI chat API. */
export const LOCAL_APPS = {
  ollama: { name: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  lmstudio: { name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  llamacpp: { name: 'llama.cpp', url: 'http://127.0.0.1:8080/v1' },
  ...(process.env.COMPETE_LOCAL_URL && {
    custom: { name: 'Custom server', url: process.env.COMPETE_LOCAL_URL.replace(/\/+$/, '') },
  }),
};

const headers = () => ({
  'content-type': 'application/json',
  ...(process.env.COMPETE_LOCAL_KEY && { authorization: `Bearer ${process.env.COMPETE_LOCAL_KEY}` }),
});

/** Reasoning models may stream their thoughts first; only the answer after them counts. */
export function withoutThoughts(text) {
  const end = text.lastIndexOf('</think>');
  if (end !== -1) return text.slice(end + 8);
  return text.trimStart().startsWith('<think>') ? '' : text;
}

export class LocalPlayer extends Player {
  constructor(app, model, effort) {
    super(model, effort);
    this.app = LOCAL_APPS[app];
    this.abort = new AbortController();
  }

  release() { this.abort.abort(); }

  async ask(prompt, onText) {
    let res;
    try {
      // Each turn stands alone, so small context windows never fill up.
      res = await fetch(`${this.app.url}/chat/completions`, {
        method: 'POST',
        headers: headers(),
        signal: this.abort.signal,
        body: JSON.stringify({
          model: this.model,
          stream: true,
          temperature: 0.2,
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: prompt }],
        }),
      });
    } catch (e) {
      throw this.closed ? e : new Error(`${this.app.name} is not running.`);
    }
    if (!res.ok) throw new Error(`${this.app.name}: ${(await res.text()).slice(0, 200) || res.status}`);
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const data = line.startsWith('data:') && line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        const event = JSON.parse(data);
        if (event.error) throw new Error(`${this.app.name}: ${event.error.message ?? event.error}`);
        const piece = event.choices?.[0]?.delta?.content;
        if (!piece) continue;
        text += piece;
        onText(withoutThoughts(text));
      }
    }
    return withoutThoughts(text);
  }
}

export async function listLocalModels(app) {
  try {
    const res = await fetch(`${LOCAL_APPS[app].url}/models`, { headers: headers(), signal: AbortSignal.timeout(1500) });
    const { data } = await res.json();
    return data.map((m) => m.id).filter((id) => !/embed/i.test(id)).map((id) => [id, id.split('/').at(-1).replace(/\.gguf$/i, '')]);
  } catch {
    return []; // not running
  }
}
