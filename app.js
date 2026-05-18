const app = document.querySelector("#app");

const DEFAULT_PHASES = [
  "Fase de grupos",
  "Dieciseisavos",
  "Octavos",
  "Cuartos",
  "Semifinal",
  "Tercer puesto",
  "Final"
];

const state = {
  supabase: null,
  session: null,
  profile: null,
  matches: [],
  predictions: [],
  profiles: [],
  activeView: "predictions",
  authMode: "login",
  phaseFilter: "Todas",
  message: ""
};

document.addEventListener("DOMContentLoaded", init);

async function init() {
  renderIcons();

  const config = getConfig();
  if (config.error) {
    renderSetup(config.error);
    return;
  }

  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    renderSetup();
    return;
  }

  if (!window.supabase?.createClient) {
    renderSetup("No se pudo cargar Supabase desde el CDN. Revisa tu conexión o despliega el portal en HTTPS.");
    return;
  }

  state.supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);

  const { data } = await state.supabase.auth.getSession();
  state.session = data.session;

  state.supabase.auth.onAuthStateChange(async (_event, session) => {
    state.session = session;
    await bootstrapSession();
  });

  await bootstrapSession();
}

function getConfig() {
  const config = window.POLLA_CONFIG || {};
  const rawSupabaseUrl = String(config.supabaseUrl || "").trim();
  const supabaseAnonKey = String(config.supabaseAnonKey || "").trim();
  const looksPlaceholder =
    rawSupabaseUrl.includes("TU-PROYECTO") ||
    supabaseAnonKey.includes("TU_SUPABASE") ||
    rawSupabaseUrl === "" ||
    supabaseAnonKey === "";

  if (looksPlaceholder) {
    return {
      supabaseUrl: "",
      supabaseAnonKey: ""
    };
  }

  const normalizedUrl = normalizeSupabaseUrl(rawSupabaseUrl);

  return {
    supabaseUrl: normalizedUrl.value,
    supabaseAnonKey,
    error: normalizedUrl.error
  };
}

function normalizeSupabaseUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);

    if (!["http:", "https:"].includes(url.protocol)) {
      return { value: "", error: "La URL de Supabase debe empezar por http:// o https://." };
    }

    if (url.hostname === "supabase.com" || url.hostname.endsWith(".supabase.com")) {
      return {
        value: "",
        error: "Usa el Project URL de Supabase, no la URL del dashboard. Debe verse como https://tu-proyecto.supabase.co."
      };
    }

    return { value: url.origin };
  } catch (_error) {
    return { value: "", error: "La URL de Supabase en config.js no es válida." };
  }
}

async function bootstrapSession() {
  if (!state.session?.user) {
    state.profile = null;
    state.matches = [];
    state.predictions = [];
    state.profiles = [];
    renderAuth();
    return;
  }

  try {
    await ensureProfile();
    await loadData();
    renderApp();
  } catch (error) {
    renderError(error.message || "No se pudo cargar el portal.");
  }
}

