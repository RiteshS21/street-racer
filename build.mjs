// Bundles everything into one file, index.html, that needs no server-side parts.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
const bundle = async (file, more) => (await build({ entryPoints: [file], bundle: true, minify: true, write: false, format: 'esm', target: 'es2022', loader: { '.glb': 'binary', '.webp': 'dataurl' }, ...more })).outputFiles[0].text;
const js = (await bundle('main.js', { define: { WORKER_CODE: JSON.stringify(await bundle('worker.js', { format: 'iife' })) } })).replaceAll('</script', '<\\/script');
writeFileSync('index.html', readFileSync('template.html', 'utf8').replace('<html', () => `<!--\n${readFileSync('CREDITS.txt', 'utf8').replaceAll('--', '- -')}-->\n<html`).replace('/*GAME*/', () => js));
