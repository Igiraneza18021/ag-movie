
export function extractSeasonGuess(value) {
  const text = String(value ?? "").trim();

  const patterns = [
    /(?:^|[^a-z0-9])(?:season|series)[\s._-]*0*(\d+)(?=[^0-9]|$)/i,
    /(?:^|[^a-z0-9])s0*(\d+)(?=[^0-9]|$)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }

  return null;
}

export function extractEpisodeGuess(value) {
  const text = String(value ?? "").trim();

  const patterns = [
    /(?:^|[^a-z0-9])s\d+\s*e0*(\d+)(?:[_-]?([a-z]))?(?=[^a-z0-9]|$)/i,
    /(?:^|[^a-z0-9])episode[\s._-]*0*(\d+)(?:[_-]?([a-z]))?(?=[^a-z0-9]|$)/i,
    /(?:^|[^a-z0-9])ep[\s._-]*0*(\d+)(?:[_-]?([a-z]))?(?=[^a-z0-9]|$)/i,
    /(?:^|[^a-z0-9])e[\s._-]*0*(\d+)(?:[_-]?([a-z]))?(?=[^a-z0-9]|$)/i,
    /(?:^|[^a-z0-9])0*(\d+)[\s._-]*episode(?=[^a-z0-9]|$)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match) {
      return {
        number: Number(match[1]),
        suffix: match[2] ? match[2].toUpperCase() : null,
      };
    }
  }

  return null;
}

function getDownloadEvidence(entry) {
  const results = [];

  for (const link of entry.downloadLinks || []) {
    try {
      const url = new URL(link.url);

      const segments = url.pathname
        .split("/")
        .filter(Boolean)
        .map((segment) => {
          let value = segment;

          try {
            value = decodeURIComponent(value);
            value = decodeURIComponent(value);
          } catch {
            // Keep the successfully decoded value.
          }

          return value;
        });

      // MediaFire URLs commonly place the filename before /file.
      // Search all path segments rather than assuming the last is the filename.
      for (const filename of segments) {
        const episode = extractEpisodeGuess(filename);
        const season = extractSeasonGuess(filename);

        if (episode || season) {
          results.push({ filename, episode, season });
        }
      }
    } catch {
      // Ignore malformed download URLs as evidence.
    }
  }

  return results;
}

function uniqueValues(values) {
  return [...new Set(values)];
}

function episodeKey(episode) {
  return `${episode.number}:${episode.suffix ?? ""}`;
}

export function resolveEpisodeEvidence(entry, page = {}) {
  const labelGuess = extractEpisodeGuess(entry.label);

  const pageGuess =
    extractEpisodeGuess(page.title) ??
    extractEpisodeGuess(page.slug);

  const filenameEvidence = getDownloadEvidence(entry);

  const filenameEpisodes = filenameEvidence
    .filter((item) => item.episode);

  const filenameSeasons = filenameEvidence
    .map((item) => item.season)
    .filter((number) => number !== null);

  const episodeKeys = uniqueValues([
    ...(labelGuess ? [episodeKey(labelGuess)] : []),
    ...filenameEpisodes.map((item) => episodeKey(item.episode)),
  ]);

  const seasons = uniqueValues(filenameSeasons);

  const notes = [];

  const episodeConflict = episodeKeys.length > 1;
  const seasonConflict = seasons.length > 1;

  if (episodeConflict) {
    notes.push(
      `Episode-number conflict: label=${labelGuess ? episodeKey(labelGuess) : "none"}; ` +
      `filenames=${filenameEpisodes.map(
        (item) => `${item.filename}:${episodeKey(item.episode)}`
      ).join(", ")}.`
    );
  }

  if (seasonConflict) {
    notes.push(
      `Season-number conflict in download filenames: ${seasons.join(", ")}.`
    );
  }

  const conflict = episodeConflict || seasonConflict;

  let episode = null;

  if (!episodeConflict) {
    episode =
      labelGuess ??
      filenameEpisodes[0]?.episode ??
      pageGuess;
  }

  return {
    episodeNumber: episode?.number ?? null,
    episodeSuffix: episode?.suffix ?? "",
    seasonNumber: seasons.length === 1 ? seasons[0] : null,
    conflict,
    notes,
  };
}
