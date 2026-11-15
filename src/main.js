import * as THREE from 'three'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { rasterHeading, tilesFromRaster, equalizeTiles, smoothstep } from './raster.js'

gsap.registerPlugin(ScrollTrigger)
const stage = document.querySelector('.sticky-stage')
const story = document.querySelector('.scroll-story')
const mount = document.querySelector('#webgl')
const intro = document.querySelector('.intro-copy')
const outro = document.querySelector('.outro-copy')
const progressEl = document.querySelector('#progress-value')
const progressBar = document.querySelector('#progress-bar')
const caption = document.querySelector('#stage-caption')
const phaseNumber = document.querySelector('.stage-number')
const scrollCue = document.querySelector('.scroll-cue')
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)')
let renderer, scene, camera, mesh, material, geometry, fromTexture, toTexture
let lenis, scrollTween, resizeTimeout, failed = false
let currentProgress = 0, dirty = true, visible = true
let lastWidth = 0, lastHeight = 0

const vertexShader = /* glsl */ `
  uniform float uProgress;
  uniform float uReduced;
  attribute vec3 aFrom;
  attribute vec3 aTo;
  attribute vec3 aCloud;
  attribute vec4 aFromUV;
  attribute vec4 aToUV;
  attribute vec2 aFromSize;
  attribute vec2 aToSize;
  attribute vec2 aCoverage;
  attribute vec3 aColor;
  attribute float aSeed;
  varying vec2 vFromUV;
  varying vec2 vToUV;
  varying vec3 vColor;
  varying vec2 vCoverage;
  varying float vFade;
  float ease(float a, float b, float v) {
    float t = clamp((v-a)/(b-a), 0.0, 1.0);
    return t*t*(3.0-2.0*t);
  }
  void main() {
    float p = uProgress;
    float disperse = ease(.22, .54, p);
    float assemble = ease(.56, .89, p);
    float blocks = ease(.025, .18, p) * (1.0 - ease(.86, .985, p));
    vec3 center = mix(mix(aFrom, aCloud, disperse), aTo, assemble);
    float travel = sin(disperse * 3.14159265) + sin(assemble * 3.14159265);
    center.z += travel * sin(aSeed * 17.0) * 45.0;
    vec2 size = mix(aFromSize, aToSize, assemble);
    float cloudPhase = disperse * (1.0 - assemble);
    size = mix(size, vec2(2.0 + aSeed * 1.2), cloudPhase);
    size *= 1.0 - blocks * .14;
    float angle = travel * (aSeed - .5) * 1.2;
    vec2 offset = position.xy * size;
    offset = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * offset;
    vFade = 1.0;
    if (uReduced > .5) {
      float end = step(.5, p);
      center = mix(aFrom, aTo, end);
      offset = position.xy * mix(aFromSize, aToSize, end);
      vFade = p < .5 ? 1.0 - ease(.38, .5, p) : ease(.5, .62, p);
    }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(center + vec3(offset, 0.0), 1.0);
    vFromUV = aFromUV.xy + uv * aFromUV.zw;
    vToUV = aToUV.xy + uv * aToUV.zw;
    vColor = aColor;
    vCoverage = aCoverage;
  }
`
const fragmentShader = /* glsl */ `
  uniform sampler2D uFrom;
  uniform sampler2D uTo;
  uniform float uProgress;
  uniform float uReduced;
  varying vec2 vFromUV;
  varying vec2 vToUV;
  varying vec3 vColor;
  varying vec2 vCoverage;
  varying float vFade;
  float ease(float a, float b, float v) {
    float t = clamp((v-a)/(b-a), 0.0, 1.0);
    return t*t*(3.0-2.0*t);
  }
  void main() {
    float p = uProgress;
    vec4 source = texture2D(uFrom, vFromUV);
    vec4 target = texture2D(uTo, vToUV);
    float finish = ease(.86, .985, p);
    float begin = ease(.025, .18, p);
    float colorPhase = ease(.16, .36, p) * (1.0 - ease(.73, .94, p));
    vec3 paper = vec3(.913, .913, .89);
    vec3 ink = mix(paper, vColor, colorPhase);
    vec4 originalBlock = vec4(ink, vCoverage.x);
    vec4 finalBlock = vec4(ink, vCoverage.y);
    vec4 pixel = mix(originalBlock, finalBlock, ease(.56, .89, p));
    pixel.a = mix(pixel.a, 1.0, sin(ease(.18, .9, p) * 3.14159265) * .72);
    vec4 result = mix(mix(source, pixel, begin), target, finish);
    if (uReduced > .5) result = p < .5 ? source : target;
    result.a *= vFade;
    if (result.a < .003) discard;
    gl_FragColor = result;
    #include <colorspace_fragment>
  }
`

