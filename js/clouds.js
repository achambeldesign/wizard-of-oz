/* ------------------ Nuvens (index, about, story e credits) e Casa ------------------ */
import * as THREE from 'three';

//Variáveis globais  
let camera, scene, renderer;
let houseState = 'idle';   // 'idle' | 'loading' | 'loaded' | 'failed' (tem de estar antes do init())

/* "Ecrã de aviso" = os dois estados em que o site mostra um aviso em vez da experiência:
     · telemóvel           -> #versao-mobile
     · tablet na vertical  -> #rotate-device
   Em ambos vêem-se só as nuvens (sem a casa 3D e sem o loading da casa), igual em todas as páginas.
   A query vem do orientation-guard.js (carregado no <head> de todas as páginas). O texto de reserva tem de ser
   igual a window.orientationGuard.noticeQuery (e às media queries do style.css). */
const noticeScreenQuery = window.matchMedia(
  (window.orientationGuard && window.orientationGuard.noticeQuery) ||
  '(max-width: 767px), (max-height: 500px) and (pointer: coarse), ' +
  '(min-width: 768px) and (max-width: 1366px) and (pointer: coarse) and (orientation: portrait)'
);
const cloudBackground = document.querySelector('.nuvens[data-cloud-background]');
const storyPopup = document.querySelector('.popup-overlay');
function updateCloudBackgroundLocation() {
  if (!cloudBackground || !storyPopup) return;

  const target = noticeScreenQuery.matches ? document.body : storyPopup;
  if (cloudBackground.parentElement !== target) {
    target.appendChild(cloudBackground);
  }
}

updateCloudBackgroundLocation();

const container = cloudBackground
  || document.querySelector('.nuvens');
// as direções são diferentes por causa das folhas uma vai para a dir (about) e a outra esq (pop up explore storyh)
const cloudMovementDirection = container.dataset.movementDirection === 'right' ? 1 : -1;

// data-mobile-only (story.html): as nuvens só desenham nos ecrãs de aviso (telemóvel e tablet na vertical).
// (O nome do atributo mantém-se para não partir o seletor .nuvens[data-mobile-only] do style.css.)
// Se a janela deixar de ser um ecrã de aviso (ex.: tablet rodado para horizontal), o loop pára e o canvas é limpo
// (sem WebGL a correr, nem nuvens congeladas, por trás dos vídeos da história); volta a arrancar se voltar a ser.
const cloudsMobileOnly = container.hasAttribute('data-mobile-only');
const wantsHouse = container.dataset.showHouse !== 'false';
function cloudsShouldRun() {
  return !document.hidden && (!cloudsMobileOnly || noticeScreenQuery.matches);
}


