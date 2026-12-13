import * as THREE from "https://esm.sh/three@0.180.0";
import { MTLLoader } from "https://esm.sh/three@0.180.0/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "https://esm.sh/three@0.180.0/examples/jsm/loaders/OBJLoader.js";

if (window.__fihInitialized) throw new Error("[fih] Already initialized");

window.__fihInitialized = true;

loadfih().catch((error) => {
  window.__fihInitialized = false;
  console.error("[fih]", error);
});

const MODEL_DIR = "/.3d/";

const ROTATION_SPEED = 4.75;
const MODEL_SIZE = 1.8;
const VIEW_FILL_LANDSCAPE = 0.6;
const VIEW_FILL_PORTRAIT = 0.92;
const PIXEL_SCALE = 0.3;
const MIN_RENDER_SHORT_SIDE = 150;
const MODEL_OFFSET = new THREE.Vector3(0, 0, 0);

const isFihPage = document.body.id === "fih";

const mount = isFihPage
  ? document.body
  : Object.assign(document.createElement("div"), {
      id: "fih-overlay",
    });

if (!mount.isConnected) document.body.appendChild(mount);

mount.style.cssText = isFihPage
  ? `
      position: fixed;
      inset: 0;
      width: 80vw;
      height: 80vh;
      margin: auto;
      z-index: 0;
      background: transparent;
      pointer-events: none;
    `
  : `
      position: fixed;
      top: 50%;
      left: 50%;
      width: 50vw;
      height: 50vh;
      transform: translate(-50%, -50%);
      z-index: 999999;
      pointer-events: none;
      background: transparent;
    `;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
camera.up.set(0, 1, 0);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: false,
  powerPreference: "low-power",
});

renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(1);

renderer.domElement.style.cssText = `
    display: block;
    width: 100%;
    height: 100%;
`;

mount.appendChild(renderer.domElement);

const ambient = new THREE.HemisphereLight(0xf1e7d5, 0x29211f, 1.7);

scene.add(ambient);

const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xa7b8cc, 1.1);
scene.add(fillLight);

const target = new THREE.Vector3();

let fih = null;
let radialHalf = 0;
let verticalHalf = 0;

function configureMaterial(material, textures) {
  material.side = THREE.DoubleSide;
  material.flatShading = true;

  if ("shininess" in material) {
    material.shininess = 0;
    material.specular.setHex(0x080808);
  }

  for (const key of [
    "map",
    "specularMap",
    "emissiveMap",
    "normalMap",
    "bumpMap",
    "alphaMap",
  ]) {
    const texture = material[key];

    if (!texture?.isTexture || textures.has(texture)) {
      continue;
    }

    textures.add(texture);

    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.anisotropy = 1;
    texture.needsUpdate = true;
  }

  const originalCompile = material.onBeforeCompile;
  const originalCacheKey = material.customProgramCacheKey.bind(material);

  material.onBeforeCompile = (shader, renderer) => {
    originalCompile.call(material, shader, renderer);

    const marker = "#include <colorspace_fragment>";

    shader.fragmentShader = shader.fragmentShader.replace(
      marker,
      `${marker}

            gl_FragColor.rgb =
                floor(gl_FragColor.rgb * 31.0 + 0.5) / 31.0;
            `,
    );
  };

  material.customProgramCacheKey = () => `${originalCacheKey()}|fih-rgb555`;

  material.needsUpdate = true;
}

function configureModel(model) {
  const textures = new Set();

  model.traverse((object) => {
    if (!object.isMesh) return;

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];

    for (const material of materials) {
      configureMaterial(material, textures);
    }
  });
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;

  const scale = Math.min(
    1,
    Math.max(PIXEL_SCALE, MIN_RENDER_SHORT_SIDE / Math.min(width, height)),
  );

  renderer.setSize(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
    false,
  );

  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  if (fih) {
    const halfFov = THREE.MathUtils.degToRad(camera.fov * 0.5);
    const verticalFov = Math.tan(halfFov);
    const horizontalFov = verticalFov * camera.aspect;

    const fill =
      camera.aspect < 1 ? VIEW_FILL_PORTRAIT : VIEW_FILL_LANDSCAPE;

    const distance =
      Math.max(verticalHalf / verticalFov, radialHalf / horizontalFov) / fill;

    camera.position.set(target.x + distance, target.y, target.z);
    camera.lookAt(target);
  }

  renderer.render(scene, camera);
}
async function loadfih() {
  const materialLoader = new MTLLoader();
  materialLoader.setPath(MODEL_DIR);

  const materials = await materialLoader.loadAsync("fih.mtl");
  materials.preload();

  const objectLoader = new OBJLoader();
  objectLoader.setPath(MODEL_DIR);
  objectLoader.setMaterials(materials);

  const model = await objectLoader.loadAsync("fih.obj");

  configureModel(model);

  const initialBounds = new THREE.Box3().setFromObject(model);
  const initialSize = initialBounds.getSize(new THREE.Vector3());

  const longest = Math.max(initialSize.x, initialSize.y, initialSize.z);

  if (!Number.isFinite(longest) || longest === 0) {
    throw new Error("fih.obj has no usable geometry");
  }

  model.scale.setScalar(MODEL_SIZE / longest);
  model.updateMatrixWorld(true);

  const bounds = new THREE.Box3().setFromObject(model);
  const dimensions = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());

  target.copy(center);

  radialHalf = Math.hypot(dimensions.x * 0.5, dimensions.z * 0.5);

  verticalHalf = dimensions.y * 0.5;

  fih = new THREE.Group();
  fih.position.copy(center);
  fih.position.add(MODEL_OFFSET);

  model.position.sub(center);
  fih.add(model);

  scene.add(fih);

  keyLight.position.copy(target).add(new THREE.Vector3(4, 5, 4));

  fillLight.position.copy(target).add(new THREE.Vector3(-4, 1, -3));

  resize();

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  const clock = new THREE.Clock();

  renderer.setAnimationLoop(() => {
    const delta = Math.min(clock.getDelta(), 0.05);

    fih.rotation.y += delta * ROTATION_SPEED;

    renderer.render(scene, camera);
  });
}

window.addEventListener("resize", resize, { passive: true });

resize();

loadfih().catch((error) => {
  console.error("[fih]", error);
});
