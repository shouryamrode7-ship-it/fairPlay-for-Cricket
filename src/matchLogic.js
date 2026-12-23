export const DEFAULT_MINUTES_PER_OVER = 4
export const INNINGS_BREAK_MINUTES = 10
export const MINIMUM_OVERS_PER_SIDE = 5
export const DEFAULT_MINIMUM_OVERS_FOR_RESULT = 5
export const RAIN_WARNING_WINDOW_MINUTES = 30
export const STORM_WARNING_WINDOW_MINUTES = 60

export function getDefaultMinimumOversForResult(oversPerSide) {
  if (!Number.isInteger(oversPerSide) || oversPerSide < 1 || oversPerSide > 50) {
    throw new RangeError('Overs per side must be a whole number from 1 to 50.')
  }
  return Math.min(oversPerSide <= 10 ? 3 : DEFAULT_MINIMUM_OVERS_FOR_RESULT, oversPerSide)
}

export const RAIN_THRESHOLDS = Object.freeze({
  chancePercent: 50,
  amountMm: 0.5,
})

const INNINGS_PER_MATCH = 2
const THUNDERSTORM_CODES = new Set([95, 96, 99])

export class ForecastCoverageError extends Error {}

export function isValidScorecard(scorecard) {
  if (!scorecard
    || !Number.isInteger(scorecard.oversPerSide)
    || scorecard.oversPerSide < 1
    || scorecard.oversPerSide > 50
    || !Number.isInteger(scorecard.minimumOversForResult)
    || scorecard.minimumOversForResult < 1
    || scorecard.minimumOversForResult > scorecard.oversPerSide
    || ![1, 2].includes(scorecard.currentInnings)
    || typeof scorecard.firstInningsComplete !== 'boolean'
    || scorecard.firstInningsComplete !== (scorecard.currentInnings === 2)
    || !Array.isArray(scorecard.innings)
    || scorecard.innings.length !== 2) {
    return false
  }

  return scorecard.innings.every((overs) => {
    if (!Array.isArray(overs) || overs.length > scorecard.oversPerSide) return false
    let wickets = 0
    for (const over of overs) {
      if (!Number.isInteger(over?.runs) || over.runs < 0
        || !Number.isInteger(over?.wickets) || over.wickets < 0 || over.wickets > 10) {
        return false
      }
      wickets += over.wickets
    }
    return wickets <= 10
  })
}

function assertValidScorecard(scorecard) {
  if (!isValidScorecard(scorecard)) {
    throw new TypeError('The scorecard is invalid.')
  }
}

export function createScorecard(oversPerSide, minimumOversForResult = getDefaultMinimumOversForResult(oversPerSide)) {
  if (!Number.isInteger(oversPerSide) || oversPerSide < 1 || oversPerSide > 50) {
    throw new RangeError('Overs per side must be a whole number from 1 to 50.')
  }
  if (!Number.isInteger(minimumOversForResult)
    || minimumOversForResult < 1
    || minimumOversForResult > oversPerSide) {
    throw new RangeError(`The minimum overs for a rain result must be a whole number from 1 to ${oversPerSide}.`)
  }

  return {
    oversPerSide,
    minimumOversForResult,
    currentInnings: 1,
    firstInningsComplete: false,
    innings: [[], []],
  }
}

export function getInningsSummary(scorecard, inningsNumber) {
  assertValidScorecard(scorecard)
  if (![1, 2].includes(inningsNumber)) {
    throw new RangeError('Innings number must be 1 or 2.')
  }

  const overs = scorecard.innings[inningsNumber - 1]
  const runs = overs.reduce((total, over) => total + over.runs, 0)
  const wickets = overs.reduce((total, over) => total + over.wickets, 0)
  return {
    runs,
    wickets,
    oversCompleted: overs.length,
    allOut: wickets >= 10,
  }
}

