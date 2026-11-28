//Variáveis globais
let isPaused = true;     
let storyEnded = false; 
let hasStartedPlayback = false;
let storyActivated = false;     // já há uma cena ativa? Os controlos (N/S/W/E/D) só precisam disto: NÃO dependem de a história estar a tocar
let shoesExitActive = false;    // clicaram nos sapatos: a história ficou em pausa imediata e a página vai sair (ver "Sapatos da Dorothy")
//pop up instruções
const instructionsPopup = document.getElementById("popup-folha");
const TOTAL_ITEMS = document.querySelectorAll(".historia-item").length;//total de barras (10 cenas) na história
const barsContainer = document.getElementById("barras");
const startOverlay = document.getElementById("startOverlay");
const compassIndicator = document.getElementById("estado-atual");
const compassKeyTimeouts = new Map();
const storyControlTimeouts = new Map();

const storyItems = [];

let currentIndex = 0;
let currentMode = "default";
let displayedMode = "default";
let modeSwitchId = 0;
const audioFadeFrames = new WeakMap();

let rafId = null; // requestAnimationFrame ID para a animação da barra
let isSkipping = false;
let started = false;
// fades duração
const VIDEO_FADE_DURATION = 400;
const AUDIO_FADE_DURATION = 400;
const COMPASS_KEY_HIGHLIGHT_DURATION = 2000;

// "Seta para cima (N)" até este tempo (segundos) a barra conta como "no início" -> volta à barra anterior.
// Depois disto, N reinicia a barra atual.
const RESTART_THRESHOLD_SECONDS = 2;

// Tempo que o ícone fica visível depois de um play (para a animação play -> pause se ver)
const ICON_HOLD_AFTER_PLAY = 900;

/* ---------------- Navegação S / N: UMA casa de cada vez ----------------
   Depois de uma mudança de cena (S, N, avanço automático ou reinício), o S e o N ficam bloqueados:
   - até a cena nova estar realmente carregada e a tocar (ou pronta, se estiver em pausa);
   - e nunca menos de NAV_MIN_LOCK_MS depois de a cena nova arrancar.
   Assim carregar duas vezes seguidas no S (ou no N) nunca salta duas cenas.
   Os carregamentos extra que ficam ignorados não são guardados em fila. */
const NAV_MIN_LOCK_MS = 800;       // ajustar aqui se quiseres um intervalo maior/menor entre saltos
const NAV_LOCK_MAX_MS = 20000;     // segurança: o bloqueio nunca fica preso para sempre
let navLockActive = false;
let navLockMinUntil = 0;
let navLockToken = 0;
let navLockReleaseTimer = null;
let navLockSafetyTimer = null;

function beginNavLock() {
    navLockActive = true;
    navLockMinUntil = performance.now() + NAV_MIN_LOCK_MS;
    const token = ++navLockToken;
    clearTimeout(navLockReleaseTimer);
    clearTimeout(navLockSafetyTimer);
    navLockSafetyTimer = setTimeout(() => {
        if (token === navLockToken) navLockActive = false;
    }, NAV_LOCK_MAX_MS);
    return token;
}

// Só liberta se ainda for o bloqueio que este token abriu (um bloqueio mais recente nunca é libertado por um antigo)
function endNavLock(token) {
    if (token !== navLockToken) return;
    clearTimeout(navLockReleaseTimer);
    const remaining = Math.max(0, navLockMinUntil - performance.now());
    navLockReleaseTimer = setTimeout(() => {
        if (token !== navLockToken) return;
        navLockActive = false;
        clearTimeout(navLockSafetyTimer);
    }, remaining);
}

/* ---------------- Barra de progresso: escreve só quando se nota ----------------
   Antes escrevia a largura 60x por segundo (layout + pintura da barra com clip-path e mix-blend-mode
   por cima de um vídeo a tocar). Agora só escreve quando a barra muda de forma visível. */
const PROGRESS_MIN_STEP = 0.2;        // % mínima de mudança
const PROGRESS_MIN_INTERVAL = 100;    // ms mínimos entre escritas
let lastProgressValue = -1;
let lastProgressWrite = 0;


/* ---------------- [NOVO] Mini loading + freeze ---------------- */
const storyLoader = document.getElementById("story-loader");
const LOADER_SHOW_DELAY = 250;     // ms de espera antes de mostrar (evita piscar em cargas rápidas)
const LOADER_HIDE_GRACE = 120;     // ms antes de esconder (evita piscar entre duas cargas seguidas)
const LOADER_MAX_VISIBLE = 15000;  // segurança: nunca fica preso no ecrã
// "Carregamento decente" = vídeo com dados suficientes para continuar sem voltar a parar
const PLAYABLE_BUFFER_SECONDS = 3; // segundos de buffer à frente da posição atual
const PLAYABLE_MAX_WAIT = 8000;    // ms: segurança, nunca espera mais do que isto por um vídeo
const PLAYABLE_IDLE_LIMIT = 1500;  // ms sem chegarem mais dados com o vídeo parado -> deixa de esperar
const SEEK_SYNC_TIMEOUT = 6000;    // ms: máximo a esperar que um vídeo alinhe com o relógio da cena

// Há dispositivos onde o browser NÃO faz buffer com o vídeo parado (iPhone/iPad, qualquer browser em iOS,
// e modo "poupança de dados"). Nesses não se espera por buffer: o vídeo é reproduzido diretamente
// e o próprio browser trata do buffering (o loading continua a aparecer se encravar).
// Se noutro browser se detetar que não chegam dados com o vídeo parado, passa a false automaticamente.
const isIOSWebKit = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);   // iPadOS aparece como "Macintosh"
const saveDataOn = !!(navigator.connection && navigator.connection.saveData);
let canBufferWhilePaused = !isIOSWebKit && !saveDataOn;
let loaderPending = 0;
let loaderTimer = null;
let loaderVisible = false;
const frozenVideos = new Set();    // vídeos que o loading congelou (voltam a dar play quando o loading acaba)

function setLoaderVisible(visible) {
    loaderVisible = visible;
    // classe usada pelo CSS para esconder os botões play/pause enquanto o loading está a dar
    document.documentElement.classList.toggle("is-story-loading", visible);
    if (!storyLoader) return;
    storyLoader.classList.toggle("is-visible", visible);
    storyLoader.setAttribute("aria-hidden", String(!visible));
}

// O vídeo tem buffer suficiente para reproduzir sem voltar a parar?
function isVideoPlayable(video) {
    if (video.seeking) return false;
    if (video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return true;
    if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;

    const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
    const time = video.currentTime;
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) {
        if (time >= ranges.start(i) - 0.1 && time <= ranges.end(i) + 0.1) {
            const needed = Math.min(PLAYABLE_BUFFER_SECONDS, Math.max(0, duration - time - 0.1));
            return ranges.end(i) - time >= needed;
        }
    }
    return true;
}

// Até onde o vídeo já tem dados a partir da posição atual (segundos)
function getBufferedEnd(video) {
    const time = video.currentTime;
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) {
        if (time >= ranges.start(i) - 0.1 && time <= ranges.end(i) + 0.1) return ranges.end(i);
    }
    return 0;
}

// Espera até o vídeo ter buffer decente. Nunca rejeita e nunca espera "à toa":
// - dispositivos que não fazem buffer com o vídeo parado -> resolve logo;
// - se deixarem de chegar dados (PLAYABLE_IDLE_LIMIT) -> deixa de esperar e passa a tratar o dispositivo como acima;
// - no máximo espera PLAYABLE_MAX_WAIT.
function waitUntilPlayable(video) {
    return new Promise(resolve => {
        if (!canBufferWhilePaused || isVideoPlayable(video)) {
            resolve();
            return;
        }
        if (video.preload !== "auto") video.preload = "auto";

        const events = ["loadeddata", "canplay", "canplaythrough", "progress", "seeked", "timeupdate"];
        let maxTimer = null;
        let idleTimer = null;
        let lastEnd = getBufferedEnd(video);
        let lastProgressAt = performance.now();

        const done = () => {
            clearTimeout(maxTimer);
            clearInterval(idleTimer);
            events.forEach(name => video.removeEventListener(name, check));
            video.removeEventListener("error", done);
            resolve();
        };
        const check = () => {
            if (isVideoPlayable(video)) {
                done();
                return;
            }
            const end = getBufferedEnd(video);
            if (end > lastEnd + 0.05) {
                lastEnd = end;
                lastProgressAt = performance.now();
            }
        };

        events.forEach(name => video.addEventListener(name, check));
        video.addEventListener("error", done);
        maxTimer = setTimeout(done, PLAYABLE_MAX_WAIT);

        idleTimer = setInterval(() => {
            check();
            const hasFirstFrame = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
            if (hasFirstFrame && performance.now() - lastProgressAt > PLAYABLE_IDLE_LIMIT) {
                // O browser não está a descarregar com o vídeo parado: não vale a pena esperar
                canBufferWhilePaused = false;
                done();
            }
        }, 250);
    });
}

