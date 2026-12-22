// One-time step: turns a brand-new Lichess account into a bot account.
import { createInterface } from 'node:readline/promises';
import { connect, getAccount } from './token.mjs';

const api = connect();
const account = await getAccount(api);
if (account.title === 'BOT') {
  console.log(`${account.username} is already a bot account. Run "npm run lichess".`);
  process.exit(0);
}
if (account.count?.all > 0) {
  console.error(`${account.username} has already played games, so Lichess cannot convert it. Use a new account.`);
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log(`This permanently turns "${account.username}" into a bot account. It cannot be undone, and you will not be able to play on it yourself.`);
const answer = await rl.question(`Type ${account.username} to continue: `);
rl.close();
if (answer.trim().toLowerCase() !== account.username.toLowerCase()) {
  console.log('Nothing was changed.');
  process.exit(0);
}
try {
  await api.post('/api/bot/account/upgrade');
  console.log('Done. Run "npm run lichess" to start.');
} catch (e) {
  console.error(`Lichess did not upgrade the account: ${e.message}`);
  process.exit(1);
}
