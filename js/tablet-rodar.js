/* =========================================================
   Tablet: o site só funciona na horizontal (landscape)

   - Mostra o ecrã #rotate-device (HTML + CSS) quando um tablet está na vertical. O CSS, sozinho, já o mostra
     e esconde ao instante (media query); este ficheiro acrescenta o que o CSS não consegue fazer:
       · põe o resto da página "inert" (nem toque, nem Tab, nem leitores de ecrã chegam ao site por trás);
       · avisa o resto do código (evento "orientationguard:change") para, por exemplo, a História pausar;
       · expõe window.orientationGuard.isBlocked() para outros scripts perguntarem o estado.
   - Telemóveis NÃO entram aqui: abaixo de 768 px já existe o aviso #versao-mobile. Computadores também não
     (o ecrã tátil "pointer: coarse" é o que distingue um tablet de uma janela estreita num desktop).
   - Fonte única das queries de dispositivo (para os outros scripts não repetirem media queries que podem desalinhar):
       window.orientationGuard.isTablet()      tablet (qualquer orientação)
       window.orientationGuard.noticeQuery     telemóvel OU tablet na vertical = os dois ecrãs de aviso, onde só se
                                               vêem as nuvens da homepage (ver clouds.js)
   - screen.orientation.lock() é só um extra: o Safari/iPadOS não o suporta e o Chrome só o aceita em
     ecrã inteiro/PWA. Por isso a proteção NUNCA depende dele (é o ecrã de aviso que garante o landscape).

   A QUERY tem de ser igual à media query de #rotate-device no style.css.
   Este script é carregado no <head> sem defer, para window.orientationGuard já existir quando os outros correm.
   ========================================================= */
(function () {
    "use strict";

    const TABLET_QUERY = "(min-width: 768px) and (max-width: 1366px) and (pointer: coarse)";
    const BLOCKED_QUERY = TABLET_QUERY + " and (orientation: portrait)";
    // Mesma media query do aviso #versao-mobile no style.css
    const MOBILE_QUERY = "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";
    // Ecrãs de aviso = #versao-mobile (telemóvel) + #rotate-device (tablet na vertical)
    const NOTICE_QUERY = MOBILE_QUERY + ", " + BLOCKED_QUERY;

    const blockedMql = window.matchMedia(BLOCKED_QUERY);
    const tabletMql = window.matchMedia(TABLET_QUERY);
    const root = document.documentElement;

    let lastBlocked = null;
    let lockAttempted = false;

    /* ---------- Bloquear / desbloquear o resto da página ---------- */
    // Só se desbloqueia o que foi este script a bloquear (nunca mexe em algo que já fosse inert por outra razão)
    function setPageInert(blocked) {
        if (!document.body) return;
        Array.from(document.body.children).forEach((element) => {
            if (element.id === "rotate-device" || element.tagName === "SCRIPT") return;
            if (blocked) {
                if (!element.inert) {
                    element.inert = true;
                    element.setAttribute("data-rotate-inert", "");
                }
            } else if (element.hasAttribute("data-rotate-inert")) {
                element.inert = false;
                element.removeAttribute("data-rotate-inert");
            }
        });
    }

    /* ---------- Sincronizar com a orientação atual ---------- */
    function sync() {
        const blocked = blockedMql.matches;
        if (blocked === lastBlocked) return;     // só reage a mudanças reais (resize dispara muitas vezes)
        lastBlocked = blocked;

        root.classList.toggle("is-rotate-required", blocked);
        setPageInert(blocked);
        document.dispatchEvent(new CustomEvent("orientationguard:change", { detail: { blocked } }));
    }

    // Extra (best effort): pede ao browser para bloquear em landscape. Falha em silêncio onde não é permitido.
    function tryLockLandscape() {
        if (lockAttempted || !tabletMql.matches) return;
        const orientation = window.screen && window.screen.orientation;
        if (!orientation || typeof orientation.lock !== "function") return;
        lockAttempted = true;
        try {
            const attempt = orientation.lock("landscape");
            if (attempt && attempt.catch) attempt.catch(() => {});
        } catch (error) { /* não suportado: o ecrã de aviso trata de tudo */ }
    }

    /* ---------- Ligar tudo ---------- */
    if (blockedMql.addEventListener) blockedMql.addEventListener("change", sync);
    else if (blockedMql.addListener) blockedMql.addListener(sync);          // Safari < 14

    // Rede de segurança: no iPadOS a media query às vezes só atualiza depois do resize da rotação
    window.addEventListener("orientationchange", () => requestAnimationFrame(sync));
    window.addEventListener("resize", sync, { passive: true });
    window.addEventListener("pageshow", sync);                              // voltar à página pelo histórico (bfcache)
    window.addEventListener("pointerup", tryLockLandscape, { once: true, passive: true });

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sync, { once: true });
    else sync();

    window.orientationGuard = {
        query: BLOCKED_QUERY,
        mobileQuery: MOBILE_QUERY,
        noticeQuery: NOTICE_QUERY,
        isBlocked: () => blockedMql.matches,
        isTablet: () => tabletMql.matches
    };
})();
