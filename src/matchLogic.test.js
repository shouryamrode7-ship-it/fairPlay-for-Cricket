import { describe, expect, it } from 'vitest'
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
  isRainyHour,
  recordOver,
  undoLastOver,
} from './matchLogic.js'

function makeHours(count, changes = {}, firstStartMinute = 0) {
  return Array.from({ length: count }, (_, index) => ({
    startMinute: firstStartMinute + index * 60,
    endMinute: firstStartMinute + (index + 1) * 60,
    timeRange: `${index}:00–${index + 1}:00`,
    rainChance: 0,
    rainAmount: 0,
    weatherCodeStart: 0,
    weatherCodeEnd: 0,
    ...changes[index],
  }))
}

function recommend(overrides = {}) {
  return calculateMatchRecommendation({
    overs: 20,
    matchStartMinute: 0,
    hours: makeHours(4),
    ...overrides,
  })
}

describe('calculateMatchLengthMinutes', () => {
  it('includes both innings and the break', () => {
    expect(calculateMatchLengthMinutes(20)).toBe(170)
  })

  it('accepts a different minutes-per-over estimate', () => {
    expect(calculateMatchLengthMinutes(20, 5)).toBe(210)
  })
})

describe('isRainyHour', () => {
  it('uses the 50 percent chance threshold', () => {
    expect(isRainyHour({ rainChance: 50, rainAmount: 0 })).toBe(true)
    expect(isRainyHour({ rainChance: 49, rainAmount: 0 })).toBe(false)
  })

  it('uses the 0.5 mm amount threshold independently', () => {
    expect(isRainyHour({ rainChance: 0, rainAmount: 0.5 })).toBe(true)
    expect(isRainyHour({ rainChance: 0, rainAmount: 0.49 })).toBe(false)
  })

  it('allows the rain thresholds to be changed', () => {
    const stricterThresholds = { chancePercent: 60, amountMm: 1 }
    expect(isRainyHour({ rainChance: 50, rainAmount: 0.5 }, stricterThresholds)).toBe(false)
    expect(isRainyHour({ rainChance: 60, rainAmount: 0 }, stricterThresholds)).toBe(true)
  })
})

describe('getLiveWeatherWarning', () => {
  const nowMinute = 16 * 60

  it('warns for rain exactly 30 minutes ahead and reports the expected time', () => {
    const warning = getLiveWeatherWarning([{
      startMinute: nowMinute + 30,
      endMinute: nowMinute + 90,
      timeRange: '4:30–5:30',
      rainChance: 50,
      rainAmount: 0,
    }], nowMinute)

    expect(warning).toEqual({
      type: 'rain',
      expectedMinute: nowMinute + 30,
      timeRange: '4:30–5:30',
    })
  })

  it('warns now when a rainy interval is already underway', () => {
    const warning = getLiveWeatherWarning([{
      startMinute: nowMinute - 20,
      endMinute: nowMinute + 40,
      rainChance: 0,
      rainAmount: 0.5,
    }], nowMinute)

    expect(warning.expectedMinute).toBe(nowMinute)
  })

  it('does not warn for rain beyond the 30-minute window', () => {
    const warning = getLiveWeatherWarning([{
      startMinute: nowMinute + 31,
      endMinute: nowMinute + 91,
      rainChance: 80,
      rainAmount: 0,
    }], nowMinute)

    expect(warning).toBeNull()
  })

  it.each([
    ['start', { startMinute: nowMinute + 20, endMinute: nowMinute + 80, weatherCodeStart: 95 }, nowMinute + 20],
    ['end', { startMinute: nowMinute, endMinute: nowMinute + 60, weatherCodeEnd: 99 }, nowMinute + 60],
  ])('warns for a thunderstorm at the %s timestamp within an hour', (_, hour, expectedMinute) => {
    const warning = getLiveWeatherWarning([{
      timeRange: 'test hour',
      rainChance: 0,
      rainAmount: 0,
      weatherCodeStart: 0,
      weatherCodeEnd: 0,
      ...hour,
    }], nowMinute)

    expect(warning.type).toBe('storm')
    expect(warning.expectedMinute).toBe(expectedMinute)
  })

  it('prioritizes a thunderstorm over rain and respects the match end', () => {
    const warning = getLiveWeatherWarning([
      {
        startMinute: nowMinute + 15,
        endMinute: nowMinute + 75,
        rainChance: 70,
        rainAmount: 0,
      },
      {
        startMinute: nowMinute + 30,
        endMinute: nowMinute + 90,
        weatherCodeStart: 96,
        weatherCodeEnd: 0,
      },
    ], nowMinute, nowMinute + 60)

    expect(warning.type).toBe('storm')
    expect(getLiveWeatherWarning([{
      startMinute: nowMinute + 15,
      endMinute: nowMinute + 75,
      rainChance: 70,
      rainAmount: 0,
    }], nowMinute, nowMinute + 10)).toBeNull()
  })

  it('does not warn for a thunderstorm beyond the one-hour window', () => {
    const warning = getLiveWeatherWarning([{
      startMinute: nowMinute + 61,
      endMinute: nowMinute + 121,
      weatherCodeStart: 95,
      weatherCodeEnd: 0,
    }], nowMinute)

    expect(warning).toBeNull()
  })
})

