import { Bot } from './bot.mjs';
import { startPanel } from './panel.mjs';
import { connect, getAccount } from './token.mjs';

const api = connect();
const account = await getAccount(api);
if (account.title !== 'BOT') {
  console.error(`${account.username} is not a bot account yet. Run "npm run lichess:upgrade" first.`);
  process.exit(1);
}

const bot = new Bot(api, account);
const shutdown = () => {
  bot.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startPanel(bot, Number(process.env.PANEL_PORT) || 8766);
bot.run().catch((e) => {
  console.error(`Lichess refused the connection: ${e.message}. The token needs the "Play games with the bot API" permission.`);
  process.exit(1);
});
