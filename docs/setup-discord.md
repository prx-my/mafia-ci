# Discord setup

Quick link: [Add Mafia CI to your Discord server](https://discord.com/oauth2/authorize?client_id=1584267401317584938&scope=bot+applications.commands&permissions=35840). That invites the bot Prakhar runs for the hackathon demo, which answers only while his machine runs Mafia CI. For your own bot, follow this guide and use the same link with your application id in place of `1584267401317584938`.

The Night Shift Gazette posts to one Discord channel: a header with the night's totals and a
"Needs your attention" list, then one embed per case. Cases with a pull request get ✅ Approve and
❌ Reject; every case gets 🔁 Evidence.

## 1. Create the bot

1. Open <https://discord.com/developers/applications>, choose **New Application**, name it `Mafia CI`.
2. **Bot** tab: **Reset Token** and copy it. Leave every privileged gateway intent **off**; the bot
   only needs the default `Guilds` intent.
3. **OAuth2 → URL Generator**: scopes `bot` and `applications.commands`, bot permission
   **Send Messages** (plus **Attach Files** so 🔁 Evidence can attach the evidence page). Open the URL
   and invite the bot to your server.
4. In Discord, enable **Developer Mode** (User Settings → Advanced), right-click the channel the
   Gazette goes to and **Copy Channel ID**.
5. Give the bot its face: on the **Bot** tab, upload
   [`assets/report/cat-avatar.png`](../assets/report/cat-avatar.png) as the icon and set the
   username to `Mafia CI`. Discord's API can't set this from code, so do it once here.

## 2. Configure

In `.env` (git-ignored; see `.env.example`):

```sh
DISCORD_BOT_TOKEN=...
DISCORD_CHANNEL_ID=...
MAFIA_OPERATORS_DISCORD=...   # comma-separated user ids or role ids
```

Only operators may start a night, call it in, post the paper, or press ✅ Approve and ❌ Reject.
Copy a user id with **Copy User ID** (Developer Mode), or a role id under **Server Settings →
Roles**. With `MAFIA_OPERATORS_DISCORD` empty, those all refuse and say which variable to set;
they are never open to everyone. 🔎 Evidence and `/nightshift` are open to everyone.

## 3. Use

```sh
npm run bots      # keep running: the buttons, the commands below and the daily schedule
npm run gazette   # write and post the latest ended night's Gazette by hand (once per night)
```

`npm run bots` registers the slash commands globally when it starts, so they work in every server
the bot is added to (the invite's `applications.commands` scope covers them), and clears any older
copies on the server of `DISCORD_CHANNEL_ID`:

- **`/goodnight [hours]`** (operators) starts the night shift for `hours` (default 6.5, at most 8):
  `node dist/src/cli.js night` in the background with the bot's `--state`, `--runs` and
  `--benchmark`, wrapped in `caffeinate -i` on macOS, its output timestamped in
  `runs/<night>/night.log`. It answers in the channel, or privately when the shift is already out
  or tonight's shift is done and its paper is waiting.
- **`/wakeup`** posts the paper (operators): "☀️ Town, wake up…" and then the same Gazette as
  `npm run gazette`. If today's paper is out, it links it instead. While the night is still out it
  says how far it got, with a **Print the early edition** button (operators): the night stops
  after the experiments in progress, checkpoints (a later night resumes it, repeating none), and
  the Gazette of what is done is posted under "Early edition".
  In any other channel (another server the bot was added to), anyone's `/wakeup` posts a copy of
  today's paper there once it is out in `DISCORD_CHANNEL_ID`, once per channel per night, from the
  saved Gazette (no model call). Asked again, it links that copy.
- **`/nightshift`**: the status line (running or done, cases done, when it is back), privately.

### The daily schedule

For the days nobody says it, the bot itself starts the night at `MAFIA_NIGHT_AT` (default 01:00)
if none ran tonight, and posts the paper at `MAFIA_PAPER_AT` (default 09:00) if it is not out, in
the machine's local time. A bot started late catches up once: the night until the paper time, the
paper until noon. Each is logged to `runs/<night>.jsonl` as `scheduled-night` or `scheduled-paper`.
`MAFIA_SCHEDULE=off` turns it off. No cron or launchd is involved: the schedule runs while
`npm run bots` does.

`npm run gazette -- --night 2026-12-21` reports a given night; `--repost` posts it again.

The buttons work only after the night's run has ended. While it is open (the night loop has not
finished, or a case run would still be resumed) every button answers "still open" and changes
nothing.

- **✅ Approve** merges the case's PR (`gh pr merge --squash`) only if the case is `repaired`, its
  recorded SonarQube gate was OK and the gate is still OK when pressed.
- **❌ Reject** asks for a reason, then closes the PR with that reason as a comment.
- **🔁 Evidence** answers privately with the case's static evidence page
  (`runs/<night>/cases/<id>.html`).

Approve and Reject refuse anyone who is not an operator. Every answer is ephemeral (only the
presser sees it), and each Approve and Reject is logged to
`runs/<night>.jsonl` as a `review` line. `gh` must be logged in on the machine running the bots.