// Vídeos da cena atual (o default é o "relógio" da cena; mais o do modo atual/mostrado)
function getActiveSceneVideos() {
    const item = storyItems[currentIndex];
    if (!item) return [];
    const videos = getVideos(item);
    return [...new Set([
        videos.default,
        getModeVideo(videos, currentMode),
        getModeVideo(videos, displayedMode)
    ].filter(Boolean))];
}

// FREEZE: pára os vídeos que estão a reproduzir (o frame fica congelado no ecrã) e mantém o loading
// até todos terem buffer decente. Depois, quando já não há nenhum loading pendente, voltam a dar play.
function holdPlayback(candidates) {
    if (!canBufferWhilePaused) return;   // nestes dispositivos pausar não ajuda: o browser trata do buffering
    const playing = candidates.filter(video => !video.paused && !video.ended);
    if (!playing.length) return;

    playing.forEach(video => {
        video.pause();
        frozenVideos.add(video);
    });
    trackLoading(Promise.all(playing.map(waitUntilPlayable))).catch(() => {});
}

// Chamado quando o loading aparece: congela o que estiver a reproduzir
function freezeSceneForLoading() {
    if (isPaused || storyEnded) return;
    holdPlayback(getActiveSceneVideos());
}

// Chamado quando já não há nenhum loading pendente: retoma o que foi congelado
function resumeFrozenVideos() {
    const toPlay = [...frozenVideos];
    frozenVideos.clear();

    const item = storyItems[currentIndex];
    if (!item || isPaused || storyEnded || isSkipping) return;

    toPlay.forEach(video => {
        if (!item.contains(video)) return;   // era de uma cena que já saiu
        if (video.paused && !video.ended) video.play().catch(() => {});
    });
}

// Envolve uma promise: enquanto estiver pendente (e passar o delay), o loading aparece e a cena congela.
// Devolve a mesma promise (resultado e erros inalterados), por isso os try/catch existentes continuam iguais.
function trackLoading(promise) {
    // A sair pelos sapatos: nenhum loading (nem congelar/retomar vídeos) até a página mudar
    if (shoesExitActive) return Promise.resolve(promise);

    loaderPending++;
    if (loaderPending === 1) {
        clearTimeout(loaderTimer);
        loaderTimer = setTimeout(() => {
            setLoaderVisible(true);
            freezeSceneForLoading();
        }, LOADER_SHOW_DELAY);
    }

    let finished = false;
    let safetyTimer = null;
    const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(safetyTimer);
        loaderPending = Math.max(0, loaderPending - 1);
        if (loaderPending === 0) {
            clearTimeout(loaderTimer);
            resumeFrozenVideos();
            loaderTimer = setTimeout(() => setLoaderVisible(false), LOADER_HIDE_GRACE);
        }
    };
    safetyTimer = setTimeout(finish, LOADER_MAX_VISIBLE);

    return Promise.resolve(promise).finally(finish);
}


function selectStoryControl(key) {
    document.querySelectorAll(".story-direction-button").forEach(button => {
        button.classList.toggle("is-selected", button.dataset.storyKey === key);
    });
}

function highlightStoryControlTemporarily(key) {
    const button = document.querySelector(`.story-direction-button[data-story-key="${key}"]`);
    if (!button) return;

    button.classList.add("is-temporarily-active");
    clearTimeout(storyControlTimeouts.get(key));

    storyControlTimeouts.set(key, setTimeout(() => {
        button.classList.remove("is-temporarily-active");
        storyControlTimeouts.delete(key);
    }, COMPASS_KEY_HIGHLIGHT_DURATION));
}


// Mantém os botões do tablet iguais à bússola:
// W = livro, E = filme, D = default
function syncStoryControlsWithCompass(mode) {
    const key = mode === "book" ? "w"
        : mode === "movie" ? "e"
        : "d";

    selectStoryControl(key);
}

function updateCompassMode(mode) {
    syncStoryControlsWithCompass(mode);

    if (!compassIndicator) return;

    compassIndicator.dataset.mode = mode;
}
// Função para destacar temporariamente a tecla do compasso correspondente 
function highlightCompassKeyTemporarily(key) {
    const compassKey = compassIndicator?.querySelector(`[data-compass-key="${key}"]`);
    const compassDirection = compassKey?.closest(".direcao");
    if (!compassKey || !compassDirection) return;

    compassKey.classList.add("is-temporarily-active");
    compassDirection.classList.add("is-temporarily-active");
    clearTimeout(compassKeyTimeouts.get(key));

    compassKeyTimeouts.set(key, setTimeout(() => {
        compassKey.classList.remove("is-temporarily-active");
        compassDirection.classList.remove("is-temporarily-active");
        compassKeyTimeouts.delete(key);
    }, COMPASS_KEY_HIGHLIGHT_DURATION));
}



/* ------------ Obter os 3 vídeos de uma barra/cena (video default, video filme e video livro) ------------ */

function getVideos(item) {

    if (!item) {
        return {
            default: null,
            book: null,
            movie: null
        };
    }

    return {
        default: item.querySelector(".video-default"),
        book: item.querySelector(".video-livro"),
        movie: item.querySelector(".video-filme")
    };
}


/* Esconde por completo os vídeos de uma cena, SEM transição.
   (Sem "transition: none" um CSS com transição de opacidade faria um fade-out de 400 ms
   e o frame de uma cena inativa ficava visível nesse intervalo.) */
function hideSceneVideos(item) {
    if (!item) return;
    const videos = getVideos(item);
    [videos.default, videos.book, videos.movie].forEach(video => {
        if (!video) return;
        video.style.transition = "none";
        video.style.opacity = "0";
        video.style.zIndex = "1";
    });
}

/* ------------ Irregularidade visual das barras/Tijoloes (forma, tamanho e textura aleatórios) ------------ */
const TOTAL_TEXTURAS = 4; // nº de texturas disponíveis -> classes .bar--textura-1 a .bar--textura-5
// width variações
const VARIACAO_LARGURA_MIN = 0.5; 
const VARIACAO_LARGURA_MAX = 1; 

// height variações
const VARIACAO_ALTURA_MIN = 1; 
const VARIACAO_ALTURA_MAX = 1.6; 

function randomBetween(min, max) {
    return Math.random() * (max - min) + min;
}

