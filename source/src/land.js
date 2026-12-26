// ============================================================================
// land.js — Earth's land mask → signed-distance RGBA texture.
// The mask is a 2048×1024 run-length encoded Natural Earth 1:110m raster.
// R converts to a signed coast distance (land positive), G to land elevation
// proxy, B to ocean depth, A to a soft coastline feather. The shader uses this
// to place beaches, shallow shelves, and topographic shading without textures.
// ============================================================================

/** Expand the run-length encoded land mask into one byte per pixel (1 = land). */
function decodeLandMask() {
  const encoded = atob(LANDMAP.rle);
  const mask = new Uint8Array(LANDMAP.w * LANDMAP.h);
  let cursor = 0;
  for (let i = 0; i < encoded.length; i += 2) {
    const runLength = encoded.charCodeAt(i);
    const value = encoded.charCodeAt(i + 1);
    if (value) mask.fill(1, cursor, cursor + runLength);
    cursor += runLength;
  }
  return mask;
}

/**
 * Two-pass 3×3 chamfer distance transform, with longitude wrapping.
 * Returns, for every pixel, the distance to the nearest pixel whose mask
 * equals `targetValue`. The transform runs at boot on two million pixels
 * twice, so the minima are written out instead of calling Math.min.
 */
function computeChamferDistanceField(mask, width, height, targetValue) {
  const distance = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    distance[i] = mask[i] === targetValue ? 0 : 1e9;
  }

  // Forward pass: top-left neighbours.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const previousRow = row - width;
    for (let x = 0; x < width; x++) {
      const west = x > 0 ? x - 1 : width - 1;
      const east = x < width - 1 ? x + 1 : 0;
      let best = distance[row + x];
      let d = distance[row + west] + 1;
      if (d < best) best = d;
      if (y > 0) {
        d = distance[previousRow + x] + 1;
        if (d < best) best = d;
        d = distance[previousRow + west] + SQRT2;
        if (d < best) best = d;
        d = distance[previousRow + east] + SQRT2;
        if (d < best) best = d;
      }
      distance[row + x] = best;
    }
  }

  // Backward pass: bottom-right neighbours.
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    const nextRow = row + width;
    for (let x = width - 1; x >= 0; x--) {
      const west = x > 0 ? x - 1 : width - 1;
      const east = x < width - 1 ? x + 1 : 0;
      let best = distance[row + x];
      let d = distance[row + east] + 1;
      if (d < best) best = d;
      if (y < height - 1) {
        d = distance[nextRow + x] + 1;
        if (d < best) best = d;
        d = distance[nextRow + east] + SQRT2;
        if (d < best) best = d;
        d = distance[nextRow + west] + SQRT2;
        if (d < best) best = d;
      }
      distance[row + x] = best;
    }
  }

  return distance;
}

/**
 * Build the RGBA texture consumed by the Earth shader.
 * Returns { width, height, pixels }. Past the distances where the ramps
 * saturate (28 and 42 pixels, the feather at 20) the bytes are constants, so
 * only the pixels near a coast pay for pow() and exp().
 */
function buildLandTexture() {
  const width = LANDMAP.w;
  const height = LANDMAP.h;
  const mask = decodeLandMask();

  const distanceToLand = computeChamferDistanceField(mask, width, height, 1);
  const distanceToSea = computeChamferDistanceField(mask, width, height, 0);
  const pixels = new Uint8Array(width * height * 4);
  const featherFar = round(255 * exp(-20 / 5));

  for (let i = 0; i < width * height; i++) {
    const isLand = mask[i];
    const offset = i * 4;
    const coast = isLand ? distanceToSea[i] : distanceToLand[i];
    const signedDistance = isLand ? coast - 0.5 : -(coast - 0.5);

    pixels[offset] = clamp(round(127.5 + signedDistance * 42), 0, 255);
    pixels[offset + 1] = !isLand ? 0 : coast >= 28 ? 255 : round(255 * pow(coast / 28, 0.65));
    pixels[offset + 2] = isLand ? 0 : coast >= 42 ? 255 : round(255 * pow(coast / 42, 0.72));
    pixels[offset + 3] = coast >= 20 ? featherFar : round(255 * exp(-coast / 5));
  }

  return { width, height, pixels };
}
