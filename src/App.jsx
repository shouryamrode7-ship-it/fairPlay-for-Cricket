import { useEffect, useState } from 'react'
import {
  CityNotFoundError,
  MatchTimePassedError,
  NetworkError,
  WeatherRequestError,
  getCurrentMinuteInTimeZone,
  getMatchWeather,
  refreshMatchWeather,
} from './weather.js'
import {
  ForecastCoverageError,
  calculateMatchLengthMinutes,
  calculateMatchRecommendation,
  createScorecard,
  endFirstInnings,
  getDefaultMinimumOversForResult,
  getCompletedMatchResult,
  getInningsSummary,
  getLiveWeatherWarning,
  getRainStoppedResult,
  isValidScorecard,
  recordOver,
  undoLastOver,
} from './matchLogic.js'

const MATCH_STORAGE_KEY = 'game-on.saved-match'

function isValidSavedMatch(savedMatch) {
  const savedForecast = savedMatch?.forecast
  const recommendation = savedForecast?.recommendation
  const savedScorecard = savedMatch?.scorecard
  const scorecardForValidation = savedScorecard && {
    ...savedScorecard,
    minimumOversForResult: Math.min(
      savedScorecard.minimumOversForResult,
      savedScorecard.oversPerSide,
    ),
  }
  if (savedMatch?.version !== 1
    || !isValidScorecard(scorecardForValidation)
    || typeof savedMatch.matchActive !== 'boolean'
    || typeof savedMatch.testMode !== 'boolean'
    || !savedForecast
    || typeof savedForecast.location?.name !== 'string'
    || typeof savedForecast.location?.country !== 'string'
    || typeof savedForecast.location?.timeZone !== 'string'
    || !Number.isFinite(savedForecast.matchStartMinute)
    || !Array.isArray(savedForecast.hours)
    || !Array.isArray(savedForecast.previewHours)
    || !recommendation
    || !['PLAY', 'PLAY SHORTER', 'WAIT', 'STOP, STAY INDOORS'].includes(recommendation.status)
    || !Number.isFinite(savedMatch.lastUpdatedAt)
    || (savedMatch.matchResult != null
      && !['normal', 'friendly', 'no-result'].includes(savedMatch.matchResult.type))) {
    return false
  }

  try {
    new Intl.DateTimeFormat(undefined, { timeZone: savedForecast.location.timeZone })
  } catch {
    return false
  }
  return true
}

function readSavedMatch() {
  if (typeof localStorage === 'undefined') {
    return { match: null, error: 'This browser cannot access saved matches.' }
  }

  try {
    const savedValue = localStorage.getItem(MATCH_STORAGE_KEY)
    if (!savedValue) return { match: null, error: '' }

    const savedMatch = JSON.parse(savedValue)
    if (!isValidSavedMatch(savedMatch)) {
      return { match: null, error: 'The saved match could not be restored because its data is invalid.' }
    }
    return {
      match: {
        ...savedMatch,
        scorecard: {
          ...savedMatch.scorecard,
          minimumOversForResult: Math.min(
            savedMatch.scorecard.minimumOversForResult,
            savedMatch.scorecard.oversPerSide,
          ),
        },
      },
      error: '',
    }
  } catch (storageError) {
    console.error('Could not read the saved match.', storageError)
    return { match: null, error: 'Could not read the saved match from this browser.' }
  }
}

function formatClockMinute(minute, referenceMinute = minute) {
  const date = new Date(minute * 60000)
  const referenceDate = new Date(referenceMinute * 60000)
  const time = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date)
  const dayDifference = Math.round((date.getTime() - referenceDate.getTime()) / 86400000)

  if (dayDifference === 1) return `${time} (next day)`
  if (dayDifference === -1) return `${time} (previous day)`
  return time
}

function formatHourRange(startMinute, endMinute) {
  const start = new Date(startMinute * 60000)
  const end = new Date(endMinute * 60000)
  const timeZone = 'UTC'
  const formatTime = (date) => new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(date)
  const formatDay = (date) => new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    timeZone,
  }).format(date)

  if (start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10)) {
    return `${formatTime(start)} – ${formatTime(end)}`
  }
  return `${formatDay(start)} ${formatTime(start)} – ${formatDay(end)} ${formatTime(end)}`
}

