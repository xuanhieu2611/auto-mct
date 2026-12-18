// Whether these files are a release. The release workflow sets it to true in the files it ships, with
// scripts/stamp-release.mjs. A source checkout, loaded unpacked or run with npm start, is a developer build,
// and its panel shows the developer view.
export const RELEASE = false;
