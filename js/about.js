import * as THREE from 'three';
import { GLTFLoader } from 'addons/loaders/GLTFLoader.js';


const canvas = document.getElementById('folha'); // id da folha do html

/* ----------------- Configurações do Renderer ----------------- */
const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance"
});

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;


const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(// Camera: perspectiva com FOV de 45 graus, proporção da janela, plano próximo e plano distante
    45,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
);

camera.position.set(0, 0, 1);// Posição da câmera: ligeiramente acima e à frente do centro da cena, olhar para o centro
camera.lookAt(0, 0, 0);

// Luzes 
const ambient = new THREE.AmbientLight(0xD2B6A5, 0.8); // ligeiramente mais alta 
scene.add(ambient);

// Key light: mais alta e inclinada, a apontar para a parte superior do modelo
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

// Fill light: vem de cima/trás, sem chegar à base
const fillLight = new THREE.DirectionalLight(0xD6B09A, 0.8);
fillLight.position.set(-5, 8, -3);
fillLight.target.position.set(0, 0.4, 0);
scene.add(fillLight.target);
scene.add(fillLight);


const rimLight = new THREE.DirectionalLight(0xF2C7A5, 0.1);
rimLight.position.set(0, 10, -10);
scene.add(rimLight);
// Luz de centro: spot suave, apontada ao meio da folha
const centerLight = new THREE.SpotLight(0xF2D2BC, 0.6);
centerLight.position.set(0.677411, 1.5, 6); // x igual ao folhaGroup, à frente e ligeiramente acima
centerLight.target.position.set(0.677411, 0.2, 0); // ligeiramente acima do centro, longe da base
scene.add(centerLight.target);
centerLight.angle = 0.28;// abertura do cone
centerLight.penumbra = 1;// bordas totalmente difusas
centerLight.decay = 0;// sem queda por distância, mais fácil de controlar
centerLight.distance = 0;
centerLight.castShadow = false;
scene.add(centerLight);
// ---------- Variáveis ----------
let mixer;
const clock = new THREE.Clock();

const folhaGroup = new THREE.Group();
scene.add(folhaGroup);

// Ajuste de posição
folhaGroup.position.x = 0.8; //primeira posição inicial retirada do blender (set origin to geometry)0.677411

let folha;
let animTerminou = false;

// Variáveis para o efeito "pop" aumentar quando a folha estabiliza
let popAnim = false;
let popTime = 0;
//escala da folha (1 era como estava no blender, 1.3 é a escala inicial que se vê no ecrã)
const BASE_SCALE = 1.2;

/* ----------------- Controlo do Rato e Raycasting ----------------- */
//raycasting serve para detetar a posição do rato e a interseção com o modelo 3d da folha, para criar o efeito de inclinação
const mouse = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
let mouseNeedsRaycast = true;
let touchPointerId = null;

const targetRotation = {
     x: 0, y: 0 
    };
const currentRotation = {
     x: 0, y: 0 
    };

window.addEventListener('mousemove', (event) => {
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
    mouseNeedsRaycast = true;
}, { passive: true });
function onTouchPointerDown(event) {
    if (event.pointerType !== 'touch' || !animTerminou || !folha) return;

    const bounds = canvas.getBoundingClientRect();
    mouse.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
    );
    raycaster.setFromCamera(mouse, camera);
    if (raycaster.intersectObject(folha, true).length === 0) return;

    event.preventDefault();
    touchPointerId = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    mouseNeedsRaycast = true;
}
// Função para atualizar a posição do toque
function onTouchPointerMove(event) {
    if (event.pointerType !== 'touch' || event.pointerId !== touchPointerId) return;

    const bounds = canvas.getBoundingClientRect();
    mouse.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
    );
    mouseNeedsRaycast = true;
}
/* ----------------- Funções para Controlo de Toque ----------------- */
function stopTouchDrag(event) {
    if (event.pointerId !== touchPointerId) return;

    touchPointerId = null;
    if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
    }
}
// Adiciona os event listeners para toque
canvas.addEventListener('pointerdown', onTouchPointerDown);
canvas.addEventListener('pointermove', onTouchPointerMove);
canvas.addEventListener('pointerup', stopTouchDrag);
canvas.addEventListener('pointercancel', stopTouchDrag);
/* ----------------- Carrega o modelo ----------------- */
const loader = new GLTFLoader();