export function recordOver(scorecard, runs, wickets) {
  assertValidScorecard(scorecard)
  if (!Number.isInteger(runs) || runs < 0) {
    throw new RangeError('Runs for an over must be a non-negative whole number.')
  }
  if (!Number.isInteger(wickets) || wickets < 0 || wickets > 10) {
    throw new RangeError('Wickets for an over must be a whole number from 0 to 10.')
  }

  const inningsNumber = scorecard.currentInnings
  const summary = getInningsSummary(scorecard, inningsNumber)
  const innings = scorecard.innings[inningsNumber - 1]
  if (innings.length >= scorecard.oversPerSide || summary.allOut) {
    throw new RangeError('This innings is already complete.')
  }
  if (summary.wickets + wickets > 10) {
    throw new RangeError('A team cannot lose more than 10 wickets.')
  }
  if (inningsNumber === 2 && getCompletedMatchResult(scorecard)) {
    throw new RangeError('The match result is already decided.')
  }

  return {
    ...scorecard,
    innings: scorecard.innings.map((overList, index) => (
      index === inningsNumber - 1 ? [...overList, { runs, wickets }] : overList
    )),
  }
}

export function undoLastOver(scorecard) {
  assertValidScorecard(scorecard)
  const inningsIndex = scorecard.currentInnings - 1
  const currentOvers = scorecard.innings[inningsIndex]

  if (currentOvers.length > 0) {
    return {
      ...scorecard,
      innings: scorecard.innings.map((overList, index) => (
        index === inningsIndex ? overList.slice(0, -1) : overList
      )),
    }
  }

  if (scorecard.currentInnings === 2 && scorecard.innings[0].length > 0) {
    return {
      ...scorecard,
      currentInnings: 1,
      firstInningsComplete: false,
      innings: [scorecard.innings[0].slice(0, -1), []],
    }
  }

  throw new RangeError('There is no over to undo.')
}

export function endFirstInnings(scorecard) {
  assertValidScorecard(scorecard)
  if (scorecard.currentInnings !== 1) {
    throw new RangeError('The first innings has already ended.')
  }
  return {
    ...scorecard,
    currentInnings: 2,
    firstInningsComplete: true,
  }
}

function getResultFromTotals(firstRuns, secondRuns, type, oversCompared = null) {
  const outcome = secondRuns > firstRuns
    ? 'TEAM_2_WIN'
    : secondRuns < firstRuns
      ? 'TEAM_1_WIN'
      : 'TIE'
  const message = outcome === 'TEAM_2_WIN'
    ? 'Team 2 wins.'
    : outcome === 'TEAM_1_WIN'
      ? 'Team 1 wins.'
      : 'The match is a tie.'

  return { type, outcome, firstRuns, secondRuns, oversCompared, message }
}

export function getCompletedMatchResult(scorecard) {
  assertValidScorecard(scorecard)
  if (!scorecard.firstInningsComplete) return null

  const firstInnings = getInningsSummary(scorecard, 1)
  const secondInnings = getInningsSummary(scorecard, 2)
  const secondInningsComplete = secondInnings.allOut
    || secondInnings.oversCompleted >= scorecard.oversPerSide

  if (secondInnings.runs <= firstInnings.runs && !secondInningsComplete) return null
  return getResultFromTotals(firstInnings.runs, secondInnings.runs, 'normal')
}