describe('scorecard and rain-stopped results', () => {
  function addOvers(scorecard, entries) {
    return entries.reduce(
      (current, [runs, wickets]) => recordOver(current, runs, wickets),
      scorecard,
    )
  }

  it.each([
    [20, 5],
    [11, 5],
    [10, 3],
    [1, 1],
  ])('defaults the rain-result minimum for a %s-over match to %s overs', (overs, minimumOvers) => {
    expect(getDefaultMinimumOversForResult(overs)).toBe(minimumOvers)
    expect(createScorecard(overs).minimumOversForResult).toBe(minimumOvers)
  })

  it('does not allow the rain-result minimum to exceed the match length', () => {
    expect(() => createScorecard(3, 4)).toThrow('from 1 to 3')
  })

  it('records each completed over and undoes the last over', () => {
    const scorecard = addOvers(createScorecard(20), [[4, 1], [6, 0]])
    const summary = getInningsSummary(scorecard, 1)

    expect(summary).toEqual({ runs: 10, wickets: 1, oversCompleted: 2, allOut: false })
    expect(getInningsSummary(undoLastOver(scorecard), 1).runs).toBe(4)
  })

  it('starts the second innings and can undo the first innings last over before scoring', () => {
    const firstInnings = addOvers(createScorecard(20), [[8, 0], [4, 1]])
    const secondInnings = endFirstInnings(firstInnings)
    const undone = undoLastOver(secondInnings)

    expect(undone.currentInnings).toBe(1)
    expect(undone.firstInningsComplete).toBe(false)
    expect(getInningsSummary(undone, 1).runs).toBe(8)
  })

  it('returns no result before the configured minimum completed overs', () => {
    let scorecard = addOvers(createScorecard(20), [[8, 0], [4, 0], [2, 0], [1, 0]])
    scorecard = addOvers(endFirstInnings(scorecard), [[3, 0], [1, 0], [4, 0], [0, 0]])

    expect(getRainStoppedResult(scorecard)).toMatchObject({
      type: 'no-result',
      outcome: 'NO_RESULT',
    })
  })

  it('caps the minimum at the full match length when fewer than five overs are scheduled', () => {
    let scorecard = addOvers(createScorecard(3), [[5, 0], [5, 0], [5, 0]])
    scorecard = addOvers(endFirstInnings(scorecard), [[2, 0], [2, 0]])

    expect(getRainStoppedResult(scorecard).message).toContain('needs 3 completed overs')
  })

  it('uses the configured minimum when it is below five overs', () => {
    let scorecard = addOvers(createScorecard(20, 2), [[8, 0], [4, 0], [2, 0]])
    scorecard = addOvers(endFirstInnings(scorecard), [[3, 0], [4, 0]])

    expect(getRainStoppedResult(scorecard)).toMatchObject({
      type: 'friendly',
      oversCompared: 2,
    })
  })

  it('compares both innings after the same number of completed overs', () => {
    let scorecard = addOvers(createScorecard(20), [[8, 0], [10, 0], [5, 0], [4, 0], [3, 0], [20, 0]])
    scorecard = addOvers(endFirstInnings(scorecard), [[2, 0], [10, 0], [5, 0], [4, 0], [3, 0]])
    const result = getRainStoppedResult(scorecard)

    expect(result).toMatchObject({
      type: 'friendly',
      outcome: 'TEAM_1_WIN',
      firstRunsAtCutoff: 30,
      secondRunsAtCutoff: 24,
      oversCompared: 5,
    })
  })

  it('reports a tie when both teams have equal runs at the cutoff', () => {
    let scorecard = addOvers(createScorecard(20), [[4, 0], [6, 0], [2, 0], [2, 0], [1, 0]])
    scorecard = addOvers(endFirstInnings(scorecard), [[4, 0], [6, 0], [2, 0], [2, 0], [1, 0]])

    expect(getRainStoppedResult(scorecard)).toMatchObject({
      type: 'friendly',
      outcome: 'TIE',
      oversCompared: 5,
    })
  })

  it('uses the normal result when the second team passes the target or is all out', () => {
    let chasing = addOvers(createScorecard(20), [[10, 0], [10, 0], [0, 0], [0, 0], [0, 0]])
    chasing = addOvers(endFirstInnings(chasing), [[21, 0]])
    expect(getRainStoppedResult(chasing)).toMatchObject({
      type: 'normal',
      outcome: 'TEAM_2_WIN',
      oversCompared: null,
    })

    let allOut = addOvers(createScorecard(20), [[20, 0], [10, 0], [0, 0], [0, 0], [0, 0]])
    allOut = addOvers(endFirstInnings(allOut), [[2, 5], [2, 5]])
    expect(getRainStoppedResult(allOut)).toMatchObject({
      type: 'normal',
      outcome: 'TEAM_1_WIN',
      oversCompared: null,
    })
  })

  it('shows a normal result when the second innings completes its scheduled overs', () => {
    let scorecard = addOvers(createScorecard(2), [[5, 0], [5, 0]])
    scorecard = addOvers(endFirstInnings(scorecard), [[4, 0], [4, 0]])

    expect(getCompletedMatchResult(scorecard)).toMatchObject({
      type: 'normal',
      outcome: 'TEAM_1_WIN',
    })
  })
})

