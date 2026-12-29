// Runs before everything else, also on a Node that is too old for the rest. So it is written for an old one.
var needed = 24, own = process.versions.node;
if (parseInt(own, 10) < needed) {
  console.error('\nAgent Control Centre needs Node ' + needed + ' or newer, and this is Node ' + own + '. Install a newer one from https://nodejs.org, run "npm install" and try again.\n');
  process.exit(1);
}