export function getRainStoppedResult(scorecard) {
  assertValidScorecard(scorecard)
  if (!scorecard.firstInningsComplete) {
    return {
      type: 'no-result',
      outcome: 'NO_RESULT',
      firstRuns: getInningsSummary(scorecard, 1).runs,
      secondRuns: getInningsSummary(scorecard, 2).runs,
      oversCompared: null,
      message: 'No result. The first innings is not complete.',
    }
  }

  const firstInnings = getInningsSummary(scorecard, 1)
  const secondInnings = getInningsSummary(scorecard, 2)
  const secondInningsComplete = secondInnings.allOut
    || secondInnings.oversCompleted >= scorecard.oversPerSide

  if (secondInnings.runs > firstInnings.runs || secondInningsComplete) {
    return getResultFromTotals(firstInnings.runs, secondInnings.runs, 'normal')
  }

  const minimumOvers = Math.min(scorecard.minimumOversForResult, scorecard.oversPerSide)
  if (secondInnings.oversCompleted < minimumOvers) {
    return {
      type: 'no-result',
      outcome: 'NO_RESULT',
      firstRuns: firstInnings.runs,
      secondRuns: secondInnings.runs,
      oversCompared: null,
      message: `No result. Team 2 needs ${minimumOvers} completed overs for the friendly rain rule.`,
    }
  }

  const oversCompared = secondInnings.oversCompleted
  const firstRunsAtCutoff = scorecard.innings[0]
    .slice(0, oversCompared)
    .reduce((total, over) => total + over.runs, 0)
  const secondRunsAtCutoff = scorecard.innings[1]
    .slice(0, oversCompared)
    .reduce((total, over) => total + over.runs, 0)

  return {
    ...getResultFromTotals(firstRunsAtCutoff, secondRunsAtCutoff, 'friendly', oversCompared),
    firstRunsAtCutoff,
    secondRunsAtCutoff,
  }
}

export function calculateMatchLengthMinutes(overs, minutesPerOver = DEFAULT_MINUTES_PER_OVER) {
  if (!Number.isInteger(overs) || overs < 1) {
    throw new RangeError('Overs must be a positive whole number.')
  }
  if (!Number.isFinite(minutesPerOver) || minutesPerOver <= 0) {
    throw new RangeError('Minutes per over must be greater than zero.')
  }

  return overs * INNINGS_PER_MATCH * minutesPerOver + INNINGS_BREAK_MINUTES
}

export function isRainyHour(hour, thresholds = RAIN_THRESHOLDS) {
  const highRainChance = Number.isFinite(hour.rainChance)
    && hour.rainChance >= thresholds.chancePercent
  const highRainAmount = Number.isFinite(hour.rainAmount)
    && hour.rainAmount >= thresholds.amountMm

  return highRainChance || highRainAmount
}

export function getLiveWeatherWarning(hours, nowMinute, matchEndMinute = Infinity) {
  if (!Array.isArray(hours) || !Number.isFinite(nowMinute)) {
    throw new TypeError('Live warnings need forecast hours and a valid current time.')
  }

  const stormDeadline = Math.min(nowMinute + STORM_WARNING_WINDOW_MINUTES, matchEndMinute)
  const stormEvents = []

  for (const hour of hours) {
    if (hour.startMinute >= nowMinute
      && hour.startMinute <= stormDeadline
      && isThunderstorm(hour.weatherCodeStart)) {
      stormEvents.push({ minute: hour.startMinute, timeRange: hour.timeRange })
    }
    if (hour.endMinute >= nowMinute
      && hour.endMinute <= stormDeadline
      && isThunderstorm(hour.weatherCodeEnd)) {
      stormEvents.push({ minute: hour.endMinute, timeRange: hour.timeRange })
    }
  }

  stormEvents.sort((first, second) => first.minute - second.minute)
  if (stormEvents.length > 0) {
    return {
      type: 'storm',
      expectedMinute: stormEvents[0].minute,
      timeRange: stormEvents[0].timeRange,
    }
  }

  const rainDeadline = Math.min(nowMinute + RAIN_WARNING_WINDOW_MINUTES, matchEndMinute)
  const rainyHour = hours
    .filter((hour) => isRainyHour(hour)
      && hour.endMinute > nowMinute
      && hour.startMinute <= rainDeadline
      && Math.max(hour.startMinute, nowMinute) < matchEndMinute)
    .sort((first, second) => first.startMinute - second.startMinute)[0]

  if (!rainyHour) return null

  return {
    type: 'rain',
    expectedMinute: Math.max(rainyHour.startMinute, nowMinute),
    timeRange: rainyHour.timeRange,
  }
}

function isThunderstorm(code) {
  return THUNDERSTORM_CODES.has(code)
}

