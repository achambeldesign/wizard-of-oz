(function () {
    "use strict";

    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;

    const SLOW_TYPES = /^(slow-2g|2g|3g)$/;
    const MAX_DOWNLINK_MBPS = 3;   // até aqui, vídeos de vários MB demoram minutos a chegar

    // Slow 4G (ex.: preset do Chrome DevTools: ~1,6 Mbps e 150 ms de latência).
    // O effectiveType continua a dizer "4g", por isso deteta-se pela latência alta + débito baixo/médio.
    const SLOW_4G_MIN_RTT_MS = 150;
    const SLOW_4G_MAX_DOWNLINK_MBPS = 5;   // folga acima dos ~1,6 Mbps

    function isSlow4G() {
        const rtt = connection.rtt;             // ms (0 = ainda sem estimativa)
        const downlink = connection.downlink;   // Mbit/s (0 = ainda sem estimativa)
        return typeof rtt === "number" && rtt >= SLOW_4G_MIN_RTT_MS &&
               typeof downlink === "number" && downlink > 0 && downlink <= SLOW_4G_MAX_DOWNLINK_MBPS;
    }

    function isConstrained() {
        if (!connection) return false;
        if (connection.saveData === true) return true;
        if (SLOW_TYPES.test(connection.effectiveType || "")) return true;

        const downlink = connection.downlink;   // Mbit/s (0 = ainda sem estimativa)
        if (typeof downlink === "number" && downlink > 0 && downlink <= MAX_DOWNLINK_MBPS) return true;

        return isSlow4G();
    }

    window.connectionProfile = {
        isConstrained,
        onChange(callback) {
            if (connection && typeof connection.addEventListener === "function") {
                connection.addEventListener("change", callback);
            }
        }
    };
})();
