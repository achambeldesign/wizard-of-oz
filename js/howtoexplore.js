/* =========================================================
   Pop-up "How to explore the story"

   - A folha 3D (regras2.glb) usa um VÍDEO como textura, sempre em loop.
   - A folha faz a animação de entrada + efeito "pop" e estabiliza no ecrã.
   - Clicar na folha NÃO faz nada (só a inclina). Só o botão "?" (canto inferior esquerdo) abre e fecha o pop-up:
       · com a folha no ecrã, clicar no "?" fecha-a (a folha e a layer escura desaparecem juntas e a história
         começa), mesmo que a folha ainda esteja a voar e não tenha estabilizado;
       · com o pop-up fechado, clicar no "?" mostra a folha outra vez.
     (Esc também fecha, como alternativa de teclado.)
   - O "?" salta enquanto a folha está no ecrã e fica quieto quando ela desaparece.
   - SÓ COMPUTADOR. No tablet este módulo nem é carregado: o story.html (script do <head>) remove a folha, o "?" e o
     vídeo da folha, e a história fica logo em pausa com o ícone de play (ver "Tablet" no yellowbrickroad.js).
   ========================================================= */

import * as THREE from 'three';
import { GLTFLoader } from 'addons/loaders/GLTFLoader.js';

/* ---------- Configuração (o que podes querer mexer) ---------- */
const MODEL_URL = '../model/folha-how-to-explore-the-story.glb';
const BASE_SCALE = 1.25;      // escala um pouco maior para ser legível as instruções
const FADE_MS = 500;         // tem de ser igual ao "transition: opacity" do .popup-overlay no CSS
const TILT_STRENGTH = 0.25;  // quanto a folha segue o rato (0 = não se mexe; o valor antigo era 0.7)

// Onde aplicar o vídeo. Lista de nomes de mesh OU de material do .glb (ex.: ['Folha']).
// Vazio = todos os meshes do modelo. (Os nomes aparecem na consola em "Verbose": [regras] meshes)
const VIDEO_TARGETS = [];

// true  = o vídeo aparece com as cores reais (sem ser tingido pelas luzes da cena)
// false = mantém o material do modelo e as luzes da cena, só troca a textura pelo vídeo
const VIDEO_UNLIT = false;

/* ---------- Elementos da página ---------- */
const popupOverlay = document.querySelector('.popup-overlay');
const helpBtn = document.getElementById('popup-ajuda');
const videoEl = document.getElementById('regras-video');
const canvas = document.querySelector('.instructions-canvas');

const mobileUnavailableQuery = window.matchMedia(
    '(max-width: 767px), (max-height: 500px) and (pointer: coarse)'
);

/* ---------- Estado do pop-up ---------- */
let isOpen = true;        // o pop-up começa aberto
let isClosing = false;    // durante o fade-out
let closeTimer = null;

/* =========================================================
   Botão "?"  ->  salta enquanto a folha está no ecrã
   ========================================================= */
let bounceStopHandler = null;

function startBounce() {
    if (!helpBtn) return;
    if (bounceStopHandler) {
        helpBtn.removeEventListener('animationiteration', bounceStopHandler);
        bounceStopHandler = null;
    }
    helpBtn.classList.add('a-saltar');
}

// Não corta o salto a meio: espera que a iteração acabe (o "?" está em repouso no fim de cada uma)
function stopBounce() {
    if (!helpBtn || !helpBtn.classList.contains('a-saltar') || bounceStopHandler) return;
    bounceStopHandler = () => {
        helpBtn.classList.remove('a-saltar');
        helpBtn.removeEventListener('animationiteration', bounceStopHandler);
        bounceStopHandler = null;
    };
    helpBtn.addEventListener('animationiteration', bounceStopHandler);
}

function setHelpState(sheetOpen) {
    if (!helpBtn) return;
    helpBtn.dataset.folha = sheetOpen ? 'aberta' : 'fechada';
    helpBtn.setAttribute('aria-expanded', String(sheetOpen));
}

