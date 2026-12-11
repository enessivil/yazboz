/**
 * Yazboz v2 — Main Interactive & Kinetic Application Controller
 * Features: 3D Liquid Glass score orbs, rolling odometer counters,
 * floating kinetic deltas, gliding +/- capsule switches, cursor spotlight,
 * dynamic leading-team aurora, confetti celebration, and full offline PWA UX.
 */

import {
  GAME_PRESETS,
  uid,
  roundScore,
  formatScore,
  formatSigned,
  parseScoreInput,
  createMatch,
  computeMatchState,
  buildShareSummary,
  validateImportPayload,
} from './engine.js';
import { OfflineStore } from './db.js';
import { renderScoreChart } from './chart.js';
import { PWAController } from './pwa.js';

const THEME_COLORS = {
  studio: '#06080f',
  amoled: '#000000',
  paper: '#eef2f9',
};

const MAX_HISTORY_STACK = 45;
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

class YazbozApp {
  constructor() {
    this.store = new OfflineStore();
    this.undoStack = [];
    this.redoStack = [];
    this.inputSigns = [];
    this.inputDrafts = [];
    this.displayedTotals = [];
    this.scoreAnimFrames = new Map();
    this.activeTab = 'list';
    this.noteOpen = false;
    this.installMode = null;
    this.activeSheet = null;
    this.wakeLockActive = false;
    this.feedbackTimer = null;
    this.freshRoundId = null;
    this.victoryCelebrated = false;

    this.pwa = new PWAController({
      onInstallReady: ({ mode }) => {
        this.installMode = mode;
        const btn = $('btnInstall');
        if (!btn) return;
        btn.hidden = mode === 'installed';
      },
      onUpdateAvailable: (applyFn) => {
        const banner = $('updateBanner');
        if (!banner) return;
        banner.hidden = false;
        $('btnApplyUpdate').onclick = () => applyFn();
        $('btnDismissUpdate').onclick = () => {
          banner.hidden = true;
        };
      },
      onOnlineChange: (isOnline) => {
        const badge = $('offlineBadge');
        if (!badge) return;
        badge.hidden = isOnline;
      },
      onWakeLockChange: (active) => {
        this.wakeLockActive = active;
        if (this.activeSheet === 'settings') {
          this.renderSettingsSheet();
        }
      },
    });
  }

  async boot() {
    await this.store.init();
    this.syncInputArrays();
    this.applyTheme(this.store.prefs.theme);
    this.bindStaticEvents();
    this.pwa.init();

    if (this.store.prefs.wakeLock) {
      this.pwa.setWakeLock(true);
    }

    const initial = computeMatchState(this.match);
    this.displayedTotals = [...initial.totals];
    this.victoryCelebrated = initial.targetReachedBy.length > 0;

    this.renderAll();

    const params = new URLSearchParams(window.location.search);
    if (params.get('action') === 'new') {
      this.openNewMatchSheet();
      window.history.replaceState({}, '', './');
    }
  }

  get match() {
    return this.store.activeMatch;
  }

  syncInputArrays() {
    const count = this.match.teams.length;
    while (this.inputSigns.length < count) this.inputSigns.push(1);
    while (this.inputDrafts.length < count) this.inputDrafts.push('');
    while (this.displayedTotals.length < count) this.displayedTotals.push(0);
    this.inputSigns.length = count;
    this.inputDrafts.length = count;
    this.displayedTotals.length = count;
  }

  applyTheme(theme) {
    const valid = ['studio', 'amoled', 'paper'].includes(theme) ? theme : 'studio';
    this.store.prefs.theme = valid;
    document.documentElement.setAttribute('data-theme', valid);
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', THEME_COLORS[valid]);
  }

  pushUndoSnapshot() {
    this.undoStack.push(clone(this.match));
    if (this.undoStack.length > MAX_HISTORY_STACK) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  async saveAndRender({ animateScores = false, deltas = null } = {}) {
    this.match.updatedAt = Date.now();
    await this.store.persist();
    this.renderAll({ animateScores, deltas });
  }

  /* ------------------------------------------------------------------------
     Static Event Bindings
     ------------------------------------------------------------------------ */
  bindStaticEvents() {
    $('btnAddRound').addEventListener('click', () => this.commitRound());

    $('btnToggleNote').addEventListener('click', () => {
      this.noteOpen = !this.noteOpen;
      $('roundNoteRow').hidden = !this.noteOpen;
      $('btnToggleNote').classList.toggle('is-active', this.noteOpen);
      if (this.noteOpen) $('roundNoteInput').focus();
    });

    $('roundNoteInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commitRound();
      }
    });

    $('btnUndo').addEventListener('click', () => this.undo());
    $('btnRedo').addEventListener('click', () => this.redo());
    $('btnShare').addEventListener('click', () => this.shareMatch());
    $('btnNewMatch').addEventListener('click', () => this.openNewMatchSheet());
    $('btnVictoryNew').addEventListener('click', () => this.startRematch());
    $('btnArchives').addEventListener('click', () => this.openArchivesSheet());
    $('btnSettings').addEventListener('click', () => this.openSettingsSheet());
    $('btnInstall').addEventListener('click', () => this.handleInstallClick());

    $('tabList').addEventListener('click', () => this.switchTab('list'));
    $('tabChart').addEventListener('click', () => this.switchTab('chart'));

    $('sheetCloseBtn').addEventListener('click', () => this.closeSheet());
    $('sheetBackdrop').addEventListener('click', (e) => {
      if (e.target === $('sheetBackdrop')) this.closeSheet();
    });