function criarContornoAleatorio() {
    const sampleCount = 96; // número de pontos amostrados ao longo do contorno
    const phase = randomBetween(0, Math.PI * 2); // fase aleatória para variação de forma
    const points = Array.from({ length: sampleCount }, (_, index) => {
        const angle = (index / sampleCount) * Math.PI * 2;
        const cosine = Math.cos(angle);
        const sine = Math.sin(angle);
        const xBase = Math.sign(cosine) * Math.pow(Math.abs(cosine), 0.42);
        const yBase = Math.sign(sine) * Math.pow(Math.abs(sine), 0.42);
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

    const firstPoint = points[0];
    const pathCommands = [`M ${firstPoint.x} ${firstPoint.y}`];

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

    return pathCommands.join(" ") + " Z";
}
// Função para aplicar tamanho e textura aleatórios a uma barra
function aplicarTamanhoETexturaAleatorios(bar) {

    // Tamanho base tal como o CSS o calculou (var(--bar-width) / var(--bar-height))
    const estiloAtual = getComputedStyle(bar);
    const larguraBase = parseFloat(estiloAtual.width);
    const alturaBase = parseFloat(estiloAtual.height);

    // Largura e altura aleatórias, a partir do tamanho base, com intervalos independentes
    bar.style.width =
        `${larguraBase * randomBetween(VARIACAO_LARGURA_MIN, VARIACAO_LARGURA_MAX)}px`;

    bar.style.height =
        `${alturaBase * randomBetween(VARIACAO_ALTURA_MIN, VARIACAO_ALTURA_MAX)}px`;

    // Textura aleatória entre 1 e TOTAL_TEXTURAS
    const texturaEscolhida = Math.floor(Math.random() * TOTAL_TEXTURAS) + 1;
    bar.classList.add(`bar--textura-${texturaEscolhida}`);
}

const clipPathNamespace = "http://www.w3.org/2000/svg";
const clipPathSvg = document.createElementNS(clipPathNamespace, "svg");
const clipPathDefs = document.createElementNS(clipPathNamespace, "defs");
clipPathSvg.setAttribute("aria-hidden", "true");
clipPathSvg.setAttribute("focusable", "false");
clipPathSvg.style.position = "absolute";
clipPathSvg.style.width = "0";
clipPathSvg.style.height = "0";
clipPathSvg.appendChild(clipPathDefs);
document.body.prepend(clipPathSvg);


/* ---------------------------- Estado inicial: só a cena 1 pode ser vista ------------------------- */
// Esconde todas as cenas exceto a primeira, e esconde todos os vídeos exceto o default da primeira cena
document.querySelectorAll(".historia-item").forEach((item, i) => {
    if (i === 0) return;
    hideSceneVideos(item);
    item.style.visibility = "hidden";
});

/* ------------ Criação das barras de progressão na história yellow brick road :) ------------ */
//total de 10 barras 
for (let i = 0; i < TOTAL_ITEMS; i++) {

    const item = document.getElementById(`item-${i}`);

    if (!item) {
        console.warn(`Não foi encontrado #item-${i}`);
        continue;
    }

    storyItems.push(item);

    const bar = document.createElement("div");
    bar.className = "bar";

    const fill = document.createElement("div");
    fill.className = "bar__fill";

    const clipPath = document.createElementNS(clipPathNamespace, "clipPath");
    const outline = document.createElementNS(clipPathNamespace, "path");
    const clipPathId = `bar-outline-${i}`;
    clipPath.id = clipPathId;
    clipPath.setAttribute("clipPathUnits", "objectBoundingBox");
    outline.setAttribute("d", criarContornoAleatorio());
    clipPath.appendChild(outline);
    clipPathDefs.appendChild(clipPath);
    bar.style.clipPath = `url(#${clipPathId})`;

    bar.appendChild(fill);
    barsContainer.appendChild(bar);

    // Aplicar tamanho e textura aleatórios a esta barra
    aplicarTamanhoETexturaAleatorios(bar);
}

const barEls = document.querySelectorAll(".bar");
const barFills = document.querySelectorAll(".bar__fill");


/* ------------ Fade de transição dos audios dos videos ------------ */

function fadeAudio(video, targetVolume, duration = AUDIO_FADE_DURATION) {

    if (!video) return;

    const previousFrame = audioFadeFrames.get(video);
    if (previousFrame !== undefined) {
        cancelAnimationFrame(previousFrame);
    }

    if (duration <= 0) {
        video.volume = targetVolume;
        audioFadeFrames.delete(video);
        return;
    }

    const startVolume = video.volume;
    const startTime = performance.now();

    function animateAudio(now) {

        const elapsed = now - startTime;
        const progress = Math.min(elapsed / duration, 1);

        // Ease in/out suave
        const eased =
            progress < 0.5
                ? 2 * progress * progress
                : 1 - Math.pow(-2 * progress + 2, 2) / 2;

        video.volume =
            startVolume +
            (targetVolume - startVolume) * eased;

        if (progress < 1) {
            audioFadeFrames.set(video, requestAnimationFrame(animateAudio));
        } else {
            video.volume = targetVolume;
            audioFadeFrames.delete(video);
        }
    }

    audioFadeFrames.set(video, requestAnimationFrame(animateAudio));
}


/*----------------- MOSTRAR VÍDEO + CONTROLAR ÁUDIO -----------------*/

function getModeVideo(videos, mode) {
    if (mode === "book") return videos.book;
    if (mode === "movie") return videos.movie;
    return videos.default;
}

function waitForVideoEvent(video, eventName, isReady = () => false) {
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            video.removeEventListener(eventName, onReady);
            video.removeEventListener("error", onError);
        };
        const onReady = () => {
            cleanup();
            resolve();
        };
        const onError = () => {
            cleanup();
            reject(new Error(`Falha ao carregar o vídeo: ${video.currentSrc || video.querySelector("source")?.src || "fonte desconhecida"}`));
        };

        video.addEventListener(eventName, onReady, { once: true });
        video.addEventListener("error", onError, { once: true });
        if (isReady()) onReady();
    });
}

// Pede o carregamento do vídeo UMA vez (o pré-carregador e a história partilham o mesmo pedido).
// Também põe preload="auto": com preload="none" o load() sozinho NÃO descarrega nada e o
// "loadeddata" nunca chegava (era o que deixava o loading a rodar ao carregar em W/E).
function kickVideoLoad(video) {
    if (window.StoryPreloader && StoryPreloader.requestLoad) {
        StoryPreloader.requestLoad(video);
        return;
    }
    if (video.preload !== "auto") video.preload = "auto";
    if (
        video.readyState === 0 &&
        video.networkState !== HTMLMediaElement.NETWORK_LOADING
    ) {
        video.load();
    }
}

function ensureVideoReady(video, eventName = "loadeddata") {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        return Promise.resolve();
    }

    const ready = waitForVideoEvent(
        video,
        eventName,
        () => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    );
    kickVideoLoad(video);
    return ready;
}

async function syncVideoToMaster(video, masterVideo) {
    if (video === masterVideo || !Number.isFinite(masterVideo.currentTime)) return;

    const duration = Number.isFinite(video.duration) ? video.duration : masterVideo.currentTime;
    const targetTime = Math.min(masterVideo.currentTime, Math.max(0, duration - 0.05));
    if (Math.abs(video.currentTime - targetTime) < 0.05) return;

    const seeked = waitForVideoEvent(video, "seeked");
    seeked.catch(() => {});   // evita "unhandled rejection" se o timeout ganhar a corrida
    video.currentTime = targetTime;
    // Nunca ficar preso a espera de um seek (ex.: ligação lenta ou posição ainda não descarregada).
    // Um erro real do vídeo continua a ser lançado, como antes.
    await Promise.race([seeked, wait(SEEK_SYNC_TIMEOUT)]);
}

async function seekVideoToEnd(video) {
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error("A duração do vídeo não está disponível.");
    }
    if (video.currentTime >= video.duration) return;

    const seeked = waitForVideoEvent(
        video,
        "seeked",
        () => !video.seeking && video.currentTime >= video.duration
    );
    video.currentTime = video.duration;
    await seeked;
}

function nextPaint() {
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

/* ---------- Auxiliares para trocar de cena sem "piscar" frames do vídeo errado ---------- */

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Como nextPaint(), mas nunca fica preso (ex.: separador em segundo plano, onde o rAF pára)
function nextPaintSafe() {
    return Promise.race([nextPaint(), wait(120)]);
}

// Carrega o vídeo (mesmo com preload="none") e espera que o 1.º frame exista
function loadVideo(video) {
    if (video.preload !== "auto") video.preload = "auto";
    return ensureVideoReady(video);
}

// Põe o vídeo no frame 0 e espera que o seek acabe (senão fica um frame antigo no ecrã)
async function seekToStart(video) {
    if (video.currentTime === 0 && !video.seeking) return;

    const seeked = waitForVideoEvent(video, "seeked").catch(() => {});
    if (video.currentTime !== 0) video.currentTime = 0;
    await Promise.race([seeked, wait(1500)]);
}

function isVideoAtEnd(video) {
    return video.ended || video.currentTime >= video.duration - 0.1;
}

// Plano B: se o salto direto não funcionar, avança o vídeo em velocidade acelerada até ao fim
function fastForwardToEnd(video) {
    return new Promise(resolve => {
        const previousRate = video.playbackRate;
        const maxWait = (video.duration - video.currentTime) / 8 * 1000 + 2000;
        let timeoutId;

        const finish = () => {
            clearTimeout(timeoutId);
            video.removeEventListener("ended", finish);
            video.playbackRate = previousRate;
            resolve();
        };

        video.addEventListener("ended", finish, { once: true });
        timeoutId = setTimeout(finish, maxWait);
        video.volume = 0;
        video.playbackRate = 8;
        video.play().catch(finish);
    });
}

// Leva o vídeo até ao fim e só resolve quando o último frame já está no ecrã
async function advanceVideoToEnd(video) {
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error("A duração do vídeo não está disponível.");
    }
    if (isVideoAtEnd(video)) return;

    // 1) saltar diretamente para o fim (com limite de espera)
    const seeked = waitForVideoEvent(video, "seeked").catch(() => {});
    video.currentTime = video.duration;
    await Promise.race([seeked, new Promise(resolve => setTimeout(resolve, 1500))]);

    // 2) se o salto não chegou ao fim, avançar de forma acelerada
    if (!isVideoAtEnd(video)) {
        await fastForwardToEnd(video);
    }

    await nextPaint();
}

