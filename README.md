# Street Racer

A racing game in your browser, on the real streets around you.

**[Play it now](https://riteshs21.github.io/street-racer/)** (https://riteshs21.github.io/street-racer/)

## How to play

1. Choose a mode and a vehicle.
   - **Race:** pick the start and the finish on a map, then beat three rivals. They drive the same type of vehicle as you, with the same engine and tyres; they brake for corners, overtake, and make small mistakes. A rival far ahead of you eases off, the slowest one most. The side streets are closed, so nobody can leave the course. The game remembers your best run on each course, for each vehicle, weather, traffic and driving style: next time you see on the way how far ahead or behind you are, and a green dot on the map drives your best run. **Same race as last time** brings back the last course. When you finish, you can **Continue roaming** right from the finish line.
   - **Free roam:** no rivals and no finish. Go wherever you like; the map keeps loading ahead of you. Break a traffic law and the police come. The game remembers your longest escape.
2. Click **Use my location** and allow location access, click **Drive in Monaco**, or type any city, address, or `lat, lon` coordinates and click **Drive there**.

Streets that have a name on the map have signs with it.

| Action | Keyboard |
|---|---|
| Drive and steer | Arrow keys or WASD |
| Handbrake | Space |
| Horn: vehicles in front make way | H, or the Horn button |
| Headlights on or off | L, or the Lights button |
| Get back on the street | R |
| Start the race over | Backspace |
| View: behind the vehicle, further away, or from the driver's seat | C, or the View button |
| Mute | M |

On a phone, use the buttons on the screen. Slide your thumb between Left and Right to steer more or less, and from Gas to Brake without lifting it.

A gamepad works too, if the browser knows its buttons: left stick to steer, right trigger for gas, left trigger to brake, A for the handbrake, B for the horn, Y for the view, up on the cross for the lights, Back to get back on the street, Start to race again.

## Vehicles

| <img src="assets/vehicles/sports.webp" width="150" alt=""><br>**Sports car**<br>340 km/h | <img src="assets/vehicles/hatchback.webp" width="150" alt=""><br>**City hatchback**<br>150 km/h | <img src="assets/vehicles/sedan.webp" width="150" alt=""><br>**Sedan**<br>195 km/h | <img src="assets/vehicles/suv.webp" width="150" alt=""><br>**SUV**<br>210 km/h |
|:---:|:---:|:---:|:---:|
| <img src="assets/vehicles/van.webp" width="150" alt=""><br>**Minivan**<br>145 km/h | <img src="assets/vehicles/rickshaw.webp" width="150" alt=""><br>**Auto-rickshaw**<br>80 km/h | <img src="assets/vehicles/scooter.webp" width="150" alt=""><br>**Scooter**<br>105 km/h | <img src="assets/vehicles/motorcycle.webp" width="150" alt=""><br>**Motorcycle**<br>140 km/h |
| <img src="assets/vehicles/minitruck.webp" width="150" alt=""><br>**Mini truck**<br>125 km/h | <img src="assets/vehicles/truck.webp" width="150" alt=""><br>**Painted lorry**<br>110 km/h | <img src="assets/vehicles/bus.webp" width="150" alt=""><br>**Coach**<br>125 km/h |  |

## Weather, time of day, traffic, driving style and police

- **Weather:** sunny, cloudy, rain, fog, snow or sunny after snow. Rain, fog and snow have less grip, for the rivals too, and traffic slows down.
- **Time of day:** as it is now, sunrise, day, noon, evening, night or midnight. "As it is now" puts the sun where it really stands at your place and time. Headlights come on by themselves in the dark and in bad weather.
- **Crashes:** a hard hit throws sparks and dust and shakes the camera. The shaking stays off if your system asks for less motion; the camera then doesn't turn further into bends or widen its view with speed either.
- **Motion blur:** a box in the menu. It starts switched off if your system asks for less motion.
- **Traffic:** as it is now, empty streets, light, rush hour or traffic jam. Only "as it is now" uses the time of day or live speeds.
- **Driving style:** calm (gentle; keeps to the speed limit in free roam), normal, sporty (stronger, sharper) or drift (the tail slides out on the gas).
- **Police, in free roam only:** they come after you for speeding by more than 10 km/h, driving into a vehicle, staying on the wrong side, going the wrong way in a one-way street, or snatching a vehicle (`F`). A message warns you first, and behind a sign with a lower limit you have time to brake. The stars show how serious it is: one car follows you, a second cuts you off through the side streets, a third helps to box you in. A long chase or more offences add a star. Take side streets until they can't see you, and stay hidden for 8 to 12 seconds to get away; on the map their dots turn pale while they search. Stand still next to them and you are caught. The game doesn't know red lights. Speed limits come from the map; where it has none, the game uses a usual limit for that kind of street.
- **On foot & snatching vehicles (free roam):** press **F** (or tap the on-screen button) to jump out of your vehicle (even while rolling), walk with **WASD / Arrow keys** (hold **Shift** to sprint, or **HB** on touch), and walk up to any parked car, passing traffic vehicle, or police SUV to press **F** and snatch it with a yank, driver-ejection, and vault-in animation. Your previous vehicles stay parked on the street so you can re-enter them any time.

## Traffic

The vehicles in traffic are simulated and keep to the local side of the road. They indicate before they turn, give way at crossings, drive round you when you stand in their way, and pull over when you hoot behind them. The time of day sets how busy the streets are.

To use live road speeds, enter your own free [TomTom key](https://developer.tomtom.com/user/register) on the start screen. It stays in your browser. Never build a key into the page: the page is public, so anyone could copy it and use up your limit.

## Work on the game

You need [Node.js](https://nodejs.org/).

```bash
npm install
npm run build
```

The build writes two files: `index.html`, the whole game, and `rapier.js`, the physics engine for cones, bins and signs, which loads after the start. Without `rapier.js` the game still runs, but those things don't move. Change the source files below, not these two.

| File | What it does |
|---|---|
| `main.js` | Race, camera, controls |
| `template.html` | Start screen and displays |
| `vehicles.js`, `models.js`, `pictures.js` | How the vehicles drive and look |
| `traffic.js` | Traffic and live speeds |
| `best.js` | Best runs, kept in your browser; places only as hashes |
| `audio.js`, `effects.js` | Sound; lamps, tyre marks, smoke, dust, shadows |
| `nature.js` | clouds, waves, puddles, grass, invented mountains |
| `cinema.js` | reflections, mist, light rays, glow, lens |
| `sim.js` | Route, driving physics, collisions |
| `knock.js` | Cones, bins and signs you can knock over (Rapier) |
| `conditions.js`, `police.js` | Weather, time of day and where the sun stands, traffic choices, driving styles; offences and the chase |
| `world.js`, `land.js` | Streets, buildings, trees, hills |
| `overture.js`, `stream.js`, `worker.js` | Map download and loading while you drive |

### Tests

| Command | What it checks |
|---|---|
| `npm test` | Driving, traffic and map code |
| `node test.mjs live` | The map download (needs internet) |
| `npm run test:browser` | The built game in Chromium (needs internet; first run `npx playwright install chromium`) |

### Publish

GitHub Pages serves `index.html` and `rapier.js` from the `main` branch, so pushing a new build updates the live game. Any other host works too, but it must use https, or browsers refuse to share the location.

Before a big public launch, tell support@private.coffee. They run the backup map server and ask to hear about large projects.

## Map data

Streets, buildings and trees come from [Overture Maps](https://overturemaps.org/), and land heights from Mapzen. If Overture is unreachable at the start, a free OpenStreetMap server supplies the start area only, about 1 km around you. Where no buildings are mapped, the game invents some.

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and [Overture Maps Foundation](https://docs.overturemaps.org/attribution/), ODbL
- Sports car: Car Concept © Darmstadt Graphics Group GmbH, CC BY 4.0, modified
- The other vehicles, riders, textures and libraries: see [CREDITS.txt](CREDITS.txt)

The licences require these credits. Keep `CREDITS.txt`; the build copies it into `index.html`.
