// The vehicles to choose from. Power is roughly double the real thing and grip is generous, because the streets are tight and the races short.
import { G } from './sim.js';

// mass kg, power kW, top km/h, grip (1 = own weight), axles: metres from the centre of mass to the front and rear axle, size: length, width, height in metres
const make = (id, name, about, mass, power, top, grip, axles, size, { gears = 5, rpm = [900, 6500], cylinders = 4, quick = 5, lean = false, road = 0 } = {}) => {
  const [a, b] = axles, [long, wide, tall] = size, r = wide / 2, reach = long / 2 - r, n = Math.max(1, Math.ceil(reach / r / 0.9));
  const speed = top / 3.6;
  return {
    id, name, about, mass, top: speed, grip, a, b, long, wide, tall, gears, rpm, cylinders, quick, lean, road, // road: the narrowest street it uses as traffic
    inertia: 0.8855 * mass * a * b, power: power * 1000,
    drag: (power * 1000 / speed - 0.015 * mass * G) / speed ** 2, // so that it really stops gaining at its top speed
    r, hull: Array.from({ length: n + 1 }, (_, i) => reach * (2 * i / n - 1)), // circles of radius r along the vehicle, for bumping into things
  };
};
export const VEHICLES = [
  make('sports', 'Sports car', 'Fastest, grips like glue', 1480, 420, 340, 2.1, [1.35, 1.3], [4.7, 2, 1.25], { gears: 7, rpm: [1000, 8600], cylinders: 8 }),
  make('hatchback', 'City hatchback', 'Tiny and easy to place', 650, 60, 150, 1.8, [1.13, 1.13], [3.1, 1.5, 1.6], { gears: 4, cylinders: 2 }),
  make('sedan', 'Sedan', 'Light, quick, balanced', 950, 115, 195, 1.9, [1.25, 1.2], [4.1, 1.7, 1.38]),
  make('suv', 'SUV', 'Strong and steady', 1600, 210, 210, 1.85, [1.35, 1.3], [4.48, 1.88, 1.65], { gears: 6 }),
  make('van', 'Minivan', 'Tall, so take corners gently', 850, 65, 145, 1.55, [0.95, 0.94], [3.4, 1.45, 1.75], { quick: 4.5 }),
  make('rickshaw', 'Auto-rickshaw', 'Three wheels, tight turns', 420, 17, 80, 1.4, [1.2, 0.85], [2.85, 1.35, 1.7], { gears: 4, rpm: [1200, 5500], cylinders: 1 }),
  make('scooter', 'Scooter', 'Slips through any gap', 190, 15, 105, 1.6, [0.62, 0.61], [1.8, 0.65, 1.7], { gears: 1, rpm: [1800, 7500], cylinders: 1, lean: true }),
  make('motorcycle', 'Motorcycle', 'Quick and narrow', 210, 24, 140, 1.75, [0.65, 0.61], [2.02, 0.7, 1.7], { rpm: [1300, 9000], cylinders: 1, lean: true }),
  make('minitruck', 'Mini truck', 'Small, tough load carrier', 1150, 60, 125, 1.5, [1.25, 1.14], [3.8, 1.6, 1.85], { cylinders: 2, quick: 4.5 }),
  make('truck', 'Painted lorry', 'Nothing stops it, not even you', 11000, 420, 110, 1.2, [2.6, 2.35], [9.2, 2.5, 3.45], { gears: 8, rpm: [500, 2500], cylinders: 6, quick: 3, road: 7.5 }),
  make('bus', 'Coach', 'Twelve metres of bus', 12500, 480, 125, 1.25, [3.1, 2.87], [12, 2.5, 3.55], { gears: 6, rpm: [500, 2400], cylinders: 6, quick: 3, road: 7.5 }),
];
export const vehicle = id => VEHICLES.find(v => v.id === id) ?? VEHICLES[0];