function makeTexture(canvas) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  return texture
}

function rebuild() {
  const width = stage.clientWidth, height = stage.clientHeight
  if (!width || !height) return
  lastWidth = width; lastHeight = height
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.position.z = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
  camera.far = Math.max(6000, height * 8)
  camera.updateProjectionMatrix()
  const density = Math.min(devicePixelRatio || 1, 2)
  const fromCanvas = rasterHeading(intro.querySelector('h1'), stage, density)
  const toCanvas = rasterHeading(outro.querySelector('h1'), stage, density)
  const tileSize = width < 700 ? 3 : 4
  const sourceTiles = tilesFromRaster(fromCanvas, density, tileSize)
  const targetTiles = tilesFromRaster(toCanvas, density, tileSize)
  const count = Math.max(sourceTiles.length, targetTiles.length)
  const source = equalizeTiles(sourceTiles, count)
  const target = equalizeTiles(targetTiles, count)
  // Keep neighboring cells on related paths instead of assigning random duplicated samples.
  const ordering = (a, b) => a.y - b.y || a.x - b.x
  source.sort(ordering); target.sort(ordering)
  const values = {
    aFrom: [3, []], aTo: [3, []], aCloud: [3, []],
    aFromUV: [4, []], aToUV: [4, []],
    aFromSize: [2, []], aToSize: [2, []], aCoverage: [2, []],
    aSeed: [1, []], aColor: [3, []],
  }
  const palette = ['#e477c3', '#8a8ffe', '#fce39f', '#90dccc', '#f29e76'].map(c => new THREE.Color(c))
  let state = 0x3a58182
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296 }
  const push = (key, ...data) => values[key][1].push(...data)
  for (let i = 0; i < count; i++) {
    const a = source[i], b = target[i]
    push('aFrom', a.x + a.w / 2 - width / 2, height / 2 - a.y - a.h / 2, 0)
    push('aTo', b.x + b.w / 2 - width / 2, height / 2 - b.y - b.h / 2, 0)
    for (const [tile, key] of [[a, 'aFromUV'], [b, 'aToUV']]) {
      push(key, tile.x / width, 1 - (tile.y + tile.h) / height, tile.w / width, tile.h / height)
    }
    push('aFromSize', a.w, a.h); push('aToSize', b.w, b.h)
    push('aCoverage', a.coverage, b.coverage)
    const band = Math.floor(random() * 5)
    const x = (random() - .5) * width * .78
    const dimension = Math.min(width, height)
    const ribbon = Math.sin(x / dimension * 4.6 + band * 1.4) * dimension * .09
    const y = (band - 2) * dimension * .085 + ribbon + (random() - .5) * dimension * .17
    push('aCloud', x, y, (random() - .5) * dimension * .65)
    const color = palette[band].clone().lerp(palette[(band + 1) % 5], random() * .3)
    push('aColor', color.r, color.g, color.b)
    push('aSeed', random())
  }
  const nextGeometry = new THREE.InstancedBufferGeometry()
  const plane = new THREE.PlaneGeometry(1, 1)
  nextGeometry.index = plane.index.clone()
  nextGeometry.setAttribute('position', plane.attributes.position.clone())
  nextGeometry.setAttribute('uv', plane.attributes.uv.clone())
  plane.dispose()
  for (const [key, [size, data]] of Object.entries(values)) {
    nextGeometry.setAttribute(key, new THREE.InstancedBufferAttribute(new Float32Array(data), size))
  }
  nextGeometry.instanceCount = count
  geometry?.dispose(); fromTexture?.dispose(); toTexture?.dispose()
  geometry = nextGeometry
  fromTexture = makeTexture(fromCanvas); toTexture = makeTexture(toCanvas)
  material.uniforms.uFrom.value = fromTexture
  material.uniforms.uTo.value = toTexture
  mesh.geometry = geometry
  dirty = true
  render()
  // Only hide the original once its exact raster has been rendered successfully.
  if (!failed) document.documentElement.classList.add('webgl-ready')
}

function render() {
  if (!renderer || !dirty || !visible || document.hidden || failed) return
  renderer.render(scene, camera)
  dirty = false
}

