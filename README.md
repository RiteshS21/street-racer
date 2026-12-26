# Street Racer

Open `index.html` in a browser and choose **Use my location**. The game loads the real streets, buildings, parks, water and trees within 900 m from Overture Maps (OpenStreetMap plus Microsoft's and Google's satellite-traced buildings) and races you through them. If Overture is unreachable it asks a free OpenStreetMap server instead.

- Change the game: edit `main.js` (camera, input, sound), `world.js` (scenery), `sim.js` (map, route, physics), `overture.js` (map download) or `template.html` (screens), then `npm install && npm run build`.
- Test: `npm test`. `node test.mjs live` also checks that the map download still works.
- To put it online, upload `index.html` to any https host. Browsers refuse location on plain http.
- Before a public launch, tell support@private.coffee: they run the backup map server and ask to hear about large projects.

Map data © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Car model: Car Concept © Darmstadt Graphics Group GmbH, CC BY 4.0, modified. It is a fictional car; keep the credit.

All sources and licences are in `CREDITS.txt`, which the build copies into `index.html`. Keep it there.