loader.load(
    './model/folha-about.glb', //caminho do modelo da folha .glb  (modelo do blender)

    (gltf) => {

        folha = gltf.scene;
        folha.traverse((node) => {

            if (node.isMesh) {
                node.castShadow = true;
                node.receiveShadow = true;
            }

        });

        //Centrar o modelo
        const box = new THREE.Box3().setFromObject(folha);
        const center = box.getCenter(new THREE.Vector3());

        folha.position.sub(center);
        folha.scale.setScalar(BASE_SCALE);//Escala 1.3
        folhaGroup.add(folha);

        /* ----------- Animação ----------- */
        if (gltf.animations && gltf.animations.length > 0) {

            mixer = new THREE.AnimationMixer(folha);
            const action = mixer.clipAction(gltf.animations[0]);

            action.setLoop(THREE.LoopOnce);
            action.clampWhenFinished = true;
            action.play();
            action.timeScale = 0.5;

            mixer.addEventListener('finished', () => {

                animTerminou = true;
                popAnim = true;
                popTime = 0;

            });

        } else {

            animTerminou = true;
            popAnim = true;
            popTime = 0;

        }

    },

    undefined,

    (error) => {
        console.error('Erro:', error);
    }

);

/* ----------- Loop ----------- */
let isVisible = true;
document.addEventListener('visibilitychange', () => {
    isVisible = !document.hidden;
});

function animate() {

    requestAnimationFrame(animate);

    if (!isVisible) return;

    const delta = Math.min(clock.getDelta(), 0.1);

    if (mixer) {
        mixer.update(delta);
    }

    /* ------ Efeito "pop" ------ */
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

    /*------------------ Interação do Hover ------------------*/
    if (folha && animTerminou) {
        //só faz raycast se o rato se moveu ou se o touch se moveu (desktop e tablet)
        if (mouseNeedsRaycast) {
            // Lança um "laser/raios matemáticos" invisível da câmara na direção das coordenadas do rato no ecrã
            //detetar objetos num espaço virtual 3D, como a folha, e calcular a interseção com o rato
            raycaster.setFromCamera(mouse, camera);
            const intersects = raycaster.intersectObject(folha, true);

            if (intersects.length > 0) {
                const hit = intersects[0]; //guarda o primeiro ponto de contacto com a folha
                const localPoint = hit.point.clone(); //copia a posição 3d do toque
                folha.worldToLocal(localPoint); // converte a posição global para local, relativa à folha
                // Calcula a rotação desejada com base na posição local do ponto de toque (efeito de inclinação -> 0.7)
                targetRotation.y = localPoint.x * 0.7;
                targetRotation.x = -localPoint.y * 0.7;
            } else {
                // Se o rato não estiver a tocar na folha, volta posição inicial que é 0
                targetRotation.x = 0;
                targetRotation.y = 0;
            }
            // Desativa o aviso para não repetir o cálculo até o rato se mover outra vez
            mouseNeedsRaycast = false;
        }

        // Suavização da rotação da folha 3d
        // Faz a transição gradual entre a rotação atual e a rotação desejada -> 0.05 
        currentRotation.x = THREE.MathUtils.lerp(currentRotation.x, targetRotation.x, 0.05);
        currentRotation.y = THREE.MathUtils.lerp(currentRotation.y, targetRotation.y, 0.05);
        // Aplica os ângulos mais suaves à folha 3D
        folhaGroup.rotation.x = currentRotation.x;
        folhaGroup.rotation.y = currentRotation.y;
    }
    // Redesenha a folha 3d atualizada no ecrã
    renderer.render(scene, camera);

}

animate();

/* ----------------- Responsividade do modelo 3d ----------------- */
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});
