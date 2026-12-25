# The prompt

Paste this into your coding agent, in an empty folder:

```text
Set up this Telegram bot in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-telegram-bot

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node.js is version 22 or later. Run "npm run setup" and "npm test". Stop if a test fails.
3. Check that the Catalyst CLI is installed and that I am logged in ("catalyst whoami"). If not, tell me what to run. Do not ask me for a password.
4. Show me my Catalyst projects ("catalyst project:list") and ask which one to use. Do not pick one yourself.
5. Walk me through the table Expenses in the console: every column with its type, Is Unique on expense_key, and no permissions for App User. Create it for me only if you have a tool for it, and show me the columns first.
6. Tell me how to create a bot with BotFather. Copy catalyst-config.example.json to catalyst-config.json in the same folder, and let me fill in the token, the username and a secret from "openssl rand -hex 32" myself. Do not ask for the token in the chat, do not print the file and do not commit it.
7. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
8. Show me what will be deployed and wait for my yes. Then run "catalyst deploy --only functions:expense_bot".
9. Ask me before you run "npm run webhook -- set" with the function URL. Then run "npm run webhook -- info" and explain what it shows.
10. Let me send /start in my group, and tell me where the chat ID goes. Deploy again after my yes.
11. Go through /add, /list, /remove and /settle with me.

Keep the check of the secret, the unique column, the order in /settle and the error handling in lib/telegram.js as they are.
```
