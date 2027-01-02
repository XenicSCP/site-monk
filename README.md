# SCP: Monk website

The website and privacy policy of the VR game SCP: Monk by Xenova Studios.

The folder `netlify/functions` holds the function that passes reports from the game on to Discord. It needs the environment variable `DISCORD_REPORT_WEBHOOK` in Netlify.

`vault.mjs` and `atm.mjs` are the game's bank. They keep every player's coins, stash and cosmetics in Netlify Blobs, and check coin packs with Meta. The rules are in `netlify/lib/bank.mjs`, all prices in `netlify/lib/prices.mjs`. **A new cosmetic, item or price in the game must be added there too, or the bank refuses it.** They need the environment variables `META_APP_ID` and `META_APP_SECRET` (secret) in Netlify. Test them with `node --test test/*.test.mjs`.

`boost.mjs` and `discord.mjs` give the crystal crown to people who boost the Discord server. The game shows a code from `/api/boost`, the booster types `/boost` with it in the server, and Discord sends that to `/api/discord`. They need the environment variables `DISCORD_PUBLIC_KEY`, `DISCORD_SERVER_ID` and `DISCORD_BOT_TOKEN` (secret) in Netlify. The command is added to the server when the address `https://scpmonk.netlify.app/api/discord` is saved as the "Interactions Endpoint URL" in Discord's developer page. What can not be bought is under `rewards` in `prices.mjs`.
