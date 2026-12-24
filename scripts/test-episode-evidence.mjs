
import assert from "node:assert/strict";
import {
  extractSeasonGuess,
  extractEpisodeGuess,
  resolveEpisodeEvidence,
} from "./episode-evidence.mjs";

const tests = [
  {
    name: "Matching label and filename",
    entry: {
      label: "Episode 2",
      downloadLinks: [
        { url: "https://mediafire.com/file/test/SHOW_EP2.mp4/file" },
      ],
    },
    expected: { episode: 2, season: null, conflict: false },
  },
  {
    name: "Conflicting label and filename",
    entry: {
      label: "Episode 2",
      downloadLinks: [
        { url: "https://mediafire.com/file/test/SHOW_EP3.mp4/file" },
      ],
    },
    expected: { episode: null, season: null, conflict: true },
  },
  {
    name: "Explicit season and episode in filename",
    entry: {
      label: "Episode 2",
      downloadLinks: [
        { url: "https://mediafire.com/file/test/SHOW_S01_EP2.mp4/file" },
      ],
    },
    expected: { episode: 2, season: 1, conflict: false },
  },
  {
    name: "Episode filename without season",
    entry: {
      label: "Episode 4",
      downloadLinks: [
        { url: "https://mediafire.com/file/test/SHOW_EP4.mp4/file" },
      ],
    },
    expected: { episode: 4, season: null, conflict: false },
  },
  {
    name: "Conflicting download filenames",
    entry: {
      label: "Episode 5",
      downloadLinks: [
        { url: "https://mediafire.com/file/test/SHOW_EP5.mp4/file" },
        { url: "https://mediafire.com/file/test/SHOW_EP6.mp4/file" },
      ],
    },
    expected: { episode: null, season: null, conflict: true },
  },
  {
    name: "Filename season conflicts",
    entry: {
      label: "Episode 2",
      downloadLinks: [
        { url: "https://mediafire.com/file/test/SHOW_S01_EP2.mp4/file" },
        { url: "https://mediafire.com/file/test/SHOW_S02_EP2.mp4/file" },
      ],
    },
    expected: { episode: 2, season: null, conflict: true },
  },
];

let failures = 0;

for (const test of tests) {
  const result = resolveEpisodeEvidence(test.entry);

  const actual = {
    episode: result.episodeNumber,
    season: result.seasonNumber,
    conflict: result.conflict,
  };

  try {
    assert.deepEqual(actual, test.expected);
    console.log(`PASS: ${test.name}`);
  } catch {
    failures++;
    console.log(`FAIL: ${test.name}`);
    console.log("Expected:", test.expected);
    console.log("Actual:", actual);
  }
}

assert.equal(extractSeasonGuess("SHOW_S03_EP4.mp4"), 3);
assert.equal(extractSeasonGuess("SHOW_EP4.mp4"), null);
assert.equal(extractEpisodeGuess("SHOW_EP4.mp4")?.number, 4);

console.log(`\n${tests.length + 3 - failures}/${tests.length + 3} checks passed.`);

if (failures > 0) process.exitCode = 1;