async function showModeVideo(mode, fade = true) {
    const currentItem = storyItems[currentIndex];
    if (!currentItem) return;

    const videos = getVideos(currentItem);
    const masterVideo = videos.default;
    const activeVideo = getModeVideo(videos, mode);
    if (!activeVideo) {
        console.error(`Não foi encontrado o vídeo do modo "${mode}" na cena ${currentIndex + 1}.`);
        return;
    }

    const switchId = ++modeSwitchId;
    const previousVideo = getModeVideo(videos, displayedMode);

    try {
        // [ALTERADO] mostra o mini loading (e congela) se a troca de modo demorar
        await trackLoading((async () => {
            await ensureVideoReady(activeVideo);
            await syncVideoToMaster(activeVideo, masterVideo);
            if (!isPaused && !storyEnded) {
                // só continua com buffer decente no novo vídeo
                await waitUntilPlayable(activeVideo);
                // o vídeo principal pode ter sido congelado entretanto: volta a alinhar
                await syncVideoToMaster(activeVideo, masterVideo);
                await waitUntilPlayable(activeVideo);
            }
        })());

        if (switchId !== modeSwitchId) return;

        if (!isPaused) {
            // Se a cena ainda não tinha arrancado (livro/filme logo no início), arranca o relógio da cena (default)
            if (masterVideo !== activeVideo && masterVideo.paused && !masterVideo.ended && !storyEnded) {
                try {
                    await ensureVideoReady(masterVideo);
                    await masterVideo.play();
                } catch (error) {}
            }
            activeVideo.volume = 0;
            try {
                await activeVideo.play();
            } catch (error) {
                if (!(isPaused && error.name === "AbortError")) throw error;
            }
            if (!isPaused) await syncVideoToMaster(activeVideo, masterVideo);
        }

        if (switchId !== modeSwitchId) {
            if (activeVideo !== masterVideo && activeVideo !== getModeVideo(videos, currentMode)) {
                activeVideo.pause();
            }
            return;
        }

        const allVideos = [videos.default, videos.book, videos.movie].filter(Boolean);
        activeVideo.style.transition = `opacity ${fade ? VIDEO_FADE_DURATION : 0}ms ease-in-out`;
        activeVideo.style.zIndex = "2";

        if (fade) {
            activeVideo.style.opacity = "0";
            await new Promise(resolve => requestAnimationFrame(resolve));
            // Modo mudado outra vez durante este frame: esta mudança já foi cancelada, não revelar
            if (switchId !== modeSwitchId) return;
        }

        activeVideo.style.opacity = "1";
        if (fade) {
            fadeAudio(activeVideo, 1, AUDIO_FADE_DURATION);
        } else {
            activeVideo.volume = isPaused ? 0 : 1;
        }

        allVideos.forEach(video => {
            if (video === activeVideo) return;
            video.style.transition = `opacity ${fade ? VIDEO_FADE_DURATION : 0}ms ease-in-out`;
            video.style.opacity = "0";
            video.style.zIndex = "1";
            fadeAudio(video, 0, fade ? AUDIO_FADE_DURATION : 0);
        });

        if (fade) {
            await new Promise(resolve => setTimeout(resolve, VIDEO_FADE_DURATION));
        }

        if (switchId !== modeSwitchId) return;

        allVideos.forEach(video => {
            if (video !== activeVideo && video !== masterVideo) {
                video.pause();
            }
        });
        displayedMode = mode;
        // O vídeo do modo antigo já não está visível: deixa o pré-carregador libertá-lo se não for preciso
        if (window.StoryPreloader) StoryPreloader.refresh();
    } catch (error) {
        if (switchId !== modeSwitchId) return;
        console.error(`Não foi possível mudar para o modo "${mode}":`, error);
        if (previousVideo) {
            currentMode = displayedMode;
            document.documentElement.dataset.storyMode = displayedMode;
            updateCompassMode(displayedMode);
            currentItem.classList.toggle("w-pressed", displayedMode === "book");
            currentItem.classList.toggle("e-pressed", displayedMode === "movie");
        }
    }
}

/* ---------------------------- Iniciar todos os vídeos ---------------------------- */
async function startAllVideos(item) {

    if (!item) return;

    const videos = getVideos(item);
    const activeVideo = getModeVideo(videos, currentMode);
    const requiredVideos = [...new Set([videos.default, activeVideo].filter(Boolean))];
    const loadId = ++modeSwitchId;

    /* 1) Esconder TUDO já, sem transição: assim nunca aparece um frame
          do vídeo errado (default/filme) enquanto o do modo atual carrega */
    [videos.default, videos.book, videos.movie].forEach(video => {
        if (!video) return;
        video.pause();
        video.volume = 0;
        video.style.transition = "none";
        video.style.opacity = "0";
        video.style.zIndex = video === activeVideo ? "2" : "1";
    });

    try {
        // [ALTERADO] tudo o que pode demorar fica dentro do loading
        await trackLoading((async () => {
            /* 2) Carregar os vídeos necessários e pô-los no frame 0 (esperando pelo seek) */
            await Promise.all(requiredVideos.map(async video => {
                await loadVideo(video);
                await seekToStart(video);
            }));
            if (loadId !== modeSwitchId) return;

            /* 3) Esperar que o frame 0 esteja pintado e só então revelar APENAS o vídeo do modo atual */
            await nextPaintSafe();
            if (loadId !== modeSwitchId) return;

            activeVideo.style.opacity = "1";
            requiredVideos.forEach(video => {
                video.volume = video === activeVideo ? 1 : 0;
            });
            displayedMode = currentMode;

            /* 3b) [NOVO] o frame 0 fica congelado até haver buffer decente para continuar */
            if (!isPaused && !storyEnded) {
                await Promise.all(requiredVideos.map(waitUntilPlayable));
            }
        })());
        if (loadId !== modeSwitchId) return;

        if (!isPaused && !storyEnded) {
            try {
                await Promise.all(requiredVideos.map(video => video.play()));
            } catch (error) {
                if (!(isPaused && error.name === "AbortError")) throw error;
            }
            if (isPaused || storyEnded) {
                requiredVideos.forEach(video => video.pause());
            }
        }
    } catch (error) {
        if (loadId === modeSwitchId) {
            console.error(`Não foi possível preparar a cena ${currentIndex + 1}:`, error);
        }
    }
}

/* Seta para baixo (S) na ÚLTIMA cena: carrega (se preciso) e leva os vídeos ao último frame, e só depois o revela.
   Assim o ecrã final nunca fica em branco nem num frame intermédio,
   mesmo que o S seja carregado mal a cena acabou de chegar. */
async function skipToEndOfScene(item) {
    if (!item) return;
    const videos = getVideos(item);
    const activeVideo = getModeVideo(videos, currentMode);
    const toSeek = [...new Set([videos.default, activeVideo].filter(Boolean))];

    toSeek.forEach(video => {
        video.volume = 0;
        video.pause();
    });

    const work = Promise.all(toSeek.map(async video => {
        await loadVideo(video);
        const target = Math.max(0, video.duration - 0.05);   // um bocadinho antes do fim exato (evita bugs de 'ended')
        if (Math.abs(video.currentTime - target) > 0.01) {
            const seeked = waitForVideoEvent(video, "seeked").catch(() => {});
            video.currentTime = target;
            await Promise.race([seeked, wait(1500)]);
        }
    })).then(() => nextPaintSafe()).catch(error => {
        console.error("Não foi possível ir para o fim da última cena:", error);
    });

    // [ALTERADO] mostra o mini loading enquanto vai para o fim da última cena
    await trackLoading(Promise.race([work, wait(SCENE_PREPARE_TIMEOUT)]));

    [videos.default, videos.book, videos.movie].forEach(video => {
        if (!video) return;
        video.style.transition = "none";
        video.style.opacity = video === activeVideo ? "1" : "0";
        video.style.zIndex = video === activeVideo ? "2" : "1";
    });
}

/* Fade-out de todos os vídeos da cena que sai (seja qual for o que está visível) */
function fadeOutScene(item) {
    if (!item) return;
    const videos = getVideos(item);
    [videos.default, videos.book, videos.movie].forEach(video => {
        if (!video) return;
        video.style.transition = `opacity ${VIDEO_FADE_DURATION}ms ease-in-out`;
        video.style.opacity = "0";
        fadeAudio(video, 0, AUDIO_FADE_DURATION);
    });
}

/* PRÉ-PREPARAR UMA CENA (ainda invisível) enquanto a atual faz o fade-out.
   Carrega o default + o vídeo do modo atual e deixa-os no frame 0. */

const SCENE_PREPARE_TIMEOUT = 4000;

let pendingSceneIndex = -1;   // cena que está a ser preparada (o pré-carregador nunca a liberta a meio)

