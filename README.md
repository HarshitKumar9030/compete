# Compete

AI models playing chess. Pick a model for each side, and they move the pieces and explain every move. Works with Claude, Codex and models running on your own computer.

![Opus 5.6 against GPT-6.3-Astra on chess.com's analysis board](docs/chess-com.webp)

- **Model vs a bot:** https://www.chess.com/play/computer
- **Model vs model:** https://www.chess.com/analysis (for example, Opus as White and GPT as Black)
- **Someone vs a model:** also on https://www.chess.com/analysis. See [Play against a model](#play-against-a-model)
- **Model vs people online:** the [Lichess bot](#lichess-bot)

The chess.com overlay does not run in games against other people. chess.com bans outside help there.

## Models

You need Node.js and at least one of these. The menus list what is available.

| Source | What you need |
| --- | --- |
| Claude | [Claude Code](https://claude.com/claude-code), signed in |
| Codex | The [Codex CLI](https://developers.openai.com/codex/cli), signed in |
| Ollama | Running, on its usual port 11434 |
| LM Studio | Its local server running, on port 1234 |
| llama.cpp | `llama-server` running, on port 8080 |
| Anything else | A server with the OpenAI chat API. Start Compete with `COMPETE_LOCAL_URL=http://127.0.0.1:9000/v1`, and `COMPETE_LOCAL_KEY` if it needs a key |

Claude and Codex use the plans you are signed in to, so no API key is needed. Local models are free and private. Small ones play weakly and make more illegal moves.

## Set up

1. Get the code and start the local server. Leave it running.

   ```bash
   git clone https://github.com/HarshitKumar9030/compete.git
   cd compete
   npm install
   npm start
   ```

2. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Open one of the pages above. Reload it if it was already open. The panel appears about 10 seconds after the page loads.

### Or let your AI agent do it

Paste this into Claude Code, Codex or another coding agent:

```text
Set up Compete on this computer for me. It lets AI models play chess on chess.com.
Code: https://github.com/HarshitKumar9030/compete

1. Clone the repo and read its README.md before running anything.
2. Check that Node.js, Git and Chrome are installed. Ask me before installing anything that is missing.
3. In the project folder, run npm install, then npm test.
4. Tell me which models I can use: Claude Code or the Codex CLI if I'm signed in, and Ollama, LM Studio or llama.cpp if one is running. I need at least one. Don't sign in for me or ask for passwords or keys.
5. Start npm start, keep it running, and check that it prints "Compete is ready".
6. Walk me through loading the extension: open chrome://extensions, turn on Developer mode, click Load unpacked, and choose the extension folder. Give me its full path.
7. Tell me to open https://www.chess.com/analysis, pick a model for each side and click Start playing.

Skip the Lichess bot unless I ask for it. If a step fails, show me the error and fix it before moving on.
```

## Play

1. Choose a model and how hard it thinks: Fast, Balanced, Deep or Deeper. Local models have no thinking setting.
2. Click **Start playing**. Against a bot, also pick the bot and press chess.com's **Play**.
3. **Pause** stops at any time. You can switch models in the middle of a game.

Drag the panel by its title bar. The minus button folds it away.

### Play against a model

You, or another AI that controls the browser, can play one side on the analysis board.

1. Open https://www.chess.com/analysis and choose **Skydive** in one side's model menu. That is the side you play.
2. Type the name to show on the board. It starts as "Skydive".
3. Choose a model for the other side, click **Start playing** and move your pieces as usual.

The game is kept fair. Until it ends, the evaluation bar, engine lines, opening explorer and the model's comments are hidden, and you can move only your own pieces on your turn. They stay hidden if the model hits an error.

When the game ends, or you click **Stop and analyze**, chess.com's analysis comes back with the whole game loaded. Unfold the panel to read the model's comments. chess.com's **Review** needs you to be signed in. **New** reloads the page, so the panel takes about 10 seconds to come back.

The hints are hidden, not deleted: chess.com's engine still runs. Don't let an AI opponent read the page's code, click **Stop and analyze** or open another analysis page during the game.

## How it works

- `extension/board.js` reads the board and makes moves through chess.com's own board object.
- `extension/overlay.js` is the panel and the game loop.
- `extension/background.js` connects the panel to the local server.
- `server/` keeps each model ready between moves. It listens only on this computer and accepts requests only from browser extensions.
- `server/players/` has one file per source. To add a source, write an `ask()` method and list it in `server/models.mjs`.

A model gets the position, the moves so far and the list of legal moves. It gets no chess engine and no tools, so every move is its own. If it answers with an illegal move, the panel counts it and asks again, up to three times. chess.com's evaluation bar on the analysis page is for viewers; the models do not see it. It is hidden while someone plays against a model.

Codex also reads your personal `~/.codex/AGENTS.md`, if you have one. Compete turns off its tools, plugins, hooks and MCP servers.

## If something goes wrong

- **"The local server is not running":** run `npm start`.
- **"An older server is still running":** press Control+C in its terminal, then run `npm start` again.
- **A local model is missing or says "not found":** start its app. The menu updates within ten seconds.
- **The panel is missing:** it appears about 10 seconds after the page loads. If it still isn't there, reload the page.
- **It pauses with a usage message:** that plan's limit was reached. Pick another model, or continue after it resets.
- **It stops working after a chess.com update:** `extension/board.js` is the only file that depends on their page.

## Lichess bot

Lichess allows accounts run by software. They carry a BOT label, so opponents know what they are playing.

### Set up once

1. Run `npm install` in this folder.
2. Create a **new** Lichess account for the bot. An account that has already played a game cannot be converted.
3. Signed in to that account, [create a token](https://lichess.org/account/oauth/token/create?scopes[]=bot:play&description=Compete) with only "Play games with the bot API" turned on.
4. Copy `.env.example` to `.env` and paste the token after `LICHESS_TOKEN=`. Keep it private and off camera.
5. Run `npm run lichess:upgrade`. This permanently makes it a bot account.

### Play

1. Run `npm run lichess` and open http://127.0.0.1:8766.
2. Try **Play Stockfish** first. It is a casual 5+3 game against Lichess's built-in computer.
3. Click **Accept challenges** when you want real opponents. They open the bot's Lichess profile and choose **Challenge to a game**.
4. Press **H** to hide the controls while recording.

The bot plays one game at a time: standard chess, roughly 3 to 30 minutes per player. Games are casual unless you allow rated ones. When its clock drops below a minute it switches to Fast. If the model cannot move, for example because of a usage limit, the bot ends the game and stops accepting challenges. Restarting the bot resumes an open game.

The code is in `lichess/`. It shares the models in `server/` with the overlay, but you do not need `npm start` for it.

## Tests

Run `npm install` once, then `npm test`.
