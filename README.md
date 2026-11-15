# ScrollMorph

Interactive GPU pixel morphing with Three.js / GLSL, GSAP ScrollTrigger and Lenis.

## Local start

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build
```

Vercel: framework Vite, build `npm run build`, output `dist`.

The heading itself is rasterized at its actual DOM coordinates, including its outlined line and accent dot. Non-overlapping texture tiles preserve that image at both ends. An instanced quad mesh changes the same tiles into pixels, disperses them through 3D ribbons, and assembles the destination heading. No independently sized particle text is overlaid on the DOM heading.

`node --test test/raster.test.js` checks tile partitioning and reversible interpolation. Reduced motion replaces spatial travel with a short fade. Rendering stops when the page is hidden, the story is off screen, or its visual state has not changed.
