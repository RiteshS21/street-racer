// Bundles everything into one file, index.html, that needs no server-side parts.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
const bundle = async (file, more) => (await build({ entryPoints: [file], bundle: true, minify: true, write: false, format: 'esm', target: 'es2022', loader: { '.glb': 'binary', '.mp3': 'binary', '.webp': 'dataurl' }, ...more })).outputFiles[0].text;
const js = (await bundle('main.js', { define: { WORKER_CODE: JSON.stringify(await bundle('worker.js', { format: 'iife' })) } })).replaceAll('</script', '<\\/script');
// The physics engine for loose things comes in its own file, which the game loads after the start.
const rapier = await build({ stdin: { contents: "export * from '@dimforge/rapier3d-compat'", resolveDir: '.' }, bundle: true, minify: true, write: false, format: 'iife', globalName: 'RAPIER' });
writeFileSync('rapier.js', `/*! Rapier (rapier3d-compat), https://rapier.rs, by Dimforge. Unmodified, bundled.\n${readFileSync('node_modules/@dimforge/rapier3d-compat/LICENSE', 'utf8')}*/\n${rapier.outputFiles[0].text}`);
writeFileSync('index.html', readFileSync('template.html', 'utf8').replace('<html', () => `<!--\n${readFileSync('CREDITS.txt', 'utf8').replaceAll('--', '- -')}-->\n<html`).replace('/*GAME*/', () => js));
