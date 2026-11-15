
import * as THREE from 'three'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'

gsap.registerPlugin(ScrollTrigger)

const stage = document.querySelector('.sticky-stage')
const mount = document.querySelector('#webgl')
const intro = document.querySelector('.intro-copy')
const outro = document.querySelector('.outro-copy')
const progressEl = document.querySelector('#progress-value')
const progressBar = document.querySelector('#progress-bar')
const caption = document.querySelector('#stage-caption')
const phaseNumber = document.querySelector('.stage-number')
const scrollCue = document.querySelector('.scroll-cue')
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

function smoothstep(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function rng(seed) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 4294967296
  }
}

function sampleText(lines, mobile, seed) {
  const width = Math.max(320, Math.round(800 * window.innerWidth / window.innerHeight))
  const height = 800
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const lineHeight = mobile ? 105 : 146
  const baseSize = mobile ? 140 : 210
  const yStart = height / 2 - (lines.length - 1) * lineHeight / 2

  lines.forEach((line, index) => {
    let size = baseSize
    ctx.font = `900 ${size}px Manrope, Arial, sans-serif`
    while (ctx.measureText(line).width > width * .84 && size > 25) {
      size -= 3
      ctx.font = `900 ${size}px Manrope, Arial, sans-serif`
    }
    ctx.fillText(line, width / 2, yStart + index * lineHeight)
  })

  const data = ctx.getImageData(0, 0, width, height).data
  const points = []
  const random = rng(seed)
  const step = mobile ? 3 : 4
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const alpha = data[(y * width + x) * 4 + 3]
      if (alpha > 130 && random() > .13) {
        points.push([
          (x / height) * 10.2 - (width / height) * 5.1,
          (0.5 - y / height) * 10.2,
          (random() - .5) * .06,
        ])
      }
    }
  }
  if (!points.length) points.push([0, 0, 0])
  return points
}

