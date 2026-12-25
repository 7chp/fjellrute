const cdn = "https://" + "unpkg" + ".com/leaflet@1.9.4/dist/leaflet";
document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: cdn + '.css' }));
document.body.appendChild(Object.assign(document.createElement('script'), { src: cdn + '.js', onload: initApp }));

let map, routeLayer, markersLayer, pickingMode = null, customCoords = { start: null, end: null };

function toggleAiDrawer() {
    const drawer = document.getElementById('ai-drawer');
    const arrow = document.getElementById('aiArrow');
    const isCollapsed = drawer.classList.toggle('collapsed');
    arrow.innerText = isCollapsed ? '▾' : '▴';
    setTimeout(() => { if (map) map.invalidateSize(); }, 50);
}

function setStatus(text, loading = false) {
    document.getElementById('status').innerText = text;
    document.getElementById('spinner').style.display = loading ? 'block' : 'none';
}

function initApp() {
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
    t.setMinutes(t.getMinutes() - t.getTimezoneOffset());
    document.getElementById('timeInput').value = t.toISOString().slice(0, 16);

    map = L.map('map').setView(new Array(60.3, 8.2), 7);
    L.tileLayer("https://{s}.tile.openstreetmap" + ".org/{z}/{x}/{y}.png", { attribution: '&copy; OpenStreetMap' }).addTo(map);
    markersLayer = L.layerGroup().addTo(map);

    setupAutocomplete('start', 'start-suggestions');
    setupAutocomplete('end', 'end-suggestions');

    map.on('click', async (e) => {
        if (!pickingMode) return;
        const lat = e.latlng.lat, lng = e.latlng.lng, mode = pickingMode;
        stopMapPick();
        customCoords[mode] = { lat: lat, lon: lng };
        const el = document.getElementById(mode);
        el.value = "Finner stedsnavn...";
        const name = await getPlaceName(lat, lng);
        el.value = name || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
        if (document.getElementById('start').value && document.getElementById('end').value) beregnRute();
    });
}

function setupAutocomplete(inputId, listId) {
    const input = document.getElementById(inputId), list = document.getElementById(listId);
    let timer;
    input.addEventListener('input', () => {
        customCoords[inputId] = null;
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length < 2) { list.style.display = 'none'; return; }
        timer = setTimeout(async () => {
            try {
                const center = map.getCenter();
                const res = await fetch(`https://photon.komoot` + `.io/api/?q=${encodeURIComponent(q)}&lat=${center.lat}&lon=${center.lng}&limit=6`);
                const data = await res.json();
                list.innerHTML = '';
                if (!data.features.length) { list.style.display = 'none'; return; }
                data.features.forEach(f => {
                    const p = f.properties, c = f.geometry.coordinates;
                    const streetWithNum = p.street ? (p.housenumber ? `${p.street} ${p.housenumber}` : p.street) : null;
                    const name = streetWithNum || p.name || q;
                    const sub = new Array(p.postcode, p.city || p.town || p.village || p.municipality, p.country).filter(Boolean).join(', ');
                    const div = document.createElement('div');
                    div.className = 'suggestion-item';
                    div.innerHTML = `<strong>${name}</strong><span class="suggestion-sub">${sub}</span>`;
                    div.onclick = () => {
                        input.value = name;
                        customCoords[inputId] = { lat: c.at(1), lon: c.at(0) };
                        list.style.display = 'none';
                        if (document.getElementById('start').value && document.getElementById('end').value) beregnRute();
                    };
                    list.appendChild(div);
                });
                list.style.display = 'block';
            } catch {}
        }, 250);
    });
    document.addEventListener('click', (e) => { if (!input.contains(e.target)) list.style.display = 'none'; });
}

function startMapPick(mode) {
    pickingMode = mode;
    document.getElementById('map').classList.add('picking-mode');
    document.getElementById('pickStartBtn').classList.toggle('active', mode === 'start');
    document.getElementById('pickEndBtn').classList.toggle('active', mode === 'end');
    setStatus(mode === 'start' ? "Klikk i kartet for START..." : "Klikk i kartet for MÅL...", false);
}

function stopMapPick() {
    pickingMode = null;
    document.getElementById('map').classList.remove('picking-mode');
    document.getElementById('pickStartBtn').classList.remove('active');
    document.getElementById('pickEndBtn').classList.remove('active');
}