//Cloud shader (parametros para o shader das nuvens)
const cloudShader = {
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      vec4 transformedPosition = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        transformedPosition = instanceMatrix * transformedPosition;
      #endif
      gl_Position = projectionMatrix * modelViewMatrix * transformedPosition;
    }
  `,
  fragmentShader: `
    uniform sampler2D map;
    uniform vec3 fogColor;
    uniform float fogNear;
    uniform float fogFar;
    uniform vec3 colorTop;
    uniform vec3 colorMidTop;
    uniform vec3 colorMidBottom;
    uniform vec3 colorBottom;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(map, vUv);
      float h = vUv.y + tex.r * 0.2;
      vec3 color;
      if (h < 0.33)       color = mix(colorBottom,    colorMidBottom, h / 0.33);
      else if (h < 0.66)  color = mix(colorMidBottom, colorMidTop,   (h - 0.33) / 0.33);
      else                color = mix(colorMidTop,    colorTop,       (h - 0.66) / 0.34);

      vec4 finalColor = vec4(color, tex.a);
      float depth = gl_FragCoord.z / gl_FragCoord.w;
      float fogFactor = smoothstep(fogNear, fogFar, depth);
      gl_FragColor = mix(finalColor, vec4(fogColor, finalColor.a), fogFactor);
    }
  `
};

const loadingScreen = document.querySelector('#loading-screen');
const loadingMessage = document.querySelector('#loading-mensagem');
const loadingProgress = document.querySelector('#loading-progress');
const loadingProgressbar = document.querySelector('#barra-progresso');
const loadingPercentage = document.querySelector('#percentagem');
const loadingRetry = document.querySelector('#loading-retry');

function randomBetween(min, max) {
  return Math.random() * (max - min) + min;
}

function createIrregularLoadingOutline() {
  const namespace = 'http://www.w3.org/2000/svg';
  const sampleCount = 96;
  const phase = randomBetween(0, Math.PI * 2);
  const points = Array.from({ length: sampleCount }, (_, index) => {
    const angle = (index / sampleCount) * Math.PI * 2;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const xBase = Math.sign(cosine) * Math.pow(Math.abs(cosine), 0.3);
    const yBase = Math.sign(sine) * Math.pow(Math.abs(sine), 0.3);
    const sideIrregularity =
      Math.sin(angle * 4 + phase) * 0.032 +
      Math.sin(angle * 7 + phase * 1.6) * 0.022 +
      Math.sin(angle * 13 + phase * 0.7) * 0.012 +
      Math.sin(angle * 23 + phase * 1.2) * 0.006;
    const longSideWeight = Math.pow(Math.abs(sine), 6);
    

    return {
      x: 0.5 + xBase * 0.47,
      y: 0.5 + yBase * 0.46 + sideIrregularity * longSideWeight
    };
  });

  const pathCommands = [`M ${points[0].x} ${points[0].y}`];
  points.forEach((point, index) => {
    const previous = points[(index - 1 + sampleCount) % sampleCount];
    const next = points[(index + 1) % sampleCount];
    const afterNext = points[(index + 2) % sampleCount];
    const control1 = {
      x: point.x + (next.x - previous.x) / 6,
      y: point.y + (next.y - previous.y) / 6
    };
    const control2 = {
      x: next.x - (afterNext.x - point.x) / 6,
      y: next.y - (afterNext.y - point.y) / 6
    };

    pathCommands.push(
      `C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${next.x} ${next.y}`
    );
  });

  const clipPathId = 'loading-progress-outline';
  const svg = document.createElementNS(namespace, 'svg');
  const defs = document.createElementNS(namespace, 'defs');
  const clipPath = document.createElementNS(namespace, 'clipPath');
  const outline = document.createElementNS(namespace, 'path');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.position = 'absolute';
  svg.style.width = '0';
  svg.style.height = '0';
  clipPath.id = clipPathId;
  clipPath.setAttribute('clipPathUnits', 'objectBoundingBox');
  outline.setAttribute('d', `${pathCommands.join(' ')} Z`);
  clipPath.appendChild(outline);
  defs.appendChild(clipPath);
  svg.appendChild(defs);
  document.body.prepend(svg);
  loadingProgressbar.style.clipPath = `url(#${clipPathId})`;
}

if (loadingProgressbar) {
  createIrregularLoadingOutline();
}
// ------------------ INIT ------------------
init();

function init() {
  scene = new THREE.Scene();

  camera = new THREE.PerspectiveCamera(
    30,
    window.innerWidth / window.innerHeight,
    1,
    3000
  );
  camera.position.z = 1200;

  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  container.appendChild(renderer.domElement);
  setupHouseTouchDrag(renderer.domElement);

  scene.fog = new THREE.Fog(0x482417, -100, 2500);

  const ambient = new THREE.AmbientLight(0xD2B6A5, 0.7);
  scene.add(ambient);

  const keyLight = new THREE.DirectionalLight(0x986853, 1);
  keyLight.position.set(0, 5, 15);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width  = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 0.9;
  keyLight.shadow.camera.far  = 1000;
  keyLight.shadow.bias = -0.001;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xD6B09A, 1);
  fillLight.position.set(-5, 3, -3);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xF2C7A5, 0.1);
  rimLight.position.set(0, 10, -10);
  scene.add(rimLight);

  const bottomLight = new THREE.DirectionalLight(0xFFF2E8, 0.7);
  bottomLight.position.set(0, -3, 0);
  scene.add(bottomLight);

  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibilityChange);
  noticeScreenQuery.addEventListener('change', updateCloudBackgroundLocation);
  noticeScreenQuery.addEventListener('change', startAnimation);
  noticeScreenQuery.addEventListener('change', syncHouseWithScreen);

  const texLoader = new THREE.TextureLoader();
  texLoader.load(
    'img/cloud.png',
    (tex) => {
      createCloudLayers(tex);
      startAnimation();
    },
    undefined,
    (error) => console.error('Error:', error)
  );
  if (wantsHouse && !noticeScreenQuery.matches) {
    loadHouse();
  }
}

// A página abriu num ecrã de aviso (ex.: tablet na vertical) e depois passou a ecrã normal (tablet rodado):
// só nessa altura se carrega a casa. No sentido inverso, a casa apenas se esconde (já carregada, fica pronta para voltar).
function syncHouseWithScreen() {
  if (!wantsHouse) return;
  const notice = noticeScreenQuery.matches;
  if (houseModel) houseModel.visible = !notice;
  if (!notice && houseState === 'idle') loadHouse();
}