const vertexShader = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uViewportHeight;
  uniform float uMouseStrength;
  uniform float uVisibility;
  uniform vec2 uMouse;

  attribute vec3 aFrom;
  attribute vec3 aCloud;
  attribute vec3 aTo;
  attribute vec3 aColor;
  attribute float aSeed;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  float ease(float a, float b, float v) {
    float t = clamp((v - a) / (b - a), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  void main() {
    float p = uProgress;
    float dissolve = ease(0.24, 0.53, p);
    float assemble = ease(0.55, 0.89, p);
    float pixelPhase = ease(0.045, 0.18, p) * (1.0 - ease(0.67, 0.96, p));

    vec3 pos = mix(aFrom, aCloud, dissolve);
    pos = mix(pos, aTo, assemble);
    float blockUnit = mix(0.038, 0.24, pixelPhase);
    pos.xy = mix(pos.xy, (floor(pos.xy / blockUnit) + 0.5) * blockUnit, pixelPhase * (1.0 - dissolve));

    float activity = sin(p * 3.14159265);
    float sway = sin(uTime * 0.62 + aSeed * 9.7 + pos.x * .56);
    pos.x += activity * sway * .055;
    pos.y += activity * cos(uTime * .55 + pos.x * 1.4 + aSeed * 7.0) * .075;

    float burst = sin(dissolve * 3.14159265) + sin(assemble * 3.14159265);
    pos.z += burst * sin(aSeed * 17.0 + uTime * .8) * .55;

    vec2 delta = pos.xy - uMouse;
    float distanceToMouse = length(delta);
    pos.xy += normalize(delta + vec2(0.0001))
      * (1.0 - smoothstep(0.0, 2.4, distanceToMouse))
      * uMouseStrength * activity * 0.7;

    vec3 paper = vec3(0.95, 0.96, 0.91);
    float colorMix = ease(0.05, 0.38, p) * (1.0 - ease(0.60, 0.96, p));
    vColor = mix(paper, aColor, colorMix);
    vAlpha = (0.85 + 0.15 * aSeed) * uVisibility;
    vSeed = aSeed;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float physicalBlock = blockUnit * uViewportHeight / 10.2;
    float squareSize = mix(3.3 + aSeed * 1.3, physicalBlock * 1.02, pixelPhase);
    squareSize = mix(squareSize, 2.1 + 1.8 * aSeed, dissolve * (1.0 - assemble));
    gl_PointSize = min(34.0, squareSize * uPixelRatio);
  }
`

const fragmentShader = /* glsl */ `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    if (max(abs(gl_PointCoord.x - .5), abs(gl_PointCoord.y - .5)) > .492) discard;
    gl_FragColor = vec4(vColor, vAlpha);
  }
`

let renderer, scene, camera, geometry, material, particleCloud
let currentProgress = 0
let tickerCallback
let lenis
let scrollTween

function setupWebGL() {
  renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.setClearColor(0x07090c, 0)
  mount.appendChild(renderer.domElement)
  scene = new THREE.Scene()
  camera = new THREE.OrthographicCamera(-8, 8, 5.1, -5.1, 0.1, 100)
  camera.position.z = 20
  geometry = new THREE.BufferGeometry()
  material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uProgress: { value: 0 },
      uVisibility: { value: 1 },
      uTime: { value: 0 },
      uPixelRatio: { value: renderer.getPixelRatio() },
      uViewportHeight: { value: Math.max(stage.clientHeight, 500) },
      uMouse: { value: new THREE.Vector2(0, 0) },
      uMouseStrength: { value: 0 },
    },
  })
  particleCloud = new THREE.Points(geometry, material)
  particleCloud.frustumCulled = false
  scene.add(particleCloud)
  rebuildGeometry()
  onResize()
  document.fonts.ready.then(() => { rebuildGeometry(); ScrollTrigger.refresh() })
}

function rebuildGeometry() {
  const mobile = window.innerWidth < 700
  const count = mobile ? 14000 : 28000
  const fromLines = mobile ? ['IDEAS', 'CHANGE', 'SHAPE'] : ['IDEAS', 'CHANGE SHAPE']
  const toLines = mobile ? ['DESIGN', 'IN', 'MOTION'] : ['DESIGN', 'IN MOTION']
  const fromShape = sampleText(fromLines, mobile, 17)
  const toShape = sampleText(toLines, mobile, 29)
  const random = rng(0x3a58182)
  const from = new Float32Array(count * 3)
  const cloud = new Float32Array(count * 3)
  const to = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const seeds = new Float32Array(count)
  const pal = [
    new THREE.Color('#e477c3'),
    new THREE.Color('#8a8ffe'),
    new THREE.Color('#fce39f'),
    new THREE.Color('#90dccc'),
    new THREE.Color('#f29e76'),
  ]

  const aspect = window.innerWidth / window.innerHeight
  for (let i = 0; i < count; i++) {
    const p = fromShape[Math.floor(random() * fromShape.length)]
    const q = toShape[Math.floor(random() * toShape.length)]
    const index = i * 3
    from[index] = p[0] + (random() - .5) * .018
    from[index + 1] = p[1] + (random() - .5) * .018
    from[index + 2] = p[2]
    to[index] = q[0] + (random() - .5) * .018
    to[index + 1] = q[1] + (random() - .5) * .018
    to[index + 2] = q[2]

    // Wide, ribbon-like clouds modeled after the supplied video.
    const band = Math.floor(random() * 5)
    const x = (random() - .5) * Math.min(17.0, 10.2 * aspect * .94)
    const center = Math.sin(x * .66 + band * 1.4) * .85 + Math.cos(x * .32 + band * 1.7) * .55
    cloud[index] = x + (random() - .5) * .75
    cloud[index + 1] = (band - 2) * .57 + center + (random() + random() + random() - 1.5) * 1.48
    cloud[index + 2] = (random() - .5) * 4.5
    const color = pal[band].clone().lerp(pal[(band + 1) % pal.length], random() * .55)
    colors[index] = color.r
    colors[index + 1] = color.g
    colors[index + 2] = color.b
    seeds[i] = random()
  }

  const position = new Float32Array(count * 3)
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('aFrom', new THREE.BufferAttribute(from, 3))
  geometry.setAttribute('aCloud', new THREE.BufferAttribute(cloud, 3))
  geometry.setAttribute('aTo', new THREE.BufferAttribute(to, 3))
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
  geometry.setDrawRange(0, count)
}

function onResize() {
  if (!renderer) return
  const width = stage.clientWidth
  const height = stage.clientHeight
  renderer.setSize(width, height, false)
  const aspect = width / height
  camera.left = -5.1 * aspect
  camera.right = 5.1 * aspect
  camera.top = 5.1
  camera.bottom = -5.1
  camera.updateProjectionMatrix()
  material.uniforms.uPixelRatio.value = renderer.getPixelRatio()
  material.uniforms.uViewportHeight.value = height
}

function updateUI(p) {
  currentProgress = p
  if (material) {
    material.uniforms.uProgress.value = p
    material.uniforms.uVisibility.value = 1.0
  }
  progressEl.textContent = String(Math.round(p * 100)).padStart(3, '0') + '%'
  progressBar.style.width = `${p * 100}%`
  const introOpacity = 1 - smoothstep(.04, .23, p)
  const outroOpacity = smoothstep(.79, .97, p)
  intro.style.opacity = String(introOpacity)
  intro.style.visibility = introOpacity < .01 ? 'hidden' : 'visible'
  intro.style.transform = `translateY(calc(-46% - ${(1-introOpacity)*18}px))`
  outro.style.opacity = String(outroOpacity)
  outro.style.visibility = outroOpacity < .01 ? 'hidden' : 'visible'
  outro.style.transform = `translateY(calc(-46% + ${(1-outroOpacity)*18}px))`
  scrollCue.style.opacity = String(1 - smoothstep(.01, .19, p))
  let phase = '01', label = 'THE ORIGINAL FORM'
  if (p >= .05 && p < .24) { phase = '02'; label = 'VISIBLE PIXELATION' }
  if (p >= .24 && p < .76) { phase = '02'; label = 'PIXEL DISPERSION' }
  if (p >= .76) { phase = '03'; label = 'NEW FORM ASSEMBLING' }
  caption.querySelector('.caption-number').textContent = phase
  caption.querySelector('.caption-text').textContent = label
  phaseNumber.innerHTML = `${phase} <span>/003</span>`
}

const canWebGL = (() => {
  try {
    const c = document.createElement('canvas')
    return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')))
  } catch { return false }
})()

if (canWebGL) {
  try { setupWebGL() }
  catch (err) { console.error('WebGL initialization error', err); document.querySelector('#fallback-notice').hidden = false }
} else {
  document.querySelector('#fallback-notice').hidden = false
}

if (!reduceMotion) {
  lenis = new Lenis({ duration: 1.12, smoothWheel: true, syncTouch: false, autoRaf: false })
  lenis.on('scroll', ScrollTrigger.update)
}

const animated = { progress: 0 }
scrollTween = gsap.to(animated, {
  progress: 1,
  ease: 'none',
  onUpdate: () => updateUI(animated.progress),
  scrollTrigger: {
    trigger: '.scroll-story',
    start: 'top top',
    end: 'bottom bottom',
    scrub: reduceMotion ? true : .45,
    invalidateOnRefresh: true,
  },
})

// Single clock: Lenis, GSAP ScrollTrigger and WebGL rendering.
tickerCallback = (time) => {
  if (lenis) lenis.raf(time * 1000)
  if (renderer) {
    material.uniforms.uTime.value = time
    material.uniforms.uMouseStrength.value *= .965
    renderer.render(scene, camera)
  }
}
gsap.ticker.add(tickerCallback)
gsap.ticker.lagSmoothing(0)

window.addEventListener('pointermove', (event) => {
  if (!material || currentProgress < .12 || currentProgress > .90) return
  const rect = stage.getBoundingClientRect()
  if (rect.top > 0 || rect.bottom < 0) return
  const x = ((event.clientX - rect.left) / rect.width - .5) * 10.2 * (rect.width / rect.height)
  const y = (.5 - (event.clientY - rect.top) / rect.height) * 10.2
  material.uniforms.uMouse.value.set(x, y)
  material.uniforms.uMouseStrength.value = .85
}, { passive: true })

let resizeTimeout
window.addEventListener('resize', () => {
  onResize()
  clearTimeout(resizeTimeout)
  resizeTimeout = setTimeout(() => {
    if (geometry) rebuildGeometry()
    ScrollTrigger.refresh()
  }, 180)
}, { passive: true })

window.addEventListener('load', () => ScrollTrigger.refresh(), { once: true })
window.addEventListener('pagehide', () => {
  if (lenis) lenis.destroy()
  if (scrollTween) scrollTween.kill()
  gsap.ticker.remove(tickerCallback)
  if (geometry) geometry.dispose()
  if (material) material.dispose()
  if (renderer) renderer.dispose()
}, { once: true })

// Anchor navigation uses Lenis when activity, and native scrolling otherwise.
document.querySelectorAll('a[href^="#"]').forEach((link) => {
  link.addEventListener('click', (event) => {
    const href = link.getAttribute('href')
    const target = document.querySelector(href)
    if (target && lenis) {
      event.preventDefault()
      lenis.scrollTo(target)
    }
  })
})

updateUI(0)

    