function prepareScene(index) {
    const item = storyItems[index];
    if (!item || index === currentIndex) return Promise.resolve();
    pendingSceneIndex = index;

    const videos = getVideos(item);
    const activeVideo = getModeVideo(videos, currentMode);
    const requiredVideos = [...new Set([videos.default, activeVideo].filter(Boolean))];

    [videos.default, videos.book, videos.movie].forEach(video => {
        if (!video) return;
        video.pause();
        video.volume = 0;
        video.style.transition = "none";
        video.style.opacity = "0";
        video.style.zIndex = "1";
    });

    const work = Promise.all(requiredVideos.map(async video => {
        await loadVideo(video);
        await seekToStart(video);
    })).catch(error => {
        console.error(`Não foi possível pré-carregar a cena ${index + 1}:`, error);
    });

    // Nunca bloquear a navegação mais do que SCENE_PREPARE_TIMEOUT
    // [ALTERADO] mostra o mini loading ao avançar/recuar na história
    return trackLoading(Promise.race([work, wait(SCENE_PREPARE_TIMEOUT)])).finally(() => {
        if (pendingSceneIndex === index) pendingSceneIndex = -1;
    });
}

/* PARAR OS VÍDEOS DE UMA BARRA */

function stopAllVideos(item, reset = true) {

    if (!item) return;

    const videos = getVideos(item);

    const allVideos = [
        videos.default,
        videos.book,
        videos.movie
    ];

    allVideos.forEach(video => {

        if (!video) return;

        video.pause();

        /* Garantir que o áudio fica desligado quando a cena deixa de estar ativa */
        video.volume = 0;

        // Só faz seek se for preciso (cada seek num vídeo carregado obriga a descodificar de novo)
        if (reset && video.currentTime !== 0) {
            try {
                video.currentTime = 0;
            } catch (error) {}
        }
    });
}


/* DEFINIR O MODO (livro/default/filme) */

function setMode(mode) {

    const currentItem = storyItems[currentIndex];

    if (!currentItem) return;

    currentMode = mode;
    document.documentElement.dataset.storyMode = mode;
    updateCompassMode(mode);
    prepareItemVideos(currentIndex);


    /* DEFAULT modo*/

    if (mode === "default") {

        currentItem.classList.remove(
            "w-pressed",
            "e-pressed"
        );

        showModeVideo("default", true);

        return;
    }


    /* LIVRO modo */

    if (mode === "book") {

        currentItem.classList.add("w-pressed");
        currentItem.classList.remove("e-pressed");

        showModeVideo("book", true);

        return;
    }


    /* FILME modo */

    if (mode === "movie") {

        currentItem.classList.add("e-pressed");
        currentItem.classList.remove("w-pressed");

        showModeVideo("movie", true);

        return;
    }
}


/* OBTER O VÍDEO PRINCIPAL / MASTER */

function getMasterVideo(item) {
    if (!item) return null;
    /* O Default é usado como referência temporal para a barra e para terminar a cena.*/
    return item.querySelector(".video-default");
}


/* PREPARAR UMA BARRA */

function activateItem(index, { keepMode = false } = {}) {

    cancelAnimationFrame(rafId);
    lastProgressValue = -1;   // a barra da cena nova volta a escrever logo no primeiro frame

    currentIndex = index;
    storyActivated = true;

    // Resetar para default apenas se estivermos a iniciar a história no primeiro tijolo amarelo
    // (keepMode: voltar/reiniciar uma cena mantém o modo livro/filme em que estamos)
    if (index === 0 && !keepMode) {
        currentMode = "default";
        updateCompassMode("default");
    }

    // Assegurar que os vídeos desta cena (e da próxima) são carregados
    prepareItemVideos(index);


    /* ATUALIZAR ESTADO DAS BARRAS */

    storyItems.forEach((item, i) => {

        if (!item) return;

        item.classList.toggle(
            "active",
            i === index
        );

        // Só a cena ativa é visível; as outras ficam totalmente escondidas
        item.style.visibility = i === index ? "" : "hidden";

        // Limpar as classes de teclado das cenas inativas
        if (i !== index) {
            item.classList.remove(
                "w-pressed",
                "e-pressed"
            );
        }

        /* OUTRAS BARRAS */

        if (i !== index) {

            stopAllVideos(
                item,
                true
            );

            const videos = getVideos(item);

            [
                videos.default,
                videos.book,
                videos.movie
            ].forEach(video => {

                if (!video) return;

                video.style.transition = "none";
                video.style.opacity = "0";
                video.style.zIndex = "1";
                video.volume = 0;
            });
        }


        /* BARRAS */

        const bar = barEls[i];

        if (!bar) return;

        /*  CENA ANTERIOR / CONCLUÍDA */

        if (i < index) {

            bar.classList.remove("active");
            bar.classList.add("completed");

            bar.classList.toggle(
                "shift-right",
                i % 2 === 0
            );

            bar.classList.toggle(
                "shift-left",
                i % 2 !== 0
            );

            barFills[i].style.width = "100%";
        }

        /* CENA ATUAL */

        else if (i === index) {

            bar.classList.remove("completed");
            bar.classList.add("active");

            if (i % 2 === 0) {

                bar.classList.add("shift-right");
                bar.classList.remove("shift-left");

            } else {

                bar.classList.add("shift-left");
                bar.classList.remove("shift-right");
            }

            barFills[i].style.transition = "none";
            barFills[i].style.width = "0%";
        }

        /* CENA FUTURA */

        else {

            bar.classList.remove(
                "active",
                "completed",
                "shift-left",
                "shift-right"
            );

            barFills[i].style.width = "0%";
        }
    });


    /* CENA ATUAL */

    const currentItem = storyItems[index];

    if (!currentItem) return;

    const videos = getVideos(currentItem);

    // S/N ficam bloqueados até esta cena estar mesmo pronta (e nunca menos de NAV_MIN_LOCK_MS)
    const navToken = beginNavLock();
    startAllVideos(currentItem).finally(() => endNavLock(navToken));

    if (currentMode === "book") {
        currentItem.classList.add("w-pressed");
        currentItem.classList.remove("e-pressed");
    } else if (currentMode === "movie") {
        currentItem.classList.add("e-pressed");
        currentItem.classList.remove("w-pressed");
    } else {
        currentItem.classList.remove("w-pressed", "e-pressed");
    }


    /* QUANDO O DEFAULT TERMINAR */

    const masterVideo = getMasterVideo(currentItem);

    if (masterVideo) {

        masterVideo.onended = () => {
            goToNext();
        };
    }


    /* INICIAR A BARRA */

    updateProgress();
}


/* ATUALIZAR BARRA */

function updateProgress() {

    const currentItem =
        storyItems[currentIndex];

    if (!currentItem) return;

    const masterVideo =
        getMasterVideo(currentItem);

    if (
        masterVideo &&
        Number.isFinite(masterVideo.duration) &&
        masterVideo.duration > 0
    ) {

        const progress = Math.min(
            (masterVideo.currentTime / masterVideo.duration) * 100,
            100
        );

        // Só escreve a largura quando a barra muda de forma visível (ver PROGRESS_MIN_STEP)
        const now = performance.now();
        if (
            Math.abs(progress - lastProgressValue) >= PROGRESS_MIN_STEP &&
            now - lastProgressWrite >= PROGRESS_MIN_INTERVAL
        ) {
            lastProgressValue = progress;
            lastProgressWrite = now;
            barFills[currentIndex].style.width = `${progress}%`;
        }
    }

    rafId =
        requestAnimationFrame(
            updateProgress
        );
}


/* AVANÇAR PARA A PRÓXIMA CENA */
function goToNext() {

    if (isSkipping || shoesExitActive) return;

    cancelAnimationFrame(rafId);

    if (barFills[currentIndex]) {
        barFills[currentIndex].style.width = "100%";
    }

    const next = currentIndex + 1;

    if (next < storyItems.length) {

        /* NÃO É A ÚLTIMA CENA: parar tudo e avançar normalmente */

        /* A cena atual fica no último frame enquanto a seguinte (invisível) é carregada */
        isSkipping = true;
        modeSwitchId++;
        prepareScene(next).then(() => {

        const currentItem = storyItems[currentIndex];

        if (currentItem) {

            const videos = getVideos(currentItem);

            [videos.default, videos.book, videos.movie].forEach(video => {
                if (!video) return;
                video.volume = 0;
            });

            stopAllVideos(currentItem, true); // aqui o reset a 0 está correto
        }
        isSkipping = false;
        activateItem(next);
        });

    } else {

        /* CHEGOU À ÚLTIMA CENA (10ª barra) A história fica parada, com o vídeo no último frame */

        finishStory();
    }
}