/* =========================================================
   Vídeo que serve de textura (sem som, sempre em loop)
   ========================================================= */
if (videoEl) {
    videoEl.muted = true;
    videoEl.loop = true;
    videoEl.playsInline = true;
}

function playVideo() {
    if (!videoEl) return;
    const attempt = videoEl.play();
    if (attempt) {
        attempt.catch(() => {
            // Autoplay bloqueado (raro, o vídeo não tem som): tenta outra vez no primeiro toque/clique
            window.addEventListener('pointerdown', () => {
                if (isOpen) videoEl.play().catch(() => {});
            }, { once: true });
        });
    }
}

function pauseVideo() {
    if (videoEl) videoEl.pause();
}

// Resolve (nunca rejeita) quando há pelo menos um frame, em caso de erro ou ao fim de 4 s
function whenVideoReady() {
    return new Promise((resolve) => {
        if (!videoEl || videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            resolve();
            return;
        }
        const done = () => {
            clearTimeout(timer);
            videoEl.removeEventListener('loadeddata', done);
            videoEl.removeEventListener('error', done, true);
            resolve();
        };
        const timer = setTimeout(done, 4000);
        videoEl.addEventListener('loadeddata', done);
        videoEl.addEventListener('error', done, true);   // o erro de um <source> só se apanha na captura
    });
}

/* =========================================================
   Three.js: renderer, cena, câmara e luzes
   ========================================================= */
const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance"
});

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

// Configurações de cor e sombras
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.6;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
);

camera.position.set(0, 0, 1);
camera.lookAt(0, 0, 0);

// ---------- Luzes ----------
const ambient = new THREE.AmbientLight(0xD2B6A5, 0.8); // ligeiramente mais alta para compensar a luz removida
scene.add(ambient);

// Key light -> mais alta e inclinada, a apontar para a parte superior do modelo
const keyLight = new THREE.DirectionalLight(0x986853, 1);
keyLight.position.set(0, 12, 8);
keyLight.target.position.set(0, 0.4, 0); // alvo ligeiramente acima do centro
scene.add(keyLight.target);
keyLight.castShadow = true;
keyLight.shadow.mapSize.width = 1024;
keyLight.shadow.mapSize.height = 1024;
keyLight.shadow.camera.near = 0.9;
keyLight.shadow.camera.far = 1000;
keyLight.shadow.bias = -0.001;
scene.add(keyLight);

// Fill light-> vem de cima/trás, sem chegar à base
const fillLight = new THREE.DirectionalLight(0xD6B09A, 0.8);
fillLight.position.set(-5, 8, -3);
fillLight.target.position.set(0, 0.4, 0);
scene.add(fillLight.target);
scene.add(fillLight);

// Rim light mantém-se
const rimLight = new THREE.DirectionalLight(0xF2C7A5, 0.1);
rimLight.position.set(0, 10, -10);
scene.add(rimLight);
// Luz de centro: spot suave, apontada ao meio da folha
const centerLight = new THREE.SpotLight(0xF2D2BC, 0.6);
centerLight.position.set(0.677411, 1.5, 6); // x igual ao folhaGroup, à frente e ligeiramente acima
centerLight.target.position.set(0.677411, 0.2, 0); // ligeiramente acima do centro, longe da base
scene.add(centerLight.target);
centerLight.angle = 0.28;      // abertura do cone
centerLight.penumbra = 1;      // bordas totalmente difusas
centerLight.decay = 0;         // sem queda por distância, mais fácil de controlar
centerLight.distance = 0;
centerLight.castShadow = false;
scene.add(centerLight);

// Variáveis
let mixer = null;
let introAction = null;
const clock = new THREE.Clock();

const folhaGroup = new THREE.Group();
scene.add(folhaGroup);

// Ajuste de posição x
folhaGroup.position.x = -0.93; //Valor tirado do blender -0.655744
let folha = null;
let animTerminou = false;
let popAnim = false;
let popTime = 0;
let animationFrameId = null;

/* =========================================================
   Textura de vídeo aplicada ao modelo
   ========================================================= */
