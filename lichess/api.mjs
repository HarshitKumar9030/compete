const STALL_MS = 30_000; // Lichess sends an empty line every 7 seconds

export class LichessError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class Lichess {
  constructor(token, base = 'https://lichess.org') {
    this.base = base;
    this.headers = { authorization: `Bearer ${token}`, 'user-agent': 'compete-chess-bot' };
  }

  async request(method, path, form, signal) {
    const res = await fetch(this.base + path, {
      method,
      headers: this.headers,
      body: form && new URLSearchParams(form),
      signal,
    });
    if (res.ok) return res;
    const text = await res.text();
    let message = text;
    try { message = JSON.parse(text).error ?? text; } catch { /* plain text */ }
    if (typeof message !== 'string') message = JSON.stringify(message);
    throw new LichessError(res.status, message.slice(0, 200) || `Lichess returned ${res.status}`);
  }

  async post(path, form) {
    const res = await this.request('POST', path, form, AbortSignal.timeout(15_000));
    return res.json();
  }

  account() {
    return this.request('GET', '/api/account', undefined, AbortSignal.timeout(15_000)).then((r) => r.json());
  }

  /** Yields each JSON line, and gives up when the connection goes quiet. */
  async* stream(path, stopSignal, onOpen) {
    const controller = new AbortController();
    const onStop = () => controller.abort(new Error('Stopped'));
    stopSignal?.addEventListener('abort', onStop);
    if (stopSignal?.aborted) onStop();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('Lichess connection went quiet')), STALL_MS);
    };
    alive();
    try {
      const res = await this.request('GET', path, undefined, controller.signal);
      onOpen?.();
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of res.body) {
        alive();
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) if (line.trim()) yield JSON.parse(line);
      }
    } finally {
      clearTimeout(timer);
      stopSignal?.removeEventListener('abort', onStop);
      controller.abort();
    }
  }
}
