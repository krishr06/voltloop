# Voltloop

A land-grabbing arena game for 2 to 5 friends. Leave your zone, draw a loop, get home, and keep everything inside. Rounds last 3 minutes.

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
