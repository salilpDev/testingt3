// Runs one test file that needs no page, so that it can work alongside the others.
import { runTests } from './harness.js';

onmessage = async ({ data }) => {
  try {
    await import(data.file);
    await runTests(data.only, (result) => postMessage(result));
    postMessage({ finished: true });
  } catch (e) { postMessage({ broken: e.message }); }
};
