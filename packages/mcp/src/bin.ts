import { serveStdio } from './server.ts';

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') {
    process.exit(0);
  }
});

try {
  await serveStdio();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`crawlvet-mcp: fatal: ${message}\n`);
  process.exitCode = 1;
}