function finishStory() {
    // O "Try again" só pode aparecer no fim do vídeo da ÚLTIMA barra
    if (currentIndex !== storyItems.length - 1) return;

    storyEnded = true;
    isPaused = true;
    clearTimeout(hideButtonTimeout);

    const currentItem = storyItems[currentIndex];

    if (currentItem) {
        const videos = getVideos(currentItem);

        [videos.default, videos.book, videos.movie].forEach(video => {
            if (!video) return;
            video.pause();
            video.volume = 0;
        });
    }

    playPauseContainer.style.display = "";
    btnPlay.classList.add("fade-out");
    btnPause.classList.add("fade-out");
    btnTryAgain.classList.remove("fade-out");

    // A história acabou: mantém a cena 1 carregada para o "Try again" ser instantâneo
    if (window.StoryPreloader) StoryPreloader.warmScene(0);
}


/* Sai do estado final: esconde o "Try again" e volta ao modo de reprodução */
function leaveEndedState() {
    clearTimeout(hideButtonTimeout);
    storyEnded = false;
    isPaused = false;
    btnTryAgain.classList.add("fade-out");
    updatePlayPauseIcon();
    hideButtonTimeout = setTimeout(hideActiveButton, ICON_HOLD_AFTER_PLAY);
}


/* =========================================================
   N (seta para cima): reiniciar a barra atual OU voltar à anterior
   - a meio / a acabar a barra  -> reinicia a mesma barra
   - no início da barra         -> vai para a barra anterior
   ========================================================= */

function goToPrevious() {

    if (isSkipping) return;

    isSkipping = true;

    modeSwitchId++;   // cancela qualquer mudança de modo (livro/filme/default) ainda em curso
    fadeOutScene(storyItems[currentIndex]);

    cancelAnimationFrame(rafId);

    const currentItem =
        storyItems[currentIndex];

    /* Decidir o destino: início da barra -> anterior; caso contrário -> reiniciar esta */
    const masterVideo = getMasterVideo(currentItem);
    const elapsed = masterVideo ? masterVideo.currentTime : 0;
    const isAtStart = !storyEnded && elapsed <= RESTART_THRESHOLD_SECONDS;
    const targetIndex = isAtStart ? Math.max(currentIndex - 1, 0) : currentIndex;

    /* Se a história tinha acabado, sair do estado final (esconde o Try again) */
    if (storyEnded) leaveEndedState();


    /* ---------------------ESCONDER SUAVEMENTE A CENA ATUAL -------------*/

    if (currentItem) {

        const videos =
            getVideos(currentItem);

        const activeVideo =
            currentMode === "book"
                ? videos.book
                : currentMode === "movie"
                    ? videos.movie
                    : videos.default;


        /* -------------- FADE DE VÍDEO -------------*/

        if (activeVideo) {

            activeVideo.style.transition =
                `opacity ${VIDEO_FADE_DURATION}ms ease-in-out`;

            activeVideo.style.opacity =
                "0";


            /* ------------FADE DE ÁUDIO ----------*/

            fadeAudio(
                activeVideo,
                0,
                AUDIO_FADE_DURATION
            );
        }
    }


    /*--------BARRA  --------*/

    if (barFills[currentIndex]) {

        barFills[currentIndex].style.transition =
            `width ${VIDEO_FADE_DURATION}ms ease-in-out`;

        barFills[currentIndex].style.width =
            "0%";
    }


    /*-------------- MUDAR DE CENA ----------*/

    Promise.all([wait(VIDEO_FADE_DURATION), prepareScene(targetIndex)]).then(() => {

        /*
         * Garantir que os vídeos da cena anterior ficam em mute*/

        if (currentItem) {

            const videos =
                getVideos(currentItem);

            [
                videos.default,
                videos.book,
                videos.movie
            ].forEach(video => {

                if (!video) return;

                video.volume = 0;
            });

            stopAllVideos(
                currentItem,
                true
            );
        }


        activateItem(targetIndex, { keepMode: true });

        isSkipping = false;

    });
}


/* ---------- CONTROLOS DA HISTÓRIA ----------- */
/* Chaves internas (iguais às da bússola e dos botões do tablet):
     n = história anterior   (desktop: seta para cima)
     s = história seguinte   (desktop: seta para baixo)
     w = livro               (desktop: seta para a esquerda)
     e = filme               (desktop: seta para a direita)
     d = default             (desktop: tecla D)                   */

function handleStoryControl(key) {
    // Sem controlos a meio da saída pelos sapatos nem com o aviso "rodar o tablet" por cima
    if (shoesExitActive || isOrientationBlocked()) return;
    // Os controlos só precisam de haver uma cena ativa: funcionam com a história a tocar OU em pausa.
    // (Antes isto dependia de hasStartedPlayback, que só ficava true depois do 1.º play: era a dependência errada.)
    if (!storyActivated) return;
    // (o id "popup-folha" já não existe no HTML: o pop-up das instruções é o .popup-overlay)
    if (isInstructionsPopupOpen()) return;

    const currentItem =
        storyItems[currentIndex];

    if (!currentItem) return;
    if (["w", "e", "d"].includes(key) && isSkipping) return;

    // S e N: uma casa de cada vez. Enquanto a cena anterior não está pronta, o carregamento é ignorado
    // (nem fica em fila, nem acende a bússola).
    if ((key === "n" || key === "s") && (navLockActive || isSkipping)) return;
    if (["w", "e", "d"].includes(key)) {
        selectStoryControl(key);
    } else if (["n", "s"].includes(key)) {
        highlightStoryControlTemporarily(key);
    }

    /*---------- N = CENA ANTERIOR (seta para cima) --------*/

    if (key === "n") {
        highlightCompassKeyTemporarily(key);
        goToPrevious();

        return;
    }


    /*---------- S = CENA SEGUINTE (seta para baixo) ------*/

    if (key === "s") {

        highlightCompassKeyTemporarily(key);

        if (isSkipping) return;

        const nextIndex = currentIndex + 1;
        const isLastScene = nextIndex >= storyItems.length;

        if (isLastScene) {
            isSkipping = true;
            modeSwitchId++;
            cancelAnimationFrame(rafId);
            const lastSceneLockToken = beginNavLock();

            if (barFills[currentIndex]) {
                barFills[currentIndex].style.transition = `width ${VIDEO_FADE_DURATION}ms ease-in-out`;
                barFills[currentIndex].style.width = "100%";
            }

            const videos = getVideos(currentItem);
            const activeVideo = getModeVideo(videos, currentMode);
            const videosToSeek = [...new Set([videos.default, activeVideo].filter(Boolean))];

            // 1. Silenciar o áudio imediatamente
            videosToSeek.forEach(video => {
                video.volume = 0;
                video.pause();
            });

            // 2. Levar a cena ao último frame e só depois mostrar o estado final
            skipToEndOfScene(currentItem).then(() => {
                finishStory();
                isSkipping = false;
                endNavLock(lastSceneLockToken);
            });

            return;
        }

        isSkipping = true;
        modeSwitchId++;   // cancela qualquer mudança de modo (livro/filme/default) ainda em curso
        fadeOutScene(currentItem);

        cancelAnimationFrame(rafId);

        if (barFills[currentIndex]) {
            barFills[currentIndex].style.transition =
                `width ${VIDEO_FADE_DURATION}ms ease-in-out`;
            barFills[currentIndex].style.width = "100%";
        }

        const videos = getVideos(currentItem);

        const activeVideo =
            currentMode === "book"
                ? videos.book
                : currentMode === "movie"
                    ? videos.movie
                    : videos.default;

        /*--------- FADE DO VÍDEO + ÁUDIO (cenas normais) ---------*/

        if (activeVideo) {
            activeVideo.style.transition = `opacity ${VIDEO_FADE_DURATION}ms ease-in-out`;
            activeVideo.style.opacity = "0";
            fadeAudio(activeVideo, 0, AUDIO_FADE_DURATION);
        }

        Promise.all([wait(VIDEO_FADE_DURATION), prepareScene(nextIndex)]).then(() => {

            [videos.default, videos.book, videos.movie].forEach(video => {
                if (!video) return;
                video.volume = 0;
                video.pause();
                try {
                    video.currentTime = 0;
                } catch (error) {
                    // Ignorar
                }
            });

            isSkipping = false;
            activateItem(nextIndex);

        });

        return;
    }


    /*---------- W = LIVRO (seta para a esquerda) -------*/

    if (key === "w") {
        if (currentMode !== "book") setMode("book");
        return;
    }


    /* ----------- E = FILME (seta para a direita) ----------*/

    if (key === "e") {
        if (currentMode !== "movie") setMode("movie");
        return;
    }


    /* ----------- D = DEFAULT (tecla D) ----------*/

    if (key === "d") {
        if (currentMode !== "default") setMode("default");
        return;
    }
}


/* ---------- TECLADO (só desktop) ----------- */

