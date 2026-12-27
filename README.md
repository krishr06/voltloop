# Voltloop

A land-grabbing arena game for up to 5 friends and 6 bots. Leave your zone, draw a loop, get home, and keep everything inside.

- Touch a rival's wire and they are out for the round. Crossing your own is safe (`RULES` in `game.js` can change that).
- The round ends when one player is left or one player owns 100% of the map.
- Riding the edge of the map doubles your speed.
- The host picks one of three maps (or random) and how many bots to add. Bot levels are a random mix of easy, medium and hard.

## Run locally

    npm install
    npm start        # http://localhost:3000
    npm test

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, choose New > Blueprint and select the repository. `render.yaml` holds the settings.
3. Before the first deploy, set `region` in `render.yaml` to the one closest to the players.
4. Open the Render URL, create a room, and send your friend the link or the 4-letter code.

Rooms live in memory: run a single instance, and expect a restart or deploy to end current games.
