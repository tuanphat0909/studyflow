// Renders assets/icon.svg into every icon the app and installer need.
// Run after editing the SVG:  npm run icons
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const svg = await readFile(path.join(assets, 'icon.svg'));

const render = size => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer();

await writeFile(path.join(assets, 'icon.png'), await render(512));
await writeFile(path.join(assets, 'tray.png'), await render(32));
await writeFile(path.join(assets, 'logo-64.png'), await render(64));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoPngs = await Promise.all(icoSizes.map(render));
await writeFile(path.join(assets, 'icon.ico'), await pngToIco(icoPngs));

console.log('Icons written to', assets);
