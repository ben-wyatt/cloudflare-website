(() => {
  const byId = (id) => document.getElementById(id);
  const elements = {
    loading: byId("listen-loading"),
    gate: byId("listen-gate"),
    gateMessage: byId("listen-gate-message"),
    app: byId("listen-app"),
    memberName: byId("listen-member-name"),
    season: byId("listen-season"),
    progress: byId("listen-progress"),
    meter: byId("listen-meter-fill"),
    spinButton: byId("spin-button"),
    spinMessage: byId("spin-message"),
    record: byId("spin-record"),
    cover: byId("spin-cover"),
    kicker: byId("spin-kicker"),
    name: byId("spin-name"),
    meta: byId("spin-meta"),
    appLink: byId("spin-app"),
    webLink: byId("spin-web"),
    heardButton: byId("spin-heard"),
    pickers: byId("spin-pickers"),
    spinLocked: byId("spin-locked"),
    friendsLocked: byId("friends-locked"),
    heardDetails: byId("heard-details"),
    heardCount: byId("heard-count"),
    heardList: byId("heard-list"),
    admin: byId("playlist-admin"),
    spotifyStatus: byId("spotify-status"),
    connect: byId("spotify-connect"),
    sync: byId("sync-button"),
    reshuffle: byId("reshuffle-button"),
    disconnect: byId("spotify-disconnect"),
    syncMessage: byId("sync-message"),
    playlistsMessage: byId("playlists-message"),
    mixtapes: byId("mixtape-list"),
    friends: byId("friend-list"),
  };
  if (!elements.loading) return;

  let canManage = false;
  let current = null;
  let playlists = null;
  let syncing = false;
  let unlock = { unlocked: true, remaining: 0 };

  const CONNECT_MESSAGES = {
    connected: "Spotify is connected.",
    denied: "Spotify sign-in was cancelled.",
    expired: "That Spotify sign-in took too long. Try again.",
    failed: "Spotify sign-in did not work. Check that this site's callback address is in the Spotify app settings, then try again.",
    setup: "Spotify playlists need the SPOTIFY_TOKEN_KEY secret on the server first.",
  };

  async function api(path, body) {
    const init = { credentials: "same-origin" };
    if (body !== undefined) {
      init.method = "POST";
      init.headers = { "content-type": "application/json" };
      init.body = JSON.stringify(body);
    }
    const response = await fetch(path, init);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error?.message || "Something went wrong.");
      error.code = payload.error?.code;
      throw error;
    }
    return payload;
  }

  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function link(href, text, external = false) {
    const node = element("a", "", text);
    node.href = href;
    if (external) {
      node.target = "_blank";
      node.rel = "noopener";
    }
    return node;
  }

  const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

  function formatDuration(ms) {
    const minutes = Math.round(ms / 60000);
    const hours = Math.floor(minutes / 60);
    if (!hours) return `${minutes} min`;
    return minutes % 60 ? `${hours} hr ${minutes % 60} min` : `${hours} hr`;
  }

  const appUrl = (kind, id) => `spotify:${kind}:${id}`;
  const webUrl = (kind, id) => `https://open.spotify.com/${kind}/${encodeURIComponent(id)}`;

  function renderShelf({ progress, heardAlbums }) {
    if (!progress.total) {
      elements.progress.textContent = "Nobody else has added records yet.";
    } else if (progress.heard === progress.total) {
      elements.progress.textContent = `You've heard all ${plural(progress.total, "record")}.`;
    } else {
      elements.progress.textContent = `You've heard ${progress.heard} of ${plural(progress.total, "record")}.`;
    }
    elements.meter.style.width = progress.total ? `${(100 * progress.heard) / progress.total}%` : "0";
    elements.spinButton.disabled = !progress.total;

    if (!heardAlbums) return;
    elements.heardDetails.hidden = !heardAlbums.length;
    elements.heardCount.textContent = heardAlbums.length;
    elements.heardList.replaceChildren(...heardAlbums.map((album) => {
      const item = element("li");
      const title = element("span");
      const details = [album.artistName, album.pickedBy?.join(", ")].filter(Boolean);
      title.append(link(webUrl("album", album.spotifyId), album.name, true), ...details.map((detail) => ` · ${detail}`));
      const undo = element("button", "listen-text-button", "Unmark");
      undo.type = "button";
      undo.addEventListener("click", () => setHeard(album.spotifyId, false, undo));
      item.append(title, undo);
      return item;
    }));
  }

  function renderSpin(spin) {
    current = spin;
    const { album } = spin;
    elements.record.hidden = false;
    elements.spinButton.textContent = "Spin again";
    elements.kicker.textContent = spin.allHeard ? "a repeat · you've heard them all" : "up next";
    elements.cover.src = album.imageUrl || "";
    elements.cover.alt = album.imageUrl ? `Cover of ${album.name}` : "";
    elements.cover.hidden = !album.imageUrl;
    elements.name.textContent = album.name;
    elements.meta.textContent = [
      album.artistName,
      album.releaseDate ? String(album.releaseDate).slice(0, 4) : "",
      album.totalTracks ? plural(album.totalTracks, "track") : "",
    ].filter(Boolean).join(" · ");
    elements.appLink.href = appUrl("album", album.spotifyId);
    elements.webLink.href = webUrl("album", album.spotifyId);
    renderHeardButton();

    elements.spinLocked.hidden = !spin.locked;
    elements.pickers.replaceChildren(...spin.pickers.map((picker) => {
      const section = element("section", "listen-picker");
      section.append(element("h4", "", `Picked by ${picker.username}`));
      if (picker.review) section.append(element("p", "wrapped-list-note", picker.review));
      if (picker.favorites.length) {
        section.append(element("p", "wrapped-list-meta", `${picker.username} hearted`));
        const list = element("ul", "wrapped-list-tracks");
        for (const favorite of picker.favorites) {
          const item = element("li");
          item.append(link(webUrl("track", favorite.spotifyId), favorite.name, true));
          list.append(item);
        }
        section.append(list);
      }
      return section;
    }));
  }

  function renderHeardButton() {
    if (!current) return;
    elements.heardButton.setAttribute("aria-pressed", String(current.heard));
    elements.heardButton.textContent = current.heard ? "✓ Heard it (undo)" : "Mark as heard";
  }

  async function spin() {
    elements.spinButton.disabled = true;
    elements.spinMessage.textContent = "";
    try {
      const exclude = current ? `?exclude=${encodeURIComponent(current.album.spotifyId)}` : "";
      const payload = await api(`/api/listen/spin${exclude}`);
      renderShelf({ progress: payload.progress });
      if (!payload.spin) {
        elements.spinMessage.textContent = "There's nothing to spin yet.";
        return;
      }
      renderSpin(payload.spin);
      elements.record.scrollIntoView({ block: "nearest" });
    } catch (error) {
      elements.spinMessage.textContent = error.message;
    } finally {
      elements.spinButton.disabled = false;
    }
  }

  async function setHeard(albumId, heard, button) {
    if (button) button.disabled = true;
    try {
      const payload = await api("/api/listen/heard", { albumId, heard });
      if (current?.album.spotifyId === albumId) {
        current.heard = heard;
        renderHeardButton();
      }
      renderShelf(payload);
    } catch (error) {
      elements.spinMessage.textContent = error.message;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function tapeLinks(tape) {
    const links = element("span", "listen-tape-links");
    if (tape.spotifyPlaylistId) {
      links.append(
        link(appUrl("playlist", tape.spotifyPlaylistId), "Open in the app"),
        link(webUrl("playlist", tape.spotifyPlaylistId), "Web ↗", true),
      );
    }
    if (canManage && tape.status === "new") links.append(element("span", "listen-tape-meta", "not on Spotify yet"));
    if (canManage && tape.status === "changed") links.append(element("span", "listen-tape-meta", "changed since the last update"));
    return links;
  }

  function tapeItem(title, tape) {
    const item = element("li");
    const label = element("span");
    label.append(element("strong", "", title), " ");
    label.append(element("span", "listen-tape-meta",
      `${plural(tape.trackCount, "song")} · ${formatDuration(tape.durationMs)}`));
    item.append(label, tapeLinks(tape));
    return item;
  }

  function pendingPlaylists() {
    if (!playlists) return [];
    return [...playlists.mixtapes, ...playlists.friends, ...playlists.retired]
      .filter((tape) => tape.status !== "synced");
  }

  function renderPlaylists() {
    const visible = (tape) => canManage || tape.spotifyPlaylistId;
    const mixtapes = playlists.mixtapes.filter(visible);
    const friends = playlists.friends.filter(visible);
    elements.mixtapes.replaceChildren(...mixtapes.map((tape) => tapeItem(`Vol. ${tape.volume}`, tape)));
    elements.friends.replaceChildren(...friends.map((tape) => tapeItem(`${tape.username}'s tape`, tape)));
    elements.friendsLocked.hidden = !playlists.friendsLocked;
    if (mixtapes.length) elements.playlistsMessage.textContent = "";
    else if (canManage) elements.playlistsMessage.textContent = "No mixtapes yet. They fill up as people pick standout tracks and heart album tracks.";
    else elements.playlistsMessage.textContent = "Your group's playlists aren't on Spotify yet.";

    elements.admin.hidden = !canManage;
    if (!canManage) return;
    const { spotify } = playlists;
    const pending = pendingPlaylists();
    elements.connect.textContent = spotify.connected ? "Reconnect" : "Connect Spotify";
    elements.connect.hidden = !spotify.configured;
    elements.sync.hidden = !spotify.connected;
    elements.reshuffle.hidden = !spotify.connected;
    elements.disconnect.hidden = !spotify.connected;
    elements.sync.disabled = syncing || !pending.length;
    if (!spotify.configured) {
      elements.spotifyStatus.textContent = CONNECT_MESSAGES.setup;
    } else if (!spotify.connected) {
      elements.spotifyStatus.textContent = "Connect the Spotify account that should own these playlists. Nobody else needs to sign in to Spotify.";
    } else {
      const total = playlists.mixtapes.length + playlists.friends.length;
      elements.spotifyStatus.textContent = `Playlists live on ${spotify.displayName}'s Spotify account, as private playlists. `
        + (pending.length ? `${plural(pending.length, "playlist")} of ${total} need an update.` : `All ${total} are up to date.`);
    }
  }

  async function loadPlaylists() {
    playlists = await api("/api/listen/playlists");
    renderPlaylists();
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function syncOne(key) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await api("/api/listen/playlists/sync", { key });
      } catch (error) {
        if (error.code !== "spotify_rate_limited" || attempt >= 3) throw error;
        elements.syncMessage.textContent = "Spotify asked us to slow down. Waiting a few seconds…";
        await wait(8000 * (attempt + 1));
      }
    }
  }

  async function syncAll() {
    const pending = pendingPlaylists();
    if (!pending.length || syncing) return;
    syncing = true;
    renderPlaylists();
    let done = 0;
    try {
      for (const tape of pending) {
        elements.syncMessage.textContent = `Updating ${done + 1} of ${pending.length}: ${tape.name}…`;
        await syncOne(tape.key);
        done += 1;
        await wait(250);
      }
      elements.syncMessage.textContent = `Updated ${plural(done, "playlist")}.`;
    } catch (error) {
      elements.syncMessage.textContent = `${error.message} (${done} of ${pending.length} updated; press the button again to continue.)`;
    } finally {
      syncing = false;
      await loadPlaylists().catch(() => {});
    }
  }

  async function reshuffle() {
    if (!window.confirm("Shuffle every mixtape and friend tape into a new order? Spotify changes when you update the playlists.")) return;
    elements.reshuffle.disabled = true;
    try {
      await api("/api/listen/playlists/reshuffle", {});
      await loadPlaylists();
      elements.syncMessage.textContent = "Reshuffled. Update the playlists on Spotify to hear the new order.";
    } catch (error) {
      elements.syncMessage.textContent = error.message;
    } finally {
      elements.reshuffle.disabled = false;
    }
  }

  async function disconnect() {
    if (!window.confirm("Forget the Spotify sign-in? The playlists stay on Spotify.")) return;
    try {
      await api("/api/listen/spotify/disconnect", {});
      await loadPlaylists();
      elements.syncMessage.textContent = "Spotify is disconnected.";
    } catch (error) {
      elements.syncMessage.textContent = error.message;
    }
  }

  function showGate(message) {
    elements.loading.hidden = true;
    elements.app.hidden = true;
    elements.gate.hidden = false;
    if (message) elements.gateMessage.textContent = message;
  }

  function showConnectOutcome() {
    const url = new URL(location.href);
    const outcome = url.searchParams.get("spotify");
    if (!outcome) return;
    elements.syncMessage.textContent = CONNECT_MESSAGES[outcome] || "";
    url.searchParams.delete("spotify");
    history.replaceState(null, "", url);
  }

  async function start() {
    try {
      const session = await api("/api/auth/me");
      if (!session.authenticated) return showGate();
      if (!session.user.recordClub?.gamesOpen) return showGate("Listen opens with the Record Club minigames.");
      const [shelf] = await Promise.all([api("/api/listen"), loadPlaylistsQuietly()]);
      canManage = shelf.canManage;
      unlock = shelf.unlock || unlock;
      for (const count of document.querySelectorAll(".listen-locked-count")) {
        count.textContent = unlock.remaining
          ? `${plural(unlock.remaining, "more round")} to go.`
          : "";
      }
      elements.memberName.textContent = shelf.user.username;
      elements.season.textContent = shelf.season;
      renderShelf(shelf);
      if (playlists) renderPlaylists();
      elements.spinButton.addEventListener("click", spin);
      elements.cover.addEventListener("error", () => { elements.cover.hidden = true; });
      elements.heardButton.addEventListener("click", () => {
        if (current) setHeard(current.album.spotifyId, !current.heard, elements.heardButton);
      });
      elements.sync.addEventListener("click", syncAll);
      elements.reshuffle.addEventListener("click", reshuffle);
      elements.disconnect.addEventListener("click", disconnect);
      elements.loading.hidden = true;
      elements.app.hidden = false;
      showConnectOutcome();
      if (location.hash === "#playlists") byId("playlists").scrollIntoView();
    } catch (error) {
      showGate(error.message);
    }
  }

  async function loadPlaylistsQuietly() {
    try {
      playlists = await api("/api/listen/playlists");
    } catch (error) {
      elements.playlistsMessage.textContent = error.message;
    }
  }

  void start();
})();
