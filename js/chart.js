/**
 * Yazboz v2 — Zero-Dependency Luminous SVG Score Progression Chart
 */

import { formatScore } from './engine.js';

const TEAM_COLORS_CSS = [
  'var(--t0-color)',
  'var(--t1-color)',
  'var(--t2-color)',
  'var(--t3-color)',
];

export function renderScoreChart(container, match, derived) {
  if (!container) return;

  const { runningByRound, roundCount } = derived;
  if (roundCount < 1) {
    container.innerHTML = `
      <div class="chart-empty">
        <span class="chart-empty-dot"></span>
        <span>Skor grafiği ilk el eklendiğinde burada oluşur.</span>
      </div>
    `;
    return;
  }

  const teamCount = match.teams.length;
  const width = 640;
  const height = 228;
  const pad = { top: 22, right: 20, bottom: 28, left: 46 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const series = Array.from({ length: teamCount }, (_, t) => {
    const pts = [0];
    for (let r = 0; r < roundCount; r++) {
      pts.push(runningByRound[r][t]);
    }
    return pts;
  });

  let minVal = 0;
  let maxVal = 0;
  series.forEach((pts) => {
    pts.forEach((v) => {
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    });
  });

  if (match.targetScore && match.targetScore > maxVal) {
    maxVal = Math.max(maxVal, match.targetScore * 0.25);
  }

  if (minVal === maxVal) {
    maxVal += 10;
    minVal -= 10;
  } else {
    const span = maxVal - minVal;
    maxVal += span * 0.14;
    minVal -= span * 0.14;
  }

  const xAt = (idx) => pad.left + (idx / roundCount) * plotW;
  const yAt = (val) => pad.top + ((maxVal - val) / (maxVal - minVal)) * plotH;

  const ticks = 4;
  let gridSvg = '';
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const val = maxVal - ratio * (maxVal - minVal);
    const y = pad.top + ratio * plotH;
    gridSvg += `
      <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" class="chart-grid" />
      <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" class="chart-axis-text" text-anchor="end">${formatScore(Math.round(val))}</text>
    `;
  }

  let zeroLineSvg = '';
  if (minVal < 0 && maxVal > 0) {
    const y0 = yAt(0);
    zeroLineSvg = `<line x1="${pad.left}" y1="${y0.toFixed(1)}" x2="${width - pad.right}" y2="${y0.toFixed(1)}" class="chart-zero-line" />`;
  }

  let targetLineSvg = '';
  if (match.targetScore && match.targetScore >= minVal && match.targetScore <= maxVal) {
    const yt = yAt(match.targetScore);
    targetLineSvg = `
      <line x1="${pad.left}" y1="${yt.toFixed(1)}" x2="${width - pad.right}" y2="${yt.toFixed(1)}" class="chart-target-line" />
      <text x="${width - pad.right}" y="${(yt - 6).toFixed(1)}" class="chart-target-label" text-anchor="end">Hedef ${formatScore(match.targetScore)}</text>
    `;
  }

  const step = Math.max(1, Math.ceil(roundCount / 8));
  let xLabelsSvg = '';
  for (let i = 0; i <= roundCount; i += step) {
    xLabelsSvg += `<text x="${xAt(i).toFixed(1)}" y="${height - 6}" class="chart-axis-text" text-anchor="middle">${i === 0 ? 'Baş' : `E${i}`}</text>`;
  }
  if (roundCount % step !== 0) {
    xLabelsSvg += `<text x="${xAt(roundCount).toFixed(1)}" y="${height - 6}" class="chart-axis-text" text-anchor="middle">E${roundCount}</text>`;
  }

  let defsSvg = '';
  let areasSvg = '';
  let linesSvg = '';

  series.forEach((pts, tIdx) => {
    const color = TEAM_COLORS_CSS[tIdx % TEAM_COLORS_CSS.length];
    const gradId = `cg_${tIdx}`;
    defsSvg += `
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>
    `;

    const coords = pts.map((val, idx) => [xAt(idx), yAt(val)]);
    const lineD = coords
      .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
      .join(' ');
    const baseLineY = Math.min(height - pad.bottom, Math.max(pad.top, yAt(0)));
    const areaD = `${lineD} L ${coords[coords.length - 1][0].toFixed(1)} ${baseLineY.toFixed(1)} L ${coords[0][0].toFixed(1)} ${baseLineY.toFixed(1)} Z`;

    areasSvg += `<path d="${areaD}" fill="url(#${gradId})" />`;
    linesSvg += `<path d="${lineD}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />`;

    const showAllDots = roundCount <= 18;
    pts.forEach((val, idx) => {
      if (!showAllDots && idx !== pts.length - 1 && idx !== 0) return;
      const [cx, cy] = coords[idx];
      const r = idx === pts.length - 1 ? 5 : 3;
      linesSvg += `
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${color}" class="chart-dot">
          <title>${match.teams[tIdx].name} — ${idx === 0 ? 'Başlangıç' : `${idx}. El`}: ${formatScore(val)}</title>
        </circle>
      `;
    });
  });

  const legendHtml = match.teams
    .map(
      (team, idx) => `
      <span class="chart-legend-item">
        <span class="chart-legend-swatch" style="background:${TEAM_COLORS_CSS[idx % TEAM_COLORS_CSS.length]}"></span>
        <span>${escapeHtml(team.name)}</span>
      </span>
    `
    )
    .join('');

  container.innerHTML = `
    <div class="chart-legend">${legendHtml}</div>
    <svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="El bazlı skor grafiği">
      <defs>${defsSvg}</defs>
      ${gridSvg}
      ${zeroLineSvg}
      ${targetLineSvg}
      ${xLabelsSvg}
      ${areasSvg}
      ${linesSvg}
    </svg>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
