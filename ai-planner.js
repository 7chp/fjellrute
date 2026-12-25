async function analyserBesteTid() {
    const sVal = document.getElementById('start').value.trim();
    const eVal = document.getElementById('end').value.trim();
    if (!sVal || !eVal) { setStatus("Fyll inn start og mål før KI-analyse", false); return; }

    const panel = document.getElementById('ai-panel');
    panel.style.display = 'block';
    panel.innerHTML = '<em>⏳ KI analyserer vær, nysnø siste 12t og trafikkmeldinger over fjellet...</em>';

    try {
        setStatus("Henter rute og Vegvesen-data...", true);
        const startC = customCoords.start || await geocode(sVal);
        const endC = customCoords.end || await geocode(eVal);
        const route = await fetchRoute(startC, endC);
        const dur = route.duration, coords = route.geometry.coordinates;

        const samples = 25, sCoords = new Array();
        for (let i = 0; i < samples; i++) sCoords.push(coords.at(Math.floor((i / (samples - 1)) * (coords.length - 1))));
        const [elevs, svvWarnings] = await Promise.all([fetchElevations(sCoords), fetchVegvesenWarnings(coords)]);

        let maxEl = -1, peakIdx = 0;
        elevs.forEach((el, i) => { if (el > maxEl) { maxEl = el; peakIdx = i; } });

        const peakFrac = peakIdx / (samples - 1);
        const checkPts = new Array(0.15, peakFrac, 0.85).map(f => ({
            frac: f,
            coord: coords.at(Math.floor(f * (coords.length - 1))),
            isPeak: f === peakFrac && maxEl > 400
        }));

        setStatus("Henter langtidsdata fra MET...", true);
        const metSeries = await Promise.all(checkPts.map(async pt => {
            const res = await fetch(`https://api.met` + `.no/weatherapi/locationforecast/2.0/compact?lat=${pt.coord.at(1).toFixed(4)}&lon=${pt.coord.at(0).toFixed(4)}`);
            const data = await res.json();
            return { pt, series: data.properties.timeseries };
        }));

        const baseDate = new Date(document.getElementById('timeInput').value);
        const flexBefore = parseInt(document.getElementById('flexBefore').value);
        const flexAfter = parseInt(document.getElementById('flexAfter').value);
        const earliestStr = document.getElementById('earliestDep').value || "00:00";
        const latestStr = document.getElementById('latestArr').value || "23:59";
        const eParts = earliestStr.split(':'), lParts = latestStr.split(':');
        const minDepMins = parseInt(eParts.at(0)) * 60 + parseInt(eParts.at(1));
        const maxArrMins = parseInt(lParts.at(0)) * 60 + parseInt(lParts.at(1));

        const now = new Date();
        const candidates = new Array();

        for (let d = -flexBefore; d <= flexAfter; d++) {
            for (let hour = 0; hour < 24; hour += 1) {
                const dep = new Date(baseDate);
                dep.setDate(baseDate.getDate() + d);
                dep.setHours(hour, 0, 0, 0);
                if (dep < now) continue;

                const arr = new Date(dep.getTime() + dur * 1000);
                const depMins = dep.getHours() * 60 + dep.getMinutes();
                const arrMins = arr.getHours() * 60 + arr.getMinutes();

                if (depMins < minDepMins) continue;
                if (arr.getDate() !== dep.getDate() || arrMins > maxArrMins) continue;
                candidates.push({ dep, arr });
            }
        }

        if (!candidates.length) {
            panel.innerHTML = '⚠️ Ingen avganger passer innenfor tidsvinduet ditt. Juster tidligst avreise / senest fremme og prøv igjen.';
            setStatus("Klar", false);
            return;
        }

        const scored = candidates.map(cand => {
            let risk = 0, maxWind = 0, minTemp = 99, reasons = new Array();
            metSeries.forEach(({ pt, series }) => {
                const ptTime = new Date(cand.dep.getTime() + pt.frac * dur * 1000);
                const lookbackStart = ptTime.getTime() - (12 * 3600 * 1000);
                let closest = series.at(0), minDiff = Infinity, recentSnowMm = 0;

                for (const item of series) {
                    const tMs = new Date(item.time).getTime();
                    const diff = Math.abs(tMs - ptTime.getTime());
                    if (diff < minDiff) { minDiff = diff; closest = item; }
                    if (tMs >= lookbackStart && tMs <= ptTime.getTime()) {
                        const hTemp = item.data.instant.details.air_temperature;
                        const hNext = item.data.next_1_hours || item.data.next_6_hours;
                        const hPrecip = hNext?.details?.precipitation_amount || 0;
                        if (hTemp <= 0.5 && hPrecip > 0) recentSnowMm += hPrecip;
                    }
                }

                const det = closest.data.instant.details;
                const n1 = closest.data.next_1_hours || closest.data.next_6_hours;
                const temp = det.air_temperature, wind = det.wind_speed, precip = n1?.details?.precipitation_amount || 0;
                const weight = pt.isPeak ? 2.5 : 1.0;

                if (wind > maxWind) maxWind = wind;
                if (temp < minTemp) minTemp = temp;

                if (temp > 1.5) {
                    if (precip > 3) { risk += 8 * weight; reasons.push("kraftig regn"); }
                } else if (temp >= -1.5 && temp <= 1.5 && (precip > 0 || recentSnowMm > 0.5)) {
                    risk += 50 * weight; reasons.push("nullføre/slaps");
                } else if (temp < -1.5) {
                    if (precip > 0.1) { risk += 38 * weight; reasons.push("snøfall på fjellet"); }
                    if (recentSnowMm > 1.0) { risk += 25 * weight; reasons.push(`nysnø siste 12t (${recentSnowMm.toFixed(1)} mm)`); }
                }

                if (wind >= 15) { risk += 50 * weight; reasons.push(`stormkast (${wind} m/s)`); }
                else if (wind >= 11) { risk += 25 * weight; reasons.push(`sterk vind/snøfokk (${wind} m/s)`); }
            });
            return { ...cand, risk: Math.round(risk), maxWind, minTemp, reasons: Array.from(new Set(reasons)) };
        });

        scored.sort((a, b) => a.risk - b.risk);
        const best = scored.at(0), worst = scored.at(scored.length - 1);
        const fmt = (dt) => dt.toLocaleDateString('no-NO', { weekday: 'short', day: 'numeric', month: 'short' }) + ' kl. ' + dt.toLocaleTimeString('no-NO', { hour: '2-digit', minute: '2-digit' });

        const bestDesc = best.reasons.length ? `Merk: ${best.reasons.join(', ')}.` : "Fine kjøreforhold uten spesielle værutfordringer.";
        const worstDesc = worst.reasons.length ? `Risiko for ${worst.reasons.join(', ')}.` : "Mer vind og nedbør.";
        const svvBanner = svvWarnings.length ? `<br>🚧 <strong>Statens vegvesen (${svvWarnings.length} melding langs ruten):</strong> ${svvWarnings.at(0).road} – ${svvWarnings.at(0).text}` : '';

        let html = `<div class="ai-summary">
            <strong>🤖 KI-vurdering (${scored.length} avganger analysert):</strong><br>
            ✅ <strong>Beste kjørevindu:</strong> Avreise <strong>${fmt(best.dep)}</strong> (fremme ${best.arr.toLocaleTimeString('no-NO', {hour:'2-digit', minute:'2-digit'})}). Vind maks ${best.maxWind} m/s, temp ned mot ${best.minTemp}°C. ${bestDesc}<br>
            ⚠️ <strong>Unngå helst:</strong> Avreise <strong>${fmt(worst.dep)}</strong> – ${worstDesc}${svvBanner}
        </div><div class="ai-cards">`;

        scored.slice(0, 4).forEach((item, idx) => {
            const isoLocal = new Date(item.dep.getTime() - item.dep.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
            html += `<div class="ai-card ${idx === 0 ? 'best' : ''}" onclick="velgForslag('${isoLocal}')">
                <strong>${idx === 0 ? '🏆 Anbefalt: ' : 'Alternativ: '}${fmt(item.dep)}</strong><br>
                <span style="color:#475569">Fremme kl. ${item.arr.toLocaleTimeString('no-NO', {hour:'2-digit', minute:'2-digit'})} • Vind: ${item.maxWind} m/s • Min: ${item.minTemp}°C</span>
            </div>`;
        });
        html += '</div>';
        panel.innerHTML = html;
        setStatus("✅ KI-analyse ferdig!", false);
    } catch (err) {
        panel.innerHTML = `❌ Feil under analyse: ${err.message}`;
        setStatus("Feil i analyse", false);
    }
}

function velgForslag(isoTime) {
    document.getElementById('timeType').value = 'depart';
    document.getElementById('timeInput').value = isoTime;
    beregnRute();
}
