// Rasterize the actual laid-out heading. No independent font size or text layout.
export function rasterHeading(element, stage, density = 2) {
  const bounds = stage.getBoundingClientRect()
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(bounds.width * density)
  canvas.height = Math.ceil(bounds.height * density)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.scale(density, density)
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    const node = walker.currentNode
    const style = getComputedStyle(node.parentElement)
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    ctx.textBaseline = 'alphabetic'
    ctx.fontKerning = 'none'
    ctx.fillStyle = style.color
    ctx.strokeStyle = style.webkitTextStrokeColor
    ctx.lineWidth = parseFloat(style.webkitTextStrokeWidth) || 0
    const metrics = ctx.measureText('Hg')
    const descent = metrics.fontBoundingBoxDescent ?? parseFloat(style.fontSize) * .22
    for (let i = 0; i < node.length; i++) {
      const char = node.textContent[i]
      if (/\s/.test(char)) continue
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const rect = range.getBoundingClientRect()
      const x = rect.left - bounds.left
      const y = rect.bottom - bounds.top - descent
      if (ctx.lineWidth > 0) ctx.strokeText(char, x, y)
      ctx.fillText(char, x, y)
    }
  }
  range.detach()
  return canvas
}

export function tilesFromRaster(canvas, density, tileSize) {
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  const { data } = ctx.getImageData(0, 0, width, height)
  const step = Math.round(tileSize * density)
  const tiles = []
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const w = Math.min(step, width - x), h = Math.min(step, height - y)
      let alpha = 0
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) alpha += data[((y + dy) * width + x + dx) * 4 + 3]
      }
      if (alpha === 0) continue
      tiles.push({ x: x / density, y: y / density, w: w / density, h: h / density, coverage: alpha / (w * h * 255) })
    }
  }
  return tiles
}

// Split existing tiles instead of randomly duplicating samples. Their union is unchanged.
export function equalizeTiles(input, count) {
  if (!input.length) throw new Error('Heading raster is empty')
  const tiles = input.map(tile => ({ ...tile }))
  let head = 0
  while (tiles.length - head < count) {
    const tile = tiles[head++]
    if (tile.w >= tile.h) {
      tiles.push({ ...tile, w: tile.w / 2 }, { ...tile, x: tile.x + tile.w / 2, w: tile.w / 2 })
    } else {
      tiles.push({ ...tile, h: tile.h / 2 }, { ...tile, y: tile.y + tile.h / 2, h: tile.h / 2 })
    }
  }
  return tiles.slice(head)
}

export function smoothstep(a, b, value) {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
