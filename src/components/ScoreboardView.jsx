import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../supabase'
import { computeScoreDeltas, getTimerRemaining, SHEEP_TITLES, getSheepSrc, getPlayerHue } from '../gameLogic'

export default function ScoreboardView() {
  const { roomCode } = useParams()

  const [game, setGame]         = useState(null)
  const [players, setPlayers]   = useState([])
  const [answers, setAnswers]   = useState([])
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState('')
  const [timer, setTimer]         = useState(0)
  const [preVote, setPreVote]     = useState(0)
  const [sheepAnimated, setSheepAnimated] = useState(false)

  const gameIdRef = useRef(null)
  const timerRef  = useRef(null)

  useEffect(() => {
    load()

    const channel = supabase
      .channel(`scoreboard-${roomCode}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games',
          filter: `room_code=eq.${roomCode}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'answers' }, () => load())
      .subscribe()

    return () => supabase.removeChannel(channel)
  }, [roomCode])

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current)
    if (!game || game.status !== 'active' || game.question_phase !== 'voting') {
      setTimer(0)
      return
    }

    const tick = () => {
      if (game.timer_paused) {
        setTimer(game.timer_remaining_secs ?? 0)
      } else if (game.timer_ends_at) {
        setTimer(Math.max(0, Math.ceil((new Date(game.timer_ends_at) - Date.now()) / 1000)))
      } else {
        setTimer(null)
      }
      setPreVote(game.voting_opens_at
        ? Math.max(0, Math.ceil((new Date(game.voting_opens_at) - Date.now()) / 1000))
        : 0)
    }

    tick()
    timerRef.current = setInterval(tick, 500)
    return () => clearInterval(timerRef.current)
  }, [game])

  // Trigger sheep run animation shortly after reveal phase begins
  useEffect(() => {
    setSheepAnimated(false)
    if (!game || game.question_phase !== 'reveal') return
    const t = setTimeout(() => setSheepAnimated(true), 200)
    return () => clearTimeout(t)
  }, [game?.question_phase, game?.current_question])

  async function load() {
    const { data: gameData } = await supabase
      .from('games')
      .select('*')
      .eq('room_code', roomCode)
      .single()

    if (!gameData) { setError('Game not found.'); setLoading(false); return }
    gameIdRef.current = gameData.id

    const { data: playersData } = await supabase
      .from('players')
      .select('*')
      .eq('game_id', gameData.id)
      .order('score', { ascending: false })

    const { data: answersData } = await supabase
      .from('answers')
      .select('*')
      .eq('game_id', gameData.id)
      .eq('question_index', gameData.current_question)

    setGame(gameData)
    setPlayers(playersData || [])
    setAnswers(answersData || [])
    setLoading(false)
  }

  if (loading) return <div className="center"><div className="spinner" /></div>
  if (error)   return <div className="center"><p className="error-msg">{error}</p></div>
  if (!game)   return null

  const questions = game.questions || []
  const q = questions[game.current_question]

  // ---- Waiting ----
  if (game.status === 'waiting') {
    const joinUrl = `${window.location.origin}${window.location.pathname}#/?room=${roomCode}`
    return (
      <div className="scoreboard-wrap">
        <div className="waiting-header">
          <div className="scoreboard-title">Sheep</div>
          <div className="waiting-join-row">
            <div className="waiting-qr">
              <QRCodeSVG value={joinUrl} size={110} bgColor="#fff" fgColor="#1a1a2e" />
            </div>
            <div>
              <div style={{ fontSize: '0.85rem', color: '#333', fontWeight: 700 }}>Scan to join</div>
              <div style={{ fontSize: '1.4rem', color: '#1a1a2e', fontWeight: 900, letterSpacing: '0.15em', marginTop: '0.2rem' }}>{roomCode}</div>
              <div style={{ fontSize: '0.7rem', color: '#555', marginTop: '0.2rem' }}>or enter code at join screen</div>
            </div>
          </div>
        </div>

        <div className="meadow-strip">
          {players.length === 0
            ? <div className="meadow-empty-msg">Waiting for players to join…</div>
            : players.map(p => <SheepFigure key={p.id} player={p} allPlayers={players} type="idle" />)
          }
        </div>

        <div className="sb-player-list">
          {players.map((p, i) => (
            <div key={p.id} className="sb-player-row">
              <SheepAvatar player={p} allPlayers={players} />
              <span className="sb-rank" style={{ color: 'var(--dim)' }}>{i + 1}</span>
              <span className="sb-name">{p.name}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // ---- Game Over ----
  if (game.status === 'ended') {
    return (
      <div className="scoreboard-wrap">
        <div className="scoreboard-header">
          <div className="scoreboard-title">Sheep</div>
          <div className="scoreboard-round">Final Results</div>
        </div>
        <div className="sb-player-list">
          {players.map((p, i) => (
            <div key={p.id} className={`sb-player-row ${i < 3 ? 'sb-top' : ''}`}>
              <SheepAvatar player={p} allPlayers={players} />
              <span className="sb-rank" style={{ color: rankColor(i) }}>{i + 1}</span>
              <span className="sb-name">{p.name}</span>
              {SHEEP_TITLES[i] && (
                <span className="sheep-title-badge" style={{ background: rankBadgeBg(i), color: rankColor(i) }}>
                  {SHEEP_TITLES[i]}
                </span>
              )}
              <span className="sb-score" style={{ color: rankColor(i) }}>{p.score}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // ---- Active: voting phase ----
  if (game.question_phase === 'voting') {
    const answeredCount = answers.length
    const showTimer = timer !== null && game.timer_ends_at
    const votingLocked = preVote > 0

    return (
      <div className="scoreboard-wrap">
        <div className="sb-top-bar">
          <div className="sb-game-label">Sheep</div>
          <div className="sb-question-counter">Question {game.current_question + 1} / {questions.length}</div>
          {showTimer && !votingLocked && (
            <div className={`sb-timer ${timer <= 5 && !game.timer_paused ? 'sb-timer-urgent' : ''}`}>
              {game.timer_paused ? `${game.timer_remaining_secs}s ⏸` : `${timer}s`}
            </div>
          )}
        </div>

        {q && (
          <div className="sb-question-block">
            <div className="sb-question-text">{q.text}</div>
            {votingLocked ? (
              <div className="sb-prevote">
                <div className="sb-prevote-number">{preVote}</div>
                <div className="sb-prevote-label">Read the question — voting opens soon!</div>
              </div>
            ) : (
              <>
                <div className="sb-choices-voting">
                  <div className="sb-choice-pill choice-pill-a">{q.choices[0]}</div>
                  <div className="sb-choice-pill choice-pill-b">{q.choices[1]}</div>
                </div>
                <div className="sb-answered-count">
                  {answeredCount} / {players.length} answered
                </div>
              </>
            )}
          </div>
        )}

        <div className="meadow-strip">
          {players.map(p => <SheepFigure key={p.id} player={p} allPlayers={players} type="idle" />)}
        </div>

        <div className="sb-player-list sb-player-list-compact">
          {players.map((p, i) => (
            <div key={p.id} className="sb-player-row sb-player-row-sm">
              <SheepAvatar player={p} allPlayers={players} />
              <span className="sb-rank" style={{ color: rankColor(i) }}>{i + 1}</span>
              <span className="sb-name">{p.name}</span>
              <span className="sb-answered-dot" style={{
                background: answers.find(a => a.player_id === p.id) ? 'var(--green)' : 'var(--border)'
              }} />
              <span className="sb-score" style={{ color: rankColor(i) }}>{p.score}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // ---- Active: reveal phase ----
  if (game.question_phase === 'reveal') {
    const counts = [0, 1].map(c => answers.filter(a => a.choice === c).length)
    const total = counts[0] + counts[1]
    const majorityChoice = counts[0] > counts[1] ? 0 : counts[1] > counts[0] ? 1 : -1
    const deltas = computeScoreDeltas(players, answers)

    return (
      <div className="scoreboard-wrap">
        <div className="sb-top-bar">
          <div className="sb-game-label">Sheep</div>
          <div className="sb-question-counter">Question {game.current_question + 1} / {questions.length} — Results</div>
        </div>

        {q && (
          <div className="sb-question-block">
            <div className="sb-question-text">{q.text}</div>
            <div className="sb-reveal-choices">
              {[0, 1].map(c => {
                const pct = total > 0 ? Math.round((counts[c] / total) * 100) : 0
                const isMajority = c === majorityChoice || majorityChoice === -1
                return (
                  <div key={c} className={`sb-reveal-row ${isMajority ? 'sb-majority' : 'sb-minority'}`}>
                    <div className="sb-reveal-label">
                      {isMajority && <span className="sb-crown">★</span>}
                      {q.choices[c]}
                    </div>
                    <div className="sb-reveal-bar-wrap">
                      <div className="sb-reveal-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="sb-reveal-pct">{pct}%</div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Animated pasture — sheep run from center to their chosen side */}
        {q && (
          <div className="meadow-strip meadow-strip-animated">
            <div className="pasture-label-left">{q.choices[0]}</div>
            <div className="pasture-label-right">{q.choices[1]}</div>
            {players.map(p => {
              const answer = answers.find(a => a.player_id === p.id)
              let targetX = 0
              let flipped = false

              if (answer != null) {
                const side = answer.choice
                const sideAnswers = answers
                  .filter(a => a.choice === side)
                  .sort((a, b) => new Date(a.submitted_at) - new Date(b.submitted_at))
                const rank = sideAnswers.findIndex(a => a.player_id === p.id)
                const n = sideAnswers.length

                if (side === 0) {
                  // A side → goes left. Fastest = farthest left (most negative X).
                  // GIF faces right by default, so flip to face left.
                  targetX = n === 1 ? -42 : -(42 - 34 * rank / (n - 1))
                  flipped = true
                } else {
                  // B side → goes right. Fastest = farthest right (most positive X).
                  // GIF already faces right, no flip needed.
                  targetX = n === 1 ? 42 : 42 - 34 * rank / (n - 1)
                  flipped = false
                }
              }

              return (
                <SheepFigureAnimated
                  key={p.id}
                  player={p}
                  allPlayers={players}
                  animated={sheepAnimated}
                  targetX={targetX}
                  flipped={flipped}
                />
              )
            })}
          </div>
        )}

        <div className="sb-player-list">
          {players.map((p, i) => {
            const delta = deltas[p.id] ?? 0
            return (
              <div key={p.id} className="sb-player-row">
                <SheepAvatar player={p} allPlayers={players} />
                <span className="sb-rank" style={{ color: rankColor(i) }}>{i + 1}</span>
                <span className="sb-name">{p.name}</span>
                {delta !== 0 && (
                  <span className={`sb-delta ${delta > 0 ? 'delta-pos' : 'delta-neg'}`}>
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                )}
                <span className="sb-score" style={{ color: rankColor(i) }}>{p.score}</span>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return null
}

// Animated sheep — spread in a visible row during idle, slide to their side on reveal
function SheepFigureAnimated({ player, allPlayers, animated, targetX, flipped }) {
  const [settled, setSettled] = useState(false)
  const hue = getPlayerHue(allPlayers, player.id)

  // Compute this sheep's position in the initial idle row.
  // Sorted by UUID for stability; evenly spread across the center.
  const sorted = [...allPlayers].sort((a, b) => a.id.localeCompare(b.id))
  const idx = sorted.findIndex(p => p.id === player.id)
  const N = allPlayers.length
  const step = N <= 1 ? 0 : Math.min(60 / (N - 1), 10) // vw between sheep
  const initialX = (idx - (N - 1) / 2) * step          // vw from center

  // Non-answerers (targetX === 0) stay in their row position throughout.
  const shouldAnimate = animated && targetX !== 0
  const isRunning    = shouldAnimate && !settled

  return (
    <div
      className="sheep-figure-animated"
      style={{
        transform: shouldAnimate
          ? `translateX(calc(-50% + ${targetX}vw))`
          : `translateX(calc(-50% + ${initialX}vw))`,
        transition: shouldAnimate
          ? 'transform 1.5s cubic-bezier(0.25, 0.46, 0.45, 0.94)'
          : 'none',
      }}
      onTransitionEnd={e => {
        if (e.propertyName === 'transform') setSettled(true)
      }}
    >
      <img
        src={getSheepSrc(player.gender, isRunning ? 'run' : 'idle')}
        className="sheep-img"
        style={{
          filter: `hue-rotate(${hue}deg)`,
          transform: (isRunning && flipped) ? 'scaleX(-1)' : undefined,
        }}
        alt={player.name}
      />
      <div className="sheep-name-label">{player.name}</div>
    </div>
  )
}

// Sheep in the pasture (larger, with name label)
function SheepFigure({ player, allPlayers, type, flipped = false }) {
  const hue = getPlayerHue(allPlayers, player.id)
  return (
    <div className="sheep-figure">
      <img
        src={getSheepSrc(player.gender, type)}
        className="sheep-img"
        style={{ filter: `hue-rotate(${hue}deg)`, transform: flipped ? 'scaleX(-1)' : undefined }}
        alt={player.name}
      />
      <div className="sheep-name-label">{player.name}</div>
    </div>
  )
}

// Small circular avatar for player list rows
function SheepAvatar({ player, allPlayers }) {
  const hue = getPlayerHue(allPlayers, player.id)
  return (
    <img
      src={getSheepSrc(player.gender, 'profile')}
      className="sheep-avatar"
      style={{ filter: `hue-rotate(${hue}deg)` }}
      alt=""
    />
  )
}

function rankColor(i) {
  if (i === 0) return 'var(--gold)'
  if (i === 1) return '#c0c0c0'
  if (i === 2) return '#cd7f32'
  return 'var(--dim)'
}

function rankBadgeBg(i) {
  if (i === 0) return '#2a220a'
  if (i === 1) return '#1a1a1a'
  if (i === 2) return '#1a1008'
  return 'transparent'
}
