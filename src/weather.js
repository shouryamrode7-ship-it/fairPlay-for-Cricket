import { calculateMatchLengthMinutes } from './matchLogic.js'

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search'
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
const MINUTES_PER_DAY = 24 * 60
const MAX_FORECAST_DAYS = 16

export class CityNotFoundError extends Error {}
export class MatchTimePassedError extends Error {}
export class NetworkError extends Error {}
export class WeatherRequestError extends Error {}

async function fetchJson(url) {
  let response
  try {
    response = await fetch(url)
  } catch (error) {
    if (error instanceof TypeError) throw new NetworkError()
    throw error
  }

  if (!response.ok) {
    throw new WeatherRequestError('Open-Meteo could not return a forecast. Please try again.')
  }

  try {
    return await response.json()
  } catch {
    throw new WeatherRequestError('Open-Meteo returned an unreadable response. Please try again.')
  }
}

function getCityClock(timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    minutes: Number(values.hour) * 60 + Number(values.minute),
  }
}

export function getCurrentMinuteInTimeZone(timeZone) {
  const cityClock = getCityClock(timeZone)
  const hour = String(Math.floor(cityClock.minutes / 60)).padStart(2, '0')
  const minute = String(cityClock.minutes % 60).padStart(2, '0')
  return toLocalMinute(`${cityClock.date}T${hour}:${minute}`)
}

function toLocalMinute(timestamp) {
  const milliseconds = Date.parse(`${timestamp}:00Z`)
  if (!Number.isFinite(milliseconds)) {
    throw new WeatherRequestError('The forecast included an invalid time. Please try again.')
  }
  return milliseconds / 60000
}

function formatHour(date) {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date)
}

function getHourRange(endTime) {
  // Open-Meteo labels rain values at the end of the hour they describe.
  const end = new Date(`${endTime}:00Z`)
  if (Number.isNaN(end.getTime())) {
    throw new WeatherRequestError('The forecast included an invalid time. Please try again.')
  }

  const start = new Date(end.getTime() - 60 * 60 * 1000)
  const sameDate = start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10)
  const dateFormatter = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
  const startLabel = sameDate ? formatHour(start) : `${dateFormatter.format(start)} ${formatHour(start)}`
  const endLabel = sameDate ? formatHour(end) : `${dateFormatter.format(end)} ${formatHour(end)}`

  return `${startLabel} – ${endLabel}`
}

function getForecastDays(matchEndMinute, cityDate) {
  const dayStartMinute = toLocalMinute(`${cityDate}T00:00`)
  const finalForecastHour = Math.ceil(matchEndMinute / 60) * 60
  const forecastDays = Math.floor((finalForecastHour - dayStartMinute) / MINUTES_PER_DAY) + 1

  if (forecastDays > MAX_FORECAST_DAYS) {
    throw new WeatherRequestError('The forecast cannot cover a match this long.')
  }

  return Math.max(1, forecastDays)
}

async function getHourlyForecast(location, forecastDays) {
  const forecastUrl = new URL(FORECAST_URL)
  forecastUrl.searchParams.set('latitude', String(location.latitude))
  forecastUrl.searchParams.set('longitude', String(location.longitude))
  forecastUrl.searchParams.set('hourly', 'precipitation_probability,precipitation,weather_code')
  forecastUrl.searchParams.set('timezone', 'auto')
  forecastUrl.searchParams.set('past_days', '1')
  forecastUrl.searchParams.set('forecast_days', String(forecastDays))

  const forecastData = await fetchJson(forecastUrl)
  const hourly = forecastData.hourly
  if (!hourly
    || !Array.isArray(hourly.time)
    || !Array.isArray(hourly.precipitation_probability)
    || !Array.isArray(hourly.precipitation)
    || !Array.isArray(hourly.weather_code)
    || hourly.time.length !== hourly.precipitation_probability.length
    || hourly.time.length !== hourly.precipitation.length
    || hourly.time.length !== hourly.weather_code.length) {
    throw new WeatherRequestError('The forecast did not include complete hourly weather data.')
  }

  return hourly.time.map((timestamp, index) => {
    const endMinute = toLocalMinute(timestamp)
    return {
      startMinute: endMinute - 60,
      endMinute,
      timeRange: getHourRange(timestamp),
      rainChance: hourly.precipitation_probability[index],
      rainAmount: hourly.precipitation[index],
      weatherCodeStart: hourly.weather_code[index - 1] ?? null,
      weatherCodeEnd: hourly.weather_code[index],
    }
  })
}

export async function getMatchWeather(city, startTime, overs) {
  const matchLengthMinutes = calculateMatchLengthMinutes(overs)
  const searchUrl = new URL(GEOCODING_URL)
  searchUrl.searchParams.set('name', city)
  searchUrl.searchParams.set('count', '1')

  const searchData = await fetchJson(searchUrl)
  if (searchData.results != null && !Array.isArray(searchData.results)) {
    throw new WeatherRequestError('City search returned an unexpected response. Please try again.')
  }

  const place = searchData.results?.[0]
  if (!place) throw new CityNotFoundError()

  const timeZone = place.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  let cityClock
  try {
    cityClock = getCityClock(timeZone)
  } catch {
    throw new WeatherRequestError('Could not determine the local time for this city.')
  }

  const [startHour, startMinute] = startTime.split(':').map(Number)
  if (startHour * 60 + startMinute <= cityClock.minutes) {
    throw new MatchTimePassedError('That match start time has already passed in the city’s local time today.')
  }

  const matchStart = `${cityClock.date}T${startTime}`
  const matchStartMinute = toLocalMinute(matchStart)
  const matchEndMinute = matchStartMinute + matchLengthMinutes
  const forecastDays = getForecastDays(matchEndMinute, cityClock.date)
  const location = {
    name: place.name,
    country: place.country,
    latitude: place.latitude,
    longitude: place.longitude,
    timeZone,
  }
  const hours = await getHourlyForecast(location, forecastDays)

  const previewHours = hours.filter((hour) => hour.endMinute > matchStartMinute).slice(0, 4)
  if (previewHours.length < 4) {
    throw new WeatherRequestError('Open-Meteo did not return enough hourly forecast data.')
  }

  return {
    location,
    matchStartMinute,
    matchStartLabel: formatHour(new Date(matchStartMinute * 60000)),
    hours,
    previewHours,
  }
}

export async function refreshMatchWeather(location, matchEndMinute) {
  const nowMinute = getCurrentMinuteInTimeZone(location.timeZone)
  const nowDate = new Date(nowMinute * 60000).toISOString().slice(0, 10)
  const forecastEndMinute = Math.max(matchEndMinute, nowMinute + 60)
  const forecastDays = getForecastDays(forecastEndMinute, nowDate)
  const hours = await getHourlyForecast(location, forecastDays)
  const previewHours = hours.filter((hour) => hour.endMinute > nowMinute).slice(0, 4)

  return { hours, previewHours }
}
