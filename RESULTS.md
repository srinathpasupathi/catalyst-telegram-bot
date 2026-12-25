# Test results

What happened when this version ran on a live Catalyst project. The data was made up.

**There was no real Telegram.** A second function in the same project played the part of the Bot API. It checked the token in the address, wrote down every call, and answered with an error for some chat IDs. The bot reached it through the setting `TELEGRAM_API_URL`.

## Setup

| | |
|---|---|
| Date | 25 December 2026 |
| Environment | Development, India data centre |
| Function | Advanced I/O, `node24` stack |
| CLI | `zcatalyst-cli` 1.27.2 |
| Packages | `@zcatalyst/auth` 1.0.1, `@zcatalyst/datastore` 1.0.0 |

Other tests used the same project at the same time. The live copy used another table name. The table was made through the Catalyst API with the columns from the README, not by hand in the console.

## Local tests

```bash
npm run setup
npm test
```

23 passed, 0 failed, on Node.js 24. With the check of the secret, or the time in `/settle`, broken on purpose, tests failed.

## Deploy

```bash
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:expense_bot --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
```

## The webhook address

| Request | Answer |
|---|---|
| `POST /webhook` after the function URL, with the right `X-Telegram-Bot-Api-Secret-Token` | 200, plain text |
| No secret, wrong secret | 401 |
| `POST /` | 404 |
| `GET /webhook` | 405 |
| Broken JSON | 400 |

## Commands and repeats

| Step | Answer in the chat |
|---|---|
| `/add 12.50 pizza` | Added |
| The same update again | Already saved |
| `/add@Lunch_Test_Bot 3,50 café 🍕 O'Brien` | Added, and the text came back whole |
| `/list` | The right total, and what each person paid |
| `/remove`, then `/remove` again | "is not on the list any more", both times |
| The `/add` of the removed expense again | Already saved. It did not come back |
| `/remove` with an unknown number | "There is no ..." |
| `/settle` | The list, then closed |
| `/add 7 cake`, then the old `/settle` again | "There is nothing to settle." The cake stayed open |
| `/add` with a message number below that of the old `/settle`, but a later time, then the old `/settle` again | It stayed open too |
| `/start` in a chat that is not allowed | The ID of the chat. `/list` got no answer |

## The same /add 20 times at once

Sent to the webhook:

| Round | 200 | 429 from Catalyst | 500 | Rows in the table |
|---|---|---|---|---|
| 1 | 10 | 5 | 5 | 1 |
| 2 | 7 | 5 | 8 | 1 |
| 3 | 3 | 4 | 13 | 1 |

Started together inside one function:

| Round | 200 | 500 | Rows in the table |
|---|---|---|---|
| 4 | 18 | 2 | 1 |
| 5 | 13 | 7 | 1 |
| 6 | 13 | 7 | 1 |

There was one row every time. In rounds 4 to 6, the log lines looked at showed a 429 for the call to the stand-in, which is a function in the same project and shares its limit. The 500 answers of rounds 1 to 3 were not looked up. Telegram would send all of these updates again.

## When Telegram refuses or fails

| The stand-in answers | The webhook answers |
|---|---|
| 400, 403 | 200, so the update does not come again |
| 429, 500, 502 with a web page | 500, so it does |

The log lines were caught inside the function for these cases, for an address that does not exist, for a closed port and for an address that is not valid. None of them held the token or the secret, even when the stand-in put the token into its own error text:

```text
expense_bot failed { code: 'TELEGRAM_ERROR', status: 500, message: 'Telegram sendMessage: 500 see /bot[token]/sendMessage' }
```

## 650 open expenses

| Command | Time for the answer | Messages | Longest | Still open |
|---|---|---|---|---|
| `/list` | 504 ms | 3 | 4,094 characters | 650 |
| `/settle` | 815 ms | 3 | 4,094 characters | 0 |
| The same `/settle` again | 150 ms | 1 | 27 characters | 0 |

Each text had 50 emoji, and none was cut in half. The times are from one run, with a stand-in that is closer than Telegram.

## Data Store

| Call | Result |
|---|---|
| `UPDATE ... SET is_open = false` | gives the row back, also when it was closed already |
| The same for a key that does not exist | an empty list |
| `is_open = true AND ROWID > ...` in one `WHERE` | 344 of 344 open rows, in pages of 300 and 44 |
| `updateRows` with 100 rows | all 100 changed |
| `updateRows` with a row that does not exist | leaves it out, without an error |

## The script

`npm run webhook -- set` called `getMe`, `setWebhook`, `setMyCommands` and `getWebhookInfo` at the stand-in, with `/webhook` added to the address. `info` worked, and an unknown action stopped with a message.

## Found and fixed

`/settle` went by message numbers, and expected later messages to have higher ones. Telegram only says that a number is unique in its chat. Now the time of the message decides, in the new column `sent_at`.

## Not tested

A real bot, real groups and topics, how often Telegram repeats an update, the console steps for the table, and the Production environment.
