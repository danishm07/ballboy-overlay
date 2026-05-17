const { ipcRenderer } = require('electron')

const DEFAULT_POSITIONS = ['GK', 'RB', 'CB', 'CB', 'LB', 'CM', 'CM', 'CM', 'RW', 'ST', 'LW']

let collapsed = false

let currentState = {}
let expandedStatsId = null
let lastLineupKey = ''
let playerListsBound = false

window.currentMinute = 0
window.playerLineups = { home: [], away: [] }

let lineupRendered = false

const FALLBACK_LINEUPS = {
  portugal: [
    { name: 'Costa', position: 'GK', number: 22 },
    { name: 'Cancelo', position: 'RB', number: 20 },
    { name: 'Dias', position: 'CB', number: 4 },
    { name: 'Pepe', position: 'CB', number: 3 },
    { name: 'Guerreiro', position: 'LB', number: 5 },
    { name: 'Neves', position: 'CM', number: 18 },
    { name: 'Vitinha', position: 'CM', number: 23 },
    { name: 'B. Fernandes', position: 'CM', number: 8 },
    { name: 'Bernardo', position: 'RW', number: 10 },
    { name: 'Ronaldo', position: 'ST', number: 7 },
    { name: 'Leao', position: 'LW', number: 17 }
  ],
  spain: [
    { name: 'Simon', position: 'GK', number: 23 },
    { name: 'Carvajal', position: 'RB', number: 2 },
    { name: 'Laporte', position: 'CB', number: 24 },
    { name: 'Le Normand', position: 'CB', number: 3 },
    { name: 'Cucurella', position: 'LB', number: 22 },
    { name: 'Rodri', position: 'CM', number: 16 },
    { name: 'Ruiz', position: 'CM', number: 8 },
    { name: 'Olmo', position: 'CM', number: 10 },
    { name: 'Yamal', position: 'RW', number: 19 },
    { name: 'Morata', position: 'ST', number: 7 },
    { name: 'Williams', position: 'LW', number: 17 }
  ]
}

function resolveLineup(state) {
  const lineup = state?.lineup || {}
  let home = (lineup.home || []).slice()
  let away = (lineup.away || []).slice()
  const hasHome = home.some((p) => p?.name)
  const hasAway = away.some((p) => p?.name)
  if (!hasHome || !hasAway) {
    const match = state?.match || {}
    const key = `${(match.team_home || '').toLowerCase()}|${(match.team_away || '').toLowerCase()}`
    const fallbacks = {
      'portugal|spain': { home: 'portugal', away: 'spain' },
      'spain|portugal': { home: 'spain', away: 'portugal' },
      'arsenal fc|manchester city fc': { home: 'arsenal', away: 'manchester city' },
      'arsenal|manchester city': { home: 'arsenal', away: 'manchester city' }
    }
    const fb = fallbacks[key]
    if (fb) {
      if (!hasHome && FALLBACK_LINEUPS[fb.home]) home = FALLBACK_LINEUPS[fb.home]
      if (!hasAway && FALLBACK_LINEUPS[fb.away]) away = FALLBACK_LINEUPS[fb.away]
    }
  }
  return { home, away }
}


function isPreMatch(minute) {
  return minute == null || minute <= 0
}

function playerEnergyForMinute(minute) {
  if (isPreMatch(minute)) return 100
  return Math.max(0, Math.round(100 - (minute / 90) * 60))
}

function energyBarWidth(minute) {
  if (isPreMatch(minute)) return 100
  return Math.max(5, Math.round(100 - (minute / 90) * 60))
}

function energyBarColor(energy, preMatch = false) {
  if (preMatch) return '#44aa44'
  if (energy > 60) return '#44aa44'
  if (energy >= 30) return '#ffaa00'
  return '#dc3232'
}

function updateStatsPanel(statsEl, minute, position) {
  if (!statsEl) return
  const energy = playerEnergyForMinute(minute)
  const energyEl = statsEl.querySelector('.stat-energy')
  const distEl = statsEl.querySelector('.stat-distance')
  const sprintEl = statsEl.querySelector('.stat-sprints')
  const posEl = statsEl.querySelector('.stat-position')
  if (energyEl) energyEl.textContent = `${energy}%`
  if (distEl) distEl.textContent = `${(minute * 0.13).toFixed(1)}km`
  if (sprintEl) sprintEl.textContent = String(Math.round(minute * 0.8))
  if (posEl) posEl.textContent = position || '—'
}

window.updateEnergyBars = function updateEnergyBars(minute) {
  const preMatch = isPreMatch(minute)
  const energy = playerEnergyForMinute(minute)
  const width = energyBarWidth(minute)
  const color = energyBarColor(energy, preMatch)

  document.querySelectorAll('.energy-fill').forEach((fill) => {
    fill.style.width = `${width}%`
    fill.style.background = color
  })

  document.querySelectorAll('.player-stats:not([hidden])').forEach((statsEl) => {
    updateStatsPanel(statsEl, minute, statsEl.dataset.position || '—')
  })
}

function lineupSlots(lineup) {
  const players = (lineup || [])
    .slice()
    .sort((a, b) => (a.formation_index ?? 99) - (b.formation_index ?? 99))
    .slice(0, 11)
  return DEFAULT_POSITIONS.map((pos, i) => {
    const p = players[i]
    if (p) {
      return {
        position: p.position || pos,
        name: p.name || null,
        number: p.number ?? null
      }
    }
    return { position: pos, name: null, number: null }
  })
}

