import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceBattle, battleFrame, newBattle, spellTier } from '../src/domain/battle.ts'

test('the monster approaches the mage at the same pace across frame rates and can always be pushed back', () => {
  const slow = newBattle()
  const fast = newBattle()
  advanceBattle(slow, 12_000)
  for (let frame = 0; frame < 720; frame++) advanceBattle(fast, 1000 / 60)
  assert.ok(slow.monster < 76)
  assert.ok(Math.abs(slow.monster - fast.monster) < .00001)
  advanceBattle(slow, 600_000)
  assert.ok(slow.monster >= 31)
  const before = slow.monster
  slow.queued.push('spark')
  advanceBattle(slow, 410)
  assert.ok(slow.monster > before + 6)
  assert.equal(slow.cast, null)
})

test('streak tiers are locked at cast time and affect only the spell design', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 7, 8, 22].map(spellTier),
    ['spark', 'spark', 'twins', 'twins', 'rune', 'rune', 'halo', 'halo'])
  const battle = newBattle()
  battle.queued.push(spellTier(3), spellTier(8))
  advanceBattle(battle, 80)
  assert.equal(battleFrame(battle).phase, 'cast')
  assert.equal(battleFrame(battle).tier, 'twins')
  advanceBattle(battle, 180)
  const impact = battleFrame(battle)
  assert.equal(impact.phase, 'impact')
  advanceBattle(battle, 0)
  assert.deepEqual(battleFrame(battle), impact)
  advanceBattle(battle, 120)
  assert.equal(battleFrame(battle).stillPosition, impact.stillPosition)
  advanceBattle(battle, 60)
  assert.equal(battleFrame(battle).tier, 'halo')
  advanceBattle(battle, 380)
  assert.equal(battleFrame(battle).phase, 'approach')
  assert.equal(battle.queued.length, 0)
  const nearEdge = battle.monster
  battle.queued.push('spark')
  advanceBattle(battle, 310)
  assert.ok(battle.monster > nearEdge + 1)
  advanceBattle(battle, 100)
  assert.ok(battle.monster < 88)
})