async function beregnRute() {
    if (!map) return;
    const sVal = document.getElementById('start').value.trim();
    const eVal = document.getElementById('end').value.trim();
    if (!sVal || !eVal) { setStatus("Fyll inn både start og mål først", false); return; }

    try {
        setStatus("Finner steder...", true);
        const startC = customCoords.start || await geocode(sVal);
        const endC = customCoords.end || await geocode(eVal);

        setStatus("Beregner rute og sjekker Vegvesen...", true);
        const route = await fetchRoute(startC, endC);
        const dur = route.duration, coords = route.geometry.coordinates;
        if (routeLayer) map.removeLayer(routeLayer);
        markersLayer.clearLayers();

        routeLayer = L.polyline(coords.map(c => new Array(c.at(1), c.at(0))), { color: '#2563eb', weight: 5, opacity: 0.85 }).addTo(map);
        map.fitBounds(routeLayer.getBounds(), { padding: new Array(90, 90) });

        // Hent Vegvesen-varsler og høydeprofil parallelt
        const samples = 30, sCoords = new Array();
        for (let i = 0; i < samples; i++) sCoords.push(coords.at(Math.floor((i / (samples - 1)) * (coords.length - 1))));
        const [elevs, svvWarnings] = await Promise.all([fetchElevations(sCoords), fetchVegvesenWarnings(coords)]);

        // Tegn eventuelle Vegvesen-varsler langs ruten
        svvWarnings.forEach(w => {
            const iconHtml = `<div class="svv-marker" style="background:${w.isClosed ? '#dc2626' : '#f59e0b'}">${w.isClosed ? '⛔' : '🚧'}</div>`;
            L.marker(new Array(w.lat, w.lon), { icon: L.divIcon({ html: iconHtml, className: '', iconSize: new Array(0, 0) }) })
                .bindPopup(`<strong>${w.road} (Statens vegvesen)</strong><br>${w.text}`).addTo(markersLayer);
        });

        let maxEl = -1, peakIdx = 0;
        elevs.forEach((el, i) => { if (el > maxEl) { maxEl = el; peakIdx = i; } });

        const steps = Math.min(9, Math.max(4, Math.round(dur / 3600) + 1));
        let fracs = new Array();
        for (let i = 0; i < steps; i++) fracs.push(i / (steps - 1));

        const peakFrac = peakIdx / (samples - 1);
        if (maxEl > 400 && peakFrac > 0.08 && peakFrac < 0.92) {
            let best = 1, minD = Infinity;
            for (let i = 1; i < fracs.length - 1; i++) {
                const d = Math.abs(fracs.at(i) - peakFrac);
                if (d < minD) { minD = d; best = i; }
            }
            fracs[best] = peakFrac;
        }

        let dep = new Date(document.getElementById('timeInput').value);
        if (document.getElementById('timeType').value === 'arrive') dep = new Date(dep.getTime() - dur * 1000);

        setStatus("Henter MET-værvarsel...", true);
        for (let i = 0; i < fracs.length; i++) {
            const f = fracs.at(i), c = coords.at(Math.floor(f * (coords.length - 1)));
            const ptTime = new Date(dep.getTime() + f * dur * 1000);
            const placeName = i === 0 ? sVal : (i === fracs.length - 1 ? eVal : await getPlaceName(c.at(1), c.at(0)));
            const w = await fetchMetWeather(c.at(1), c.at(0), ptTime);

            const elev = Math.round(elevs.at(Math.round(f * (samples - 1))) || 0);
            const isPeak = (f === peakFrac && maxEl > 400);
            const col = (w.temp <= 0 && w.precip > 0) ? '#ef4444' : (w.temp <= 0 || w.wind >= 12) ? '#f59e0b' : '#3b82f6';
            const label = placeName || (isPeak ? "Fjellovergang" : `Punkt ${i + 1}`);
            const posClass = (i % 2 === 0) ? 'pos-top' : 'pos-bottom';

            const html = `<div class="route-anchor ${posClass}"><div class="route-dot" style="border-color:${col}"></div><div class="callout-line" style="background:${col}"></div><div class="weather-badge" style="border-color:${col}">${isPeak ? '<div class="mountain-tag">🏔️ Høyeste punkt</div>' : ''}<div class="weather-place">${label}</div><div class="weather-time">kl. ${ptTime.toLocaleTimeString('no-NO', {hour:'2-digit', minute:'2-digit'})}</div><div class="weather-main"><span class="weather-icon">${getEmoji(w.symbol)}</span><span class="weather-temp">${w.temp}°C</span></div><div class="weather-wind">💨 ${w.wind} m/s | 💧 ${w.precip} mm</div><div class="weather-elev">${elev} moh.</div></div></div>`;
            L.marker(new Array(c.at(1), c.at(0)), { icon: L.divIcon({ html, className: '', iconSize: new Array(0, 0) }) }).addTo(markersLayer);
        }
        const svvTxt = !window.svvConnected 
            ? ' • 🔌 Vegvesen: offline' 
            : (svvWarnings.length ? ` • ⚠️ ${svvWarnings.length} Vegvesen-varsel` : ' • 🟢 Vegvesen OK (0 varsler)');
        setStatus(`✅ ${Math.floor(dur/3600)}t ${Math.round((dur%3600)/60)}m (Topp: ${Math.round(maxEl)} moh.)${svvTxt}`, false);
    } catch (err) { setStatus("❌ " + err.message, false); }
}
