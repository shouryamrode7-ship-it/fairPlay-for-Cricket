import WeatherIcon from './WeatherIcon'

export default function InfoBox({
  location,
  current,
  condition,
  weatherCode,
  unit,
  onUnitChange,
  formatTemperature,
  formatWind,
  loading,
}) {
  const isDay = current.is_day === 1

  return (
    <section className={`weather-hero${isDay ? ' weather-hero-day' : ' weather-hero-night'}`} aria-label="Current weather">
      <div className="hero-glow hero-glow-one" />
      <div className="hero-glow hero-glow-two" />
      <div className="hero-topline">
        <div className="hero-location">
          <span className="location-pin" aria-hidden="true">⌖</span>
          <span>{location}</span>
        </div>
        <div className="unit-toggle" aria-label="Temperature unit">
          <button type="button" className={unit === 'C' ? 'unit-active' : ''} onClick={() => onUnitChange('C')} aria-pressed={unit === 'C'}>°C</button>
          <span />
          <button type="button" className={unit === 'F' ? 'unit-active' : ''} onClick={() => onUnitChange('F')} aria-pressed={unit === 'F'}>°F</button>
        </div>
      </div>

      <div className="hero-main">
        <div className="hero-weather-copy">
          <p className="hero-date">{new Date(`${current.time.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
          <h2>{condition.label}</h2>
          <div className="hero-temperature" aria-live="polite">
            {formatTemperature(current.temperature_2m)}
            <span className="temperature-unit">{unit}</span>
          </div>
          <p className="hero-summary">Feels like {formatTemperature(current.apparent_temperature)} <span>·</span> Wind {formatWind(current.wind_speed_10m)}</p>
        </div>
        <div className={`hero-weather-art${loading ? ' hero-weather-art-loading' : ''}`} aria-hidden="true">
          <WeatherIcon code={weatherCode} />
        </div>
      </div>

      <div className="hero-bottom">
        <span className="hero-tag"><i /> {isDay ? 'Daytime conditions right now' : 'Nighttime conditions right now'}</span>
        <div className="hero-quick-stats">
          <div><span>Humidity</span><strong>{current.relative_humidity_2m}%</strong></div>
          <div><span>Precipitation</span><strong>{current.precipitation} mm</strong></div>
          <div><span>Wind</span><strong>{formatWind(current.wind_speed_10m)}</strong></div>
        </div>
      </div>
    </section>
  )
}