// Constantes para a animação das nuvens
function buildCloudMesh(texture, count, yOffset, zStart, zRange, scale) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      map:           { value: texture },
      fogColor:      { value: scene.fog.color },
      fogNear:       { value: scene.fog.near },
      fogFar:        { value: scene.fog.far },
      colorTop:      { value: new THREE.Color(0x8E5840) },
      colorMidTop:   { value: new THREE.Color(0x986853) },
      colorMidBottom:{ value: new THREE.Color(0xC09381) },
      colorBottom:   { value: new THREE.Color(0xDAC1B7) }
    },
    vertexShader:   cloudShader.vertexShader,
    fragmentShader: cloudShader.fragmentShader,
    transparent: true,
    depthWrite:  false
  });

  const plane = new THREE.PlaneGeometry(64, 64);
  const mesh = new THREE.InstancedMesh(plane, mat, count);
  const obj = new THREE.Object3D();

  for (let i = 0; i < count; i++) {
    obj.position.set(
      Math.random() * 1000 - 500,
      yOffset + (Math.random() - 0.5) * 120,
      zStart + Math.random() * zRange
    );
    obj.rotation.z = Math.random() * Math.PI;
    obj.scale.setScalar(Math.random() * scale + scale * 0.4);
    obj.updateMatrix();
    mesh.setMatrixAt(i, obj.matrix);
  }

  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

const cloudLayers = [];

function createCloudLayers(texture) {
  const back  = buildCloudMesh(texture, 1500, -80,  0,   400, 3.5);
  back.renderOrder = 0;
  scene.add(back);

  const mid   = buildCloudMesh(texture, 1500, -200, 400, 400, 2.8);
  mid.renderOrder = 1;
  scene.add(mid);

  const front = buildCloudMesh(texture, 1000, -500, 800, 300, 2.2);
  front.renderOrder = 10;
  scene.add(front);

  cloudLayers.push(
    { meshes: [back], speed: 0.35, maxZ: 400, scale: 3.5 },
    { meshes: [mid], speed: 0.55, maxZ: 800, scale: 2.8 },
    { meshes: [front], speed: 0.85, maxZ: 1100, scale: 2.2 }
  );

  cloudLayers.forEach(updateCloudTiles);
}

/*----------------------- Modelo da Casa 3D -----------------------*/
let mixer      = null;
let houseModel = null;
let modelLoaded = false;

const mouse      = { x: 0, y: 0 };
const current    = { x: 0, y: 0, rotY: 0, rotX: 0 };
const touchRaycaster = new THREE.Raycaster();
const touchPointer = new THREE.Vector2();
let houseTouchDrag = null;

window.addEventListener('mousemove', (e) => {
  mouse.x = (e.clientX / window.innerWidth - 0.5) * 2;
  mouse.y = -(e.clientY / window.innerHeight - 0.5) * 2;
});