function lineupKey(state) {
  const resolved = resolveLineup(state)
  const home = resolved.home.map((p) => `${p.name}|${p.number}`).join(',')
  const away = resolved.away.map((p) => `${p.name}|${p.number}`).join(',')
  return `${state?.match?.team_home}|${state?.match?.team_away}|${home}|${away}`
}

function playerDisplayName(slot) {
  if (slot.name) {
    const num = slot.number != null ? ` #${slot.number}` : ''
    return `${slot.name}${num}`
  }
  return '—'
}

function buildPlayerRow(team, index, slot, minute) {
  const width = energyBarWidth(minute)
  const energy = playerEnergyForMinute(minute)
  const color = energyBarColor(energy, isPreMatch(minute))
  const statsId = `stats-${team}-${index}`
  const playerName = slot.name || playerDisplayName(slot)

  return `
    <div class="player-row-wrap">
      <button type="button" class="player-row" data-index="${index}" data-team="${team}" data-player-name="${playerName}" data-stats-id="${statsId}">
        <span class="pos">${slot.position}</span>
        <span class="name">${playerDisplayName(slot)}</span>
        <div class="energy-bar-wrap"><div class="energy-fill" style="width:${width}%;background:${color}"></div></div>
      </button>
      <div class="player-stats" id="${statsId}" data-position="${slot.position}" hidden>
        <div>Energy: <span class="stat-energy">${energy}%</span></div>
        <div>Distance: <span class="stat-distance">${(minute * 0.13).toFixed(1)}km</span></div>
        <div>Sprints: <span class="stat-sprints">${Math.round(minute * 0.8)}</span></div>
        <div>Position: <span class="stat-position">${slot.position}</span></div>
      </div>
    </div>
  `
}

function setupPlayerListClicks() {
  if (playerListsBound) return
  playerListsBound = true

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button.player-row')
    if (!btn) return

    const list = btn.closest('.player-list')
    if (!list) return

    const playerName = btn.dataset.playerName || btn.querySelector('.name')?.textContent?.trim()
    console.log('clicked', playerName)

    const statsId = btn.dataset.statsId
    const statsEl = statsId ? document.getElementById(statsId) : null
    if (!statsEl) return

    const minute = window.currentMinute ?? 0
    const position = statsEl.dataset.position || '—'
    updateStatsPanel(statsEl, minute, position)

    document.querySelectorAll('.player-stats').forEach((el) => {
      if (el.id !== statsId) el.hidden = true
    })

    const willShow = statsEl.hidden
    statsEl.hidden = !willShow
    expandedStatsId = willShow ? statsId : null
  })
}

function renderLineupLists(state) {
  const minute = state?.match?.minute ?? 0
  window.currentMinute = minute

  const resolved = resolveLineup(state)
  const homeSlots = lineupSlots(resolved.home)
  const awaySlots = lineupSlots(resolved.away)
  window.playerLineups = { home: homeSlots, away: awaySlots }

  const homeList = document.getElementById('homeList')
  const awayList = document.getElementById('awayList')
  if (!homeList || !awayList) return

  const prevExpanded = expandedStatsId
  homeList.innerHTML = homeSlots.map((s, i) => buildPlayerRow('home', i, s, minute)).join('')
  awayList.innerHTML = awaySlots.map((s, i) => buildPlayerRow('away', i, s, minute)).join('')

  if (prevExpanded) {
    const statsEl = document.getElementById(prevExpanded)
    if (statsEl) {
      statsEl.hidden = false
      updateStatsPanel(statsEl, minute, statsEl.dataset.position || '—')
    }
  }
}


function updateHeader(state) {
  const match = state?.match || {}
  const title = document.getElementById('headerTitle')
  const meta = document.getElementById('headerMeta')
  const homeLabel = document.getElementById('homeLabel')
  const awayLabel = document.getElementById('awayLabel')
  const minute = match.minute ?? 0

  if (title) {
    const home = teamShort(match.team_home || 'HOME').toUpperCase()
    const away = teamShort(match.team_away || 'AWAY').toUpperCase()
    title.textContent = `${home} vs ${away}`
  }
  if (meta) meta.textContent = minute > 0 ? `${minute}′` : 'PRE-MATCH'
  if (homeLabel) homeLabel.textContent = teamShort(match.team_home || 'HOME').toUpperCase()
  if (awayLabel) awayLabel.textContent = teamShort(match.team_away || 'AWAY').toUpperCase()

  const badge = document.getElementById('prematchBadge')
  const note = document.getElementById('prematchNote')
  const pre = isPreMatch(minute)
  if (badge) badge.hidden = !pre
  if (note) note.hidden = !pre
}

function updateAll(state) {
  if (!state) return
  currentState = state
  if (!state.match) state.match = {}
  const minute = state.match.minute ?? 0
  window.currentMinute = minute

  updateHeader(state)

  const key = lineupKey(state)
  if (key !== lastLineupKey || !lineupRendered) {
    lastLineupKey = key
    lineupRendered = true
    renderLineupLists(state)
  }

  updateEnergyBars(minute)
}

async function fetchState() {
  try {
    const res = await fetch(`${API}/unified_state`)
    const state = await res.json()
    updateAll(state)
  } catch (_) {}
}

function setupCollapse() {
  const toggle = document.getElementById('windowCollapseToggle')
  if (!toggle) return

  toggle.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    collapsed = !collapsed
    document.body.classList.toggle('collapsed', collapsed)
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
    toggle.textContent = collapsed ? '+' : '−'
    ipcRenderer.send('resize-window', { mode: collapsed ? 'collapse' : 'expand' })
  })
}

document.addEventListener('DOMContentLoaded', () => {
  setupCollapse()
  setupPlayerListClicks()
  fetchState()
  setInterval(fetchState, 2000)
})
