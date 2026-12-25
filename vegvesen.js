async function fetchVegvesenWarnings(routeCoords) {
    const svvHost = "datex-server-get-v3.1.atlas.vegvesen" + ".no";
    const targetUrl = `https://${svvHost}/datexapi/GetSituation/pullsnapshotdata`;
    const proxyUrl = `https://api.allorigins` + `.win/raw?url=${encodeURIComponent(targetUrl)}`;

    let xmlText = null;
    try {
        const res = await fetch(targetUrl);
        if (res.ok) xmlText = await res.text();
    } catch {}

    if (!xmlText) {
        try {
            const pRes = await fetch(proxyUrl);
            if (pRes.ok) xmlText = await pRes.text();
        } catch {}
    }

    if (!xmlText) return new Array();

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, "text/xml");
    const situations = doc.getElementsByTagName("situation");

    const warnings = new Array();
    const checkPts = new Array();
    for (let i = 0; i < routeCoords.length; i += 20) checkPts.push(routeCoords.at(i));

    for (let i = 0; i < situations.length; i++) {
        const sit = situations.item(i);
        const latEl = sit.getElementsByTagName("latitude").item(0);
        const lonEl = sit.getElementsByTagName("longitude").item(0);
        if (!latEl || !lonEl) continue;

        const lat = parseFloat(latEl.textContent);
        const lon = parseFloat(lonEl.textContent);

        // Sjekk om meldingen er innenfor ca. 18 km fra ruten
        const isNear = checkPts.some(c => Math.abs(c.at(1) - lat) < 0.16 && Math.abs(c.at(0) - lon) < 0.25);
        if (!isNear) continue;

        const commentEl = sit.getElementsByTagName("comment").item(0);
        const roadEl = sit.getElementsByTagName("roadNumber").item(0);
        const text = commentEl ? commentEl.textContent.trim() : "Trafikkmelding fra Statens vegvesen";
        const road = roadEl ? roadEl.textContent.trim() : "Vegvesen";
        const isClosed = text.toLowerCase().includes("stengt") || text.toLowerCase().includes("kolonne");

        warnings.push({ lat, lon, road, text, isClosed });
    }
    return warnings;
}