    $('importFileInput').addEventListener('change', (e) => this.handleImportFile(e));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('sheetBackdrop').hidden) {
        this.closeSheet();
        return;
      }
      const isInputFocused =
        document.activeElement &&
        (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA');

      if ((e.ctrlKey || e.metaKey) && !isInputFocused) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          this.undo();
        } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
          e.preventDefault();
          this.redo();
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     Core Rendering
     ------------------------------------------------------------------------ */
  renderAll({ animateScores = false, deltas = null } = {}) {
    this.syncInputArrays();
    const derived = computeMatchState(this.match);

    // Dynamic ambient aurora responds to leading team
    if (derived.roundCount > 0 && !derived.isTie) {
      document.body.dataset.leader = String(derived.leaderIndices[0]);
    } else {
      delete document.body.dataset.leader;
    }

    this.renderHeaderMeta();
    this.renderTeamsGrid(derived, animateScores, deltas);
    this.renderLeadMeter(derived);
    this.renderVictoryBanner(derived);
    this.renderLedger(derived);
    this.renderUndoRedoState();
  }

  renderHeaderMeta() {
    const ruleParts = [];
    ruleParts.push(this.match.winMode === 'lowest' ? 'Düşük Kazanır' : 'Yüksek Kazanır');
    if (this.match.targetScore) {
      ruleParts.push(`Hedef ${formatScore(this.match.targetScore)}`);
    }
    $('ruleBadge').textContent = ruleParts.join(' · ');

    const archiveBadge = $('archiveCount');
    const count = this.store.archives.length;
    archiveBadge.textContent = String(count);
    archiveBadge.hidden = count === 0;
  }

  renderTeamsGrid(derived, animateScores, deltas) {
    const grid = $('teamsGrid');
    const teamCount = this.match.teams.length;
    const needsRebuild = grid.children.length !== teamCount;

    if (needsRebuild) {
      grid.innerHTML = this.match.teams
        .map((team, idx) => this.buildTeamCardHtml(team, idx))
        .join('');
      this.bindTeamCardEvents(grid);
    }

    this.match.teams.forEach((team, idx) => {
      const card = grid.children[idx];
      if (!card) return;

      const total = derived.totals[idx];
      const isLeader = derived.roundCount > 0 && !derived.isTie && derived.leaderIndices[0] === idx;
      card.classList.toggle('is-leader', isLeader);

      const nameInput = card.querySelector('.team-name-input');
      if (document.activeElement !== nameInput && nameInput.value !== team.name) {
        nameInput.value = team.name;
      }

      // Live caption pill
      const captionEl = card.querySelector('.team-caption');
      if (this.match.targetScore) {
        captionEl.innerHTML = isLeader
          ? `<span class="leader-star">★</span> ${formatScore(total)} / ${formatScore(this.match.targetScore)}`
          : `${formatScore(total)} / ${formatScore(this.match.targetScore)}`;
      } else if (derived.roundCount === 0) {
        captionEl.textContent = 'Hazır';
      } else if (isLeader) {
        captionEl.innerHTML = `<span class="leader-star">★</span> +${formatScore(derived.leadMargin)} önde`;
      } else if (derived.isTie) {
        captionEl.textContent = 'Berabere';
      } else {
        captionEl.textContent = `Ort ${formatSigned(derived.averages[idx])}`;
      }

      // Liquid Glass Orb Score + Rolling Odometer Animation
      const scoreEl = card.querySelector('.team-score');
      const orbEl = card.querySelector('.score-orb');
      const orbStage = card.querySelector('.score-orb-stage');

      this.updateScoreSizeClass(scoreEl, total, teamCount);

      if (animateScores && this.displayedTotals[idx] !== total) {
        this.animateScoreNumber(idx, scoreEl, this.displayedTotals[idx], total, teamCount);
        orbEl.classList.remove('is-popping');
        void orbEl.offsetWidth;
        orbEl.classList.add('is-popping');
      } else {
        this.cancelScoreAnim(idx);
        scoreEl.textContent = formatScore(total);
        this.displayedTotals[idx] = total;
      }

      // Floating kinetic delta ghost (+50 / -20)
      if (deltas && typeof deltas[idx] === 'number' && deltas[idx] !== 0) {
        this.spawnDeltaFloat(orbStage, deltas[idx]);
      }

      // Gliding +/- switch sync
      const sign = this.inputSigns[idx];
      const signSwitch = card.querySelector('.sign-switch');
      signSwitch.dataset.sign = String(sign);

      const inputEl = card.querySelector('.score-input');
      if (document.activeElement !== inputEl && inputEl.value !== this.inputDrafts[idx]) {
        inputEl.value = this.inputDrafts[idx];
      }
      const clearBtn = card.querySelector('.input-clear-btn');
      clearBtn.hidden = !inputEl.value;

      // Quick chips sync with active sign
      const chips = card.querySelectorAll('.quick-chip');
      const steps = this.match.quickSteps || [10, 25, 50, 100];
      chips.forEach((chip, cIdx) => {
        const stepVal = steps[cIdx] ?? [10, 25, 50, 100][cIdx];
        chip.dataset.step = String(stepVal);
        chip.textContent = `${sign < 0 ? '−' : '+'}${stepVal}`;
      });
    });
  }

  updateScoreSizeClass(el, value, teamCount) {
    const len = formatScore(value).length;
    el.classList.toggle('is-compact', len >= 6 || (teamCount > 2 && len >= 4));
    el.classList.toggle('is-medium', !el.classList.contains('is-compact') && (len >= 4 || teamCount > 2));
  }

  cancelScoreAnim(idx) {
    const raf = this.scoreAnimFrames.get(idx);
    if (raf) {
      cancelAnimationFrame(raf);
      this.scoreAnimFrames.delete(idx);
    }
  }

  animateScoreNumber(idx, el, fromVal, toVal, teamCount) {
    this.cancelScoreAnim(idx);
    const duration = 340;
    const start = performance.now();
    const diff = toVal - fromVal;
    const isIntTarget = Number.isInteger(toVal) && Number.isInteger(fromVal);

    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = fromVal + diff * eased;
      const shown = progress >= 1 ? toVal : isIntTarget ? Math.round(current) : roundScore(current);
      el.textContent = formatScore(shown);
      this.updateScoreSizeClass(el, shown, teamCount);

      if (progress < 1) {
        this.scoreAnimFrames.set(idx, requestAnimationFrame(step));
      } else {
        this.displayedTotals[idx] = toVal;
        this.scoreAnimFrames.delete(idx);
      }
    };

    this.scoreAnimFrames.set(idx, requestAnimationFrame(step));
  }

  spawnDeltaFloat(stageEl, delta) {
    if (!stageEl) return;
    const ghost = document.createElement('span');
    ghost.className = `delta-float ${delta > 0 ? 'is-pos' : 'is-neg'}`;
    ghost.textContent = formatSigned(delta);
    stageEl.appendChild(ghost);
    setTimeout(() => ghost.remove(), 950);
  }

  buildTeamCardHtml(team, idx) {
    const steps = this.match.quickSteps || [10, 25, 50, 100];
    return `
      <article class="team-card" data-idx="${idx}">
        <div class="team-head">
          <input
            class="team-name-input"
            type="text"
            maxlength="24"
            value="${escapeHtml(team.name)}"
            aria-label="${idx + 1}. takım ismi"
            data-idx="${idx}"
          >
          <div class="team-caption">Hazır</div>
        </div>

        <div class="score-orb-stage">
          <div class="score-orb">
            <div class="team-score" aria-live="polite">0</div>
          </div>
        </div>

        <div class="score-entry-stack">
          <div class="entry-row">
            <div class="sign-switch" data-idx="${idx}" data-sign="1" role="group" aria-label="${escapeHtml(team.name)} işaret seçimi">
              <div class="sign-glider" aria-hidden="true"></div>
              <button class="sign-opt" type="button" data-idx="${idx}" data-val="1" aria-label="Artı puan">+</button>
              <button class="sign-opt" type="button" data-idx="${idx}" data-val="-1" aria-label="Eksi puan">−</button>
            </div>

            <div class="score-input-wrap">
              <input
                class="score-input"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                placeholder="Puan"
                aria-label="${escapeHtml(team.name)} el puanı"
                data-idx="${idx}"
              >
              <button class="input-clear-btn" type="button" data-idx="${idx}" hidden aria-label="Puanı temizle">×</button>
            </div>
          </div>

          <div class="quick-chips" aria-label="Hızlı puan ekleme">
            ${steps
              .map(
                (s) =>
                  `<button class="quick-chip" type="button" data-idx="${idx}" data-step="${s}">+${s}</button>`
              )
              .join('')}
          </div>
        </div>
      </article>
    `;
  }

  bindTeamCardEvents(grid) {
    // Cursor-reactive liquid glass spotlight on desktop hover
    grid.querySelectorAll('.team-card').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        const rect = card.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        card.style.setProperty('--mx', `${x.toFixed(1)}%`);
        card.style.setProperty('--my', `${y.toFixed(1)}%`);
      });
    });

    // Editable team names
    grid.querySelectorAll('.team-name-input').forEach((input) => {
      input.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        this.match.teams[idx].name = e.target.value;
        this.renderLedgerColHead();
        this.store.persist();
      });
      input.addEventListener('blur', (e) => {
        const idx = Number(e.target.dataset.idx);
        if (!e.target.value.trim()) {
          this.match.teams[idx].name = `Takım ${idx + 1}`;
          e.target.value = this.match.teams[idx].name;
          this.renderAll();
          this.store.persist();
        }
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') e.target.blur();
      });
    });

    // Gliding +/- segmented capsule switch
    grid.querySelectorAll('.sign-opt').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        const nextSign = Number(e.currentTarget.dataset.val);
        if (this.inputSigns[idx] === nextSign) return;
        this.inputSigns[idx] = nextSign;

        const inputEl = grid.querySelector(`.score-input[data-idx="${idx}"]`);
        const raw = inputEl.value.trim();
        if (raw.startsWith('-') && nextSign > 0) {
          inputEl.value = raw.slice(1);
          this.inputDrafts[idx] = inputEl.value;
        } else if (raw.startsWith('+') && nextSign < 0) {
          inputEl.value = `-${raw.slice(1)}`;
          this.inputDrafts[idx] = inputEl.value;
        }

        this.pwa.haptic(8, this.store.prefs.haptics);
        this.pwa.clickSound('tap', this.store.prefs.sound);
        this.renderTeamsGrid(computeMatchState(this.match), false, null);
      });
    });

    // Clear input button
    grid.querySelectorAll('.input-clear-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        const inputEl = grid.querySelector(`.score-input[data-idx="${idx}"]`);
        inputEl.value = '';
        this.inputDrafts[idx] = '';
        inputEl.classList.remove('is-invalid');
        e.currentTarget.hidden = true;
        inputEl.focus();
      });
    });

    // Score inputs
    grid.querySelectorAll('.score-input').forEach((input) => {
      input.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const val = e.target.value;
        this.inputDrafts[idx] = val;
        e.target.classList.remove('is-invalid');
        this.clearInlineFeedback();

        const clearBtn = grid.querySelector(`.input-clear-btn[data-idx="${idx}"]`);
        if (clearBtn) clearBtn.hidden = !val;

        const trimmed = val.trim();
        if (trimmed.startsWith('-') || trimmed.startsWith('−')) {
          if (this.inputSigns[idx] !== -1) {
            this.inputSigns[idx] = -1;
            const sw = grid.querySelector(`.sign-switch[data-idx="${idx}"]`);
            if (sw) sw.dataset.sign = '-1';
          }
        } else if (trimmed.startsWith('+')) {
          if (this.inputSigns[idx] !== 1) {
            this.inputSigns[idx] = 1;
            const sw = grid.querySelector(`.sign-switch[data-idx="${idx}"]`);
            if (sw) sw.dataset.sign = '1';
          }
        }
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.commitRound();
        }
      });
    });

    // Quick-nudge glass pills
    grid.querySelectorAll('.quick-chip').forEach((chip) => {
      chip.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        const step = Number(e.currentTarget.dataset.step);
        const sign = this.inputSigns[idx];
        const delta = sign * step;

        const inputEl = grid.querySelector(`.score-input[data-idx="${idx}"]`);
        const parsed = parseScoreInput(inputEl.value, sign);
        const base = parsed.valid && !parsed.empty ? parsed.value : 0;
        const nextVal = roundScore(base + delta);

        if (nextVal === 0) {
          inputEl.value = '';
          this.inputDrafts[idx] = '';
        } else {
          this.inputSigns[idx] = nextVal < 0 ? -1 : 1;
          inputEl.value = String(Math.abs(nextVal));
          this.inputDrafts[idx] = inputEl.value;
        }

        inputEl.classList.remove('is-invalid');
        this.clearInlineFeedback();
        this.pwa.haptic(8, this.store.prefs.haptics);
        this.pwa.clickSound('tap', this.store.prefs.sound);
        this.renderTeamsGrid(computeMatchState(this.match), false, null);
      });
    });
  }

  renderLeadMeter(derived) {
    const statusEl = $('leadStatusText');
    const roundEl = $('roundCountLabel');
    const trackEl = $('balanceTrack');
    const leftEl = $('balanceLeft');
    const sparkEl = $('balanceSpark');

    roundEl.textContent = `${derived.roundCount}. EL`;

    if (derived.roundCount === 0) {
      statusEl.textContent = 'İlk el puanlarını gir';
    } else if (derived.isTie) {
      statusEl.textContent = 'Skorlar eşit · Berabere';
    } else {
      const leader = this.match.teams[derived.leaderIndices[0]];
      statusEl.textContent = `${leader.name} +${formatScore(derived.leadMargin)} farkla önde`;
    }

    trackEl.hidden = this.match.teams.length !== 2;
    if (this.match.teams.length === 2) {
      const pct = `${derived.balancePercent.toFixed(1)}%`;
      leftEl.style.width = pct;
      if (sparkEl) sparkEl.style.left = pct;
    }
  }

  renderVictoryBanner(derived) {
    const banner = $('victoryBanner');
    if (!this.match.targetScore || derived.targetReachedBy.length === 0) {
      banner.hidden = true;
      this.victoryCelebrated = false;
      return;
    }

    const winnerIdx = !derived.isTie ? derived.leaderIndices[0] : derived.targetReachedBy[0];
    const winner = this.match.teams[winnerIdx];
    $('victoryText').textContent = `🏆 ${winner.name} hedef puana (${formatScore(this.match.targetScore)}) ulaştı!`;
    banner.hidden = false;

    if (!this.victoryCelebrated) {
      this.victoryCelebrated = true;
      this.fireConfetti();
    }
  }

  renderLedgerColHead() {
    const colHead = $('ledgerColHead');
    const teamCount = this.match.teams.length;
    colHead.className = `ledger-col-head cols-${teamCount}`;
    colHead.hidden = this.match.rounds.length === 0;
    colHead.innerHTML = `
      <div>EL</div>
      ${this.match.teams.map((t) => `<div class="col-team">${escapeHtml(t.name)}</div>`).join('')}
      <div></div>
    `;
  }

  renderLedger(derived) {
    $('ledgerCountBadge').textContent = String(derived.roundCount);
    this.renderLedgerColHead();

    const listEl = $('ledgerList');
    const teamCount = this.match.teams.length;

    if (derived.roundCount === 0) {
      listEl.innerHTML = `
        <div class="ledger-empty">
          <p class="ledger-empty-title">Henüz el oynanmadı</p>
          <p class="ledger-empty-sub">Üstteki kutulara puan girip <strong>ELİ EKLE</strong> tuşuna bastığında her el burada toplanır. Düzenlemek için herhangi bir ele dokunabilirsin.</p>
        </div>
      `;
    } else {
      const indices = this.match.rounds.map((_, i) => i);
      if (this.store.prefs.newestFirst) indices.reverse();

      listEl.innerHTML = indices
        .map((rIdx) => {
          const round = this.match.rounds[rIdx];
          const running = derived.runningByRound[rIdx];
          const isFresh = this.freshRoundId && round.id === this.freshRoundId;
          const cells = this.match.teams
            .map((_, tIdx) => {
              const delta = roundScore(Number(round.scores?.[tIdx]) || 0);
              const cls = delta > 0 ? 'is-pos' : delta < 0 ? 'is-neg' : 'is-zero';
              return `
                <div class="round-cell">
                  <span class="delta-pill ${cls}">${formatSigned(delta)}</span>
                  <span class="running-sub">${formatScore(running[tIdx])}</span>
                </div>
              `;
            })
            .join('');

          return `
            <button class="round-row cols-${teamCount}${isFresh ? ' is-fresh' : ''}" type="button" data-round-idx="${rIdx}" aria-label="${rIdx + 1}. eli düzenle">
              <div class="round-badge-wrap">
                <span class="round-circle">${rIdx + 1}</span>
              </div>
              ${cells}
              <span class="round-chevron" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="m9 18 6-6-6-6"/>
                </svg>
              </span>
              ${round.note ? `<div class="round-note-tag" title="${escapeHtml(round.note)}">✎ ${escapeHtml(round.note)}</div>` : ''}
            </button>
          `;
        })
        .join('');

      this.freshRoundId = null;

      listEl.querySelectorAll('.round-row').forEach((row) => {
        row.addEventListener('click', () => {
          const rIdx = Number(row.dataset.roundIdx);
          this.openEditRoundSheet(rIdx);
        });
      });
    }

    if (this.activeTab === 'chart') {
      this.renderChartAndStats(derived);
    }
  }

  renderChartAndStats(derived) {
    renderScoreChart($('chartMount'), this.match, derived);

    const statsEl = $('statsStrip');
    if (derived.roundCount === 0) {
      statsEl.innerHTML = '';
      return;
    }

    const leaderIdx = derived.leaderIndices[0] ?? 0;
    const leaderTeam = this.match.teams[leaderIdx];
    const swing = derived.biggestSwing;
    const swingText = swing
      ? `${formatSigned(swing.delta)} (${this.match.teams[swing.teamIndex]?.name.slice(0, 8)})`
      : '—';

    statsEl.innerHTML = `
      <div class="stat-tile">
        <div class="stat-label">Toplam El</div>
        <div class="stat-val">${derived.roundCount}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Lider Ort.</div>
        <div class="stat-val">${formatSigned(derived.averages[leaderIdx])} <small style="font-weight:600;color:var(--text-muted)">(${escapeHtml(leaderTeam.name.slice(0, 7))})</small></div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">En Büyük El</div>
        <div class="stat-val">${escapeHtml(swingText)}</div>
      </div>
    `;
  }

  renderUndoRedoState() {
    $('btnUndo').disabled = this.undoStack.length === 0;
    $('btnRedo').disabled = this.redoStack.length === 0;
  }

  switchTab(tab) {
    this.activeTab = tab;
    const isList = tab === 'list';
    $('segmentControl').dataset.active = tab;
    $('tabList').classList.toggle('is-active', isList);
    $('tabList').setAttribute('aria-selected', String(isList));
    $('tabChart').classList.toggle('is-active', !isList);
    $('tabChart').setAttribute('aria-selected', String(!isList));
    $('listView').hidden = !isList;
    $('chartView').hidden = isList;

    if (!isList) {
      this.renderChartAndStats(computeMatchState(this.match));
    }
  }

  /* ------------------------------------------------------------------------
     Round Actions: Commit, Undo, Redo, Edit, Delete
     ------------------------------------------------------------------------ */
  showInlineFeedback(msg) {
    const el = $('inlineFeedback');
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => this.clearInlineFeedback(), 3200);
  }

  clearInlineFeedback() {
    const el = $('inlineFeedback');
    el.textContent = '';
    el.classList.remove('is-visible');
  }

  async commitRound() {
    const grid = $('teamsGrid');
    const inputs = Array.from(grid.querySelectorAll('.score-input'));
    const parsedScores = [];
    let anyProvided = false;
    let hasInvalid = false;

    inputs.forEach((input, idx) => {
      const parsed = parseScoreInput(input.value, this.inputSigns[idx]);
      if (!parsed.valid) {
        hasInvalid = true;
        input.classList.add('is-invalid');
      } else {
        input.classList.remove('is-invalid');
        if (!parsed.empty) anyProvided = true;
        parsedScores.push(parsed.value);
      }
    });

    if (hasInvalid) {
      this.showInlineFeedback('Geçersiz sayı girdin. Örn: 50, -20, -5,5 veya 100-20');
      this.pwa.haptic([20, 40, 20], this.store.prefs.haptics);
      return;
    }

    if (!anyProvided) {
      this.showInlineFeedback('En az bir takım için puan gir.');
      this.pwa.haptic(15, this.store.prefs.haptics);
      if (inputs[0]) inputs[0].focus();
      return;
    }

    this.clearInlineFeedback();
    this.pushUndoSnapshot();

    const note = $('roundNoteInput').value.trim();
    const newId = uid('rnd');
    this.freshRoundId = newId;
    this.match.rounds.push({
      id: newId,
      scores: parsedScores,
      note,
      timestamp: Date.now(),
    });

    this.inputDrafts = this.match.teams.map(() => '');
    this.inputSigns = this.match.teams.map(() => 1);
    inputs.forEach((inp) => {
      inp.value = '';
    });
    $('roundNoteInput').value = '';
    if (this.noteOpen) {
      this.noteOpen = false;
      $('roundNoteRow').hidden = true;
      $('btnToggleNote').classList.remove('is-active');
    }

    this.pwa.haptic(14, this.store.prefs.haptics);
    this.pwa.clickSound('commit', this.store.prefs.sound);

    await this.saveAndRender({ animateScores: true, deltas: parsedScores });
  }

  async undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(clone(this.match));
    this.store.activeMatch = this.undoStack.pop();
    this.syncInputArrays();
    this.pwa.haptic(10, this.store.prefs.haptics);
    this.pwa.clickSound('undo', this.store.prefs.sound);
    await this.saveAndRender({ animateScores: true });
    this.showToast('Son işlem geri alındı', {
      label: 'İleri Al',
      onClick: () => this.redo(),
    });
  }

  async redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(clone(this.match));
    this.store.activeMatch = this.redoStack.pop();
    this.syncInputArrays();
    this.pwa.haptic(10, this.store.prefs.haptics);
    this.pwa.clickSound('tap', this.store.prefs.sound);
    await this.saveAndRender({ animateScores: true });
  }

  async startRematch() {
    this.pushUndoSnapshot();
    this.store.archiveMatch(this.match);
    const names = this.match.teams.map((t) => t.name);
    this.store.activeMatch = createMatch({
      teamCount: this.match.teams.length,
      teamNames: names,
      presetId: this.match.presetId,
      winMode: this.match.winMode,
      targetScore: this.match.targetScore,
      quickSteps: this.match.quickSteps,
    });
    this.inputDrafts = this.match.teams.map(() => '');
    this.inputSigns = this.match.teams.map(() => 1);
    this.victoryCelebrated = false;
    await this.saveAndRender({ animateScores: true });
    this.showToast('Önceki maç arşive kaydedildi, rövanş başladı!', {
      label: 'Geri Al',
      onClick: () => this.undo(),
    });
  }

  async shareMatch() {
    const text = buildShareSummary(this.match);
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Yazboz Maç Özeti', text });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      this.showToast('Maç özeti panoya kopyalandı!');
    } catch {
      this.openShareFallbackSheet(text);
    }
  }

  /* ------------------------------------------------------------------------
     Lightweight Zero-Dependency Canvas Confetti Celebration
     ------------------------------------------------------------------------ */
  fireConfetti() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = $('confettiCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = ['#38bdf8', '#818cf8', '#fb7185', '#fb923c', '#34d399', '#fde047'];
    const particles = Array.from({ length: 48 }, () => ({
      x: w * (0.25 + Math.random() * 0.5),
      y: h * 0.28,
      vx: (Math.random() - 0.5) * 11,
      vy: -5 - Math.random() * 8,
      size: 5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: colors[Math.floor(Math.random() * colors.length)],
      alpha: 1,
    }));

    const start = performance.now();
    const tick = (now) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, w, h);
      let alive = false;

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.vx *= 0.99;
        p.rot += p.vrot;
        if (elapsed > 1100) p.alpha = Math.max(0, p.alpha - 0.035);
        if (p.alpha > 0.02 && p.y < h + 20) alive = true;

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
        ctx.restore();
      }

      if (alive && elapsed < 2400) {
        requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
    };
    requestAnimationFrame(tick);
  }

  /* ------------------------------------------------------------------------
     Sheets (Edit Round, New Match, Archives, Settings, Install Guide)
     ------------------------------------------------------------------------ */
  openSheet(name, title, html) {
    this.activeSheet = name;
    $('sheetTitle').textContent = title;
    $('sheetBody').innerHTML = html;
    $('sheetBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  closeSheet() {
    this.activeSheet = null;
    $('sheetBackdrop').hidden = true;
    document.body.style.overflow = '';
  }

  openEditRoundSheet(rIdx) {
    const round = this.match.rounds[rIdx];
    if (!round) return;

    const fieldsHtml = this.match.teams
      .map(
        (team, tIdx) => `
        <div class="edit-field-group">
          <label for="editScore_${tIdx}">${escapeHtml(team.name)}</label>
          <input
            id="editScore_${tIdx}"
            class="form-field"
            type="text"
            inputmode="text"
            value="${escapeHtml(formatScore(round.scores[tIdx] ?? 0))}"
          >
        </div>
      `
      )
      .join('');

    this.openSheet(
      'edit-round',
      `${rIdx + 1}. Eli Düzenle`,
      `
        <div class="sheet-section">
          <div class="edit-grid">${fieldsHtml}</div>
          <label class="sheet-label" for="editRoundNote">El Notu (Opsiyonel)</label>
          <input id="editRoundNote" class="form-field" type="text" maxlength="40" value="${escapeHtml(round.note || '')}" placeholder="Örn: Çift açtı">
        </div>
        <div class="sheet-footer">
          <button id="btnDeleteRound" class="btn-danger" type="button">Eli Sil</button>
          <button id="btnSaveRound" class="btn-primary" type="button">Değişiklikleri Kaydet</button>
        </div>
      `
    );

    $('btnSaveRound').addEventListener('click', async () => {
      const nextScores = [];
      for (let t = 0; t < this.match.teams.length; t++) {
        const el = $(`editScore_${t}`);
        const parsed = parseScoreInput(el.value, 1);
        if (!parsed.valid) {
          el.focus();
          this.showToast('Lütfen geçerli bir sayı gir (örn: -20 veya 50).');
          return;
        }
        nextScores.push(parsed.value);
      }
      this.pushUndoSnapshot();
      this.match.rounds[rIdx].scores = nextScores;
      this.match.rounds[rIdx].note = $('editRoundNote').value.trim();
      this.closeSheet();
      await this.saveAndRender({ animateScores: true });
      this.showToast(`${rIdx + 1}. el güncellendi`);
    });

    $('btnDeleteRound').addEventListener('click', async () => {
      this.pushUndoSnapshot();
      this.match.rounds.splice(rIdx, 1);
      this.closeSheet();
      await this.saveAndRender({ animateScores: true });
      this.showToast(`${rIdx + 1}. el silindi`, {
        label: 'Geri Al',
        onClick: () => this.undo(),
      });
    });
  }

  openNewMatchSheet() {
    const hasRounds = this.match.rounds.length > 0;
    const presetsHtml = GAME_PRESETS.map(
      (p) => `
      <button class="preset-btn ${this.match.presetId === p.id ? 'is-active' : ''}" type="button" data-preset="${p.id}">
        <div class="preset-name">${escapeHtml(p.name)}</div>
        <div class="preset-desc">${escapeHtml(p.desc)}</div>
      </button>
    `
    ).join('');

    this.openSheet(
      'new-match',
      'Yeni Maç Başlat',
      `
        ${
          hasRounds
            ? `<div class="sheet-section">
                <button id="btnQuickRematch" class="btn-primary" style="width:100%" type="button">
                  ↻ Rövanş (Aynı Takımlarla Sıfırla)
                </button>
                <p style="margin:8px 2px 0;font-size:0.75rem;color:var(--text-secondary)">
                  Mevcut maç (${this.match.rounds.length} el) otomatik olarak Arşiv’e kaydedilir.
                </p>
              </div>`
            : ''
        }
        <div class="sheet-section">
          <span class="sheet-label">Oyun Modu Seç</span>
          <div class="preset-grid">${presetsHtml}</div>
        </div>
        <div class="sheet-section">
          <label class="sheet-label" for="newTargetInput">Hedef Puan (Opsiyonel)</label>
          <input id="newTargetInput" class="form-field" type="number" min="1" step="1" placeholder="Boş bırakırsan sınırsız" value="${this.match.targetScore ?? ''}">
        </div>
        <div class="sheet-footer">
          <button id="btnCancelNew" class="btn-secondary" type="button">Vazgeç</button>
          <button id="btnStartSelected" class="btn-primary" type="button">Yeni Maçı Aç</button>
        </div>
      `
    );

    let selectedPreset = GAME_PRESETS.find((p) => p.id === this.match.presetId) || GAME_PRESETS[0];

    if ($('btnQuickRematch')) {
      $('btnQuickRematch').addEventListener('click', () => {
        this.closeSheet();
        this.startRematch();
      });
    }

    $('sheetBody').querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = GAME_PRESETS.find((p) => p.id === btn.dataset.preset);
        if (!preset) return;
        selectedPreset = preset;
        $('sheetBody').querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        $('newTargetInput').value = preset.targetScore ?? '';
      });
    });

    $('btnCancelNew').addEventListener('click', () => this.closeSheet());
    $('btnStartSelected').addEventListener('click', async () => {
      const targetRaw = $('newTargetInput').value.trim();
      const targetScore = targetRaw ? Number(targetRaw) : null;
      this.pushUndoSnapshot();
      this.store.archiveMatch(this.match);

      const keepNames =
        selectedPreset.teamCount === this.match.teams.length
          ? this.match.teams.map((t) => t.name)
          : undefined;

      this.store.activeMatch = createMatch({
        teamCount: selectedPreset.teamCount,
        teamNames: keepNames,
        presetId: selectedPreset.id,
        winMode: selectedPreset.winMode,
        targetScore,
        quickSteps: selectedPreset.quickSteps,
      });
      this.inputDrafts = this.match.teams.map(() => '');
      this.inputSigns = this.match.teams.map(() => 1);
      this.displayedTotals = this.match.teams.map(() => 0);
      this.victoryCelebrated = false;
      this.closeSheet();
      await this.saveAndRender();
      this.showToast(`${selectedPreset.name} başlatıldı`);
    });
  }

  openArchivesSheet() {
    const archives = this.store.archives;
    const fmtDate = new Intl.DateTimeFormat('tr-TR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const content =
      archives.length === 0
        ? `
          <div class="ledger-empty" style="padding:26px 10px">
            <p class="ledger-empty-title">Arşivde henüz maç yok</p>
            <p class="ledger-empty-sub">Bir oyunu bitirip <strong>Yeni Maç</strong> başlattığında önceki skor tablon burada saklanır.</p>
          </div>
        `
        : `
          <div class="archive-list">
            ${archives
              .map((m) => {
                const st = computeMatchState(m);
                const dateLabel = fmtDate.format(new Date(m.archivedAt || m.updatedAt || Date.now()));
                const pills = m.teams
                  .map((t, idx) => {
                    const isWin = !st.isTie && st.leaderIndices[0] === idx;
                    return `<span class="archive-team-pill ${isWin ? 'is-win' : ''}">${isWin ? '★ ' : ''}${escapeHtml(t.name)}: ${formatScore(st.totals[idx])}</span>`;
                  })
                  .join('');
                return `
                  <div class="archive-card" data-id="${escapeHtml(m.id)}">
                    <div class="archive-top">
                      <span>${dateLabel}</span>
                      <span>${st.roundCount} el · ${m.winMode === 'lowest' ? 'Düşük kazanır' : 'Yüksek kazanır'}</span>
                    </div>
                    <div class="archive-scores">${pills}</div>
                    <div class="archive-actions">
                      <button class="archive-btn" data-act="open" data-id="${escapeHtml(m.id)}" type="button">Geri Yükle</button>
                      <button class="archive-btn" data-act="rematch" data-id="${escapeHtml(m.id)}" type="button">Rövanş</button>
                      <button class="archive-btn" data-act="share" data-id="${escapeHtml(m.id)}" type="button">Paylaş</button>
                      <button class="archive-btn is-del" data-act="delete" data-id="${escapeHtml(m.id)}" type="button">Sil</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;

    this.openSheet('archives', `Geçmiş Maçlar (${archives.length})`, content);

    $('sheetBody').querySelectorAll('.archive-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const act = btn.dataset.act;
        const target = this.store.archives.find((m) => m.id === id);
        if (!target) return;

        if (act === 'open') {
          this.pushUndoSnapshot();
          this.store.archiveMatch(this.match);
          this.store.activeMatch = clone(target);
          this.store.deleteArchive(id);
          this.inputDrafts = this.match.teams.map(() => '');
          this.inputSigns = this.match.teams.map(() => 1);
          this.closeSheet();
          await this.saveAndRender({ animateScores: true });
          this.showToast('Arşivdeki maç aktif edildi');
        } else if (act === 'rematch') {
          this.pushUndoSnapshot();
          this.store.archiveMatch(this.match);
          this.store.activeMatch = createMatch({
            teamCount: target.teams.length,
            teamNames: target.teams.map((t) => t.name),
            presetId: target.presetId,
            winMode: target.winMode,
            targetScore: target.targetScore,
            quickSteps: target.quickSteps,
          });
          this.inputDrafts = this.match.teams.map(() => '');
          this.inputSigns = this.match.teams.map(() => 1);
          this.victoryCelebrated = false;
          this.closeSheet();
          await this.saveAndRender({ animateScores: true });
          this.showToast('Rövanş maçı başlatıldı');
        } else if (act === 'share') {
          const text = buildShareSummary(target);
          try {
            await navigator.clipboard.writeText(text);
            this.showToast('Arşiv maç özeti kopyalandı');
          } catch {
            this.openShareFallbackSheet(text);
          }
        } else if (act === 'delete') {
          this.store.deleteArchive(id);
          await this.store.persist();
          this.renderHeaderMeta();
          this.openArchivesSheet();
          this.showToast('Kayıt arşivden silindi');
        }
      });
    });
  }

  openSettingsSheet() {
    this.renderSettingsSheet();
  }

  renderSettingsSheet() {
    const prefs = this.store.prefs;
    const html = `
      <div class="sheet-section">
        <span class="sheet-label">Görünüm Teması</span>
        <div class="pill-row">
          <button class="choice-pill ${prefs.theme === 'studio' ? 'is-active' : ''}" data-theme-pick="studio" type="button">Liquid Glass</button>
          <button class="choice-pill ${prefs.theme === 'amoled' ? 'is-active' : ''}" data-theme-pick="amoled" type="button">AMOLED</button>
          <button class="choice-pill ${prefs.theme === 'paper' ? 'is-active' : ''}" data-theme-pick="paper" type="button">Porselen</button>
        </div>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">Aktif Maç Kuralı</span>
        <div class="pill-row">
          <button class="choice-pill ${this.match.winMode === 'highest' ? 'is-active' : ''}" data-winmode="highest" type="button">Yüksek Kazanır</button>
          <button class="choice-pill ${this.match.winMode === 'lowest' ? 'is-active' : ''}" data-winmode="lowest" type="button">Düşük Kazanır (101)</button>
        </div>
      </div>

      <div class="sheet-section">
        <label class="sheet-label" for="settingsTargetInput">Hedef Puan (Opsiyonel)</label>
        <div style="display:flex;gap:8px">
          <input id="settingsTargetInput" class="form-field" type="number" min="1" step="1" placeholder="Örn: 101 veya 500" value="${this.match.targetScore ?? ''}">
          <button id="btnSaveTarget" class="btn-secondary" style="flex:0 0 96px" type="button">Uygula</button>
        </div>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">Masa Tercihleri</span>
        <div class="toggle-list">
          <div class="toggle-item">
            <div class="toggle-copy">
              <span class="toggle-title">En Son El Üstte</span>
              <span class="toggle-sub">Yeni eklenen eli kaydırmadan en tepede gör</span>
            </div>
            <button class="switch-btn" type="button" role="switch" data-pref="newestFirst" aria-checked="${String(prefs.newestFirst)}"></button>
          </div>

          <div class="toggle-item">
            <div class="toggle-copy">
              <span class="toggle-title">Ekranı Açık Tut</span>
              <span class="toggle-sub">${this.pwa.supportsWakeLock ? 'Oyun boyunca telefon ekranı kararmasın' : 'Bu tarayıcıda desteklenmiyor'}</span>
            </div>
            <button class="switch-btn" type="button" role="switch" data-pref="wakeLock" aria-checked="${String(this.wakeLockActive)}" ${this.pwa.supportsWakeLock ? '' : 'disabled'}></button>
          </div>

          <div class="toggle-item">
            <div class="toggle-copy">
              <span class="toggle-title">Titreşim (Haptic)</span>
              <span class="toggle-sub">Puan girişinde hafif dokunsal tepki</span>
            </div>
            <button class="switch-btn" type="button" role="switch" data-pref="haptics" aria-checked="${String(prefs.haptics)}"></button>
          </div>

          <div class="toggle-item">
            <div class="toggle-copy">
              <span class="toggle-title">Tıklama Sesi</span>
              <span class="toggle-sub">El eklendiğinde hafif mekanik ses</span>
            </div>
            <button class="switch-btn" type="button" role="switch" data-pref="sound" aria-checked="${String(prefs.sound)}"></button>
          </div>
        </div>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">Çevrimdışı Yedekleme</span>
        <div class="pill-row">
          <button id="btnExportJson" class="btn-secondary" type="button">⬇ Yedek İndir</button>
          <button id="btnImportJson" class="btn-secondary" type="button">⬆ Yedek Yükle</button>
        </div>
      </div>
    `;

    this.openSheet('settings', 'Kurallar & Ayarlar', html);

    $('sheetBody').querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        this.applyTheme(btn.dataset.themePick);
        await this.store.persist();
        this.renderSettingsSheet();
      });
    });

    $('sheetBody').querySelectorAll('[data-winmode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        this.match.winMode = btn.dataset.winmode === 'lowest' ? 'lowest' : 'highest';
        await this.saveAndRender();
        this.renderSettingsSheet();
      });
    });

    $('btnSaveTarget').addEventListener('click', async () => {
      const raw = $('settingsTargetInput').value.trim();
      const val = raw ? Number(raw) : null;
      this.match.targetScore = val && val > 0 ? roundScore(val) : null;
      this.victoryCelebrated = false;
      await this.saveAndRender();
      this.showToast(
        this.match.targetScore ? `Hedef puan ${formatScore(this.match.targetScore)} olarak ayarlandı` : 'Hedef puan kaldırıldı'
      );
    });

    $('sheetBody').querySelectorAll('[data-pref]').forEach((sw) => {
      sw.addEventListener('click', async () => {
        const key = sw.dataset.pref;
        if (key === 'wakeLock') {
          const next = !this.wakeLockActive;
          const ok = await this.pwa.setWakeLock(next);
          this.store.prefs.wakeLock = ok;
          await this.store.persist();
          this.renderSettingsSheet();
          return;
        }
        this.store.prefs[key] = !this.store.prefs[key];
        await this.store.persist();
        this.renderAll();
        this.renderSettingsSheet();
      });
    });

    $('btnExportJson').addEventListener('click', () => {
      const json = this.store.exportJSON();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `yazboz-yedek-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.showToast('Yedek dosyası indirildi');
    });

    $('btnImportJson').addEventListener('click', () => {
      $('importFileInput').value = '';
      $('importFileInput').click();
    });
  }

  async handleImportFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const check = validateImportPayload(parsed);
      if (!check.ok) {
        this.showToast(check.error);
        return;
      }
      this.pushUndoSnapshot();
      this.store.activeMatch = check.activeMatch;
      this.store.archives = check.archives;
      this.inputDrafts = this.match.teams.map(() => '');
      this.inputSigns = this.match.teams.map(() => 1);
      this.closeSheet();
      await this.saveAndRender({ animateScores: true });
      this.showToast('Yedek başarıyla geri yüklendi');
    } catch {
      this.showToast('Dosya okunamadı. Geçerli bir Yazboz JSON yedeği seç.');
    }
  }

  async handleInstallClick() {
    const res = await this.pwa.triggerInstall();
    if (res.status === 'accepted') {
      this.showToast('Yazboz ana ekranına eklendi!');
    } else if (res.status === 'ios-guide' || res.status === 'manual-guide') {
      this.openSheet(
        'install',
        'Ana Ekrana Kısayol Ekle',
        `
          <p style="margin:0 0 12px;color:var(--text-secondary);font-size:0.88rem">
            Yazboz’u telefonuna tam ekran uygulama gibi kurup internetsiz kullanabilirsin:
          </p>
          <div class="ios-steps">
            <div class="ios-step">
              <span class="ios-step-num">1</span>
              <span>Safari’de alt çubuktaki <strong>Paylaş</strong> simgesine (yukarı oklu kare) dokun.</span>
            </div>
            <div class="ios-step">
              <span class="ios-step-num">2</span>
              <span>Aşağı kaydırıp <strong>Ana Ekrana Ekle</strong> seçeneğine dokun.</span>
            </div>
            <div class="ios-step">
              <span class="ios-step-num">3</span>
              <span>Sağ üstten <strong>Ekle</strong> dediğinde Yazboz ikonu ana ekranında hazır olur.</span>
            </div>
          </div>
          <div class="sheet-footer">
            <button id="btnCloseInstall" class="btn-primary" type="button">Anladım</button>
          </div>
        `
      );
      $('btnCloseInstall').addEventListener('click', () => this.closeSheet());
    }
  }

  openShareFallbackSheet(text) {
    this.openSheet(
      'share-text',
      'Maç Özeti',
      `
        <textarea id="shareTextArea" class="form-field" style="height:220px;padding:12px;resize:vertical;font-family:var(--font-mono);font-size:0.8rem">${escapeHtml(text)}</textarea>
        <div class="sheet-footer">
          <button id="btnSelectCopy" class="btn-primary" type="button">Tümünü Seç & Kopyala</button>
        </div>
      `
    );
    $('btnSelectCopy').addEventListener('click', () => {
      const ta = $('shareTextArea');
      ta.select();
      document.execCommand('copy');
      this.closeSheet();
      this.showToast('Maç özeti kopyalandı');
    });
  }

  showToast(message, action = null) {
    const container = $('toastContainer');
    container.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${escapeHtml(message)}</span>`;
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        el.remove();
        action.onClick();
      });
      el.appendChild(btn);
    }
    container.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, 3600);
  }
}

const app = new YazbozApp();
app.boot();