function createTestForecast(city, startTime, overs) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const nowMinute = getCurrentMinuteInTimeZone(timeZone)
  const today = new Date(nowMinute * 60000).toISOString().slice(0, 10)
  const matchStartMinute = Date.parse(`${today}T${startTime}:00Z`) / 60000

  if (matchStartMinute <= nowMinute) {
    throw new MatchTimePassedError('That match start time has already passed today.')
  }

  const matchLength = calculateMatchLengthMinutes(overs)
  const matchEndMinute = matchStartMinute + matchLength
  const firstHour = Math.floor(matchStartMinute / 60) * 60
  const lastHour = Math.ceil(matchEndMinute / 60) * 60
  const hours = []

  for (let startMinute = firstHour; startMinute < lastHour; startMinute += 60) {
    const endMinute = startMinute + 60
    hours.push({
      startMinute,
      endMinute,
      timeRange: formatHourRange(startMinute, endMinute),
      rainChance: 0,
      rainAmount: 0,
      weatherCodeStart: 0,
      weatherCodeEnd: 0,
    })
  }

  return {
    location: { name: city, country: 'DEMO DATA', timeZone },
    matchStartMinute,
    matchStartLabel: formatClockMinute(matchStartMinute),
    hours,
    previewHours: hours.filter((hour) => hour.endMinute > matchStartMinute).slice(0, 4),
  }
}

function createTestWarningHours(nowMinute, scenario) {
  if (scenario === 'rain') {
    const startMinute = nowMinute + 15
    return [{
      startMinute,
      endMinute: startMinute + 60,
      timeRange: 'test rain interval',
      rainChance: 70,
      rainAmount: 0,
      weatherCodeStart: 0,
      weatherCodeEnd: 0,
    }]
  }

  if (scenario === 'storm') {
    const startMinute = nowMinute + 30
    return [{
      startMinute,
      endMinute: startMinute + 60,
      timeRange: 'test thunderstorm interval',
      rainChance: 0,
      rainAmount: 0,
      weatherCodeStart: 95,
      weatherCodeEnd: 0,
    }]
  }

  return []
}

function formatLastUpdated(timestamp, timeZone) {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(new Date(timestamp))
}

function formatTimeInput(minute) {
  if (!Number.isFinite(minute)) return ''
  const date = new Date(minute * 60000)
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
}

