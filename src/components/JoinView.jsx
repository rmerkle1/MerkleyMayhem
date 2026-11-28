import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { getDeviceId, getStoredPlayerId, setStoredPlayerId } from '../gameLogic'

export default function JoinView() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState('join')
  const [roomCode, setRoomCode] = useState(searchParams.get('room') || '')
  const [name, setName] = useState('')
  const [gender, setGender] = useState('male')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleJoin(e) {
    e.preventDefault()
    setError('')
    const code = roomCode.trim().toUpperCase()
    const playerName = name.trim()
    if (!code || !playerName) return

    setLoading(true)
    try {
      const { data: game, error: gErr } = await supabase
        .from('games')
        .select('id, status')
        .eq('room_code', code)
        .single()

      if (gErr || !game) { setError('Room not found.'); return }
      if (game.status === 'ended') { setError('That game has already ended.'); return }

      const deviceId = getDeviceId()

      // Check if this device already has a player in this game
      const existing = getStoredPlayerId(code)
      if (existing) {
        const { data: p } = await supabase
          .from('players')
          .select('id')
          .eq('id', existing)
          .eq('game_id', game.id)
          .single()
        if (p) { navigate(`/player/${code}`); return }
      }

      // Find by device_id (rejoining on same device)
      const { data: existingPlayer } = await supabase
        .from('players')
        .select('id')
        .eq('game_id', game.id)
        .eq('device_id', deviceId)
        .single()

      if (existingPlayer) {
        setStoredPlayerId(code, existingPlayer.id)
        navigate(`/player/${code}`)
        return
      }

      // Check player cap
      const { count } = await supabase
        .from('players')
        .select('id', { count: 'exact', head: true })
        .eq('game_id', game.id)

      if (count >= 14) {
        setError('This room is full (14 players max).')
        return
      }

      const { data: newPlayer, error: pErr } = await supabase
        .from('players')
        .insert({ game_id: game.id, name: playerName, device_id: deviceId, gender })
        .select('id')
        .single()

      if (pErr) {
        // Race condition — try fetching again
        const { data: retry } = await supabase
          .from('players')
          .select('id')
          .eq('game_id', game.id)
          .eq('device_id', deviceId)
          .single()
        if (retry) { setStoredPlayerId(code, retry.id); navigate(`/player/${code}`); return }
        setError('Could not join. Try again.')
        return
      }

      setStoredPlayerId(code, newPlayer.id)
      navigate(`/player/${code}`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="center">
      <div className="card">
        <h1 className="title">Sheep</h1>
        <p className="subtitle">Pick the crowd. Be the sheep.</p>

        <div className="tabs">
          <button className={`tab ${tab === 'join' ? 'active' : ''}`}
            onClick={() => { setTab('join'); setError('') }}>Join Game</button>
          <button className={`tab ${tab === 'host' ? 'active' : ''}`}
            onClick={() => { setTab('host'); setError('') }}>Host</button>
        </div>

        {tab === 'join' && (
          <form onSubmit={handleJoin}>
            <div className="form-group">
              <div>
                <div className="field-label">Your Name</div>
                <input
                  type="text"
                  placeholder="Enter your name"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  maxLength={20}
                  autoFocus
                  autoComplete="off"
                />
              </div>
              <div>
                <div className="field-label">Your Sheep</div>
                <div className="gender-select">
                  <button type="button"
                    className={`gender-btn ${gender === 'male' ? 'active' : ''}`}
                    onClick={() => setGender('male')}>
                    Male
                  </button>
                  <button type="button"
                    className={`gender-btn ${gender === 'female' ? 'active' : ''}`}
                    onClick={() => setGender('female')}>
                    Female
                  </button>
                </div>
              </div>
              <div>
                <div className="field-label">Room Code</div>
                <input
                  type="text"
                  placeholder="ABC123"
                  value={roomCode}
                  onChange={e => setRoomCode(e.target.value.toUpperCase())}
                  maxLength={6}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <button type="submit" className="btn-primary"
                disabled={loading || !roomCode.trim() || !name.trim()}>
                {loading ? 'Joining…' : 'Join Game'}
              </button>
            </div>
          </form>
        )}

        {tab === 'host' && (
          <div className="form-group">
            <p style={{ color: 'var(--dim)', fontSize: '0.9rem' }}>
              Set up questions and control the game from the host panel.
            </p>
            <button className="btn-primary" onClick={() => navigate('/host')}>
              Go to Host Panel
            </button>
          </div>
        )}

        {error && <p className="error-msg" style={{ marginTop: '0.75rem' }}>{error}</p>}
      </div>
    </div>
  )
}
