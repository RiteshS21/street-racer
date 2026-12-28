// The vehicles to choose from. Power is roughly double the real thing and grip is generous, because the streets are tight and the races short.
import { G } from './sim.js';

// mass kg, power kW, top km/h, grip (1 = own weight), axles: metres from the centre of mass to the front and rear axle, size: length, width, height in metres
const make = (id, name, about, mass, power, top, grip, axles, size, { gears = 5, rpm = [900, 6500], cylinders = 4, quick = 5, lean = false, road = 0, down = 0.12 } = {}) => {
  const [a, b] = axles, [long, wide, tall] = size, r = wide / 2, reach = long / 2 - r, n = Math.max(1, Math.ceil(reach / r / 0.9));
  const speed = top / 3.6;
  return {
    id, name, about, mass, top: speed, grip, a, b, long, wide, tall, gears, rpm, cylinders, quick, lean, road, down, // road: the narrowest street it uses as traffic; down: aero downforce N/(m/s)^2
    inertia: 0.8855 * mass * a * b, power: power * 1000,
    drag: (power * 1000 / speed - 0.015 * mass * G) / speed ** 2, // so that it really stops gaining at its top speed
    r, hull: Array.from({ length: n + 1 }, (_, i) => reach * (2 * i / n - 1)), // circles of radius r along the vehicle, for bumping into things
  };
};
export const VEHICLES = [
  make('sports', 'Sports car', 'Fastest, grips like glue', 1480, 420, 340, 2.1, [1.35, 1.3], [4.7, 2, 1.25], { gears: 7, rpm: [1000, 8600], cylinders: 8, down: 0.55 }),
  make('hatchback', 'City hatchback', 'Tiny and easy to place', 650, 60, 150, 1.8, [1.13, 1.13], [3.1, 1.5, 1.6], { gears: 4, cylinders: 2, down: 0.08 }),
  make('sedan', 'Sedan', 'Light, quick, balanced', 950, 115, 195, 1.9, [1.25, 1.2], [4.1, 1.7, 1.38], { down: 0.2 }),
  make('suv', 'SUV', 'Strong and steady', 1600, 210, 210, 1.85, [1.35, 1.3], [4.48, 1.88, 1.65], { gears: 6, down: 0.14 }),
  make('van', 'Minivan', 'Tall, so take corners gently', 850, 65, 145, 1.55, [0.95, 0.94], [3.4, 1.45, 1.75], { quick: 4.5, down: 0.05 }),
  make('rickshaw', 'Auto-rickshaw', 'Three wheels, tight turns', 420, 17, 80, 1.4, [1.2, 0.85], [2.85, 1.35, 1.7], { gears: 4, rpm: [1200, 5500], cylinders: 1, down: 0 }),
  make('scooter', 'Scooter', 'Slips through any gap', 190, 15, 105, 1.6, [0.62, 0.61], [1.8, 0.65, 1.7], { gears: 1, rpm: [1800, 7500], cylinders: 1, lean: true, down: 0.02 }),
  make('motorcycle', 'Motorcycle', 'Quick and narrow', 210, 24, 140, 1.75, [0.65, 0.61], [2.02, 0.7, 1.7], { rpm: [1300, 9000], cylinders: 1, lean: true, down: 0.05 }),
  make('minitruck', 'Mini truck', 'Small, tough load carrier', 1150, 60, 125, 1.5, [1.25, 1.14], [3.8, 1.6, 1.85], { cylinders: 2, quick: 4.5, down: 0.04 }),
  make('truck', 'Painted lorry', 'Nothing stops it, not even you', 11000, 420, 110, 1.2, [2.6, 2.35], [9.2, 2.5, 3.45], { gears: 8, rpm: [500, 2500], cylinders: 6, quick: 3, road: 7.5, down: 0 }),
  make('bus', 'Coach', 'Twelve metres of bus', 12500, 480, 125, 1.25, [3.1, 2.87], [12, 2.5, 3.55], { gears: 6, rpm: [500, 2400], cylinders: 6, quick: 3, road: 7.5, down: 0 }),
];
// Where the head and tail lamps sit on each model: metres to the side (0: a single lamp in the middle), up, and ahead of the centre.
const LAMPS = {
  sports: [[0.62, 0.67, 1.96], [0.52, 0.96, -1.82]],
  hatchback: [[0.52, 0.87, 1.29], [0.67, 0.95, -1.41]],
  sedan: [[0.57, 0.6, 1.89], [0.555, 0.8, -1.92]],
  suv: [[0.63, 0.9, 2], [0.6, 1.08, -2.12]],
  van: [[0.5, 0.94, 1.64], [0.66, 0.94, -1.59]],
  rickshaw: [[0, 0.7, 1.21], [0.55, 0.62, -1.2]],
  scooter: [[0, 1, 0.45], [0, 0.48, -0.84]],
  motorcycle: [[0, 0.93, 0.56], [0, 0.75, -0.89]],
  minitruck: [[0.6, 0.98, 1.78], [0.58, 0.65, -1.87]],
  truck: [[0.99, 1.1, 4.18], [1.12, 1, -4.07]],
  bus: [[0.9, 0.9, 5.73], [1.1, 1.5, -5.76]],
};
for (const v of VEHICLES) v.lamps = LAMPS[v.id];
export const vehicle = id => VEHICLES.find(v => v.id === id) ?? VEHICLES[0];
