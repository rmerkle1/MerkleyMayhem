import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { getStoredPlayerId, clearStoredPlayerId, computeScoreDeltas, SHEEP_TITLES, getSheepSrc, getPlayerHue } from '../gameLogic'

const PRE_VOTE_SECS = 10

export default function PlayerView() {
  const { roomCode } = useParams()
  const navigate = useNavigate()

  const [game, setGame]           = useState(null)
  const [player, setPlayer]       = useState(null)
  const [allPlayers, setAllPlayers] = useState([])
  const [answers, setAnswers]     = useState([])
  const [myAnswer, setMyAnswer]   = useState(null)
  const [loading, setLoading]     = useState(true)
  const [error, setError]         = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [timer, setTimer]         = useState(0)
  const [preVote, setPreVote]     = useState(0)

  const myPlayerId = getStoredPlayerId(roomCode)
  const gameIdRef  = useRef(null)
  const timerRef   = useRef(null)

  useEffect(() => {
    if (!myPlayerId) { navigate('/'); return }

    let channel
    load().then(() => {
      if (!gameIdRef.current) return
      channel = supabase
        .channel(`player-${roomCode}-${gameIdRef.current}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'games',
            filter: `room_code=eq.${roomCode}` }, () => load())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'players',
            filter: `game_id=eq.${gameIdRef.current}` }, () => load())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'answers',
            filter: `game_id=eq.${gameIdRef.current}` }, () => load())
        .subscribe()
    })

    return () => {
      if (channel) supabase.removeChannel(channel)
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [roomCode, myPlayerId])

  // Live countdown timers (main + pre-vote)
  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current)
    if (!game || game.status !== 'active' || game.question_phase !== 'voting') {
      setTimer(0)
      setPreVote(0)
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

    const me = (playersData || []).find(p => p.id === myPlayerId)
    if (!me) { clearStoredPlayerId(roomCode); navigate('/'); return }

    const { data: answersData } = await supabase
      .from('answers')
      .select('*')
      .eq('game_id', gameData.id)
      .eq('question_index', gameData.current_question)

    const myAns = (answersData || []).find(a => a.player_id === myPlayerId) || null

    setGame(gameData)
    setAllPlayers(playersData || [])
    setPlayer(me)
    setAnswers(answersData || [])
    setMyAnswer(myAns)
    setLoading(false)
  }

  async function submitAnswer(choice) {
    if (submitting || myAnswer || !game || game.question_phase !== 'voting') return
    // Reject during pre-vote countdown
    if (game.voting_opens_at && new Date(game.voting_opens_at) > new Date()) return
    // Reject if timer has expired (and is not paused)
    if (!game.timer_paused && game.timer_ends_at && new Date(game.timer_ends_at) < new Date()) return

    setSubmitting(true)
    try {
      const { error: aErr } = await supabase.from('answers').insert({
        game_id:        gameIdRef.current,
        player_id:      myPlayerId,
        question_index: game.current_question,
        choice,
      })
      if (!aErr) await load()
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <div className="center"><div className="spinner" /></div>
  if (error)   return <div className="center"><p className="error-msg">{error}</p></div>
  if (!game || !player) return null

  const questions = game.questions || []
  const q = questions[game.current_question]

  // ---- Waiting to start ----
  if (game.status === 'waiting') {
    return (
      <div className="player-wrap">
        <PlayerHeader player={player} allPlayers={allPlayers} roomCode={roomCode} />
        <div className="waiting-msg">
          <div className="spinner" />
          <div className="big">Waiting for host to start…</div>
          <div>{allPlayers.length} player{allPlayers.length !== 1 ? 's' : ''} joined</div>
        </div>
      </div>
    )
  }

  // ---- Game over ----
  if (game.status === 'ended') {
    const rank = allPlayers.findIndex(p => p.id === myPlayerId) + 1
    const title = SHEEP_TITLES[rank - 1]
    return (
      <div className="player-wrap">
        <PlayerHeader player={player} allPlayers={allPlayers} roomCode={roomCode} />
        <div className="game-ended-banner">
          Game Over!
          <div style={{ fontSize: '1rem', fontWeight: 400, marginTop: '0.5rem', color: 'var(--dim)' }}>
            Final score: <span style={{ color: 'var(--accent)', fontWeight: 800 }}>{player.score}</span>
          </div>
          {title && (
            <div style={{ fontSize: '1.1rem', marginTop: '0.75rem', color: 'var(--gold)' }}>
              You are the {title}!
            </div>
          )}
        </div>
      </div>
    )
  }

  if (!q) {
    return (
      <div className="player-wrap">
        <PlayerHeader player={player} allPlayers={allPlayers} roomCode={roomCode} />
        <div className="waiting-msg"><div className="big">Waiting for question…</div></div>
      </div>
    )
  }

  // ---- Reveal phase ----
  if (game.question_phase === 'reveal') {
    const counts = [0, 1].map(c => answers.filter(a => a.choice === c).length)
    const total = counts[0] + counts[1]
    const majorityChoice = counts[0] > counts[1] ? 0 : counts[1] > counts[0] ? 1 : -1
    const deltas = computeScoreDeltas(allPlayers, answers)
    const myDelta = myAnswer != null ? (deltas[myPlayerId] ?? 0) : null

    return (
      <div className="player-wrap">
        <PlayerHeader player={player} allPlayers={allPlayers} roomCode={roomCode} />
        <div className="question-number">Question {game.current_question + 1} of {questions.length}</div>
        <div className="question-text">{q.text}</div>

        <div className="reveal-choices">
          {[0, 1].map(c => {
            const pct = total > 0 ? Math.round((counts[c] / total) * 100) : 0
            const isMajority = c === majorityChoice || majorityChoice === -1
            const isMyChoice = myAnswer?.choice === c
            return (
              <div key={c} className={`reveal-choice ${isMajority ? 'majority' : 'minority'} ${isMyChoice ? 'my-choice' : ''}`}>
                <div className="reveal-choice-label">
                  <span>{q.choices[c]}</span>
                  {isMyChoice && <span className="your-pick-badge">Your pick</span>}
                </div>
                <div className="reveal-bar-wrap">
                  <div className="reveal-bar" style={{ width: `${pct}%` }} />
                </div>
                <div className="reveal-pct">{pct}%  ({counts[c]})</div>
              </div>
            )
          })}
        </div>

        <div className={`result-banner ${myDelta == null ? 'result-none' : myDelta > 0 ? 'result-win' : 'result-lose'}`}>
          {myDelta == null
            ? "You didn't answer this question"
            : myDelta > 0
              ? `+${myDelta} pts!`
              : 'No points this round'}
        </div>
      </div>
    )
  }

  // ---- Voting phase ----
  const timerExpired = !game.timer_paused && game.timer_ends_at && new Date(game.timer_ends_at) < new Date()
  const showTimer = timer !== null && game.timer_ends_at
  const votingLocked = preVote > 0

  return (
    <div className="player-wrap">
      <PlayerHeader player={player} allPlayers={allPlayers} roomCode={roomCode} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '1rem' }}>
        <div className="question-number">Question {game.current_question + 1} of {questions.length}</div>
        {showTimer && !votingLocked && (
          <div className={`player-timer ${timer <= 5 && !game.timer_paused ? 'timer-urgent' : ''}`}>
            {game.timer_paused ? `${game.timer_remaining_secs}s ⏸` : `${timer}s`}
          </div>
        )}
      </div>

      <div className="question-text">{q.text}</div>

      {myAnswer ? (
        <div className="waiting-msg">
          <div className="spinner" />
          <div className="big">Locked in!</div>
          <div>Your choice: <strong style={{ color: 'var(--accent)' }}>{q.choices[myAnswer.choice]}</strong></div>
          <div style={{ color: 'var(--dim)', fontSize: '0.85rem' }}>
            {answers.length} / {allPlayers.length} answered
          </div>
        </div>
      ) : timerExpired ? (
        <div className="waiting-msg">
          <div style={{ fontSize: '1.2rem', color: 'var(--red)', fontWeight: 700 }}>Time's up!</div>
          <div>You didn't answer in time.</div>
        </div>
      ) : (
        <>
          {votingLocked && (
            <div className="prevote-banner">
              <div className="prevote-number">{preVote}</div>
              <div className="prevote-label">Get ready to vote!</div>
            </div>
          )}
          <div className={`choice-buttons ${votingLocked ? 'choice-buttons-locked' : ''}`}>
            <button className="choice-btn choice-a" onClick={() => submitAnswer(0)}
              disabled={submitting || votingLocked}>
              {q.choices[0]}
            </button>
            <button className="choice-btn choice-b" onClick={() => submitAnswer(1)}
              disabled={submitting || votingLocked}>
              {q.choices[1]}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function PlayerHeader({ player, allPlayers, roomCode }) {
  const hue = getPlayerHue(allPlayers, player.id)
  return (
    <div className="team-header">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <img
          src={getSheepSrc(player.gender, 'profile')}
          className="sheep-profile-pic"
          style={{ filter: `hue-rotate(${hue}deg)` }}
          alt=""
        />
        <div>
          <div className="team-name-display" style={{ color: 'var(--accent)' }}>{player.name}</div>
          <div className="room-code-display">Room {roomCode}</div>
        </div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={{ fontSize: '1.6rem', fontWeight: 900, color: 'var(--accent)', lineHeight: 1 }}>{player.score}</div>
        <div style={{ fontSize: '0.75rem', color: 'var(--dim)' }}>pts</div>
      </div>
    </div>
  )
}
