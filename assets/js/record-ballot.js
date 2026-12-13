// A member's public ballot, at /records/ballot/<token>. No sign-in: the link is the key.
(() => {
  const { element, plural, wordCount, albumEntry, trackEntry } = window.RecordListEntries;
  const byId = (id) => document.getElementById(id);
  const loading = byId("ballot-loading");
  if (!loading) return;

  function showMissing(message) {
    loading.hidden = true;
    byId("ballot").hidden = true;
    byId("ballot-missing").hidden = false;
    if (message) byId("ballot-missing-message").textContent = message;
  }

  function render(ballot) {
    const person = { userId: "ballot", favorites: ballot.favorites };
    const name = `${ballot.username}’s ballot`;
    document.title = `${name} · Record Club`;
    byId("ballot-season").textContent = ballot.season;
    byId("ballot-name").textContent = name;

    const words = [...ballot.albums, ...ballot.standouts]
      .reduce((total, row) => total + wordCount(row.review), 0);
    const parts = [plural(ballot.albums.length, "record")];
    if (ballot.standouts.length) parts.push(plural(ballot.standouts.length, "standout track"));
    if (words) parts.push(`${plural(words, "word")} of notes`);
    byId("ballot-summary").textContent = `${parts.length > 1
      ? `${parts.slice(0, -1).join(", ")}${parts.length > 2 ? "," : ""} and ${parts.at(-1)}`
      : parts[0]}.`;

    const body = byId("ballot-body");
    body.append(element("h2", "wrapped-list-subheading", "Albums"),
      ...ballot.albums.map((row) => albumEntry(person, row, "h3")));
    if (ballot.standouts.length) {
      body.append(element("h2", "wrapped-list-subheading", "Standout tracks"),
        ...ballot.standouts.map((row) => trackEntry(person, row, "h3")));
    }

    loading.hidden = true;
    byId("ballot").hidden = false;
    // A link to one record (#album-note-ballot-<id>) scrolls to it.
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }

  async function start() {
    const token = location.pathname.match(/\/records\/ballot\/([A-Za-z0-9_-]{22})\/?$/)?.[1];
    if (!token) return showMissing();
    try {
      const response = await fetch(`/api/public-ballot?token=${encodeURIComponent(token)}`);
      if (response.status === 404) return showMissing();
      if (!response.ok) throw new Error("The ballot could not be opened. Try again in a moment.");
      render(await response.json());
    } catch (error) {
      showMissing(error.message);
    }
  }

  void start();
})();
