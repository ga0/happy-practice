const approachLimit = 31
const retreatLimit = 83
const flightMs = 180
const recoilMs = 230

export type SpellTier = 'spark' | 'twins' | 'rune' | 'halo'

export function spellTier(streak: number): SpellTier {
  if (streak >= 8) return 'halo'
  if (streak >= 5) return 'rune'
  if (streak >= 3) return 'twins'
  return 'spark'
}

interface Cast {
  tier: SpellTier
  elapsedMs: number
  from: number
  impactAt: number
  retreatTo: number
}

export interface Battle {
  monster: number
  cast: Cast | null
  queued: SpellTier[]
}

export function newBattle(): Battle {
  return { monster: 76, cast: null, queued: [] }
}

function approach(from: number, elapsedMs: number) {
  return approachLimit + (from - approachLimit) * Math.exp(-elapsedMs / 43_000)
}

// Distances are percentages of the stage width. Time advances only during active play.
export function advanceBattle(battle: Battle, elapsedMs: number) {
  let remaining = elapsedMs
  while (remaining > 0) {
    if (!battle.cast) {
      const tier = battle.queued.shift()
      if (!tier) {
        battle.monster = approach(battle.monster, remaining)
        return
      }
      const impactAt = approach(battle.monster, flightMs)
      battle.cast = { tier, elapsedMs: 0, from: battle.monster, impactAt, retreatTo: Math.min(retreatLimit, impactAt + 7) }
    }
    const cast = battle.cast
    const elapsed = Math.min(remaining, flightMs + recoilMs - cast.elapsedMs)
    cast.elapsedMs += elapsed
    remaining -= elapsed
    if (cast.elapsedMs < flightMs) {
      battle.monster = approach(cast.from, cast.elapsedMs)
    } else {
      const t = (cast.elapsedMs - flightMs) / recoilMs
      // Leave a small overshoot so even a monster at the far edge recoils on every hit.
      const peak = cast.retreatTo + 2.6
      battle.monster = t < .65
        ? cast.impactAt + (peak - cast.impactAt) * (1 - (1 - t / .65) ** 2)
        : peak + (cast.retreatTo - peak) * ((t - .65) / .35)
    }
    if (cast.elapsedMs >= flightMs + recoilMs) {
      battle.monster = cast.retreatTo
      battle.cast = null
    }
  }
}

export function battleFrame(battle: Battle) {
  const cast = battle.cast
  const flight = cast ? Math.min(1, cast.elapsedMs / flightMs) : 0
  const impact = cast ? Math.max(0, (cast.elapsedMs - flightMs) / recoilMs) : 0
  const phase = !cast ? 'approach' : flight < 1 ? 'cast' : 'impact'
  const stillPosition = cast && phase === 'impact' ? cast.retreatTo : battle.monster
  return {
    phase, impact, tier: cast?.tier ?? 'spark',
    position: battle.monster,
    stillPosition: 3 * Math.round(stillPosition / 3),
    bolt: cast ? 18 + (cast.impactAt - 18) * flight : 18,
    boltRise: Math.sin(Math.PI * flight) * 7,
    recoil: Math.sin(Math.PI * impact),
  }
}