function App() {
  const [initialStorage] = useState(readSavedMatch)
  const restoredMatch = initialStorage.match
  const initialOvers = restoredMatch?.scorecard.oversPerSide ?? 20
  const [city, setCity] = useState(restoredMatch?.forecast.location.name ?? '')
  const [startTime, setStartTime] = useState(formatTimeInput(restoredMatch?.forecast.matchStartMinute))
  const [overs, setOvers] = useState(String(initialOvers))
  const [minimumOversForResult, setMinimumOversForResult] = useState(
    String(restoredMatch?.scorecard.minimumOversForResult ?? getDefaultMinimumOversForResult(initialOvers)),
  )
  const [minimumOversManuallySet, setMinimumOversManuallySet] = useState(Boolean(restoredMatch))
  const [fieldErrors, setFieldErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [forecast, setForecast] = useState(restoredMatch?.forecast ?? null)
  const [testMode, setTestMode] = useState(restoredMatch?.testMode ?? false)
  const [testScenario, setTestScenario] = useState('clear')
  const [matchActive, setMatchActive] = useState(restoredMatch?.matchActive ?? false)
  const [scorecard, setScorecard] = useState(restoredMatch?.scorecard ?? null)
  const [matchResult, setMatchResult] = useState(restoredMatch?.matchResult ?? null)
  const [currentMinute, setCurrentMinute] = useState(() => {
    if (!restoredMatch?.matchActive) return null
    try {
      return getCurrentMinuteInTimeZone(restoredMatch.forecast.location.timeZone)
    } catch (clockError) {
      console.error('Could not read the restored match clock.', clockError)
      return null
    }
  })
  const [lastUpdatedAt, setLastUpdatedAt] = useState(restoredMatch?.lastUpdatedAt ?? null)
  const [refreshError, setRefreshError] = useState('')
  const [storageError, setStorageError] = useState(initialStorage.error)
  const [overRuns, setOverRuns] = useState('')
  const [overWickets, setOverWickets] = useState('')
  const [scoreError, setScoreError] = useState('')

  const persistMatch = (snapshot) => {
    try {
      localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify({ version: 1, ...snapshot }))
      setStorageError('')
    } catch (saveError) {
      console.error('Could not save the match.', saveError)
      setStorageError('Could not save this match in your browser storage.')
    }
  }

  const clearSavedMatch = () => {
    try {
      localStorage.removeItem(MATCH_STORAGE_KEY)
      setStorageError('')
    } catch (clearError) {
      console.error('Could not clear the saved match.', clearError)
      setStorageError('Could not clear the previous saved match.')
    }
  }
  const [wakeLockStatus, setWakeLockStatus] = useState('idle')

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setRefreshError('')

    const errors = {}
    if (!city.trim()) errors.city = 'Enter the city where you’re playing.'
    if (!startTime) errors.startTime = 'Choose a match start time for today.'
    if (!Number.isInteger(Number(overs)) || Number(overs) < 1 || Number(overs) > 50) {
      errors.overs = 'Enter a whole number of overs from 1 to 50.'
    }
    const oversPerSide = Number(overs)
    const maximumMinimumOvers = Number.isInteger(oversPerSide) && oversPerSide >= 1
      ? oversPerSide
      : 50
    if (!Number.isInteger(Number(minimumOversForResult))
      || Number(minimumOversForResult) < 1
      || Number(minimumOversForResult) > maximumMinimumOvers) {
      errors.minimumOversForResult = `Enter a whole number from 1 to ${maximumMinimumOvers}.`
    }

    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) {
      setError(Object.values(errors).join(' '))
      return
    }

    clearSavedMatch()
    setForecast(null)
    setScorecard(null)
    setMatchResult(null)
    setMatchActive(false)
    setLastUpdatedAt(null)
    setScoreError('')
    setLoading(true)
    try {
      const oversPerSide = Number(overs)
      const matchForecast = testMode
        ? createTestForecast(city.trim(), startTime, oversPerSide)
        : await getMatchWeather(city.trim(), startTime, oversPerSide)
      const recommendation = calculateMatchRecommendation({
        overs: oversPerSide,
        matchStartMinute: matchForecast.matchStartMinute,
        hours: matchForecast.hours,
      })
      setForecast({ ...matchForecast, recommendation })
      setLastUpdatedAt(Date.now())
    } catch (requestError) {
      if (requestError instanceof CityNotFoundError) {
        setError(`No city found for “${city.trim()}”. Try another city name.`)
      } else if (requestError instanceof MatchTimePassedError) {
        setFieldErrors({ startTime: requestError.message })
        setError(requestError.message)
      } else if (requestError instanceof ForecastCoverageError) {
        setError(requestError.message)
      } else if (requestError instanceof NetworkError) {
        setError('Could not connect to Open-Meteo. Check your internet connection and try again.')
      } else if (requestError instanceof WeatherRequestError) {
        setError(requestError.message)
      } else {
        setError('The forecast could not be loaded. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  const updateField = (field, setter) => (event) => {
    setter(event.target.value)
    setFieldErrors((currentErrors) => ({ ...currentErrors, [field]: '' }))
  }

  const handleOversChange = (event) => {
    const nextOvers = event.target.value
    const nextOversNumber = Number(nextOvers)
    setOvers(nextOvers)
    setFieldErrors((currentErrors) => ({ ...currentErrors, overs: '' }))

    if (!Number.isInteger(nextOversNumber) || nextOversNumber < 1 || nextOversNumber > 50) return

    if (!minimumOversManuallySet) {
      setMinimumOversForResult(String(getDefaultMinimumOversForResult(nextOversNumber)))
    } else if (Number(minimumOversForResult) > nextOversNumber) {
      setMinimumOversForResult(String(nextOversNumber))
    }
  }

  const handleMinimumOversChange = (event) => {
    const nextMinimumOvers = event.target.value
    const oversPerSide = Number(overs)
    setMinimumOversManuallySet(true)
    setMinimumOversForResult(
      nextMinimumOvers !== ''
        && Number.isInteger(Number(nextMinimumOvers))
        && Number.isInteger(oversPerSide)
        && oversPerSide >= 1
        && Number(nextMinimumOvers) > oversPerSide
        ? String(oversPerSide)
        : nextMinimumOvers,
    )
    setFieldErrors((currentErrors) => ({ ...currentErrors, minimumOversForResult: '' }))
  }

  const handleStartMatch = () => {
    if (!forecast) return
    let activeScorecard = scorecard
    if (!activeScorecard) {
      try {
        const matchOvers = forecast.recommendation.oversPerSide
        const minimumOvers = Math.min(Number(minimumOversForResult), matchOvers)
        activeScorecard = createScorecard(
          matchOvers,
          minimumOvers,
        )
        setMinimumOversForResult(String(minimumOvers))
      } catch (scorecardError) {
        setFieldErrors((currentErrors) => ({
          ...currentErrors,
          minimumOversForResult: scorecardError.message,
        }))
        return
      }
    }
    const updatedAt = lastUpdatedAt ?? Date.now()
    persistMatch({
      forecast,
      testMode,
      scorecard: activeScorecard,
      matchActive: true,
      matchResult: null,
      lastUpdatedAt: updatedAt,
    })
    setScorecard(activeScorecard)
    setMatchResult(null)
    setLastUpdatedAt(updatedAt)
    setOverRuns('')
    setOverWickets('')
    setCurrentMinute(getCurrentMinuteInTimeZone(forecast.location.timeZone))
    setTestScenario('clear')
    setRefreshError('')
    setScoreError('')
    setWakeLockStatus('idle')
    setMatchActive(true)
  }

  const handleTestModeChange = (event) => {
    clearSavedMatch()
    setTestMode(event.target.checked)
    setForecast(null)
    setScorecard(null)
    setMatchResult(null)
    setMatchActive(false)
    setError('')
    setLastUpdatedAt(null)
  }

  const handleRecordOver = () => {
    if (!scorecard || overRuns === '' || overWickets === '') {
      setScoreError('Enter the runs and wickets for the completed over.')
      return
    }

    try {
      const updatedScorecard = recordOver(scorecard, Number(overRuns), Number(overWickets))
      const result = getCompletedMatchResult(updatedScorecard)
      const nextMatchActive = result ? false : matchActive
      persistMatch({
        forecast,
        testMode,
        scorecard: updatedScorecard,
        matchActive: nextMatchActive,
        matchResult: result,
        lastUpdatedAt,
      })
      setScorecard(updatedScorecard)
      setMatchResult(result)
      setMatchActive(nextMatchActive)
      setOverRuns('')
      setOverWickets('')
      setScoreError('')
    } catch (scorecardError) {
      setScoreError(scorecardError.message)
    }
  }

  const handleUndoOver = () => {
    if (!scorecard) return
    try {
      const updatedScorecard = undoLastOver(scorecard)
      const result = getCompletedMatchResult(updatedScorecard)
      const nextMatchActive = result ? false : matchActive || Boolean(matchResult)
      persistMatch({
        forecast,
        testMode,
        scorecard: updatedScorecard,
        matchActive: nextMatchActive,
        matchResult: result,
        lastUpdatedAt,
      })
      setScorecard(updatedScorecard)
      setMatchResult(result)
      setMatchActive(nextMatchActive)
      setOverRuns('')
      setOverWickets('')
      setScoreError('')
    } catch (scorecardError) {
      setScoreError(scorecardError.message)
    }
  }

  const handleEndFirstInnings = () => {
    if (!scorecard) return
    const updatedScorecard = endFirstInnings(scorecard)
    persistMatch({
      forecast,
      testMode,
      scorecard: updatedScorecard,
      matchActive,
      matchResult,
      lastUpdatedAt,
    })
    setScorecard(updatedScorecard)
    setOverRuns('')
    setOverWickets('')
    setScoreError('')
  }

  const handleRainStoppedPlay = () => {
    if (!scorecard) return
    const result = getRainStoppedResult(scorecard)
    persistMatch({
      forecast,
      testMode,
      scorecard,
      matchActive: false,
      matchResult: result,
      lastUpdatedAt,
    })
    setMatchResult(result)
    setMatchActive(false)
  }

  const handleEndMatch = () => {
    if (forecast && scorecard) {
      persistMatch({
        forecast,
        testMode,
        scorecard,
        matchActive: false,
        matchResult,
        lastUpdatedAt,
      })
    }
    setMatchActive(false)
  }

  const activeLocation = forecast?.location
  const matchFinishMinute = forecast?.recommendation?.finishMinute
  const wakeLockSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator

  useEffect(() => {
    if (!matchActive || !activeLocation || matchFinishMinute == null) return undefined

    let disposed = false
    let refreshing = false
    const clockTimer = window.setInterval(() => {
      setCurrentMinute(getCurrentMinuteInTimeZone(activeLocation.timeZone))
    }, 60_000)

    let forecastTimer
    if (!testMode) {
      forecastTimer = window.setInterval(async () => {
        if (refreshing) return
        refreshing = true

        try {
          const updated = await refreshMatchWeather(activeLocation, matchFinishMinute)
          if (disposed) return
          setForecast((currentForecast) => currentForecast
            ? { ...currentForecast, hours: updated.hours, previewHours: updated.previewHours }
            : currentForecast)
          setLastUpdatedAt(Date.now())
          setRefreshError('')
        } catch (requestError) {
          if (disposed) return
          const message = requestError instanceof NetworkError
            ? 'Could not connect to Open-Meteo.'
            : 'The forecast refresh failed.'
          setRefreshError(`${message} The previous forecast may be out of date.`)
        } finally {
          refreshing = false
        }
      }, 10 * 60_000)
    }

    return () => {
      disposed = true
      window.clearInterval(clockTimer)
      if (forecastTimer) window.clearInterval(forecastTimer)
    }
  }, [matchActive, testMode, activeLocation, matchFinishMinute])

  useEffect(() => {
    if (!matchActive || !wakeLockSupported) return undefined

    let disposed = false
    let requesting = false
    let shouldReacquire = false
    let sentinel = null

    const requestWakeLock = async () => {
      if (disposed
        || document.visibilityState !== 'visible'
        || requesting
        || (sentinel && !sentinel.released)) {
        return
      }

      requesting = true
      setWakeLockStatus('requesting')
      try {
        const nextSentinel = await navigator.wakeLock.request('screen')
        if (disposed) {
          void nextSentinel.release().catch((releaseError) => {
            console.error('Could not release the screen wake lock.', releaseError)
          })
          return
        }

        sentinel = nextSentinel
        shouldReacquire = false
        nextSentinel.addEventListener('release', () => {
          if (sentinel === nextSentinel) sentinel = null
          if (disposed) return

          if (document.visibilityState === 'visible' && shouldReacquire) {
            void requestWakeLock()
          } else {
            setWakeLockStatus(document.visibilityState === 'visible' ? 'unavailable' : 'waiting')
          }
        }, { once: true })
        setWakeLockStatus('active')
      } catch (requestError) {
        console.error('Could not request the screen wake lock.', requestError)
        if (!disposed) {
          setWakeLockStatus(document.visibilityState === 'visible' ? 'unavailable' : 'waiting')
        }
      } finally {
        requesting = false
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        shouldReacquire = true
        void requestWakeLock()
      } else {
        setWakeLockStatus('waiting')
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    void requestWakeLock()

    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch((releaseError) => {
          console.error('Could not release the screen wake lock.', releaseError)
        })
      }
    }
  }, [matchActive, wakeLockSupported])

  const canStartMatch = forecast
    && !matchResult
    && ['PLAY', 'PLAY SHORTER'].includes(forecast.recommendation.status)
  const firstInningsSummary = scorecard ? getInningsSummary(scorecard, 1) : null
  const secondInningsSummary = scorecard ? getInningsSummary(scorecard, 2) : null
  const currentInningsSummary = scorecard
    ? scorecard.currentInnings === 1 ? firstInningsSummary : secondInningsSummary
    : null
  const currentInningsOvers = scorecard?.innings[scorecard.currentInnings - 1] ?? []
  const canUndoOver = Boolean(scorecard && (
    currentInningsOvers.length > 0
    || (scorecard.currentInnings === 2 && scorecard.innings[0].length > 0)
  ))
  const canRecordOver = Boolean(matchActive
    && scorecard
    && !matchResult
    && currentInningsSummary
    && !currentInningsSummary.allOut
    && currentInningsSummary.oversCompleted < scorecard.oversPerSide)
  const warningHours = testMode && matchActive
    ? createTestWarningHours(currentMinute, testScenario)
    : forecast?.hours ?? []
  const liveWarning = matchActive && currentMinute != null
    ? getLiveWeatherWarning(
      warningHours,
      currentMinute,
      testMode ? Infinity : matchFinishMinute,
    )
    : null

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="wordmark" href="./" aria-label="fairPlay home">
          <svg className="brand-mark" viewBox="0 0 36 36" role="img" aria-label="fairPlay cricket and rain mark">
            <circle cx="18" cy="18" r="16" fill="#286044" />
            <path
              d="M9.5 5.5C19.5 8 25.5 14.5 25.2 21.8C25 26.2 22.2 29.7 17.8 32.2C22.1 27.2 22.1 22.2 19.3 17.7C16.8 13.6 13.4 9.4 9.5 5.5Z"
              fill="#fffef9"
            />
            <path d="M18.4 29.2C20.5 27.8 21.5 27.2 22.5 26.1" fill="none" stroke="#fffef9" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>fairPlay</span>
        </a>
        <span className="topbar-label"><span className="topbar-dot" /> CRICKET, WEATHER, GO</span>
      </header>

      <section className="planner" aria-labelledby="page-title">
        <div className="intro">
          <p className="eyebrow">THE MATCH PLANNER</p>
          <h1 id="page-title">fairPlay</h1>
          <p className="intro-copy">See how the weather lines up with your match.</p>
        </div>

        <form className="match-form" onSubmit={handleSubmit} noValidate>
          <div className="field field-city">
            <label htmlFor="city">Where are you playing?</label>
            <input
              id="city"
              name="city"
              type="text"
              placeholder="Enter a city"
              autoComplete="address-level2"
              value={city}
              onChange={updateField('city', setCity)}
              aria-invalid={Boolean(fieldErrors.city)}
              disabled={loading || matchActive}
            />
          </div>

          <div className="field-grid">
            <div className="field">
              <label htmlFor="start-time">Match start time <span>(today, local city time)</span></label>
              <input
                id="start-time"
                name="start-time"
                type="time"
                value={startTime}
                onChange={updateField('startTime', setStartTime)}
                aria-invalid={Boolean(fieldErrors.startTime)}
                disabled={loading || matchActive}
              />
            </div>
            <div className="field">
              <label htmlFor="overs">Overs per side</label>
              <input
                id="overs"
                name="overs"
                type="number"
                min="1"
                max="50"
                step="1"
                value={overs}
                onChange={handleOversChange}
                aria-invalid={Boolean(fieldErrors.overs)}
                disabled={loading || matchActive}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="minimum-overs">
              Overs<br />
              <span>Team B must bat before rain can decide a winner</span>
            </label>
            <input
              id="minimum-overs"
              name="minimum-overs"
              type="number"
              min="1"
              max={Number.isInteger(Number(overs)) && Number(overs) >= 1 ? overs : 50}
              step="1"
              value={minimumOversForResult}
              onChange={handleMinimumOversChange}
              aria-invalid={Boolean(fieldErrors.minimumOversForResult)}
              disabled={loading || matchActive}
            />
            {fieldErrors.minimumOversForResult && (
              <span className="field-error">{fieldErrors.minimumOversForResult}</span>
            )}
          </div>

          <label className="test-mode-option">
            <input
              type="checkbox"
              checked={testMode}
              onChange={handleTestModeChange}
              disabled={loading || matchActive}
            />
            <span>
              <strong>Test mode</strong>
              <small>Use fake forecasts; no live weather requests.</small>
            </span>
          </label>

          <button className="check-button" type="submit" disabled={loading || matchActive}>
            <span>{loading ? 'Checking forecast…' : 'Check'}</span>
            <span className="button-arrow" aria-hidden="true">{loading ? '…' : '→'}</span>
          </button>
        </form>

        {storageError && <p className="storage-message" role="status">{storageError}</p>}

        {testMode && (
          <p className="test-mode-banner" role="status">
            TEST MODE — simulated forecast data only. It does not reflect real weather.
          </p>
        )}

        <section id="result" className={`result${error ? ' result--error' : ''}${forecast ? ' result--success' : ''}`} aria-live="polite" aria-atomic="true">
          {loading && (
            <div className="result-empty" role="status">
              <span className="result-mark" aria-hidden="true">…</span>
              <p>{testMode ? 'Creating a fake forecast…' : 'Finding the city and checking the forecast…'}</p>
            </div>
          )}

          {!loading && error && (
            <div role="alert">
              <h2 className="result-title">Couldn’t check the forecast</h2>
              <p className="result-error-copy">{error}</p>
            </div>
          )}

          {!loading && !error && !forecast && (
            <div className="result-empty">
              <span className="result-mark" aria-hidden="true">↗</span>
              <p>Your match forecast will show up here.</p>
            </div>
          )}

          {!loading && forecast && (
            <>
              <div className="weather-result-header">
                <div>
                  <p className="eyebrow">{testMode ? 'TEST MATCH FORECAST' : 'MATCH FORECAST'}</p>
                  <h2 className="result-title">{forecast.location.name}, {forecast.location.country}</h2>
                </div>
                <p className="match-start">Starts {forecast.matchStartLabel}</p>
              </div>

              <div className={`recommendation recommendation--${forecast.recommendation.status === 'STOP, STAY INDOORS' ? 'stop' : forecast.recommendation.status.toLowerCase().replace(' ', '-')}`}>
                <p className="eyebrow">LIKELY OUTCOME</p>
                <h3 className="recommendation-title">{forecast.recommendation.status}</h3>
                {forecast.recommendation.oversPerSide != null && (
                  <p className="recommendation-overs">{forecast.recommendation.oversPerSide} overs per side</p>
                )}
                <div className="recommendation-finish">
                  <span>Expected finish</span>
                  <strong>
                    {forecast.recommendation.finishMinute == null
                      ? 'Not safe to estimate'
                      : formatClockMinute(forecast.recommendation.finishMinute, forecast.matchStartMinute)}
                  </strong>
                </div>
                <p className="recommendation-reason">{forecast.recommendation.reason}</p>
              </div>

              {canStartMatch && !matchActive && (
                <button className="start-match-button" type="button" onClick={handleStartMatch}>
                  {scorecard ? 'Resume match' : 'Start match'} <span aria-hidden="true">→</span>
                </button>
              )}

              {matchActive && (
                <section className="match-session" aria-label="Live match monitoring">
                  <div className="match-session-header">
                    <span className="match-live-label"><i /> Match in progress</span>
                    <button className="end-match-button" type="button" onClick={handleEndMatch}>
                      End match
                    </button>
                  </div>
                  <p className={`last-updated${refreshError ? ' last-updated-stale' : ''}`}>
                    Last updated {lastUpdatedAt
                      ? formatLastUpdated(lastUpdatedAt, activeLocation.timeZone)
                      : '—'}
                  </p>
                  {refreshError && <p className="refresh-error" role="status">{refreshError}</p>}
                  {wakeLockSupported && wakeLockStatus === 'active' && (
                    <p className="wake-lock-message">Screen will stay awake during this match.</p>
                  )}
                  {!wakeLockSupported && (
                    <p className="wake-lock-message" role="status">
                      This browser doesn’t support keeping the screen awake. Keep it on manually during the match.
                    </p>
                  )}
                  {wakeLockSupported && wakeLockStatus === 'unavailable' && (
                    <p className="wake-lock-message" role="status">
                      Couldn’t keep the screen awake. Keep it on manually during the match.
                    </p>
                  )}

                  {testMode && (
                    <div className="test-scenario-control">
                      <label htmlFor="test-scenario">Test a warning</label>
                      <select
                        id="test-scenario"
                        value={testScenario}
                        onChange={(event) => setTestScenario(event.target.value)}
                      >
                        <option value="clear">No warning</option>
                        <option value="rain">Rain in 15 minutes</option>
                        <option value="storm">Thunderstorm in 30 minutes</option>
                      </select>
                      <small>Fake warnings appear immediately.</small>
                    </div>
                  )}

                  {liveWarning && (
                    <div className={`live-warning live-warning-${liveWarning.type}`} role="alert">
                      <p className="eyebrow">LIVE WEATHER WARNING</p>
                      <h2>{liveWarning.type === 'storm' ? 'STOP, GO INDOORS' : 'RAIN LIKELY WITHIN 30 MINUTES'}</h2>
                      <p>
                        {liveWarning.type === 'storm'
                          ? `A thunderstorm is likely at ${formatClockMinute(liveWarning.expectedMinute, currentMinute)}. Go indoors.`
                          : `Rain is likely ${liveWarning.expectedMinute <= currentMinute ? 'now' : `around ${formatClockMinute(liveWarning.expectedMinute, currentMinute)}`}.`}
                      </p>
                    </div>
                  )}
                </section>
              )}

              {scorecard && (
                <section className="scorekeeper" aria-label="Match scorekeeper">
                  <div className="scorekeeper-heading">
                    <div>
                      <p className="eyebrow">MATCH SCORE</p>
                      <h2>Scorekeeper</h2>
                    </div>
                    <span className="score-overs-limit">{scorecard.oversPerSide} overs per side</span>
                  </div>

                  <div className="scoreboard">
                    {[firstInningsSummary, secondInningsSummary].map((innings, index) => (
                      <div className="team-score" key={index}>
                        <div>
                          <span className="team-name">Team {index + 1}</span>
                          <strong>{innings.runs}/{innings.wickets}</strong>
                        </div>
                        <span className="team-overs">{innings.oversCompleted} completed overs</span>
                        {scorecard.currentInnings === index + 1 && !matchResult && (
                          <span className="batting-label">Batting now</span>
                        )}
                      </div>
                    ))}
                  </div>

                  <p className="friendly-rule-label">Friendly rule, not official DLS</p>
                  <p className="minimum-overs-note">
                    Rain result needs {Math.min(scorecard.minimumOversForResult, scorecard.oversPerSide)} completed overs.
                  </p>

                  {matchResult && (
                    <div className={`score-result score-result-${matchResult.type}`} role="status">
                      <strong>{matchResult.outcome === 'NO_RESULT' ? 'No result' : matchResult.message}</strong>
                      {matchResult.type === 'friendly' && (
                        <span>
                          Compared both teams after {matchResult.oversCompared} completed overs:
                          {' '}{matchResult.firstRunsAtCutoff}–{matchResult.secondRunsAtCutoff}.
                        </span>
                      )}
                      {matchResult.type === 'no-result' && <span>{matchResult.message}</span>}
                    </div>
                  )}

                  {!matchResult && matchActive && (
                    <>
                      <div className="over-entry">
                        <div className="field">
                          <label htmlFor="over-runs">Runs this over</label>
                          <input
                            id="over-runs"
                            type="number"
                            min="0"
                            step="1"
                            inputMode="numeric"
                            value={overRuns}
                            onChange={(event) => setOverRuns(event.target.value)}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="over-wickets">Wickets this over</label>
                          <input
                            id="over-wickets"
                            type="number"
                            min="0"
                            max="10"
                            step="1"
                            inputMode="numeric"
                            value={overWickets}
                            onChange={(event) => setOverWickets(event.target.value)}
                          />
                        </div>
                        <button
                          className="record-over-button"
                          type="button"
                          onClick={handleRecordOver}
                          disabled={!canRecordOver}
                        >
                          Add completed over
                        </button>
                      </div>

                      {scoreError && <p className="score-error" role="alert">{scoreError}</p>}

                      <div className="scorekeeper-actions">
                        <button
                          className="score-secondary-button"
                          type="button"
                          onClick={handleUndoOver}
                          disabled={!canUndoOver}
                        >
                          Undo last over
                        </button>
                        {scorecard.currentInnings === 1 ? (
                          <button
                            className="score-secondary-button"
                            type="button"
                            onClick={handleEndFirstInnings}
                          >
                            End innings &amp; start chase
                          </button>
                        ) : (
                          <button
                            className="rain-stopped-button"
                            type="button"
                            onClick={handleRainStoppedPlay}
                          >
                            Rain stopped play
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {!matchActive && !matchResult && (
                    <p className="scorekeeper-paused">
                      Match paused. Resume match to continue scoring.
                    </p>
                  )}
                </section>
              )}

              <div className="hourly-weather-list">
                <div className="weather-row weather-row-heading" key="weather-heading">
                  <span>Time range</span>
                  <span>Rain chance</span>
                  <span>Rain amount</span>
                </div>
                {forecast.previewHours.map((hour) => (
                  <div className="weather-row" key={hour.endMinute}>
                    <strong>{hour.timeRange}</strong>
                    <span>{hour.rainChance == null ? '—' : `${hour.rainChance}%`}</span>
                    <span>{hour.rainAmount == null ? '—' : `${Number(hour.rainAmount).toFixed(1)} mm`}</span>
                  </div>
                ))}
              </div>

              <p className="forecast-note">
                Rain values cover the hour shown. The match decision checks the full expected match.
              </p>
            </>
          )}
        </section>

        <p className="footnote">{testMode ? 'Test mode uses simulated data only.' : 'Weather data provided by Open-Meteo.'}</p>
      </section>
    </main>
  )
}

export default App
