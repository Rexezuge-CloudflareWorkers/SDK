#!/usr/bin/env node
import { run } from './cli.ts';
import { processIo } from './io.ts';

// `rexezuge doctor | head` closes the pipe early; that is the reader's choice, not a failure.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
});

process.exitCode = await run(process.argv.slice(2), processIo);
