# Street Racer

Open `index.html` in a browser and choose **Use my location**. The game loads the real streets, buildings, parks, water and trees around you from Overture Maps (OpenStreetMap plus Microsoft's and Google's satellite-traced buildings) and races you through them. The map keeps loading ahead of the car, so you can leave the route, or choose **Keep driving** after the finish. If Overture is unreachable at the start, a free OpenStreetMap server supplies the start area only; beyond about 1 km the map then ends until Overture answers again.

- Change the game: edit `main.js` (camera, input, sound), `world.js` (scenery), `sim.js` (map, route, physics), `overture.js` (map download), `stream.js` and `worker.js` (loading the map as you drive), `land.js` (hills) or `template.html` (screens), then `npm install && npm run build`.
- Test: `npm test`. `node test.mjs live` also checks that the map download still works. `npm run test:browser` opens the built game in Chromium (once: `npx playwright install chromium`) and needs the internet.
- To put it online, upload `index.html` to any https host. Browsers refuse location on plain http.
- Before a public launch, tell support@private.coffee: they run the backup map server and ask to hear about large projects.

Map data © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Land heights: Mapzen Terrain Tiles. Car model: Car Concept © Darmstadt Graphics Group GmbH, CC BY 4.0, modified. It is a fictional car; keep the credit.

All sources and licences are in `CREDITS.txt`, which the build copies into `index.html`. Keep it there.
