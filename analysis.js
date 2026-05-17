const { ipcRenderer } = require('electron')

let collapsed = false
let currentState = {}
let lastInsightKey = null
let lastInsight = null
let currentDetectionFps = null
let headerAnimTimer = null
let simulateEventSource = null
let thinkingBuffers = []
let activeThinkingIndex = -1

const AGENTS = [
  { key: 'defensive', label: 'DEF' },
  { key: 'offensive', label: 'ATK' },
  { key: 'physical', label: 'PHY' }
]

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

function updateMatchContext(state) {
  const el = document.getElementById('matchContext')
  if (el) el.textContent = formatMatchContext(state)
}

function setSimulateLoading(loading) {
  const loadingEl = document.getElementById('simulateLoading')
  if (loadingEl) loadingEl.hidden = !loading
}

function resetSimulateButton() {
  setSimulateLoading(false)
}

function setTeamColors(state) {
  const colors = state.team_colors || {}
  document.documentElement.style.setProperty('--home-color', colors.home || '#c8102e')
  document.documentElement.style.setProperty('--away-color', colors.away || '#ffcc00')
}

function updateMomentum(state) {
  let poss = 50

  const visionPoss = state?.vision?.possession_home
  const statsPoss = state?.stats?.possession_home
  const history = state?.possession_history || []

  if (visionPoss && visionPoss > 5 && visionPoss < 95) {
    poss = visionPoss
  } else if (statsPoss && statsPoss > 5 && statsPoss < 95) {
    poss = statsPoss
  } else if (history.length >= 2) {
    const alpha = 0.3
    let ema = history[0]
    for (let i = 1; i < history.length; i++) {
      ema = alpha * history[i] + (1 - alpha) * ema
    }
    poss = Math.round(Math.max(30, Math.min(70, ema)))
  }

  const homeWidth = poss + '%'
  const awayWidth = 100 - poss + '%'

  const homeSegment = document.getElementById('momentumHomeSegment')
  const awaySegment = document.getElementById('momentumAwaySegment')
  const label = document.getElementById('momentumLabel')

  if (homeSegment) {
    homeSegment.style.flex = 'none'
    homeSegment.style.width = homeWidth
  }
  if (awaySegment) {
    awaySegment.style.flex = 'none'
    awaySegment.style.width = awayWidth
  }

  const homeTeam = (state?.match?.team_home || 'Home').split(' ')[0]
  const awayTeam = (state?.match?.team_away || 'Away').split(' ')[0]

  if (label) {
    label.textContent =
      homeTeam + ' ' + poss + '% ←→ ' + (100 - poss) + '% ' + awayTeam
  }

  const bar = document.getElementById('momentumBar')
  if (bar) {
    if (poss > 60) bar.style.boxShadow = '0 0 8px rgba(220,50,50,0.4)'
    else if (poss < 40) bar.style.boxShadow = '0 0 8px rgba(220,180,50,0.4)'
    else bar.style.boxShadow = 'none'
  }
}

