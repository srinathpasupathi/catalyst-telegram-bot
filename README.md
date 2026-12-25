# Telegram bot on Catalyst by Zoho

A Telegram bot by webhook on [Catalyst by Zoho](https://catalyst.zoho.com/): a shared expense list for a group chat, in one function and one table.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

```text
Ann:  /add 12.50 pizza
Bot:  Added: #11 12.50 pizza
Bo:   /list
Bot:  Total: 36.00
      Bo paid 23.50
      Ann paid 12.50

      #11 12.50 pizza (Ann)
      #13 23.50 taxi (Bo)
```

The list is the example. The parts around it are what most webhook bots need:

- Checks Telegram's secret header before it reads the message.
- Works when Telegram sends the same update again, now or an hour later.
- Splits long answers into messages that Telegram accepts.
- Keeps the bot token out of logs and errors. It is part of every API address, so this takes some care.
- Answers only in chats that you allow.

```text
Telegram  -- POST /webhook -->  expense_bot        Advanced I/O function, Node.js 24
                                  1. secret header
                                  2. Expenses      a table in Data Store
          <-- sendMessage ---     3. the answer
          <-- 200 -----------     4. "done, do not send it again"
```

## Status

**Deployed and tested on 25 December 2026 in the Development environment** (India data centre, Node 24 stack), but only against a stand-in for Telegram. [RESULTS.md](RESULTS.md) has the commands and the numbers.

- **Telegram itself is not tested.** There was no real bot and no real token. What the bot sends and expects comes from the [Bot API docs](https://core.telegram.org/bots/api). A second function played the part of the Bot API.
- **Run live:** the secret header, all commands, repeated updates, the same `/add` 20 times at once, a list of 650 expenses, refusals and failures from the stand-in, and that the log lines hold no token.
- **Tested locally:** 23 automated tests on Node.js 24. They send updates to the function over HTTP and use the real `@zcatalyst` packages, with small fakes of the Data Store API and the Bot API.
- **Not tested:** the console steps for the table and its permissions (the table was made through the API), and the Production environment.

## Set it up

You need Node.js 22 or later, a Catalyst project and the CLI (`npm install -g zcatalyst-cli`, then `catalyst login`). The quickest way is to open the repo in a coding agent and paste the prompt from [PROMPT.md](PROMPT.md).

1. **Install and test.**

   ```bash
   git clone https://github.com/srinathpasupathi/catalyst-telegram-bot.git
   cd catalyst-telegram-bot
   npm run setup
   npm test
   ```

2. **Create the bot.** Send `/newbot` to [@BotFather](https://t.me/BotFather) in Telegram. It gives you a username and a token. Whoever has the token controls the bot.

3. **Create the table.** In the Catalyst console, open **CloudScale > Data Store** and create `Expenses`:

   | Column | Type | Mandatory | Unique |
   |---|---|---|---|
   | `expense_key` | Var Char, 40 | yes | **yes** |
   | `chat_id` | Var Char, 20 | yes | no |
   | `sent_at` | BigInt | yes | no |
   | `user_id` | Var Char, 20 | yes | no |
   | `user_name` | Var Char, 255 | yes | no |
   | `amount_cents` | BigInt | yes | no |
   | `note` | Var Char, 255 | yes | no |
   | `is_open` | Boolean | yes | no |

   Do not leave out **Is Unique**. It keeps a repeated update from adding an expense twice, and it [cannot be set later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

   Then open the table's [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission of **App User**. Only the function should read the lists.

4. **Fill in the settings.** Git ignores the copy, because it holds your token.

   ```bash
   cp functions/expense_bot/catalyst-config.example.json functions/expense_bot/catalyst-config.json
   ```

   | Variable | Value |
   |---|---|
   | `TELEGRAM_BOT_TOKEN` | The token from BotFather |
   | `TELEGRAM_BOT_USERNAME` | The username, without `@` |
   | `TELEGRAM_WEBHOOK_SECRET` | A long random value, for example from `openssl rand -hex 32` |
   | `ALLOWED_CHAT_IDS` | Leave it empty for now |

5. **Deploy.** `init` keeps the function in `catalyst.json`. If the deploy stops with "socket hang up", run it again. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   catalyst deploy --only functions:expense_bot
   ```

6. **Connect Telegram.** Use the function URL that the deploy printed. The script adds `/webhook`.

   ```bash
   npm run webhook -- set YOUR_FUNCTION_URL
   npm run webhook -- info     # shows the last error that Telegram had
   ```

7. **Allow your chat.** Add the bot to your group and send `/start@your_bot`. It answers with the ID of the chat. Put the ID into `ALLOWED_CHAT_IDS`, with commas between several, and deploy again. Then `/start` shows the commands.

## Commands

| Command | What it does |
|---|---|
| `/add 12.50 pizza` | Adds what you paid. `12,50` works too |
| `/list` | Total, what each person paid, and the newest 100 expenses |
| `/remove 12` | Takes number 12 off the list |
| `/settle` | Shows the list, closes it and starts a new one |

Everybody in the chat can remove expenses and settle the list. A correction to a message you already sent is ignored: remove the expense and add it again.

## How it deals with Telegram

**Repeats.** Telegram [sends an update again](https://core.telegram.org/bots/api#setwebhook) when the answer is not a 2xx, and gives up after a while. So every command gives the same result when it runs twice:

- `/add` inserts a row whose unique key is the chat and the number of the message. A repeat finds the key taken.
- `/remove` marks a row and does not delete it. Otherwise a late repeat of `/add` would bring it back.
- `/settle` closes only what was sent before it. A late repeat leaves newer expenses alone. It compares the times that Telegram gives the messages, in whole seconds. An expense from the same second as `/settle` stays open for the next list.

An answer can arrive twice in the chat. That is on purpose: after a broken connection the bot cannot know whether the first one arrived.

**What it returns.** 200 when the work is done, or when Telegram refuses the message for good (400 or 403, for example after the bot was removed). 500 when a new try can help, such as with a 429 from Telegram or a problem in Data Store.

**Speed.** The function answers after one or two database calls and the message to the chat. It does not work on after its answer, because I found no page in the Catalyst docs that promises time for that. If your bot has slow work to do, such as calling an AI model, store the request, answer, and do the work in a [job](https://docs.catalyst.zoho.com/en/job-scheduling/help/jobpool/introduction/).

**Long messages.** A message can have [4,096 characters](https://core.telegram.org/bots/api#sendmessage). `splitText` cuts at line ends, and never inside an emoji. Messages go out as plain text, so what people type is never read as formatting.

**The token.** API addresses look like `https://api.telegram.org/bot<token>/sendMessage`, and errors from `fetch` can quote the address. `lib/telegram.js` throws away the original error and makes its own, with the method, the status and Telegram's description.

## Things that can catch you out

- **In groups, a bot sees only some messages.** With [privacy mode](https://core.telegram.org/bots/features#privacy-mode) on, which is the default, it gets commands such as `/list@your_bot`. It gets a plain `/list` only if it was the last bot to write in the group.
- **A group can change its ID.** This happens when Telegram turns it into a supergroup. The bot then goes quiet. Send `/start` again and allow the new ID. The old list stays under the old ID.
- **Anonymous admins are ignored.** Telegram shows them as a bot, so there is no name for the list.
- **The bot does not know who owes whom.** It sees only people who added something, not how many shared the bill.
- **One currency per chat.** Amounts have no currency.
- **Telegram limits how much a bot writes**: [about one message a second in a chat and 20 a minute in a group](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this). If it stops a long list in the middle, the whole list comes again with the next try.
- **Closed expenses stay in the table**, with names and texts. If somebody wants their data removed, delete the rows in Data Store. After about [24 hours](https://core.telegram.org/bots/api#getting-updates) Telegram no longer repeats an update, so deleting is safe then.
- **A deploy replaces the environment variables** with the ones in `catalyst-config.json`.
- **If the token gets out**, revoke it with BotFather, put the new one into the config file, deploy, and run `npm run webhook -- set` again.
- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node.js 22 or later. On Node 20, a plain `npm install @zcatalyst/auth` quietly installs 0.0.4. Keep the versions pinned.

## Make it your own bot

Commands are in `lib/bot.js`, the table is in `lib/store.js`, and the command menu is in `scripts/webhook.js`. The rest stays as it is. For each new command, ask: what happens if Telegram sends this twice, or again an hour later?

## When not to use this

- You need exact shares, several currencies or receipts. Use an app made for that.
- The bot must react to every message in busy groups, or send news to many people. That needs a queue and Telegram's limits in mind.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-api-keys](https://github.com/srinathpasupathi/catalyst-api-keys): add API keys and rate limits to an API
- [catalyst-audit-log](https://github.com/srinathpasupathi/catalyst-audit-log): record who did what, and notice later changes
- [catalyst-calendar-feed](https://github.com/srinathpasupathi/catalyst-calendar-feed): publish events that people subscribe to in their calendar
- [catalyst-cron-heartbeat](https://github.com/srinathpasupathi/catalyst-cron-heartbeat): get an alert when a scheduled job did not run

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