async function loadHouse() {
  if (houseState === 'loading' || houseState === 'loaded') return;   // o botão "Try again" só repete se falhou
  houseState = 'loading';

  if (loadingScreen) {
    document.body.setAttribute('aria-busy', 'true');
    loadingMessage.textContent = 'Not in Kansas anymore...';
    loadingRetry.hidden = true;
    loadingProgressbar.classList.add('is-indeterminate');
    loadingProgressbar.removeAttribute('aria-valuenow');
    loadingProgress.style.width = '0%';
    loadingPercentage.textContent = 'Preparing...';
    loadingScreen.classList.remove('is-hidden');
    loadingScreen.setAttribute('aria-hidden', 'false');
  }

  let GLTFLoader;
  let KTX2Loader;
  try {
    const [gltfModule, ktx2Module] = await Promise.all([
      import('addons/loaders/GLTFLoader.js'),
      import('addons/loaders/KTX2Loader.js')
    ]);
    GLTFLoader = gltfModule.GLTFLoader;
    KTX2Loader = ktx2Module.KTX2Loader;
  } catch (error) {
    console.error('Failed to load 3D model loaders:', error);
    houseState = 'failed';
    if (loadingScreen) {
      document.body.setAttribute('aria-busy', 'false');
      loadingMessage.textContent = 'Check your connection and try again.';
      loadingPercentage.textContent = '';
      loadingRetry.hidden = false;
    }
    return;
  }

  const ktx2Loader = new KTX2Loader();
  ktx2Loader.setTranscoderPath(
    'https://cdn.jsdelivr.net/npm/three@0.158.0/examples/jsm/libs/basis/'
  );
  ktx2Loader.detectSupport(renderer); // Essencial para o loader saber o que a placa gráfica suporta

  const gltfLoader = new GLTFLoader();
  gltfLoader.setKTX2Loader(ktx2Loader); // Addon texturas usadas no blender

  gltfLoader.load(
    './model/house_dorothy.glb',
    (gltf) => {
      ktx2Loader.dispose();
      houseModel = gltf.scene;

      houseModel.traverse((node) => {
        if (node.isMesh) {
          node.castShadow    = true;
          node.receiveShadow = true;
          node.renderOrder   = 5;
        }
      });

      const box    = new THREE.Box3().setFromObject(houseModel);
      const center = new THREE.Vector3();
      const size   = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      houseModel.position.sub(center);

      const maxDim     = Math.max(size.x, size.y, size.z);
      const targetSize = 200;
      houseModel.scale.setScalar(targetSize / maxDim);

      houseModel.position.z = 750;
      houseModel.position.y = 30;
      houseModel.visible = !noticeScreenQuery.matches;

      scene.add(houseModel);

      mixer = new THREE.AnimationMixer(houseModel);
      gltf.animations.forEach((clip) => mixer.clipAction(clip).play());

      modelLoaded = true;
      houseState = 'loaded';
      startAnimation();
      if (loadingScreen) {
        document.body.setAttribute('aria-busy', 'false');
        loadingProgress.style.width = '100%';
        loadingProgressbar.classList.remove('is-indeterminate');
        loadingProgressbar.setAttribute('aria-valuenow', '100');
        loadingPercentage.textContent = '100%';
        loadingScreen.classList.add('is-hidden');
        loadingScreen.setAttribute('aria-hidden', 'true');
      }
    },
    (event) => {
      if (!loadingScreen) return;

      if (event.lengthComputable && event.total > 0) {
        const percentage = Math.min(99, Math.round((event.loaded / event.total) * 100));
        loadingProgressbar.classList.remove('is-indeterminate');
        loadingProgressbar.setAttribute('aria-valuenow', String(percentage));
        loadingProgress.style.width = `${percentage}%`;
        loadingPercentage.textContent = `${percentage}%`;
        if (percentage === 99) {
          loadingMessage.textContent = 'Not in Kansas anymore...';
        }
      } else {
        loadingProgressbar.classList.add('is-indeterminate');
        loadingProgressbar.removeAttribute('aria-valuenow');
        loadingPercentage.textContent = 'Loading...';
      }
    },
    (err) => {
      ktx2Loader.dispose();
      console.error('Error:', err);
      houseState = 'failed';
      if (loadingScreen) {
        document.body.setAttribute('aria-busy', 'false');
        loadingMessage.textContent = 'Check your connection and try again.';
        loadingPercentage.textContent = '';
        loadingRetry.hidden = false;
      }
    }
  );
}

if (loadingRetry) {
  loadingRetry.addEventListener('click', loadHouse);
}

/*----------------- Animação das nuvens -----------------*/
function onResize() {
  updateCloudBackgroundLocation();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (houseModel) {
    houseModel.visible = !noticeScreenQuery.matches;
  }
  cloudLayers.forEach(updateCloudTiles);
}
/*----------------- Tablet touch drag -----------------*/
function setupHouseTouchDrag(canvas) {
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !modelLoaded) return;
    const bounds = canvas.getBoundingClientRect();
    touchPointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1
    );
    touchRaycaster.setFromCamera(touchPointer, camera);
    if (touchRaycaster.intersectObject(houseModel, true).length === 0) return;

    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    houseTouchDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      modelX: current.x,
      modelY: current.y
    };
  });

  // Atualiza a posição do modelo da casa com base no movimento do toque
  canvas.addEventListener('pointermove', (event) => {
    if (!houseTouchDrag || event.pointerId !== houseTouchDrag.pointerId) return;

    const bounds = canvas.getBoundingClientRect();
    const depth = camera.position.z - 750;
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * depth;
    const halfW = halfH * camera.aspect;
    const targetX = houseTouchDrag.modelX
      + ((event.clientX - houseTouchDrag.startX) / bounds.width) * 2 * halfW;
    const targetY = houseTouchDrag.modelY
      - ((event.clientY - houseTouchDrag.startY) / bounds.height) * 2 * halfH;

    mouse.x = targetX / halfW;
    mouse.y = targetY / halfH;
  });

  const stopHouseTouchDrag = (event) => {
    if (!houseTouchDrag || event.pointerId !== houseTouchDrag.pointerId) return;

    houseTouchDrag = null;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };

  canvas.addEventListener('pointerup', stopHouseTouchDrag);
  canvas.addEventListener('pointercancel', stopHouseTouchDrag);
}

