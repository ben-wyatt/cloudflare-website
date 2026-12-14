(() => {
  const MAX_ALBUMS = 15;
  const MAX_FAVORITE_TRACKS_PER_ALBUM = 50;

  const elements = {
    loading: document.getElementById("records-loading"),
    intro: document.getElementById("records-intro"),
    closedNote: document.getElementById("records-closed"),
    auth: document.getElementById("records-auth"),
    app: document.getElementById("records-app"),
    authTitle: document.getElementById("auth-title"),
    authMessage: document.getElementById("auth-message"),
    loginForm: document.getElementById("login-form"),
    registerForm: document.getElementById("register-form"),
    changePasswordButton: document.getElementById("change-password-button"),
    cancelPasswordButton: document.getElementById("cancel-password-button"),
    passwordPanel: document.getElementById("password-panel"),
    passwordForm: document.getElementById("password-form"),
    passwordMessage: document.getElementById("password-message"),
    memberName: document.getElementById("member-name"),
    listOwnerName: document.getElementById("list-owner-name"),
    standoutOwnerName: document.getElementById("standout-owner-name"),
    wrappedLink: document.getElementById("records-wrapped-link"),
    gameLink: document.getElementById("record-game-link"),
    unlockCard: document.getElementById("records-unlock"),
    listenLink: document.getElementById("records-listen-link"),
    logoutButton: document.getElementById("logout-button"),
    searchForm: document.getElementById("album-search-form"),
    searchInput: document.getElementById("album-search"),
    searchMessage: document.getElementById("search-message"),
    results: document.getElementById("album-results"),
    albumList: document.getElementById("album-list"),
    standoutList: document.getElementById("standout-list"),
    emptyList: document.getElementById("empty-list"),
    emptyStandouts: document.getElementById("empty-standouts"),
    listCount: document.getElementById("list-count"),
    standoutCount: document.getElementById("standout-count"),
    saveButton: document.getElementById("save-list-button"),
    saveStatus: document.getElementById("save-status"),
    share: document.getElementById("ballot-share"),
    shareState: document.getElementById("ballot-share-state"),
    sharePrivateNote: document.getElementById("ballot-share-private-note"),
    sharePublicNote: document.getElementById("ballot-share-public-note"),
    shareLink: document.getElementById("ballot-share-link"),
    shareUrl: document.getElementById("ballot-share-url"),
    shareCopy: document.getElementById("ballot-share-copy"),
    shareToggle: document.getElementById("ballot-share-toggle"),
    shareStatus: document.getElementById("ballot-share-status"),
  };

  if (!elements.loading) return;

  const state = {
    user: null,
    items: [],
    standouts: [],
    results: [],
    dirty: false,
    searching: false,
    saving: false,
    closed: false,
    season: null,
    sharePath: null,
    previewReady: false,
    previewing: false,
    sharing: false,
    trackLists: new Map(),
  };

  class ApiError extends Error {
    constructor(message, status, code) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }

  async function api(path, options = {}) {
    const request = {
      credentials: "same-origin",
      headers: {},
      ...options,
    };
    if (options.body && typeof options.body !== "string") {
      request.headers = { "content-type": "application/json", ...options.headers };
      request.body = JSON.stringify(options.body);
    }

    const response = await fetch(path, request);
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const error = payload?.error || {};
      throw new ApiError(error.message || "The request could not be completed.", response.status, error.code);
    }
    return payload;
  }

  function setMessage(element, message = "", isError = false) {
    element.textContent = message;
    element.classList.toggle("is-error", isError);
  }

  function setAuthMode(mode) {
    const registering = mode === "register";
    elements.authTitle.textContent = registering ? "Create an account" : "Sign in";
    elements.loginForm.hidden = registering;
    elements.registerForm.hidden = !registering;
    setMessage(elements.authMessage);
    const form = registering ? elements.registerForm : elements.loginForm;
    form.querySelector("input")?.focus();
  }

  function showAuth(message = "", isError = false) {
    state.user = null;
    state.items = [];
    state.standouts = [];
    state.results = [];
    state.sharePath = null;
    state.previewReady = false;
    elements.share.hidden = true;
    setMessage(elements.shareStatus);
    state.trackLists.clear();
    document.body.classList.remove("records-app-active");
    elements.loading.hidden = true;
    elements.intro.hidden = true;
    elements.app.hidden = true;
    elements.auth.hidden = false;
    setAuthMode("login");
    setMessage(elements.authMessage, message, isError);
  }

  function resizeReview(review) {
    review.style.height = "auto";
    review.style.height = `${review.scrollHeight}px`;
  }

  function resizeReviews() {
    document.querySelectorAll(".record-note").forEach(resizeReview);
  }

  // "4 days", "7 hours", "12 minutes": how long until the minigames open, roughly.
  function timeUntil(milliseconds) {
    const days = Math.floor(milliseconds / 86400000);
    if (days >= 1) return `${days} ${days === 1 ? "day" : "days"}`;
    const hours = Math.floor(milliseconds / 3600000);
    if (hours >= 1) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
    const minutes = Math.max(1, Math.ceil(milliseconds / 60000));
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }

  // Before the minigames open, the Play link counts down to them; it leads to the countdown page.
  let gameLinkTimer = 0;
  function renderGameLink(recordClub) {
    window.clearTimeout(gameLinkTimer);
    const opensAt = Date.parse(recordClub.opensAt || "");
    const counting = !recordClub.gamesOpen && Number.isFinite(opensAt);
    elements.gameLink.hidden = !recordClub.gamesOpen && !counting;
    const remaining = counting ? opensAt - Date.now() : 0;
    elements.gameLink.textContent = remaining > 0 ? `Minigames open in ${timeUntil(remaining)}` : "Play";
    if (remaining > 0) gameLinkTimer = window.setTimeout(() => renderGameLink(recordClub), 60000);
  }

  async function showApp(user) {
    state.user = user;
    elements.memberName.textContent = user.username;
    elements.listOwnerName.textContent = user.username;
    elements.standoutOwnerName.textContent = user.username;
    const recordClub = user.recordClub || {};
    renderGameLink(recordClub);
    elements.wrappedLink.hidden = !recordClub.wrappedUnlock?.unlocked;
    if (recordClub.gamesOpen && recordClub.wrappedUnlock) {
      window.RecordClubUnlock?.renderCard(elements.unlockCard, recordClub.wrappedUnlock);
    } else {
      elements.unlockCard.hidden = true;
    }
    elements.listenLink.hidden = !recordClub.gamesOpen;
    document.body.classList.add("records-app-active");
    elements.loading.hidden = true;
    elements.auth.hidden = true;
    elements.app.hidden = false;
    elements.passwordPanel.hidden = true;
    elements.passwordForm.reset();
    setMessage(elements.passwordMessage);
    await loadList();
  }

  function recordImage(record, className = "", type = "album") {
    const link = document.createElement("a");
    link.className = className;
    link.href = record.spotifyUrl;
    link.target = "_blank";
    link.rel = "noopener";
    link.setAttribute("aria-label", `Open ${record.name} by ${record.artistName} in Spotify`);

    if (record.imageUrl) {
      const image = document.createElement("img");
      image.src = record.imageUrl;
      image.alt = type === "track" && record.albumName
        ? `${record.albumName} album cover`
        : `${record.name} album cover`;
      image.loading = "lazy";
      link.append(image);
    } else {
      const placeholder = document.createElement("span");
      placeholder.textContent = "No cover";
      link.append(placeholder);
    }
    return link;
  }

  function resultCopy(record) {
    const wrapper = document.createElement("div");
    wrapper.className = "album-result-copy";
    const title = document.createElement("p");
    title.className = "album-title";
    title.textContent = record.name;
    const meta = document.createElement("p");
    meta.className = "album-meta";
    const type = record.type === "track" ? "Track" : "Album";
    const year = record.releaseDate ? ` · ${record.releaseDate.slice(0, 4)}` : "";
    const album = record.type === "track" && record.albumName ? ` · ${record.albumName}` : "";
    meta.textContent = `${type} · ${record.artistName}${album}${year}`;
    wrapper.append(title, meta);
    return wrapper;
  }

  function isSelected(record) {
    const list = record.type === "track" ? state.standouts : state.items;
    return list.some((item) => item.spotifyId === record.spotifyId);
  }

  function renderResults() {
    const nodes = state.results.map((record) => {
      const item = document.createElement("li");
      item.className = "album-result";
      const addButton = document.createElement("button");
      addButton.type = "button";
      addButton.className = "album-add-button";
      const selected = isSelected(record);
      const albumLimitReached = record.type !== "track" && state.items.length >= MAX_ALBUMS;
      addButton.disabled = selected || albumLimitReached;
      addButton.textContent = selected ? "✓" : "+";
      addButton.setAttribute(
        "aria-label",
        selected ? `${record.name} is already among your picks` : `Add ${record.name} to your picks`,
      );
      addButton.addEventListener("click", () => addRecord(record));
      item.append(recordImage(record, "", record.type), resultCopy(record), addButton);
      return item;
    });
    elements.results.replaceChildren(...nodes);
  }

  function actionButton(label, text, onClick, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `pick-action ${className}`.trim();
    button.textContent = text;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", onClick);
    return button;
  }

  function compareRecords(left, right) {
    return (
      String(left.artistName || "").localeCompare(String(right.artistName || ""), "en", {
        sensitivity: "base",
      })
      || String(left.name || "").localeCompare(String(right.name || ""), "en", { sensitivity: "base" })
      || String(left.spotifyId || "").localeCompare(String(right.spotifyId || ""))
    );
  }

  function getTrackListState(spotifyId) {
    if (!state.trackLists.has(spotifyId)) {
      state.trackLists.set(spotifyId, { status: "idle", tracks: [], error: "", open: false });
    }
    return state.trackLists.get(spotifyId);
  }

  function formatTrackDuration(durationMs) {
    const totalSeconds = Math.max(0, Math.round(Number(durationMs || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    return `${minutes}:${String(totalSeconds % 60).padStart(2, "0")}`;
  }

  function favoriteIds(album) {
    if (!Array.isArray(album.favoriteTrackIds)) album.favoriteTrackIds = [];
    return album.favoriteTrackIds;
  }

  function updateTrackSummary(summary, album) {
    const count = favoriteIds(album).length;
    summary.querySelector(".pick-tracks-count").textContent = count ? ` · ${count}` : "";
    summary.setAttribute(
      "aria-label",
      `Tracklist for ${album.name}.${count ? ` ${count} favorite track${count === 1 ? "" : "s"} selected.` : ""}`,
    );
  }

  function setTrackHeartState(button, track, selected) {
    button.classList.toggle("is-favorite", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.setAttribute(
      "aria-label",
      selected ? `Remove ${track.name} from favorite tracks` : `Add ${track.name} to favorite tracks`,
    );
    button.querySelector("span").textContent = "<3";
  }

  function toggleFavoriteTrack(albumId, track, button, summary) {
    const album = state.items.find((item) => item.spotifyId === albumId);
    if (!album) return;

    const selectedIds = favoriteIds(album);
    const selected = selectedIds.includes(track.spotifyId);
    if (!selected && selectedIds.length >= MAX_FAVORITE_TRACKS_PER_ALBUM) {
      setMessage(
        elements.saveStatus,
        `Choose up to ${MAX_FAVORITE_TRACKS_PER_ALBUM} favorite tracks per album.`,
        true,
      );
      return;
    }
    album.favoriteTrackIds = selected
      ? selectedIds.filter((trackId) => trackId !== track.spotifyId)
      : [...selectedIds, track.spotifyId];
    setTrackHeartState(button, track, !selected);
    updateTrackSummary(summary, album);
    markDirty();
  }

  function renderTrackListBody(album, body, summary) {
    const trackList = getTrackListState(album.spotifyId);
    if (trackList.status === "idle") {
      const message = document.createElement("p");
      message.className = "pick-tracks-message";
      message.textContent = "Open to load this album’s track list.";
      body.replaceChildren(message);
      return;
    }
    if (trackList.status === "loading") {
      const message = document.createElement("p");
      message.className = "pick-tracks-message";
      message.setAttribute("role", "status");
      message.textContent = "Loading tracks from Spotify…";
      body.replaceChildren(message);
      return;
    }
    if (trackList.status === "error") {
      const message = document.createElement("p");
      message.className = "pick-tracks-message is-error";
      message.textContent = trackList.error;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "pick-tracks-retry";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => {
        void loadAlbumTracks(album.spotifyId);
      });
      body.replaceChildren(message, retry);
      return;
    }
    if (!trackList.tracks.length) {
      const message = document.createElement("p");
      message.className = "pick-tracks-message";
      message.textContent = "Spotify did not return any tracks for this album.";
      body.replaceChildren(message);
      return;
    }

    const list = document.createElement("ol");
    list.className = "track-list";
    const selectedIds = new Set(favoriteIds(album));
    for (const track of trackList.tracks) {
      const item = document.createElement("li");
      item.className = "track-row";

      const heart = document.createElement("button");
      heart.type = "button";
      heart.className = "track-heart";
      const heartGlyph = document.createElement("span");
      heartGlyph.setAttribute("aria-hidden", "true");
      heart.append(heartGlyph);
      setTrackHeartState(heart, track, selectedIds.has(track.spotifyId));
      heart.disabled = state.closed;
      heart.addEventListener("click", () => {
        toggleFavoriteTrack(album.spotifyId, track, heart, summary);
      });

      const number = document.createElement("span");
      number.className = "track-number";
      number.textContent = track.discNumber > 1
        ? `${track.discNumber}.${track.trackNumber}`
        : String(track.trackNumber).padStart(2, "0");

      const copy = document.createElement("div");
      copy.className = "track-copy";
      const link = document.createElement("a");
      link.className = "track-link";
      link.href = track.spotifyUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = track.name;
      const meta = document.createElement("span");
      meta.className = "track-meta";
      meta.textContent = `${track.artistName}${track.explicit ? " · explicit" : ""}`;
      copy.append(link, meta);

      const duration = document.createElement("span");
      duration.className = "track-duration";
      duration.textContent = formatTrackDuration(track.durationMs);
      item.append(heart, number, copy, duration);
      list.append(item);
    }

    body.replaceChildren(list);
  }

  async function loadAlbumTracks(albumId) {
    const trackList = getTrackListState(albumId);
    if (trackList.status === "loading" || trackList.status === "ready") return;
    trackList.status = "loading";
    trackList.error = "";

    const album = state.items.find((item) => item.spotifyId === albumId);
    const row = [...elements.albumList.children].find((item) => item.dataset.spotifyId === albumId);
    const body = row?.querySelector(".pick-tracks-body");
    const summary = row?.querySelector(".pick-tracks-summary");
    if (album && body && summary) renderTrackListBody(album, body, summary);

    try {
      const payload = await api(`/api/spotify/tracks?album=${encodeURIComponent(albumId)}`);
      trackList.tracks = Array.isArray(payload.tracks) ? payload.tracks : [];
      trackList.status = "ready";
    } catch (error) {
      trackList.status = "error";
      trackList.error = error.message;
    }

    const currentAlbum = state.items.find((item) => item.spotifyId === albumId);
    const currentRow = [...elements.albumList.children].find((item) => item.dataset.spotifyId === albumId);
    const currentBody = currentRow?.querySelector(".pick-tracks-body");
    const currentSummary = currentRow?.querySelector(".pick-tracks-summary");
    if (currentAlbum && currentBody && currentSummary) {
      renderTrackListBody(currentAlbum, currentBody, currentSummary);
    }
  }

  function trackPicker(album) {
    const trackList = getTrackListState(album.spotifyId);
    const details = document.createElement("details");
    details.className = "pick-tracks";
    details.open = trackList.open;

    const summary = document.createElement("summary");
    summary.className = "pick-tracks-summary";
    const label = document.createElement("span");
    label.textContent = "tracklist";
    const count = document.createElement("span");
    count.className = "pick-tracks-count";
    summary.append(label, count);
    updateTrackSummary(summary, album);

    const body = document.createElement("div");
    body.className = "pick-tracks-body";
    renderTrackListBody(album, body, summary);
    details.append(summary, body);
    details.addEventListener("toggle", () => {
      trackList.open = details.open;
      if (details.open && trackList.status === "idle") {
        void loadAlbumTracks(album.spotifyId);
      }
    });
    return details;
  }

  function renderAlbumList() {
    const nodes = [...state.items].sort(compareRecords).map((album) => {
      const item = document.createElement("li");
      item.className = "pick-item";
      item.dataset.spotifyId = album.spotifyId;

      const copy = document.createElement("div");
      copy.className = "pick-copy";
      const title = document.createElement("p");
      title.className = "album-title";
      title.textContent = album.name;
      const meta = document.createElement("p");
      meta.className = "album-meta";
      meta.textContent = album.artistName;
      const reviewLabel = document.createElement("label");
      reviewLabel.className = "sr-only";
      reviewLabel.htmlFor = `album-review-${album.spotifyId}`;
      reviewLabel.textContent = `Short review for ${album.name}`;
      const review = document.createElement("textarea");
      review.id = `album-review-${album.spotifyId}`;
      review.className = "record-note";
      review.maxLength = 500;
      review.placeholder = "A few words on the album…";
      review.value = album.review || "";
      review.readOnly = state.closed;
      review.addEventListener("input", () => {
        resizeReview(review);
        const storedAlbum = state.items.find((entry) => entry.spotifyId === album.spotifyId);
        if (storedAlbum) storedAlbum.review = review.value;
        markDirty();
      });
      copy.append(title, meta, reviewLabel, review, trackPicker(album));

      const actions = document.createElement("div");
      actions.className = "pick-actions";
      actions.append(
        actionButton(`Remove ${album.name}`, "×", () => removeAlbum(album.spotifyId), "pick-remove"),
      );

      item.append(recordImage(album, "pick-cover"), copy, actions);
      return item;
    });

    elements.albumList.replaceChildren(...nodes);
    resizeReviews();
    elements.emptyList.hidden = state.items.length > 0;
    elements.listCount.textContent = `${state.items.length} / ${MAX_ALBUMS} albums`;
  }

  function renderStandoutList() {
    const nodes = [...state.standouts].sort(compareRecords).map((track) => {
      const item = document.createElement("li");
      item.className = "pick-item standout-item";
      item.dataset.spotifyId = track.spotifyId;

      const copy = document.createElement("div");
      copy.className = "pick-copy";
      const title = document.createElement("p");
      title.className = "album-title";
      title.textContent = track.name;
      const meta = document.createElement("p");
      meta.className = "album-meta";
      const album = track.albumName ? ` · ${track.albumName}` : "";
      meta.textContent = `${track.artistName}${album}${track.explicit ? " · explicit" : ""}`;
      const reviewLabel = document.createElement("label");
      reviewLabel.className = "sr-only";
      reviewLabel.htmlFor = `track-review-${track.spotifyId}`;
      reviewLabel.textContent = `Note for ${track.name}`;
      const review = document.createElement("textarea");
      review.id = `track-review-${track.spotifyId}`;
      review.className = "record-note";
      review.maxLength = 500;
      review.placeholder = "A few words on the track…";
      review.value = track.review || "";
      review.readOnly = state.closed;
      review.addEventListener("input", () => {
        resizeReview(review);
        const storedTrack = state.standouts.find((entry) => entry.spotifyId === track.spotifyId);
        if (storedTrack) storedTrack.review = review.value;
        markDirty();
      });
      copy.append(title, meta, reviewLabel, review);

      const actions = document.createElement("div");
      actions.className = "pick-actions";
      actions.append(
        actionButton(
          `Remove ${track.name}`,
          "×",
          () => removeRecord(track.spotifyId, "track"),
          "pick-remove",
        ),
      );

      item.append(recordImage(track, "pick-cover", "track"), copy, actions);
      return item;
    });

    elements.standoutList.replaceChildren(...nodes);
    resizeReviews();
    elements.emptyStandouts.hidden = state.standouts.length > 0;
    elements.standoutCount.textContent = `${state.standouts.length} track${state.standouts.length === 1 ? "" : "s"}`;
  }

  function renderLists() {
    renderAlbumList();
    renderStandoutList();
    elements.saveButton.disabled = state.saving || !state.dirty;
    renderResults();
  }

  function markDirty() {
    state.dirty = true;
    elements.saveButton.disabled = state.saving;
    setMessage(elements.saveStatus, "Unsaved changes");
  }

  function addRecord(record) {
    if (isSelected(record)) return;
    if (record.type === "track") {
      state.standouts.push({ ...record, review: "" });
    } else {
      if (state.items.length >= MAX_ALBUMS) return;
      state.items.push({ ...record, review: "", favoriteTrackIds: [] });
    }
    markDirty();
    renderLists();
    if (record.type !== "track") void loadAlbumTracks(record.spotifyId);
  }

  function removeAlbum(spotifyId) {
    state.items = state.items.filter((item) => item.spotifyId !== spotifyId);
    markDirty();
    renderLists();
  }

  function removeRecord(spotifyId, type) {
    if (type === "track") {
      state.standouts = state.standouts.filter((item) => item.spotifyId !== spotifyId);
    } else {
      state.items = state.items.filter((item) => item.spotifyId !== spotifyId);
    }
    markDirty();
    renderLists();
  }

  // A finished ballot can be made public: anyone with its link can read it, signed in or not.
  function renderShare() {
    const canShare = state.closed && state.items.length > 0;
    elements.share.hidden = !canShare;
    if (!canShare) return;
    const isPublic = Boolean(state.sharePath);
    elements.shareState.textContent = isPublic ? "public" : "private";
    elements.sharePrivateNote.hidden = isPublic;
    elements.sharePublicNote.hidden = !isPublic;
    elements.shareLink.hidden = !isPublic;
    elements.shareUrl.value = isPublic ? `${location.origin}${state.sharePath}` : "";
    elements.shareToggle.textContent = isPublic ? "Make private" : "Make public";
    elements.shareToggle.disabled = state.sharing;
  }

  // The picture a chat app shows for the link (a 2x2 of covers and a banner) is drawn here and
  // kept by the server. Without it the link still works; its preview shows the first cover.
  async function makePreview() {
    if (state.previewing || state.previewReady || !state.sharePath || !window.BallotPreview) return;
    state.previewing = true;
    try {
      const picture = await window.BallotPreview.render({
        username: state.user?.username || elements.memberName.textContent,
        season: state.season,
        covers: state.items.map((item) => item.imageUrl),
      });
      if (!picture) return;
      const response = await fetch("/api/ballot-image", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "image/jpeg" },
        body: picture,
      });
      state.previewReady = response.ok;
    } catch {
      // Nothing to tell the member: the next visit tries again.
    } finally {
      state.previewing = false;
    }
  }

  async function toggleShare() {
    if (state.sharing) return;
    const makePublic = !state.sharePath;
    state.sharing = true;
    renderShare();
    setMessage(elements.shareStatus, makePublic ? "Making public…" : "Making private…");
    try {
      const result = await api("/api/ballot-share", { method: "PUT", body: { public: makePublic } });
      state.sharePath = result.path || null;
      state.previewReady = Boolean(result.previewReady);
      setMessage(elements.shareStatus);
    } catch (error) {
      setMessage(elements.shareStatus, error.message, true);
    } finally {
      state.sharing = false;
      renderShare();
    }
    void makePreview();
  }

  async function copyShareLink() {
    const url = elements.shareUrl.value;
    try {
      await navigator.clipboard.writeText(url);
      setMessage(elements.shareStatus, "Link copied");
    } catch {
      // No clipboard access (or an older browser): select the link so it can be copied by hand.
      elements.shareUrl.focus();
      elements.shareUrl.select();
      setMessage(elements.shareStatus, "Copy the link above by hand");
    }
  }

  async function loadList() {
    elements.saveButton.disabled = true;
    setMessage(elements.saveStatus, "Loading…");
    try {
      const payload = await api("/api/list");
      state.items = (payload.items || []).map((item) => ({
        ...item,
        favoriteTrackIds: Array.isArray(item.favoriteTrackIds) ? item.favoriteTrackIds : [],
      }));
      state.standouts = (payload.standouts || []).map((track) => ({ ...track, type: "track" }));
      state.dirty = false;
      // After the lock the ballot is read-only: no search, saving or removing.
      state.closed = Boolean(payload.closed);
      document.body.classList.toggle("records-ballot-closed", state.closed);
      elements.intro.hidden = state.closed;
      elements.closedNote.hidden = !state.closed;
      state.sharePath = payload.sharePath || null;
      state.previewReady = Boolean(payload.previewReady);
      state.season = payload.season;
      renderShare();
      void makePreview();
      setMessage(elements.saveStatus, state.items.length || state.standouts.length ? "Draft loaded" : "");
      renderLists();
    } catch (error) {
      elements.intro.hidden = false;
      setMessage(elements.saveStatus, error.message, true);
    }
  }

  async function saveList() {
    if (state.saving) return;
    state.saving = true;
    elements.saveButton.disabled = true;
    setMessage(elements.saveStatus, "Saving…");
    try {
      await api("/api/list", {
        method: "PUT",
        body: {
          items: state.items.map((item) => ({
            spotifyId: item.spotifyId,
            review: item.review || "",
            favoriteTrackIds: favoriteIds(item),
          })),
          standouts: state.standouts.map((track) => ({
            spotifyId: track.spotifyId,
            review: track.review || "",
          })),
        },
      });
      state.dirty = false;
      setMessage(elements.saveStatus, "Draft saved");
    } catch (error) {
      setMessage(elements.saveStatus, error.message, true);
    } finally {
      state.saving = false;
      elements.saveButton.disabled = !state.dirty;
    }
  }

  async function searchRecords() {
    const query = elements.searchInput.value.trim();
    if (!query || state.searching) return;
    state.searching = true;
    state.results = [];
    renderResults();
    setMessage(elements.searchMessage, "Searching Spotify…");
    elements.searchInput.readOnly = true;
    try {
      const payload = await api(`/api/spotify/search?q=${encodeURIComponent(query)}`);
      state.results = payload.results || [];
      setMessage(
        elements.searchMessage,
        state.results.length ? `${state.results.length} result${state.results.length === 1 ? "" : "s"}` : "No albums or tracks found. Try another title or artist.",
      );
      renderResults();
    } catch (error) {
      setMessage(elements.searchMessage, error.message, true);
    } finally {
      state.searching = false;
      elements.searchInput.readOnly = false;
      elements.searchInput.focus();
    }
  }

  function clearSearchResultsWhenEmpty() {
    if (elements.searchInput.value.trim()) return;
    state.results = [];
    renderResults();
    setMessage(elements.searchMessage);
  }

  async function submitAuth(form, path) {
    const button = form.querySelector("button[type='submit']");
    const data = Object.fromEntries(new FormData(form));
    button.disabled = true;
    setMessage(elements.authMessage, path.endsWith("register") ? "Creating your account…" : "Signing in…");
    try {
      const payload = await api(path, { method: "POST", body: data });
      form.reset();
      // The session view also carries the games' release state and Wrapped progress.
      const session = await api("/api/auth/me").catch(() => null);
      await showApp(session?.user || payload.user);
    } catch (error) {
      setMessage(elements.authMessage, error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  elements.loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitAuth(elements.loginForm, "/api/auth/login");
  });
  elements.registerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitAuth(elements.registerForm, "/api/auth/register");
  });
  for (const button of document.querySelectorAll("[data-auth-mode]")) {
    button.addEventListener("click", () => setAuthMode(button.dataset.authMode));
  }
  elements.changePasswordButton.addEventListener("click", () => {
    elements.passwordPanel.hidden = false;
    elements.passwordForm.querySelector("input")?.focus();
  });
  elements.cancelPasswordButton.addEventListener("click", () => {
    elements.passwordPanel.hidden = true;
    elements.passwordForm.reset();
    setMessage(elements.passwordMessage);
  });
  elements.passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = elements.passwordForm.querySelector("button[type='submit']");
    const data = Object.fromEntries(new FormData(elements.passwordForm));
    if (data.newPassword !== data.confirmPassword) {
      setMessage(elements.passwordMessage, "The new passwords do not match.", true);
      return;
    }
    button.disabled = true;
    setMessage(elements.passwordMessage, "Updating password…");
    try {
      await api("/api/auth/password", { method: "POST", body: data });
      elements.passwordForm.reset();
      setMessage(elements.passwordMessage, "Password updated.");
    } catch (error) {
      setMessage(elements.passwordMessage, error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  elements.logoutButton.addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      state.dirty = false;
      showAuth();
    }
  });
  elements.searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    searchRecords();
  });
  elements.searchInput.addEventListener("input", clearSearchResultsWhenEmpty);
  elements.searchInput.addEventListener("search", clearSearchResultsWhenEmpty);
  elements.saveButton.addEventListener("click", saveList);
  elements.shareToggle.addEventListener("click", toggleShare);
  elements.shareCopy.addEventListener("click", copyShareLink);
  elements.shareUrl.addEventListener("focus", () => elements.shareUrl.select());
  window.addEventListener("resize", resizeReviews);
  window.addEventListener("beforeunload", (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });

  api("/api/auth/me")
    .then((payload) => payload.authenticated ? showApp(payload.user) : showAuth())
    .catch((error) => showAuth(error.message, true));
})();
