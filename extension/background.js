// Relays overlay requests to the local server, which only accepts this extension.
const SERVER = 'http://127.0.0.1:8765';
const DOWN = 'The local server is not running. Run "npm start" in the project folder.';

const post = (path, body, signal) => fetch(SERVER + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
  signal,
});

chrome.runtime.onConnect.addListener((port) => {
  const running = new Map();
  let open = true;
  const send = (msg) => { if (open) port.postMessage(msg); };

  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // expected when Chrome freezes a page for the Back button; reading it stops the error report
    open = false;
    for (const c of running.values()) c.abort();
  });

  port.onMessage.addListener(async ({ type, id, body }) => {
    if (type === 'cancel') return running.get(id)?.abort();
    if (type === 'health' || type === 'warm') {
      try {
        const res = await post(`/${type}`, body ?? {});
        send({ type: 'server', up: res.ok });
      } catch { send({ type: 'server', up: false }); }
      return;
    }
    if (type === 'models') {
      try {
        const res = await post('/models', {});
        if (res.ok) send({ type: 'models', groups: (await res.json()).groups });
        else send({ type: 'server', up: true, outdated: true });
      } catch { send({ type: 'server', up: false }); }
      return;
    }
    if (type !== 'move') return;

    const controller = new AbortController();
    running.set(id, controller);
    try {
      const res = await post('/move', body, controller.signal);
      if (!res.ok) throw new Error((await res.json()).error);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) if (line) send({ ...JSON.parse(line), id });
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        send({ type: 'error', id, message: e instanceof TypeError ? DOWN : e.message });
      }
    } finally {
      running.delete(id);
    }
  });
});
