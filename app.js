(function () {
  "use strict";

  const API_URL = "https://api.citybik.es/v2/networks/girocleta";
  const STORAGE_PRESETS = "giromeva.presets.v1";
  const STORAGE_CACHE = "giromeva.stationsCache.v1";
  const MAX_PRESETS = 2;
  const AUTO_REFRESH_MS = 30000; // 30 segons

  let allStations = [];
  let savedPresetIds = loadPresets();
  let draftSelectedIds = [];
  let lastFetchedAt = null;
  let isLoading = false;
  let refreshTimerId = null;

  // DOM Elements
  const editStationsBtn = document.getElementById("editStationsBtn");
  const refreshBtn = document.getElementById("refreshBtn");
  const refreshLabel = document.getElementById("refreshLabel");
  const statusText = document.getElementById("statusText");
  const errorBanner = document.getElementById("errorBanner");
  const errorText = document.getElementById("errorText");

  const stationsView = document.getElementById("stationsView");
  const stationCards = document.getElementById("stationCards");

  const pickerView = document.getElementById("pickerView");
  const stationSearch = document.getElementById("stationSearch");
  const selectedSummary = document.getElementById("selectedSummary");
  const stationList = document.getElementById("stationList");
  const cancelPickerBtn = document.getElementById("cancelPickerBtn");
  const saveStationsBtn = document.getElementById("saveStationsBtn");

  function loadPresets() {
    try {
      const raw = localStorage.getItem(STORAGE_PRESETS);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, MAX_PRESETS) : [];
    } catch {
      return [];
    }
  }

  function savePresets(ids) {
    savedPresetIds = ids.slice(0, MAX_PRESETS);
    try {
      localStorage.setItem(STORAGE_PRESETS, JSON.stringify(savedPresetIds));
    } catch {
      // Ignore storage errors
    }
  }

  function loadCachedStations() {
    try {
      const raw = localStorage.getItem(STORAGE_CACHE);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function cacheStations(stations, fetchedAt) {
    try {
      localStorage.setItem(STORAGE_CACHE, JSON.stringify({ stations, fetchedAt }));
    } catch {
      // Ignore storage errors
    }
  }

  function parseStationMeta(raw) {
    const uid = raw.extra && raw.extra.uid ? String(raw.extra.uid).trim() : "";
    const num = uid ? parseInt(uid, 10) : 999;
    const cleanName = String(raw.name || "")
      .replace(/^\d+\s*-\s*/, "")
      .trim();
    const bikes = Number.isFinite(raw.free_bikes) ? raw.free_bikes : 0;
    const docks = Number.isFinite(raw.empty_slots) ? raw.empty_slots : 0;
    const key = uid || raw.id;

    return {
      key,
      num: Number.isFinite(num) ? num : 999,
      code: uid ? uid.padStart(2, "0") : "—",
      name: cleanName || raw.name,
      bikes,
      docks,
      total: bikes + docks,
      timestamp: raw.timestamp || null,
    };
  }

  function getStatusClass(count) {
    if (count === 0) return "status-empty";
    if (count <= 3) return "status-warn";
    return "status-ok";
  }

  function showError(msg) {
    if (!msg) {
      errorBanner.classList.add("hidden");
      errorText.textContent = "";
      return;
    }
    errorText.textContent = msg;
    errorBanner.classList.remove("hidden");
  }

  function formatUpdatedTime(dateObj) {
    if (!dateObj) return "Encara no actualitzat";
    const hhmmss = dateObj.toLocaleTimeString("ca-ES", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    return `Actualitzat a les ${hhmmss} · cada 30 s`;
  }

  function renderFavorites() {
    stationCards.innerHTML = "";

    const byKey = new Map(allStations.map((s) => [s.key, s]));
    const selected = savedPresetIds.map((id) => byKey.get(id)).filter(Boolean);

    if (selected.length === 0) {
      openPicker(false);
      return;
    }

    for (const s of selected) {
      const pct = s.total > 0 ? Math.round((s.bikes / s.total) * 100) : 0;

      const card = document.createElement("article");
      card.className = "station-card";
      card.innerHTML = `
        <div class="station-card-top">
          <div>
            <span class="station-number">#${s.code}</span>
            <h2 class="station-name"></h2>
          </div>
          <span class="station-total">${s.total} totals</span>
        </div>

        <div class="metrics-grid">
          <div class="metric-tile ${getStatusClass(s.bikes)}">
            <span class="metric-count">${s.bikes}</span>
            <span class="metric-label">${s.bikes === 1 ? "Bici" : "Bicis"}</span>
          </div>
          <div class="metric-tile ${getStatusClass(s.docks)}">
            <span class="metric-count">${s.docks}</span>
            <span class="metric-label">${s.docks === 1 ? "Aparcament" : "Aparcaments"}</span>
          </div>
        </div>

        <div class="capacity-bar" aria-label="${pct}% ple de bicis">
          <div class="capacity-fill" style="width: ${pct}%"></div>
        </div>
      `;
      card.querySelector(".station-name").textContent = s.name;
      stationCards.appendChild(card);
    }

    pickerView.classList.add("hidden");
    stationsView.classList.remove("hidden");
    editStationsBtn.classList.remove("hidden");
  }

  function renderPickerList() {
    const query = stationSearch.value.trim().toLowerCase();
    const filtered = allStations.filter((s) => {
      if (!query) return true;
      return s.name.toLowerCase().includes(query) || s.code.includes(query);
    });

    selectedSummary.textContent = `${draftSelectedIds.length} de ${MAX_PRESETS} seleccionades`;
    saveStationsBtn.disabled = draftSelectedIds.length !== MAX_PRESETS;

    stationList.innerHTML = "";
    for (const s of filtered) {
      const isSelected = draftSelectedIds.includes(s.key);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `station-option${isSelected ? " selected" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(isSelected));
      btn.innerHTML = `
        <div class="option-main">
          <span class="option-name"></span>
          <span class="option-meta">${s.bikes} ${s.bikes === 1 ? "bici" : "bicis"} · ${s.docks} ${s.docks === 1 ? "aparcament" : "aparcaments"}</span>
        </div>
        <span class="option-check" aria-hidden="true">${isSelected ? "✓" : ""}</span>
      `;
      btn.querySelector(".option-name").textContent = `${s.code} · ${s.name}`;

      btn.addEventListener("click", () => {
        if (isSelected) {
          draftSelectedIds = draftSelectedIds.filter((id) => id !== s.key);
        } else if (draftSelectedIds.length < MAX_PRESETS) {
          draftSelectedIds = [...draftSelectedIds, s.key];
        } else {
          draftSelectedIds = [draftSelectedIds[1], s.key];
        }
        renderPickerList();
      });

      stationList.appendChild(btn);
    }
  }

  function openPicker(allowCancel) {
    draftSelectedIds = [...savedPresetIds];
    stationSearch.value = "";
    cancelPickerBtn.classList.toggle("hidden", !allowCancel);
    editStationsBtn.classList.add("hidden");
    stationsView.classList.add("hidden");
    pickerView.classList.remove("hidden");
    renderPickerList();
  }

  function stopAutoRefresh() {
    if (refreshTimerId !== null) {
      clearInterval(refreshTimerId);
      refreshTimerId = null;
    }
  }

  function startAutoRefresh() {
    stopAutoRefresh();
    if (document.visibilityState !== "visible") return;
    refreshTimerId = setInterval(fetchLiveStations, AUTO_REFRESH_MS);
  }

  async function fetchLiveStations() {
    if (isLoading) return;
    isLoading = true;
    refreshBtn.classList.add("loading");
    refreshLabel.textContent = "Actualitzant";
    showError("");

    try {
      const resp = await fetch(API_URL, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const rawStations = data && data.network && Array.isArray(data.network.stations)
        ? data.network.stations
        : [];
      if (!rawStations.length) throw new Error("Sense estacions");

      allStations = rawStations.map(parseStationMeta).sort((a, b) => a.num - b.num);
      lastFetchedAt = new Date();
      cacheStations(allStations, lastFetchedAt.toISOString());
      statusText.textContent = formatUpdatedTime(lastFetchedAt);

      if (!pickerView.classList.contains("hidden")) {
        renderPickerList();
      } else if (savedPresetIds.length === MAX_PRESETS) {
        renderFavorites();
      } else {
        openPicker(false);
      }
    } catch {
      if (allStations.length > 0) {
        showError("No s'ha pogut connectar — es mostren les últimes dades guardades.");
      } else {
        showError("No s'han pogut carregar les estacions. Comprova la connexió i prem Actualitza.");
      }
      statusText.textContent = lastFetchedAt
        ? `${formatUpdatedTime(lastFetchedAt)} (sense connexió)`
        : "Sense connexió";
    } finally {
      isLoading = false;
      refreshBtn.classList.remove("loading");
      refreshLabel.textContent = "Actualitza";
    }
  }

  async function registerServiceWorker() {
    if (
      "serviceWorker" in navigator &&
      (window.location.protocol === "https:" || window.location.hostname === "localhost")
    ) {
      try {
        await navigator.serviceWorker.register("./sw.js");
      } catch {
        // Ignore registration errors
      }
    }
  }

  function bindEvents() {
    refreshBtn.addEventListener("click", () => {
      fetchLiveStations();
      startAutoRefresh(); // Reinicia el compte de 30 s després d'una actualització manual
    });
    editStationsBtn.addEventListener("click", () => openPicker(savedPresetIds.length === MAX_PRESETS));
    cancelPickerBtn.addEventListener("click", () => renderFavorites());
    stationSearch.addEventListener("input", renderPickerList);

    saveStationsBtn.addEventListener("click", () => {
      if (draftSelectedIds.length !== MAX_PRESETS) return;
      savePresets(draftSelectedIds);
      renderFavorites();
    });

    // Quan tornis a obrir l'app, actualitza a l'instant i reprèn el refresc cada 30 s
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        fetchLiveStations();
        startAutoRefresh();
      } else {
        stopAutoRefresh();
      }
    });
  }

  function init() {
    bindEvents();
    registerServiceWorker();

    const cached = loadCachedStations();
    if (cached && Array.isArray(cached.stations) && cached.stations.length > 0) {
      allStations = cached.stations;
      lastFetchedAt = cached.fetchedAt ? new Date(cached.fetchedAt) : null;
      if (savedPresetIds.length === MAX_PRESETS) {
        statusText.textContent = "Actualitzant…";
        renderFavorites();
      } else {
        openPicker(false);
      }
    }

    fetchLiveStations();
    startAutoRefresh();
  }

  init();
})();