// Tablet = os botões N/S/W/D/E estão visíveis (o CSS decide quando).
// Nesse caso o teclado é ignorado e só funcionam os botões.
function isTabletMode() {
    const controls = document.querySelector(".story-direction-controls");
    if (!controls) return false;

    const style = getComputedStyle(controls);
    return style.display !== "none" && style.visibility !== "hidden";
}

const KEY_TO_CONTROL = {
    arrowup: "n",      // história anterior
    arrowdown: "s",    // história seguinte
    arrowleft: "w",    // livro
    arrowright: "e",   // filme
    d: "d"             // default
};

document.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTabletMode()) return;

    const control = KEY_TO_CONTROL[(e.key || "").toLowerCase()];
    if (!control) return;

    if (e.key.startsWith("Arrow")) e.preventDefault();   // sem scroll da página
    handleStoryControl(control);
});

/* ---------- BOTÕES (tablet): N, S, W, D, E ----------- */
document.querySelectorAll(".story-direction-button").forEach((button) => {
    button.addEventListener("click", () => {
        handleStoryControl(button.dataset.storyKey);
    });
});


/*---------------- CARREGAR APENAS OS VÍDEOS DA CENA NECESSÁRIA ----------------*/
function prepareItemVideos(index) {
    const nextItem = storyItems[index + 1];

    // A cena seguinte carrega em segundo plano, mas nunca pode ser vista antes de ser ativada
    if (nextItem) {
        hideSceneVideos(nextItem);
        nextItem.style.visibility = "hidden";
    }

    // O pré-carregador decide, por prioridades, o que carregar (e o que libertar da memória)
    if (window.StoryPreloader) {
        StoryPreloader.warmAhead(index, currentMode);
    }
}

// Liga o pré-carregador à história. (Antes isto estava no fim do video-preloader.js, mas as funções
// com o mesmo nome deste ficheiro, que carrega depois, substituíam-nas e o pré-carregador nunca era chamado.)
if (window.StoryPreloader) {
    StoryPreloader.init({
        isPaused: () => isPaused,
        // vídeos que estão a tocar (para só pré-carregar mais quando estes já têm buffer)
        getPlaying: () => {
            const v = getVideos(storyItems[currentIndex]);
            return [v.default, getModeVideo(v, currentMode)].filter(Boolean);
        },
        // vídeos que NUNCA podem ser libertados: os da cena atual (todos os modos visíveis) e a cena em preparação
        getInUse: () => {
            const inUse = [...getActiveSceneVideos()];
            const pending = storyItems[pendingSceneIndex];
            if (pending) {
                const v = getVideos(pending);
                inUse.push(v.default, v.book, v.movie);
            }
            return inUse.filter(Boolean);
        }
    });
}

const playPauseContainer = document.getElementById("play-pause-container");
const btnPlay  = document.getElementById("botao-play");
const btnPause = document.getElementById("botao-pause");
const btnTryAgain = document.getElementById("botao-try-again");

let hideButtonTimeout = null;

// mostra o ícone correto consoante o estado atual play/pause
function updatePlayPauseIcon() {
    if (isPaused) {
        btnPlay.classList.remove("fade-out");
        btnPause.classList.add("fade-out");
    } else {
        btnPause.classList.remove("fade-out");
        btnPlay.classList.add("fade-out");
    }
}

// esconde ambos os ícones play/pause
function hideActiveButton() {
    btnPlay.classList.add("fade-out");
    btnPause.classList.add("fade-out");
}

// revela o botão certo ao clicar no ecrã; se estiver a reproduzir, esconde-o de novo pouco depois
function revealPlayPauseButton() {

    if (storyEnded || shoesExitActive) return;

    clearTimeout(hideButtonTimeout);
    updatePlayPauseIcon();

    if (!isPaused) {
        hideButtonTimeout = setTimeout(() => {
            hideActiveButton();
        }, 2000);
    }
}

//  play/pause -> Só é chamado ao clicar num dos botões (ou na tecla espaço)
function togglePlayPause() {

    if (storyEnded || shoesExitActive) return;

    clearTimeout(hideButtonTimeout);

    isPaused = !isPaused;
    if (!isPaused) {
        hasStartedPlayback = true;
    }

    const currentItem = storyItems[currentIndex];
    const videos = getVideos(currentItem);
    if (isPaused) {
        [videos.default, getModeVideo(videos, currentMode)]
            .filter((video, index, list) => video && list.indexOf(video) === index)
            .forEach(video => video.pause());
    } else {
        const toPlay = [videos.default, getModeVideo(videos, currentMode)]
            .filter((video, index, list) => video && list.indexOf(video) === index);

        const playAll = () => {
            if (isPaused || storyEnded || storyItems[currentIndex] !== currentItem) return;
            toPlay.forEach(video => {
                video.play().catch(error => {
                    console.error("Não foi possível retomar a reprodução:", error);
                });
            });
        };

        if (!canBufferWhilePaused || toPlay.every(isVideoPlayable)) {
            playAll();
        } else {
            // [ALTERADO] sem buffer decente: loading + ecrã congelado, e só arranca quando estiver pronto
            trackLoading(Promise.all(toPlay.map(async video => {
                await loadVideo(video);
                await waitUntilPlayable(video);
            })))
                .then(playAll)
                .catch(error => console.error("Não foi possível retomar a reprodução:", error));
        }
    }

    updatePlayPauseIcon();

    // Play/pause muda quanto se pode pré-carregar
    if (window.StoryPreloader) StoryPreloader.refresh();

    if (!isPaused) {
        hideButtonTimeout = setTimeout(() => {
            hideActiveButton();
        }, ICON_HOLD_AFTER_PLAY);
    }
}
// Reinicia a história desde o início, com a primeira barra ativa e o modo default
function restartStory() {
    if (shoesExitActive) return;
    clearTimeout(hideButtonTimeout);
    storyEnded = false;
    isPaused = false;
    hasStartedPlayback = true;
    isSkipping = false;
    currentMode = "default";
    updateCompassMode("default");

    btnTryAgain.classList.add("fade-out");
    playPauseContainer.style.display = "";
    updatePlayPauseIcon();

    activateItem(0);

    hideButtonTimeout = setTimeout(() => {
        hideActiveButton();
    }, ICON_HOLD_AFTER_PLAY);
}

/* ---------------- Ligação ao pop-up de instruções (howtoexplore.js) ---------------- */
let resumeAfterPopup = false;   // a história estava a tocar quando o pop-up abriu?

// Pop-up fechou pela 1.ª vez: a história começa logo a tocar, sem mostrar o ícone play/pause
function startStoryAfterPopup() {
    clearTimeout(hideButtonTimeout);
    storyEnded = false;

    // Rede de segurança (no tablet o pop-up nem existe, ver "Tablet" mais abaixo): se mesmo assim chegar aqui num
    // tablet, a história NÃO arranca sozinha. Fica em pausa com o ícone de play à vista (no tablet não há teclado
    // para a pôr a tocar) e os controlos já funcionam. Só começa quando se carrega em Play.
    if (isTabletMode()) {
        isPaused = true;
        hasStartedPlayback = true;
        if (!storyActivated) activateItem(0);
        updatePlayPauseIcon();
        return;
    }

    isPaused = false;
    hasStartedPlayback = true;
    hideActiveButton();
    activateItem(0);
}

// Pop-up abriu outra vez (botão "?"): pausa a história sem mostrar o ícone por trás da layer
function pauseStoryForPopup() {
    clearTimeout(hideButtonTimeout);
    resumeAfterPopup = hasStartedPlayback && !isPaused && !storyEnded;
    if (resumeAfterPopup) togglePlayPause();
    hideActiveButton();
}

// Pop-up fechou (depois de reaberto): retoma só se estava a tocar antes; sem ícone play/pause
function resumeStoryAfterPopup() {
    clearTimeout(hideButtonTimeout);
    if (resumeAfterPopup && isPaused && !storyEnded) togglePlayPause();
    resumeAfterPopup = false;

    // Rede de segurança (tablet sem pop-up): com a história em pausa, o ícone de play tem de ficar à vista para a retomar.
    // No computador (e a tocar) continua sem ícone, como antes.
    if (isTabletMode() && isPaused && !storyEnded && !shoesExitActive) updatePlayPauseIcon();
    else hideActiveButton();
}

[btnPlay, btnPause].forEach(btn => {
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePlayPause();
    });
});

btnTryAgain.addEventListener("click", (e) => {
    e.stopPropagation();
    restartStory();
});

playPauseContainer.addEventListener("click", () => {
    revealPlayPauseButton();
});