function getHoursCoveringMatch(hours, matchStartMinute, matchEndMinute) {
  const orderedHours = [...hours]
    .filter((hour) => Number.isFinite(hour.startMinute)
      && Number.isFinite(hour.endMinute)
      && hour.endMinute > hour.startMinute)
    .sort((first, second) => first.startMinute - second.startMinute)

  let coveredUntil = matchStartMinute
  const matchHours = []

  for (const hour of orderedHours) {
    if (hour.endMinute <= coveredUntil) continue
    if (hour.startMinute > coveredUntil) break

    matchHours.push(hour)
    coveredUntil = Math.max(coveredUntil, hour.endMinute)
    if (coveredUntil >= matchEndMinute) return matchHours
  }

  throw new ForecastCoverageError('The forecast does not cover the full match. Try again later.')
}

function createResult(status, matchStartMinute, oversPerSide, matchLengthMinutes, reason) {
  return {
    status,
    oversPerSide,
    matchLengthMinutes,
    finishMinute: oversPerSide == null ? null : matchStartMinute + matchLengthMinutes,
    reason,
  }
}

export function calculateMatchRecommendation({
  overs,
  matchStartMinute,
  hours,
  minutesPerOver = DEFAULT_MINUTES_PER_OVER,
  rainThresholds = RAIN_THRESHOLDS,
}) {
  if (!Number.isFinite(matchStartMinute)) {
    throw new RangeError('Match start time must be a valid time.')
  }

  const matchLengthMinutes = calculateMatchLengthMinutes(overs, minutesPerOver)
  const matchEndMinute = matchStartMinute + matchLengthMinutes
  const matchHours = getHoursCoveringMatch(hours, matchStartMinute, matchEndMinute)

  const stormHour = matchHours.find((hour) =>
    (hour.startMinute >= matchStartMinute
      && hour.startMinute <= matchEndMinute
      && isThunderstorm(hour.weatherCodeStart))
    || (hour.endMinute >= matchStartMinute
      && hour.endMinute <= matchEndMinute
      && isThunderstorm(hour.weatherCodeEnd)))

  if (stormHour) {
    return createResult(
      'STOP, STAY INDOORS',
      matchStartMinute,
      null,
      matchLengthMinutes,
      `A thunderstorm is likely during ${stormHour.timeRange}; stay indoors.`,
    )
  }

  const rainyHour = matchHours.find((hour) => isRainyHour(hour, rainThresholds))
  if (!rainyHour) {
    return createResult(
      'PLAY',
      matchStartMinute,
      overs,
      matchLengthMinutes,
      'No rainy hours or thunderstorms are likely before the match is expected to finish.',
    )
  }

  if (rainyHour.startMinute <= matchStartMinute) {
    return createResult(
      'WAIT',
      matchStartMinute,
      null,
      matchLengthMinutes,
      `Rain is likely around the match start (${rainyHour.timeRange}); wait for conditions to clear.`,
    )
  }

  if (matchEndMinute < rainyHour.startMinute) {
    return createResult(
      'PLAY',
      matchStartMinute,
      overs,
      matchLengthMinutes,
      `Rain is likely after the match is expected to finish (${rainyHour.timeRange}).`,
    )
  }

  const minutesUntilRain = rainyHour.startMinute - matchStartMinute
  const oversThatFit = Math.floor(
    (minutesUntilRain - INNINGS_BREAK_MINUTES - 1) / (INNINGS_PER_MATCH * minutesPerOver),
  )

  if (oversThatFit < MINIMUM_OVERS_PER_SIDE) {
    return createResult(
      'WAIT',
      matchStartMinute,
      null,
      matchLengthMinutes,
      `Rain is likely in ${rainyHour.timeRange}; fewer than ${MINIMUM_OVERS_PER_SIDE} overs per side fit beforehand.`,
    )
  }

  const shorterOvers = Math.min(overs - 1, oversThatFit)
  const shorterMatchLength = calculateMatchLengthMinutes(shorterOvers, minutesPerOver)
  return createResult(
    'PLAY SHORTER',
    matchStartMinute,
    shorterOvers,
    shorterMatchLength,
    `Rain is likely in ${rainyHour.timeRange}; ${shorterOvers} overs per side should finish beforehand.`,
  )
}
