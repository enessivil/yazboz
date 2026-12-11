/**
 * Yazboz — Pure Score & Match Calculation Engine
 * Zero external dependencies. 100% deterministic, testable, offline-safe.
 */

export const TEAM_PALETTES = [
  { id: 'cyan', label: 'Mavi', token: '--team-0' },
  { id: 'coral', label: 'Mercan', token: '--team-1' },
  { id: 'emerald', label: 'Zümrüt', token: '--team-2' },
  { id: 'amber', label: 'Kehribar', token: '--team-3' },
];

export const DEFAULT_TEAM_NAMES = ['Takım 1', 'Takım 2', 'Takım 3', 'Takım 4'];

export const GAME_PRESETS = [
  {
    id: 'classic-2',
    name: 'Klasik 2 Takım',
    desc: 'Yüksek puan kazanır',
    teamCount: 2,
    winMode: 'highest',
    targetScore: null,
    quickSteps: [10, 25, 50, 100],
  },
  {
    id: 'okey-101',
    name: '101 Okey (Eşli)',
    desc: 'Düşük puan kazanır • -101 destekli',
    teamCount: 2,
    winMode: 'lowest',
    targetScore: null,
    quickSteps: [10, 50, 100, 101],
  },
  {
    id: 'batak-esli',
    name: 'Eşli Batak',
    desc: 'Yüksek puan kazanır • +/- el takibi',
    teamCount: 2,
    winMode: 'highest',
    targetScore: null,
    quickSteps: [10, 50, 80, 100],
  },
  {
    id: 'pisti-101',
    name: 'Pişti (101)',
    desc: '101 puana ilk ulaşan kazanır',
    teamCount: 2,
    winMode: 'highest',
    targetScore: 101,
    quickSteps: [10, 20, 50, 101],
  },
  {
    id: 'four-player',
    name: '4 Oyuncu / Bireysel',
    desc: '4 ayrı sütunda bireysel skor',
    teamCount: 4,
    winMode: 'lowest',
    targetScore: null,
    quickSteps: [10, 50, 100, 101],
  },
];

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Round to at most 2 decimals without floating-point drift (e.g. 0.1 + 0.2 = 0.3).
 */
export function roundScore(n) {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Format a numeric score cleanly for Turkish / universal readability.
 */
export function formatScore(n) {
  const val = roundScore(n);
  if (Number.isInteger(val)) return String(val);
  return String(val);
}

/**
 * Format signed delta (+50, -20, 0).
 */
export function formatSigned(n) {
  const val = roundScore(n);
  if (val > 0) return `+${formatScore(val)}`;
  if (val < 0) return formatScore(val);
  return '0';
}

/**
 * Bulletproof parser for score input strings.
 * Handles:
 * - Positive & negative numbers: "50", "+50", "-20"
 * - Comma or dot decimals: "-5,5", "12.5"
 * - Unicode minus signs: "−20", "–20"
 * - Safe inline addition/subtraction expressions: "100-20", "-50+15", "20 + 30"
 * - Combines cleanly with an external sign toggle (-1 or +1) when the raw text
 *   does not already begin with an explicit '+' or '-' sign.
 *
 * Returns { valid: boolean, empty: boolean, value: number }
 */
export function parseScoreInput(raw, activeSign = 1) {
  if (raw === null || raw === undefined) {
    return { valid: true, empty: true, value: 0 };
  }
  const cleaned = String(raw)
    .trim()
    .replace(/[−–—]/g, '-')
    .replace(/,/g, '.')
    .replace(/\s+/g, '');

  if (cleaned === '' || cleaned === '+' || cleaned === '-') {
    return { valid: true, empty: true, value: 0 };
  }

  // Strictly match a sequence of signed decimal numbers: e.g. -50, +12.5, 100-20+5
  const exprPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[+-](?:\d+\.?\d*|\.\d+))*$/;
  if (!exprPattern.test(cleaned)) {
    return { valid: false, empty: false, value: NaN };
  }

  const tokens = cleaned.match(/[+-]?(?:\d+\.?\d*|\.\d+)/g);
  if (!tokens || !tokens.length) {
    return { valid: false, empty: false, value: NaN };
  }

  const hasExplicitLeadingSign = cleaned.startsWith('+') || cleaned.startsWith('-');
  let sum = 0;

  for (let i = 0; i < tokens.length; i++) {
    const num = Number(tokens[i]);
    if (!Number.isFinite(num)) {
      return { valid: false, empty: false, value: NaN };
    }
    if (i === 0 && !hasExplicitLeadingSign && tokens.length === 1 && activeSign < 0) {
      sum += -Math.abs(num);
    } else {
      sum += num;
    }
  }

  return { valid: true, empty: false, value: roundScore(sum) };
}

/**
 * Create a clean new match object.
 */
