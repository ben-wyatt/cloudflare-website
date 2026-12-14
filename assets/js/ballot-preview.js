// Draws the picture a chat app shows when a public ballot link is sent: a 2x2 of covers with a
// banner, "<name>'s top albums of <year>". The member's browser draws it (no server can do this
// cheaply) and records.js uploads it to /api/ballot-image.
(() => {
  const SIZE = 1200;
  const BACKGROUND = "#111216";
  const TEXT = "#f3f0e8";
  const MUTED = "#8f95a8";
  const BANNER_TOP = 1032;
  const GRID = 984;
  const GRID_LEFT = (SIZE - GRID) / 2;
  const GRID_TOP = 48;
  const GAP = 8;

  // Where each cover goes: four make a 2x2; fewer make one row, centered; one is big.
  function layout(count) {
    if (count >= 4) {
      const cell = (GRID - GAP) / 2;
      return [0, 1, 2, 3].map((index) => ({
        x: GRID_LEFT + (index % 2) * (cell + GAP),
        y: GRID_TOP + Math.floor(index / 2) * (cell + GAP),
        size: cell,
      }));
    }
    if (count <= 0) return [];
    const cell = (GRID - GAP * (count - 1)) / count;
    const size = count === 1 ? GRID : cell;
    return Array.from({ length: count }, (_, index) => ({
      x: GRID_LEFT + index * (cell + GAP),
      y: GRID_TOP + (GRID - size) / 2,
      size,
    }));
  }

  function shuffled(list) {
    const copy = [...list];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const other = Math.floor(Math.random() * (index + 1));
      [copy[index], copy[other]] = [copy[other], copy[index]];
    }
    return copy;
  }

  // Spotify's image host allows this (Access-Control-Allow-Origin: *); a cover that will not
  // load is skipped.
  function loadCover(url) {
    return new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = url;
    });
  }

  function drawCover(context, image, { x, y, size }) {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side,
      x, y, size, size,
    );
  }

  function drawBanner(context, username, season) {
    const text = `${username}’s top albums of ${season}`;
    let pixels = 64;
    context.font = `700 ${pixels}px Inconsolata, ui-monospace, monospace`;
    while (pixels > 28 && context.measureText(text).width > GRID) {
      pixels -= 2;
      context.font = `700 ${pixels}px Inconsolata, ui-monospace, monospace`;
    }
    context.textBaseline = "alphabetic";
    context.fillStyle = TEXT;
    context.fillText(text, GRID_LEFT, BANNER_TOP + 88);
    context.font = "400 26px Inconsolata, ui-monospace, monospace";
    context.fillStyle = MUTED;
    context.letterSpacing = "6px";
    context.fillText("RECORD CLUB", GRID_LEFT, BANNER_TOP + 134);
    context.letterSpacing = "0px";
  }

  // { username, season, covers: [image URLs] } -> a JPEG Blob, or null when no cover loads.
  async function render({ username, season, covers }) {
    const chosen = shuffled([...new Set(covers.filter(Boolean))]).slice(0, 8);
    const images = (await Promise.all(chosen.map(loadCover))).filter(Boolean).slice(0, 4);
    if (!images.length) return null;
    // The banner is written in the site's own font, so wait for it.
    try { await document.fonts.load("700 64px Inconsolata", "’"); } catch { /* the fallback font works */ }

    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const context = canvas.getContext("2d");
    context.fillStyle = BACKGROUND;
    context.fillRect(0, 0, SIZE, SIZE);
    layout(images.length).forEach((place, index) => drawCover(context, images[index], place));
    drawBanner(context, username, season);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  }

  window.BallotPreview = { render, layout };
})();
