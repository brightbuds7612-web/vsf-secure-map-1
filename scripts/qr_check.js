// Renders QR matrices to PGM images so a real decoder (OpenCV) can verify them.
const { encode } = require("../public/qr.js");
const fs = require("fs"), path = require("path");
const out = process.argv[2];
const texts = [
  "otpauth://totp/Vishwas%20Sandalwood%20Farms:ravi.kumar10?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Vishwas%20Sandalwood%20Farms&algorithm=SHA1&digits=6&period=30",
  "otpauth://totp/Vishwas%20Sandalwood%20Farms:siddharth?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&issuer=Vishwas%20Sandalwood%20Farms&algorithm=SHA1&digits=6&period=30",
  "HELLO", "https://example.com/a-short-link",
];
texts.forEach((t, i) => {
  const M = encode(t), n = M.length, sc = 8, m = 4, s = (n + m * 2) * sc;
  let px = Buffer.alloc(s * s, 255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (M[y][x]) for (let dy = 0; dy < sc; dy++) for (let dx = 0; dx < sc; dx++) px[((y + m) * sc + dy) * s + (x + m) * sc + dx] = 0;
  fs.writeFileSync(path.join(out, `qr${i}.pgm`), Buffer.concat([Buffer.from(`P5\n${s} ${s}\n255\n`), px]));
  fs.writeFileSync(path.join(out, `qr${i}.txt`), t);
});
console.log("written", texts.length);
