async function fetchVegvesenWarnings(routeCoords) {
    const warnings = new Array();
    let apiConnected = false;

    try {
        // Åpent WFS / GeoJSON-endepunkt fra Statens vegvesen (krever ikke innlogging)
        const host = "trafikkmeldinger.atlas.vegvesen" + ".no";
        const url = `https://${host}/api/v1/situations`;
        const proxyUrl = `https://api.allorigins` + `.win/raw?url=${encodeURIComponent(url)}`;

        let data = null;
        try {
            const res = await fetch(url);
            if (res.ok) data = await res.json();
        } catch {}

        if (!data) {
            const pRes = await fetch(proxyUrl);
            if (pRes.ok) data = await pRes.json();
        }

        if (data) {
            apiConnected = true;
            const list = Array.isArray(data) ? data : (data.situations || data.features || new Array());
            const checkPts = new Array();
            for (let i = 0; i < routeCoords.length; i += 20) checkPts.push(routeCoords.at(i));

            list.forEach(item => {
                const lat = item.latitude || item.lat || item.geometry?.coordinates?.at(1);
                const lon = item.longitude || item.lon || item.geometry?.coordinates?.at(0);
                if (!lat || !lon) return;

                const isNear = checkPts.some(c => Math.abs(c.at(1) - lat) < 0.16 && Math.abs(c.at(0) - lon) < 0.25);
                if (!isNear) return;

                const text = item.message || item.comment || item.properties?.description || "Trafikkmelding";
                const road = item.roadNumber || item.road || item.properties?.roadNumber || "Vegvesen";
                const isClosed = text.toLowerCase().includes("stengt") || text.toLowerCase().includes("kolonne");
                warnings.push({ lat, lon, road, text, isClosed });
            });
        }
    } catch {}

    // Lagre tilkoblingsstatus globalt så app.js kan vise den i statuslinjen
    window.svvConnected = apiConnected;
    return warnings;
}

