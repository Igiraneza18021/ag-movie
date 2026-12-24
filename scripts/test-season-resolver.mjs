
import assert from "node:assert/strict";

// Independent copy of the resolver's matching logic.
// This test does not access TMDB, the sitemap, or your database.

function normalizeEpisodeTitle(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/&amp;/g, "&")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function getSourceEpisodeTitles(pages) {
  const titles = new Set();

  for (const page of pages) {
    for (const entry of page.entries || []) {
      const title = String(entry.label ?? "")
        .replace(
          /^(?:episode|ep\.?)\s*0*\d+[a-z]?\s*[:.)-]?\s*/i,
          ""
        )
        .trim();

      if (
        title.length >= 4 &&
        !/^(episode|ep|part|season)\s*\d*$/i.test(title)
      ) {
        titles.add(normalizeEpisodeTitle(title));
      }
    }
  }

  return titles;
}

function resolveSeasonFromEpisodeTitles(pages, seasonDetailsMap) {
  const sourceTitles = getSourceEpisodeTitles(pages);

  if (sourceTitles.size === 0) {
    return { seasonNumber: null };
  }

  const scores = [];

  for (const [seasonNumber, seasonDetails] of seasonDetailsMap) {
    const tmdbTitles = new Set(
      (seasonDetails?.episodes || [])
        .map((episode) => normalizeEpisodeTitle(episode.name))
        .filter(Boolean)
    );

    const matches = [...sourceTitles].filter((title) =>
      tmdbTitles.has(title)
    );

    scores.push({ seasonNumber, matches: matches.length });
  }

  scores.sort((a, b) => b.matches - a.matches);

  if (!scores.length || scores[0].matches === 0) {
    return { seasonNumber: null };
  }

  if (
    scores[1] &&
    scores[1].matches === scores[0].matches
  ) {
    return { seasonNumber: null };
  }

  return { seasonNumber: scores[0].seasonNumber };
}

const seasons = new Map([
  [1, {
    episodes: [
      { name: "The Beginning" },
      { name: "The Lost City" },
    ],
  }],
  [2, {
    episodes: [
      { name: "The Final Journey" },
      { name: "A New World" },
    ],
  }],
]);

function page(...labels) {
  return [{
    entries: labels.map((label) => ({ label })),
  }];
}

const tests = [
  {
    name: "Season 1 title match",
    pages: page("Episode 1: The Beginning"),
    metadata: seasons,
    expected: 1,
  },
  {
    name: "Season 2 title match",
    pages: page("Episode 1: The Final Journey"),
    metadata: seasons,
    expected: 2,
  },
  {
    name: "Generic episode labels",
    pages: page("Episode 1", "Episode 2"),
    metadata: seasons,
    expected: null,
  },
  {
    name: "No matching titles",
    pages: page("Episode 1: Unknown Story"),
    metadata: seasons,
    expected: null,
  },
  {
    name: "Missing metadata",
    pages: page("Episode 1: The Beginning"),
    metadata: new Map(),
    expected: null,
  },
  {
    name: "Equal matches are ambiguous",
    pages: page("Episode 1: Shared Story"),
    metadata: new Map([
      [1, { episodes: [{ name: "Shared Story" }] }],
      [2, { episodes: [{ name: "Shared Story" }] }],
    ]),
    expected: null,
  },
];

let failures = 0;

for (const test of tests) {
  const result = resolveSeasonFromEpisodeTitles(
    test.pages,
    test.metadata
  );

  const passed = result.seasonNumber === test.expected;

  console.log(
    `${passed ? "PASS" : "FAIL"}: ${test.name}` +
    ` | expected=${test.expected}` +
    ` | actual=${result.seasonNumber}`
  );

  if (!passed) failures++;
}

console.log(`\n${tests.length - failures}/${tests.length} tests passed.`);

if (failures > 0) {
  process.exitCode = 1;
}
