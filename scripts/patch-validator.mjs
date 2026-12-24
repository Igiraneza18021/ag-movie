
import fs from "node:fs";

const file = "scripts/validate-oshakur-audit.mjs";
const source = fs.readFileSync(file, "utf8");

const start = source.indexOf("function validateTvShow(section) {");
const end = source.indexOf("function createReport(sections, sourceSize) {");

if (start === -1 || end === -1 || end <= start) {
  throw new Error("Could not locate validator function boundaries.");
}

const backup = file + ".before-grouping";
fs.copyFileSync(file, backup);

const oldFunction = source.slice(start, end);

const target = `    if (isUnresolved(season)) {
      stats.unresolvedSeasonNumbers++
      addIssue(
        "Episode has unresolved season",
        \`${"${section.title}"}, episode \${"${episode}"}\`
      )
    }`;

if (!oldFunction.includes('Episode has unresolved season')) {
  throw new Error("Expected warning code not found. No changes made.");
}

const updatedFunction = oldFunction.replace(
  /    if \(isUnresolved\(season\)\) \{[\s\S]*?Episode has unresolved season[\s\S]*?\n    \}/,
  `    if (isUnresolved(season)) {
      stats.unresolvedSeasonNumbers++
    }`
);

if (updatedFunction === oldFunction) {
  throw new Error("Replacement failed. Original file preserved.");
}

fs.writeFileSync(
  file,
  source.slice(0, start) + updatedFunction + source.slice(end),
  "utf8"
);

console.log("Validator patched successfully.");
console.log("Backup:", backup);