export function createMatch(options = {}) {
  const count = Math.min(4, Math.max(2, Number(options.teamCount) || 2));
  const existingNames = Array.isArray(options.teamNames) ? options.teamNames : [];
  const teams = Array.from({ length: count }, (_, idx) => ({
    id: `t${idx}`,
    name: (existingNames[idx] && String(existingNames[idx]).trim()) || DEFAULT_TEAM_NAMES[idx],
    palette: TEAM_PALETTES[idx % TEAM_PALETTES.length].id,
  }));

  const now = Date.now();
  return {
    id: uid('match'),
    title: options.title || '',
    presetId: options.presetId || 'classic-2',
    winMode: options.winMode === 'lowest' ? 'lowest' : 'highest',
    targetScore:
      options.targetScore !== null &&
      options.targetScore !== undefined &&
      options.targetScore !== '' &&
      Number.isFinite(Number(options.targetScore)) &&
      Number(options.targetScore) > 0
        ? roundScore(Number(options.targetScore))
        : null,
    quickSteps: Array.isArray(options.quickSteps) && options.quickSteps.length
      ? options.quickSteps.slice(0, 4)
      : [10, 25, 50, 100],
    teams,
    rounds: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Compute full derived match state: totals, running totals per round, leader, stats, target completion.
 */
export function computeMatchState(match) {
  const teamCount = match.teams.length;
  const totals = new Array(teamCount).fill(0);
  const runningByRound = [];

  let biggestSwing = null;

  for (let rIdx = 0; rIdx < match.rounds.length; rIdx++) {
    const r = match.rounds[rIdx];
    const snapshot = [];
    for (let t = 0; t < teamCount; t++) {
      const delta = roundScore(Number(r.scores?.[t]) || 0);
      totals[t] = roundScore(totals[t] + delta);
      snapshot.push(totals[t]);

      if (!biggestSwing || Math.abs(delta) > Math.abs(biggestSwing.delta)) {
        if (delta !== 0) {
          biggestSwing = {
            roundNumber: rIdx + 1,
            teamIndex: t,
            delta,
          };
        }
      }
    }
    runningByRound.push(snapshot);
  }

  // Determine leader(s)
  let leaderIndices = [];
  let leadMargin = 0;
  if (match.rounds.length > 0) {
    const targetVal = match.winMode === 'lowest' ? Math.min(...totals) : Math.max(...totals);
    leaderIndices = totals
      .map((val, idx) => (val === targetVal ? idx : -1))
      .filter((idx) => idx !== -1);

    if (leaderIndices.length === 1) {
      const others = totals.filter((_, idx) => idx !== leaderIndices[0]);
      const runnerUp = match.winMode === 'lowest' ? Math.min(...others) : Math.max(...others);
      leadMargin = roundScore(Math.abs(targetVal - runnerUp));
    }
  }

  // Target check
  let targetReachedBy = [];
  if (match.targetScore && match.rounds.length > 0) {
    targetReachedBy = totals
      .map((val, idx) => (val >= match.targetScore ? idx : -1))
      .filter((idx) => idx !== -1);
  }

  // Average per round
  const averages = totals.map((val) =>
    match.rounds.length ? roundScore(val / match.rounds.length) : 0
  );

  // Two-team balance ratio (0..100 for left team visual bar)
  let balancePercent = 50;
  if (teamCount === 2 && match.rounds.length > 0) {
    const a = totals[0];
    const b = totals[1];
    const diff = match.winMode === 'lowest' ? b - a : a - b;
    const scale = Math.max(Math.abs(a) + Math.abs(b), 100);
    balancePercent = Math.max(12, Math.min(88, 50 + (diff / scale) * 44));
  }

  return {
    totals,
    runningByRound,
    roundCount: match.rounds.length,
    leaderIndices,
    isTie: leaderIndices.length !== 1,
    leadMargin,
    targetReachedBy,
    averages,
    biggestSwing,
    balancePercent,
  };
}

/**
 * Format a clean shareable scorecard text for WhatsApp / Telegram / Copy.
 */
export function buildShareSummary(match) {
  const state = computeMatchState(match);
  const dateStr = new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(match.updatedAt || Date.now()));

  const lines = [];
  lines.push(`🏆 YAZBOZ — Maç Özeti (${dateStr})`);
  if (match.title) lines.push(`📌 ${match.title}`);
  lines.push('');

  // Standings
  const ranked = match.teams
    .map((team, idx) => ({ name: team.name, total: state.totals[idx], idx }))
    .sort((a, b) => (match.winMode === 'lowest' ? a.total - b.total : b.total - a.total));

  ranked.forEach((item, rank) => {
    const medal = rank === 0 && !state.isTie ? '🥇' : rank === 1 ? '🥈' : '•';
    lines.push(`${medal} ${item.name}: ${formatScore(item.total)} puan`);
  });

  if (state.roundCount > 0) {
    lines.push('');
    lines.push(`📋 El Geçmişi (${state.roundCount} el):`);
    match.rounds.forEach((r, idx) => {
      const cells = match.teams.map((t, ti) => `${t.name} ${formatSigned(r.scores[ti] || 0)}`);
      const notePart = r.note ? ` [${r.note}]` : '';
      lines.push(`${idx + 1}. El: ${cells.join('  |  ')}${notePart}`);
    });
  }

  lines.push('');
  lines.push('— Yazboz ile tutuldu');
  return lines.join('\n');
}

/**
 * Validate imported JSON payload safely before restoring.
 */
export function validateImportPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Geçersiz yedek dosyası formatı.' };
  }
  const active = data.activeMatch;
  if (!active || !Array.isArray(active.teams) || active.teams.length < 2 || active.teams.length > 4) {
    return { ok: false, error: 'Yedek dosyasında geçerli bir aktif maç bulunamadı.' };
  }
  if (!Array.isArray(active.rounds)) {
    return { ok: false, error: 'El geçmişi verisi bozuk.' };
  }
  const archives = Array.isArray(data.archives) ? data.archives : [];
  return { ok: true, activeMatch: active, archives };
}
