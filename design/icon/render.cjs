// Renders the OrderHippo icon (orderhippo-mark.svg) into the PNGs each app serves.
// Run from the repo root: node design/icon/render.cjs
const fs = require("fs");
const path = require("path");
const sharp = require(process.env.SHARP_PATH || "sharp"); // sharp sits in the pnpm store (via baileys); pass SHARP_PATH if not hoisted

const src = fs.readFileSync(path.join(__dirname, "orderhippo-mark.svg"), "utf8");
// Maskable: full-bleed square, glyph shrunk into the 80% safe circle.
const maskable = src
  .replace(/rx="114"/g, 'rx="0"')
  .replace('<g id="glyph">', '<g id="glyph" transform="translate(256 256) scale(0.78) translate(-256 -256)">');
// Apple adds its own rounded corners: square tile, normal glyph.
const apple = src.replace(/rx="114"/g, 'rx="0"');

const out = [
  ["apps/web/public", [["icon-192.png", src, 192], ["icon-512.png", src, 512], ["icon-maskable-512.png", maskable, 512], ["apple-touch-icon.png", apple, 180], ["favicon.svg", null]]],
  ["apps/shop/public", [["icon-192.png", src, 192], ["icon-512.png", src, 512], ["icon-maskable-512.png", maskable, 512], ["apple-touch-icon.png", apple, 180], ["favicon.svg", null]]],
  ["apps/admin/public", [["icon-192.png", src, 192], ["favicon.svg", null]]],
];

(async () => {
  for (const [dir, files] of out) {
    for (const [name, svg, size] of files) {
      const dest = path.join(dir, name);
      if (!svg) fs.writeFileSync(dest, src);
      else await sharp(Buffer.from(svg), { density: 72 * (size / 512) * 4 }).resize(size, size).png().toFile(dest);
      console.log(dest);
    }
  }
})();
