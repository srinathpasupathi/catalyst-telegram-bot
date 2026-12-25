# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

A Telegram bot by webhook on Catalyst by Zoho: a shared expense list per chat. One Advanced I/O function (Node.js, stack `node24`), one Data Store table.

## Layout

- `functions/expense_bot/index.js`: the webhook. Secret header, body, status codes, log
- `functions/expense_bot/lib/bot.js`: commands and texts. No network calls
- `functions/expense_bot/lib/store.js`: the only file with Catalyst SDK calls
- `functions/expense_bot/lib/telegram.js`: the only file that calls Telegram. Splits long texts
- `functions/expense_bot/lib/settings.js`: reads and checks the environment variables
- `scripts/webhook.js`: registers the webhook and the command menu with Telegram
- `test/fakes.js`: stand-ins for the Data Store API and the Bot API

## Commands

- `npm run setup` installs the function. `npm test` runs 23 tests, without any account.
- `catalyst deploy --only functions:expense_bot`: ask the user first.
- `npm run webhook -- set URL`: changes the bot at Telegram. Ask the user first.

## Telegram facts this code relies on

From the [Bot API docs](https://core.telegram.org/bots/api). Tried live only against a stand-in, not with a real bot.

- `setWebhook` takes a `secret_token` (1 to 256 of `A-Z a-z 0-9 _ -`). Telegram sends it back in `X-Telegram-Bot-Api-Secret-Token`.
- An answer that is not a 2xx makes Telegram send the update again. Updates are kept for 24 hours at most.
- `message_id` is unique inside one chat only, and 0 for messages that only one person can see. The docs do not promise that later messages have higher numbers, so `/settle` compares `date`, the time in whole seconds.
- A text may have 4,096 characters.
- A JSON answer to the webhook is read as a method call. So the function answers in plain text.
- The token is part of the API address.

## Catalyst facts this code relies on

- Use the pinned `@zcatalyst/*` 1.x packages and Node 22 or later. On Node 20 an unpinned install silently gives 0.0.4. Do not add `zcatalyst-sdk-node`: it has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Always pass the scope to `zcAuth.init`, and always pass the app to the service class, so calls run with the scope you chose.
- A duplicate in a unique column rejects with `code: 'DUPLICATE_VALUE'`. The SDK sends a request again after a broken connection, inserts included.
- A conditional UPDATE is not a lock; use an insert into a unique column. The UPDATE in `close` is fine, because closing twice does no harm.
- ZCQL has no bound parameters. Only values that pass `id()` in `store.js` go into a query. Text from people goes in with `insertRow`.
- An UPDATE in ZCQL gives back the rows that match its WHERE, also if nothing changed, and an empty list if there are none. So `/remove` twice gives the same answer. `updateRows` leaves out a missing row without an error. (Measured on 25 December 2026 in the Development environment.)
- A query returns 300 rows at most by default. `ROWID` is text, too long for a JavaScript number, and not in the order of writing.
- Numbers come back as text. Check the length of text before you store it.
- Failed calls often reject with plain objects. Log chosen fields only, never the whole error.
- In `catalyst.json` the key for the functions folder is `source`.
- A deploy replaces the environment variables with the ones in `catalyst-config.json`.

## Do not change

- The secret is checked before the body is read. An unset secret closes the bot.
- `expense_key` stays unique. Rows are marked as closed and never deleted by the bot.
- `/settle` shows the list first, then closes exactly the rows it showed, and only those with an earlier `sent_at` than its own time.
- `lib/telegram.js` never passes on an error from `fetch`, also not as `cause`. It can hold the token.
- 200 for permanent refusals (400, 403), 500 for everything that may work later.
- No `parse_mode`.
- An empty `ALLOWED_CHAT_IDS` allows nobody.
- Never print the token or the secret, and never commit `catalyst-config.json`.

## Adding a command

It must give the same result when the update comes twice, together or an hour apart. Add a test for that, and add the command to `HELP` in `bot.js` and to `COMMANDS` in `scripts/webhook.js`.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
