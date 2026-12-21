const assert = require('node:assert/strict');
const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareReference } = require('../desktop/reference-image.cjs');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'hanama-reference-')));
// RGBA (222,102,42) in three stripes with alpha 0, 255 and 128.
// Both are 60 pixels wide. The first aspect ratio matches the target canvas.
const fixtures = [
  [40, 'iVBORw0KGgoAAAANSUhEUgAAADwAAAAoCAYAAACiu5n/AAAATElEQVR4nO3PMQEAIAwDsOmZMHSgFCtDwp6eOSIg9U5X2ITdpHRWWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFh48QFD+BUve/plVwAAAABJRU5ErkJggg=='],
  [20, 'iVBORw0KGgoAAAANSUhEUgAAADwAAAAUCAYAAADRA14pAAAAOUlEQVR4nO3PMREAMAgEMPRUWHWgtFaoiT+mDBGQevdU2IR1UjorLCwsLCwsLCwsLCwsLCwsLLwe/mqaCpj5tUc0AAAAAElFTkSuQmCC']
];

function pixel(bitmap, width, x, y) {
  const start = (y * width + x) * 4;
  return Array.from(bitmap.subarray(start, start + 4));
}

try {
  for (const [height, png] of fixtures) {
    const input = 'data:image/png;base64,' + png;
    const reference = nativeImage.createFromDataURL(prepareReference(input, nativeImage));
    assert.deepEqual(reference.getSize(), {width:1536, height:1024});
    const bytes = reference.toBitmap();
    for (let i = 3; i < bytes.length; i += 4) {
      if (bytes[i] !== 255) assert.fail('The outgoing reference must be opaque.');
    }
    assert.deepEqual(pixel(bytes, 1536, 0, 512), [128,128,128,255]);
    if (height === 20) assert.deepEqual(pixel(bytes, 1536, 768, 1), [128,128,128,255]);

    const original = nativeImage.createFromDataURL(input).toBitmap();
    const solid = pixel(original, 60, 30, 0);
    assert.deepEqual(solid, [42,102,222,255]); // BGRA on Windows
    assert.equal(pixel(original, 60, 0, 0)[3], 0);
    assert.equal(pixel(original, 60, 59, 0)[3], 128);
    const foreground = pixel(bytes, 1536, 768, 512);
    const edge = pixel(bytes, 1536, 1535, 512);
    for (let channel = 0; channel < 3; channel++) {
      assert.ok(Math.abs(foreground[channel] - solid[channel]) <= 2, 'opaque foreground changed: ' + foreground);
      const expected = Math.round((solid[channel] * 128 + 128 * 127) / 255);
      assert.ok(Math.abs(edge[channel] - expected) <= 2, 'translucent edge changed: ' + edge);
    }
  }
  console.log('PASS: Electron reference PNG compositing preserves the subject, smooth edges and original transparent assets with and without padding.');
  app.exit(0);
} catch (error) {
  console.error(error);
  app.exit(1);
}
