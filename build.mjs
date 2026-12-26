// Bundles everything into one file, index.html, that needs no server-side parts.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
const { outputFiles } = await build({ entryPoints: ['main.js'], bundle: true, minify: true, write: false, format: 'esm', target: 'es2022', loader: { '.glb': 'binary', '.webp': 'dataurl' } });
const js = outputFiles[0].text.replaceAll('</script', '<\\/script');
writeFileSync('index.html', readFileSync('template.html', 'utf8').replace('<html', () => `<!--\n${readFileSync('CREDITS.txt', 'utf8').replaceAll('--', '- -')}-->\n<html`).replace('/*GAME*/', () => js));
