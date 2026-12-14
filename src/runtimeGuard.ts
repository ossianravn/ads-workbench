// Imported first by both entry points (MCP server and CLI) so an unsupported Node.js fails with a
// readable message instead of a module-resolution crash. Keep this file free of imports: anything
// it pulled in would be evaluated before the check runs.
const REQUIRED_NODE_MAJOR = 24;

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (!(nodeMajor >= REQUIRED_NODE_MAJOR)) {
  process.stderr.write(
    `Ads Workbench needs Node.js ${REQUIRED_NODE_MAJOR} or newer, but was started with ${process.version} (${process.execPath}).\n` +
      `The host runs whichever "node" comes first on its PATH. Make Node ${REQUIRED_NODE_MAJOR}+ the default ` +
      '(for example in your version manager) and restart the host.\n'
  );
  process.exit(1);
}
