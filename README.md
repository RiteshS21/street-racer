# Street Racer

**Play it: https://riteshs21.github.io/street-racer/**

Open `index.html` in a browser and choose **Use my location**. The game loads the real streets, buildings, parks, water and trees around you from Overture Maps (OpenStreetMap plus Microsoft's and Google's satellite-traced buildings) and races you through them, in one of eleven vehicles common in India, from an auto-rickshaw to a painted lorry. Your rivals drive the same type. The map keeps loading ahead of the car, so you can leave the route, or choose **Keep driving** after the finish. If Overture is unreachable at the start, a free OpenStreetMap server supplies the start area only; beyond about 1 km the map then ends until Overture answers again.

**Traffic.** Simulated vehicles share the streets, on the side people drive on there. How many there are depends on the time of day. With a free TomTom key, entered on the start screen, they follow the live speed of each street. Do not build a key into the page: it is public, so anyone could use it up.

- Change the game: edit `main.js` (camera, input, sound), `world.js` (scenery), `sim.js` (map, route, physics), `vehicles.js` (weight, power, grip, size), `models.js` (how vehicles look), `traffic.js` (traffic and live speeds), `overture.js` (map download), `stream.js` and `worker.js` (loading the map as you drive), `land.js` (hills) or `template.html` (screens), then `npm install && npm run build`.
- Test: `npm test`. `node test.mjs live` also checks that the map download still works. `npm run test:browser` opens the built game in Chromium (once: `npx playwright install chromium`) and needs the internet.
- To put it online, upload `index.html` to any https host. Browsers refuse location on plain http.
- Before a public launch, tell support@private.coffee: they run the backup map server and ask to hear about large projects.

Map data © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Land heights: Mapzen Terrain Tiles. Sports car: Car Concept © Darmstadt Graphics Group GmbH, CC BY 4.0, modified. It is a fictional car; keep the credit. The other vehicles have other makers, listed in `CREDITS.txt`; keep those credits too.

All sources and licences are in `CREDITS.txt`, which the build copies into `index.html`. Keep it there.
