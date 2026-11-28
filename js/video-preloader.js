/* =========================================================
   Pré-carregamento dos vídeos da história por prioridades.
   - Começa sozinho depois de a página carregar (enquanto o pop-up de instruções está aberto)
   - Em pausa / nas instruções carrega mais; a tocar, carrega pouco para não
     competir com o vídeo que está a ser visto
   - Liberta da memória TUDO o que não está planeado (cenas já vistas, modos que não se usam, etc.)
     -> há sempre um nº máximo de vídeos "vivos" (cada um ocupa um descodificador e memória da placa gráfica)
   - Em computadores mais fracos (pouca RAM / poucos núcleos / poupança de dados) carrega menos ainda
   - Em ligações lentas (ex.: "Slow 4G") carrega UM vídeo de cada vez, sem os modos alternativos, para que o da cena atual
     não tenha de repartir a ligação (ver applyProfile e js/connection-profile.js)

   IMPORTANTE: este ficheiro é carregado no <head>, ANTES de o HTML da história existir.
   Por isso as cenas só são procuradas no DOM quando são precisas (getScenes), nunca à partida.
   A ligação à história (init / warmAhead / refresh / warmScene) é feita no hist_barras_1.js.
   ========================================================= */
(function () {
    "use strict";

    const MODES = { default: ".video-default", book: ".video-livro", movie: ".video-filme" };
    const MODE_KEYS = Object.keys(MODES);

    // Poupança de dados / computador fraco: carrega menos
    const connection = navigator.connection || {};
    const lowData = connection.saveData === true || /2g$/.test(connection.effectiveType || "");
    const weakDevice = lowData ||
        (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
        (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);

    // Ligação lenta (ex.: "Slow 4G" do Chrome): a decisão vem do js/connection-profile.js (carregado antes deste ficheiro)
    function isSlowConnection() {
        return !!(window.connectionProfile && window.connectionProfile.isConstrained());
    }

    const CONFIG = {};

    // Recalculado quando a ligação muda. Numa ligação lenta o que importa é que o vídeo da cena atual receba TODA a
    // largura de banda: um download de cada vez, sem os modos alternativos (W/E), e só se passa ao seguinte quando o
    // anterior já tem bastante buffer (antes bastavam 4 s, e os downloads acumulavam-se a repartir a mesma ligação).
    function applyProfile() {
        const slow = isSlowConnection();
        const lean = weakDevice || slow;

        CONFIG.depthPlaying = 1;                           // cenas à frente enquanto a história toca
        CONFIG.depthPaused = lean ? 1 : 2;                 // cenas à frente em pausa / nas instruções
        CONFIG.parallelPlaying = 1;                        // downloads em simultâneo a tocar
        CONFIG.parallelPaused = lean ? 1 : 2;              // downloads em simultâneo em pausa / instruções
        CONFIG.keepBehind = weakDevice ? 0 : 1;            // cenas já vistas mantidas em memória (para o N)
        CONFIG.preloadAlternates = !lean;                  // carregar também livro/filme da cena atual (W/E instantâneos)
        CONFIG.minBufferSeconds = slow ? 10 : 4;           // segundos já em buffer para um vídeo contar como "pronto"
        CONFIG.protectPlaybackSeconds = slow ? 8 : 6;      // a tocar: só se pré-carrega quando o vídeo atual tem este buffer
        CONFIG.warmTimeout = slow ? 45000 : 20000;         // nunca ficar preso a esperar por um vídeo
    }
    applyProfile();

    const WATCHED_EVENTS = ["progress", "loadeddata", "canplay", "canplaythrough", "suspend"];

    // As cenas são lidas do DOM só quando já existem (este script corre no <head>)
    let scenesCache = null;
    function getScenes() {
        if (scenesCache && scenesCache.length) return scenesCache;
        scenesCache = [...document.querySelectorAll(".historia-item")].map(item => {
            const scene = {};
            MODE_KEYS.forEach(key => { scene[key] = item.querySelector(MODES[key]); });
            return scene;
        });
        return scenesCache;
    }

    const state = new WeakMap();       // vídeo -> "queued" | "loading" | "warm"
    const finishers = new WeakMap();   // vídeo -> função que liberta o "slot" de download
    const kicked = new WeakMap();      // vídeo -> momento do último load() (evita load() repetidos)
    const queue = [];                  // { video, priority }
    const pinned = new Set();          // cenas a manter carregadas fora da janela normal (ex.: cena 1 no fim)

    let hooks = {
        isPaused: () => true,
        getPlaying: () => [],          // vídeos a tocar agora (para decidir se há largura de banda livre)
        getInUse: () => []             // vídeos que NUNCA se podem libertar (visíveis / a ser preparados)
    };
    let anchor = { index: 0, mode: "default" };
    let active = 0;
    let pumpTimer = null;

    /* ---------- Medir buffer ---------- */

    function bufferedAhead(video) {
        const t = video.currentTime;
        const ranges = video.buffered;
        for (let i = 0; i < ranges.length; i++) {
            if (t >= ranges.start(i) - 0.1 && t <= ranges.end(i)) return ranges.end(i) - t;
        }
        return 0;
    }

    function isEnough(video, seconds) {
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return false;
        if (video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return true;
        const remaining = Number.isFinite(video.duration) ? video.duration - video.currentTime : Infinity;
        return bufferedAhead(video) >= Math.min(seconds, remaining - 0.25);
    }

    // Resolve (nunca rejeita) quando o vídeo tem buffer suficiente, o browser parou de carregar,
    // houve erro, ou passou o timeout.
    function whenBuffered(video, seconds = CONFIG.minBufferSeconds, timeout = CONFIG.warmTimeout) {
        return new Promise(resolve => {
            if (isEnough(video, seconds)) { resolve(true); return; }

            let timer = null;
            const done = ok => {
                clearTimeout(timer);
                video.removeEventListener("error", onEvent, true);
                WATCHED_EVENTS.forEach(name => video.removeEventListener(name, onEvent));
                resolve(ok);
            };
            const onEvent = event => {
                if (event.type === "error") return done(false);
                // "suspend": o próprio browser decidiu que já carregou o suficiente
                if (event.type === "suspend" && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return done(true);
                if (isEnough(video, seconds)) done(true);
            };

            // O erro de um <source> não "borbulha": só se apanha na fase de captura
            video.addEventListener("error", onEvent, true);
            WATCHED_EVENTS.forEach(name => video.addEventListener(name, onEvent));
            timer = setTimeout(() => done(false), timeout);
        });
    }

    /* ---------- Arrancar o carregamento de um vídeo (uma única vez) ----------
       Tanto o pré-carregador como a história chamam isto. Sem esta proteção, dois load() seguidos
       no mesmo vídeo cancelavam-se um ao outro e o download recomeçava do zero. */

    function kickLoad(video) {
        if (!video) return;
        if (video.preload !== "auto") video.preload = "auto";
        if (video.readyState > 0) return;                                        // já tem dados
        if (video.networkState === HTMLMediaElement.NETWORK_LOADING) return;     // já está a carregar
        const last = kicked.get(video) || 0;
        if (performance.now() - last < 1500) return;                             // acabou de ser pedido
        kicked.set(video, performance.now());
        video.load();
    }

    /* ---------- Fila de downloads ---------- */

    function playbackNeedsBandwidth() {
        if (hooks.isPaused()) return false;
        return hooks.getPlaying().some(video => video && !isEnough(video, CONFIG.protectPlaybackSeconds));
    }

    function start(video) {
        state.set(video, "loading");
        active++;

        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            active--;
            finishers.delete(video);
            if (state.get(video) === "loading") state.set(video, "warm");
            pump();
        };
        finishers.set(video, finish);

        kickLoad(video);
        whenBuffered(video, CONFIG.minBufferSeconds, CONFIG.warmTimeout).then(finish);
    }

    function pump() {
        clearTimeout(pumpTimer);

        // Separador em segundo plano: não gastar rede nem memória
        if (document.hidden) {
            if (queue.length) pumpTimer = setTimeout(pump, 1000);
            return;
        }

        const limit = hooks.isPaused() ? CONFIG.parallelPaused : CONFIG.parallelPlaying;

        while (queue.length) {
            // A cena atual (prioridade 0) nunca espera nem conta para o limite;
            // o resto só avança se houver "slot" e se o vídeo que está a tocar já tem buffer
            const urgent = queue[0].priority === 0;
            if (!urgent && (active >= limit || playbackNeedsBandwidth())) break;
            start(queue.shift().video);
        }
        if (queue.length) pumpTimer = setTimeout(pump, 500);
    }

    function enqueue(video, priority) {
        if (!video || state.has(video)) return;
        state.set(video, "queued");
        queue.push({ video, priority });
    }

    /* ---------- Libertar memória ---------- */

    function unload(video) {
        if (!video) return;
        const finish = finishers.get(video);
        state.delete(video);
        kicked.delete(video);
        if (finish) finish();
        if (video.preload === "none" && video.readyState === 0) return;

        video.pause();
        video.preload = "none";
        video.load();   // com preload="none" isto deita fora o buffer e o descodificador e não volta a descarregar
    }

    // Liberta TODOS os vídeos que não estão planeados, exceto os que estão em uso agora
    function release(wanted) {
        const inUse = new Set((hooks.getInUse() || []).filter(Boolean));

        getScenes().forEach(scene => {
            MODE_KEYS.forEach(key => {
                const video = scene[key];
                if (!video || wanted.has(video) || inUse.has(video)) return;
                unload(video);
            });
        });
    }

    /* ---------- Planear o que carregar (prioridade = distância à cena atual) ----------
         0  cena atual: default + modo atual
        10  cena seguinte: default + modo atual
        15  cena atual: restantes modos (para o W/E ser instantâneo) -> só em computadores normais
        20  cena +2 ... (só em pausa)                                                           */

    function plan() {
        const scenes = getScenes();
        if (!scenes.length) return;

        queue.forEach(({ video }) => { if (state.get(video) === "queued") state.delete(video); });
        queue.length = 0;

        const wanted = new Set();
        const want = (video, priority) => {
            if (!video) return;
            wanted.add(video);
            if (priority !== undefined) enqueue(video, priority);
        };

        // depth: até onde se DESCARREGA agora (depende de play/pause)
        // keepDepth: até onde se MANTÉM em memória (a janela maior), para pausar/retomar não libertar e voltar a descarregar
        const depth = hooks.isPaused() ? CONFIG.depthPaused : CONFIG.depthPlaying;
        const keepDepth = Math.max(CONFIG.depthPaused, CONFIG.depthPlaying);
        const { index, mode } = anchor;

        for (let d = 0; d <= keepDepth; d++) {
            const scene = scenes[index + d];
            if (!scene) break;
            const download = d <= depth;
            want(scene.default, download ? d * 10 : undefined);
            want(scene[mode], download ? d * 10 : undefined);
            if (d === 0 && CONFIG.preloadAlternates) {
                MODE_KEYS.forEach(key => want(scene[key], 15));
            }
        }

        // Cenas já vistas: ficam em memória (se já lá estavam), mas não se voltam a descarregar
        for (let b = 1; b <= CONFIG.keepBehind; b++) {
            const scene = scenes[index - b];
            if (!scene) break;
            want(scene.default);
            want(scene[mode]);
        }

        pinned.forEach(i => {
            const scene = scenes[i];
            if (!scene) return;
            want(scene.default, 5);
            want(scene[mode], 5);
        });

        queue.sort((a, b) => a.priority - b.priority);
        release(wanted);
        pump();
    }

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) pump();
    });

    /* ---------- API pública ---------- */

    window.StoryPreloader = {
        // { isPaused: () => boolean,
        //   getPlaying: () => [vídeos que estão a tocar agora],
        //   getInUse: () => [vídeos que nunca podem ser libertados] }
        init(newHooks) {
            hooks = Object.assign({}, hooks, newHooks);
        },

        // Chamar sempre que a cena (ou o modo) atual muda
        warmAhead(index, mode) {
            pinned.clear();
            anchor = { index, mode: mode || anchor.mode };
            plan();
        },

        // Manter uma cena longe da atual carregada (ex.: cena 1 quando a história acaba, para o "Try again")
        warmScene(index) {
            pinned.add(index);
            plan();
        },

        // Chamar quando o estado play/pause muda (ajusta profundidade e downloads em paralelo)
        refresh: plan,

        // Pede o carregamento de um vídeo sem duplicar load()
        requestLoad: kickLoad,

        whenBuffered,

        // Para depurar na consola: StoryPreloader.status() / StoryPreloader.config
        config: CONFIG,
        status() {
            return getScenes().flatMap((scene, i) => MODE_KEYS.map(key => {
                const video = scene[key];
                return video ? {
                    cena: i + 1,
                    modo: key,
                    estado: state.get(video) || "-",
                    readyState: video.readyState,
                    bufferSeg: +bufferedAhead(video).toFixed(1)
                } : null;
            })).filter(Boolean);
        }
    };

    /* Modo de carregar os videos da história ->
       Espera que a página (three.js, nuvens, etc.) e o vídeo dos sapatos estejam carregados
       e só depois começa a pré-carregar a história. */

    // Telemóvel: a história está escondida (só se vê o aviso e as nuvens), por isso não se descarrega nenhum vídeo.
    // Se a janela passar a ser maior mais tarde, o carregamento arranca nessa altura. (Mesma media query do aviso mobile no CSS.)
    const mobileBlocked = window.matchMedia("(max-width: 767px), (max-height: 500px) and (pointer: coarse)");

    let planStarted = false;

    function autoStart() {
        if (mobileBlocked.matches) return;

        // Os sapatos só descarregam os metadados/1.º frame (o resto vem depois, ver dorothy_shoes.js):
        // basta esperar por esse 1.º frame, não pelo vídeo todo (canplaythrough nunca chegaria).
        const shoes = document.getElementById("sapatosRuby");
        const shoesReady = (!shoes || shoes.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
            ? Promise.resolve()
            : new Promise(resolve => {
                shoes.addEventListener("loadeddata", resolve, { once: true });
                setTimeout(resolve, 4000);
            });

        shoesReady.then(() => {
            planStarted = true;
            plan();
        });
    }

    if (document.readyState === "complete") autoStart();
    else window.addEventListener("load", autoStart, { once: true });

    mobileBlocked.addEventListener("change", () => {
        if (!mobileBlocked.matches && document.readyState === "complete") autoStart();
    });

    // A ligação melhorou/piorou (o browser só tem uma estimativa fiável depois de algum tráfego): reajusta o plano
    if (window.connectionProfile) {
        window.connectionProfile.onChange(() => {
            applyProfile();
            if (planStarted) plan();
        });
    }
})();
