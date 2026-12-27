/**
 * Minimal ANSI color helper. No dependency, no global mutation.
 * Precedence:
 *   1. --no-color or --out (outputToFile) -> false
 *   2. NO_COLOR set and non-empty -> false (beats FORCE_COLOR and TTY)
 *   3. TERM=dumb -> false
 *   4. FORCE_COLOR set, non-empty, and !== '0' -> true
 *   5. stdout TTY -> true
 */

export interface Colors {
  readonly enabled: boolean;
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  yellow(text: string): string;
  green(text: string): string;
  cyan(text: string): string;
  magenta(text: string): string;
  gray(text: string): string;
}

function wrap(enabled: boolean, open: string, close: string): (text: string) => string {
  if (!enabled) {
    return (text: string) => text;
  }
  return (text: string) => `${open}${text}${close}`;
}

export function createColors(enabled: boolean): Colors {
  return {
    enabled,
    bold: wrap(enabled, '\u001b[1m', '\u001b[22m'),
    dim: wrap(enabled, '\u001b[2m', '\u001b[22m'),
    red: wrap(enabled, '\u001b[31m', '\u001b[39m'),
    yellow: wrap(enabled, '\u001b[33m', '\u001b[39m'),
    green: wrap(enabled, '\u001b[32m', '\u001b[39m'),
    cyan: wrap(enabled, '\u001b[36m', '\u001b[39m'),
    magenta: wrap(enabled, '\u001b[35m', '\u001b[39m'),
    gray: wrap(enabled, '\u001b[90m', '\u001b[39m'),
  };
}

export function colorEnabled(options: {
  noColor: boolean;
  isTty: boolean;
  env: Record<string, string | undefined>;
  outputToFile: boolean;
}): boolean {
  if (options.noColor || options.outputToFile) {
    return false;
  }
  const noColorEnv = options.env.NO_COLOR;
  if (noColorEnv !== undefined && noColorEnv !== '') {
    return false;
  }
  if (options.env.TERM === 'dumb') {
    return false;
  }
  const forceColorEnv = options.env.FORCE_COLOR;
  if (forceColorEnv !== undefined && forceColorEnv !== '' && forceColorEnv !== '0') {
    return true;
  }
  return options.isTty === true;
}

export function statusColor(colors: Colors, status: string): (text: string) => string {
  switch (status) {
    case 'PASS':
      return colors.green;
    case 'WARN':
      return colors.yellow;
    case 'FAIL':
      return colors.red;
    case 'UNKNOWN':
      return colors.magenta;
    case 'NOT_APPLICABLE':
      return colors.gray;
    default:
      return colors.cyan;
  }
}