let videoTexture = null;

if (videoEl) {
    videoTexture = new THREE.VideoTexture(videoEl);
    videoTexture.colorSpace = THREE.SRGBColorSpace;
    videoTexture.flipY = false;   // as UVs de um .glb começam no topo (ao contrário das texturas normais)
} else {
    console.warn('[regras] <video id="regras-video"> não encontrado: a folha mantém a textura original.');
}

function makeVideoMaterial(original) {
    if (VIDEO_UNLIT) {
        const material = new THREE.MeshBasicMaterial({
            map: videoTexture,
            side: original.side,
            transparent: original.transparent,
            opacity: original.opacity,
            toneMapped: false          // sem o filme do ACES por cima: as cores do vídeo ficam fiéis
        });
        material.name = original.name;
        if (original.map) original.map.dispose();
        original.dispose();
        return material;
    }

    original.map = videoTexture;
    original.color.set(0xffffff);      // a cor do material multiplica a textura: branco = vídeo sem tingir
    original.needsUpdate = true;
    return original;
}

function applyVideoTexture(root) {
    const meshNames = [];
    const replaced = new Map();        // material original -> material novo (materiais partilhados só se trocam 1 vez)

    root.traverse((node) => {
        if (!node.isMesh) return;

        node.castShadow = true;
        node.receiveShadow = true;
        meshNames.push(`${node.name || '(sem nome)'} / ${[].concat(node.material).map(m => m.name || '(sem nome)').join(', ')}`);

        if (!videoTexture) return;

        const list = Array.isArray(node.material) ? node.material : [node.material];
        const next = list.map((material) => {
            const wanted = VIDEO_TARGETS.length === 0
                || VIDEO_TARGETS.includes(node.name)
                || VIDEO_TARGETS.includes(material.name);
            if (!wanted) return material;
            if (!replaced.has(material)) replaced.set(material, makeVideoMaterial(material));
            return replaced.get(material);
        });
        node.material = Array.isArray(node.material) ? next : next[0];
    });

    console.debug('[regras] meshes (mesh / material):', meshNames);
}

/* =========================================================
   Entrada da folha (animação do .glb + pop). Corre sempre que o pop-up abre
   ========================================================= */
function onIntroFinished() {
    animTerminou = true;
    popAnim = true;
    popTime = 0;
}

function playIntro() {
    if (!folha) return;   // o modelo ainda está a carregar: entra assim que chegar

    animTerminou = false;
    popAnim = false;
    popTime = 0;
    mouseNeedsRaycast = true;

    targetRotation.x = targetRotation.y = 0;
    currentRotation.x = currentRotation.y = 0;
    folhaGroup.rotation.set(0, 0, 0);
    folha.scale.setScalar(BASE_SCALE);

    if (introAction) {
        introAction.reset();
        introAction.play();
        mixer.update(0);   // aplica já a pose inicial (evita um frame com a folha na pose final)
    } else {
        onIntroFinished();
    }

    if (videoEl) {
        if (videoEl.readyState > 0) videoEl.currentTime = 0;
        playVideo();
    }
    startBounce();
    renderer.render(scene, camera);
}

/* =========================================================
   Controlo Rato / Toque
   ========================================================= */
const mouse = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
let mouseNeedsRaycast = true;
let touchPointerId = null;

const targetRotation = { x: 0, y: 0 };
const currentRotation = { x: 0, y: 0 };

function canInteract() {
    return isOpen && !isClosing && animTerminou && !!folha;
}

function pointerToNDC(event) {
    const bounds = canvas.getBoundingClientRect();
    mouse.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
    );
}

function hitsSheet(event) {
    pointerToNDC(event);
    raycaster.setFromCamera(mouse, camera);
    return raycaster.intersectObject(folha, true).length > 0;
}

function onMouseMove(event) {
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
    mouseNeedsRaycast = true;
}

window.addEventListener('mousemove', onMouseMove, { passive: true });