function updateAll(state, insight) {
  if (!state?.match) return

  currentState = state
  console.log(
    'possession:',
    state?.vision?.possession_home,
    state?.stats?.possession_home,
    'history:',
    state?.possession_history?.length ?? 0
  )
  setTeamColors(state)
  updateMomentum(state)
  updateMatchContext(state)
  updateQuantPredictions(state)

  if (insight?.headline) {
    updateInsight(insight)
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function renderQuantBlock(containerId, title, breakdown, barClass) {
  const el = document.getElementById(containerId)
  const wasExpanded = el.classList.contains('expanded')
  const stepsHtml = breakdown.steps.map((s) => `<div>${escapeHtml(s)}</div>`).join('')

  el.className = 'quant-row'
  el.innerHTML = `
    <button type="button" class="quant-row-header" aria-expanded="false">
      <span class="quant-row-label">${escapeHtml(title)} — ${breakdown.prob}%</span>
      <span class="quant-row-chevron" aria-hidden="true">+</span>
    </button>
    <div class="quant-row-body">
      <div class="quant-steps">${stepsHtml}</div>
      <div class="quant-bar-row">
        <div class="quant-bar"><div class="quant-bar-fill ${barClass}" style="width:${breakdown.prob}%"></div></div>
        <span class="quant-pct">${breakdown.prob}%</span>
      </div>
    </div>
  `

  const header = el.querySelector('.quant-row-header')
  header.addEventListener('click', () => {
    el.classList.toggle('expanded')
    header.setAttribute('aria-expanded', el.classList.contains('expanded') ? 'true' : 'false')
  })

  if (wasExpanded) {
    el.classList.add('expanded')
    header.setAttribute('aria-expanded', 'true')
  }
}

function updateQuantPredictions(state) {
  const pred = state.prediction || {}
  const goal = computeGoalBreakdown(state)
  const sub = computeSubBreakdown(state)
  const shot = computeShotBreakdown(state)

  if (pred.goal_probability !== undefined) {
    goal.prob = pred.goal_probability
    goal.steps[goal.steps.length - 1] = `Result: ${goal.prob}%`
  }
  if (pred.substitution_probability !== undefined) {
    sub.prob = pred.substitution_probability
    sub.steps[sub.steps.length - 1] = `Result: ${sub.prob}%`
  }
  if (pred.shots_on_target_probability !== undefined) {
    shot.prob = pred.shots_on_target_probability
    shot.steps[shot.steps.length - 1] = `Result: ${shot.prob}%`
  }

  renderQuantBlock('goalQuant', 'Goal probability', goal, 'goal')
  renderQuantBlock('subQuant', 'Substitution probability', sub, 'sub')
  renderQuantBlock('shotQuant', 'Shot on target', shot, 'shot')
}

function appendAgentLine(tag, text, options = {}) {
  const { dim = false, plain = false } = options
  const panel = document.getElementById('agentPanel')
  const line = document.createElement('div')
  line.className = 'agent-line' + (dim ? ' agent-line-dim' : '')

  if (plain || !tag) {
    line.innerHTML = `<span class="agent-text">${escapeHtml(text)}</span>`
  } else {
    line.innerHTML =
      `<span class="agent-tag">[${escapeHtml(tag)}]</span>` +
      `<span class="agent-text">${escapeHtml(text)}</span>`
  }

  panel.appendChild(line)
  panel.scrollTop = panel.scrollHeight
  return line
}

function clearAgentPanel() {
  document.getElementById('agentPanel').innerHTML = ''
}

async function playAgentPanel(insight) {
  clearAgentPanel()
  const analysts = insight.analysts || {}
  const lines = [
    { tag: 'DEF', text: analysts.defensive?.insight },
    { tag: 'ATK', text: analysts.offensive?.insight },
    { tag: 'PHY', text: analysts.physical?.insight },
    { tag: 'SYNTH', text: `Complete — ${insight.generated_ms || 0}ms`, dim: true }
  ]

  for (const line of lines) {
    await delay(200)
    appendAgentLine(line.tag, line.text || '—', { dim: line.dim })
  }
}

function buildHeaderHtml(insight, options = {}) {
  const { pulse = false } = options
  const parts = []
  const ms = insight?.generated_ms || 0

  if (ms) {
    const sec = parseFloat((ms / 1000).toFixed(1))
    let timerClass = 'timer-fast'
    if (sec > 2.0) timerClass = 'timer-slow'
    else if (sec >= 1.0) timerClass = 'timer-mid'
    const pulseClass = pulse ? ' timer-pulse' : ''
    parts.push(
      `<span class="analysis-timer ${timerClass}${pulseClass}">⚡ ${sec.toFixed(1)}s</span>`
    )
  }

  if (currentDetectionFps != null && currentDetectionFps > 0) {
    parts.push(`<span class="header-fps">${currentDetectionFps.toFixed(1)} fps</span>`)
  }

  return parts.join('<span class="header-sep">·</span>')
}

function updateHeaderTimer(insight, options = {}) {
  const el = document.getElementById('headerAgents')
  if (!el) return

  const html = buildHeaderHtml(insight, options)
  if (!html) {
    el.innerHTML = ''
    return
  }

  el.innerHTML = html

  if (options.pulse) {
    requestAnimationFrame(() => {
      const timer = el.querySelector('.analysis-timer')
      if (timer) {
        timer.addEventListener(
          'animationend',
          () => timer.classList.remove('timer-pulse'),
          { once: true }
        )
      }
    })
  }
}

async function fetchDetectionFps() {
  try {
    const res = await fetch(`${API}/detections`)
    const data = await res.json()
    if (data.fps != null && data.fps > 0) {
      currentDetectionFps = data.fps
      if (!headerAnimTimer) {
        updateHeaderTimer(lastInsight || {})
      }
    }
  } catch (_) {}
}

function animateHeaderAgents(insight) {
  if (headerAnimTimer) {
    clearTimeout(headerAnimTimer)
    headerAnimTimer = null
  }

  const el = document.getElementById('headerAgents')
  if (!el) return

  el.innerHTML = ''
  AGENTS.forEach((agent, i) => {
    setTimeout(() => {
      const parts = AGENTS.slice(0, i + 1).map((a) => `${a.label} ✓`)
      el.innerHTML = `<span class="agent-checks">${parts.join(' ')}</span>`
    }, 300 + i * 400)
  })
  // final timer set by updateHeaderTimer in timeout below

  headerAnimTimer = setTimeout(() => {
    updateHeaderTimer(insight, { pulse: true })
    headerAnimTimer = null
  }, 300 + AGENTS.length * 400 + 150)
}

let activeLogTab = 'analysis'
let dataSourcesInterval = null

function switchLogTab(tab) {
  activeLogTab = tab
  const analysisPanel = document.getElementById('agentPanel')
  const sourcesPanel = document.getElementById('dataSourcesPanel')
  const tabAnalysis = document.getElementById('tabAnalysis')
  const tabSources = document.getElementById('tabSources')
  const label = document.getElementById('agentToggleLabel')

  tabAnalysis?.classList.toggle('active', tab === 'analysis')
  tabSources?.classList.toggle('active', tab === 'sources')

  if (analysisPanel) analysisPanel.hidden = tab !== 'analysis'
  if (sourcesPanel) sourcesPanel.hidden = tab !== 'sources'
  if (label) label.textContent = tab === 'analysis' ? 'Analysis log' : 'Data sources'

  if (tab === 'sources') {
    fetchDataSources()
    if (!dataSourcesInterval) {
      dataSourcesInterval = setInterval(fetchDataSources, 3000)
    }
  } else if (dataSourcesInterval) {
    clearInterval(dataSourcesInterval)
    dataSourcesInterval = null
  }
}

function formatLatency(ms) {
  if (ms == null || ms === '') return '—'
  return `${ms}ms`
}

function sourceBorderColor(name) {
  const n = (name || '').toLowerCase()
  if (n === 'vision') return '#4a9eff'
  if (n === 'predictions') return '#44aa44'
  if (n.includes('analyst') || n === 'synthesizer') return '#dc3232'
  return '#888888'
}

function renderDataSources(data) {
  const list = document.getElementById('dataSourcesList')
  const totalEl = document.getElementById('dataSourcesTotal')
  if (!list) return

  const sources = data?.sources || []
  list.innerHTML = sources
    .map((row, i) => {
      const border = sourceBorderColor(row.name)
      const ms = row.latency_ms
      const timeClass =
        ms != null && ms !== '' && Number(ms) > 1000 ? 'ds-time ds-time-slow' : 'ds-time'
      return `
    <div class="ds-row ${i % 2 ? 'ds-alt' : ''}" style="border-left: 3px solid ${border}">
      <div class="ds-row-top">
        <span class="ds-name">${escapeHtml(row.name)}</span>
        <span class="ds-model">${escapeHtml(row.model || '—')}</span>
        <span class="${timeClass}">${formatLatency(ms)}</span>
      </div>
      <div class="ds-data">${escapeHtml(row.data || '—')}</div>
    </div>`
    })
    .join('')

  const totalSec = ((data?.total_ms || 0) / 1000).toFixed(1)
  if (totalEl) {
    totalEl.textContent =
      `TOTAL: ${totalSec}s | 5 models | 3 parallel Wafer calls`
  }
}

async function fetchDataSources() {
  try {
    const res = await fetch(`${API}/data_sources`)
    const data = await res.json()
    renderDataSources(data)
  } catch (_) {}
}

function setupAgentCollapse() {
  const section = document.getElementById('agentSection')
  const toggle = document.getElementById('agentToggle')
  if (!section || !toggle) return

  document.getElementById('tabAnalysis')?.addEventListener('click', () => switchLogTab('analysis'))
  document.getElementById('tabSources')?.addEventListener('click', () => switchLogTab('sources'))

  toggle.addEventListener('click', () => {
    const collapsed = section.classList.toggle('collapsed')
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
    const chevron = toggle.querySelector('.agent-chevron')
    if (chevron) chevron.textContent = collapsed ? '▼' : '▲'
    if (collapsed && dataSourcesInterval) {
      clearInterval(dataSourcesInterval)
      dataSourcesInterval = null
    } else if (!collapsed && activeLogTab === 'sources') {
      fetchDataSources()
      dataSourcesInterval = setInterval(fetchDataSources, 3000)
    }
  })
}

function setupPredictCollapse() {
  const section = document.getElementById('predictSection')
  const toggle = document.getElementById('predictToggle')
  const body = document.getElementById('predictSectionBody')
  if (!section || !toggle || !body) return

  toggle.addEventListener('click', () => {
    const isCollapsed = section.classList.toggle('collapsed')
    body.hidden = isCollapsed
    toggle.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true')
    const chevron = toggle.querySelector('.predict-chevron')
    if (chevron) chevron.textContent = isCollapsed ? '▼' : '▲'

    if (!isCollapsed) {
      const listEl = document.getElementById('scenarioTree')
      const loadingEl = document.getElementById('simulateLoading')
      const isLoading = loadingEl && !loadingEl.hidden
      if (listEl && listEl.children.length === 0 && !isLoading && !simulateEventSource) {
        runSimulate()
      }
    }
  })
}

function expandPredictSection() {
  const section = document.getElementById('predictSection')
  const body = document.getElementById('predictSectionBody')
  const toggle = document.getElementById('predictToggle')
  if (!section || !body) return
  section.classList.remove('collapsed')
  body.hidden = false
  if (toggle) {
    toggle.setAttribute('aria-expanded', 'true')
    const chevron = toggle.querySelector('.predict-chevron')
    if (chevron) chevron.textContent = '▲'
  }
}

function updateInsight(insight) {
  const key = `${insight.headline}|${insight.generated_ms}|${insight.minute}`
  const isNew = lastInsightKey !== null && key !== lastInsightKey
  lastInsightKey = key
  lastInsight = insight

  const headlineEl = document.getElementById('insightHeadline')
  const coachEl = document.getElementById('coachAlert')
  const isHigh = String(insight.urgency || '').toUpperCase() === 'HIGH'

  const apply = () => {
    headlineEl.textContent = insight.headline || '—'
    headlineEl.classList.remove('fade-out')
    if (coachEl) coachEl.hidden = !isHigh

    const ms = insight.generated_ms || 0
    if (ms) {
      document.getElementById('footerMeta').textContent =
        `4 models · ${(ms / 1000).toFixed(1)}s · Wafer`
    }
  }

  if (isNew && insight.headline) {
    headlineEl.classList.add('fade-out')
    setTimeout(apply, 160)
    animateHeaderAgents(insight)
    playAgentPanel(insight)
  } else {
    apply()
    if (insight.generated_ms) {
      updateHeaderTimer(insight)
    }
    if (insight.analysts && !document.getElementById('agentPanel').children.length) {
      playAgentPanel(insight)
    }
  }
}

function buildPredictIntroLines(state) {
  const match = state?.match || {}
  const vision = state?.vision || {}
  const home = teamShort(match.team_home || 'Home').toUpperCase().slice(0, 3)
  const away = teamShort(match.team_away || 'Away').toUpperCase().slice(0, 3)
  const score = match.score || { home: 0, away: 0 }
  const minute = match.minute ?? 0
  const poss = possessionHome(state)
  const shape = (vision.team_shape || 'unknown').replace(/_/g, '_')

  return [
    `→ Match state: min ${minute} | ${home} ${score.home}-${score.away} ${away}`,
    `→ Possession: ${poss}% | Shape: ${shape}`,
    '→ Launching 6 parallel Wafer calls...'
  ]
}

function buildScenarioSeedLabels(state) {
  const match = state?.match || {}
  const home = teamShort(match.team_home || 'Home')
  const away = teamShort(match.team_away || 'Away')
  return [
    `${home} scores`,
    `${away} equalizes`,
    'Double substitution',
    'High press',
    'Low block',
    'No change'
  ]
}

function formatPredictContext(state) {
  const match = state?.match || {}
  const minute = match.minute ?? 0
  const home = teamShort(match.team_home || 'Home').toUpperCase().slice(0, 3)
  const away = teamShort(match.team_away || 'Away').toUpperCase().slice(0, 3)
  const score = match.score || { home: 0, away: 0 }
  return `Predicted at min ${minute} · ${home} ${score.home}-${score.away} ${away}`
}

function setPredictContext(state) {
  const el = document.getElementById('predictContext')
  if (!el) return
  el.textContent = formatPredictContext(state)
  el.hidden = false
}

function clearPredictTerminal() {
  const el = document.getElementById('predictTerminal')
  if (el) {
    el.innerHTML = ''
    el.hidden = true
  }
}

function appendPredictTerminalLine(text) {
  const el = document.getElementById('predictTerminal')
  if (!el) return
  el.hidden = false
  const line = document.createElement('div')
  line.className = 'predict-terminal-line'
  line.textContent = text
  el.appendChild(line)
  el.scrollTop = el.scrollHeight
}

async function playPredictTerminalIntro(state) {
  const el = document.getElementById('predictTerminal')
  if (!el) return
  el.hidden = false
  el.innerHTML = ''

  for (const line of buildPredictIntroLines(state)) {
    await delay(300)
    appendPredictTerminalLine(line)
  }
}

function formatWaferTime(scenario) {
  const ms = scenario.response_ms ?? scenario.wafer_ms ?? 0
  return `${(ms / 1000).toFixed(1)}s`
}

function scenarioReasons(scenario) {
  if (scenario.reasons?.length) return scenario.reasons.slice(0, 3)
  if (scenario.predictions?.length) {
    return scenario.predictions.slice(0, 3).map((p) => {
      if (typeof p === 'string') return p
      return p.pct !== undefined ? `${p.label} (${p.pct}%)` : p.label
    })
  }
  return ['No reasoning available.']
}

function addScenarioRow(scenario, index, listEl, isMostLikely) {
  const li = document.createElement('li')
  li.className = 'scenario-row' + (isMostLikely ? ' most-likely' : '')
  li.dataset.index = String(index)

  const reasons = scenarioReasons(scenario)
  const prob = scenario.probability ?? 0
  const waferTime = formatWaferTime(scenario)
  const title = scenario.title || `Scenario ${index + 1}`

  li.innerHTML = `
    <div class="scenario-row-header">
      <span class="scenario-name">${escapeHtml(title)} | ${waferTime}</span>
      <div class="scenario-bar"><div class="scenario-bar-fill" style="width:${prob}%"></div></div>
      <span class="scenario-pct">${prob}%</span>
    </div>
    <div class="scenario-detail">
      <ul>${reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
      ${scenario.key_stat ? `<div class="scenario-key-stat">${scenario.key_stat}</div>` : ''}
    </div>
  `

  li.querySelector('.scenario-row-header').addEventListener('click', () => {
    const was = li.classList.contains('expanded')
    listEl.querySelectorAll('.scenario-row.expanded').forEach((r) => r.classList.remove('expanded'))
    if (!was) li.classList.add('expanded')
  })

  listEl.appendChild(li)
}

function applyMostLikely(scenarios, listEl) {
  let best = -1
  let bestIdx = 0
  scenarios.forEach((s, i) => {
    if (!s) return
    const p = s.probability ?? 0
    if (p > best) {
      best = p
      bestIdx = i
    }
  })
  listEl.querySelectorAll('.scenario-row').forEach((row) => row.classList.remove('most-likely'))
  const row = listEl.querySelector(`.scenario-row[data-index="${bestIdx}"]`)
  if (row) row.classList.add('most-likely')
}

function closeSimulateStream() {
  if (simulateEventSource) {
    simulateEventSource.close()
    simulateEventSource = null
  }
}

async function runSimulate() {
  const listEl = document.getElementById('scenarioTree')

  try {
    const res = await fetch(`${API}/unified_state`)
    currentState = await res.json()
  } catch (_) {}

  setPredictContext(currentState)
  expandPredictSection()
  setSimulateLoading(true)
  listEl.innerHTML = ''
  thinkingBuffers = []
  activeThinkingIndex = -1
  closeSimulateStream()
  clearPredictTerminal()

  const seedLabels = buildScenarioSeedLabels(currentState)
  await playPredictTerminalIntro(currentState)

  const scenarios = new Array(6).fill(null)
  simulateEventSource = new EventSource(`${API}/simulate/stream`)

  simulateEventSource.addEventListener('scenario_done', async (e) => {
    const { index, scenario, response_ms } = JSON.parse(e.data)
    if (response_ms != null && scenario.response_ms == null) {
      scenario.response_ms = response_ms
    }
    scenarios[index] = scenario
    addScenarioRow(scenario, index, listEl, false)

    const label = scenario.title || seedLabels[index] || `Scenario ${index + 1}`
    const t = ((scenario.response_ms ?? response_ms ?? 0) / 1000).toFixed(1)
    await delay(300)
    appendPredictTerminalLine(`→ [${index + 1}] ${label} — complete ${t}s`)
  })

  simulateEventSource.addEventListener('complete', async (e) => {
    const data = JSON.parse(e.data)
    const final = data.scenarios || scenarios.filter(Boolean)
    applyMostLikely(final, listEl)
    if (data.generated_ms) {
      document.getElementById('footerMeta').textContent =
        `4 models · ${(data.generated_ms / 1000).toFixed(1)}s · Wafer`
    }
    await delay(300)
    appendPredictTerminalLine(
      `→ Synthesis complete — ${data.generated_ms || 0}ms total`
    )
    closeSimulateStream()
    resetSimulateButton()
  })

  simulateEventSource.addEventListener('simulate_error', async (e) => {
    try {
      const { error } = JSON.parse(e.data)
      await delay(300)
      appendPredictTerminalLine(`→ Error: ${error || 'Simulation failed.'}`)
    } catch (_) {}
    closeSimulateStream()
    resetSimulateButton()
  })

  simulateEventSource.onerror = () => {
    if (simulateEventSource?.readyState === EventSource.CLOSED) {
      closeSimulateStream()
      resetSimulateButton()
    }
  }
}

async function fetchAll() {
  try {
    const [stateRes, insightRes] = await Promise.all([
      fetch(`${API}/unified_state`),
      fetch(`${API}/insight`)
    ])
    const state = await stateRes.json()
    const insight = await insightRes.json()
    updateAll(state, insight)
  } catch (_) {}
}

document.addEventListener('DOMContentLoaded', () => {
  setupCollapse()
  setupAgentCollapse()
  setupPredictCollapse()
  const muteBtn = document.getElementById('muteBtn')
  if (muteBtn && !muteBtn.onclick) {
    muteBtn.addEventListener('click', () => window.toggleMute?.())
  }
  setInterval(fetchAll, 3000)
  setInterval(fetchDetectionFps, 2000)
  fetchAll()
  fetchDetectionFps()
})
