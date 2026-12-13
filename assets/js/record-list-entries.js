// The album and track entries of a member's list, shared by the lists page (record-lists.js)
// and the public ballot page (record-ballot.js).
(() => {
  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const plural = (count, singular, pluralForm = `${singular}s`) =>
    `${count.toLocaleString()} ${count === 1 ? singular : pluralForm}`;

  const wordCount = (value) =>
    (String(value || "").match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;

  function spotifyLink(kind, id, label) {
    const link = element("a", "", label);
    link.href = `https://open.spotify.com/${kind}/${encodeURIComponent(id)}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function coverImage(imageUrl) {
    if (!imageUrl) return element("span", "wrapped-record-placeholder", "no cover");
    const image = element("img");
    image.src = imageUrl;
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    return image;
  }

  function entryWithCover(article, kind, row) {
    article.classList.add("has-cover");
    const art = element("a", "wrapped-list-cover");
    art.href = `https://open.spotify.com/${kind}/${encodeURIComponent(row.spotifyId)}`;
    art.target = "_blank";
    art.rel = "noopener noreferrer";
    art.tabIndex = -1;
    art.setAttribute("aria-hidden", "true");
    art.append(coverImage(row.imageUrl));
    const copy = element("div", "wrapped-list-entry-copy");
    article.append(art, copy);
    return copy;
  }

  // person: { userId, favorites }. userId only keeps the entry's anchor (#album-note-…) unique.
  function albumEntry(person, row, headingTag) {
    const article = element("article", "wrapped-list-entry");
    article.id = `album-note-${person.userId}-${row.spotifyId}`;
    const copy = entryWithCover(article, "album", row);
    const title = element(headingTag);
    title.append(spotifyLink("album", row.spotifyId, row.name));
    copy.append(title, element("p", "wrapped-list-meta", row.artistName
      + (row.releaseDate ? ` · ${String(row.releaseDate).slice(0, 4)}` : "")));
    if (row.review?.trim()) copy.append(element("p", "wrapped-list-note", row.review.trim()));
    const favorites = person.favorites.filter((favorite) => favorite.albumSpotifyId === row.spotifyId);
    if (favorites.length) {
      const list = element("ul", "wrapped-list-tracks");
      for (const favorite of favorites) {
        const item = element("li");
        item.append(spotifyLink("track", favorite.spotifyId, favorite.name || "Saved favorite track"));
        list.append(item);
      }
      copy.append(element("p", "wrapped-list-meta",
        favorites.length === 1 ? "Favorite track" : "Favorite tracks"), list);
    }
    return article;
  }

  function trackEntry(person, row, headingTag) {
    const article = element("article", "wrapped-list-entry");
    article.id = `track-note-${person.userId}-${row.spotifyId}`;
    const copy = entryWithCover(article, "track", row);
    const title = element(headingTag);
    title.append(spotifyLink("track", row.spotifyId, row.name));
    copy.append(title, element("p", "wrapped-list-meta",
      `${row.artistName}${row.albumName ? ` · ${row.albumName}` : ""}`));
    if (row.review?.trim()) copy.append(element("p", "wrapped-list-note", row.review.trim()));
    return article;
  }

  window.RecordListEntries = {
    element, plural, wordCount, spotifyLink, coverImage, albumEntry, trackEntry,
  };
})();