// Estado inicial: sem ícones. O play/pause só aparece quando o utilizador clica no ecrã
// (por trás do pop-up de instruções não deve aparecer nada)
hideActiveButton();

// Estado inicial da bússola e dos botões do tablet: default (W e E ativos, D selecionado)
updateCompassMode("default");


/* ---------------- [NOVO] ESPAÇO = play/pause (igual ao clique nos botões) ---------------- */
const isSpace = e => e.code === "Space" || e.key === " ";

function isInstructionsPopupOpen() {
    const overlay = document.querySelector(".popup-overlay");
    if (!overlay) return false;
    const s = getComputedStyle(overlay);
    return s.display !== "none" && s.visibility !== "hidden" &&
           parseFloat(s.opacity) > 0 && s.pointerEvents !== "none";
}

document.addEventListener("keydown", (e) => {
    if (!isSpace(e)) return;
    e.preventDefault();                          // sem scroll da página nem clique em botões com foco
    if (e.repeat || isInstructionsPopupOpen() || loaderVisible || isOrientationBlocked()) return;   // [ALTERADO] sem play/pause durante o loading
    togglePlayPause();                           // mesma função do clique -> estado e ícones iguais
});

document.addEventListener("keyup", (e) => { if (isSpace(e)) e.preventDefault(); });


/* ---------------- [NOVO] Loading ao fechar o pop-up de instruções ---------------- */

/* Se o vídeo da cena atual ainda não carregou, mostra o loading */
function showLoadingUntilSceneReady() {
    const item = storyItems[currentIndex];
    if (!item) return;
    const videos = getVideos(item);
    const needed = [...new Set([videos.default, getModeVideo(videos, currentMode)].filter(Boolean))];
    trackLoading(Promise.all(needed.map(async video => {
        await loadVideo(video);
        await waitUntilPlayable(video);   // [ALTERADO] só acaba com buffer decente
    }))).catch(() => {});
}

// Ao fechar o pop-up de instruções
document.addEventListener("click", (e) => {
    if (e.target.closest(".popup-close")) showLoadingUntilSceneReady();
});


/* ---------------- [NOVO] Buffering a meio do vídeo: congela e só continua com buffer decente ---------------- */
document.querySelectorAll(".historia-item video").forEach(video => {
    video.addEventListener("waiting", () => {
        if (video.seeking) return;                   // 'waiting' provocado por seeks é tratado nos outros fluxos
        if (loaderPending > 0) return;               // já há um loading a tratar disto
        if (isPaused || storyEnded || isSkipping) return;

        const sceneVideos = getActiveSceneVideos();
        if (!sceneVideos.includes(video)) return;    // só os vídeos da cena atual

        if (canBufferWhilePaused) {
            holdPlayback(sceneVideos);               // pára todos (ficam sincronizados) e mostra o loading
        } else {
            // Não pára nada (o browser precisa de reproduzir para descarregar): só mostra o loading até retomar
            trackLoading(waitForPlaybackResume(video)).catch(() => {});
        }
    });
});

// Resolve quando o vídeo volta a reproduzir (ou é pausado/termina), com limite de segurança
function waitForPlaybackResume(video) {
    return new Promise(resolve => {
        const events = ["playing", "pause", "ended", "emptied"];
        let timeoutId = null;
        const done = () => {
            clearTimeout(timeoutId);
            events.forEach(name => video.removeEventListener(name, done));
            resolve();
        };
        events.forEach(name => video.addEventListener(name, done));
        timeoutId = setTimeout(done, PLAYABLE_MAX_WAIT);
    });
}


/* ---------------- Tablet: SEM pop-up de instruções, história em pausa ----------------
   - O pop-up das instruções (folha 3D) e o botão "?" são só para computador. No tablet o story.html nem carrega o
     howtoexplore.js e remove esses elementos do DOM (e o CSS esconde-os desde o primeiro frame).
     (Os ramos "isTabletMode()" de startStoryAfterPopup / resumeStoryAfterPopup ficam só como rede de segurança,
     caso o CSS e o story.html alguma vez discordem sobre o que é um tablet.)
   - Como não há pop-up para fechar, a história fica logo pronta: cena 1 no primeiro frame, parada, com o ícone de
     play. Não arranca sozinha: quem decide quando começar é o utilizador.
   - Os botões de baixo (Back / Next / Book / Movie / Default) funcionam desde o início, mesmo antes do primeiro play:
     só precisam de haver uma cena ativa (storyActivated), nunca de o vídeo estar a tocar.
   - window.storyStarted = true: a história já está "iniciada" (em pausa), por isso o howtoexplore.js, se alguma vez correr,
     nunca a põe a tocar pela 1.ª vez.
   - "Tablet" = os botões estão visíveis (o CSS decide, ver isTabletMode), exceto no telemóvel, onde a história está escondida. */
const mobileBlockedQuery = window.matchMedia("(max-width: 767px), (max-height: 500px) and (pointer: coarse)");

function startStoryPausedOnTablet() {
    if (!storyItems[0]) return;

    window.storyStarted = true;
    storyEnded = false;
    isPaused = true;
    hasStartedPlayback = true;

    setLoaderVisible(true);         // loading logo desde o início (o CSS esconde o play enquanto ele roda)
    activateItem(0);                // cena 1 no primeiro frame, parada (isPaused = true)
    updatePlayPauseIcon();          // ícone de play (o CSS esconde-o enquanto o loading roda)
}

if (isTabletMode() && !mobileBlockedQuery.matches) {
    startStoryPausedOnTablet();
}


/* ---------------- Tablet na vertical: a história pausa ----------------
   O ecrã de aviso (css + js/orientation-guard.js) cobre o site e bloqueia o toque; aqui só se garante que o vídeo e o
   áudio não continuam por trás. Ao voltar à horizontal a história fica em pausa com o ícone de play (não arranca
   sozinha: no iPadOS um play sem toque pode ser recusado e o som a surgir de repente seria uma surpresa). */
function isOrientationBlocked() {
    return !!(window.orientationGuard && window.orientationGuard.isBlocked());
}

document.addEventListener("orientationguard:change", (event) => {
    if (shoesExitActive) return;

    if (event.detail.blocked) {
        if (!isPaused && !storyEnded) togglePlayPause();
        hideActiveButton();
    } else if (!storyEnded && isPaused && storyActivated && !isInstructionsPopupOpen()) {
        updatePlayPauseIcon();
    }
});


/* ---------------- Sapatos da Dorothy: pausa imediata da história ----------------
   Os sapatos (dorothy_shoes.js) avisam com o evento "shoes:activated" logo no clique. A história reage assim:
   1) fica em pausa NESSE MESMO INSTANTE, exatamente como se se carregasse no botão de pausa: isPaused = true e todos os
      vídeos da cena atual param de imediato (sem abrandar, sem fade);
   2) tudo o que a poderia pôr a tocar entretanto fica bloqueado (play/pause, N/S/W/E/D, Try again, loading, retoma de
      buffer, fim de cena, mudança de modo). Cliques repetidos nos sapatos são ignorados;
   3) o som dos sapatos, que toca por cima desde o clique, fica assim o único som que se ouve.
   Os ícones play/pause ficam escondidos (a página está a sair). Não mexe na navegação: quem leva para a homepage
   continua a ser o dorothy_shoes.js. */
function pauseStoryForShoes() {
    if (shoesExitActive) return;     // cliques repetidos nos sapatos: já está a acontecer, não repete nada
    shoesExitActive = true;

    // 1) Estado. Como todos os caminhos que dão play verificam isPaused (ou shoesExitActive), nenhum arranque/retoma
    //    assíncrono em curso (mudança de modo, cena a preparar, loading) volta a pôr a história a tocar.
    isPaused = true;
    modeSwitchId++;                  // cancela mudanças de modo / arranques de cena ainda a meio
    clearTimeout(hideButtonTimeout);
    clearTimeout(loaderTimer);
    frozenVideos.clear();
    setLoaderVisible(false);
    hideActiveButton();
    cancelAnimationFrame(rafId);     // a barra de progresso pára: a história já não anda

    // 2) Pausa imediata de TODOS os vídeos da cena atual: o default (o "relógio" da cena), o livro e o filme
    //    (o do modo atual pode ser outro, ou estar a meio de uma troca de modo). Fades de áudio a meio são cancelados.
    const videos = getVideos(storyItems[currentIndex]);
    [videos.default, videos.book, videos.movie].forEach(video => {
        if (!video) return;

        const fadeFrame = audioFadeFrames.get(video);
        if (fadeFrame !== undefined) {
            cancelAnimationFrame(fadeFrame);
            audioFadeFrames.delete(video);
        }
        video.pause();
    });
}

document.addEventListener("shoes:activated", pauseStoryForShoes);
