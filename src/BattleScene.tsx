import { useEffect, useRef } from 'react'
import { advanceBattle, battleFrame, newBattle, spellTier } from './domain/battle.ts'
import mage from './assets/mage.webp'
import monster from './assets/monster.webp'
import './battle-scene.css'

interface Props {
  active: boolean
  hits: number
  streak: number
}

function Spell() {
  return <span className="battle-spell">
    <i className="spell-core" /><i className="spell-twin" />
    <i className="spell-rune" /><i className="spell-halo" />
    <span className="spell-constellation"><i /><i /><i /><i /><i /><i /></span>
  </span>
}

export function BattleScene({ active, hits, streak }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const battle = useRef(newBattle())
  const seenHits = useRef(hits)

  useEffect(() => {
    for (let next = seenHits.current + 1; next <= hits; next++) {
      battle.current.queued.push(spellTier(streak - (hits - next)))
    }
    seenHits.current = hits
  }, [hits, streak])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    let frameId = 0
    let last: number | null = null
    function tick(now: number) {
      if (!el || document.hidden) return
      if (last !== null) advanceBattle(battle.current, now - last)
      last = now
      const frame = battleFrame(battle.current)
      el.style.setProperty('--monster-x', frame.position.toFixed(3) + '%')
      el.style.setProperty('--still-x', frame.stillPosition + '%')
      if (el.dataset.phase !== frame.phase) el.dataset.phase = frame.phase
      if (frame.phase !== 'approach') {
        el.dataset.tier = frame.tier
        el.style.setProperty('--bolt-x', frame.bolt.toFixed(2) + '%')
        el.style.setProperty('--bolt-rise', frame.boltRise.toFixed(2) + 'px')
        el.style.setProperty('--impact', frame.impact.toFixed(3))
        el.style.setProperty('--recoil-angle', (frame.recoil * 8).toFixed(2) + 'deg')
        el.style.setProperty('--recoil-rise', (frame.recoil * -4).toFixed(2) + 'px')
      }
      frameId = requestAnimationFrame(tick)
    }
    function sync() {
      cancelAnimationFrame(frameId)
      last = null
      if (!el) return
      const running = active && !document.hidden
      el.dataset.running = String(running)
      if (running) frameId = requestAnimationFrame(tick)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      cancelAnimationFrame(frameId)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [active])

  return <div className="battle-scene" ref={stage} role="img" aria-label="法师守卫山谷，答对一题就施法击退靠近的妖怪。">
    <div className="battle-ground" aria-hidden="true" />
    <div className="battle-actor battle-mage" aria-hidden="true"><img src={mage} alt="" draggable={false} /></div>
    <div className="battle-actor battle-monster" aria-hidden="true"><img src={monster} alt="" draggable={false} /></div>
    <div className="battle-magic" aria-hidden="true"><Spell /></div>
  </div>
}