// Toque: arrastar o dedo sobre a folha inclina-a (igual ao hover do rato)
function onTouchPointerDown(event) {
    if (event.pointerType !== 'touch' || !canInteract()) return;
    if (!hitsSheet(event)) return;

    event.preventDefault();
    touchPointerId = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    mouseNeedsRaycast = true;
}

function onTouchPointerMove(event) {
    if (event.pointerType !== 'touch' || event.pointerId !== touchPointerId) return;

    pointerToNDC(event);
    mouseNeedsRaycast = true;
}

function stopTouchDrag(event) {
    if (event.pointerId !== touchPointerId) return;

    touchPointerId = null;
    if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
    }
}

// Clicar na folha já não fecha o pop-up (só o "?" o faz). O toque só serve para inclinar a folha.
canvas.addEventListener('pointerdown', onTouchPointerDown);
canvas.addEventListener('pointermove', onTouchPointerMove);
canvas.addEventListener('pointerup', stopTouchDrag);
canvas.addEventListener('pointercancel', stopTouchDrag);

// Teclado: Esc também fecha (alternativa ao "?"), a qualquer momento, mesmo com a folha ainda a voar
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen && !isClosing) closeSheet();
});

/* =========================================================
   Abrir / fechar o pop-up
   ========================================================= */
function closeSheet() {
    if (!isOpen || isClosing) return;
    isClosing = true;

    stopBounce();                      // acaba o salto atual e fica quieto
    setHelpState(false);
    popupOverlay.classList.add('fechando');   // folha + layer escura desaparecem juntas (fade do overlay)

    // 1.ª vez: mostra o loading enquanto a cena 1 não está pronta (antes estava ligado ao clique na cruz)
    const firstTime = !window.storyStarted;
    if (firstTime && typeof showLoadingUntilSceneReady === 'function') {
        showLoadingUntilSceneReady();
    }

    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
        popupOverlay.style.display = 'none';
        isOpen = false;
        isClosing = false;
        stopLoop();                    // sem pop-up não há nada a desenhar nem vídeo a descodificar
        pauseVideo();

        // 1.ª vez: a história começa a tocar logo. Mais tarde: retoma se estava a tocar. Nunca mostra play/pause.
        if (firstTime) {
            if (typeof startStoryAfterPopup === 'function' && !window.storyStarted) {
                window.storyStarted = true;
                startStoryAfterPopup();
            }
        } else if (typeof resumeStoryAfterPopup === 'function') {
            resumeStoryAfterPopup();
        }
    }, FADE_MS);
}

function openSheet() {
    if (isOpen || !folha) return;
    isOpen = true;

    // A história fica em pausa enquanto a folha está no ecrã (sem mostrar o ícone play/pause)
    if (typeof pauseStoryForPopup === 'function') pauseStoryForPopup();

    playIntro();                       // pose inicial + 1.º frame prontos antes de o overlay aparecer
    setHelpState(true);

    popupOverlay.style.display = '';
    void popupOverlay.offsetWidth;     // força o browser a registar o estado "escondido" para o fade-in correr
    popupOverlay.classList.remove('fechando');

    startLoop();
}

// O "?" é o único botão que abre e fecha o pop-up. Funciona em qualquer momento: mesmo com a folha ainda a voar
// (animação de entrada a meio) ou antes de o modelo 3D acabar de carregar.
function toggleSheet() {
    if (isClosing) return;   // a meio do fade-out: espera que acabe
    if (isOpen) closeSheet();
    else openSheet();
}

if (helpBtn) helpBtn.addEventListener('click', toggleSheet);

/* =========================================================
   Carregar o modelo (em paralelo com o vídeo, para não aparecer uma folha preta)
   ========================================================= */
const loader = new GLTFLoader();

