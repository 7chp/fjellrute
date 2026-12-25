async function geocode(place) {
    const res = await fetch(`https://nominatim.openstreetmap` + `.org/search?format=json&q=${encodeURIComponent(place)}&limit=1`);
    const data = await res.json();
    if (!data.length) throw new Error(`Fant ikke: ${place}`);
    return { lat: parseFloat(data.at(0).lat), lon: parseFloat(data.at(0).lon) };
}

async function getPlaceName(lat, lon) {
    try {
        const res = await fetch(`https://nominatim.openstreetmap` + `.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=14`);
        const d = await res.json(), a = d.address || {};
        return a.hamlet || a.village || a.locality || a.suburb || a.town || a.city || a.road || a.municipality || d.name || null;
    } catch { return null; }
}

async function fetchRoute(startC, endC) {
    const res = await fetch(`https://router.project-osrm` + `.org/route/v1/driving/${startC.lon},${startC.lat};${endC.lon},${endC.lat}?overview=full&geometries=geojson`);
    const data = await res.json();
    if (data.code !== "Ok") throw new Error("Fant ingen kjørerute.");
    return data.routes.at(0);
}

async function fetchElevations(sCoords) {
    try {
        const lats = sCoords.map(c => c.at(1).toFixed(4)).join(',');
        const lons = sCoords.map(c => c.at(0).toFixed(4)).join(',');
        const res = await fetch(`https://api.open-meteo` + `.com/v1/elevation?latitude=${lats}&longitude=${lons}`);
        const data = await res.json();
        return data.elevation || sCoords.map(() => 0);
    } catch {
        return sCoords.map(() => 0);
    }
}

async function fetchMetWeather(lat, lon, ptTime) {
    const res = await fetch(`https://api.met` + `.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`);
    const data = await res.json();
    let closest = data.properties.timeseries.at(0), minDiff = Infinity;
    for (const item of data.properties.timeseries) {
        const diff = Math.abs(new Date(item.time).getTime() - ptTime.getTime());
        if (diff < minDiff) { minDiff = diff; closest = item; }
    }
    const det = closest.data.instant.details;
    const n1 = closest.data.next_1_hours || closest.data.next_6_hours;
    return {
        temp: det.air_temperature,
        wind: det.wind_speed,
        precip: n1?.details?.precipitation_amount || 0,
        symbol: n1?.summary?.symbol_code || ""
    };
}

function getEmoji(code) {
    if (!code) return "🌡️";
    if (code.includes("thunder")) return "⛈️";
    if (code.includes("snow")) return "❄️";
    if (code.includes("sleet")) return "🌨️";
    if (code.includes("rain")) return "🌧️";
    if (code.includes("fog")) return "🌫️";
    if (code.includes("clearsky")) return "☀️";
    if (code.includes("fair")) return "🌤️";
    if (code.includes("partlycloudy")) return "⛅";
    return "☁️";
}