const clock = new THREE.Clock();
let animationStarted = false;
let animationFrameId = null;
let shadowUpdateElapsed = 0.1;
function startAnimation() {
  if (animationStarted || !cloudsShouldRun()) return;
  animationStarted = true;
  animate();
}
// Função para pausar a animação quando a aba do navegador não está visível
function onVisibilityChange() {
  if (document.hidden) {
    if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
    animationStarted = false;
  } else {
    startAnimation();
  }
}
// Calcula o limite de wrap para cada camada de nuvens com base na posição da câmera e no tamanho da tela
function getCloudWrapLimit(layer) {
  const viewDepth = Math.max(camera.near, camera.position.z - layer.maxZ);
  const halfViewWidth = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    * viewDepth
    * camera.aspect;
  const cloudExtent = 500 + 64 * layer.scale * 1.4;
  return halfViewWidth + cloudExtent;
}

function updateCloudTiles(layer) {
  const tileWidth = 1000;
  let tileCount = Math.max(3, Math.ceil((2 * getCloudWrapLimit(layer)) / tileWidth) + 1);
  if (tileCount % 2 === 0) tileCount++;

  while (layer.meshes.length > tileCount) {
    scene.remove(layer.meshes.pop());
  }

  while (layer.meshes.length < tileCount) {
    const mesh = layer.meshes[0].clone();
    scene.add(mesh);
    layer.meshes.push(mesh);
  }

  layer.meshes.forEach((mesh, index) => {
    mesh.position.x = (index - (tileCount - 1) / 2) * tileWidth;
  });
}
// Animação principal, atualiza a posição das nuvens e do modelo da casa com base no tempo decorrido e na posição do mouse
function animate() {
  animationFrameId = null;
  if (!cloudsShouldRun()) {
    animationStarted = false;
    // Deixou de ser ecrã de aviso (e o separador está visível): deixa o canvas transparente em vez de congelado
    if (cloudsMobileOnly && !document.hidden) renderer.clear();
    return;
  }

  const delta = Math.min(clock.getDelta(), 0.05);

  // Move and recycle each repeated cloud tile independently.
  for (const layer of cloudLayers) {
    const wrapLimit = getCloudWrapLimit(layer);
    const tileWidth = 1000;

    for (const mesh of layer.meshes) {
      mesh.position.x += cloudMovementDirection * layer.speed * 60 * delta;
      if (cloudMovementDirection < 0 && mesh.position.x < -wrapLimit) {
        mesh.position.x += tileWidth * layer.meshes.length;
      } else if (cloudMovementDirection > 0 && mesh.position.x > wrapLimit) {
        mesh.position.x -= tileWidth * layer.meshes.length;
      }
    }
  }

  if (mixer) mixer.update(delta);

  if (modelLoaded) {
    const lp = 0.14;
    const lr = 0.15;

    const depth  = camera.position.z - 750;
    const fovRad = camera.fov * (Math.PI / 180);
    const halfH  = Math.tan(fovRad / 2) * depth;
    const halfW  = halfH * camera.aspect;

    const targetX = mouse.x * halfW;
    const targetY = mouse.y * halfH;

    const positionLerp = 1 - Math.exp(-lp * 60 * delta);
    const rotationLerp = 1 - Math.exp(-lr * 60 * delta);
    if (houseTouchDrag) {
      current.x = targetX;
      current.y = targetY;
    } else {
      current.x += (targetX - current.x) * positionLerp;
      current.y += (targetY - current.y) * positionLerp;
    }

    houseModel.position.x = current.x;
    houseModel.position.y = current.y;

    const targetRotY = mouse.x * Math.PI * 0.18;
    const targetRotX = mouse.y * Math.PI * -0.08;

    current.rotY += (targetRotY - current.rotY) * rotationLerp;
    current.rotX += (targetRotX - current.rotX) * rotationLerp;
    current.rotX  = Math.max(-0.25, Math.min(0.25, current.rotX));

    houseModel.rotation.y = current.rotY;
    houseModel.rotation.x = current.rotX;
  }
  if (modelLoaded) {
    shadowUpdateElapsed += delta;
    if (shadowUpdateElapsed >= 0.1) {
      renderer.shadowMap.needsUpdate = true;
      shadowUpdateElapsed %= 0.1;
    }
  }
  renderer.render(scene, camera);
  animationFrameId = requestAnimationFrame(animate);
}