Promise.all([loader.loadAsync(MODEL_URL), whenVideoReady()])
    .then(([gltf]) => {
        folha = gltf.scene;
        applyVideoTexture(folha);

        // Centralizar o modelo 3D
        const box = new THREE.Box3().setFromObject(folha);
        const center = box.getCenter(new THREE.Vector3());
        folha.position.sub(center);

        // Escala inicial
        folha.scale.setScalar(BASE_SCALE);
        folhaGroup.add(folha);

        // Animação de entrada (uma vez, fica na pose final)
        if (gltf.animations && gltf.animations.length > 0) {
            mixer = new THREE.AnimationMixer(folha);
            introAction = mixer.clipAction(gltf.animations[0]);
            introAction.setLoop(THREE.LoopOnce);
            introAction.clampWhenFinished = true;
            introAction.timeScale = 0.5;
            mixer.addEventListener('finished', onIntroFinished);
        }

        if (isOpen) playIntro();
    })
    .catch((error) => {
        console.error('Erro:', error);
        // Sem modelo não há folha em que clicar: não deixar a história presa atrás da layer escura
        closeSheet();
    });

/* =========================================================
   Loop de render (só corre com o pop-up aberto e a página visível)
   ========================================================= */
function startLoop() {
    if (animationFrameId !== null || !isOpen || document.hidden || mobileUnavailableQuery.matches) return;
    clock.getDelta();                  // descarta o tempo em que esteve parado
    animationFrameId = requestAnimationFrame(animate);
}

function stopLoop() {
    if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
    }
}

function onVisibilityChange() {
    if (document.hidden) {
        stopLoop();
        pauseVideo();
    } else if (isOpen && !mobileUnavailableQuery.matches) {
        startLoop();
        if (folha) playVideo();
    }
}
document.addEventListener('visibilitychange', onVisibilityChange);

function onDisplayModeChange() {
    if (mobileUnavailableQuery.matches) {
        stopLoop();
        pauseVideo();
    } else if (isOpen && !document.hidden) {
        startLoop();
        if (folha) playVideo();
    }
}
mobileUnavailableQuery.addEventListener('change', onDisplayModeChange);

function animate() {
    if (!isOpen || document.hidden || mobileUnavailableQuery.matches) {
        animationFrameId = null;
        return;
    }

    animationFrameId = requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.1);

    if (mixer) {
        mixer.update(delta);
    }

    // Efeito Pop up
    if (popAnim && folha) {

        popTime += delta;

        let scale;
        let t;

        if (popTime < 0.25) {

            t = THREE.MathUtils.smootherstep(popTime / 0.25, 0, 1);
            scale = THREE.MathUtils.lerp(BASE_SCALE, 1.15, t);

        } else if (popTime < 0.50) {

            t = THREE.MathUtils.smootherstep((popTime - 0.25) / 0.25, 0, 1);
            scale = THREE.MathUtils.lerp(1.15, 1.08, t);

        } else if (popTime < 0.75) {

            t = THREE.MathUtils.smootherstep((popTime - 0.50) / 0.25, 0, 1);
            scale = THREE.MathUtils.lerp(1.08, BASE_SCALE, t);

        } else {

            scale = BASE_SCALE;
            popAnim = false;
        }

        folha.scale.setScalar(scale);

    }

    /* ---------------- Interação com o hover do rato  ---------------- */
    if (folha && animTerminou) {
        if (mouseNeedsRaycast) {
            raycaster.setFromCamera(mouse, camera);
            const intersects = raycaster.intersectObject(folha, true);

            if (intersects.length > 0) {
                const hit = intersects[0];
                const localPoint = hit.point.clone();
                folha.worldToLocal(localPoint);
                targetRotation.y = localPoint.x * TILT_STRENGTH;
                targetRotation.x = -localPoint.y * TILT_STRENGTH;
            } else {
                targetRotation.x = 0;
                targetRotation.y = 0;
            }

            mouseNeedsRaycast = false;
        }

        currentRotation.x = THREE.MathUtils.lerp(currentRotation.x, targetRotation.x, 0.03);
        currentRotation.y = THREE.MathUtils.lerp(currentRotation.y, targetRotation.y, 0.03);
        folhaGroup.rotation.x = currentRotation.x;
        folhaGroup.rotation.y = currentRotation.y;
    }

    renderer.render(scene, camera);

}

startLoop();

/* ----------------- Responsividade do modelo 3d ----------------- */
function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);
