// A very small test runner. Tests in one file run in order; a failing test never stops the rest.
const tests = [];
export const test = (group, name, fn, limit = 20000) => tests.push({ group, name, fn, limit });

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const show = (v) => { const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v) ?? String(v); return s.length > 160 ? `${s.slice(0, 160)}...` : s; };

export function ok(value, message = 'expected a true value') { if (!value) throw new Error(message); }
export function equal(actual, expected, message = 'values differ') {
  if (!Object.is(actual, expected)) throw new Error(`${message}: expected ${show(expected)}, got ${show(actual)}`);
}
/** Deep comparison of plain data, arrays and typed arrays. Names the first place that differs. */
export function same(actual, expected, message = 'values differ', path = '') {
  if (Object.is(actual, expected)) return;
  const nested = actual && expected && typeof actual === 'object' && typeof expected === 'object';
  if (!nested) throw new Error(`${message}${path && ` at ${path}`}: expected ${show(expected)}, got ${show(actual)}`);
  if (ArrayBuffer.isView(actual) && ArrayBuffer.isView(expected) && actual.length === expected.length) {
    const k = expected.findIndex((v, i) => !Object.is(actual[i], v));
    if (k >= 0) same(actual[k], expected[k], message, `${path}.${k}`);
    return;
  }
  const a = Object.keys(actual), b = Object.keys(expected);
  if (a.length !== b.length) throw new Error(`${message}${path && ` at ${path}`}: ${b.length} entries expected, got ${a.length}`);
  for (const k of b) same(actual[k], expected[k], message, path ? `${path}.${k}` : k);
}
export function between(value, min, max, message = 'value') {
  if (!(value >= min && value <= max)) throw new Error(`${message}: expected ${min} to ${max}, got ${show(value)}`);
}
/** The call must throw an Error whose message matches. Returns the message. */
export async function throws(fn, pattern, message = 'call') {
  let result;
  try { result = await fn(); } catch (e) {
    ok(e instanceof Error, `${message}: threw something that is not an Error`);
    ok(pattern.test(e.message), `${message}: unexpected error text ${show(e.message)}`);
    return e.message;
  }
  throw new Error(`${message}: expected an error, got ${show(result)}`);
}
/** Polls until check() is truthy and returns its value. */
export async function until(check, what, ms = 5000) {
  const end = performance.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (performance.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await wait(15);
  }
}

/** Runs the registered tests, calling report({ group, name, ms, error }) after each. */
export async function runTests(only, report) {
  for (const t of tests) {
    if (only && !`${t.group}: ${t.name}`.toLowerCase().includes(only.toLowerCase())) continue;
    const start = performance.now();
    let error = null, timer;
    try {
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`No result after ${t.limit / 1000} s`)), t.limit); });
      await Promise.race([t.fn(), late]);
    } catch (e) { error = e instanceof Error ? e.message || e.name : String(e); }
    clearTimeout(timer);
    report({ group: t.group, name: t.name, ms: Math.round(performance.now() - start), error });
    await wait(0); // let the page paint
  }
}
