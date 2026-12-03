// The owner's live activity page: who is playing Record Club today. Refreshes while open.
(() => {
  const byId = (id) => document.getElementById(id);
  const elements = {
    loading: byId("activity-loading"),
    error: byId("activity-error"),
    app: byId("activity-app"),
    memberName: byId("activity-member-name"),
    updated: byId("activity-updated"),
    totals: byId("activity-totals"),
    people: byId("activity-people")?.querySelector("tbody"),
    feed: byId("activity-feed"),
    feedEmpty: byId("activity-feed-empty"),
    visitsFrom: byId("activity-visits-from"),
  };
  if (!elements.loading) return;

  const REFRESH_MS = 15_000;
  const NOW_MS = 5 * 60 * 1000;
  const GAMES = { "who-picked-it": "Return to Sender", "match-the-record": "Staff Picks", "flip-side": "Flip Side" };
  // Pages that are not games: what a visit to each one is called.
  const PAGES = {
    "liner-notes": { name: "Liner Notes", visit: "opened Liner Notes" },
    lists: { name: "the lists", visit: "read the lists" },
    crates: { name: "Crates", unit: "puzzle" },
    mixtapes: { name: "Mixtapes", unit: "round" },
    listen: { name: "Listen", visit: "opened Listen" },
  };
  let data = null;
  let timer = null;

  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const plural = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;
  const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const fullTime = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const isNow = (iso) => Boolean(iso) && Date.now() - Date.parse(iso) < NOW_MS;

  function ago(iso) {
    if (!iso) return "—";
    const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
    if (minutes < 5) return "now";
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
    return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
  }

  function startOfToday() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today.toISOString();
  }

  function total(label, value) {
    const row = element("div", "wrapped-total");
    row.append(element("dt", "", label), element("dd", "", value));
    return row;
  }

  function renderTotals() {
    const { totals } = data;
    elements.totals.replaceChildren(
      total("Played today", `${totals.playedToday} of ${totals.people}`),
      total("Rounds today", totals.roundsToday.toLocaleString()),
      total("Liner Notes", `${totals.unlocked} unlocked · ${totals.seenLinerNotes} seen`),
      total("On now", totals.activeNow.toLocaleString()),
    );
  }

  function valueCell(value, title = "") {
    const cell = element("td");
    cell.append(element("span", "wrapped-cast-value", value));
    if (title) cell.title = title;
    return cell;
  }

  function unlockCell(person) {
    const cell = element("td");
    const seen = person.pages["liner-notes"];
    if (seen) {
      cell.append(element("span", "wrapped-cast-value", "seen"));
      cell.title = `Opened ${plural(seen.visits, "time")}, last ${fullTime(seen.last)}`;
    } else if (person.unlocked) {
      cell.append(element("span", "wrapped-cast-value", "unlocked"));
    } else if (person.noGames) {
      cell.append(element("span", "wrapped-cast-value activity-muted", "no picks"));
    } else {
      cell.append(element("span", "wrapped-cast-value", `${person.rounds} / ${data.unlockRounds}`));
      const meter = element("span", "wrapped-meter");
      meter.style.setProperty("--fill", String(Math.min(1, person.rounds / data.unlockRounds)));
      cell.append(meter);
    }
    return cell;
  }

  function personRow(person) {
    const row = element("tr");
    if (person.username === "ben") row.classList.add("is-viewer");
    const name = element("th");
    name.scope = "row";
    const link = element("a", "", person.username);
    link.href = `/records/lists/?member=${encodeURIComponent(person.username)}`;
    name.append(link);
    const split = [
      ...Object.entries(person.games).filter(([, count]) => count > 0).map(([game, count]) => `${GAMES[game] || game} ${count}`),
      ...["crates", "mixtapes"].filter((page) => person.pages[page])
        .map((page) => `${PAGES[page].name} ${plural(person.pages[page].visits, PAGES[page].unit)}`),
    ].join(", ");
    const seen = valueCell(ago(person.lastActive), person.lastActive ? fullTime(person.lastActive) : "");
    if (isNow(person.lastActive)) seen.firstChild.classList.add("activity-now");
    row.append(name, valueCell(person.today.toLocaleString()), valueCell(person.rounds.toLocaleString(), split), unlockCell(person), seen);
    return row;
  }

  function renderPeople() {
    // People stay in the server's order (most played today first), under their group's name.
    const groups = new Map();
    for (const person of data.people) {
      if (!groups.has(person.group)) groups.set(person.group, []);
      groups.get(person.group).push(person);
    }
    const rows = [];
    for (const [group, people] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      if (groups.size > 1) {
        const heading = element("tr", "activity-group");
        const cell = element("th", "", group);
        cell.colSpan = 5;
        cell.scope = "colgroup";
        heading.append(cell);
        rows.push(heading);
      }
      rows.push(...people.map(personRow));
    }
    elements.people.replaceChildren(...rows);
  }

  function feedText(item) {
    if (item.kind === "sign-in") return `${item.username} signed in`;
    if (item.kind === "feedback") return `${item.username} sent feedback: “${String(item.detail || "").slice(0, 160)}”`;
    if (item.kind === "visit") {
      const page = PAGES[item.page] || { name: item.page, unit: "visit" };
      return page.visit ? `${item.username} ${page.visit}` : `${item.username} · ${page.name} · ${plural(item.visits, page.unit)}`;
    }
    const game = GAMES[item.game] || item.game;
    return item.finished ? `${item.username} · ${game} · ${plural(item.finished, "round")}` : `${item.username} started ${game}`;
  }

  function renderFeed() {
    const rows = data.feed.map((item) => {
      const row = element("div", "wrapped-total");
      const from = clock(item.from);
      const to = clock(item.to);
      const when = element("dt", "", from === to ? to : `${from}–${to}`);
      when.title = fullTime(item.to);
      const what = element("dd", "", feedText(item));
      if ((item.kind === "play" || item.kind === "visit") && isNow(item.to)) what.append(" ", element("span", "activity-now", "now"));
      row.append(when, what);
      return row;
    });
    elements.feed.replaceChildren(...rows);
    elements.feed.hidden = !rows.length;
    elements.feedEmpty.hidden = Boolean(rows.length);
  }

  function render() {
    renderTotals();
    renderPeople();
    renderFeed();
    elements.updated.textContent = `Updated ${new Date(data.generatedAt).toLocaleTimeString()}`;
    elements.visitsFrom.textContent = `Visits to Liner Notes, the lists, Crates and Mixtapes are recorded from ${fullTime(data.visitsFrom)}.`;
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      const response = await fetch(`/api/activity?since=${encodeURIComponent(startOfToday())}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 404) {
        elements.loading.hidden = true;
        elements.app.hidden = true;
        elements.error.hidden = false;
        elements.error.textContent = "Not found.";
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      data = await response.json();
      render();
      elements.loading.hidden = true;
      elements.app.hidden = false;
    } catch {
      if (data) elements.updated.textContent = `Could not refresh at ${new Date().toLocaleTimeString()}; trying again.`;
      else {
        elements.loading.hidden = true;
        elements.error.hidden = false;
        elements.error.textContent = "The room could not be checked. Trying again…";
      }
    }
    if (document.visibilityState === "visible") timer = setTimeout(refresh, REFRESH_MS);
  }

  elements.memberName.textContent = "ben";
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
    else clearTimeout(timer);
  });
  refresh();
})();