async function ensureProfile() {
  const user = state.session.user;
  const { data, error } = await state.supabase
    .from("profiles")
    .select("id, display_name, role, created_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error) throw error;

  if (data) {
    state.profile = data;
    return;
  }

  const displayName =
    user.user_metadata?.display_name ||
    user.email?.split("@")[0] ||
    "Participante";

  const { data: created, error: createError } = await state.supabase
    .from("profiles")
    .upsert({ id: user.id, display_name: displayName }, { onConflict: "id" })
    .select("id, display_name, role, created_at")
    .single();

  if (createError) throw createError;
  state.profile = created;
}

async function loadData() {
  const [matchesResponse, profilesResponse, predictionsResponse] = await Promise.all([
    state.supabase
      .from("matches")
      .select("*")
      .order("kickoff_at", { ascending: true })
      .order("sort_order", { ascending: true }),
    state.supabase
      .from("profiles")
      .select("id, display_name, role, created_at")
      .order("display_name", { ascending: true }),
    state.supabase
      .from("predictions")
      .select("id, match_id, user_id, home_score, away_score, points, created_at, updated_at")
  ]);

  if (matchesResponse.error) throw matchesResponse.error;
  if (profilesResponse.error) throw profilesResponse.error;
  if (predictionsResponse.error) throw predictionsResponse.error;

  state.matches = matchesResponse.data || [];
  state.profiles = profilesResponse.data || [];
  state.predictions = predictionsResponse.data || [];

  if (state.profile) {
    const freshProfile = state.profiles.find((profile) => profile.id === state.profile.id);
    if (freshProfile) state.profile = freshProfile;
  }
}

function renderSetup(message) {
  app.innerHTML = `
    <main class="setup-screen">
      <div class="brand-mark" aria-hidden="true"><i data-lucide="trophy"></i></div>
      <h1>La Polla Mundialera</h1>
      <p>${escapeHtml(message || "Falta conectar Supabase para activar autenticación, base de datos y puntajes automáticos.")}</p>
      <section class="setup-panel">
        <h2>Configuración inicial</h2>
        <p>Crea un proyecto en Supabase, ejecuta el SQL de <code>supabase/schema.sql</code> y copia tus credenciales públicas en <code>config.js</code>.</p>
        <p>Después recarga esta página. La clave anónima de Supabase es pública, pero las reglas de seguridad del SQL protegen los datos.</p>
      </section>
    </main>
  `;
  renderIcons();
}

function renderAuth() {
  const isSignup = state.authMode === "signup";
  app.innerHTML = `
    <main class="auth-screen">
      <div class="brand-mark" aria-hidden="true"><i data-lucide="trophy"></i></div>
      <h1>La Polla Mundialera</h1>
      <p>Entra con tu correo para registrar marcadores, ver los resultados y pelear la tabla familiar.</p>
      <section class="auth-panel">
        <div class="auth-tabs" role="tablist" aria-label="Autenticación">
          <button type="button" class="${!isSignup ? "active" : ""}" data-auth-mode="login">Entrar</button>
          <button type="button" class="${isSignup ? "active" : ""}" data-auth-mode="signup">Crear cuenta</button>
        </div>
        <form class="auth-form" id="auth-form">
          ${
            isSignup
              ? `<div class="field">
                  <label for="display-name">Nombre</label>
                  <input id="display-name" name="display_name" autocomplete="name" required />
                </div>`
              : ""
          }
          <div class="field">
            <label for="email">Correo</label>
            <input id="email" name="email" type="email" autocomplete="email" required />
          </div>
          <div class="field">
            <label for="password">Contraseña</label>
            <input id="password" name="password" type="password" autocomplete="${isSignup ? "new-password" : "current-password"}" minlength="6" required />
          </div>
          <button class="button" type="submit">
            <i data-lucide="${isSignup ? "user-plus" : "log-in"}"></i>
            ${isSignup ? "Crear cuenta" : "Entrar"}
          </button>
          <p class="message" id="auth-message">${escapeHtml(state.message)}</p>
        </form>
      </section>
    </main>
  `;

  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      state.authMode = button.dataset.authMode;
      state.message = "";
      renderAuth();
    });
  });

  document.querySelector("#auth-form").addEventListener("submit", handleAuthSubmit);
  renderIcons();
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type='submit']");
  const message = form.querySelector("#auth-message");
  const formData = new FormData(form);
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");
  const displayName = String(formData.get("display_name") || "").trim();

  submit.disabled = true;
  setInlineMessage(message, "Conectando...", "ok");

  const response =
    state.authMode === "signup"
      ? await state.supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName || email.split("@")[0] } }
        })
      : await state.supabase.auth.signInWithPassword({ email, password });

  submit.disabled = false;

  if (response.error) {
    setInlineMessage(message, response.error.message, "error");
    return;
  }

  if (state.authMode === "signup" && !response.data.session) {
    setInlineMessage(message, "Cuenta creada. Revisa tu correo para confirmar el acceso.", "ok");
    return;
  }

  setInlineMessage(message, "Listo. Cargando tu polla...", "ok");
}

