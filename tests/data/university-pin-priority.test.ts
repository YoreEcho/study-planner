/**
 * 「设为当前」必须立即生效：用户主动 pin / 取消锁定都要清掉当天手动切换留下的 dayPick。
 * 回归的是 resolveCurrentUniversity 的优先级（dayPick > pin > rotation）与写盘不同步的缺陷。
 */
import { setTestRoot } from '../test-root'
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { UniversityLibrary } from '../../src/types'
import { StoreService } from '../../electron/store'
import {
  buildTodayUniversity,
  pinUniversity,
  resolveCurrentUniversity,
  rotationPool,
  switchToNextUniversity,
  unpinUniversity
} from '../../electron/universityService'
import { REPO_ROOT } from '../paths'

const lib = JSON.parse(fs.readFileSync(path.resolve(REPO_ROOT, 'public/universities.json'), 'utf-8')) as UniversityLibrary

setTestRoot('v4-pin-priority')

const store = new StoreService()
const TODAY = '2026-09-30'

beforeEach(() => {
  store.writeUniversities(lib.universities)
  store.writeUniversityState({
    version: 1,
    pin: { universityId: null, duration: null, pinnedOn: null, expiresOn: null },
    photos: [],
    lastPhotoAttemptOn: {},
    photoIndex: {},
    lastLibraryUpdatedAt: null,
    lastQsRefreshedYear: null,
    qsRefreshDue: false
  })
})

describe('设为当前 / 取消锁定 与当日切换的优先级', () => {
  it('当天已手动切换过：点「设为当前」后立即展示被锁定院校，旧 dayPick 被清空', async () => {
    const picked = await switchToNextUniversity(store, TODAY)
    expect(picked.university.id).not.toBe('sysu')
    expect(store.readUniversityState().dayPick).not.toBeNull()

    pinUniversity(store, 'sysu', 'forever', TODAY)
    expect(store.readUniversityState().dayPick).toBeNull()

    const today = await buildTodayUniversity(store, TODAY)
    expect(today.university.id).toBe('sysu')
    expect(today.isPinned).toBe(true)
    expect(today.pinnedUniversityId).toBe('sysu')
    const resolved = resolveCurrentUniversity(store.readUniversityState(), lib.universities, rotationPool(lib.universities), TODAY)
    expect(resolved.source).toBe('pin')
  })

  it('锁定状态下取消锁定：恢复每日轮换，不残留旧 pin 或旧 dayPick', async () => {
    await switchToNextUniversity(store, TODAY)
    pinUniversity(store, 'sysu', 'forever', TODAY)

    unpinUniversity(store)
    const state = store.readUniversityState()
    expect(state.dayPick).toBeNull()
    expect(state.pin.universityId).toBeNull()

    const today = await buildTodayUniversity(store, TODAY)
    expect(today.isPinned).toBe(false)
    expect(today.pinnedUniversityId).toBeNull()
    const resolved = resolveCurrentUniversity(state, lib.universities, rotationPool(lib.universities), TODAY)
    expect(resolved.source).toBe('rotation')
  })
})
