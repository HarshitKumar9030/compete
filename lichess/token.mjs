import { fileURLToPath } from 'node:url';
import { Lichess } from './api.mjs';

export function connect() {
  try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* no .env file */ }
  const token = process.env.LICHESS_TOKEN?.trim();
  if (!token) {
    console.error('No Lichess token found. Copy .env.example to .env and paste your token there. See the README.');
    process.exit(1);
  }
  return new Lichess(token, process.env.LICHESS_URL);
}

export async function getAccount(api) {
  try {
    return await api.account();
  } catch (e) {
    console.error(e.status === 401 ? 'Lichess rejected the token. Create a new one and update .env.' : `Could not reach Lichess: ${e.message}`);
    process.exit(1);
  }
}
