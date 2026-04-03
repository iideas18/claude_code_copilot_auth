/**
 * Stub for react/compiler-runtime.
 *
 * The original Claude Code uses React Compiler output with
 * `import { c as _c } from 'react/compiler-runtime'`.
 * This stub provides a minimal cache function for compatibility.
 */

export function c(size: number): any[] {
  return new Array(size).fill(undefined)
}
