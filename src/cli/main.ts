import '../runtimeGuard.ts';
import { AppContext } from '../app/context.ts';
import { AppError, errorEnvelope } from '../contracts/errors.ts';
import { parseCliArgs, runCliCommand } from './commands.ts';

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (!parsed.dataDir) {
    // No silent default: a data folder created in the current directory would hold none of the
    // workspaces, plans or connections the host's MCP server works with.
    process.stderr.write(
      'Error [INVALID_INPUT]: Pass --data-dir <folder>: the data folder the host\'s MCP server uses. ' +
        'ads_workspace(get) reports it as data_dir, and the approval command printed by ads_execute already contains it.\n'
    );
    process.exitCode = 1;
    return;
  }
  const ctx = new AppContext({ dataDir: parsed.dataDir, hostName: 'ads-workbench-cli', hostSurface: 'cli' });
  try {
    const result = await runCliCommand(ctx, parsed);
    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(`${result.summary}\n`);
      if (result.error) {
        process.stderr.write(`Error [${result.error.code}]: ${result.error.message}\n`);
      }
    }
    process.exitCode = result.status === 'error' ? 1 : 0;
  } catch (err) {
    const env = errorEnvelope({
      error: err instanceof AppError
        ? err.workbenchError
        : { code: 'INVALID_INPUT', message: err instanceof Error ? err.message : String(err), retryable: false, operation: 'cli' },
    });
    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(env, null, 2)}\n`);
    } else {
      process.stderr.write(`Error [${env.error!.code}]: ${env.error!.message}\n`);
    }
    process.exitCode = 1;
  } finally {
    ctx.closeAll();
  }
}

main();
