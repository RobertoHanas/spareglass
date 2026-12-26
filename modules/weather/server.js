export const requiresConfig = true;

const WMO = {
  0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
  80: 'Showers', 81: 'Rain showers', 95: 'Thunderstorm',
};

export async function collect({ cfg, fetchImpl = fetch }) {
  if (!cfg || cfg.lat == null || cfg.lon == null) return null;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(cfg.lat)}&longitude=${encodeURIComponent(cfg.lon)}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const j = await res.json();
  const c = j.current || {};
  const d = j.daily || {};
  return {
    city: cfg.city || 'Local weather',
    temp: Math.round(c.temperature_2m),
    feels: Math.round(c.apparent_temperature),
    wind: Math.round(c.wind_speed_10m || 0),
    condition: WMO[c.weather_code] || 'Weather',
    high: d.temperature_2m_max ? Math.round(d.temperature_2m_max[0]) : null,
    low: d.temperature_2m_min ? Math.round(d.temperature_2m_min[0]) : null,
  };
}
