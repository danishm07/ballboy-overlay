let currentDetections = {
  players: [],
  ball: null,
  total: 0
}

function drawDetections(detections) {
  const overlay = document.getElementById('overlay')
  if (!overlay) return
  overlay.innerHTML = ''

  const captureW = detections.width || 1058
  const captureH = detections.height || 982
  const screenW = window.screen.width * 0.7
  const screenH = window.screen.height

  const scaleX = screenW / captureW
  const scaleY = screenH / captureH

  ;(detections.players || []).forEach((p) => {
    if ((p.confidence ?? 1) < 0.3) return
    if (p.x1 === undefined || p.x2 === undefined) return

    const left = p.x1 * scaleX
    const top = p.y1 * scaleY
    const width = (p.x2 - p.x1) * scaleX
    const height = (p.y2 - p.y1) * scaleY

    const centerX = (p.x1 + p.x2) / 2
    const isHome = centerX < captureW * 0.5

    const box = document.createElement('div')
    box.style.cssText = `
            position: absolute;
            left: ${left}px;
            top: ${top}px;
            width: ${width}px;
            height: ${height}px;
            border: 2px solid ${isHome ? '#dc3232' : '#4a9eff'};
            box-sizing: border-box;
            pointer-events: none;
        `
    overlay.appendChild(box)
  })
}

async function fetchDetections() {
  try {
    const response = await fetch('http://localhost:5001/detections')
    if (response.ok) {
      currentDetections = await response.json()
      drawDetections(currentDetections)
    }
  } catch (error) {
    console.error('Failed to fetch detections:', error)
  }
}

function startPolling() {
  setInterval(fetchDetections, 200)
  fetchDetections()
}

window.addEventListener('resize', () => drawDetections(currentDetections))
document.addEventListener('DOMContentLoaded', startPolling)