function renderApp() {
  app.innerHTML = `
    ${renderTopbar()}
    <main class="page">
      ${state.message ? `<div class="notice">${escapeHtml(state.message)}</div>` : ""}
      ${renderActiveView()}
    </main>
  `;

  bindAppEvents();
  renderIcons();
}

function renderTopbar() {
  const tabs = [
    { id: "predictions", label: "Predicciones", icon: "calendar-check" },
    { id: "standings", label: "Tabla", icon: "medal" },
    { id: "matches", label: "Partidos", icon: "list-checks" }
  ];

  if (isAdmin()) tabs.push({ id: "admin", label: "Admin", icon: "settings" });

  return `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <div class="brand-icon" aria-hidden="true"><i data-lucide="trophy"></i></div>
          <div>
            <h1 class="brand-title">La Polla Mundialera</h1>
            <p class="brand-subtitle">Predicciones, resultados y tabla familiar</p>
          </div>
        </div>
        <nav class="nav-tabs" aria-label="Secciones">
          ${tabs
            .map(
              (tab) => `
                <button type="button" class="nav-tab ${state.activeView === tab.id ? "active" : ""}" data-view="${tab.id}" title="${escapeAttribute(tab.label)}">
                  <i data-lucide="${tab.icon}"></i><span>${escapeHtml(tab.label)}</span>
                </button>
              `
            )
            .join("")}
        </nav>
        <div class="user-menu">
          <span class="user-name">${escapeHtml(displayName(state.profile))}</span>
          <button class="icon-button" type="button" id="refresh-data" title="Actualizar">
            <i data-lucide="refresh-cw"></i>
          </button>
          <button class="icon-button" type="button" id="logout" title="Salir">
            <i data-lucide="log-out"></i>
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderActiveView() {
  if (state.activeView === "standings") return renderStandingsView();
  if (state.activeView === "matches") return renderMatchesView();
  if (state.activeView === "admin") return isAdmin() ? renderAdminView() : renderPredictionsView();
  return renderPredictionsView();
}

function renderPredictionsView() {
  const userPredictions = currentUserPredictions();
  const totalPoints = sum(userPredictions.map((prediction) => prediction.points));
  const predictedMatchIds = new Set(userPredictions.map((prediction) => prediction.match_id));
  const openMatches = state.matches.filter((match) => !isMatchLocked(match));
  const pendingOpen = openMatches.filter((match) => !predictedMatchIds.has(match.id)).length;
  const filteredMatches = filterMatchesByPhase(state.matches);

  return `
    <section class="hero-band">
      <div>
        <h2>Haz tus marcadores antes de que ruede el balón</h2>
        <p>Los partidos se bloquean al comenzar. Cuando el administrador carga el resultado final, Supabase recalcula los puntos de todos automáticamente.</p>
      </div>
      <div class="hero-score">
        <strong>${totalPoints}</strong>
        <span>puntos tuyos</span>
      </div>
    </section>

    <section class="stats-grid" aria-label="Resumen">
      ${renderStat("Predicciones", userPredictions.length, "clipboard-check")}
      ${renderStat("Pendientes", pendingOpen, "timer")}
      ${renderStat("Partidos abiertos", openMatches.length, "unlock")}
      ${renderStat("Finalizados", state.matches.filter((match) => match.status === "finished").length, "flag")}
    </section>

    <div class="section-head">
      <div>
        <h2>Mis predicciones</h2>
        <p>Guarda cada marcador una sola vez o ajústalo antes del cierre.</p>
      </div>
      ${renderPhaseFilter()}
    </div>

    ${
      filteredMatches.length
        ? `<section class="match-list">${filteredMatches.map(renderPredictionCard).join("")}</section>`
        : renderEmptyState("Todavía no hay partidos", isAdmin() ? "Agrega el fixture desde Admin." : "Pídele al administrador que cargue el fixture.")
    }
  `;
}

function renderStat(label, value, icon) {
  return `
    <article class="stat-card">
      <span><i data-lucide="${icon}"></i> ${escapeHtml(label)}</span>
      <strong>${Number(value) || 0}</strong>
    </article>
  `;
}

function renderPhaseFilter() {
  const phases = getPhases();
  return `
    <div class="toolbar">
      <div class="field">
        <label for="phase-filter">Fase</label>
        <select id="phase-filter">
          ${["Todas", ...phases]
            .map((phase) => `<option value="${escapeAttribute(phase)}" ${state.phaseFilter === phase ? "selected" : ""}>${escapeHtml(phase)}</option>`)
            .join("")}
        </select>
      </div>
    </div>
  `;
}

function renderPredictionCard(match) {
  const prediction = findUserPrediction(match.id);
  const locked = isMatchLocked(match);
  const score = renderScore(match.home_score, match.away_score);
  const note = locked
    ? prediction
      ? `Tu marcador: ${prediction.home_score}-${prediction.away_score}`
      : "Este partido ya cerró."
    : prediction
      ? "Puedes ajustar tu marcador antes del inicio."
      : "Aún no has guardado predicción.";

  return `
    <article class="match-card ${locked ? "locked" : ""}">
      <div class="match-topline">
        <div class="match-meta">
          ${renderStatusBadge(match)}
          <span>${escapeHtml(match.phase)}</span>
          ${match.group_name ? `<span>${escapeHtml(match.group_name)}</span>` : ""}
        </div>
        <time datetime="${escapeAttribute(match.kickoff_at)}">${formatDate(match.kickoff_at)}</time>
      </div>
      <div class="teams">
        ${renderTeam(match.home_team)}
        <div class="scoreline">${score}</div>
        ${renderTeam(match.away_team, true)}
      </div>
      <form class="prediction-form" data-prediction-form data-match-id="${escapeAttribute(match.id)}">
        <div class="field">
          <label for="home-${escapeAttribute(match.id)}">Local</label>
          <input id="home-${escapeAttribute(match.id)}" name="home_score" type="number" inputmode="numeric" min="0" max="30" value="${prediction ? prediction.home_score : ""}" ${locked ? "disabled" : ""} required />
        </div>
        <div class="field">
          <label for="away-${escapeAttribute(match.id)}">Visitante</label>
          <input id="away-${escapeAttribute(match.id)}" name="away_score" type="number" inputmode="numeric" min="0" max="30" value="${prediction ? prediction.away_score : ""}" ${locked ? "disabled" : ""} required />
        </div>
        <button class="button" type="submit" ${locked ? "disabled" : ""}>
          <i data-lucide="save"></i>
          Guardar
        </button>
      </form>
      <p class="prediction-note">
        ${escapeHtml(note)}
        ${match.status === "finished" && prediction ? ` · <span class="points-chip"><i data-lucide="sparkles"></i>${prediction.points} pts</span>` : ""}
      </p>
    </article>
  `;
}

function renderTeam(name, away = false) {
  return `
    <div class="team ${away ? "away" : ""}">
      ${away ? `<span class="team-name">${escapeHtml(name)}</span><span class="team-token">${escapeHtml(initials(name))}</span>` : `<span class="team-token">${escapeHtml(initials(name))}</span><span class="team-name">${escapeHtml(name)}</span>`}
    </div>
  `;
}

function renderStatusBadge(match) {
  const locked = isMatchLocked(match);
  if (match.status === "finished") return `<span class="badge done"><i data-lucide="check"></i>Finalizado</span>`;
  if (match.status === "live") return `<span class="badge live"><i data-lucide="radio"></i>En vivo</span>`;
  if (locked) return `<span class="badge locked"><i data-lucide="lock"></i>Cerrado</span>`;
  return `<span class="badge"><i data-lucide="unlock"></i>Abierto</span>`;
}

function renderStandingsView() {
  const standings = computeStandings();
  return `
    <div class="section-head">
      <div>
        <h2>Tabla de posiciones</h2>
        <p>Ordenada por puntos, marcadores exactos y cantidad de predicciones visibles.</p>
      </div>
      <button class="button-ghost" type="button" id="refresh-standings">
        <i data-lucide="refresh-cw"></i>
        Actualizar
      </button>
    </div>
    <section class="grid-2">
      <div class="rank-list">
        ${
          standings.length
            ? standings.map(renderRankRow).join("")
            : renderEmptyState("Sin participantes", "Cuando alguien cree cuenta aparecerá en esta tabla.")
        }
      </div>
      <aside class="panel">
        <h3>Reglas de puntos</h3>
        <p>El cálculo vive en Supabase para que todos vean el mismo puntaje.</p>
        <p><strong>5 pts</strong> por marcador exacto.</p>
        <p><strong>3 pts</strong> por acertar ganador o empate.</p>
        <p><strong>1 pt</strong> por acertar diferencia de gol si no acertaste el resultado.</p>
      </aside>
    </section>
  `;
}

function renderRankRow(row, index) {
  return `
    <article class="rank-row">
      <div class="rank-number">${index + 1}</div>
      <div class="rank-name">
        <strong>${escapeHtml(row.name)}</strong>
        <span>${row.predictions} predicciones · ${row.exacts} exactos</span>
      </div>
      <div class="rank-points">
        <strong>${row.points}</strong>
        <span>pts</span>
      </div>
    </article>
  `;
}

function renderMatchesView() {
  const matchesByPhase = groupBy(filterMatchesByPhase(state.matches), "phase");
  const phaseNames = Object.keys(matchesByPhase);

  return `
    <div class="section-head">
      <div>
        <h2>Partidos y resultados</h2>
        <p>Fixture visible para todos los participantes autenticados.</p>
      </div>
      ${renderPhaseFilter()}
    </div>
    ${
      phaseNames.length
        ? phaseNames
            .map(
              (phase) => `
                <section>
                  <div class="section-head">
                    <h3>${escapeHtml(phase)}</h3>
                  </div>
                  <div class="match-list">
                    ${matchesByPhase[phase].map(renderReadOnlyMatch).join("")}
                  </div>
                </section>
              `
            )
            .join("")
        : renderEmptyState("No hay partidos cargados", isAdmin() ? "Puedes agregarlos desde Admin." : "El administrador todavía no ha cargado el fixture.")
    }
  `;
}

function renderReadOnlyMatch(match) {
  return `
    <article class="match-card">
      <div class="match-topline">
        <div class="match-meta">
          ${renderStatusBadge(match)}
          ${match.group_name ? `<span>${escapeHtml(match.group_name)}</span>` : ""}
        </div>
        <time datetime="${escapeAttribute(match.kickoff_at)}">${formatDate(match.kickoff_at)}</time>
      </div>
      <div class="teams">
        ${renderTeam(match.home_team)}
        <div class="scoreline">${renderScore(match.home_score, match.away_score)}</div>
        ${renderTeam(match.away_team, true)}
      </div>
    </article>
  `;
}

function renderAdminView() {
  return `
    <div class="section-head">
      <div>
        <h2>Administración</h2>
        <p>Carga el fixture, marca resultados reales y administra roles.</p>
      </div>
    </div>
    <section class="grid-2">
      <div class="form-panel">
        <h3>Nuevo partido</h3>
        <form id="match-form">
          <div class="form-grid">
            <div class="field">
              <label for="phase">Fase</label>
              <input id="phase" name="phase" list="phase-options" value="Fase de grupos" required />
              <datalist id="phase-options">
                ${DEFAULT_PHASES.map((phase) => `<option value="${escapeAttribute(phase)}"></option>`).join("")}
              </datalist>
            </div>
            <div class="field">
              <label for="group-name">Grupo</label>
              <input id="group-name" name="group_name" placeholder="Grupo A" />
            </div>
            <div class="field">
              <label for="home-team">Local</label>
              <input id="home-team" name="home_team" required />
            </div>
            <div class="field">
              <label for="away-team">Visitante</label>
              <input id="away-team" name="away_team" required />
            </div>
            <div class="field">
              <label for="kickoff-at">Fecha y hora</label>
              <input id="kickoff-at" name="kickoff_at" type="datetime-local" required />
            </div>
            <div class="field">
              <label for="sort-order">Orden</label>
              <input id="sort-order" name="sort_order" type="number" min="0" value="0" />
            </div>
          </div>
          <div class="form-actions">
            <button class="button" type="submit"><i data-lucide="plus"></i>Agregar</button>
          </div>
        </form>
      </div>

      <div class="panel">
        <h3>Participantes</h3>
        <div class="admin-list">
          ${state.profiles.map(renderUserAdminRow).join("")}
        </div>
      </div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <h3>Resultados reales</h3>
          <p>Al guardar un partido como finalizado, se recalculan los puntos.</p>
        </div>
      </div>
      <div class="admin-list">
        ${
          state.matches.length
            ? state.matches.map(renderMatchAdminRow).join("")
            : renderEmptyState("Sin fixture", "Agrega el primer partido con el formulario de arriba.")
        }
      </div>
    </section>
  `;
}

function renderMatchAdminRow(match) {
  return `
    <form class="admin-row" data-result-form data-match-id="${escapeAttribute(match.id)}">
      <div class="teams-summary">
        <strong>${escapeHtml(match.home_team)} vs ${escapeHtml(match.away_team)}</strong>
        <span>${escapeHtml(match.phase)} · ${formatDate(match.kickoff_at)}</span>
      </div>
      <div class="field">
        <label>Local</label>
        <input name="home_score" type="number" min="0" max="30" value="${match.home_score ?? ""}" />
      </div>
      <div class="field">
        <label>Visitante</label>
        <input name="away_score" type="number" min="0" max="30" value="${match.away_score ?? ""}" />
      </div>
      <div class="field">
        <label>Estado</label>
        <select name="status">
          ${["scheduled", "live", "finished"]
            .map((status) => `<option value="${status}" ${match.status === status ? "selected" : ""}>${statusLabel(status)}</option>`)
            .join("")}
        </select>
      </div>
      <div class="toolbar">
        <button class="button-ghost" type="submit" title="Guardar resultado"><i data-lucide="save"></i></button>
        <button class="button-danger" type="button" data-delete-match="${escapeAttribute(match.id)}" title="Eliminar partido"><i data-lucide="trash-2"></i></button>
      </div>
    </form>
  `;
}

function renderUserAdminRow(profile) {
  return `
    <form class="admin-row" data-role-form data-user-id="${escapeAttribute(profile.id)}">
      <div class="teams-summary">
        <strong>${escapeHtml(displayName(profile))}</strong>
        <span>${profile.id === state.profile.id ? "Tu cuenta" : "Participante"}</span>
      </div>
      <div class="field">
        <label>Rol</label>
        <select name="role">
          <option value="player" ${profile.role === "player" ? "selected" : ""}>Jugador</option>
          <option value="admin" ${profile.role === "admin" ? "selected" : ""}>Admin</option>
        </select>
      </div>
      <div class="toolbar">
        <button class="button-ghost" type="submit" title="Guardar rol"><i data-lucide="save"></i></button>
      </div>
    </form>
  `;
}

function bindAppEvents() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.activeView = button.dataset.view;
      state.message = "";
      renderApp();
    });
  });

  document.querySelector("#logout")?.addEventListener("click", async () => {
    await state.supabase.auth.signOut();
  });

  document.querySelector("#refresh-data")?.addEventListener("click", refreshData);
  document.querySelector("#refresh-standings")?.addEventListener("click", refreshData);

  document.querySelector("#phase-filter")?.addEventListener("change", (event) => {
    state.phaseFilter = event.target.value;
    renderApp();
  });

  document.querySelectorAll("[data-prediction-form]").forEach((form) => {
    form.addEventListener("submit", handlePredictionSubmit);
  });

  document.querySelector("#match-form")?.addEventListener("submit", handleMatchCreate);

  document.querySelectorAll("[data-result-form]").forEach((form) => {
    form.addEventListener("submit", handleResultSubmit);
  });

  document.querySelectorAll("[data-delete-match]").forEach((button) => {
    button.addEventListener("click", handleDeleteMatch);
  });

  document.querySelectorAll("[data-role-form]").forEach((form) => {
    form.addEventListener("submit", handleRoleSubmit);
  });
}

async function refreshData() {
  await loadData();
  state.message = "Datos actualizados.";
  renderApp();
}

async function handlePredictionSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type='submit']");
  const matchId = form.dataset.matchId;
  const formData = new FormData(form);
  const homeScore = parseScore(formData.get("home_score"));
  const awayScore = parseScore(formData.get("away_score"));

  if (homeScore === null || awayScore === null) {
    state.message = "Escribe marcadores válidos antes de guardar.";
    renderApp();
    return;
  }

  submit.disabled = true;
  const { error } = await state.supabase.from("predictions").upsert(
    {
      match_id: matchId,
      user_id: state.session.user.id,
      home_score: homeScore,
      away_score: awayScore
    },
    { onConflict: "user_id,match_id" }
  );

  if (error) {
    state.message = error.message;
  } else {
    state.message = "Predicción guardada.";
    await loadData();
  }

  renderApp();
}

async function handleMatchCreate(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type='submit']");
  const formData = new FormData(form);
  const kickoffValue = String(formData.get("kickoff_at") || "");
  const kickoffAt = kickoffValue ? new Date(kickoffValue).toISOString() : null;

  submit.disabled = true;
  const { error } = await state.supabase.from("matches").insert({
    phase: String(formData.get("phase") || "").trim(),
    group_name: String(formData.get("group_name") || "").trim() || null,
    home_team: String(formData.get("home_team") || "").trim(),
    away_team: String(formData.get("away_team") || "").trim(),
    kickoff_at: kickoffAt,
    sort_order: Number(formData.get("sort_order") || 0),
    created_by: state.session.user.id
  });

  submit.disabled = false;

  if (error) {
    state.message = error.message;
  } else {
    state.message = "Partido agregado.";
    form.reset();
    await loadData();
  }

  renderApp();
}

async function handleResultSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type='submit']");
  const matchId = form.dataset.matchId;
  const formData = new FormData(form);
  const status = String(formData.get("status") || "scheduled");
  const homeScore = parseScore(formData.get("home_score"), true);
  const awayScore = parseScore(formData.get("away_score"), true);

  if (status === "finished" && (homeScore === null || awayScore === null)) {
    state.message = "Para finalizar un partido necesitas cargar ambos marcadores reales.";
    renderApp();
    return;
  }

  submit.disabled = true;
  const { error } = await state.supabase
    .from("matches")
    .update({
      status,
      home_score: homeScore,
      away_score: awayScore
    })
    .eq("id", matchId);

  submit.disabled = false;

  if (error) {
    state.message = error.message;
  } else {
    state.message = "Resultado guardado y puntos recalculados.";
    await loadData();
  }

  renderApp();
}

async function handleDeleteMatch(event) {
  const matchId = event.currentTarget.dataset.deleteMatch;
  const match = state.matches.find((item) => item.id === matchId);
  const label = match ? `${match.home_team} vs ${match.away_team}` : "este partido";

  if (!confirm(`¿Eliminar ${label}? También se borrarán sus predicciones.`)) return;

  const { error } = await state.supabase.from("matches").delete().eq("id", matchId);

  if (error) {
    state.message = error.message;
  } else {
    state.message = "Partido eliminado.";
    await loadData();
  }

  renderApp();
}

async function handleRoleSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const userId = form.dataset.userId;
  const role = String(new FormData(form).get("role") || "player");
  const { error } = await state.supabase.from("profiles").update({ role }).eq("id", userId);

  if (error) {
    state.message = error.message;
  } else {
    state.message = "Rol actualizado.";
    await loadData();
  }

  renderApp();
}

function currentUserPredictions() {
  return state.predictions.filter((prediction) => prediction.user_id === state.session?.user?.id);
}

function findUserPrediction(matchId) {
  return currentUserPredictions().find((prediction) => prediction.match_id === matchId);
}

function computeStandings() {
  const rows = new Map();
  state.profiles.forEach((profile) => {
    rows.set(profile.id, {
      id: profile.id,
      name: displayName(profile),
      points: 0,
      exacts: 0,
      predictions: 0
    });
  });

  state.predictions.forEach((prediction) => {
    if (!rows.has(prediction.user_id)) {
      rows.set(prediction.user_id, {
        id: prediction.user_id,
        name: "Participante",
        points: 0,
        exacts: 0,
        predictions: 0
      });
    }

    const row = rows.get(prediction.user_id);
    row.points += Number(prediction.points || 0);
    row.exacts += Number(prediction.points || 0) === 5 ? 1 : 0;
    row.predictions += 1;
  });

  return Array.from(rows.values()).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.exacts !== a.exacts) return b.exacts - a.exacts;
    if (b.predictions !== a.predictions) return b.predictions - a.predictions;
    return a.name.localeCompare(b.name, "es");
  });
}

function getPhases() {
  return Array.from(new Set([...DEFAULT_PHASES, ...state.matches.map((match) => match.phase).filter(Boolean)]));
}

function filterMatchesByPhase(matches) {
  if (state.phaseFilter === "Todas") return matches;
  return matches.filter((match) => match.phase === state.phaseFilter);
}

function isAdmin() {
  return state.profile?.role === "admin";
}

function isMatchLocked(match) {
  return match.status !== "scheduled" || new Date(match.kickoff_at).getTime() <= Date.now();
}

function statusLabel(status) {
  return {
    scheduled: "Programado",
    live: "En vivo",
    finished: "Finalizado"
  }[status] || status;
}

function renderScore(home, away) {
  if (home === null || home === undefined || away === null || away === undefined) return "vs";
  return `${home}-${away}`;
}

function parseScore(value, allowEmpty = false) {
  const raw = String(value ?? "").trim();
  if (raw === "" && allowEmpty) return null;
  const score = Number(raw);
  if (!Number.isInteger(score) || score < 0 || score > 30) return null;
  return score;
}

function formatDate(value) {
  if (!value) return "Sin fecha";
  return new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function displayName(profile) {
  return profile?.display_name?.trim() || "Participante";
}

function initials(name) {
  const cleanName = String(name || "?").trim();
  const words = cleanName.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2);
  return `${words[0][0] || ""}${words[1][0] || ""}`;
}

function sum(values) {
  return values.reduce((total, value) => total + Number(value || 0), 0);
}

function groupBy(items, key) {
  return items.reduce((groups, item) => {
    const value = item[key] || "Sin fase";
    groups[value] = groups[value] || [];
    groups[value].push(item);
    return groups;
  }, {});
}

function renderEmptyState(title, copy) {
  return `
    <section class="empty-state">
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(copy)}</p>
    </section>
  `;
}

function setInlineMessage(element, text, type) {
  element.textContent = text;
  element.className = `message ${type || ""}`;
}

function renderError(message) {
  app.innerHTML = `
    <main class="setup-screen">
      <div class="brand-mark" aria-hidden="true"><i data-lucide="circle-alert"></i></div>
      <h1>No se pudo cargar</h1>
      <p>${escapeHtml(message)}</p>
      <button class="button" type="button" id="reload"><i data-lucide="refresh-cw"></i>Reintentar</button>
    </main>
  `;
  document.querySelector("#reload").addEventListener("click", () => window.location.reload());
  renderIcons();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function renderIcons() {
  window.lucide?.createIcons();
}
