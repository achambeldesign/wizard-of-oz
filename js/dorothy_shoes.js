/* =========================================================
   Sapatos da Dorothy -> botão que leva à homepage

   - Clicar: o vídeo toca, sai um som e, quando acaba (vídeo + som), a página faz fade-out e vai para a homepage.
   - Os caminhos da homepage e dos sons contam a partir da pasta do SITE (a pasta acima de js/, onde está este
     ficheiro) e NÃO da pasta da página. Assim funciona em qualquer página (raiz, Testagem/, ...).
     Se a homepage ou os sons estiverem noutro sítio, indica no HTML (relativo à página):
        <video id="sapatosRuby" data-home="../index.html" data-sounds="../sound/shoes/"> 
   - Nunca fica preso: se o som ou o vídeo falharem (ficheiro em falta, formato não suportado...), vai na mesma.
   - No clique dispara o evento "shoes:activated" no document (a História escuta-o para pausar o vídeo de imediato).
   ========================================================= */
(function () {
    // Só existe enquanto o ficheiro está a ser executado, por isso é lido já
    const scriptSrc = document.currentScript ? document.currentScript.src : '';

    document.addEventListener('DOMContentLoaded', () => {
        const shoesVideo = document.getElementById('sapatosRuby');
        if (!shoesVideo) return;

        /* ---------- Caminhos ---------- */
        function fromSite(path) {
            try {
                return new URL(path, new URL('../', scriptSrc)).href;
            } catch (error) {
                return path;   // sem src (script inline): relativo à página, como antes
            }
        }

        const HOME_URL = shoesVideo.dataset.home
            ? new URL(shoesVideo.dataset.home, document.baseURI).href
            : fromSite('index.html');

        const SOUNDS_DIR = shoesVideo.dataset.sounds
            ? new URL(shoesVideo.dataset.sounds.replace(/\/?$/, '/'), document.baseURI).href
            : fromSite('sound/shoes/');

        // Array com os 4 áudios
        const audios = [1, 2, 3, 4].map(n => `${SOUNDS_DIR}shoes_${n}.mp3`);

        console.info('[sapatos] homepage:', HOME_URL, '| sons:', SOUNDS_DIR);

        const REDIRECT_DELAY = 800;        // tem de ser igual ao fade-out do body no CSS
        const AUDIO_WAIT_MAX_MS = 8000;    // som sem duração conhecida: espera no máximo isto
        const VIDEO_FALLBACK_EXTRA_MS = 3000;

        let currentAudio = null;
        let redirecting = false;
        let fallbackTimer = null;

        shoesVideo.pause();
        shoesVideo.currentTime = 0;

        /* ---------- Carregar o vídeo todo só quando já não atrapalha ----------
           O vídeo dos sapatos é decorativo. O HTML só pede os metadados e o 1.º frame (preload="metadata"), para não
           competir com o que é essencial (three.js, modelos 3D, vídeos da história). O vídeo inteiro descarrega-se
           depois de a página acabar de carregar. Em ligações lentas só quando alguém se aproxima ou toca nos sapatos. */
        function warmShoesVideo() {
            if (shoesVideo.preload !== 'auto') shoesVideo.preload = 'auto';
        }

        if (window.connectionProfile && window.connectionProfile.isConstrained()) {
            ['pointerenter', 'pointerdown'].forEach(name => {
                shoesVideo.addEventListener(name, warmShoesVideo, { once: true });
            });
        } else if (document.readyState === 'complete') {
            warmShoesVideo();
        } else {
            window.addEventListener('load', warmShoesVideo, { once: true });
        }

        /* ---------- Sons (ordem aleatória, sem repetir até tocarem todos) ---------- */

        // Função para modo aleatorio do array
        function shuffleArray(array) {
            let currentIndex = array.length, randomIndex;
            while (currentIndex !== 0) {
                randomIndex = Math.floor(Math.random() * currentIndex);
                currentIndex--;
                [array[currentIndex], array[randomIndex]] = [array[randomIndex], array[currentIndex]];
            }
            return array;
        }

        function readStorage(key) {
            try { return localStorage.getItem(key); } catch (error) { return null; }
        }

        function writeStorage(key, value) {
            try { localStorage.setItem(key, value); } catch (error) { /* storage bloqueado: segue sem guardar */ }
        }

        // obter ou criar a permutação atual guardada no localStorage
        function getShuffledPlaylist() {
            let playlist = null;
            try { playlist = JSON.parse(readStorage('shoeAudioPlaylist')); } catch (error) { playlist = null; }
            let currentIndex = parseInt(readStorage('shoeAudioCurrentIndex'), 10);

            // se não existir playlist (ou for de uma versão antiga), ou se já tivermos reproduzido todos, criamos uma nova permutação
            if (!Array.isArray(playlist) || playlist.length !== audios.length || isNaN(currentIndex) || currentIndex >= playlist.length) {
                playlist = audios.map((_, index) => index);
                shuffleArray(playlist);
                currentIndex = 0;

                writeStorage('shoeAudioPlaylist', JSON.stringify(playlist));
                writeStorage('shoeAudioCurrentIndex', currentIndex);
            }

            return { playlist, currentIndex };
        }

        function playNextPermutedAudio() {
            let { playlist, currentIndex } = getShuffledPlaylist();

            // Obter o índice do áudio atual na permutação
            const selectedIndex = playlist[currentIndex];

            // avançar o índice para a próxima posição na próxima reprodução
            currentIndex++;
            writeStorage('shoeAudioCurrentIndex', currentIndex);

            // tocar o áudio correspondente
            const audio = new Audio(audios[selectedIndex]);
            currentAudio = audio;
            const attempt = audio.play();
            if (attempt && attempt.catch) attempt.catch(error => console.log("Erro:", error));
        }

        // O som está mesmo a tocar (ou a arrancar)? Um som que falhou a carregar NÃO conta.
        function audioIsPending(audio) {
            return !!audio && !audio.paused && !audio.ended && !audio.error;
        }

        /* ---------- Ir para a homepage ---------- */

        function performRedirect() {
            if (redirecting) return;
            redirecting = true;
            clearTimeout(fallbackTimer);
            document.body.classList.add('fade-out');
            setTimeout(() => {
                window.location.href = HOME_URL;
            }, REDIRECT_DELAY);
        }

        // O vídeo acabou: espera que o som acabe (se estiver a tocar) e vai para a homepage
        function onShoesFinished() {
            clearTimeout(fallbackTimer);
            if (redirecting) return;

            const audio = currentAudio;
            if (!audioIsPending(audio)) {
                performRedirect();
                return;
            }

            console.log("Esperar que o audio acabe");
            audio.addEventListener('ended', performRedirect, { once: true });
            audio.addEventListener('error', performRedirect, { once: true });
            const remaining = Number.isFinite(audio.duration)
                ? (audio.duration - audio.currentTime) * 1000 + 1500
                : AUDIO_WAIT_MAX_MS;
            setTimeout(performRedirect, remaining);   // rede de segurança: nunca fica à espera para sempre
        }

        shoesVideo.addEventListener('click', (e) => {
            e.preventDefault();
            if (redirecting) return;

            // Avisa a página, logo no clique, de que os sapatos foram acionados. A História usa isto para pausar o
            // vídeo (e o seu áudio) de imediato, como o botão de pausa (ver "Sapatos da Dorothy" no yellowbrickroad.js),
            // para que o som dos sapatos seja o único que se ouve. Páginas sem ninguém à escuta (about, credits)
            // ignoram-no. Não altera nada da navegação nem dos sons dos sapatos; quem escuta trata de ignorar cliques repetidos.
            document.dispatchEvent(new CustomEvent('shoes:activated'));

            if (shoesVideo.paused) {
                const attempt = shoesVideo.play();
                // O vídeo não consegue tocar (ficheiro em falta, formato não suportado): vai para a homepage na mesma
                if (attempt && attempt.catch) attempt.catch(() => performRedirect());

                // Rede de segurança: se o 'ended' nunca chegar, não fica preso
                const videoMs = Number.isFinite(shoesVideo.duration) ? shoesVideo.duration * 1000 : AUDIO_WAIT_MAX_MS;
                clearTimeout(fallbackTimer);
                fallbackTimer = setTimeout(onShoesFinished, videoMs + VIDEO_FALLBACK_EXTRA_MS);
            }
            if (!shoesVideo.paused && !shoesVideo.ended) {
                playNextPermutedAudio();
            }
        });

        shoesVideo.addEventListener('ended', onShoesFinished);
    });
})();
