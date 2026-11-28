import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { computeScoreDeltas, getTimerRemaining } from '../gameLogic'

// ---- Host Setup (create a new game) ----
function HostSetup() {
  const navigate = useNavigate()
  const [questions, setQuestions] = useState([
    { text: '', choiceA: '', choiceB: '', duration: 30 },
  ])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  function updateQ(i, field, value) {
    setQuestions(prev => prev.map((q, idx) => idx === i ? { ...q, [field]: value } : q))
  }

  function addQuestion() {
    setQuestions(prev => [...prev, { text: '', choiceA: '', choiceB: '', duration: 30 }])
  }

  function removeQuestion(i) {
    setQuestions(prev => prev.filter((_, idx) => idx !== i))
  }

  async function createGame(e) {
    e.preventDefault()
    setError('')

    const valid = questions.filter(q => q.text.trim() && q.choiceA.trim() && q.choiceB.trim())
    if (valid.length === 0) { setError('Add at least one complete question.'); return }
    if (valid.length < questions.length) { setError('All questions must have text and both choices filled in.'); return }

    const formatted = questions.map(q => ({
      text: q.text.trim(),
      choices: [q.choiceA.trim(), q.choiceB.trim()],
      duration: Math.max(5, parseInt(q.duration, 10) || 30),
    }))

    setLoading(true)
    try {
      const { data: code, error: rpcErr } = await supabase.rpc('create_game', { p_questions: formatted })
      if (rpcErr || !code) { setError('Failed to create game. Check your Supabase setup.'); return }
      navigate(`/host/${code}`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="host-wrap">
      <div className="host-header">
        <div className="host-title">Sheep — New Game</div>
      </div>

      <form onSubmit={createGame}>
        {questions.map((q, i) => (
          <div key={i} className="question-editor-card">
            <div className="question-editor-header">
              <span style={{ fontWeight: 700, color: 'var(--accent)' }}>Question {i + 1}</span>
              {questions.length > 1 && (
                <button type="button" className="btn-danger btn-small" onClick={() => removeQuestion(i)}>Remove</button>
              )}
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <div>
                <div className="field-label">Question</div>
                <input type="text" placeholder="What is…?" value={q.text}
                  onChange={e => updateQ(i, 'text', e.target.value)} maxLength={200} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <div className="field-label">Choice A</div>
                  <input type="text" placeholder="Option A" value={q.choiceA}
                    onChange={e => updateQ(i, 'choiceA', e.target.value)} maxLength={80} />
                </div>
                <div>
                  <div className="field-label">Choice B</div>
                  <input type="text" placeholder="Option B" value={q.choiceB}
                    onChange={e => updateQ(i, 'choiceB', e.target.value)} maxLength={80} />
                </div>
              </div>
              <div style={{ maxWidth: '140px' }}>
                <div className="field-label">Timer (seconds)</div>
                <input type="text" placeholder="30" value={q.duration}
                  onChange={e => updateQ(i, 'duration', e.target.value.replace(/\D/g, ''))} maxLength={3} />
              </div>
            </div>
          </div>
        ))}

        <button type="button" className="btn-secondary" style={{ marginBottom: '1.5rem' }} onClick={addQuestion}>
          + Add Question
        </button>

        {error && <p className="error-msg" style={{ marginBottom: '1rem' }}>{error}</p>}

        <button type="submit" className="btn-primary" disabled={loading}>
          {loading ? 'Creating…' : `Create Game (${questions.length} question${questions.length !== 1 ? 's' : ''})`}
        </button>
      </form>
    </div>
  )
}

// ---- Main Host View — dispatcher ----
export default function HostView() {
  const { roomCode } = useParams()
  if (!roomCode) return <HostSetup />
  return <HostGame roomCode={roomCode} />
}

function HostGame({ roomCode }) {
  const navigate = useNavigate()

  const [game, setGame]       = useState(null)
  const [players, setPlayers] = useState([])
  const [answers, setAnswers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [busy, setBusy]       = useState(false)
  const [copied, setCopied]   = useState(false)
  const [resolveErr, setResolveErr] = useState('')

  const gameIdRef    = useRef(null)
  const resolvingRef = useRef(false)

  useEffect(() => {
    load()
    const channel = supabase
      .channel(`host-${roomCode}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games',
          filter: `room_code=eq.${roomCode}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'answers' }, () => load())
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [roomCode])

  async function load() {
    const { data: gameData } = await supabase.from('games').select('*').eq('room_code', roomCode).single()
    if (!gameData) { setError('Game not found.'); setLoading(false); return }
    gameIdRef.current = gameData.id

    const { data: playersData } = await supabase
      .from('players').select('*').eq('game_id', gameData.id).order('score', { ascending: false })

    const { data: answersData } = await supabase
      .from('answers').select('*')
      .eq('game_id', gameData.id)
      .eq('question_index', gameData.current_question)

    setGame(gameData)
    setPlayers(playersData || [])
    setAnswers(answersData || [])
    setLoading(false)
  }

  // ---- Timer controls ----
  async function startTimer() {
    if (!game) return
    const q = (game.questions || [])[game.current_question]
    const duration = q?.duration || 30
    await supabase.from('games').update({
      timer_ends_at: new Date(Date.now() + duration * 1000).toISOString(),
      timer_paused: false,
      timer_remaining_secs: duration,
    }).eq('id', game.id)
    await load()
  }

  async function pauseTimer() {
    if (!game) return
    const remaining = getTimerRemaining(game)
    await supabase.from('games').update({
      timer_paused: true,
      timer_remaining_secs: remaining,
      timer_ends_at: null,
    }).eq('id', game.id)
    await load()
  }

  async function resumeTimer() {
    if (!game) return
    await supabase.from('games').update({
      timer_paused: false,
      timer_ends_at: new Date(Date.now() + game.timer_remaining_secs * 1000).toISOString(),
    }).eq('id', game.id)
    await load()
  }

  async function resetTimer() {
    if (!game) return
    const q = (game.questions || [])[game.current_question]
    const duration = q?.duration || 30
    await supabase.from('games').update({
      timer_ends_at: new Date(Date.now() + duration * 1000).toISOString(),
      timer_paused: false,
      timer_remaining_secs: duration,
    }).eq('id', game.id)
    await load()
  }

  // ---- Round resolution ----
  async function revealResults() {
    if (!game || resolvingRef.current) return
    if (game.question_phase === 'reveal') return // already revealed
    setResolveErr('')
    resolvingRef.current = true
    setBusy(true)

    try {
      // Fetch fresh data
      const { data: freshGame } = await supabase.from('games').select('*').eq('id', game.id).single()
      const { data: freshPlayers } = await supabase.from('players').select('*').eq('game_id', game.id)
      const { data: freshAnswers } = await supabase.from('answers').select('*')
        .eq('game_id', game.id).eq('question_index', freshGame.current_question)

      if (freshGame.resolved_through >= freshGame.current_question) {
        // Already resolved — just flip phase
        await supabase.from('games').update({ question_phase: 'reveal' }).eq('id', game.id)
        await load()
        return
      }

      const deltas = computeScoreDeltas(freshPlayers || [], freshAnswers || [])

      // Update all player scores
      for (const p of (freshPlayers || [])) {
        const d = deltas[p.id] ?? 0
        const { error: pErr } = await supabase.from('players')
          .update({ score: p.score + d, last_delta: d })
          .eq('id', p.id)
        if (pErr) throw new Error(pErr.message)
      }

      // Update game state
      const { error: gErr } = await supabase.from('games').update({
        question_phase: 'reveal',
        resolved_through: freshGame.current_question,
        timer_ends_at: null,
        timer_paused: false,
      }).eq('id', game.id)
      if (gErr) throw new Error(gErr.message)

      await load()
    } catch (e) {
      setResolveErr('Reveal failed: ' + e.message)
    } finally {
      resolvingRef.current = false
      setBusy(false)
    }
  }

  async function goToQuestion(newIndex) {
    if (!game) return
    const questions = game.questions || []
    if (newIndex < 0 || newIndex >= questions.length) return

    const phase = newIndex <= game.resolved_through ? 'reveal' : 'voting'
    const updates = { current_question: newIndex, question_phase: phase, timer_ends_at: null, timer_paused: false }

    // Auto-start timer when going to a new unresolved question
    if (phase === 'voting') {
      const q = questions[newIndex]
      const duration = q?.duration || 30
      const now = Date.now()
      updates.voting_opens_at = new Date(now + 10000).toISOString()
      updates.timer_ends_at = new Date(now + 10000 + duration * 1000).toISOString()
      updates.timer_remaining_secs = duration
    }

    await supabase.from('games').update(updates).eq('id', game.id)
    await load()
  }

  async function startGame() {
    if (!game) return
    setBusy(true)
    const q = (game.questions || [])[0]
    const duration = q?.duration || 30
    const now = Date.now()
    await supabase.from('games').update({
      status: 'active',
      current_question: 0,
      question_phase: 'voting',
      resolved_through: -1,
      voting_opens_at: new Date(now + 10000).toISOString(),
      timer_ends_at: new Date(now + 10000 + duration * 1000).toISOString(),
      timer_paused: false,
      timer_remaining_secs: duration,
    }).eq('id', game.id)
    await load()
    setBusy(false)
  }

  async function endGame() {
    if (!confirm('End the game now?')) return
    setBusy(true)
    await supabase.from('games').update({ status: 'ended', timer_ends_at: null }).eq('id', game.id)
    await load()
    setBusy(false)
  }

  async function restartGame() {
    if (!confirm('Restart the game? This will reset all scores and clear all answers. Players keep their spots.')) return
    setBusy(true)
    try {
      // Reset all player scores
      const { data: allPlayers } = await supabase.from('players').select('id').eq('game_id', game.id)
      for (const p of (allPlayers || [])) {
        await supabase.from('players').update({ score: 0, last_delta: 0 }).eq('id', p.id)
      }
      // Delete all answers for this game
      await supabase.from('answers').delete().eq('game_id', game.id)
      // Reset game to waiting — use 0 for NOT NULL INT columns, omit nullable timestamp columns
      const { error: gErr } = await supabase.from('games').update({
        status: 'waiting',
        current_question: 0,
        question_phase: 'voting',
        resolved_through: -1,
        timer_ends_at: null,
        timer_paused: false,
        timer_remaining_secs: 0,
        voting_opens_at: null,
      }).eq('id', game.id)
      if (gErr) { setError('Restart failed: ' + gErr.message); return }
      await load()
    } finally {
      setBusy(false)
    }
  }

  function getShareUrl(path) {
    const base = window.location.origin + window.location.pathname
    return `${base}#/${path}/${roomCode}`
  }

  async function copyUrl(url) {
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  if (loading) return <div className="center"><div className="spinner" /></div>
  if (error)   return <div className="center"><p className="error-msg">{error}</p></div>
  if (!game)   return null

  const questions = game.questions || []
  const q = questions[game.current_question]
  const isLastQuestion = game.current_question >= questions.length - 1
  const statusBadgeClass = `badge badge-${game.status}`
  const answeredCount = answers.length

  return (
    <div className="host-wrap">
      <div className="host-header">
        <div className="host-title">Sheep — Host</div>
        <div className="host-meta">
          <span className={statusBadgeClass}>{game.status}</span>
          <span className="room-code-big">{roomCode}</span>
        </div>
      </div>

      {/* Share links */}
      <div className="host-section">
        <div className="host-section-title">Share Links</div>
        <div className="link-row">
          <input type="text" readOnly value={getShareUrl('player')} />
          <button className="btn-secondary btn-small" onClick={() => copyUrl(getShareUrl('player'))}>
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>
        <div className="link-row">
          <input type="text" readOnly value={getShareUrl('scoreboard')} />
          <button className="btn-secondary btn-small" onClick={() => copyUrl(getShareUrl('scoreboard'))}>
            Scoreboard
          </button>
        </div>
      </div>

      {/* Waiting lobby */}
      {game.status === 'waiting' && (
        <div className="host-section">
          <div className="host-section-title">Players ({players.length}/14)</div>
          {players.length === 0 ? (
            <div style={{ color: 'var(--dim)', fontSize: '0.9rem' }}>No players yet.</div>
          ) : (
            <div className="host-player-list">
              {players.map(p => (
                <div key={p.id} className="host-player-chip">{p.name}</div>
              ))}
            </div>
          )}
          <div style={{ marginTop: '1rem' }}>
            <button className="btn-primary" onClick={startGame}
              disabled={busy || players.length < 1 || questions.length === 0}>
              {busy ? 'Starting…' : 'Start Game'}
            </button>
            {questions.length === 0 && (
              <div style={{ marginTop: '0.5rem', fontSize: '0.85rem', color: 'var(--red)' }}>
                No questions loaded.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active game */}
      {game.status === 'active' && (
        <>
          {/* Question navigation */}
          <div className="host-section">
            <div className="host-section-title">
              Question {game.current_question + 1} of {questions.length}
              <span style={{ marginLeft: '0.5rem', color: 'var(--dim)' }}>
                — {game.question_phase === 'reveal' ? 'Revealed' : `${answeredCount}/${players.length} answered`}
              </span>
            </div>

            {q && (
              <div className="host-question-preview">
                <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>{q.text}</div>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span className="choice-preview choice-preview-a">A: {q.choices[0]}</span>
                  <span className="choice-preview choice-preview-b">B: {q.choices[1]}</span>
                </div>
              </div>
            )}

            <div className="host-nav-row">
              <button className="btn-secondary btn-small"
                onClick={() => goToQuestion(game.current_question - 1)}
                disabled={game.current_question === 0 || busy}>
                ← Prev
              </button>
              <button className="btn-secondary btn-small"
                onClick={() => goToQuestion(game.current_question + 1)}
                disabled={isLastQuestion || busy}>
                Next →
              </button>
            </div>
          </div>

          {/* Timer controls (only during voting) */}
          {game.question_phase === 'voting' && (
            <div className="host-section">
              <div className="host-section-title">Timer</div>
              <TimerControl game={game} onPause={pauseTimer} onResume={resumeTimer} onReset={resetTimer} onStart={startTimer} />
            </div>
          )}

          {/* Vote breakdown (always visible to host) */}
          {q && (
            <div className="host-section">
              <div className="host-section-title">Votes This Question</div>
              <VoteBreakdown answers={answers} choices={q.choices} />
            </div>
          )}

          {/* Reveal / Next / End controls */}
          <div className="host-section">
            {resolveErr && <p className="error-msg" style={{ marginBottom: '0.75rem' }}>{resolveErr}</p>}
            <div className="host-controls">
              {game.question_phase === 'voting' && (
                <button className="btn-primary" onClick={revealResults} disabled={busy}>
                  {busy ? 'Revealing…' : 'Reveal Results'}
                </button>
              )}
              {game.question_phase === 'reveal' && !isLastQuestion && (
                <button className="btn-primary" onClick={() => goToQuestion(game.current_question + 1)} disabled={busy}>
                  Next Question →
                </button>
              )}
              {game.question_phase === 'reveal' && isLastQuestion && (
                <button className="btn-primary" onClick={endGame} disabled={busy}>
                  End Game
                </button>
              )}
              <button className="btn-danger" onClick={endGame} disabled={busy}>
                End Game Early
              </button>
              <button className="btn-secondary" onClick={restartGame} disabled={busy}>
                Restart Game
              </button>
            </div>
          </div>

          {/* Scores */}
          <div className="host-section">
            <div className="host-section-title">Scores</div>
            <div className="host-scores-list">
              {players.map((p, i) => (
                <div key={p.id} className="host-score-row">
                  <span style={{ color: 'var(--dim)', minWidth: '1.5rem' }}>{i + 1}</span>
                  <span style={{ flex: 1 }}>{p.name}</span>
                  <span style={{ fontWeight: 800, color: 'var(--accent)' }}>{p.score}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Ended */}
      {game.status === 'ended' && (
        <div className="host-section">
          <div className="host-section-title">Final Scores</div>
          <div className="host-scores-list">
            {players.map((p, i) => (
              <div key={p.id} className="host-score-row">
                <span style={{ color: 'var(--dim)', minWidth: '1.5rem' }}>{i + 1}</span>
                <span style={{ flex: 1 }}>{p.name}</span>
                <span style={{ fontWeight: 800, color: 'var(--accent)' }}>{p.score}</span>
              </div>
            ))}
          </div>
          <div className="host-controls" style={{ marginTop: '1.5rem' }}>
            <button className="btn-primary" onClick={restartGame} disabled={busy}>
              {busy ? 'Restarting…' : 'Restart (same questions)'}
            </button>
            <button className="btn-secondary" onClick={() => navigate('/host')} disabled={busy}>
              New Game (new questions)
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---- Timer display sub-component ----
function TimerControl({ game, onPause, onResume, onReset, onStart }) {
  const [display, setDisplay] = useState(0)
  const ref = useRef(null)

  useEffect(() => {
    if (ref.current) clearInterval(ref.current)
    const tick = () => setDisplay(getTimerRemaining(game))
    tick()
    ref.current = setInterval(tick, 500)
    return () => clearInterval(ref.current)
  }, [game?.timer_ends_at, game?.timer_paused, game?.timer_remaining_secs])

  const hasTimer = game.timer_ends_at || game.timer_paused
  const expired = !game.timer_paused && game.timer_ends_at && new Date(game.timer_ends_at) < new Date()

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
      <div className={`host-timer-display ${display <= 5 && !game.timer_paused && hasTimer ? 'host-timer-urgent' : ''}`}>
        {!hasTimer ? '—' : game.timer_paused ? `${display}s ⏸` : `${display}s`}
        {expired && <span style={{ color: 'var(--red)', marginLeft: '0.5rem', fontSize: '0.85rem' }}>Expired</span>}
      </div>
      {!hasTimer && (
        <button className="btn-secondary btn-small" onClick={onStart}>Start Timer</button>
      )}
      {hasTimer && !game.timer_paused && !expired && (
        <button className="btn-secondary btn-small" onClick={onPause}>Pause</button>
      )}
      {game.timer_paused && (
        <button className="btn-secondary btn-small" onClick={onResume}>Resume</button>
      )}
      {hasTimer && (
        <button className="btn-secondary btn-small" onClick={onReset}>Reset</button>
      )}
    </div>
  )
}

// ---- Vote breakdown sub-component ----
function VoteBreakdown({ answers, choices }) {
  const counts = [0, 1].map(c => answers.filter(a => a.choice === c).length)
  const total = counts[0] + counts[1]
  const majorityChoice = counts[0] > counts[1] ? 0 : counts[1] > counts[0] ? 1 : -1

  if (total === 0) return <div style={{ color: 'var(--dim)', fontSize: '0.9rem' }}>No answers yet.</div>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      {[0, 1].map(c => {
        const pct = total > 0 ? Math.round((counts[c] / total) * 100) : 0
        const isMaj = c === majorityChoice || majorityChoice === -1
        return (
          <div key={c} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <span style={{ minWidth: '100px', fontSize: '0.9rem', color: isMaj ? 'var(--green)' : 'var(--dim)' }}>
              {isMaj ? '★ ' : ''}{choices[c]}
            </span>
            <div style={{ flex: 1, background: 'var(--border)', borderRadius: '4px', height: '10px', overflow: 'hidden' }}>
              <div style={{ width: `${pct}%`, height: '100%', background: isMaj ? 'var(--green)' : 'var(--dim)', borderRadius: '4px', transition: 'width 0.3s' }} />
            </div>
            <span style={{ minWidth: '60px', fontSize: '0.85rem', color: 'var(--dim)' }}>{pct}% ({counts[c]})</span>
          </div>
        )
      })}
    </div>
  )
}