function updateUI(p) {
  currentProgress = p
  if (material) { material.uniforms.uProgress.value = p; dirty = true }
  progressEl.textContent = String(Math.round(p * 100)).padStart(3, '0') + '%'
  progressBar.style.width = `${p * 100}%`
  // Headings retain their measured layout; only the small accompanying copy fades.
  intro.style.opacity = String(1 - smoothstep(.08, .23, p))
  intro.style.visibility = p >= .24 ? 'hidden' : 'visible'
  outro.style.opacity = String(smoothstep(.83, .98, p))
  outro.style.visibility = p >= .8 ? 'visible' : 'hidden'
  scrollCue.style.opacity = String(1 - smoothstep(.01, .15, p))
  const phase = p < .22 ? '01' : p < .76 ? '02' : '03'
  const label = p < .025 ? 'THE ORIGINAL FORM' : p < .22 ? 'BECOMING PIXELS' : p < .76 ? 'IN TRANSFORMATION' : 'THE NEW FORM'
  caption.querySelector('.caption-number').textContent = phase
  caption.querySelector('.caption-text').textContent = label
  phaseNumber.innerHTML = `${phase} <span>/003</span>`
}

function showFallback(error) {
  failed = true
  document.documentElement.classList.remove('webgl-ready')
  mount.style.display = 'none'
  document.querySelector('#fallback-notice').hidden = false
  if (error) console.error('Pixel morph initialization failed:', error)
}

function syncMotionPreference() {
  material && (material.uniforms.uReduced.value = motionPreference.matches ? 1 : 0)
  lenis?.destroy(); lenis = undefined
  if (!motionPreference.matches) {
    lenis = new Lenis({ duration: .9, smoothWheel: true, syncTouch: false, autoRaf: false, anchors: true })
    lenis.on('scroll', ScrollTrigger.update)
  }
  dirty = true
}

function tick(time) {
  if (document.hidden) return
  lenis?.raf(time * 1000)
  render()
}

async function initialize() {
  try {
    // Never block first content on a font. Rebuild again if it finishes later.
    await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1500))])
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.setClearColor(0x07090c, 0)
    renderer.debug.onShaderError = () => showFallback(new Error('Shader compilation failed'))
    mount.appendChild(renderer.domElement)
    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(35, 1, 1, 6000)
    material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false,
      uniforms: { uFrom: { value: null }, uTo: { value: null }, uProgress: { value: currentProgress }, uReduced: { value: motionPreference.matches ? 1 : 0 } },
    })
    mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material)
    mesh.frustumCulled = false
    scene.add(mesh)
    rebuild()
    renderer.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); showFallback() })
    renderer.domElement.addEventListener('webglcontextrestored', () => location.reload())
    document.fonts.ready.then(() => { if (!failed) { rebuild(); ScrollTrigger.refresh() } })
  } catch (error) { showFallback(error) }
}

syncMotionPreference()
const animated = { progress: 0 }
scrollTween = gsap.to(animated, {
  progress: 1, ease: 'none', onUpdate: () => updateUI(animated.progress),
  scrollTrigger: { trigger: story, start: 'top top', end: 'bottom bottom', scrub: true, invalidateOnRefresh: true },
})
gsap.ticker.add(tick)
gsap.ticker.lagSmoothing(0)
const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; if (visible) dirty = true })
observer.observe(story)
const onResize = () => {
  clearTimeout(resizeTimeout)
  resizeTimeout = setTimeout(() => {
    if (renderer && !failed && (stage.clientWidth !== lastWidth || stage.clientHeight !== lastHeight)) rebuild()
    ScrollTrigger.refresh()
  }, 120)
}
window.addEventListener('resize', onResize, { passive: true })
motionPreference.addEventListener('change', syncMotionPreference)
document.addEventListener('visibilitychange', () => { dirty = true })
window.addEventListener('pageshow', event => { if (event.persisted) { dirty = true; ScrollTrigger.refresh() } })
window.addEventListener('pagehide', event => {
  if (event.persisted) return
  clearTimeout(resizeTimeout)
  lenis?.destroy(); scrollTween.scrollTrigger?.kill(); scrollTween.kill()
  observer.disconnect(); gsap.ticker.remove(tick)
  geometry?.dispose(); material?.dispose(); fromTexture?.dispose(); toTexture?.dispose(); renderer?.dispose()
}, { once: true })
updateUI(0)
initialize()
