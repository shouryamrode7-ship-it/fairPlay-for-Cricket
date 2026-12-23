function getIconKind(code) {
  if (code === 0) return 'sun'
  if (code === 1 || code === 2) return 'partly-cloudy'
  if (code === 45 || code === 48) return 'fog'
  if (code >= 51 && code <= 67 || code >= 80 && code <= 82) return 'rain'
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return 'snow'
  if (code >= 95) return 'storm'
  return 'cloud'
}

export default function WeatherIcon({ code, className = '' }) {
  const kind = getIconKind(code)
  const hasSun = kind === 'sun' || kind === 'partly-cloudy'
  const hasCloud = kind !== 'sun'

  return (
    <svg className={`weather-icon weather-icon-${kind} ${className}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      {hasSun && (
        <g className="weather-icon-sun">
          <circle cx="27" cy="27" r="9" />
          <path d="M27 8v5M27 41v5M8 27h5M41 27h5M13.6 13.6l3.5 3.5M36.9 36.9l3.5 3.5M40.4 13.6l-3.5 3.5M17.1 36.9l-3.5 3.5" />
        </g>
      )}
      {hasCloud && (
        <path
          className="weather-icon-cloud"
          d="M18.5 47.5h27.2c6.1 0 9.3-3.7 9.3-8.3 0-5-3.7-8.5-9.2-8.6C44 24.5 38.8 21 32.8 22c-6.1.9-10 5.2-11.2 11.2-5.3.2-8.8 3.2-8.8 7.5 0 4 2.8 6.8 5.7 6.8Z"
        />
      )}
      {kind === 'rain' && <path className="weather-icon-rain" d="m23 52-2 5m14-5-2 5m14-5-2 5" />}
      {kind === 'snow' && <path className="weather-icon-snow" d="M23 53v6m-2.6-4.5 5.2 3m0-3-5.2 3m13.6-4.5v6m-2.6-4.5 5.2 3m0-3-5.2 3m13.6-4.5v6m-2.6-4.5 5.2 3m0-3-5.2 3" />}
      {kind === 'storm' && <path className="weather-icon-bolt" d="m34 47-8 10h7l-3 7 11-13h-7l4-4" />}
      {kind === 'fog' && <path className="weather-icon-fog" d="M17 53h29m-23 5h24" />}
    </svg>
  )
}
