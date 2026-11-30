// Render assets/icon.svg into the PNG/ICO files the app and installer use.
// Run with Electron (it has a real renderer for SVG): npx electron scripts/render-icons.js
// Output: assets/icon.png (512), assets/logo-64.png, src/renderer/logo.png (128),
//         assets/tray.png (32), assets/icon.ico (16–256, PNG-compressed entries).
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'assets', 'icon.svg'), 'utf8');

async function render(win, size) {
  const html = '<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,' +
    Buffer.from(svg).toString('base64') + '" width="' + size + '" height="' + size + '"></body></html>';
  win.setContentSize(size, size);
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
  await new Promise(r => setTimeout(r, 150));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  return img.resize({ width: size, height: size, quality: 'best' }).toPNG();
}

// ICO with PNG entries (supported since Windows Vista).
function ico(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o); dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2); dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map(p => p.data)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  const out = (rel, buf) => { fs.writeFileSync(path.join(root, rel), buf); console.log(rel, buf.length); };
  out('assets/icon.png', await render(win, 512));
  out('assets/logo-64.png', await render(win, 64));
  out('src/renderer/logo.png', await render(win, 128));
  out('assets/tray.png', await render(win, 32));
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = [];
  for (const size of sizes) entries.push({ size, data: await render(win, size) });
  out('assets/icon.ico', ico(entries));
  app.quit();
});
