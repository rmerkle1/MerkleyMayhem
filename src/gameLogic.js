export function getDeviceId() {
  let id = localStorage.getItem('mm_device_id')
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem('mm_device_id', id)
  }
  return id
}

export function getStoredPlayerId(roomCode) {
  return localStorage.getItem(`mm_player_${roomCode}`)
}

export function setStoredPlayerId(roomCode, playerId) {
  localStorage.setItem(`mm_player_${roomCode}`, playerId)
}

export function clearStoredPlayerId(roomCode) {
  localStorage.removeItem(`mm_player_${roomCode}`)
}

// Compute score deltas for a resolved question.
// answers: [{ player_id, choice (0|1), submitted_at }]
// players: [{ id }]
// Returns: { [playerId]: delta }
export function computeScoreDeltas(players, answers) {
  const deltas = {}
  players.forEach(p => { deltas[p.id] = 0 })

  if (answers.length === 0) return deltas

  const counts = [0, 1].map(c => answers.filter(a => a.choice === c).length)

  // Tie: everyone who voted gets 1 point, no bonuses or penalties
  if (counts[0] === counts[1]) {
    answers.forEach(a => { deltas[a.player_id] = 1 })
    return deltas
  }

  const majorityChoice = counts[0] > counts[1] ? 0 : 1
  const sorted = answers
    .filter(a => a.choice === majorityChoice)
    .sort((a, b) => new Date(a.submitted_at) - new Date(b.submitted_at))

  sorted.forEach((a, i) => {
    const n = sorted.length
    let delta = 1
    if (n === 1)        delta = 2    // only one — gets full 1st bonus
    else if (i === 0)   delta = 2    // 1st: base + 1 extra
    else if (i === n - 1) delta = 0.5  // last: base − 0.5
    else if (i <= 2)    delta = 1.5  // 2nd and 3rd: base + 0.5 extra
    deltas[a.player_id] = delta
  })

  return deltas
}

export function getTimerRemaining(game) {
  if (!game) return 0
  if (game.timer_paused) return game.timer_remaining_secs ?? 0
  if (!game.timer_ends_at) return 0
  return Math.max(0, Math.ceil((new Date(game.timer_ends_at) - Date.now()) / 1000))
}

export function getPreVoteRemaining(game) {
  if (!game || !game.voting_opens_at) return 0
  return Math.max(0, Math.ceil((new Date(game.voting_opens_at) - Date.now()) / 1000))
}

// Titles for top 3 finishers
export const SHEEP_TITLES = ['GOAT sheep', 'ALPHA sheep', 'BETA sheep']

// Returns the src path for a sheep image.
// gender: 'male' | 'female'   type: 'idle' | 'run' | 'profile'
export function getSheepSrc(gender, type) {
  const color = gender === 'female' ? 'white' : 'black'
  const ext   = type === 'profile' ? 'png' : 'gif'
  return `${import.meta.env.BASE_URL}sheep/sheep-${color}-${type}.${ext}`
}

// Returns the hue-rotate degree for a player based on their stable position
// in the game's player list (sorted by UUID for consistency).
// Increments of 45° as specified: player 1 → 45°, player 2 → 90°, etc.
export function getPlayerHue(players, playerId) {
  const sorted = [...players].sort((a, b) => a.id.localeCompare(b.id))
  const index  = sorted.findIndex(p => p.id === playerId)
  return index === -1 ? 0 : ((index + 1) * 45) % 360
}
