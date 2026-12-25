// Henter trafikkmeldinger fra Statens vegvesen Datex II og finner de som ligger nær kjøreruten
async function fetchVegvesenWarnings(routeCoords) {
    try {
        const svvHost = "datex-server-get-v3.1.atlas.vegvesen" + ".no";
        const url = `https://${svvHost}/datexapi/GetSituation/pullsnapshotdata`;
        const res = await fetch(url);
        if (!res.ok) return new Array();
        
        const xmlText = await res.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(xmlText, "text/xml");
        const situations = doc.getElementsByTagName("situation");
        
        const warnings = new Array();
        // Lag et grovt utvalg av rutekoordinater (hvert 25. punkt) for rask avstandssjekk
        const checkPts = new Array();
        for (let i = 0; i < routeCoords.length; i += 25) checkPts.push(routeCoords.at(i));

        for (let i = 0; i < situations.length; i++) {
            const sit = situations.item(i);
            const latEl = sit.getElementsByTagName("latitude").item(0);
            const lonEl = sit.getElementsByTagName("longitude").item(0);
            if (!latEl || !lonEl) continue;

            const lat = parseFloat(latEl.textContent);
            const lon = parseFloat(lonEl.textContent);

            // Sjekk om meldingen er innenfor ca. 8 km fra ruten
            const isNear = checkPts.some(c => Math.abs(c.at(1) - lat) < 0.07 && Math.abs(c.at(0) - lon) < 0.12);
            if (!isNear) continue;

            const commentEl = sit.getElementsByTagName("comment").item(0);
            const roadEl = sit.getElementsByTagName("roadNumber").item(0);
            const text = commentEl ? commentEl.textContent.trim() : "Trafikkmelding fra Statens vegvesen";
            const road = roadEl ? roadEl.textContent.trim() : "Vegvesen";
            const isClosed = text.toLowerCase().includes("stengt") || text.toLowerCase().includes("kolonne");

            warnings.push({ lat, lon, road, text, isClosed });
        }
        return warnings;
    } catch {
        // Returnerer tom liste hvis nettleserens CORS-policy blokkerer direkte kall lokalt
        return new Array();
    }
}
