// Regenerate the static files for /bikerace2/ from the original assets. See README.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { pack } = require('gltfpack');
const decoder = require.resolve('meshoptimizer/decoder');
const dest = path.resolve(__dirname, '../bikerace2');
process.chdir(path.join(__dirname, '..'));

// These Blender GLBs contain one BIN chunk with embedded JPEGs. Replace them
// in their existing slots so geometry offsets are stable until gltfpack repacks.
async function compactImages(glb, size) {
  const start = 20 + glb.readUInt32LE(12);
  const doc = JSON.parse(glb.subarray(20, start));
  if (!doc.images) return glb;
  for (const image of doc.images) {
    if (image.mimeType !== 'image/jpeg') continue;
    const view = doc.bufferViews[image.bufferView];
    const from = start + 8 + (view.byteOffset || 0);
    const data = glb.subarray(from, from + view.byteLength);
    const jpeg = await sharp(data).resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 76, mozjpeg: true }).toBuffer();
    if (jpeg.length >= data.length) continue;
    jpeg.copy(data);
    view.byteLength = jpeg.length;
  }
  const json = Buffer.from(JSON.stringify(doc));
  const padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
  const result = Buffer.concat([glb.subarray(0, 20), json, padding, glb.subarray(start)]);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(json.length + padding.length, 12);
  return result;
}

async function main() {
  fs.mkdirSync(path.join(dest, 'assets/models/props'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'assets/tex'), { recursive: true });
  fs.copyFileSync(decoder, path.join(dest, 'meshopt_decoder.js'));
  fs.copyFileSync(path.join(path.dirname(decoder), 'LICENSE.md'), path.join(dest, 'meshopt-LICENSE.md'));
  for (const file of fs.readdirSync('assets/models', { recursive: true }).filter(f => f.endsWith('.glb'))) {
    const hero = /^(bike|rider)/.test(file);
    const input = await compactImages(fs.readFileSync(path.join('assets/models', file)), hero ? 512 : 256);
    // Preserve rig pivots, names and vertex colours used by vehicles.js and props.js.
    await pack(['-i', 'in.glb', '-o', 'out.glb', '-kn', '-km', '-kv', '-vpf', '-vtf', '-cc',
      '-si', hero ? '0.6' : '0.28', '-sp'], {
      read: () => input,
      write: (_, bytes) => fs.writeFileSync(path.join(dest, 'assets/models', file), bytes)
    });
  }
  for (const file of fs.readdirSync('assets/tex')) {
    const source = sharp(path.join('assets/tex', file));
    const output = path.join(dest, 'assets/tex', file);
    if (file === 'conifer_atlas.png') {
      await source.resize(640).png({ palette: true, colours: 128 }).toFile(output);
    } else if (file.endsWith('_1k.jpg')) {
      const road = file.startsWith('asphalt_');
      await source.resize(road ? 768 : 512).jpeg({ quality: road ? 78 : 66, mozjpeg: true }).toFile(output);
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