describe('calculateMatchRecommendation', () => {
  it('plays a clear 20-over match starting at 4:00 PM and finishes at 6:50 PM', () => {
    const result = recommend({
      matchStartMinute: 16 * 60,
      hours: makeHours(4, {}, 16 * 60),
    })

    expect(result.status).toBe('PLAY')
    expect(result.finishMinute).toBe(18 * 60 + 50)
  })

  it('recommends six overs when rain begins at 5:00 PM', () => {
    const result = recommend({
      matchStartMinute: 16 * 60,
      hours: makeHours(4, { 1: { rainAmount: 0.5 } }, 16 * 60),
    })

    expect(result.status).toBe('PLAY SHORTER')
    expect(result.oversPerSide).toBe(6)
  })

  it('waits when rain begins at the 4:00 PM match start', () => {
    const result = recommend({
      matchStartMinute: 16 * 60,
      hours: makeHours(4, { 0: { rainAmount: 0.5 } }, 16 * 60),
    })

    expect(result.status).toBe('WAIT')
  })

  it('recommends play when clear forecast hours cover the full match', () => {
    const result = recommend()

    expect(result.status).toBe('PLAY')
    expect(result.oversPerSide).toBe(20)
    expect(result.finishMinute).toBe(170)
    expect(result.reason).toContain('likely')
  })

  it('plays shorter with the most overs that finish before rain', () => {
    const result = recommend({
      hours: makeHours(4, { 1: { rainChance: 50 } }),
    })

    expect(result.status).toBe('PLAY SHORTER')
    expect(result.oversPerSide).toBe(6)
    expect(result.finishMinute).toBeLessThan(60)
    expect(result.reason).toContain('6 overs per side')
  })

  it('allows exactly five overs when they finish before rain', () => {
    const result = recommend({
      matchStartMinute: 9,
      hours: makeHours(4, { 1: { rainChance: 50 } }),
    })

    expect(result.status).toBe('PLAY SHORTER')
    expect(result.oversPerSide).toBe(5)
    expect(result.finishMinute).toBeLessThan(60)
  })

  it('waits when the first rainy hour is already underway at the start', () => {
    const result = recommend({
      hours: makeHours(4, { 0: { rainAmount: 0.5 } }),
    })

    expect(result.status).toBe('WAIT')
    expect(result.finishMinute).toBeNull()
  })

  it('waits when fewer than five overs can fit before rain', () => {
    const result = recommend({
      matchStartMinute: 30,
      hours: makeHours(5, { 1: { rainChance: 70 } }),
    })

    expect(result.status).toBe('WAIT')
    expect(result.reason).toContain('fewer than 5 overs')
  })

  it.each([
    ['start', { 1: { weatherCodeStart: 95 } }],
    ['end', { 1: { weatherCodeEnd: 99 } }],
  ])('stops play when a thunderstorm appears at the %s of an hour', (_, changes) => {
    const result = recommend({ hours: makeHours(4, changes) })

    expect(result.status).toBe('STOP, STAY INDOORS')
    expect(result.oversPerSide).toBeNull()
    expect(result.finishMinute).toBeNull()
    expect(result.reason).toContain('likely')
  })

  it('prioritizes a thunderstorm over an earlier rain interruption', () => {
    const result = recommend({
      overs: 30,
      hours: makeHours(6, {
        1: { rainChance: 80 },
        3: { weatherCodeEnd: 96 },
      }),
    })

    expect(result.status).toBe('STOP, STAY INDOORS')
  })

  it('does not stop for a thunderstorm timestamp after the match ends', () => {
    const result = recommend({
      hours: makeHours(4, { 2: { weatherCodeEnd: 95 } }),
    })

    expect(result.status).toBe('PLAY')
  })

  it('requires hourly data to cover the full match', () => {
    expect(() => recommend({ hours: makeHours(2) })).toThrow(ForecastCoverageError)
  })
})
